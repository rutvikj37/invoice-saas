import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { branchAccess, getBranch, getHeadOffice } from '../services/branchService.js';
import { round2 } from '../services/gstEngine.js';
import { fyLabelForDate, fyRange, todayIST } from '../services/financialYearService.js';
import {
  ACCOUNT_KINDS,
  ENTRY_TYPES,
  accountBalances,
  accountStatement,
  balanceSheet,
  trialBalance,
  bankReconciliation,
  saveBankDates,
  ensureDefaultAccounts,
  tradingProfit,
} from '../services/accountsService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use((req, res, next) => {
  if (req.method === 'GET') return requirePermission('reports.view')(req, res, next);
  // Accounts are only shown to roles with reports.view, so deleting needs it too.
  if (req.method === 'DELETE') {
    return requirePermission('reports.view')(req, res, (err) => (err ? next(err) : requirePermission('records.delete')(req, res, next)));
  }
  return requirePermission('payments.write')(req, res, next);
});
router.use((req, res, next) => (req.method === 'GET' ? next() : requireActiveSubscription(req, res, next)));

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
/**
 * Cash and bank accounts can belong to a branch (NULL = head office). Lists show the
 * money accounts of the branch picked in the header (or of the caller's branches);
 * capital, loans, assets and the like are company-wide and always shown.
 */
async function moneyScope(req) {
  const access = await branchAccess(req);
  const ho = await getHeadOffice(req.company.id);
  const hdr = req.get('X-Branch-Id');
  let ids = null;
  if (hdr && hdr !== 'all' && (access.all || access.ids.includes(Number(hdr)))) ids = [Number(hdr)];
  else if (!access.all) ids = access.ids;
  return { ids, hoId: ho ? Number(ho.id) : null };
}
function inScope(scope, account) {
  if (!scope.ids || !ACCOUNT_KINDS[account.kind]?.money) return true;
  return scope.ids.includes(Number(account.branch_id || scope.hoId));
}
/** Whether the caller's own branches cover these accounts (whatever branch the header shows). */
async function ownAccounts(req) {
  const access = await branchAccess(req);
  if (access.all) return () => true;
  const ho = await getHeadOffice(req.company.id);
  const scope = { ids: access.ids, hoId: ho ? Number(ho.id) : null };
  return (...accounts) => accounts.every((a) => inScope(scope, a));
}
/** Validates a branch picked for an account: it must be the caller's and belong to the company. */
async function pickBranch(req, raw) {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '' || raw === 'all') return null;
  const b = await getBranch(req.company.id, raw);
  if (!b) throw fail('That branch does not belong to this company.');
  const access = await branchAccess(req);
  if (!access.all && !access.ids.includes(Number(b.id))) throw fail(`You don't have access to the ${b.name} branch.`, 403);
  return Number(b.id);
}

const audit = (req, action, entityId, details) =>
  logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'ACCOUNT', entityId, action, details }).catch(() => {});

/** Accounts with today's balances, plus the option lists for the forms. */
router.get('/', async (req, res, next) => {
  try {
    await ensureDefaultAccounts(req.company.id);
    const asOf = isDate(req.query.asOf) ? req.query.asOf : todayIST();
    const scope = await moneyScope(req);
    const names = new Map((await query(`SELECT id, name FROM branches WHERE company_id = ?`, [req.company.id])).map((b) => [Number(b.id), b.name]));
    const accounts = (await accountBalances(req.company.id, asOf))
      .filter((a) => inScope(scope, a))
      .map((a) => ({ ...a, branch_name: ACCOUNT_KINDS[a.kind]?.money ? names.get(Number(a.branch_id || scope.hoId)) || null : null }));
    const [party] = await query(
      `SELECT COALESCE(SUM(CASE WHEN opening_balance > 0 THEN opening_balance ELSE 0 END), 0) AS receivable,
              COALESCE(SUM(CASE WHEN opening_balance < 0 THEN -opening_balance ELSE 0 END), 0) AS payable,
              SUM(opening_balance <> 0) AS cnt
       FROM parties WHERE company_id = ?`,
      [req.company.id]
    );
    res.json({
      asOf,
      accounts,
      kinds: Object.entries(ACCOUNT_KINDS).map(([key, v]) => ({ key, ...v })),
      entryTypes: Object.entries(ENTRY_TYPES).map(([key, v]) => ({ key, ...v })),
      booksStartDate: req.company.books_start_date || null,
      partyOpening: { receivable: Number(party.receivable), payable: Number(party.payable), count: Number(party.cnt || 0) },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 120);
    const kind = String(req.body?.kind || '').toUpperCase();
    if (!name) throw fail('Account name is required.');
    if (!ACCOUNT_KINDS[kind]) throw fail('Choose a valid account type.');
    // Only cash and bank accounts belong to a branch; a new one defaults to the branch picked in the header.
    let branchId = null;
    if (ACCOUNT_KINDS[kind].money) {
      const hdr = req.get('X-Branch-Id');
      branchId = await pickBranch(req, req.body?.branchId !== undefined ? req.body.branchId : hdr && hdr !== 'all' ? hdr : null);
    }
    const ins = await query(
      `INSERT INTO ledger_accounts (company_id, name, kind, opening_balance, account_no, notes, branch_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, name, kind, round2(req.body?.openingBalance || 0), String(req.body?.accountNo || '').slice(0, 40) || null, String(req.body?.notes || '').slice(0, 255) || null, branchId]
    );
    await audit(req, 'ACCOUNT_CREATED', ins.insertId, { name, kind, openingBalance: round2(req.body?.openingBalance || 0) });
    res.status(201).json({ id: ins.insertId });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM ledger_accounts WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) throw fail('Account not found.', 404);
    const a = rows[0];
    const b = req.body || {};
    if (!inScope(await moneyScope(req), a) && !(await branchAccess(req)).all) throw fail("This account belongs to a branch you don't have access to.", 403);
    let branchId = a.branch_id;
    if (b.branchId !== undefined && ACCOUNT_KINDS[a.kind]?.money) {
      if (a.is_default && b.branchId) throw fail('The default cash and bank accounts belong to the head office. Add a new account for the branch instead.', 409);
      branchId = await pickBranch(req, b.branchId);
    }
    await query(
      `UPDATE ledger_accounts SET name = ?, opening_balance = ?, account_no = ?, notes = ?, active = ?, branch_id = ? WHERE id = ?`,
      [
        String(b.name ?? a.name).trim().slice(0, 120) || a.name,
        b.openingBalance !== undefined ? round2(b.openingBalance) : a.opening_balance,
        b.accountNo !== undefined ? String(b.accountNo).slice(0, 40) || null : a.account_no,
        b.notes !== undefined ? String(b.notes).slice(0, 255) || null : a.notes,
        b.active !== undefined ? (b.active ? 1 : 0) : a.active,
        branchId,
        a.id,
      ]
    );
    await audit(req, 'ACCOUNT_UPDATED', a.id, { before: { name: a.name, opening: a.opening_balance }, after: b });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM ledger_accounts WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) throw fail('Account not found.', 404);
    if (!(await ownAccounts(req))(rows[0])) throw fail("This account belongs to a branch you don't have access to.", 403);
    if (rows[0].is_default) throw fail('Default accounts cannot be deleted. You can rename them.', 409);
    const [used] = await query(
      `SELECT (SELECT COUNT(*) FROM account_entries WHERE from_account_id = ? OR to_account_id = ?) +
              (SELECT COUNT(*) FROM payments WHERE account_id = ?) + (SELECT COUNT(*) FROM expenses WHERE account_id = ?) AS n`,
      [rows[0].id, rows[0].id, rows[0].id, rows[0].id]
    );
    if (Number(used.n) > 0) throw fail('This account has entries. Delete them first, or mark the account inactive.', 409);
    await query(`DELETE FROM ledger_accounts WHERE id = ?`, [rows[0].id]);
    await audit(req, 'ACCOUNT_DELETED', rows[0].id, { name: rows[0].name });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// ------------------------------ Money entries ------------------------------
router.get('/entries/list', async (req, res, next) => {
  try {
    const from = isDate(req.query.from) ? req.query.from : fyRange(fyLabelForDate(todayIST())).from;
    const to = isDate(req.query.to) ? req.query.to : todayIST();
    const entries = await query(
      `SELECT ae.*, fa.name AS from_name, fa.kind AS from_kind, fa.branch_id AS from_branch_id,
              ta.name AS to_name, ta.kind AS to_kind, ta.branch_id AS to_branch_id
       FROM account_entries ae JOIN ledger_accounts fa ON fa.id = ae.from_account_id JOIN ledger_accounts ta ON ta.id = ae.to_account_id
       WHERE ae.company_id = ? AND ae.entry_date BETWEEN ? AND ? ORDER BY ae.entry_date DESC, ae.id DESC`,
      [req.company.id, from, to]
    );
    const own = await ownAccounts(req);
    res.json({
      from,
      to,
      entries: entries.map((e) => ({
        ...e,
        type_label: ENTRY_TYPES[e.entry_type]?.label || e.entry_type,
        can_delete: own({ kind: e.from_kind, branch_id: e.from_branch_id }, { kind: e.to_kind, branch_id: e.to_branch_id }),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/entries', async (req, res, next) => {
  try {
    const b = req.body || {};
    const type = ENTRY_TYPES[b.entryType] ? b.entryType : 'OTHER';
    const amount = round2(b.amount);
    const date = isDate(b.date) ? b.date : todayIST();
    if (!(amount > 0)) throw fail('Enter an amount above zero.');
    if (Number(b.fromAccountId) === Number(b.toAccountId)) throw fail('Choose two different accounts.');
    const accs = await query(`SELECT * FROM ledger_accounts WHERE company_id = ? AND id IN (?, ?)`, [req.company.id, b.fromAccountId, b.toAccountId]);
    const from = accs.find((a) => Number(a.id) === Number(b.fromAccountId));
    const to = accs.find((a) => Number(a.id) === Number(b.toAccountId));
    if (!from || !to) throw fail('Account not found.', 404);
    const rule = ENTRY_TYPES[type];
    if (!rule.from.includes(from.kind) || !rule.to.includes(to.kind)) {
      throw fail(`For “${rule.label}” money must go from a ${rule.from.map((k) => ACCOUNT_KINDS[k].label.toLowerCase()).join(' / ')} account to a ${rule.to.map((k) => ACCOUNT_KINDS[k].label.toLowerCase()).join(' / ')} account.`);
    }
    const ins = await query(
      `INSERT INTO account_entries (company_id, entry_date, entry_type, from_account_id, to_account_id, amount, reference_no, narration, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, date, type, from.id, to.id, amount, String(b.referenceNo || '').slice(0, 80) || null, String(b.narration || '').slice(0, 255) || null, req.user.id]
    );
    await audit(req, 'ACCOUNT_ENTRY_ADDED', ins.insertId, { type, from: from.name, to: to.name, amount, date });
    res.status(201).json({ id: ins.insertId });
  } catch (err) {
    next(err);
  }
});

router.delete('/entries/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM account_entries WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) throw fail('Entry not found.', 404);
    const accs = await query(`SELECT kind, branch_id FROM ledger_accounts WHERE company_id = ? AND id IN (?, ?)`, [req.company.id, rows[0].from_account_id, rows[0].to_account_id]);
    if (!(await ownAccounts(req))(...accs)) throw fail("This entry moves money in a branch you don't have access to.", 403);
    await query(`DELETE FROM account_entries WHERE id = ?`, [rows[0].id]);
    await audit(req, 'ACCOUNT_ENTRY_DELETED', rows[0].id, { amount: rows[0].amount, type: rows[0].entry_type });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// ------------------------------ Opening balances ------------------------------
router.get('/opening/parties', async (req, res, next) => {
  try {
    const parties = await query(`SELECT id, name, type, gstin, opening_balance FROM parties WHERE company_id = ? ORDER BY name`, [req.company.id]);
    res.json({ parties });
  } catch (err) {
    next(err);
  }
});

/** Body: { booksStartDate?, parties?: [{ id, openingBalance }] } — positive = they owe you, negative = you owe them. */
router.put('/opening/save', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.booksStartDate !== undefined) {
      if (b.booksStartDate && !isDate(b.booksStartDate)) throw fail('Books start date must be a date.');
      await query(`UPDATE companies SET books_start_date = ? WHERE id = ?`, [b.booksStartDate || null, req.company.id]);
    }
    let changed = 0;
    for (const p of Array.isArray(b.parties) ? b.parties : []) {
      const r = await query(`UPDATE parties SET opening_balance = ? WHERE id = ? AND company_id = ?`, [round2(p.openingBalance || 0), p.id, req.company.id]);
      changed += r.affectedRows || 0;
    }
    await audit(req, 'OPENING_BALANCES_UPDATED', req.company.id, { booksStartDate: b.booksStartDate, parties: changed });
    res.json({ success: true, partiesUpdated: changed });
  } catch (err) {
    next(err);
  }
});

// ------------------------------ Reports ------------------------------
router.get('/:id/statement', async (req, res, next) => {
  try {
    const from = isDate(req.query.from) ? req.query.from : fyRange(fyLabelForDate(todayIST())).from;
    const to = isDate(req.query.to) ? req.query.to : todayIST();
    res.json(await accountStatement(req.company.id, req.params.id, from, to));
  } catch (err) {
    next(err);
  }
});

router.get('/reports/balance-sheet', async (req, res, next) => {
  try {
    const asOf = isDate(req.query.asOf) ? req.query.asOf : todayIST();
    res.json(await balanceSheet(req.company.id, asOf));
  } catch (err) {
    next(err);
  }
});

router.get('/:id/reconcile', async (req, res, next) => {
  try {
    const asOf = isDate(req.query.asOf) ? req.query.asOf : todayIST();
    const from = isDate(req.query.from) ? req.query.from : fyRange(fyLabelForDate(asOf)).from;
    res.json(await bankReconciliation(req.company.id, Number(req.params.id), from, asOf));
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reconcile', async (req, res, next) => {
  try {
    const saved = await saveBankDates(req.company.id, Number(req.params.id), Array.isArray(req.body?.items) ? req.body.items : []);
    res.json({ saved });
  } catch (err) {
    next(err);
  }
});

router.get('/reports/trial-balance', async (req, res, next) => {
  try {
    const asOf = isDate(req.query.asOf) ? req.query.asOf : todayIST();
    res.json(await trialBalance(req.company.id, asOf));
  } catch (err) {
    next(err);
  }
});

router.get('/reports/trading', async (req, res, next) => {
  try {
    const to = isDate(req.query.to) ? req.query.to : todayIST();
    const from = isDate(req.query.from) ? req.query.from : fyRange(fyLabelForDate(to)).from;
    res.json({ from, to, ...(await tradingProfit(req.company.id, from, to)) });
  } catch (err) {
    next(err);
  }
});

export default router;
