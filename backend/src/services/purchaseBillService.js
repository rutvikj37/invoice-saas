import { round2 } from './gstEngine.js';
import { advanceSeries as bumpSeries, lockedNumbering, stampBranch } from './branchService.js';
import { moveBranchStock } from './branchStockService.js';

/**
 * Inserts an approved/draft purchase bill with its lines inside an open transaction,
 * increments stock for approved bills and advances the purchase numbering series.
 */
export async function insertPurchaseBill(conn, company, {
  vendorId,
  vendorInvoiceNo,
  billDate,
  dueDate,
  posCode,
  posName,
  calc,
  tdsSection = null,
  status = 'APPROVED',
  entrySource = 'MANUAL',
  aiScanId = null,
  notes = '',
  userId,
  // Migration options (Tally / historical imports)
  billNumber: billNumberOverride = null,
  financialYear = null,
  moveStock = true,
  advanceSeries = true,
  externalRef = null,
  importSource = null,
  billRef = null,
}) {
  const fresh = await lockedNumbering(conn, company);
  const billNumber = billNumberOverride || `${fresh.purchase_prefix || 'PUR-'}${fresh.next_purchase_seq || 1}`;
  const today = new Date().toISOString().slice(0, 10);

  const [ins] = await conn.execute(
    `INSERT INTO purchase_bills (
      company_id, vendor_id, bill_number, vendor_invoice_no, financial_year, bill_date, due_date,
      place_of_supply_code, place_of_supply_name, supply_type,
      taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total,
      tds_section, tds_rate, tds_amount, tcs_rate, tcs_amount,
      paid_amount, balance_due, status, payment_status, entry_source, ai_scan_id, notes, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'UNPAID', ?, ?, ?, ?)`,
    [
      company.id, vendorId, billNumber, vendorInvoiceNo, financialYear || fresh.financial_year,
      billDate || today, dueDate || billDate || today,
      posCode, posName, calc.supplyType,
      calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal, calc.roundOff, calc.grandTotal,
      tdsSection || null, calc.tdsRate || 0, calc.tdsAmount || 0, calc.tcsRate || 0, calc.tcsAmount || 0,
      calc.amountDue ?? calc.netPayable ?? calc.grandTotal, status, entrySource, aiScanId, notes, userId,
    ]
  );
  for (const l of calc.items) {
    await conn.execute(
      `INSERT INTO purchase_bill_items (bill_id, item_id, item_name, hsn_sac, qty, unit, rate, discount_pct, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ins.insertId, l.itemId, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, Number(l.discountPct || 0), l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal]
    );
    if (moveStock && status === 'APPROVED' && l.itemId) {
      await conn.execute(
        `UPDATE items SET stock_qty = stock_qty + ? WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`,
        [l.qty, l.itemId, company.id]
      );
      await moveBranchStock(conn, company.id, company.__branch?.id || null, l.itemId, Number(l.qty || 0));
    }
  }
  if (externalRef || importSource || billRef) {
    await conn.execute(`UPDATE purchase_bills SET external_ref = ?, import_source = ?, bill_ref = ? WHERE id = ?`, [externalRef, importSource, billRef, ins.insertId]);
  }
  await stampBranch(conn, 'purchase_bills', ins.insertId, company);
  if (advanceSeries) await bumpSeries(conn, company, 'next_purchase_seq');
  if (aiScanId) {
    await conn.execute(
      `UPDATE ai_bill_scans SET status = 'APPROVED', linked_bill_id = ?, matched_vendor_id = ? WHERE id = ? AND company_id = ?`,
      [ins.insertId, vendorId, aiScanId, company.id]
    );
  }
  return { billId: ins.insertId, billNumber };
}

/** Applies (+1) or reverses (-1) a return's value on its bill's balance. */
export async function applyReturnToBill(conn, companyId, billId, amount, sign) {
  if (!billId) return;
  const [rows] = await conn.execute(`SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? FOR UPDATE`, [billId, companyId]);
  if (!rows.length) return;
  const bill = rows[0];
  const returned = Math.max(0, round2(Number(bill.returned_amount || 0) + sign * Number(amount || 0)));
  const net = Math.max(0, round2(Number(bill.grand_total || 0) + Number(bill.tcs_amount || 0) - Number(bill.tds_amount || 0)));
  const paid = Number(bill.paid_amount || 0);
  const balance = Math.max(0, round2(net - paid - returned));
  const status = balance <= 0.01 ? 'PAID' : paid + returned > 0.01 ? 'PARTIAL' : 'UNPAID';
  await conn.execute(`UPDATE purchase_bills SET returned_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [returned, balance, status, bill.id]);
}
