import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requireWritePermission } from '../middleware/auth.js';
import { calculateInvoiceTotals, getStateName, round2 } from '../services/gstEngine.js';
import { formatDocNumber } from '../services/docTypes.js';
import { logAudit } from '../services/auditService.js';
import { applyReturnToBill } from '../services/purchaseBillService.js';
import { assertBranchAllowed, branchFilter, branchScope, guardDocs, resolveBranch } from '../services/branchService.js';
import { moveBranchStockLines } from '../services/branchStockService.js';

/**
 * Purchase returns (debit note to vendor): goods sent back to a supplier.
 * Approving takes the quantities out of stock and lowers what is owed on the linked bill.
 */
const router = Router();
router.use(requireAuth, requireCompany);
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));
router.use(requireWritePermission('purchases.write'));
// Members limited to some branches only see and change returns of those branches.
router.use(branchScope(), guardDocs([[/^\/(\d+)(?:\/|$)/, 'purchase_returns']]));

function nextReturnNumber(company) {
  return formatDocNumber(company.pr_prefix || 'PR/{FY}/', company.next_pr_seq || 1, company.financial_year, company.number_digits ?? 3);
}

function ymd(v) {
  const s = String(v || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function moveStock(conn, companyId, lines, direction, branchId = null) {
  await moveBranchStockLines(conn, companyId, branchId, lines, direction);
  for (const l of lines) {
    const itemId = l.itemId ?? l.item_id;
    if (!itemId) continue;
    await conn.execute(
      `UPDATE items SET stock_qty = GREATEST(0, stock_qty + ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`,
      [direction * Number(l.qty || 0), itemId, companyId]
    );
  }
}

router.get('/', async (req, res, next) => {
  try {
    const { search, vendorId, billId } = req.query;
    let sql = `
      SELECT pr.*, p.name AS vendor_name, p.gstin AS vendor_gstin, pb.bill_number, pb.vendor_invoice_no
      FROM purchase_returns pr
      JOIN parties p ON p.id = pr.vendor_id
      LEFT JOIN purchase_bills pb ON pb.id = pr.bill_id
      WHERE pr.company_id = ?`;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'pr');
    sql += bf.sql;
    params.push(...bf.params);
    if (vendorId) {
      sql += ` AND pr.vendor_id = ?`;
      params.push(vendorId);
    }
    if (billId) {
      sql += ` AND pr.bill_id = ?`;
      params.push(billId);
    }
    if (search) {
      sql += ` AND (pr.return_number LIKE ? OR p.name LIKE ? OR pb.vendor_invoice_no LIKE ?)`;
      const t = `%${search}%`;
      params.push(t, t, t);
    }
    sql += ` ORDER BY pr.return_date DESC, pr.id DESC`;
    res.json({ returns: await query(sql, params) });
  } catch (err) {
    next(err);
  }
});

router.get('/next-number', async (req, res) => {
  res.json({ returnNumber: nextReturnNumber(req.company) });
});

router.get('/:id', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT pr.*, p.name AS vendor_name, p.gstin AS vendor_gstin, p.billing_address AS vendor_address,
              pb.bill_number, pb.vendor_invoice_no
       FROM purchase_returns pr
       JOIN parties p ON p.id = pr.vendor_id
       LEFT JOIN purchase_bills pb ON pb.id = pr.bill_id
       WHERE pr.id = ? AND pr.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Purchase return not found.' });
    const items = await query(`SELECT * FROM purchase_return_items WHERE return_id = ? ORDER BY id`, [rows[0].id]);
    res.json({ purchaseReturn: rows[0], items });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { vendorId, billId = null, reason = '', notes = '', items = [] } = req.body || {};
    if (!vendorId) return res.status(400).json({ error: 'Vendor is required.' });
    const clean = (Array.isArray(items) ? items : []).filter((l) => String(l.itemName || '').trim() && Number(l.qty) > 0);
    if (!clean.length) return res.status(400).json({ error: 'Add at least one item with a quantity to return.' });

    const vendors = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [vendorId, req.company.id]);
    if (!vendors.length) return res.status(404).json({ error: 'Vendor not found.' });
    const vendor = vendors[0];

    let bill = null;
    if (billId) {
      const b = await query(`SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? LIMIT 1`, [billId, req.company.id]);
      if (!b.length) return res.status(404).json({ error: 'Purchase bill not found.' });
      bill = b[0];
      try {
        await assertBranchAllowed(req, bill.branch_id);
      } catch (e) {
        return res.status(e.status || 403).json({ error: e.message });
      }
      if (Number(bill.vendor_id) !== Number(vendor.id)) return res.status(400).json({ error: 'That bill belongs to a different vendor.' });
      if (bill.status !== 'APPROVED') return res.status(400).json({ error: 'Returns can only be made against approved bills.' });

      // Never return more of an item than was bought on the bill (minus earlier returns).
      const billed = await query(`SELECT item_id, SUM(qty) AS qty FROM purchase_bill_items WHERE bill_id = ? AND item_id IS NOT NULL GROUP BY item_id`, [bill.id]);
      const prior = await query(
        `SELECT pri.item_id, SUM(pri.qty) AS qty FROM purchase_return_items pri
         JOIN purchase_returns pr ON pr.id = pri.return_id
         WHERE pr.bill_id = ? AND pr.status = 'APPROVED' AND pri.item_id IS NOT NULL GROUP BY pri.item_id`,
        [bill.id]
      );
      const left = new Map(billed.map((r) => [String(r.item_id), Number(r.qty)]));
      for (const p of prior) left.set(String(p.item_id), (left.get(String(p.item_id)) || 0) - Number(p.qty));
      const want = new Map();
      for (const l of clean) if (l.itemId) want.set(String(l.itemId), (want.get(String(l.itemId)) || 0) + Number(l.qty));
      for (const [itemId, qty] of want) {
        if (!left.has(itemId)) return res.status(400).json({ error: 'An item being returned is not on the selected bill.' });
        if (qty - left.get(itemId) > 0.0005) {
          const name = clean.find((l) => String(l.itemId) === itemId)?.itemName;
          return res.status(400).json({ error: `Cannot return ${qty} of ${name}: only ${round2(left.get(itemId))} left on this bill.` });
        }
      }
    }

    const posCode = String(req.body.placeOfSupplyCode || bill?.place_of_supply_code || vendor.state_code || req.company.state_code || '27').padStart(2, '0');
    const calc = calculateInvoiceTotals({
      companyStateCode: req.company.state_code || '27',
      placeOfSupplyCode: posCode,
      priceMode: 'EXCLUSIVE',
      autoRoundOff: Boolean(req.company.auto_round_off),
      items: clean.map((l) => ({
        itemId: l.itemId || null,
        itemName: String(l.itemName).trim(),
        hsnSac: l.hsnSac || '',
        qty: Number(l.qty),
        unit: l.unit || 'Nos',
        rate: Number(l.rate || 0),
        discountPct: 0,
        gstRate: Number(l.gstRate ?? 18),
      })),
    });
    const returnDate = ymd(req.body.returnDate) || new Date().toISOString().slice(0, 10);

    // Goods go back from the branch that bought them (the bill's), else the branch being worked in.
    const branchId = bill?.branch_id || (await resolveBranch(req))?.id || null;
    const created = await withTransaction(async (conn) => {
      const [cRows] = await conn.execute(`SELECT * FROM companies WHERE id = ? FOR UPDATE`, [req.company.id]);
      const fresh = cRows[0];
      const returnNumber = nextReturnNumber(fresh);
      const [ins] = await conn.execute(
        `INSERT INTO purchase_returns (company_id, vendor_id, bill_id, return_number, financial_year, return_date,
           place_of_supply_code, place_of_supply_name, supply_type, taxable_total, cgst_total, sgst_total, igst_total,
           round_off, grand_total, reason, notes, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?)`,
        [
          req.company.id, vendor.id, bill?.id || null, returnNumber, fresh.financial_year, returnDate,
          posCode, getStateName(posCode), calc.supplyType, calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal,
          calc.roundOff, calc.grandTotal, String(reason || '').slice(0, 200) || null, notes || null, req.user.id,
        ]
      );
      for (const l of calc.items) {
        await conn.execute(
          `INSERT INTO purchase_return_items (return_id, item_id, item_name, hsn_sac, qty, unit, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ins.insertId, l.itemId || null, l.itemName, l.hsnSac || null, l.qty, l.unit, l.rate, l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal]
        );
      }
      await conn.execute(`UPDATE purchase_returns SET branch_id = ? WHERE id = ?`, [branchId, ins.insertId]);
      await moveStock(conn, req.company.id, calc.items, -1, branchId);
      await applyReturnToBill(conn, req.company.id, bill?.id, calc.grandTotal, 1);
      await conn.execute(`UPDATE companies SET next_pr_seq = next_pr_seq + 1 WHERE id = ?`, [req.company.id]);
      return { id: ins.insertId, returnNumber };
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PURCHASE_RETURN',
      entityId: String(created.id),
      action: 'PURCHASE_RETURN_CREATED',
      details: { returnNumber: created.returnNumber, billId: bill?.id || null, grandTotal: calc.grandTotal },
    });
    const rows = await query(`SELECT * FROM purchase_returns WHERE id = ?`, [created.id]);
    res.status(201).json({ purchaseReturn: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const done = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(`SELECT * FROM purchase_returns WHERE id = ? AND company_id = ? FOR UPDATE`, [req.params.id, req.company.id]);
      if (!rows.length) return null;
      const pr = rows[0];
      if (pr.status === 'CANCELLED') return pr;
      const [lines] = await conn.execute(`SELECT item_id, qty FROM purchase_return_items WHERE return_id = ?`, [pr.id]);
      await moveStock(conn, req.company.id, lines, +1, pr.branch_id);
      await applyReturnToBill(conn, req.company.id, pr.bill_id, pr.grand_total, -1);
      await conn.execute(`UPDATE purchase_returns SET status = 'CANCELLED' WHERE id = ?`, [pr.id]);
      return pr;
    });
    if (!done) return res.status(404).json({ error: 'Purchase return not found.' });
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PURCHASE_RETURN',
      entityId: String(done.id),
      action: 'PURCHASE_RETURN_CANCELLED',
      details: { returnNumber: done.return_number },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
