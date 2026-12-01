import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const expenses = await query(
      `SELECT * FROM expenses WHERE company_id = ? ORDER BY expense_date DESC, id DESC`,
      [req.company.id]
    );
    const summaryRows = await query(
      `SELECT
         COALESCE(SUM(taxable_amount), 0) AS total_taxable,
         COALESCE(SUM(cgst_amount + sgst_amount + igst_amount), 0) AS total_gst,
         COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS eligible_itc,
         COALESCE(SUM(total_amount), 0) AS total_spend
       FROM expenses WHERE company_id = ?`,
      [req.company.id]
    );
    res.json({ expenses, summary: summaryRows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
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
      notes = '',
    } = req.body;

    const taxable = round2(taxableAmount);
    if (!vendorName || !taxable || taxable <= 0) {
      return res.status(400).json({ error: 'Vendor name and positive taxable amount are required.' });
    }
    const rate = Number(gstRate || 0);
    const totalTax = round2((taxable * rate) / 100);
    const cgst = supplyType === 'INTRA_STATE' ? round2(totalTax / 2) : 0;
    const sgst = supplyType === 'INTRA_STATE' ? round2(totalTax - cgst) : 0;
    const igst = supplyType === 'INTER_STATE' ? totalTax : 0;
    const total = round2(taxable + totalTax);

    const ins = await query(
      `INSERT INTO expenses (company_id, category, vendor_name, vendor_gstin, expense_date, taxable_amount, gst_rate, cgst_amount, sgst_amount, igst_amount, total_amount, payment_mode, itc_eligible, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, category, vendorName, vendorGstin.toUpperCase(), expenseDate || new Date().toISOString().slice(0, 10), taxable, rate, cgst, sgst, igst, total, paymentMode, itcEligible ? 1 : 0, notes, req.user.id]
    );
    const rows = await query(`SELECT * FROM expenses WHERE id = ?`, [ins.insertId]);
    res.status(201).json({ expense: rows[0] });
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
