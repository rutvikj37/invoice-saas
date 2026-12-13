import { Router } from 'express';
import { branchFilter, branchScope, guardDocs, resolveBranch } from '../services/branchService.js';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';
import { addPeriod } from '../services/recurringService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(branchScope(), guardDocs([[/^\/(\d+)(?:\/|$)/, 'expenses']]));
router.use(requireWritePermission('expenses.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const bf = await branchFilter(req, 'e');
    const expenses = await query(
      `SELECT e.* FROM expenses e WHERE e.company_id = ?${bf.sql} ORDER BY e.expense_date DESC, e.id DESC`,
      [req.company.id, ...bf.params]
    );
    const summaryRows = await query(
      `SELECT
         COALESCE(SUM(taxable_amount), 0) AS total_taxable,
         COALESCE(SUM(cgst_amount + sgst_amount + igst_amount), 0) AS total_gst,
         COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS eligible_itc,
         COALESCE(SUM(total_amount), 0) AS total_spend
       FROM expenses e WHERE e.company_id = ?${bf.sql}`,
      [req.company.id, ...bf.params]
    );
    res.json({ expenses, summary: summaryRows[0] });
  } catch (err) {
    next(err);
  }
});

const RECURRING_FREQS = ['NONE', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];

function buildExpense(body) {
  const {
    category = 'Office & Operations',
    vendorName,
    vendorGstin = '',
    expenseDate,
    taxableAmount,
    gstRate = 18,
    supplyType = 'INTRA_STATE',
    paymentMode = 'UPI',
    itcEligible = true,
    tdsSection = null,
    tdsRate = 0,
    notes = '',
    recurringFrequency = 'NONE',
    recurringEndDate = null,
    reverseCharge = false,
  } = body;
  const taxable = round2(taxableAmount);
  const missing = [];
  if (!String(vendorName || '').trim()) missing.push('Vendor');
  if (!taxable || taxable <= 0) missing.push('Taxable amount');
  if (missing.length) {
    return { error: `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} required.` };
  }
  const rate = Number(gstRate || 0);
  const totalTax = round2((taxable * rate) / 100);
  const intra = supplyType !== 'INTER_STATE';
  const cgst = intra ? round2(totalTax / 2) : 0;
  const sgst = intra ? round2(totalTax - cgst) : 0;
  const igst = intra ? 0 : totalTax;
  // Reverse charge: the vendor bills without GST; we pay that GST to the government ourselves.
  const rcm = Boolean(reverseCharge) && totalTax > 0;
  const totalAmount = rcm ? taxable : round2(taxable + totalTax);
  const safeTdsRate = round2(Math.min(30, Math.max(0, Number(tdsRate || 0))));
  const tdsAmount = safeTdsRate > 0 ? round2((taxable * safeTdsRate) / 100) : 0;
  const netPayable = round2(Math.max(0, totalAmount - tdsAmount));
  const date = String(expenseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const freq = RECURRING_FREQS.includes(recurringFrequency) ? recurringFrequency : 'NONE';
  const endDate = freq === 'NONE' || !recurringEndDate ? null : String(recurringEndDate).slice(0, 10);
  if (endDate && endDate < date) {
    return { error: 'Stop after date cannot be earlier than the expense date.' };
  }
  return {
    values: {
      category,
      vendor_name: String(vendorName).trim(),
      vendor_gstin: String(vendorGstin || '').toUpperCase(),
      expense_date: date,
      taxable_amount: taxable,
      gst_rate: rate,
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      total_amount: totalAmount,
      tds_section: safeTdsRate > 0 && tdsSection ? String(tdsSection).trim().slice(0, 20) : null,
      tds_rate: safeTdsRate,
      tds_amount: tdsAmount,
      net_payable: netPayable,
      payment_mode: paymentMode,
      itc_eligible: itcEligible ? 1 : 0,
      reverse_charge: rcm ? 1 : 0,
      notes,
      supply_type: intra ? 'INTRA_STATE' : 'INTER_STATE',
      recurring_frequency: freq,
      recurring_active: freq === 'NONE' ? 0 : 1,
      next_recurring_date: freq === 'NONE' ? null : addPeriod(date, freq, Number(date.slice(8, 10))),
      recurring_end_date: endDate,
      recurring_anchor_day: freq === 'NONE' ? null : Number(date.slice(8, 10)),
    },
  };
}

router.post('/', async (req, res, next) => {
  try {
    const built = buildExpense(req.body);
    if (built.error) return res.status(400).json({ error: built.error });
    const v = { ...built.values, branch_id: (await resolveBranch(req)).id };
    const cols = Object.keys(v);
    const ins = await query(
      `INSERT INTO expenses (company_id, created_by, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`,
      [req.company.id, req.user.id, ...cols.map((c) => v[c])]
    );
    const rows = await query(`SELECT * FROM expenses WHERE id = ?`, [ins.insertId]);
    res.status(201).json({ expense: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const existing = await query(`SELECT * FROM expenses WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!existing.length) return res.status(404).json({ error: 'Expense not found.' });
    const built = buildExpense(req.body);
    if (built.error) return res.status(400).json({ error: built.error });
    const v = built.values;
    // Keep the existing schedule position unless the frequency changed.
    if (v.recurring_frequency === existing[0].recurring_frequency && existing[0].next_recurring_date) {
      v.next_recurring_date = existing[0].next_recurring_date;
    }
    if (req.body.recurringActive !== undefined && v.recurring_frequency !== 'NONE') {
      v.recurring_active = req.body.recurringActive ? 1 : 0;
    }
    const cols = Object.keys(v);
    await query(
      `UPDATE expenses SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = NOW() WHERE id = ? AND company_id = ?`,
      [...cols.map((c) => v[c]), req.params.id, req.company.id]
    );
    const rows = await query(`SELECT * FROM expenses WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Expense not found.' });
    res.json({ expense: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/stop-recurring', async (req, res, next) => {
  try {
    await query(`UPDATE expenses SET recurring_active = 0 WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query(`DELETE FROM expenses WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
