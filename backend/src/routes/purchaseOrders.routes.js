import crypto from 'crypto';
import { Router } from 'express';
import { branchScope, guardDocs } from '../services/branchService.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { calculateInvoiceTotals, getStateName } from '../services/gstEngine.js';
import { formatDocNumber } from '../services/docTypes.js';
import { insertPurchaseBill } from '../services/purchaseBillService.js';
import { printableCustomFields, sanitizeCustomFields } from '../services/customFields.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { renderInvoicePdf } from '../services/pdfService.js';
import { advanceSeries, branchFilter, companyForBranch, getBranch, lockedNumbering, resolveBranch, stampBranch } from '../services/branchService.js';
import { getMailStatus, sendMail } from '../services/mailService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(branchScope(), guardDocs([[/^\/(\d+)(?:\/|$)/, 'purchase_orders']]));
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));
router.use(requireWritePermission('purchases.write'));

function ymd(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function nextPoNumber(company) {
  return formatDocNumber(company.po_prefix || 'PO/{FY}/', company.next_po_seq || 1, company.financial_year, company.number_digits ?? 3);
}

async function preparePo(company, body) {
  const { vendorId, items = [] } = body;
  if (!vendorId) return { ok: false, status: 400, error: 'Vendor is required.' };
  if (!Array.isArray(items) || !items.length) return { ok: false, status: 400, error: 'Add at least one item.' };
  if (items.some((l) => !String(l.itemName || '').trim())) return { ok: false, status: 400, error: 'Every line item needs a name.' };
  const vendors = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [vendorId, company.id]);
  if (!vendors.length) return { ok: false, status: 404, error: 'Vendor not found.' };
  const vendor = vendors[0];
  const posCode = String(body.placeOfSupplyCode || vendor.state_code || company.state_code || '27').padStart(2, '0');
  const calc = calculateInvoiceTotals({
    companyStateCode: company.state_code || '27',
    placeOfSupplyCode: posCode,
    priceMode: 'EXCLUSIVE',
    autoRoundOff: Boolean(company.auto_round_off),
    items,
  });
  const today = new Date().toISOString().slice(0, 10);
  return {
    ok: true,
    vendor,
    posCode,
    posName: getStateName(posCode),
    poDate: ymd(body.poDate) || today,
    expectedDate: ymd(body.expectedDate),
    status: body.status === 'DRAFT' ? 'DRAFT' : 'OPEN',
    notes: body.notes || '',
    terms: body.terms || '',
    shippingAddress: body.shippingAddress ?? ([company.shipping_same_as_billing ? company.address : company.shipping_address].filter(Boolean)[0] || null),
    calc,
  };
}

async function writeLines(conn, poId, lines) {
  await conn.execute(`DELETE FROM purchase_order_items WHERE po_id = ?`, [poId]);
  for (const l of lines) {
    await conn.execute(
      `INSERT INTO purchase_order_items (po_id, item_id, item_name, hsn_sac, description, sort_order, qty, unit, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [poId, l.itemId, l.itemName, l.hsnSac, l.description || null, l.sortOrder, l.qty, l.unit, l.rate, l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal]
    );
  }
}

/** The company as seen from the branch that issued this PO (address, GSTIN, bank on the PDF). */
async function poCompany(company, po) {
  const branch = (await getBranch(company.id, po.branch_id)) || null;
  return branch ? companyForBranch(company, branch) : company;
}

async function loadPo(companyId, id) {
  const rows = await query(
    `SELECT po.*, p.name AS vendor_name, p.gstin AS vendor_gstin, p.billing_address AS vendor_address, p.state_code AS vendor_state_code,
            p.state_name AS vendor_state_name, p.email AS vendor_email, p.phone AS vendor_phone, pb.bill_number AS linked_bill_number
     FROM purchase_orders po
     JOIN parties p ON p.id = po.vendor_id
     LEFT JOIN purchase_bills pb ON pb.id = po.linked_bill_id
     WHERE po.id = ? AND po.company_id = ? LIMIT 1`,
    [id, companyId]
  );
  if (!rows.length) return null;
  const items = await query(
    `SELECT poi.*, it.sku AS item_sku FROM purchase_order_items poi LEFT JOIN items it ON it.id = poi.item_id WHERE poi.po_id = ? ORDER BY poi.sort_order, poi.id`,
    [id]
  );
  rows[0].custom_fields_print = await printableCustomFields(companyId, 'PURCHASE_ORDER', rows[0].custom_fields_json);
  return { po: rows[0], items };
}

/** Maps a PO into the shape the shared PDF renderer expects. */
function poToRenderable(company, po, items) {
  return {
    invoice: {
      ...po,
      doc_type: 'PURCHASE_ORDER',
      invoice_number: po.po_number,
      invoice_date: po.po_date,
      due_date: po.expected_date,
      party_name: po.vendor_name,
      party_gstin: po.vendor_gstin,
      party_address: po.vendor_address,
      party_state_code: po.vendor_state_code,
      party_state_name: po.vendor_state_name,
      company_name: company.legal_name,
      company_gstin: company.gstin,
      company_address: company.address,
      company_address_line2: company.address_line2,
      company_city: company.city,
      company_pincode: company.pincode,
      company_phone: company.phone,
      company_email: company.email,
      company_website: company.website,
      logo_url: company.logo_url,
      tagline: company.tagline,
      signature_image: company.signature_image,
      signatory_name: company.signatory_name,
      show_signature: company.show_signature,
      pdf_settings_json: company.pdf_settings_json,
      invoice_field_settings_json: company.invoice_field_settings_json,
      decimal_places: company.decimal_places,
      number_system: company.number_system,
      date_format: company.date_format,
      company_currency_code: company.currency_code,
      bank_name: null,
      upi_id: null,
    },
    items: items.map((it) => ({ ...it, discount_pct: 0, cgst_rate: 0, sgst_rate: 0, igst_rate: 0 })),
  };
}

router.get('/', async (req, res, next) => {
  try {
    const { status, search, vendorId } = req.query;
    let sql = `SELECT po.*, p.name AS vendor_name, p.gstin AS vendor_gstin, pb.bill_number AS linked_bill_number
               FROM purchase_orders po JOIN parties p ON p.id = po.vendor_id
               LEFT JOIN purchase_bills pb ON pb.id = po.linked_bill_id
               WHERE po.company_id = ?`;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'po');
    sql += bf.sql;
    params.push(...bf.params);
    if (status && status !== 'ALL') {
      sql += ' AND po.status = ?';
      params.push(status);
    }
    if (vendorId) {
      sql += ' AND po.vendor_id = ?';
      params.push(vendorId);
    }
    if (search) {
      sql += ' AND (po.po_number LIKE ? OR p.name LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
    sql += ' ORDER BY po.po_date DESC, po.id DESC';
    const orders = await query(sql, params);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

router.get('/next-number', async (req, res, next) => {
  try {
    const company = await companyForBranch(req.company, await resolveBranch(req));
    res.json({ poNumber: nextPoNumber(company), terms: req.company.purchase_payment_terms || '' });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const data = await loadPo(req.company.id, req.params.id);
    if (!data) return res.status(404).json({ error: 'Purchase order not found.' });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/pdf', async (req, res, next) => {
  try {
    const data = await loadPo(req.company.id, req.params.id);
    if (!data) return res.status(404).json({ error: 'Purchase order not found.' });
    const pdf = await renderInvoicePdf(poToRenderable(await poCompany(req.company, data.po), data.po, data.items));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${String(data.po.po_number).replace(/[^\w.-]+/g, '_')}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const company = await companyForBranch(req.company, await resolveBranch(req));
    const prep = await preparePo(company, req.body);
    if (!prep.ok) return res.status(prep.status).json({ error: prep.error });
    const cf = await sanitizeCustomFields(req.company.id, 'PURCHASE_ORDER', req.body.customFields);
    if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });
    const created = await withTransaction(async (conn) => {
      const fresh = await lockedNumbering(conn, company);
      const c = [fresh];
      const poNumber = String(req.body.poNumber || '').trim() || nextPoNumber(fresh);
      const [dup] = await conn.execute(`SELECT id FROM purchase_orders WHERE company_id = ? AND po_number = ? LIMIT 1`, [req.company.id, poNumber]);
      if (dup.length) throw Object.assign(new Error(`PO number ${poNumber} already exists.`), { status: 400 });
      const k = prep.calc;
      const [ins] = await conn.execute(
        `INSERT INTO purchase_orders (company_id, vendor_id, po_number, financial_year, po_date, expected_date, place_of_supply_code, place_of_supply_name, supply_type,
           taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, status, notes, terms, shipping_address, public_token, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.company.id, prep.vendor.id, poNumber, c[0].financial_year, prep.poDate, prep.expectedDate, prep.posCode, prep.posName, k.supplyType,
          k.taxableTotal, k.cgstTotal, k.sgstTotal, k.igstTotal, k.roundOff, k.grandTotal, prep.status, prep.notes, prep.terms, prep.shippingAddress,
          crypto.randomBytes(12).toString('hex'), req.user.id]
      );
      await writeLines(conn, ins.insertId, k.items);
      await conn.execute(`UPDATE purchase_orders SET custom_fields_json = ? WHERE id = ?`, [cf.json, ins.insertId]);
      await stampBranch(conn, 'purchase_orders', ins.insertId, company);
      await advanceSeries(conn, company, 'next_po_seq');
      return { id: ins.insertId, poNumber };
    });
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'PURCHASE_ORDER', entityId: created.id, action: 'PURCHASE_ORDER_CREATED', details: { poNumber: created.poNumber, grandTotal: prep.calc.grandTotal } });
    res.status(201).json({ order: (await loadPo(req.company.id, created.id)).po });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const data = await loadPo(req.company.id, req.params.id);
    if (!data) return res.status(404).json({ error: 'Purchase order not found.' });
    if (['CONVERTED', 'CANCELLED'].includes(data.po.status)) return res.status(409).json({ error: `A ${data.po.status.toLowerCase()} purchase order cannot be edited.` });
    const prep = await preparePo(req.company, req.body);
    if (!prep.ok) return res.status(prep.status).json({ error: prep.error });
    const cf = await sanitizeCustomFields(req.company.id, 'PURCHASE_ORDER', req.body.customFields);
    if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });
    const k = prep.calc;
    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE purchase_orders SET vendor_id = ?, po_date = ?, expected_date = ?, place_of_supply_code = ?, place_of_supply_name = ?, supply_type = ?,
           taxable_total = ?, cgst_total = ?, sgst_total = ?, igst_total = ?, round_off = ?, grand_total = ?, status = ?, notes = ?, terms = ?, shipping_address = ?
         WHERE id = ? AND company_id = ?`,
        [prep.vendor.id, prep.poDate, prep.expectedDate, prep.posCode, prep.posName, k.supplyType, k.taxableTotal, k.cgstTotal, k.sgstTotal, k.igstTotal,
          k.roundOff, k.grandTotal, prep.status, prep.notes, prep.terms, prep.shippingAddress, data.po.id, req.company.id]
      );
      await writeLines(conn, data.po.id, k.items);
      await conn.execute(`UPDATE purchase_orders SET custom_fields_json = ? WHERE id = ?`, [cf.json, data.po.id]);
    });
    res.json({ order: (await loadPo(req.company.id, data.po.id)).po });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const result = await query(`UPDATE purchase_orders SET status = 'CANCELLED' WHERE id = ? AND company_id = ? AND status <> 'CONVERTED'`, [req.params.id, req.company.id]);
    if (!result.affectedRows) return res.status(409).json({ error: 'Converted purchase orders cannot be cancelled.' });
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'PURCHASE_ORDER', entityId: req.params.id, action: 'PURCHASE_ORDER_CANCELLED' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission('records.delete'), async (req, res, next) => {
  try {
    const result = await query(`DELETE FROM purchase_orders WHERE id = ? AND company_id = ? AND status <> 'CONVERTED'`, [req.params.id, req.company.id]);
    if (!result.affectedRows) return res.status(409).json({ error: 'Converted purchase orders cannot be deleted.' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/convert-to-bill', async (req, res, next) => {
  try {
    const data = await loadPo(req.company.id, req.params.id);
    if (!data) return res.status(404).json({ error: 'Purchase order not found.' });
    if (data.po.status === 'CONVERTED') return res.status(409).json({ error: `Already converted to bill ${data.po.linked_bill_number}.` });
    if (data.po.status === 'CANCELLED') return res.status(409).json({ error: 'Cancelled purchase orders cannot be converted.' });
    const vendorInvoiceNo = String(req.body.vendorInvoiceNo || '').trim();
    if (!vendorInvoiceNo) return res.status(400).json({ error: "Enter the vendor's invoice number." });
    const dup = await query(`SELECT id FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND vendor_invoice_no = ? LIMIT 1`, [req.company.id, data.po.vendor_id, vendorInvoiceNo]);
    if (dup.length) return res.status(409).json({ error: `Vendor bill ${vendorInvoiceNo} already exists.` });

    const poCo = await poCompany(req.company, data.po);
    const calc = calculateInvoiceTotals({
      companyStateCode: poCo.state_code || '27',
      placeOfSupplyCode: data.po.place_of_supply_code,
      priceMode: 'EXCLUSIVE',
      autoRoundOff: Boolean(req.company.auto_round_off),
      items: data.items.map((it) => ({ itemId: it.item_id, itemName: it.item_name, hsnSac: it.hsn_sac, qty: it.qty, unit: it.unit, rate: it.rate, gstRate: it.gst_rate })),
    });
    const billDate = ymd(req.body.billDate) || new Date().toISOString().slice(0, 10);
    const due = new Date(Date.parse(`${billDate}T00:00:00Z`) + Number(req.company.purchase_due_days ?? 30) * 86400000).toISOString().slice(0, 10);
    const bill = await withTransaction(async (conn) => {
      const b = await insertPurchaseBill(conn, poCo, {
        vendorId: data.po.vendor_id,
        vendorInvoiceNo,
        billDate,
        dueDate: ymd(req.body.dueDate) || due,
        posCode: data.po.place_of_supply_code,
        posName: data.po.place_of_supply_name,
        calc,
        status: 'APPROVED',
        notes: `Against ${data.po.po_number}`,
        userId: req.user.id,
      });
      await conn.execute(`UPDATE purchase_orders SET status = 'CONVERTED', linked_bill_id = ? WHERE id = ?`, [b.billId, data.po.id]);
      return b;
    });
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'PURCHASE_ORDER', entityId: data.po.id, action: 'PURCHASE_ORDER_CONVERTED', details: { billNumber: bill.billNumber } });
    await createNotification({ companyId: req.company.id, userId: req.user.id, category: 'SYSTEM', title: `${data.po.po_number} converted to bill ${bill.billNumber}`, message: `Stock received from ${data.po.vendor_name}.`, linkPath: '/purchases/bills' });
    res.status(201).json(bill);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send-email', async (req, res, next) => {
  try {
    const data = await loadPo(req.company.id, req.params.id);
    if (!data) return res.status(404).json({ error: 'Purchase order not found.' });
    const to = String(req.body.to || data.po.vendor_email || '').trim();
    if (!to.includes('@')) return res.status(400).json({ error: 'Vendor email address is required.' });
    const pdf = await renderInvoicePdf(poToRenderable(await poCompany(req.company, data.po), data.po, data.items));
    const sent = await sendMail({
      to,
      fromName: req.company.legal_name,
      replyTo: req.company.email || getMailStatus().user,
      subject: `Purchase Order ${data.po.po_number} from ${req.company.legal_name}`,
      text: `${req.body.message ? `${req.body.message}\n\n` : ''}Dear ${data.po.vendor_name},\n\nPlease find attached Purchase Order ${data.po.po_number} for ₹${Number(data.po.grand_total).toLocaleString('en-IN')}.\n\nRegards,\n${req.company.legal_name}`,
      html: `<p>Dear ${data.po.vendor_name},</p><p>Please find attached Purchase Order <strong>${data.po.po_number}</strong> for <strong>₹${Number(data.po.grand_total).toLocaleString('en-IN')}</strong>.</p><p>Regards,<br/>${req.company.legal_name}</p>`,
      attachments: [{ filename: `${String(data.po.po_number).replace(/[^\w.-]+/g, '_')}.pdf`, content: pdf, contentType: 'application/pdf' }],
    });
    if (data.po.status === 'OPEN' || data.po.status === 'DRAFT') {
      await query(`UPDATE purchase_orders SET status = 'SENT' WHERE id = ?`, [data.po.id]);
    }
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'PURCHASE_ORDER', entityId: data.po.id, action: 'PURCHASE_ORDER_EMAILED', details: { to } });
    res.json({ success: true, sentTo: to, messageId: sent.messageId });
  } catch (err) {
    next(err);
  }
});

export default router;
