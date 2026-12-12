import { query } from '../db/pool.js';
import { round2 } from './gstEngine.js';

/**
 * Stock per branch.
 *
 * items.stock_qty is the company total and every existing stock movement keeps
 * updating it. item_branch_stock holds the quantity at each branch other than the
 * head office. The head office holds the rest:
 *
 *   head office = total − Σ other branches − goods in transit
 *
 * so opening stock, imports and every head-office document need no change, and a
 * company with one branch behaves exactly as before. Goods in transit (a transfer
 * that was dispatched but not yet received) still count in the company total —
 * they are the company's — but belong to no branch until received.
 */

const n = (v) => Number(v || 0);
const q3 = (v) => Math.round(n(v) * 1000) / 1000;

async function run(conn, sql, params) {
  if (conn) return (await conn.execute(sql, params))[0];
  return query(sql, params);
}

/** Head office id of a company (the branch row with is_default = 1). */
export async function headOfficeId(conn, companyId) {
  const rows = await run(conn, `SELECT id FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [companyId]);
  return rows[0] ? Number(rows[0].id) : null;
}

/** True when stock for this branch is kept as its own row (any branch but the head office). */
async function ownRow(conn, companyId, branchId) {
  if (!branchId) return false;
  const ho = await headOfficeId(conn, companyId);
  return Number(branchId) !== ho;
}

/**
 * Moves stock at one branch by `delta` (inside the caller's transaction). The
 * company total is moved by the caller's own UPDATE items, as before.
 * A NULL branch or the head office needs nothing: it holds the remainder.
 */
export async function moveBranchStock(conn, companyId, branchId, itemId, delta) {
  if (!itemId || !n(delta)) return;
  if (!(await ownRow(conn, companyId, branchId))) return;
  const [it] = await run(conn, `SELECT item_type FROM items WHERE id = ? AND company_id = ?`, [itemId, companyId]);
  if (!it || it.item_type !== 'GOODS') return;
  await run(
    conn,
    `INSERT INTO item_branch_stock (item_id, branch_id, company_id, qty) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty)`,
    [itemId, Number(branchId), companyId, q3(delta)]
  );
}

/** Same as moveBranchStock for a list of document lines ({ itemId|item_id, qty }). */
export async function moveBranchStockLines(conn, companyId, branchId, lines, sign) {
  if (!(await ownRow(conn, companyId, branchId))) return;
  for (const l of lines || []) {
    const itemId = l.itemId ?? l.item_id;
    if (itemId) await moveBranchStock(conn, companyId, branchId, itemId, sign * n(l.qty));
  }
}

/** Quantity in transit per item (dispatched, not yet received). */
async function inTransit(conn, companyId, itemIds = null) {
  const filter = itemIds?.length ? ` AND i.item_id IN (${itemIds.map(() => '?').join(',')})` : '';
  const rows = await run(
    conn,
    `SELECT i.item_id, SUM(i.qty) AS q FROM stock_transfer_items i JOIN stock_transfers t ON t.id = i.transfer_id
     WHERE t.company_id = ? AND t.status = 'IN_TRANSIT'${filter} GROUP BY i.item_id`,
    [companyId, ...(itemIds || [])]
  );
  return new Map(rows.map((r) => [Number(r.item_id), n(r.q)]));
}

/**
 * Quantity of one item at one branch. With `lock` the item row is locked
 * (FOR UPDATE) so two dispatches cannot both take the last units.
 */
export async function branchQty(conn, companyId, branchId, itemId, { lock = false } = {}) {
  const [it] = await run(conn, `SELECT stock_qty FROM items WHERE id = ? AND company_id = ?${lock ? ' FOR UPDATE' : ''}`, [itemId, companyId]);
  if (!it) return 0;
  if (await ownRow(conn, companyId, branchId)) {
    const [r] = await run(conn, `SELECT qty FROM item_branch_stock WHERE item_id = ? AND branch_id = ?`, [itemId, Number(branchId)]);
    return q3(r?.qty);
  }
  const [others] = await run(conn, `SELECT COALESCE(SUM(qty), 0) AS q FROM item_branch_stock WHERE item_id = ?`, [itemId]);
  const transit = (await inTransit(conn, companyId, [Number(itemId)])).get(Number(itemId)) || 0;
  return q3(n(it.stock_qty) - n(others.q) - transit);
}

/**
 * Stock of every goods item per branch: { branches, items: [{ id, name, ..., total,
 * inTransit, byBranch: { [branchId]: qty } }] }. `branchIds` limits the columns
 * to the branches the caller may see.
 */
export async function stockByBranch(companyId, { branchIds = null, search = '' } = {}) {
  const branches = await query(`SELECT id, name, code, is_default FROM branches WHERE company_id = ? ORDER BY is_default DESC, name`, [companyId]);
  const ho = branches.find((b) => Number(b.is_default) === 1);
  const params = [companyId];
  let filter = '';
  if (search) {
    filter = ' AND (name LIKE ? OR sku LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }
  const items = await query(
    `SELECT id, name, sku, unit, stock_qty, low_stock_alert, purchase_price FROM items WHERE company_id = ? AND item_type = 'GOODS'${filter} ORDER BY name`,
    params
  );
  const rows = await query(`SELECT item_id, branch_id, qty FROM item_branch_stock WHERE company_id = ?`, [companyId]);
  const transit = await inTransit(null, companyId);
  const at = new Map();
  for (const r of rows) {
    if (!at.has(r.item_id)) at.set(r.item_id, {});
    at.get(r.item_id)[r.branch_id] = n(r.qty);
  }
  const visible = branchIds ? branches.filter((b) => branchIds.includes(Number(b.id))) : branches;
  return {
    branches: visible.map((b) => ({ id: Number(b.id), name: b.name, code: b.code, isHeadOffice: Number(b.is_default) === 1 })),
    items: items.map((it) => {
      const own = at.get(it.id) || {};
      const others = Object.values(own).reduce((a, v) => a + v, 0);
      const moving = transit.get(Number(it.id)) || 0;
      const byBranch = {};
      for (const b of visible) {
        byBranch[b.id] = ho && Number(b.id) === Number(ho.id) ? q3(n(it.stock_qty) - others - moving) : q3(own[b.id]);
      }
      return {
        id: it.id,
        name: it.name,
        sku: it.sku,
        unit: it.unit,
        lowStockAlert: n(it.low_stock_alert),
        purchasePrice: n(it.purchase_price),
        total: q3(it.stock_qty),
        inTransit: q3(moving),
        byBranch,
        value: round2(n(it.stock_qty) * n(it.purchase_price)),
      };
    }),
  };
}
