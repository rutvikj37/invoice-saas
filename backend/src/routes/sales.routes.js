import { Router } from 'express';
import { assertBranchAllowed, branchScope, guardDocs } from '../services/branchService.js';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { sendInvoiceEmail } from '../services/mailService.js';
import { renderInvoicePdf } from '../services/pdfService.js';
import { buildEwayBillJson } from '../services/ewayBillService.js';
import { buildEinvoiceIrnJson } from '../services/einvoiceService.js';
import {
  ALL_DOC_TYPES,
  CONVERTIBLE_DOC_TYPES,
  DOC_SERIES,
  DOC_TITLES,
  SALES_DOC_TYPES,
  isNonGstCompany,
  nextNumberFor,
} from '../services/docTypes.js';
import {
  applyStock,
  applyCreditToInvoice,
  releaseUnlinkedCreditNote,
  insertSalesDocument,
  loadRenderableInvoice,
  payloadFromStored,
  prepareSalesDocument,
  updateSalesDocument,
  nextNumberForDate,
} from '../services/salesDocumentService.js';
import { FREQUENCIES, generateFromSchedule, runDueSchedules } from '../services/recurringService.js';
import { releaseAllocations } from '../services/settlementService.js';
import { branchFilter, companyForBranch, getBranch, resolveBranch } from '../services/branchService.js';
import { approvalReason, canApprove, clearApproval, markApproved, requestApproval } from '../services/approvalService.js';

const router = Router();

const LIST_GROUPS = {
  SALES: ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY'],
  NOTES: ['CREDIT_NOTE', 'DEBIT_NOTE'],
  REVENUE: SALES_DOC_TYPES,
};

const SIGNABLE_DOC_TYPES = ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN', 'TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY'];

function publicView(invoice) {
  const { internal_notes, created_by, ...rest } = invoice;
  return rest;
}

function pdfFileName(invoice) {
  return `${String(invoice.invoice_number || 'document').replace(/[^\w.-]+/g, '_')}.pdf`;
}

// ---------------------------------------------------------------------------
// Public (customer-facing) endpoints — authenticated by the share token only
// ---------------------------------------------------------------------------
router.get('/public/:token', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ token: req.params.token });
    if (!doc) return res.status(404).json({ error: 'Invoice link not found or expired.' });
    res.json({ invoice: publicView(doc.invoice), items: doc.items, signable: SIGNABLE_DOC_TYPES.includes(doc.invoice.doc_type) });
  } catch (err) {
    next(err);
  }
});

router.get('/public/:token/pdf', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ token: req.params.token });
    if (!doc) return res.status(404).json({ error: 'Invoice link not found or expired.' });
    const pdf = await renderInvoicePdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdfFileName(doc.invoice)}"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// Customer e-signature / acceptance on the shared link.
router.post('/public/:token/sign', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 160);
    const signature = String(req.body.signature || '');
    if (name.length < 2) return res.status(400).json({ error: 'Please type your full name.' });
    if (!/^data:image\/png;base64,/.test(signature) || signature.length > 400000) {
      return res.status(400).json({ error: 'Please draw your signature in the box.' });
    }
    const rows = await query(`SELECT id, company_id, doc_type, status, invoice_number, customer_signed_at FROM sales_invoices WHERE public_token = ? LIMIT 1`, [req.params.token]);
    if (!rows.length) return res.status(404).json({ error: 'Document link not found.' });
    const inv = rows[0];
    if (!SIGNABLE_DOC_TYPES.includes(inv.doc_type)) return res.status(400).json({ error: 'This document cannot be signed online.' });
    if (inv.status === 'CANCELLED') return res.status(409).json({ error: 'This document has been cancelled.' });
    if (inv.customer_signed_at) return res.status(409).json({ error: 'This document has already been signed.' });

    await query(
      `UPDATE sales_invoices SET customer_signature = ?, customer_signed_name = ?, customer_signed_at = NOW() WHERE id = ?`,
      [signature, name, inv.id]
    );
    await logAudit({
      companyId: inv.company_id,
      userId: null,
      actorName: `${name} (customer)`,
      entityType: 'SALES_INVOICE',
      entityId: String(inv.id),
      action: 'CUSTOMER_E_SIGNED',
      details: { ip: req.ip },
    });
    await createNotification({
      companyId: inv.company_id,
      userId: null,
      category: 'SYSTEM',
      title: `${DOC_TITLES[inv.doc_type]} ${inv.invoice_number} signed by customer`,
      message: `${name} accepted and e-signed the document.`,
      linkPath: `/sales/${inv.id}`,
    });
    res.json({ success: true, signedName: name });
  } catch (err) {
    next(err);
  }
});

router.post('/public/:token/payment-claim', async (req, res, next) => {
  try {
    const utr = String(req.body?.utr || '').trim().slice(0, 120);
    const paymentMode = String(req.body?.paymentMode || 'UPI').trim().slice(0, 40);
    const payerName = String(req.body?.payerName || '').trim().slice(0, 120);
    const notes = String(req.body?.notes || '').trim().slice(0, 500);
    if (utr.length < 3) {
      return res.status(400).json({ error: 'Please enter a valid UTR / transaction reference number.' });
    }
    const rows = await query(
      `SELECT id, company_id, doc_type, status, invoice_number, balance_due
       FROM sales_invoices WHERE public_token = ? LIMIT 1`,
      [req.params.token]
    );
    if (!rows.length) return res.status(404).json({ error: 'Document link not found.' });
    const inv = rows[0];
    if (inv.status === 'CANCELLED') return res.status(409).json({ error: 'This document has been cancelled.' });
    if (Number(inv.balance_due || 0) <= 0) return res.status(409).json({ error: 'Invoice is already marked paid.' });

    const amount = Number(req.body?.amount || inv.balance_due || 0);
    await logAudit({
      companyId: inv.company_id,
      userId: null,
      actorName: payerName ? `${payerName} (customer)` : 'Customer',
      entityType: 'SALES_INVOICE',
      entityId: String(inv.id),
      action: 'CUSTOMER_PAYMENT_REPORTED',
      details: { invoiceNumber: inv.invoice_number, utr, paymentMode, amount, notes },
    });
    await createNotification({
      companyId: inv.company_id,
      userId: null,
      category: 'PAYMENT',
      title: `Payment reported for ${inv.invoice_number}`,
      message: `${payerName || 'Customer'} submitted ${paymentMode} Ref/UTR "${utr}" for ₹${amount.toLocaleString('en-IN')}. Review & record receipt.`,
      linkPath: `/sales/${inv.id}`,
    });
    res.json({ success: true, utr, invoiceNumber: inv.invoice_number });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Authenticated workspace endpoints
// ---------------------------------------------------------------------------
router.use(requireAuth, requireCompany);
router.use(branchScope(), guardDocs([[/^\/recurring\/(\d+)/, 'recurring_schedules'], [/^\/(\d+)(?:\/|$)/, 'sales_invoices']]));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/next-number', async (req, res, next) => {
  try {
    const docType = ALL_DOC_TYPES.includes(req.query.docType) ? req.query.docType : 'TAX_INVOICE';
    const c = await companyForBranch(req.company, await resolveBranch(req));
    const isQuote = docType === 'QUOTATION' || docType === 'PROFORMA';
    const next = req.query.date ? await nextNumberForDate(c, docType, String(req.query.date)) : { invoiceNumber: nextNumberFor(c, docType), financialYear: c.financial_year };
    res.json({
      invoiceNumber: next.invoiceNumber,
      financialYear: next.financialYear,
      companyFinancialYear: c.financial_year,
      dueDays: isQuote ? c.quotation_valid_days ?? 15 : c.invoice_due_days ?? 15,
      defaultTerms: isQuote ? c.quotation_terms || '' : c.invoice_terms || '',
    });
  } catch (err) {
    next(err);
  }
});

// ----------------------------- Recurring ----------------------------------
function normalizeSchedulePayload(body) {
  const payload = {};
  if (body.sourceInvoiceId) payload.sourceInvoiceId = Number(body.sourceInvoiceId);
  if (Array.isArray(body.items) && body.items.length) payload.items = body.items;
  for (const k of ['placeOfSupplyCode', 'priceMode', 'notes', 'terms', 'subTitle', 'poNumber', 'salesperson', 'shippingMethod', 'invoiceDiscountType', 'invoiceDiscountValue', 'discountBeforeTax', 'shippingCost', 'shippingTaxRate', 'docType']) {
    if (body[k] !== undefined && body[k] !== '') payload[k] = body[k];
  }
  return payload;
}

router.get('/recurring', async (req, res, next) => {
  try {
    const rf = await branchFilter(req, 'rs');
    const hf = await branchFilter(req, 'si');
    const schedules = await query(
      `SELECT rs.*, p.name AS party_name, p.gstin AS party_gstin, p.email AS party_email, li.invoice_number AS last_invoice_number
       FROM recurring_schedules rs
       JOIN parties p ON p.id = rs.party_id
       LEFT JOIN sales_invoices li ON li.id = rs.last_invoice_id
       WHERE rs.company_id = ?${rf.sql}
       ORDER BY rs.is_active DESC, rs.next_run_date ASC`,
      [req.company.id, ...rf.params]
    );
    const history = await query(
      `SELECT si.id, si.invoice_number, si.invoice_date, si.grand_total, si.payment_status, si.recurring_schedule_id
       FROM sales_invoices si WHERE si.company_id = ? AND si.recurring_schedule_id IS NOT NULL${hf.sql}
       ORDER BY si.id DESC LIMIT 50`,
      [req.company.id, ...hf.params]
    );
    res.json({ schedules, history });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    const { partyId, title, frequency = 'MONTHLY', nextRunDate, endDate = null, amountEstimate = 0, autoSend = true } = req.body;
    const missing = [];
    if (!partyId) missing.push('Customer');
    if (!String(title || '').trim()) missing.push('Schedule name');
    if (!nextRunDate) missing.push('Next invoice date');
    if (missing.length) {
      return res.status(400).json({
        error: `${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} required.`,
      });
    }
    if (!FREQUENCIES.includes(frequency)) return res.status(400).json({ error: 'Invalid frequency.' });
    const party = await query(`SELECT id FROM parties WHERE id = ? AND company_id = ?`, [partyId, req.company.id]);
    if (!party.length) return res.status(404).json({ error: 'Customer not found.' });
    const payload = normalizeSchedulePayload(req.body);
    if (!payload.sourceInvoiceId && !payload.items?.length && !(Number(amountEstimate) > 0)) {
      return res.status(400).json({ error: 'Add line items, pick a source invoice, or enter an amount.' });
    }
    // The schedule issues invoices from its source invoice's branch, else the branch being worked in.
    let branch = null;
    if (payload.sourceInvoiceId) {
      const [src] = await query(`SELECT branch_id FROM sales_invoices WHERE id = ? AND company_id = ?`, [payload.sourceInvoiceId, req.company.id]);
      if (src?.branch_id) {
        await assertBranchAllowed(req, src.branch_id);
        branch = await getBranch(req.company.id, src.branch_id);
      }
    }
    if (!branch) branch = await resolveBranch(req);
    const ins = await query(
      `INSERT INTO recurring_schedules (company_id, branch_id, party_id, title, frequency, next_run_date, anchor_day, end_date, amount_estimate, template_payload_json, auto_send, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [req.company.id, branch?.id || null, partyId, String(title).slice(0, 180), frequency, String(nextRunDate).slice(0, 10), Number(String(nextRunDate).slice(8, 10)), endDate ? String(endDate).slice(0, 10) : null, Number(amountEstimate || 0), JSON.stringify(payload), autoSend ? 1 : 0, req.user.id]
    );
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'RECURRING', entityId: ins.insertId, action: 'RECURRING_SCHEDULE_CREATED', details: { title, frequency } });
    const rows = await query(`SELECT rs.*, p.name AS party_name FROM recurring_schedules rs JOIN parties p ON p.id = rs.party_id WHERE rs.id = ?`, [ins.insertId]);
    res.status(201).json({ schedule: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/recurring/:id', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM recurring_schedules WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Schedule not found.' });
    const cur = rows[0];
    const b = req.body;
    if (b.frequency && !FREQUENCIES.includes(b.frequency)) return res.status(400).json({ error: 'Invalid frequency.' });
    const missing = [];
    if (b.partyId !== undefined && !b.partyId) missing.push('Customer');
    if (b.title !== undefined && !String(b.title || '').trim()) missing.push('Schedule name');
    if (b.nextRunDate !== undefined && !b.nextRunDate) missing.push('Next invoice date');
    if (missing.length) {
      return res.status(400).json({
        error: `${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} required.`,
      });
    }
    const payload = b.items || b.sourceInvoiceId ? normalizeSchedulePayload(b) : null;
    await query(
      `UPDATE recurring_schedules SET title = ?, frequency = ?, next_run_date = ?, anchor_day = COALESCE(?, anchor_day), end_date = ?, amount_estimate = ?, auto_send = ?,
         template_payload_json = COALESCE(?, template_payload_json), party_id = ?
       WHERE id = ?`,
      [
        b.title !== undefined ? String(b.title).trim() : cur.title,
        b.frequency ?? cur.frequency,
        b.nextRunDate ? String(b.nextRunDate).slice(0, 10) : cur.next_run_date,
        b.nextRunDate ? Number(String(b.nextRunDate).slice(8, 10)) : null,
        b.endDate !== undefined ? (b.endDate ? String(b.endDate).slice(0, 10) : null) : cur.end_date,
        b.amountEstimate !== undefined ? Number(b.amountEstimate || 0) : cur.amount_estimate,
        b.autoSend !== undefined ? (b.autoSend ? 1 : 0) : cur.auto_send,
        payload ? JSON.stringify(payload) : null,
        b.partyId ?? cur.party_id,
        cur.id,
      ]
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/recurring/:id', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    await query(`DELETE FROM recurring_schedules WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring/:id/toggle', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    await query(`UPDATE recurring_schedules SET is_active = NOT is_active WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring/:id/run', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM recurring_schedules WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Schedule not found.' });
    const result = await generateFromSchedule({ company: req.company, schedule: rows[0], userId: req.user.id, invoiceDate: new Date().toISOString().slice(0, 10) });
    res.status(201).json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (/required|not found|exist|switched off/i.test(err.message)) return res.status(400).json({ error: err.message });
    next(err);
  }
});

router.post('/recurring/run-due', requirePermission('recurring.manage'), async (req, res, next) => {
  try {
    const results = await runDueSchedules();
    res.json({ results: results.filter((r) => true) });
  } catch (err) {
    next(err);
  }
});

// ----------------------------- Documents ----------------------------------
/** Invoices waiting for approval in the caller's branches. */
router.get('/approvals/pending', async (req, res, next) => {
  try {
    const bf = await branchFilter(req, 'si');
    const rows = await query(
      `SELECT si.id, si.invoice_number, si.invoice_date, si.doc_type, si.grand_total, si.branch_id, si.approval_reason, si.approval_requested_at,
              p.name AS party_name, u.full_name AS requested_by_name, b.name AS branch_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       LEFT JOIN users u ON u.id = si.approval_requested_by
       LEFT JOIN branches b ON b.id = si.branch_id
       WHERE si.company_id = ? AND si.status = 'DRAFT' AND si.approval_status = 'PENDING'${bf.sql}
       ORDER BY si.approval_requested_at DESC LIMIT 200`,
      [req.company.id, ...bf.params]
    );
    res.json({ pending: rows, canApprove: canApprove(req) });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const { docType, status, paymentStatus, partyId, search, from, to } = req.query;
    let sql = `
      SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.state_name AS party_state_name, p.phone AS party_phone, p.email AS party_email
      FROM sales_invoices si
      JOIN parties p ON p.id = si.party_id
      WHERE si.company_id = ?
    `;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'si');
    sql += bf.sql;
    params.push(...bf.params);

    if (docType && docType !== 'ALL') {
      const group = LIST_GROUPS[docType] || (ALL_DOC_TYPES.includes(docType) ? [docType] : null);
      if (group) {
        sql += ` AND si.doc_type IN (${group.map(() => '?').join(',')})`;
        params.push(...group);
      }
    }
    if (status && status !== 'ALL') {
      sql += ` AND si.status = ?`;
      params.push(status);
    }
    if (paymentStatus && paymentStatus !== 'ALL') {
      sql += ` AND si.payment_status = ?`;
      params.push(paymentStatus);
    }
    if (partyId) {
      sql += ` AND si.party_id = ?`;
      params.push(partyId);
    }
    if (from) {
      sql += ` AND si.invoice_date >= ?`;
      params.push(String(from).slice(0, 10));
    }
    if (to) {
      sql += ` AND si.invoice_date <= ?`;
      params.push(String(to).slice(0, 10));
    }
    if (search) {
      sql += ` AND (si.invoice_number LIKE ? OR p.name LIKE ? OR p.gstin LIKE ? OR si.po_number LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }

    sql += ` ORDER BY si.invoice_date DESC, si.id DESC`;
    const invoices = await query(sql, params);
    res.json({ invoices });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const direct = await query(`SELECT * FROM payments WHERE sales_invoice_id = ? ORDER BY payment_date DESC, id DESC`, [doc.invoice.id]);
    // Money applied from on-account receipts / advances.
    const applied = await query(
      `SELECT a.id AS allocation_id, a.amount, a.allocated_on, pay.id AS payment_id, pay.payment_date AS received_on, pay.payment_mode, pay.reference_no
       FROM payment_allocations a JOIN payments pay ON pay.id = a.payment_id
       WHERE a.company_id = ? AND a.sales_invoice_id = ? ORDER BY a.id DESC`,
      [req.company.id, doc.invoice.id]
    );
    const payments = [
      ...direct,
      ...applied.map((a) => ({
        id: a.payment_id, allocation_id: a.allocation_id, via_advance: true, amount: a.amount, payment_date: a.allocated_on,
        payment_mode: a.payment_mode, reference_no: a.reference_no, notes: `Adjusted from on-account receipt of ${String(a.received_on instanceof Date ? a.received_on.toISOString() : a.received_on).slice(0, 10)}`,
      })),
    ];
    const adv = await query(
      `SELECT ROUND(COALESCE(SUM(pay.amount - COALESCE((SELECT SUM(x.amount) FROM payment_allocations x WHERE x.payment_id = pay.id), 0)), 0), 2) AS amt
       FROM payments pay WHERE pay.company_id = ? AND pay.party_id = ? AND pay.direction = 'INCOMING' AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL`,
      [req.company.id, doc.invoice.party_id]
    );
    const partyAdvance = Number(adv[0]?.amt || 0);
    const auditLogs = await query(
      `SELECT * FROM audit_logs WHERE company_id = ? AND entity_type = 'SALES_INVOICE' AND entity_id = ? ORDER BY id DESC`,
      [req.company.id, String(doc.invoice.id)]
    );
    const linked = await query(
      `SELECT id, doc_type, invoice_number, status FROM sales_invoices WHERE company_id = ? AND (source_doc_id = ? OR id = ?)`,
      [req.company.id, doc.invoice.id, doc.invoice.source_doc_id || 0]
    );
    res.json({ invoice: doc.invoice, items: doc.items, payments, auditLogs, linked, partyAdvance });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/pdf', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const pdf = await renderInvoicePdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${pdfFileName(doc.invoice)}"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/eway-bill', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    const payload = buildEwayBillJson({
      company: req.company,
      invoice: doc.invoice,
      items: doc.items,
    });
    const safeNo = String(doc.invoice.invoice_number || doc.invoice.id).replace(/[^\w.-]+/g, '_');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="eway-bill-${safeNo}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/e-invoice', async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Document not found.' });
    if (isNonGstCompany(req.company)) {
      return res.status(400).json({ error: 'E-invoicing applies only to regular GST-registered businesses.' });
    }
    const payload = buildEinvoiceIrnJson({
      company: req.company,
      invoice: doc.invoice,
      items: doc.items,
    });
    const safeNo = String(doc.invoice.invoice_number || doc.invoice.id).replace(/[^\w.-]+/g, '_');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="e-invoice-${safeNo}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

const ALLOWED_TEMPLATES = ['MODERN', 'CLASSIC', 'COMPACT', 'ROYAL_INDIGO', 'EMERALD_GST', 'MINIMAL_SLATE'];

router.patch('/:id/template', requirePermission('sales.write'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT id FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`, [
      req.params.id,
      req.company.id,
    ]);
    if (!rows.length) return res.status(404).json({ error: 'Document not found.' });
    const pdfSettings = req.body?.pdfSettingsJson;
    if (!pdfSettings || typeof pdfSettings !== 'object') {
      return res.status(400).json({ error: 'Valid pdfSettingsJson object is required.' });
    }
    const rawTpl = String(pdfSettings.template || 'MODERN').toUpperCase().slice(0, 30);
    const templateStyle = ALLOWED_TEMPLATES.includes(rawTpl) ? rawTpl : 'MODERN';
    await query(
      `UPDATE sales_invoices SET template_style = ?, pdf_settings_json = ? WHERE id = ? AND company_id = ?`,
      [templateStyle, JSON.stringify({ ...pdfSettings, template: templateStyle }), req.params.id, req.company.id]
    );
    res.json({ success: true, templateStyle, pdfSettingsJson: { ...pdfSettings, template: templateStyle } });
  } catch (err) {
    next(err);
  }
});

async function afterSave(req, { invoiceId, invoiceNumber }, prep, action) {
  await logAudit({
    companyId: req.company.id,
    userId: req.user.id,
    actorName: req.user.full_name,
    entityType: 'SALES_INVOICE',
    entityId: String(invoiceId),
    action,
    details: { invoiceNumber, docType: prep.docType, grandTotal: prep.calc.grandTotal },
  });
  if (prep.status === 'FINALIZED') {
    await createNotification({
      companyId: req.company.id,
      userId: req.user.id,
      category: 'GST',
      title: `${DOC_TITLES[prep.docType]} ${invoiceNumber} finalized`,
      message: `Issued to ${prep.party.name} for ₹${prep.calc.grandTotal.toLocaleString('en-IN')}.`,
      linkPath: `/sales/${invoiceId}`,
    });
  }
  const rows = await query(`SELECT si.*, p.name AS party_name FROM sales_invoices si JOIN parties p ON p.id = si.party_id WHERE si.id = ?`, [invoiceId]);
  return rows[0];
}

router.post('/', requirePermission('sales.write'), async (req, res, next) => {
  try {
    const company = await companyForBranch(req.company, await resolveBranch(req));
    const prep = await prepareSalesDocument(company, req.body);
    if (!prep.ok) return res.status(prep.statusCode).json({ error: prep.error });
    const hold = approvalReason(req, company, prep);
    if (hold) prep.status = 'DRAFT';
    const created = await withTransaction((conn) => insertSalesDocument(conn, company, prep, req.user.id));
    const invoice = await afterSave(req, created, prep, prep.status === 'FINALIZED' ? 'INVOICE_FINALIZED' : 'INVOICE_DRAFT_SAVED');
    if (hold) {
      await requestApproval(req, created.invoiceId, created.invoiceNumber, hold, company.__branch);
      return res.status(202).json({ invoice: { ...invoice, approval_status: 'PENDING', approval_reason: hold }, approval: { pending: true, reason: hold } });
    }
    res.status(201).json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', requirePermission('sales.write'), async (req, res, next) => {
  try {
    const existingRows = await query(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!existingRows.length) return res.status(404).json({ error: 'Document not found.' });
    const existing = existingRows[0];
    if (existing.status !== 'DRAFT') {
      return res.status(409).json({
        error: `Only DRAFT documents can be edited (this document is ${existing.status}). Issue a Credit or Debit Note for finalized invoices.`,
      });
    }
    // A document stays in the branch it was created in (its number already carries the branch code).
    const company = await companyForBranch(req.company, (await getBranch(req.company.id, existing.branch_id)) || (await resolveBranch(req, null)));
    const prep = await prepareSalesDocument(company, { ...req.body, docType: req.body.docType || existing.doc_type }, { excludeInvoiceId: existing.id });
    if (!prep.ok) return res.status(prep.statusCode).json({ error: prep.error });
    const hold = approvalReason(req, company, prep);
    if (hold) prep.status = 'DRAFT';
    const saved = await withTransaction((conn) => updateSalesDocument(conn, company, existing, prep, req.user.id));
    const invoice = await afterSave(req, saved, prep, prep.status === 'FINALIZED' ? 'INVOICE_FINALIZED' : 'INVOICE_DRAFT_UPDATED');
    if (hold) {
      await requestApproval(req, existing.id, saved.invoiceNumber, hold, company.__branch);
      return res.status(202).json({ invoice: { ...invoice, approval_status: 'PENDING', approval_reason: hold }, approval: { pending: true, reason: hold } });
    }
    if (prep.status === 'FINALIZED' && existing.approval_status === 'PENDING') await markApproved(req, existing.id);
    else if (prep.status !== 'FINALIZED') await clearApproval(req.company.id, existing.id);
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/finalize', requirePermission('sales.write'), (req, res, next) => finalizeHandler(req, res, next));

async function finalizeHandler(req, res, next) {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Invoice not found.' });
    if (doc.invoice.status !== 'DRAFT') return res.json({ invoice: doc.invoice });
    // Re-run the full save path so receipts get their payment and stock moves exactly once.
    const company = await companyForBranch(req.company, (await getBranch(req.company.id, doc.invoice.branch_id)) || (await resolveBranch(req, null)));
    const prep = await prepareSalesDocument(
      company,
      payloadFromStored(doc.invoice, doc.items, { invoiceNumber: doc.invoice.invoice_number, invoiceDate: doc.invoice.invoice_date, dueDate: doc.invoice.due_date, depositAmount: doc.invoice.deposit_amount, receiptPaymentMode: doc.invoice.receipt_payment_mode, status: 'FINALIZED' }),
      { excludeInvoiceId: doc.invoice.id }
    );
    if (!prep.ok) return res.status(prep.statusCode).json({ error: prep.error });
    const hold = approvalReason(req, company, prep);
    if (hold) {
      if (doc.invoice.approval_status !== 'PENDING') await requestApproval(req, doc.invoice.id, doc.invoice.invoice_number, hold, company.__branch);
      return res.status(202).json({ invoice: { ...doc.invoice, approval_status: 'PENDING', approval_reason: hold }, approval: { pending: true, reason: hold } });
    }
    const saved = await withTransaction((conn) => updateSalesDocument(conn, company, doc.invoice, prep, req.user.id));
    if (doc.invoice.approval_status === 'PENDING') await markApproved(req, doc.invoice.id, req.body?.note);
    const invoice = await afterSave(req, saved, prep, 'INVOICE_FINALIZED');
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
}

/** Approver finalizes an invoice that was waiting for approval. */
router.post('/:id/approve', requirePermission('sales.approve'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT id, status, approval_status FROM sales_invoices WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Invoice not found.' });
    if (rows[0].status !== 'DRAFT' || rows[0].approval_status !== 'PENDING') {
      return res.status(409).json({ error: 'This invoice is not waiting for approval.' });
    }
    // Same path as finalize; the approver's own role lets it through.
    return finalizeHandler(req, res, next);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reject', requirePermission('sales.approve'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT id, invoice_number, status, approval_status, approval_requested_by FROM sales_invoices WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Invoice not found.' });
    const inv = rows[0];
    if (inv.status !== 'DRAFT' || inv.approval_status !== 'PENDING') return res.status(409).json({ error: 'This invoice is not waiting for approval.' });
    const note = String(req.body?.note || '').trim().slice(0, 255);
    if (!note) return res.status(400).json({ error: 'Say why it was rejected, so the sender knows what to change.' });
    await query(
      `UPDATE sales_invoices SET approval_status = 'REJECTED', approved_by = ?, approved_at = NOW(), approval_note = ? WHERE id = ?`,
      [req.user.id, note, inv.id]
    );
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'SALES_INVOICE', entityId: String(inv.id), action: 'INVOICE_APPROVAL_REJECTED', details: { invoiceNumber: inv.invoice_number, note } });
    await createNotification({
      companyId: req.company.id,
      userId: inv.approval_requested_by,
      category: 'SYSTEM',
      title: `${inv.invoice_number} was not approved`,
      message: `${req.user.full_name || 'An approver'}: ${note}`,
      linkPath: `/sales/${inv.id}`,
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', requirePermission('sales.cancel'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Document not found.' });
    const inv = rows[0];
    if (inv.status === 'CANCELLED') return res.json({ success: true });
    if (inv.status === 'FINALIZED') {
      // Keep the books consistent: money received and returns must be dealt with first.
      const notes = await query(
        `SELECT invoice_number FROM sales_invoices WHERE company_id = ? AND against_invoice_id = ? AND status = 'FINALIZED' AND doc_type IN ('CREDIT_NOTE', 'DEBIT_NOTE')`,
        [req.company.id, inv.id]
      );
      if (notes.length) {
        return res.status(409).json({ error: `Cancel the credit / debit notes raised against this invoice first (${notes.map((n) => n.invoice_number).join(', ')}).` });
      }
      if (inv.doc_type !== 'SALES_RECEIPT') {
        const pays = await query(`SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amt FROM payments WHERE company_id = ? AND sales_invoice_id = ?`, [req.company.id, inv.id]);
        if (Number(pays[0].n) > 0) {
          return res.status(409).json({ error: `₹${Number(pays[0].amt).toFixed(2)} has been received against this invoice. Delete those payments (or issue a credit note) before cancelling.` });
        }
      }
    }
    await withTransaction(async (conn) => {
      // Advances applied to this invoice go back to the customer's on-account balance.
      await releaseAllocations(conn, req.company.id, { invoiceId: inv.id });
      if (inv.status === 'FINALIZED' && inv.doc_type === 'SALES_RECEIPT') {
        // A cancelled cash sale is refunded: remove its automatic receipt.
        await conn.execute(`DELETE FROM payments WHERE company_id = ? AND sales_invoice_id = ?`, [req.company.id, inv.id]);
        await conn.execute(`UPDATE sales_invoices SET paid_amount = 0, balance_due = 0 WHERE id = ?`, [inv.id]);
      }
      if (inv.status === 'FINALIZED') {
        const [lines] = await conn.execute(`SELECT item_id, qty FROM sales_invoice_items WHERE invoice_id = ?`, [inv.id]);
        await applyStock(conn, req.company.id, inv.doc_type, lines, +1, { returnsStock: Boolean(inv.returns_stock), branchId: inv.branch_id });
        if (inv.doc_type === 'CREDIT_NOTE') {
          if (inv.against_invoice_id) await applyCreditToInvoice(conn, req.company.id, inv.against_invoice_id, inv.grand_total, -1);
          else await releaseUnlinkedCreditNote(conn, req.company.id, inv.id);
        }
      }
      await conn.execute(`UPDATE sales_invoices SET status = 'CANCELLED' WHERE id = ?`, [inv.id]);
    });
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: String(inv.id),
      action: 'INVOICE_CANCELLED',
      details: { stockReversed: inv.status === 'FINALIZED' && (SALES_DOC_TYPES.includes(inv.doc_type) || Boolean(inv.returns_stock)) },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission('records.delete'), async (req, res, next) => {
  try {
    const rows = await query(`SELECT status FROM sales_invoices WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Document not found.' });
    if (rows[0].status !== 'DRAFT') return res.status(409).json({ error: 'Only drafts can be deleted. Cancel finalized documents instead.' });
    await query(`DELETE FROM sales_invoices WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    await query(`DELETE FROM document_attachments WHERE company_id = ? AND entity_type = 'SALES_INVOICE' AND entity_id = ?`, [req.company.id, req.params.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/convert-to-invoice', requirePermission('sales.write'), async (req, res, next) => {
  try {
    const src = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!src || !CONVERTIBLE_DOC_TYPES.includes(src.invoice.doc_type)) {
      return res.status(404).json({ error: 'Only quotations, proforma invoices, sales orders and delivery challans can be converted.' });
    }
    if (src.invoice.status === 'CONVERTED') return res.status(409).json({ error: 'This document was already converted.' });
    if (src.invoice.status === 'CANCELLED') return res.status(409).json({ error: 'Cancelled documents cannot be converted.' });

    const targets = ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY', 'SALES_RECEIPT'];
    // Quotations / proformas can become a sales order; orders can become a delivery challan.
    if (['QUOTATION', 'PROFORMA'].includes(src.invoice.doc_type)) targets.push('SALES_ORDER');
    if (['QUOTATION', 'PROFORMA', 'SALES_ORDER'].includes(src.invoice.doc_type)) targets.push('DELIVERY_CHALLAN');
    const target = targets.includes(req.body?.targetDocType) ? req.body.targetDocType : 'TAX_INVOICE';
    const today = new Date().toISOString().slice(0, 10);
    const due = new Date(Date.now() + Number(req.company.invoice_due_days ?? 15) * 86400000).toISOString().slice(0, 10);
    // The converted document is issued by the same branch as its source.
    const company = await companyForBranch(req.company, (await getBranch(req.company.id, src.invoice.branch_id)) || (await resolveBranch(req, null)));
    const prep = await prepareSalesDocument(
      company,
      payloadFromStored(src.invoice, src.items, {
        docType: target,
        invoiceNumber: null,
        invoiceDate: today,
        dueDate: due,
        status: 'FINALIZED',
        sourceDocId: src.invoice.id,
        terms: req.company.invoice_terms || src.invoice.terms,
      }),
      { requireNumber: false }
    );
    if (!prep.ok) return res.status(prep.statusCode).json({ error: prep.error });
    // Converting must not skip the branch's approval limits: above them the new
    // invoice is saved as a draft waiting for an approver, like a normal finalize.
    const hold = approvalReason(req, company, prep);
    if (hold) prep.status = 'DRAFT';

    const created = await withTransaction(async (conn) => {
      const r = await insertSalesDocument(conn, company, prep, req.user.id);
      await conn.execute(`UPDATE sales_invoices SET status = 'CONVERTED' WHERE id = ?`, [src.invoice.id]);
      return r;
    });
    await afterSave(req, created, prep, `${src.invoice.doc_type}_CONVERTED`);
    if (hold) {
      await requestApproval(req, created.invoiceId, created.invoiceNumber, hold, company.__branch);
      return res.status(202).json({ invoiceId: created.invoiceId, invoiceNumber: created.invoiceNumber, approval: { pending: true, reason: hold } });
    }
    res.status(201).json({ invoiceId: created.invoiceId, invoiceNumber: created.invoiceNumber });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send-email', requirePermission('sales.write'), async (req, res, next) => {
  try {
    const doc = await loadRenderableInvoice({ id: req.params.id, companyId: req.company.id });
    if (!doc) return res.status(404).json({ error: 'Invoice not found.' });
    const invoice = doc.invoice;

    const to = String(req.body.to || invoice.party_email || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ error: 'Valid recipient email address is required.' });
    }
    const attachPdf = req.body.attachPdf !== undefined ? Boolean(req.body.attachPdf) : req.company.email_attach_pdf !== 0;
    const pdfBuffer = attachPdf ? await renderInvoicePdf(doc) : null;
    const shareUrl = `${env.clientUrl}/preview/${invoice.public_token}`;
    // A branch can send under its own name and take replies at its own email.
    const br = invoice.branch_id ? await getBranch(req.company.id, invoice.branch_id) : null;
    const mailCompany = br && !Number(br.is_default)
      ? { ...req.company, sender_name: br.sender_name || null, email: br.email || req.company.email }
      : req.company;
    const result = await sendInvoiceEmail({
      to,
      company: mailCompany,
      invoice,
      shareUrl,
      customMessage: req.body.message || '',
      docLabel: DOC_TITLES[invoice.doc_type],
      pdfBuffer,
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: String(invoice.id),
      action: 'INVOICE_EMAILED',
      details: { to, messageId: result.messageId, pdfAttached: Boolean(pdfBuffer) },
    });

    res.json({ success: true, sentTo: to, messageId: result.messageId, pdfAttached: Boolean(pdfBuffer) });
  } catch (err) {
    next(err);
  }
});

export { DOC_SERIES };
export default router;
