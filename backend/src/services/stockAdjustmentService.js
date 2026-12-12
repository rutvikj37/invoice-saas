import { round2 } from './gstEngine.js';
import { formatDocNumber } from './docTypes.js';
import { branchQty, moveBranchStock } from './branchStockService.js';

export const ADJUSTMENT_REASONS = [
  'Stock count correction',
  'Damaged',
  'Expired',
  'Lost / theft',
  'Opening stock',
  'Internal use',
  'Sample / free issue',
  'Found / surplus',
  'Other',
];

/**
 * Posts a stock adjustment inside an open transaction.
 * lines: [{ itemId, mode: 'ADD' | 'REMOVE' | 'SET', qty }]
 * Each line records quantity before, the change and quantity after, valued at purchase price.
 *
 * branchId: the branch whose stock is counted. Before/after are that branch's quantities
 * and only it changes. Left out (undefined), quantities are the company total and the
 * change lands in the head office — the behaviour of the item form's quantity field.
 */
export async function postStockAdjustment(conn, companyId, { date, reason, notes = null, lines, userId, branchId = undefined }) {
  const byBranch = branchId !== undefined;
  const [cRows] = await conn.execute(`SELECT adj_prefix, next_adj_seq, financial_year, number_digits FROM companies WHERE id = ? FOR UPDATE`, [companyId]);
  const c = cRows[0];
  const adjNumber = formatDocNumber(c.adj_prefix || 'ADJ/{FY}/', c.next_adj_seq || 1, c.financial_year, c.number_digits ?? 3);

  const prepared = [];
  for (const l of lines) {
    const [rows] = await conn.execute(
      `SELECT id, name, unit, stock_qty, purchase_price, item_type FROM items WHERE id = ? AND company_id = ? FOR UPDATE`,
      [l.itemId, companyId]
    );
    if (!rows.length) {
      const err = new Error('An item in this adjustment was not found.');
      err.status = 400;
      throw err;
    }
    const it = rows[0];
    if (it.item_type !== 'GOODS') {
      const err = new Error(`${it.name} is a service and has no stock.`);
      err.status = 400;
      throw err;
    }
    const before = byBranch ? await branchQty(conn, companyId, branchId, it.id) : Number(it.stock_qty || 0);
    const qty = Number(l.qty || 0);
    let after = l.mode === 'SET' ? qty : l.mode === 'REMOVE' ? before - qty : before + qty;
    after = Math.round(after * 1000) / 1000;
    if (after < 0) {
      const err = new Error(`${it.name}: cannot remove ${qty} — only ${before} in stock${byBranch ? ' at this branch' : ''}.`);
      err.status = 400;
      throw err;
    }
    const change = Math.round((after - before) * 1000) / 1000;
    if (change === 0) continue;
    prepared.push({ it, before, change, after, rate: Number(it.purchase_price || 0) });
  }
  if (!prepared.length) {
    const err = new Error('Nothing to adjust — every quantity is unchanged.');
    err.status = 400;
    throw err;
  }

  const [ins] = await conn.execute(
    `INSERT INTO stock_adjustments (company_id, adj_number, adj_date, reason, notes, status, created_by, branch_id) VALUES (?, ?, ?, ?, ?, 'POSTED', ?, ?)`,
    [companyId, adjNumber, date, reason, notes, userId || null, branchId || null]
  );
  for (const p of prepared) {
    await conn.execute(
      `INSERT INTO stock_adjustment_items (adjustment_id, item_id, item_name, unit, qty_before, qty_change, qty_after, rate, value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ins.insertId, p.it.id, p.it.name, p.it.unit, p.before, p.change, p.after, p.rate, round2(p.change * p.rate)]
    );
    await conn.execute(`UPDATE items SET stock_qty = GREATEST(0, stock_qty + ?) WHERE id = ?`, [p.change, p.it.id]);
    if (byBranch) await moveBranchStock(conn, companyId, branchId, p.it.id, p.change);
  }
  await conn.execute(`UPDATE companies SET next_adj_seq = next_adj_seq + 1 WHERE id = ?`, [companyId]);
  return { id: ins.insertId, adjNumber, lines: prepared.length };
}
