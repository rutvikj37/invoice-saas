import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { ADJUSTMENT_REASONS, postStockAdjustment } from '../services/stockAdjustmentService.js';
import { logAudit } from '../services/auditService.js';
import { assertBranchAllowed, branchAccess, branchFilter, branchScope, resolveBranch } from '../services/branchService.js';
import { moveBranchStock, stockByBranch } from '../services/branchStockService.js';

/**
 * Inventory masters and stock adjustments.
 *   /api/inventory/masters            item groups, categories and units (UQC)
 *   /api/inventory/adjustments        stock adjustments with reasons
 */
const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('items.write'));
router.use(branchScope());
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));

const KINDS = ['GROUP', 'CATEGORY', 'UNIT'];

/** GST Unique Quantity Codes most businesses need, seeded on first use. */
export const DEFAULT_UNITS = [
  ['Nos', 'NOS', 'Numbers'], ['Pcs', 'PCS', 'Pieces'], ['Box', 'BOX', 'Box'], ['Kg', 'KGS', 'Kilograms'],
  ['Gm', 'GMS', 'Grams'], ['Ltr', 'LTR', 'Litre'], ['Ml', 'MLT', 'Millilitre'], ['Mtr', 'MTR', 'Metres'],
  ['Sqft', 'SQF', 'Square feet'], ['Dozen', 'DOZ', 'Dozens'], ['Set', 'SET', 'Sets'], ['Pair', 'PRS', 'Pairs'],
  ['Bag', 'BAG', 'Bags'], ['Bottle', 'BTL', 'Bottles'], ['Roll', 'ROL', 'Rolls'], ['Ton', 'TON', 'Tonnes'],
  ['Hrs', 'OTH', 'Hours (services)'], ['Day', 'OTH', 'Days (services)'],
];

async function seedUnits(companyId) {
  const have = await query(`SELECT COUNT(*) AS n FROM item_masters WHERE company_id = ? AND kind = 'UNIT'`, [companyId]);
  if (Number(have[0].n) > 0) return;
  for (const [name, code, description] of DEFAULT_UNITS) {
    await query(`INSERT IGNORE INTO item_masters (company_id, kind, name, code, description) VALUES (?, 'UNIT', ?, ?, ?)`, [companyId, name, code, description]);
  }
}

// ------------------------------------------------------------------ Masters
router.get('/masters', async (req, res, next) => {
  try {
    await seedUnits(req.company.id);
    const rows = await query(
      `SELECT m.*,
         (SELECT COUNT(*) FROM items i WHERE i.company_id = m.company_id AND (
            (m.kind = 'GROUP' AND i.group_name = m.name) OR (m.kind = 'CATEGORY' AND i.category = m.name) OR (m.kind = 'UNIT' AND i.unit = m.name)
         )) AS item_count
       FROM item_masters m WHERE m.company_id = ? ORDER BY m.kind, m.name`,
      [req.company.id]
    );
    // Values already typed on items but not yet in the master list are offered too.
    const used = await query(
      `SELECT 'GROUP' AS kind, group_name AS name FROM items WHERE company_id = ? AND group_name IS NOT NULL AND group_name <> ''
       UNION SELECT 'CATEGORY', category FROM items WHERE company_id = ? AND category IS NOT NULL AND category <> ''
       UNION SELECT 'UNIT', unit FROM items WHERE company_id = ? AND unit IS NOT NULL AND unit <> ''`,
      [req.company.id, req.company.id, req.company.id]
    );
    const known = new Set(rows.map((r) => `${r.kind}|${r.name.toLowerCase()}`));
    const unlisted = used.filter((u) => !known.has(`${u.kind}|${String(u.name).toLowerCase()}`));
    res.json({ masters: rows, unlisted });
  } catch (err) {
    next(err);
  }
});

router.post('/masters', async (req, res, next) => {
  try {
    const kind = String(req.body.kind || '').toUpperCase();
    const name = String(req.body.name || '').trim().slice(0, 120);
    if (!KINDS.includes(kind)) return res.status(400).json({ error: 'Choose group, category or unit.' });
    if (!name) return res.status(400).json({ error: 'Name is required.' });
    const code = req.body.code ? String(req.body.code).trim().toUpperCase().slice(0, 20) : null;
    const description = req.body.description ? String(req.body.description).trim().slice(0, 255) : null;
    try {
      const ins = await query(`INSERT INTO item_masters (company_id, kind, name, code, description) VALUES (?, ?, ?, ?, ?)`, [req.company.id, kind, name, code, description]);
      const rows = await query(`SELECT * FROM item_masters WHERE id = ?`, [ins.insertId]);
      res.status(201).json({ master: rows[0] });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: `${name} already exists.` });
      throw e;
    }
  } catch (err) {
    next(err);
  }
});

router.put('/masters/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM item_masters WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const m = rows[0];
    const name = req.body.name !== undefined ? String(req.body.name || '').trim().slice(0, 120) : m.name;
    if (!name) return res.status(400).json({ error: 'Name is required.' });
    const code = req.body.code !== undefined ? (String(req.body.code || '').trim().toUpperCase().slice(0, 20) || null) : m.code;
    const description = req.body.description !== undefined ? (String(req.body.description || '').trim().slice(0, 255) || null) : m.description;
    await withTransaction(async (conn) => {
      await conn.execute(`UPDATE item_masters SET name = ?, code = ?, description = ? WHERE id = ?`, [name, code, description, m.id]);
      // Renaming carries over to every item that uses it.
      if (name !== m.name) {
        const col = m.kind === 'GROUP' ? 'group_name' : m.kind === 'CATEGORY' ? 'category' : 'unit';
        await conn.execute(`UPDATE items SET ${col} = ? WHERE company_id = ? AND ${col} = ?`, [name, req.company.id, m.name]);
      }
    }).catch((e) => {
      if (e.code === 'ER_DUP_ENTRY') {
        const err = new Error(`${name} already exists.`);
        err.status = 409;
        throw err;
      }
      throw e;
    });
    const out = await query(`SELECT * FROM item_masters WHERE id = ?`, [m.id]);
    res.json({ master: out[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/masters/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM item_masters WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found.' });
    const m = rows[0];
    const col = m.kind === 'GROUP' ? 'group_name' : m.kind === 'CATEGORY' ? 'category' : 'unit';
    const used = await query(`SELECT COUNT(*) AS n FROM items WHERE company_id = ? AND ${col} = ?`, [req.company.id, m.name]);
    if (Number(used[0].n) > 0) {
      return res.status(409).json({ error: `${m.name} is used by ${used[0].n} item(s). Change those items first.` });
    }
    await query(`DELETE FROM item_masters WHERE id = ?`, [m.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// -------------------------------------------------------------- Stock per branch
/** Every goods item with its quantity at each branch the caller may see. */
router.get('/stock-by-branch', async (req, res, next) => {
  try {
    const access = await branchAccess(req);
    const out = await stockByBranch(req.company.id, { branchIds: access.all ? null : access.ids, search: String(req.query.search || '').slice(0, 80) });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

// -------------------------------------------------------------- Adjustments
router.get('/adjustments/reasons', (_req, res) => res.json({ reasons: ADJUSTMENT_REASONS }));

router.get('/adjustments', async (req, res, next) => {
  try {
    const { itemId, reason, from, to } = req.query;
    let sql = `
      SELECT sa.*, u.full_name AS created_by_name,
        (SELECT COUNT(*) FROM stock_adjustment_items x WHERE x.adjustment_id = sa.id) AS line_count,
        (SELECT COALESCE(SUM(x.value), 0) FROM stock_adjustment_items x WHERE x.adjustment_id = sa.id) AS total_value,
        (SELECT GROUP_CONCAT(x.item_name ORDER BY x.id SEPARATOR ', ') FROM stock_adjustment_items x WHERE x.adjustment_id = sa.id) AS item_names
      FROM stock_adjustments sa LEFT JOIN users u ON u.id = sa.created_by
      WHERE sa.company_id = ?`;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'sa');
    sql += bf.sql;
    params.push(...bf.params);
    if (itemId) {
      sql += ` AND EXISTS (SELECT 1 FROM stock_adjustment_items x WHERE x.adjustment_id = sa.id AND x.item_id = ?)`;
      params.push(itemId);
    }
    if (reason) {
      sql += ` AND sa.reason = ?`;
      params.push(reason);
    }
    if (from) {
      sql += ` AND sa.adj_date >= ?`;
      params.push(String(from).slice(0, 10));
    }
    if (to) {
      sql += ` AND sa.adj_date <= ?`;
      params.push(String(to).slice(0, 10));
    }
    sql += ` ORDER BY sa.adj_date DESC, sa.id DESC LIMIT 500`;
    res.json({ adjustments: await query(sql, params) });
  } catch (err) {
    next(err);
  }
});

router.get('/adjustments/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM stock_adjustments WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Adjustment not found.' });
    const items = await query(`SELECT * FROM stock_adjustment_items WHERE adjustment_id = ? ORDER BY id`, [rows[0].id]);
    res.json({ adjustment: rows[0], items });
  } catch (err) {
    next(err);
  }
});

router.post('/adjustments', async (req, res, next) => {
  try {
    const reason = ADJUSTMENT_REASONS.includes(req.body.reason) ? req.body.reason : null;
    if (!reason) return res.status(400).json({ error: 'Choose a reason for the adjustment.' });
    const lines = (Array.isArray(req.body.lines) ? req.body.lines : [])
      .filter((l) => l.itemId && l.qty !== '' && l.qty !== null && l.qty !== undefined)
      .map((l) => ({ itemId: Number(l.itemId), mode: ['ADD', 'REMOVE', 'SET'].includes(l.mode) ? l.mode : 'ADD', qty: Number(l.qty) }));
    if (!lines.length) return res.status(400).json({ error: 'Add at least one item.' });
    if (lines.some((l) => !Number.isFinite(l.qty) || l.qty < 0)) return res.status(400).json({ error: 'Quantities must be zero or more.' });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date || '')) ? req.body.date : new Date().toISOString().slice(0, 10);
    const notes = req.body.notes ? String(req.body.notes).slice(0, 2000) : null;

    const branch = await resolveBranch(req);
    const result = await withTransaction((conn) => postStockAdjustment(conn, req.company.id, { date, reason, notes, lines, userId: req.user.id, branchId: branch?.id || null }));
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'STOCK_ADJUSTMENT',
      entityId: String(result.id),
      action: 'STOCK_ADJUSTED',
      details: { adjNumber: result.adjNumber, reason, lines: result.lines },
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/** Reverses a posted adjustment (puts each item's quantity back by the same change). */
router.post('/adjustments/:id/cancel', async (req, res, next) => {
  try {
    const out = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(`SELECT * FROM stock_adjustments WHERE id = ? AND company_id = ? FOR UPDATE`, [req.params.id, req.company.id]);
      if (!rows.length) return null;
      const adj = rows[0];
      if (adj.status === 'CANCELLED') return adj;
      await assertBranchAllowed(req, adj.branch_id);
      const [lines] = await conn.execute(`SELECT item_id, qty_change FROM stock_adjustment_items WHERE adjustment_id = ?`, [adj.id]);
      for (const l of lines) {
        await conn.execute(`UPDATE items SET stock_qty = GREATEST(0, stock_qty - ?) WHERE id = ? AND company_id = ?`, [l.qty_change, l.item_id, req.company.id]);
        if (adj.branch_id) await moveBranchStock(conn, req.company.id, adj.branch_id, l.item_id, -Number(l.qty_change));
      }
      await conn.execute(`UPDATE stock_adjustments SET status = 'CANCELLED' WHERE id = ?`, [adj.id]);
      return adj;
    });
    if (!out) return res.status(404).json({ error: 'Adjustment not found.' });
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'STOCK_ADJUSTMENT',
      entityId: String(out.id),
      action: 'STOCK_ADJUSTMENT_CANCELLED',
      details: { adjNumber: out.adj_number },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
