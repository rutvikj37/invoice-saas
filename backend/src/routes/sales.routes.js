import crypto from 'crypto';
import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany } from '../middleware/auth.js';
import { calculateInvoiceTotals, getStateName, validateGstin } from '../services/gstEngine.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { sendInvoiceEmail } from '../services/mailService.js';

const router = Router();

function formatDocNumber(prefix, seq, financialYear, digits = 3) {
  const fyToken = String(financialYear || '2026-27').replace(/^FY\s*/i, '').trim();
  const resolved = String(prefix || 'INV-').replace(/\{FY\}/gi, fyToken);
  return `${resolved}${String(seq).padStart(Math.min(6, Math.max(1, Number(digits || 3))), '0')}`;
}

// Public customer invoice preview by share token
router.get('/public/:token', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.billing_address AS party_address,
              p.state_code AS party_state_code, p.state_name AS party_state_name,
              p.email AS party_email, p.phone AS party_phone,
              c.legal_name AS company_name, c.gstin AS company_gstin, c.address AS company_address,
              c.pincode AS company_pincode, c.state_code AS company_state_code, c.state_name AS company_state_name,
              c.bank_name, c.bank_branch, c.bank_account_no, c.bank_ifsc, c.bank_account_type, c.upi_id,
              c.logo_url, c.tagline, c.default_payment_terms, c.invoice_terms, c.quotation_terms,
              c.phone AS company_phone, c.email AS company_email
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       JOIN companies c ON c.id = si.company_id
       WHERE si.public_token = ? LIMIT 1`,
      [req.params.token]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invoice link not found or expired.' });
    const items = await query(
      `SELECT sii.*, it.sku AS item_sku
       FROM sales_invoice_items sii
       LEFT JOIN items it ON it.id = sii.item_id
       WHERE sii.invoice_id = ? ORDER BY sii.id ASC`,
      [rows[0].id]
    );
    res.json({ invoice: rows[0], items });
  } catch (err) {
    next(err);
  }
});

router.use(requireAuth, requireCompany);
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/next-number', async (req, res, next) => {
  try {
    const docType = req.query.docType || 'TAX_INVOICE';
    const c = req.company;
    const digits = c.number_digits ?? 3;
    let prefix = c.invoice_prefix || 'TX/{FY}/';
    let seq = c.next_invoice_seq || 1;
    let dueDays = c.invoice_due_days ?? 15;
    let defaultTerms = c.invoice_terms || '';
    if (docType === 'QUOTATION') {
      prefix = c.quotation_prefix || 'TX/QT/{FY}/';
      seq = c.next_quotation_seq || 1;
      dueDays = c.quotation_valid_days ?? 15;
      defaultTerms = c.quotation_terms || '';
    } else if (docType === 'CREDIT_NOTE') {
      prefix = 'CN/{FY}/';
      seq = 1;
    } else if (docType === 'DEBIT_NOTE') {
      prefix = 'DN/{FY}/';
      seq = 1;
    }
    res.json({
      invoiceNumber: formatDocNumber(prefix, seq, c.financial_year, digits),
      financialYear: c.financial_year,
      dueDays,
      defaultTerms,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/recurring', async (req, res, next) => {
  try {
    const schedules = await query(
      `SELECT rs.*, p.name AS party_name, p.gstin AS party_gstin
       FROM recurring_schedules rs
       JOIN parties p ON p.id = rs.party_id
       WHERE rs.company_id = ?
       ORDER BY rs.next_run_date ASC`,
      [req.company.id]
    );
    res.json({ schedules });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring', async (req, res, next) => {
  try {
    const { partyId, title, frequency = 'MONTHLY', nextRunDate, amountEstimate = 0, items = [], autoSend = true } = req.body;
    if (!partyId || !title || !nextRunDate) {
      return res.status(400).json({ error: 'Party, schedule title, and next run date are required.' });
    }
    const ins = await query(
      `INSERT INTO recurring_schedules (company_id, party_id, title, frequency, next_run_date, amount_estimate, template_payload_json, auto_send, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [req.company.id, partyId, title, frequency, nextRunDate, Number(amountEstimate || 0), JSON.stringify({ items }), autoSend ? 1 : 0]
    );
    const rows = await query(`SELECT rs.*, p.name AS party_name FROM recurring_schedules rs JOIN parties p ON p.id = rs.party_id WHERE rs.id = ?`, [ins.insertId]);
    res.status(201).json({ schedule: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring/:id/toggle', async (req, res, next) => {
  try {
    await query(`UPDATE recurring_schedules SET is_active = NOT is_active WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/recurring/:id/run', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT rs.*, p.state_code AS party_state_code, p.name AS party_name
       FROM recurring_schedules rs JOIN parties p ON p.id = rs.party_id
       WHERE rs.id = ? AND rs.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Schedule not found.' });
    const sched = rows[0];
    const payload = typeof sched.template_payload_json === 'string'
      ? JSON.parse(sched.template_payload_json)
      : sched.template_payload_json || {};
    const rawItems = payload.items?.length
      ? payload.items
      : [{ itemName: sched.title, hsnSac: '9987', qty: 1, unit: 'Nos', rate: Number(sched.amount_estimate || 1000), gstRate: 18 }];

    const posCode = String(sched.party_state_code || req.company.state_code || '27').padStart(2, '0');
    const posName = getStateName(posCode);
    const calc = calculateInvoiceTotals({
      companyStateCode: req.company.state_code || '27',
      placeOfSupplyCode: posCode,
      priceMode: req.company.price_mode || 'EXCLUSIVE',
      autoRoundOff: Boolean(req.company.auto_round_off),
      items: rawItems,
    });

    const newNumber = formatDocNumber(
      req.company.invoice_prefix || 'TX/{FY}/',
      req.company.next_invoice_seq || 1,
      req.company.financial_year,
      req.company.number_digits ?? 3
    );
    const today = new Date().toISOString().slice(0, 10);
    const dueDays = Number(req.company.invoice_due_days ?? 15);
    const due = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);

    const newId = await withTransaction(async (conn) => {
      const token = crypto.randomBytes(12).toString('hex');
      const [ins] = await conn.execute(
        `INSERT INTO sales_invoices (
          company_id, party_id, doc_type, invoice_number, financial_year, invoice_date, due_date,
          place_of_supply_code, place_of_supply_name, supply_type, price_mode,
          subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
          round_off, grand_total, paid_amount, balance_due, status, payment_status,
          notes, template_style, public_token, created_by, finalized_at
        ) VALUES (?, ?, 'TAX_INVOICE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'FINALIZED', 'UNPAID', ?, ?, ?, ?, NOW())`,
        [
          req.company.id, sched.party_id, newNumber, req.company.financial_year, today, due,
          posCode, posName, calc.supplyType, req.company.price_mode || 'EXCLUSIVE',
          calc.subtotal, calc.discountTotal, calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal,
          calc.roundOff, calc.grandTotal, calc.grandTotal,
          `Generated from recurring schedule: ${sched.title}`,
          req.company.invoice_template || 'MODERN', token, req.user.id,
        ]
      );
      for (const l of calc.items) {
        await conn.execute(
          `INSERT INTO sales_invoice_items (invoice_id, item_id, item_name, hsn_sac, qty, unit, rate, discount_pct, gst_rate, taxable_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ins.insertId, l.itemId, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, l.discountPct, l.gstRate, l.taxableAmount, l.cgstRate, l.cgstAmount, l.sgstRate, l.sgstAmount, l.igstRate, l.igstAmount, l.lineTotal]
        );
      }
      await conn.execute(`UPDATE companies SET next_invoice_seq = next_invoice_seq + 1 WHERE id = ?`, [req.company.id]);
      const intervalUnit = sched.frequency === 'YEARLY' ? 'YEAR' : sched.frequency === 'QUARTERLY' ? 'QUARTER' : 'MONTH';
      await conn.execute(`UPDATE recurring_schedules SET last_run_at = NOW(), next_run_date = DATE_ADD(next_run_date, INTERVAL 1 ${intervalUnit}) WHERE id = ?`, [sched.id]);
      return ins.insertId;
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: newId,
      action: 'RECURRING_INVOICE_GENERATED',
      details: { scheduleId: sched.id, invoiceNumber: newNumber },
    });

    res.status(201).json({ invoiceId: newId, invoiceNumber: newNumber });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const { docType, status, paymentStatus, partyId, search } = req.query;
    let sql = `
      SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.state_name AS party_state_name, p.phone AS party_phone
      FROM sales_invoices si
      JOIN parties p ON p.id = si.party_id
      WHERE si.company_id = ?
    `;
    const params = [req.company.id];

    if (docType && docType !== 'ALL') {
      if (docType === 'SALES') {
        sql += ` AND si.doc_type IN ('TAX_INVOICE', 'B2C_RETAIL', 'EXPORT')`;
      } else {
        sql += ` AND si.doc_type = ?`;
        params.push(docType);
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
    if (search) {
      sql += ` AND (si.invoice_number LIKE ? OR p.name LIKE ? OR p.gstin LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term);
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
    const rows = await query(
      `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.billing_address AS party_address,
              p.state_code AS party_state_code, p.state_name AS party_state_name, p.email AS party_email, p.phone AS party_phone
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       WHERE si.id = ? AND si.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Document not found.' });

    const items = await query(
      `SELECT sii.*, it.sku AS item_sku
       FROM sales_invoice_items sii
       LEFT JOIN items it ON it.id = sii.item_id
       WHERE sii.invoice_id = ? ORDER BY sii.id ASC`,
      [rows[0].id]
    );
    const payments = await query(`SELECT * FROM payments WHERE sales_invoice_id = ? ORDER BY payment_date DESC, id DESC`, [rows[0].id]);
    const auditLogs = await query(
      `SELECT * FROM audit_logs WHERE company_id = ? AND entity_type = 'SALES_INVOICE' AND entity_id = ? ORDER BY id DESC`,
      [req.company.id, String(rows[0].id)]
    );

    res.json({ invoice: rows[0], items, payments, auditLogs });
  } catch (err) {
    next(err);
  }
});

async function prepareSalesDocumentPayload(company, body, excludeInvoiceId = null) {
  const {
    partyId,
    docType = 'TAX_INVOICE',
    invoiceNumber,
    invoiceDate,
    dueDate,
    placeOfSupplyCode,
    priceMode = company.price_mode || 'EXCLUSIVE',
    status = 'FINALIZED',
    notes = '',
    terms = '',
    templateStyle = company.invoice_template || 'MODERN',
    items = [],
  } = body;

  if (!partyId) return { statusCode: 400, error: 'Customer / Party is required.' };
  if (!invoiceNumber) return { statusCode: 400, error: 'Invoice number is required.' };
  if (!items.length) return { statusCode: 400, error: 'At least one line item is required.' };

  const parties = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [partyId, company.id]);
  if (!parties.length) return { statusCode: 404, error: 'Selected customer not found.' };
  const party = parties[0];

  const validationErrors = [];
  if (status === 'FINALIZED' && docType === 'TAX_INVOICE' && party.gstin) {
    const g = validateGstin(party.gstin);
    if (!g.valid) validationErrors.push(g.error);
  }

  let dupSql = `SELECT id FROM sales_invoices WHERE company_id = ? AND financial_year = ? AND invoice_number = ?`;
  const dupParams = [company.id, company.financial_year, invoiceNumber];
  if (excludeInvoiceId) {
    dupSql += ` AND id != ?`;
    dupParams.push(excludeInvoiceId);
  }
  dupSql += ` LIMIT 1`;
  const dup = await query(dupSql, dupParams);
  if (dup.length) {
    validationErrors.push(`Invoice number ${invoiceNumber} already exists in ${company.financial_year}.`);
  }
  if (validationErrors.length) {
    return { statusCode: 400, error: validationErrors[0], validationErrors };
  }

  const posCode = String(placeOfSupplyCode || party.state_code || company.state_code || '27').padStart(2, '0');
  const posName = getStateName(posCode);
  const calc = calculateInvoiceTotals({
    companyStateCode: company.state_code || '27',
    placeOfSupplyCode: posCode,
    priceMode,
    autoRoundOff: Boolean(company.auto_round_off),
    isExport: docType === 'EXPORT',
    items,
  });

  return {
    ok: true,
    party,
    partyId,
    docType,
    invoiceNumber,
    invoiceDate: invoiceDate || new Date().toISOString().slice(0, 10),
    dueDate: dueDate || invoiceDate || new Date().toISOString().slice(0, 10),
    posCode,
    posName,
    priceMode,
    status: status === 'FINALIZED' ? 'FINALIZED' : 'DRAFT',
    notes,
    terms,
    templateStyle,
    calc,
  };
}

router.post('/', async (req, res, next) => {
  try {
    const prep = await prepareSalesDocumentPayload(req.company, req.body);
    if (!prep.ok) {
      return res.status(prep.statusCode).json({ error: prep.error, validationErrors: prep.validationErrors });
    }
    const {
      party, partyId, docType, invoiceNumber, invoiceDate, dueDate,
      posCode, posName, priceMode, status, notes, terms, templateStyle, calc,
    } = prep;

    const created = await withTransaction(async (conn) => {
      const token = crypto.randomBytes(12).toString('hex');
      const [invRes] = await conn.execute(
        `INSERT INTO sales_invoices (
          company_id, party_id, doc_type, invoice_number, financial_year, invoice_date, due_date,
          place_of_supply_code, place_of_supply_name, supply_type, price_mode,
          subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
          round_off, grand_total, paid_amount, balance_due, status, payment_status,
          notes, terms, template_style, public_token, created_by, finalized_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'UNPAID', ?, ?, ?, ?, ?, ?)`,
        [
          req.company.id, partyId, docType, invoiceNumber, req.company.financial_year,
          invoiceDate, dueDate, posCode, posName, calc.supplyType, priceMode,
          calc.subtotal, calc.discountTotal, calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal,
          calc.roundOff, calc.grandTotal, calc.grandTotal, status,
          notes, terms, templateStyle, token, req.user.id,
          status === 'FINALIZED' ? new Date() : null,
        ]
      );
      const invoiceId = invRes.insertId;

      for (const l of calc.items) {
        await conn.execute(
          `INSERT INTO sales_invoice_items (
            invoice_id, item_id, item_name, hsn_sac, qty, unit, rate, discount_pct, gst_rate,
            taxable_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            invoiceId, l.itemId, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, l.discountPct, l.gstRate,
            l.taxableAmount, l.cgstRate, l.cgstAmount, l.sgstRate, l.sgstAmount, l.igstRate, l.igstAmount, l.lineTotal,
          ]
        );
        if (status === 'FINALIZED' && l.itemId && (docType === 'TAX_INVOICE' || docType === 'B2C_RETAIL' || docType === 'EXPORT')) {
          await conn.execute(`UPDATE items SET stock_qty = GREATEST(0, stock_qty - ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`, [l.qty, l.itemId, req.company.id]);
        }
      }

      if (docType === 'QUOTATION') {
        await conn.execute(`UPDATE companies SET next_quotation_seq = next_quotation_seq + 1 WHERE id = ?`, [req.company.id]);
      } else if (['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT'].includes(docType)) {
        await conn.execute(`UPDATE companies SET next_invoice_seq = next_invoice_seq + 1 WHERE id = ?`, [req.company.id]);
      }

      return invoiceId;
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: created,
      action: status === 'FINALIZED' ? 'INVOICE_FINALIZED' : 'INVOICE_DRAFT_SAVED',
      details: { invoiceNumber, docType, grandTotal: calc.grandTotal },
    });

    if (status === 'FINALIZED') {
      await createNotification({
        companyId: req.company.id,
        userId: req.user.id,
        category: 'GST',
        title: `${docType.replace('_', ' ')} ${invoiceNumber} finalized`,
        message: `Issued to ${party.name} for ₹${calc.grandTotal.toLocaleString('en-IN')}.`,
        linkPath: `/sales/${created}`,
      });
    }

    const rows = await query(`SELECT si.*, p.name AS party_name FROM sales_invoices si JOIN parties p ON p.id = si.party_id WHERE si.id = ?`, [created]);
    res.status(201).json({ invoice: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const existingRows = await query(
      `SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!existingRows.length) return res.status(404).json({ error: 'Document not found.' });
    const existing = existingRows[0];
    if (existing.status !== 'DRAFT') {
      return res.status(409).json({
        error: `Only DRAFT documents can be edited (this document is ${existing.status}). Issue a Credit or Debit Note for finalized invoices.`,
      });
    }

    const prep = await prepareSalesDocumentPayload(req.company, {
      ...req.body,
      docType: req.body.docType || existing.doc_type,
    }, existing.id);
    if (!prep.ok) {
      return res.status(prep.statusCode).json({ error: prep.error, validationErrors: prep.validationErrors });
    }
    const {
      party, partyId, docType, invoiceNumber, invoiceDate, dueDate,
      posCode, posName, priceMode, status, notes, terms, templateStyle, calc,
    } = prep;

    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE sales_invoices SET
          party_id = ?, doc_type = ?, invoice_number = ?, invoice_date = ?, due_date = ?,
          place_of_supply_code = ?, place_of_supply_name = ?, supply_type = ?, price_mode = ?,
          subtotal = ?, discount_total = ?, taxable_total = ?, cgst_total = ?, sgst_total = ?, igst_total = ?,
          round_off = ?, grand_total = ?, balance_due = GREATEST(0, ? - paid_amount), status = ?,
          notes = ?, terms = ?, template_style = ?, finalized_at = CASE WHEN ? = 'FINALIZED' THEN NOW() ELSE NULL END
         WHERE id = ? AND company_id = ?`,
        [
          partyId, docType, invoiceNumber, invoiceDate, dueDate,
          posCode, posName, calc.supplyType, priceMode,
          calc.subtotal, calc.discountTotal, calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal,
          calc.roundOff, calc.grandTotal, calc.grandTotal, status,
          notes, terms, templateStyle, status, existing.id, req.company.id,
        ]
      );

      await conn.execute(`DELETE FROM sales_invoice_items WHERE invoice_id = ?`, [existing.id]);
      for (const l of calc.items) {
        await conn.execute(
          `INSERT INTO sales_invoice_items (
            invoice_id, item_id, item_name, hsn_sac, qty, unit, rate, discount_pct, gst_rate,
            taxable_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            existing.id, l.itemId, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, l.discountPct, l.gstRate,
            l.taxableAmount, l.cgstRate, l.cgstAmount, l.sgstRate, l.sgstAmount, l.igstRate, l.igstAmount, l.lineTotal,
          ]
        );
        if (status === 'FINALIZED' && l.itemId && ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT'].includes(docType)) {
          await conn.execute(
            `UPDATE items SET stock_qty = GREATEST(0, stock_qty - ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`,
            [l.qty, l.itemId, req.company.id]
          );
        }
      }
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: String(existing.id),
      action: status === 'FINALIZED' ? 'INVOICE_FINALIZED' : 'INVOICE_DRAFT_UPDATED',
      details: { invoiceNumber, docType, grandTotal: calc.grandTotal },
    });

    if (status === 'FINALIZED') {
      await createNotification({
        companyId: req.company.id,
        userId: req.user.id,
        category: 'GST',
        title: `${docType.replace('_', ' ')} ${invoiceNumber} finalized`,
        message: `Issued to ${party.name} for ₹${calc.grandTotal.toLocaleString('en-IN')}.`,
        linkPath: `/sales/${existing.id}`,
      });
    }

    const rows = await query(`SELECT si.*, p.name AS party_name FROM sales_invoices si JOIN parties p ON p.id = si.party_id WHERE si.id = ?`, [existing.id]);
    res.json({ invoice: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/finalize', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Invoice not found.' });
    const inv = rows[0];
    if (inv.status === 'FINALIZED') return res.json({ invoice: inv });

    await withTransaction(async (conn) => {
      await conn.execute(`UPDATE sales_invoices SET status = 'FINALIZED', finalized_at = NOW() WHERE id = ?`, [inv.id]);
      if (['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT'].includes(inv.doc_type)) {
        const [lines] = await conn.execute(`SELECT item_id, qty FROM sales_invoice_items WHERE invoice_id = ? AND item_id IS NOT NULL`, [inv.id]);
        for (const l of lines) {
          await conn.execute(`UPDATE items SET stock_qty = GREATEST(0, stock_qty - ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`, [l.qty, l.item_id, req.company.id]);
        }
      }
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: inv.id,
      action: 'INVOICE_FINALIZED',
      details: { invoiceNumber: inv.invoice_number },
    });
    const updated = await query(`SELECT * FROM sales_invoices WHERE id = ?`, [inv.id]);
    res.json({ invoice: updated[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    await query(`UPDATE sales_invoices SET status = 'CANCELLED' WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: req.params.id,
      action: 'INVOICE_CANCELLED',
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/convert-to-invoice', async (req, res, next) => {
  try {
    const qRows = await query(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? AND doc_type = 'QUOTATION' LIMIT 1`, [req.params.id, req.company.id]);
    if (!qRows.length) return res.status(404).json({ error: 'Quotation not found.' });
    const q = qRows[0];
    const items = await query(`SELECT * FROM sales_invoice_items WHERE invoice_id = ?`, [q.id]);

    const newNumber = formatDocNumber(
      req.company.invoice_prefix || 'TX/{FY}/',
      req.company.next_invoice_seq || 1,
      req.company.financial_year,
      req.company.number_digits ?? 3
    );
    const today = new Date().toISOString().slice(0, 10);
    const dueDays = Number(req.company.invoice_due_days ?? 15);
    const due = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);

    const newId = await withTransaction(async (conn) => {
      const token = crypto.randomBytes(12).toString('hex');
      const [ins] = await conn.execute(
        `INSERT INTO sales_invoices (
          company_id, party_id, doc_type, invoice_number, financial_year, invoice_date, due_date,
          place_of_supply_code, place_of_supply_name, supply_type, price_mode,
          subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
          round_off, grand_total, paid_amount, balance_due, status, payment_status,
          notes, terms, source_doc_id, template_style, public_token, created_by, finalized_at
        ) VALUES (?, ?, 'TAX_INVOICE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'FINALIZED', 'UNPAID', ?, ?, ?, ?, ?, ?, NOW())`,
        [
          q.company_id, q.party_id, newNumber, q.financial_year, today, due,
          q.place_of_supply_code, q.place_of_supply_name, q.supply_type, q.price_mode,
          q.subtotal, q.discount_total, q.taxable_total, q.cgst_total, q.sgst_total, q.igst_total,
          q.round_off, q.grand_total, q.grand_total, q.notes, q.terms, q.id, q.template_style, token, req.user.id,
        ]
      );
      for (const it of items) {
        await conn.execute(
          `INSERT INTO sales_invoice_items (invoice_id, item_id, item_name, hsn_sac, qty, unit, rate, discount_pct, gst_rate, taxable_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ins.insertId, it.item_id, it.item_name, it.hsn_sac, it.qty, it.unit, it.rate, it.discount_pct, it.gst_rate, it.taxable_amount, it.cgst_rate, it.cgst_amount, it.sgst_rate, it.sgst_amount, it.igst_rate, it.igst_amount, it.line_total]
        );
      }
      await conn.execute(`UPDATE sales_invoices SET status = 'CONVERTED' WHERE id = ?`, [q.id]);
      await conn.execute(`UPDATE companies SET next_invoice_seq = next_invoice_seq + 1 WHERE id = ?`, [req.company.id]);
      return ins.insertId;
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: newId,
      action: 'QUOTATION_CONVERTED',
      details: { quotation: q.invoice_number, invoiceNumber: newNumber },
    });

    res.status(201).json({ invoiceId: newId, invoiceNumber: newNumber });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send-email', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT si.*, p.email AS party_email, p.name AS party_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.id = ? AND si.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invoice not found.' });
    const invoice = rows[0];

    const to = String(req.body.to || invoice.party_email || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ error: 'Valid recipient email address is required.' });
    }
    const shareUrl = `${env.clientUrl}/preview/${invoice.public_token}`;
    const result = await sendInvoiceEmail({
      to,
      company: req.company,
      invoice,
      shareUrl,
      customMessage: req.body.message || '',
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: String(invoice.id),
      action: 'INVOICE_EMAILED',
      details: { to, messageId: result.messageId },
    });

    res.json({ success: true, sentTo: to, messageId: result.messageId });
  } catch (err) {
    next(err);
  }
});

export default router;
