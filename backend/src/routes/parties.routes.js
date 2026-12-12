import { Router } from 'express';
import { sanitizeCustomFields } from '../services/customFields.js';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { getStateName, round2, validateGstin } from '../services/gstEngine.js';
import { logAudit } from '../services/auditService.js';
import { RETURN_BRANCH, reportScope, scopeInfo, scopeSql } from '../services/branchService.js';

import { RECEIVABLE_DOC_SQL } from '../services/settlementService.js';
const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('parties.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const { type, search } = req.query;
    let sql = `
      SELECT p.*,
        COALESCE((SELECT SUM(si.balance_due) FROM sales_invoices si WHERE si.party_id = p.id AND si.status = 'FINALIZED' AND si.doc_type IN (${RECEIVABLE_DOC_SQL})), 0) AS receivable_balance,
        COALESCE((SELECT SUM(pb.balance_due) FROM purchase_bills pb WHERE pb.vendor_id = p.id AND pb.status = 'APPROVED'), 0) AS payable_balance,
        COALESCE((SELECT SUM(pay.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = pay.id), 0))
                  FROM payments pay WHERE pay.party_id = p.id AND pay.direction = 'INCOMING' AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL), 0) AS advance_received,
        COALESCE((SELECT SUM(pay.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = pay.id), 0))
                  FROM payments pay WHERE pay.party_id = p.id AND pay.direction = 'OUTGOING' AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL), 0) AS advance_paid
      FROM parties p
      WHERE p.company_id = ?
    `;
    const params = [req.company.id];
    if (type && type !== 'ALL') {
      sql += ` AND (p.type = ? OR p.type = 'BOTH')`;
      params.push(type);
    }
    if (search) {
      sql += ` AND (p.name LIKE ? OR p.gstin LIKE ? OR p.email LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term);
    }
    sql += ` ORDER BY p.name ASC`;
    const parties = await query(sql, params);
    res.json({ parties });
  } catch (err) {
    next(err);
  }
});

/** Treats a stray "undefined" / "null" string from a client as an empty value. */
const cleanText = (v) => (v === undefined || v === null ? v : /^(undefined|null)$/i.test(String(v).trim()) ? '' : v);

router.post('/', async (req, res, next) => {
  try {
    for (const k of ['billingAddress', 'shippingAddress', 'email', 'phone']) req.body[k] = cleanText(req.body[k]);
    const { type = 'CUSTOMER', name, gstin = '', stateCode = '27', email = '', phone = '', billingAddress = '', shippingAddress = '', openingBalance = 0 } = req.body;
    if (!name) return res.status(400).json({ error: 'Party name is required.' });
    const cf = await sanitizeCustomFields(req.company.id, 'PARTY', req.body.customFields);
    if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });

    let resolvedStateCode = String(stateCode || '27').padStart(2, '0');
    if (gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
      if (v.stateCode) resolvedStateCode = v.stateCode;
      // One party per GSTIN: a second "NOVAARA VENTUR" splits the ledger and the duplicate-bill check.
      const existing = await query(`SELECT * FROM parties WHERE company_id = ? AND UPPER(gstin) = ? LIMIT 1`, [req.company.id, gstin.trim().toUpperCase()]);
      if (existing.length) {
        return res.status(409).json({
          error: `${existing[0].name} already has GSTIN ${gstin.trim().toUpperCase()}. Use that party instead of creating a new one.`,
          code: 'DUPLICATE_GSTIN',
          party: existing[0],
        });
      }
    }
    const stateName = getStateName(resolvedStateCode);

    const ins = await query(
      `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name, email, phone, billing_address, shipping_address, opening_balance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, type, name, gstin.toUpperCase(), resolvedStateCode, stateName, email, phone, billingAddress, shippingAddress || billingAddress, Number(openingBalance || 0)]
    );
    if (cf.json) await query(`UPDATE parties SET custom_fields_json = ? WHERE id = ?`, [cf.json, ins.insertId]);
    const rows = await query(`SELECT * FROM parties WHERE id = ?`, [ins.insertId]);
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PARTY',
      entityId: ins.insertId,
      action: 'PARTY_CREATED',
      details: { name, type },
    });
    res.status(201).json({ party: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    for (const k of ['billingAddress', 'shippingAddress', 'email', 'phone']) req.body[k] = cleanText(req.body[k]);
    const { type, name, gstin, stateCode, email, phone, billingAddress, shippingAddress } = req.body;
    let resolvedStateCode = stateCode ? String(stateCode).padStart(2, '0') : null;
    if (gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
      if (v.stateCode) resolvedStateCode = v.stateCode;
    }
    const stateName = resolvedStateCode ? getStateName(resolvedStateCode) : null;
    if (req.body.customFields !== undefined) {
      const cf = await sanitizeCustomFields(req.company.id, 'PARTY', req.body.customFields);
      if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });
      await query(`UPDATE parties SET custom_fields_json = ? WHERE id = ? AND company_id = ?`, [cf.json, req.params.id, req.company.id]);
    }

    await query(
      `UPDATE parties SET
        type = COALESCE(?, type),
        name = COALESCE(?, name),
        gstin = COALESCE(?, gstin),
        state_code = COALESCE(?, state_code),
        state_name = COALESCE(?, state_name),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        billing_address = COALESCE(?, billing_address),
        shipping_address = COALESCE(?, shipping_address)
       WHERE id = ? AND company_id = ?`,
      [type || null, name || null, gstin !== undefined ? gstin.toUpperCase() : null, resolvedStateCode, stateName, email ?? null, phone ?? null, billingAddress ?? null, shippingAddress ?? null, req.params.id, req.company.id]
    );
    const rows = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Party not found.' });
    res.json({ party: rows[0] });
  } catch (err) {
    next(err);
  }
});

function ymd(v) {
  if (!v) return '';
  // The pool reads DATE columns as UTC-midnight Date objects (timezone '+00:00').
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

export function buildPartyLedgerEntries(party, salesRows = [], purchaseRows = [], paymentRows = [], purchaseReturnRows = []) {
  const opening = round2(Number(party?.opening_balance || 0));
  const raw = [];

  for (const s of salesRows) {
    const amt = round2(Number(s.grand_total || 0));
    const isCredit = s.doc_type === 'CREDIT_NOTE';
    const isDebitNote = s.doc_type === 'DEBIT_NOTE';
    raw.push({
      date: ymd(s.invoice_date),
      sortOrder: 1,
      id: `sale-${s.id}`,
      voucherNo: s.invoice_number,
      type: isCredit ? 'CREDIT_NOTE' : isDebitNote ? 'DEBIT_NOTE' : 'SALES_INVOICE',
      particulars: isCredit
        ? (s.returns_stock ? 'Sales Return (Credit Note)' : 'Credit Note')
        : isDebitNote
          ? 'Debit Note'
          : `Sales Invoice (${s.payment_status || 'UNPAID'})`,
      debit: isCredit ? 0 : amt,
      credit: isCredit ? amt : 0,
    });
  }
  for (const r of purchaseReturnRows) {
    raw.push({
      date: ymd(r.return_date),
      sortOrder: 2,
      id: `pret-${r.id}`,
      voucherNo: r.return_number,
      type: 'PURCHASE_RETURN',
      particulars: 'Purchase Return',
      debit: round2(Number(r.grand_total || 0)),
      credit: 0,
    });
  }
  for (const b of purchaseRows) {
    raw.push({
      date: ymd(b.bill_date),
      sortOrder: 2,
      id: `bill-${b.id}`,
      voucherNo: b.bill_number,
      type: 'PURCHASE_BILL',
      particulars: `Purchase Bill ${b.vendor_invoice_no ? `(${b.vendor_invoice_no})` : ''}`.trim(),
      debit: 0,
      credit: round2(Number(b.grand_total || 0)),
    });
  }
  for (const p of paymentRows) {
    const amt = round2(Number(p.amount || 0));
    const isIncoming = p.direction === 'INCOMING';
    raw.push({
      date: ymd(p.payment_date),
      sortOrder: 3,
      id: `pay-${p.id}`,
      voucherNo: p.reference_no || `PAY-${p.id}`,
      type: isIncoming ? 'RECEIPT' : 'PAYOUT',
      particulars: `${isIncoming ? 'Receipt' : 'Payout'} via ${p.payment_mode}${p.notes ? ` · ${p.notes}` : ''}`,
      debit: isIncoming ? 0 : amt,
      credit: isIncoming ? amt : 0,
    });
  }

  raw.sort((a, b) => (a.date === b.date ? a.sortOrder - b.sortOrder : a.date.localeCompare(b.date)));

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const entries = raw.map((e) => {
    totalDebit = round2(totalDebit + e.debit);
    totalCredit = round2(totalCredit + e.credit);
    running = round2(running + e.debit - e.credit);
    return { ...e, runningBalance: running };
  });

  return {
    entries,
    totals: {
      openingBalance: opening,
      totalDebit,
      totalCredit,
      closingBalance: running,
    },
  };
}

router.get('/:id/ledger', async (req, res, next) => {
  try {
    const parties = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [
      req.params.id,
      req.company.id,
    ]);
    if (!parties.length) return res.status(404).json({ error: 'Party not found.' });
    const party = parties[0];
    // Filtered by the branch switcher (or ?branchId= / ?gstin=). The opening balance belongs to the head office.
    const sc = await reportScope(req);
    const S = (col) => scopeSql(sc, col);
    const hoIncluded = !sc.ids || sc.ids.includes(Number(sc.hoId));

    const [salesRows, purchaseRows, paymentRows, purchaseReturnRows] = await Promise.all([
      query(
        `SELECT id, doc_type, returns_stock, invoice_number, invoice_date, grand_total, payment_status
         FROM sales_invoices
         WHERE company_id = ? AND party_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE')${S('branch_id')}
         ORDER BY invoice_date ASC, id ASC`,
        [req.company.id, party.id]
      ),
      query(
        `SELECT id, bill_number, vendor_invoice_no, bill_date, grand_total, payment_status
         FROM purchase_bills
         WHERE company_id = ? AND vendor_id = ? AND status = 'APPROVED'${S('branch_id')}
         ORDER BY bill_date ASC, id ASC`,
        [req.company.id, party.id]
      ),
      query(
        `SELECT id, direction, payment_date, amount, payment_mode, reference_no, notes
         FROM payments
         WHERE company_id = ? AND party_id = ?${S('branch_id')}
         ORDER BY payment_date ASC, id ASC`,
        [req.company.id, party.id]
      ),
      query(
        `SELECT id, return_number, return_date, grand_total FROM purchase_returns
         WHERE company_id = ? AND vendor_id = ? AND status = 'APPROVED'${S(RETURN_BRANCH('purchase_returns'))} ORDER BY return_date ASC, id ASC`,
        [req.company.id, party.id]
      ),
    ]);

    const ledgerParty = hoIncluded ? party : { ...party, opening_balance: 0 };
    const { entries, totals } = buildPartyLedgerEntries(ledgerParty, salesRows, purchaseRows, paymentRows, purchaseReturnRows);
    res.json({ party, entries, totals, scope: scopeInfo(sc) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query(`DELETE FROM parties WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'Cannot delete party with linked invoices or bills.' });
    }
    next(err);
  }
});

export default router;
