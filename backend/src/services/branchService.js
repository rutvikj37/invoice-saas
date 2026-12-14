import { branchContext } from './requestContext.js';
import { query } from '../db/pool.js';
import { NUMBER_SERIES } from './financialYearService.js';
import { SALES_DOC_SQL } from './docTypes.js';
import { RECEIVABLE_DOC_SQL } from './settlementService.js';

/**
 * Branches: one company, many locations. Masters (parties, items) are shared;
 * documents carry a branch_id. A NULL branch_id means the head office.
 *
 * Numbering: the head office keeps the company's own counters. Every other
 * branch has its own counter per series (branch_series) and its code in
 * front of the prefix (MUM/ + TX/{FY}/). A prefix containing {BR} puts the
 * code there instead, for every branch.
 */

/** Branch fields that replace the company's on documents when filled in. */
const OVERLAY = [
  ['address', 'address'],
  ['address_line2', 'address_line2'],
  ['city', 'city'],
  ['pincode', 'pincode'],
  ['phone', 'phone'],
  ['email', 'email'],
  ['bank_name', 'bank_name'],
  ['bank_branch', 'bank_branch'],
  ['bank_account_no', 'bank_account_no'],
  ['bank_ifsc', 'bank_ifsc'],
  ['upi_id', 'upi_id'],
  ['logo_url', 'logo_url'],
  ['invoice_terms', 'invoice_terms'],
  ['quotation_terms', 'quotation_terms'],
  ['invoice_template', 'invoice_template'],
  ['default_payment_terms', 'default_payment_terms'],
];

export const BRANCH_COLUMNS = [
  'name', 'code', 'address', 'address_line2', 'city', 'pincode', 'state_code', 'state_name', 'gstin',
  'phone', 'email', 'bank_name', 'bank_branch', 'bank_account_no', 'bank_ifsc', 'upi_id', 'logo_url',
  'invoice_terms', 'quotation_terms', 'invoice_template', 'default_payment_terms', 'sender_name',
];

/** Approval limits per branch (numbers, 0 = no limit). */
export const BRANCH_LIMIT_COLUMNS = ['approval_limit', 'discount_limit_pct'];

function filled(v) {
  return v !== null && v !== undefined && String(v).trim() !== '';
}

/**
 * Address parts printed under the seller's name. They are one block: a branch
 * that has any of them gives all of them, so its GSTIN never sits under the
 * head office's street or city. Blank parts stay blank.
 */
export const ADDRESS_FIELDS = ['address', 'address_line2', 'city', 'pincode'];

export function hasAddress(branch) {
  return ADDRESS_FIELDS.some((f) => filled(branch?.[f]));
}

/** Copies a branch's fields onto `target` through [from, to] pairs. */
function applyOverlay(target, branch, pairs) {
  const ownAddress = hasAddress(branch);
  for (const [from, to] of pairs) {
    if (ADDRESS_FIELDS.includes(from)) {
      if (ownAddress) target[to] = filled(branch[from]) ? branch[from] : null;
    } else if (filled(branch[from])) {
      target[to] = branch[from];
    }
  }
  return target;
}

export function isHeadOffice(branch) {
  return !branch || Number(branch.is_default) === 1;
}

/** Prefix as used by this branch. */
export function branchPrefix(prefix, branch) {
  const p = String(prefix || '');
  const code = branch?.code ? String(branch.code).toUpperCase() : '';
  if (/\{BR\}/i.test(p)) return code ? p.replace(/\{BR\}/gi, code) : p.replace(/\{BR\}\/?/gi, '');
  if (isHeadOffice(branch) || !code) return p;
  return `${code}/${p}`;
}

export async function listBranches(companyId, { activeOnly = false } = {}) {
  return query(
    `SELECT * FROM branches WHERE company_id = ? ${activeOnly ? 'AND is_active = 1' : ''} ORDER BY is_default DESC, name ASC`,
    [companyId]
  );
}

export async function getBranch(companyId, branchId) {
  if (!branchId) return null;
  const rows = await query(`SELECT * FROM branches WHERE id = ? AND company_id = ? LIMIT 1`, [Number(branchId), companyId]);
  return rows[0] || null;
}

export async function getHeadOffice(companyId) {
  const rows = await query(`SELECT * FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [companyId]);
  if (rows[0]) return rows[0];
  return createHeadOffice(companyId);
}

/** Creates the "Head Office" branch from the company profile (idempotent). */
export async function createHeadOffice(companyId, exec = null) {
  const run = exec ? (sql, p) => exec.execute(sql, p).then(([r]) => r) : query;
  const existing = await run(`SELECT * FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [companyId]);
  if (existing[0]) return existing[0];
  const [c] = await run(`SELECT id, state_code, state_name, gstin FROM companies WHERE id = ?`, [companyId]);
  if (!c) return null;
  await run(
    `INSERT INTO branches (company_id, name, code, is_default, is_active, state_code, state_name, gstin) VALUES (?, 'Head Office', 'HO', 1, 1, ?, ?, ?)`,
    [companyId, c.state_code, c.state_name, c.gstin]
  );
  const rows = await run(`SELECT * FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [companyId]);
  return rows[0];
}

/**
 * The branch a request works in: an explicit id (body/query), else the
 * X-Branch-Id header, else the head office. Inactive or foreign ids fall
 * back to the head office for reads; writes reject them (see requireBranch).
 */
export function requestedBranchId(req) {
  return req.body?.branchId || req.query?.branchId || req.get?.('X-Branch-Id') || null;
}

export async function resolveBranch(req, explicitId = undefined) {
  const access = req.user ? await branchAccess(req) : { all: true, ids: [] };
  let id = explicitId !== undefined ? explicitId : requestedBranchId(req);
  if (!id || id === 'all') id = access.defaultId || null;
  if (id) {
    const b = await getBranch(req.company.id, id);
    if (!b) throw Object.assign(new Error('That branch does not belong to this company.'), { status: 400 });
    if (!access.all && !access.ids.includes(Number(b.id))) throw forbidden(`You don't have access to the ${b.name} branch.`);
    if (!Number(b.is_active)) throw Object.assign(new Error(`Branch "${b.name}" is switched off. Switch it on in Settings → Branches first.`), { status: 400 });
    noteBranch(b.id);
    return b;
  }
  if (!access.all) throw forbidden('You have not been given access to any branch yet. Ask the workspace owner.');
  const ho = await getHeadOffice(req.company.id);
  noteBranch(ho?.id);
  return ho;
}

/**
 * The company as seen from a branch: its address, state, GSTIN, bank and
 * numbering. Used to prepare, number and print documents.
 */
export async function companyForBranch(company, branch, exec = null) {
  if (!branch) return company;
  const view = { ...company, __branch: branch };
  if (!isHeadOffice(branch)) {
    applyOverlay(view, branch, OVERLAY);
    if (filled(branch.state_code)) {
      view.state_code = String(branch.state_code).padStart(2, '0');
      view.state_name = branch.state_name || view.state_name;
    }
    if (filled(branch.gstin)) view.gstin = branch.gstin;
    const counters = await branchCounters(branch.id, exec);
    for (const [prefixCol, seqCol] of NUMBER_SERIES) {
      if (!(prefixCol in company)) continue;
      view[seqCol] = counters[seqCol] || 1;
    }
  }
  for (const [prefixCol, , def] of NUMBER_SERIES) {
    if (!(prefixCol in company)) continue;
    view[prefixCol] = branchPrefix(company[prefixCol] || def, branch);
  }
  return view;
}

async function branchCounters(branchId, exec, lock = false) {
  const sql = `SELECT seq_col, next_seq FROM branch_series WHERE branch_id = ?${lock ? ' FOR UPDATE' : ''}`;
  const rows = exec ? (await exec.execute(sql, [branchId]))[0] : await query(sql, [branchId]);
  return Object.fromEntries(rows.map((r) => [r.seq_col, Number(r.next_seq)]));
}

/**
 * Inside a transaction: the locked numbering view for a branch. For the head
 * office this is the company row itself (FOR UPDATE), unchanged behaviour.
 */
export async function lockedNumbering(conn, company) {
  const branch = company.__branch || null;
  const [compRows] = await conn.execute(`SELECT * FROM companies WHERE id = ? FOR UPDATE`, [company.id]);
  const fresh = compRows[0] || company;
  if (!branch) return fresh;
  if (!isHeadOffice(branch)) {
    await conn.execute(`SELECT id FROM branches WHERE id = ? FOR UPDATE`, [branch.id]);
    await branchCounters(branch.id, conn, true);
  }
  return companyForBranch(fresh, branch, conn);
}

/** Moves a series one step on, for the company or for the branch. */
export async function advanceSeries(conn, company, seqCol) {
  const branch = company.__branch || null;
  if (!NUMBER_SERIES.some(([, s]) => s === seqCol)) throw new Error(`Unknown series ${seqCol}`);
  if (isHeadOffice(branch)) {
    await conn.execute(`UPDATE companies SET ${seqCol} = ${seqCol} + 1 WHERE id = ?`, [company.id]);
    return;
  }
  await conn.execute(
    `INSERT INTO branch_series (branch_id, seq_col, next_seq) VALUES (?, ?, 2)
     ON DUPLICATE KEY UPDATE next_seq = next_seq + 1`,
    [branch.id, seqCol]
  );
}

/** Stores the branch on a freshly created document. */
export async function stampBranch(conn, table, id, company) {
  const branch = company.__branch;
  if (!branch) return;
  await conn.execute(`UPDATE ${table} SET branch_id = ? WHERE id = ?`, [branch.id, id]);
}

/**
 * SQL filter for lists from the X-Branch-Id header ("all" or empty = every
 * branch). Documents without a branch belong to the head office.
 */
export async function branchFilter(req, alias) {
  const access = req.user ? await branchAccess(req) : { all: true, ids: [] };
  const id = req.get?.('X-Branch-Id') || req.query?.branchId;
  const ho = await getHeadOffice(req.company.id);
  const clause = (ids) => {
    if (!ids.length) return { sql: ' AND 1 = 0', params: [] };
    const nullOk = ho && ids.includes(Number(ho.id));
    return {
      sql: ` AND (${alias}.branch_id IN (${ids.map(() => '?').join(',')})${nullOk ? ` OR ${alias}.branch_id IS NULL` : ''})`,
      params: ids,
    };
  };
  if (id && id !== 'all') {
    const b = await getBranch(req.company.id, id);
    if (b && (access.all || access.ids.includes(Number(b.id)))) return clause([Number(b.id)]);
  }
  if (access.all) return { sql: '', params: [] };
  return clause(access.ids);
}

/** Replaces company details on a loaded document with its branch's. */
export function overlayRenderable(row, branch) {
  if (!branch || isHeadOffice(branch)) return row;
  const map = {
    address: 'company_address', address_line2: 'company_address_line2', city: 'company_city', pincode: 'company_pincode',
    phone: 'company_phone', email: 'company_email', gstin: 'company_gstin', state_code: 'company_state_code', state_name: 'company_state_name',
    bank_name: 'bank_name', bank_branch: 'bank_branch', bank_account_no: 'bank_account_no', bank_ifsc: 'bank_ifsc', upi_id: 'upi_id', logo_url: 'logo_url',
  };
  const out = { ...row, branch_name: branch.name, branch_code: branch.code };
  return applyOverlay(out, branch, Object.entries(map));
}

// ---------------------------------------------------------------------------
// Branch access per user (phase 2)
// ---------------------------------------------------------------------------
export { branchContext };

function forbidden(message) {
  return Object.assign(new Error(message), { status: 403 });
}

/**
 * Which branches the caller may use in the active company:
 * { all: true } for owners, admins and members set to "All branches",
 * otherwise { all: false, ids: [..], defaultId }. Cached on the request.
 */
export async function branchAccess(req) {
  if (req._branchAccess) return req._branchAccess;
  let access = { all: true, ids: [], defaultId: null };
  const role = req.companyRole;
  if (req.user?.role !== 'SUPER_ADMIN' && role && role !== 'OWNER' && role !== 'ADMIN') {
    const rows = await query(
      `SELECT id, all_branches, default_branch_id FROM company_users WHERE company_id = ? AND user_id = ? LIMIT 1`,
      [req.company.id, req.user.id]
    );
    const cu = rows[0];
    if (cu && !Number(cu.all_branches)) {
      const br = await query(
        `SELECT cub.branch_id FROM company_user_branches cub JOIN branches b ON b.id = cub.branch_id
         WHERE cub.company_user_id = ? AND b.company_id = ?`,
        [cu.id, req.company.id]
      );
      const ids = br.map((r) => Number(r.branch_id));
      access = { all: false, ids, defaultId: ids.includes(Number(cu.default_branch_id)) ? Number(cu.default_branch_id) : ids[0] || null };
    } else if (cu?.default_branch_id) {
      access.defaultId = Number(cu.default_branch_id);
    }
  }
  req._branchAccess = access;
  return access;
}

export function canUseBranch(access, branchId, headOfficeId = null) {
  if (access.all) return true;
  const id = Number(branchId || headOfficeId);
  return access.ids.includes(id);
}

/** Throws 403 unless the caller may open documents of this branch (NULL = head office). */
export async function assertBranchAllowed(req, branchId) {
  const access = await branchAccess(req);
  if (access.all) return;
  let id = branchId;
  if (!id) id = (await getHeadOffice(req.company.id))?.id;
  if (!access.ids.includes(Number(id))) throw forbidden('This document belongs to a branch you don\'t have access to.');
}

/**
 * Router middleware: records branch access + the requested branch for audit
 * entries, and rejects an X-Branch-Id the caller may not use.
 */
export function branchScope() {
  return async (req, res, next) => {
    try {
      if (!req.company) return next();
      const access = await branchAccess(req);
      // A branch the caller may not use is ignored here: lists fall back to their own
      // branches and creating a document in it is refused by resolveBranch.
      const hdr = req.get('X-Branch-Id');
      const allowed = hdr && hdr !== 'all' && (access.all || access.ids.includes(Number(hdr)));
      branchContext.enterWith({ branchId: allowed ? Number(hdr) : null });
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Router middleware: when the path matches one of [regex, table] the document
 * with that id must be in a branch the caller may use. Missing rows pass
 * through so the route's own 404 applies.
 */
export function guardDocs(rules) {
  return async (req, res, next) => {
    try {
      if (!req.company) return next();
      for (const [re, table] of rules) {
        const m = re.exec(req.path);
        if (!m) continue;
        const rows = await query(`SELECT branch_id FROM ${table} WHERE id = ? AND company_id = ? LIMIT 1`, [m[1], req.company.id]);
        if (!rows.length) return next();
        await assertBranchAllowed(req, rows[0].branch_id);
        noteBranch(rows[0].branch_id);
        return next();
      }
      next();
    } catch (err) {
      if (err.status === 403) return res.status(403).json({ error: err.message });
      next(err);
    }
  };
}

/** Records the branch of a document for audit entries written later in this request. */
export function noteBranch(branchId) {
  const store = branchContext.getStore();
  if (store && branchId) store.branchId = Number(branchId);
}

// ---------------------------------------------------------------------------
// Reports (phase 4): which branches a report covers
// ---------------------------------------------------------------------------

/** The GSTIN a branch files under: its own, else the company's. */
export function branchGstin(branch, company) {
  return String(branch?.gstin || company?.gstin || '').trim().toUpperCase();
}

function branchState(branch, company) {
  const code = branch?.state_code || company?.state_code || '';
  return { state_code: code ? String(code).padStart(2, '0') : '', state_name: branch?.state_name || company?.state_name || '' };
}

/**
 * The branches a report covers, from (in order) ?branchId= (a report's own
 * filter, "all" included), ?gstin= (every branch filing under one GST
 * registration), else the header switcher; always within the caller's access.
 *
 * Returns { ids, hoId, branches, allowed, gstins, registration, label }:
 * ids is null when every branch of the company is covered (no filter needed),
 * registration is { gstin, state_code, state_name } when the covered branches
 * file under exactly one GSTIN.
 */
export async function reportScope(req) {
  const company = req.company;
  const access = await branchAccess(req);
  const all = await listBranches(company.id);
  const ho = all.find((b) => Number(b.is_default) === 1) || (await getHeadOffice(company.id));
  const allowed = access.all ? all : all.filter((b) => access.ids.includes(Number(b.id)));
  const q = req.query || {};
  const fail = (status, message) => Object.assign(new Error(message), { status });

  let picked = null;
  const gstinParam = String(q.gstin || '').trim().toUpperCase();
  if (gstinParam) {
    picked = allowed.filter((b) => branchGstin(b, company) === gstinParam);
    if (!picked.length) throw fail(403, `None of your branches files GST under ${gstinParam}.`);
  } else {
    const explicit = Object.prototype.hasOwnProperty.call(q, 'branchId');
    const id = explicit ? q.branchId : req.get?.('X-Branch-Id');
    if (id && id !== 'all') {
      const b = allowed.find((x) => String(x.id) === String(id));
      if (b) picked = [b];
      else if (explicit) throw fail(403, "That branch doesn't exist or you don't have access to it.");
    }
  }
  const covered = picked || allowed;
  const whole = !picked && access.all;
  const gstins = [...new Set(covered.map((b) => branchGstin(b, company)).filter(Boolean))];
  let registration = null;
  if (gstins.length === 1) {
    const first = covered.find((b) => branchGstin(b, company) === gstins[0]);
    registration = { gstin: gstins[0], ...branchState(isHeadOffice(first) && !first.gstin ? null : first, company) };
  }
  let label = 'All branches';
  if (picked && gstinParam) label = `GSTIN ${gstinParam}`;
  else if (picked) label = picked[0].name;
  else if (!access.all) label = covered.length === 1 ? covered[0].name : `Your ${covered.length} branches`;
  return {
    ids: whole ? null : covered.map((b) => Number(b.id)),
    hoId: ho ? Number(ho.id) : null,
    branches: covered,
    allowed,
    gstins,
    registration,
    label,
    single: covered.length === 1 ? covered[0] : null,
  };
}

/**
 * SQL condition (with a leading AND) limiting `col` to the scope's branches.
 * Ids are integers checked here, so the fragment is inlined and the caller's
 * parameter list stays as it is. A NULL branch is the head office.
 */
export function scopeSql(scope, col) {
  if (!scope || !scope.ids) return '';
  const ids = scope.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return ' AND 1 = 0';
  const nullOk = scope.hoId && ids.includes(Number(scope.hoId));
  return ` AND (${col} IN (${ids.join(',')})${nullOk ? ` OR ${col} IS NULL` : ''})`;
}

/** Branch of a purchase return: the branch of the bill it returns (no bill = head office). */
export const RETURN_BRANCH = (alias) => `(SELECT rb.branch_id FROM purchase_bills rb WHERE rb.id = ${alias}.bill_id)`;

/** Short tag for export file names: the branch code, the GSTIN, or nothing for the whole company. */
export function scopeFileTag(scope) {
  if (!scope || !scope.ids) return '';
  if (scope.single) return `-${String(scope.single.code || scope.single.id).replace(/[^A-Za-z0-9]+/g, '')}`;
  if (scope.registration && scope.ids.length) return `-${scope.registration.gstin}`;
  return '-branches';
}

/** Public description of a scope for API responses. */
export function scopeInfo(scope) {
  return {
    label: scope.label,
    branchIds: scope.ids,
    gstin: scope.registration?.gstin || null,
    multipleGstins: scope.gstins.length > 1,
  };
}

/**
 * Side-by-side figures per branch for a period: sales, collections,
 * outstanding, purchases, expenses and profit (all excluding GST).
 */
export async function branchComparison(company, scope, from, to) {
  const cid = company.id;
  const ho = Number(scope.hoId) || 0;
  const B = (col) => `COALESCE(${col}, ${ho})`;
  const [sales, recv, coll, bills, rets, exps, paid] = await Promise.all([
    query(
      `SELECT ${B('branch_id')} AS b,
              COUNT(CASE WHEN doc_type IN (${SALES_DOC_SQL}) THEN 1 END) AS invoices,
              COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -taxable_total ELSE taxable_total END), 0) AS sales,
              COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -(cgst_total + sgst_total + igst_total) ELSE cgst_total + sgst_total + igst_total END), 0) AS output_gst
       FROM sales_invoices
       WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE') AND invoice_date BETWEEN ? AND ?${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [cid, from, to]
    ),
    query(
      `SELECT ${B('branch_id')} AS b, COALESCE(SUM(balance_due), 0) AS receivables,
              COALESCE(SUM(CASE WHEN balance_due > 0 AND COALESCE(due_date, invoice_date) < CURDATE() THEN balance_due ELSE 0 END), 0) AS overdue
       FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${RECEIVABLE_DOC_SQL})${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [cid]
    ),
    query(
      `SELECT ${B('branch_id')} AS b, COALESCE(SUM(amount), 0) AS collections
       FROM payments WHERE company_id = ? AND direction = 'INCOMING' AND payment_date BETWEEN ? AND ?${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [cid, from, to]
    ),
    query(
      `SELECT ${B('branch_id')} AS b, COALESCE(SUM(CASE WHEN bill_date BETWEEN ? AND ? THEN taxable_total ELSE 0 END), 0) AS purchases,
              COALESCE(SUM(CASE WHEN bill_date BETWEEN ? AND ? THEN cgst_total + sgst_total + igst_total ELSE 0 END), 0) AS input_gst,
              COALESCE(SUM(balance_due), 0) AS payables
       FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED'${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [from, to, from, to, cid]
    ),
    query(
      `SELECT ${B(RETURN_BRANCH('pr'))} AS b, COALESCE(SUM(pr.taxable_total), 0) AS returns_taxable,
              COALESCE(SUM(pr.cgst_total + pr.sgst_total + pr.igst_total), 0) AS returns_tax
       FROM purchase_returns pr WHERE pr.company_id = ? AND pr.status = 'APPROVED' AND pr.return_date BETWEEN ? AND ?${scopeSql(scope, RETURN_BRANCH('pr'))}
       GROUP BY b`,
      [cid, from, to]
    ).catch(() => []),
    query(
      `SELECT ${B('branch_id')} AS b, COALESCE(SUM(taxable_amount), 0) AS expenses,
              COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS expense_itc
       FROM expenses WHERE company_id = ? AND expense_date BETWEEN ? AND ?${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [cid, from, to]
    ),
    query(
      `SELECT ${B('branch_id')} AS b, COALESCE(SUM(amount), 0) AS payments_made
       FROM payments WHERE company_id = ? AND direction = 'OUTGOING' AND payment_date BETWEEN ? AND ?${scopeSql(scope, 'branch_id')}
       GROUP BY b`,
      [cid, from, to]
    ),
  ]);
  const by = (list) => new Map(list.map((r) => [Number(r.b), r]));
  const m = { sales: by(sales), recv: by(recv), coll: by(coll), bills: by(bills), rets: by(rets), exps: by(exps), paid: by(paid) };
  const n = (map, id, k) => Number(map.get(id)?.[k] || 0);
  const r2 = (v) => Math.round(v * 100) / 100;
  const rows = scope.branches.map((b) => {
    const id = Number(b.id);
    const salesAmt = r2(n(m.sales, id, 'sales'));
    const purchases = r2(n(m.bills, id, 'purchases') - n(m.rets, id, 'returns_taxable'));
    const expenses = r2(n(m.exps, id, 'expenses'));
    const outputGst = r2(n(m.sales, id, 'output_gst'));
    const inputGst = r2(n(m.bills, id, 'input_gst') - n(m.rets, id, 'returns_tax') + n(m.exps, id, 'expense_itc'));
    return {
      branchId: id,
      branch: b.name,
      code: b.code,
      gstin: branchGstin(b, company),
      active: Number(b.is_active) === 1,
      invoices: Number(m.sales.get(id)?.invoices || 0),
      sales: salesAmt,
      collections: r2(n(m.coll, id, 'collections')),
      receivables: r2(n(m.recv, id, 'receivables')),
      overdue: r2(n(m.recv, id, 'overdue')),
      purchases,
      payables: r2(n(m.bills, id, 'payables')),
      paymentsMade: r2(n(m.paid, id, 'payments_made')),
      expenses,
      profit: r2(salesAmt - purchases - expenses),
      outputGst,
      inputGst,
    };
  });
  const keys = ['invoices', 'sales', 'collections', 'receivables', 'overdue', 'purchases', 'payables', 'paymentsMade', 'expenses', 'profit', 'outputGst', 'inputGst'];
  const totals = Object.fromEntries(keys.map((k) => [k, r2(rows.reduce((s, r) => s + r[k], 0))]));
  for (const r of rows) {
    r.salesShare = totals.sales ? r2((r.sales / totals.sales) * 100) : 0;
    r.margin = r.sales ? r2((r.profit / r.sales) * 100) : 0;
  }
  totals.margin = totals.sales ? r2((totals.profit / totals.sales) * 100) : 0;
  return { from, to, rows, totals };
}
