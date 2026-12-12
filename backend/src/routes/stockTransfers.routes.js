import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';
import { formatDocNumber } from '../services/docTypes.js';
import { logAudit } from '../services/auditService.js';
import { branchAccess, branchScope, getBranch, noteBranch } from '../services/branchService.js';
import { branchQty, moveBranchStock } from '../services/branchStockService.js';

/**
 * Stock transfers between branches: /api/stock-transfers
 *
 *   DRAFT ──dispatch──▶ IN_TRANSIT ──receive──▶ RECEIVED
 *     │                    │
 *     └──────cancel────────┴──▶ CANCELLED (goods in transit go back to the sender)
 *
 * Dispatch takes the goods out of the sending branch, receive puts them into the
 * receiving one; in between they are "in transit" (still counted in the company
 * total). Between branches on the same GSTIN the document is a delivery challan;
 * between different GSTINs it is a branch transfer invoice with GST (IGST when the
 * states differ, CGST + SGST otherwise).
 */
const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('items.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));
router.use(branchScope());

const fail = (status, message) => Object.assign(new Error(message), { status });
const n = (v) => Number(v || 0);
const q3 = (v) => Math.round(n(v) * 1000) / 1000;
const ymd = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);

function gstinOf(branch, company) {
  return String(branch?.gstin || company.gstin || '').trim().toUpperCase();
}
function stateOf(branch, company) {
  return String(branch?.state_code || company.state_code || '').padStart(2, '0');
}

async function canUse(req, branchId) {
  const access = await branchAccess(req);
  return access.all || access.ids.includes(Number(branchId));
}

async function mustUse(req, branch, what) {
  if (!(await canUse(req, branch.id))) throw fail(403, `You don't have access to the ${branch.name} branch, so you can't ${what}.`);
}

function audit(req, t, action, details = {}) {
  return logAudit({
    companyId: req.company.id,
    userId: req.user.id,
    actorName: req.user.full_name,
    entityType: 'STOCK_TRANSFER',
    entityId: String(t.id),
    action,
    details: { transferNumber: t.transfer_number, ...details },
  }).catch(() => {});
}

async function loadTransfer(companyId, id) {
  const rows = await query(
    `SELECT t.*, fb.name AS from_branch_name, fb.code AS from_branch_code, tb.name AS to_branch_name, tb.code AS to_branch_code,
            cu.full_name AS created_by_name, du.full_name AS dispatched_by_name, ru.full_name AS received_by_name
     FROM stock_transfers t
     JOIN branches fb ON fb.id = t.from_branch_id
     JOIN branches tb ON tb.id = t.to_branch_id
     LEFT JOIN users cu ON cu.id = t.created_by
     LEFT JOIN users du ON du.id = t.dispatched_by
     LEFT JOIN users ru ON ru.id = t.received_by
     WHERE t.id = ? AND t.company_id = ? LIMIT 1`,
    [id, companyId]
  );
  if (!rows.length) return null;
  const items = await query(`SELECT * FROM stock_transfer_items WHERE transfer_id = ? ORDER BY id`, [rows[0].id]);
  return { transfer: rows[0], items };
}

/** Only someone who can see the sending or the receiving branch may open a transfer. */
async function assertCanSee(req, t) {
  if ((await canUse(req, t.from_branch_id)) || (await canUse(req, t.to_branch_id))) return;
  throw fail(403, "This transfer is between branches you don't have access to.");
}

router.get('/', async (req, res, next) => {
  try {
    const access = await branchAccess(req);
    const params = [req.company.id];
    let sql = `
      SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name,
        (SELECT COUNT(*) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS line_count,
        (SELECT COALESCE(SUM(i.qty), 0) FROM stock_transfer_items i WHERE i.transfer_id = t.id) AS total_qty
      FROM stock_transfers t
      JOIN branches fb ON fb.id = t.from_branch_id
      JOIN branches tb ON tb.id = t.to_branch_id
      WHERE t.company_id = ?`;
    if (!access.all) {
      if (!access.ids.length) return res.json({ transfers: [] });
      const marks = access.ids.map(() => '?').join(',');
      sql += ` AND (t.from_branch_id IN (${marks}) OR t.to_branch_id IN (${marks}))`;
      params.push(...access.ids, ...access.ids);
    }
    const hdr = req.get('X-Branch-Id');
    if (hdr && hdr !== 'all' && (access.all || access.ids.includes(Number(hdr)))) {
      sql += ` AND (t.from_branch_id = ? OR t.to_branch_id = ?)`;
      params.push(Number(hdr), Number(hdr));
    }
    if (['DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'].includes(req.query.status)) {
      sql += ` AND t.status = ?`;
      params.push(req.query.status);
    }
    sql += ` ORDER BY t.transfer_date DESC, t.id DESC LIMIT 500`;
    res.json({ transfers: await query(sql, params) });
  } catch (err) {
    next(err);
  }
});

/** Every active branch (a transfer can go to a branch the sender doesn't manage). */
router.get('/branches', async (req, res, next) => {
  try {
    const access = await branchAccess(req);
    const rows = await query(
      `SELECT id, name, code, is_default, gstin, state_code, state_name FROM branches WHERE company_id = ? AND is_active = 1 ORDER BY is_default DESC, name`,
      [req.company.id]
    );
    res.json({ branches: rows.map((b) => ({ ...b, gstin: b.gstin || req.company.gstin || null, canSend: access.all || access.ids.includes(Number(b.id)) })) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    const doc = await loadTransfer(req.company.id, req.params.id);
    if (!doc) return res.status(404).json({ error: 'Transfer not found.' });
    await assertCanSee(req, doc.transfer);
    const company = (await query(`SELECT legal_name, gstin, state_code, state_name, address, city, pincode FROM companies WHERE id = ?`, [req.company.id]))[0] || {};
    const from = await getBranch(req.company.id, doc.transfer.from_branch_id);
    const to = await getBranch(req.company.id, doc.transfer.to_branch_id);
    res.json({ ...doc, company, fromBranch: from, toBranch: to });
  } catch (err) {
    next(err);
  }
});

/** Prices and taxes the lines, given the two branches. */
async function priceLines(companyId, rawLines, kind, supplyType) {
  const clean = (Array.isArray(rawLines) ? rawLines : [])
    .filter((l) => l && l.itemId && n(l.qty) > 0)
    .map((l) => ({ itemId: Number(l.itemId), qty: q3(l.qty), rate: l.rate === '' || l.rate === undefined || l.rate === null ? null : n(l.rate) }));
  if (!clean.length) throw fail(400, 'Add at least one item with a quantity above zero.');
  const merged = new Map();
  for (const l of clean) {
    const prev = merged.get(l.itemId);
    merged.set(l.itemId, prev ? { ...prev, qty: q3(prev.qty + l.qty) } : l);
  }
  const out = [];
  for (const l of merged.values()) {
    const [it] = await query(`SELECT id, name, hsn_sac, unit, purchase_price, gst_rate, item_type FROM items WHERE id = ? AND company_id = ?`, [l.itemId, companyId]);
    if (!it) throw fail(400, 'An item on this transfer was not found.');
    if (it.item_type !== 'GOODS') throw fail(400, `${it.name} is a service — only goods can be transferred.`);
    const rate = round2(l.rate ?? n(it.purchase_price));
    if (rate < 0) throw fail(400, `${it.name}: the rate can't be negative.`);
    const taxable = round2(rate * l.qty);
    const gstRate = kind === 'TRANSFER_INVOICE' ? n(it.gst_rate) : 0;
    const tax = round2((taxable * gstRate) / 100);
    const igst = supplyType === 'INTER' ? tax : 0;
    const cgst = supplyType === 'INTER' ? 0 : round2(tax / 2);
    const sgst = supplyType === 'INTER' ? 0 : round2(tax - cgst);
    out.push({
      itemId: it.id, itemName: it.name, hsnSac: it.hsn_sac, unit: it.unit, qty: l.qty, rate, gstRate,
      taxable, cgst, sgst, igst, lineTotal: round2(taxable + cgst + sgst + igst),
    });
  }
  return out;
}

/** Moves the goods out of the sending branch (inside a transaction). */
async function dispatch(conn, req, t, lines) {
  for (const l of lines) {
    const itemId = l.item_id ?? l.itemId;
    const have = await branchQty(conn, req.company.id, t.from_branch_id, itemId, { lock: true });
    if (n(l.qty) - have > 0.0005) {
      throw fail(409, `${l.item_name ?? l.itemName}: only ${have} in stock at the sending branch, ${n(l.qty)} needed.`);
    }
  }
  for (const l of lines) await moveBranchStock(conn, req.company.id, t.from_branch_id, l.item_id ?? l.itemId, -n(l.qty));
  await conn.execute(`UPDATE stock_transfers SET status = 'IN_TRANSIT', dispatched_by = ?, dispatched_at = NOW() WHERE id = ?`, [req.user.id, t.id]);
}

router.post('/', async (req, res, next) => {
  try {
    const b = req.body || {};
    const from = await getBranch(req.company.id, b.fromBranchId);
    const to = await getBranch(req.company.id, b.toBranchId);
    if (!from || !to) throw fail(400, 'Pick the branch sending the goods and the branch receiving them.');
    if (Number(from.id) === Number(to.id)) throw fail(400, 'The sending and receiving branch must be different.');
    if (!Number(from.is_active) || !Number(to.is_active)) throw fail(400, 'Both branches must be switched on (Settings → Branches).');
    await mustUse(req, from, 'send stock from it');

    const company = req.company;
    const fromGstin = gstinOf(from, company);
    const toGstin = gstinOf(to, company);
    const kind = fromGstin && toGstin && fromGstin !== toGstin ? 'TRANSFER_INVOICE' : 'CHALLAN';
    const supplyType = stateOf(from, company) === stateOf(to, company) ? 'INTRA' : 'INTER';
    const lines = await priceLines(company.id, b.lines, kind, supplyType);
    const sum = (k) => round2(lines.reduce((a, l) => a + l[k], 0));
    const date = ymd(b.date) || new Date().toISOString().slice(0, 10);

    const created = await withTransaction(async (conn) => {
      const [cRows] = await conn.execute(`SELECT next_transfer_seq, financial_year, number_digits FROM companies WHERE id = ? FOR UPDATE`, [company.id]);
      const c = cRows[0];
      const number = formatDocNumber('TRF/{FY}/', c.next_transfer_seq || 1, c.financial_year, c.number_digits ?? 3);
      const [ins] = await conn.execute(
        `INSERT INTO stock_transfers (company_id, transfer_number, transfer_date, from_branch_id, to_branch_id, status, doc_kind, supply_type,
           from_gstin, to_gstin, taxable_total, cgst_total, sgst_total, igst_total, grand_total, vehicle_no, notes, created_by)
         VALUES (?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          company.id, number, date, from.id, to.id, kind, supplyType, fromGstin || null, toGstin || null,
          sum('taxable'), sum('cgst'), sum('sgst'), sum('igst'), sum('lineTotal'),
          b.vehicleNo ? String(b.vehicleNo).trim().slice(0, 30) : null, b.notes ? String(b.notes).slice(0, 500) : null, req.user.id,
        ]
      );
      for (const l of lines) {
        await conn.execute(
          `INSERT INTO stock_transfer_items (transfer_id, item_id, item_name, hsn_sac, unit, qty, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [ins.insertId, l.itemId, l.itemName, l.hsnSac || null, l.unit || null, l.qty, l.rate, l.gstRate, l.taxable, l.cgst, l.sgst, l.igst, l.lineTotal]
        );
      }
      await conn.execute(`UPDATE companies SET next_transfer_seq = next_transfer_seq + 1 WHERE id = ?`, [company.id]);
      const t = { id: ins.insertId, transfer_number: number, from_branch_id: from.id, to_branch_id: to.id };
      if (b.dispatch) await dispatch(conn, req, t, lines);
      return t;
    });
    noteBranch(from.id);
    await audit(req, created, b.dispatch ? 'STOCK_TRANSFER_DISPATCHED' : 'STOCK_TRANSFER_CREATED', { from: from.name, to: to.name, kind });
    res.status(201).json(await loadTransfer(company.id, created.id));
  } catch (err) {
    next(err);
  }
});

/** Runs one status change under a row lock. */
async function transition(req, res, next, action) {
  try {
    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(`SELECT * FROM stock_transfers WHERE id = ? AND company_id = ? FOR UPDATE`, [req.params.id, req.company.id]);
      if (!rows.length) return null;
      const t = rows[0];
      const [lines] = await conn.execute(`SELECT * FROM stock_transfer_items WHERE transfer_id = ?`, [t.id]);
      const from = await getBranch(req.company.id, t.from_branch_id);
      const to = await getBranch(req.company.id, t.to_branch_id);
      await action(conn, t, lines, from, to);
      return t;
    });
    if (!result) return res.status(404).json({ error: 'Transfer not found.' });
    res.json(await loadTransfer(req.company.id, result.id));
  } catch (err) {
    next(err);
  }
}

router.post('/:id(\\d+)/dispatch', (req, res, next) =>
  transition(req, res, next, async (conn, t, lines, from) => {
    if (t.status !== 'DRAFT') throw fail(409, `Only a draft can be dispatched (this transfer is ${t.status.replace('_', ' ').toLowerCase()}).`);
    await mustUse(req, from, 'dispatch this transfer');
    await dispatch(conn, req, t, lines);
    noteBranch(from.id);
    await audit(req, t, 'STOCK_TRANSFER_DISPATCHED');
  })
);

router.post('/:id(\\d+)/receive', (req, res, next) =>
  transition(req, res, next, async (conn, t, lines, from, to) => {
    if (t.status !== 'IN_TRANSIT') throw fail(409, t.status === 'DRAFT' ? 'Dispatch the transfer before receiving it.' : `This transfer is already ${t.status.toLowerCase()}.`);
    await mustUse(req, to, 'receive this transfer');
    // Status first: the goods leave "in transit" at the same moment they enter the branch.
    await conn.execute(`UPDATE stock_transfers SET status = 'RECEIVED', received_by = ?, received_at = NOW() WHERE id = ?`, [req.user.id, t.id]);
    for (const l of lines) await moveBranchStock(conn, req.company.id, t.to_branch_id, l.item_id, n(l.qty));
    noteBranch(to.id);
    await audit(req, t, 'STOCK_TRANSFER_RECEIVED');
  })
);

router.post('/:id(\\d+)/cancel', (req, res, next) =>
  transition(req, res, next, async (conn, t, lines, from) => {
    if (t.status === 'RECEIVED') throw fail(409, 'A received transfer cannot be cancelled. Send the goods back with a new transfer.');
    if (t.status === 'CANCELLED') return;
    await mustUse(req, from, 'cancel this transfer');
    const wasMoving = t.status === 'IN_TRANSIT';
    await conn.execute(`UPDATE stock_transfers SET status = 'CANCELLED', cancelled_at = NOW() WHERE id = ?`, [t.id]);
    if (wasMoving) for (const l of lines) await moveBranchStock(conn, req.company.id, t.from_branch_id, l.item_id, n(l.qty));
    noteBranch(from.id);
    await audit(req, t, 'STOCK_TRANSFER_CANCELLED', { returnedToSender: wasMoving });
  })
);

router.delete('/:id(\\d+)', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM stock_transfers WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Transfer not found.' });
    const t = rows[0];
    if (t.status !== 'DRAFT') throw fail(409, 'Only drafts can be deleted. Cancel a dispatched transfer instead.');
    await mustUse(req, await getBranch(req.company.id, t.from_branch_id), 'delete this transfer');
    await query(`DELETE FROM stock_transfers WHERE id = ?`, [t.id]);
    await audit(req, t, 'STOCK_TRANSFER_DELETED');
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
