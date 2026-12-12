import { query } from '../db/pool.js';
import { NUMBER_SERIES } from './financialYearService.js';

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
];

export const BRANCH_COLUMNS = [
  'name', 'code', 'address', 'address_line2', 'city', 'pincode', 'state_code', 'state_name', 'gstin',
  'phone', 'email', 'bank_name', 'bank_branch', 'bank_account_no', 'bank_ifsc', 'upi_id', 'logo_url',
];

function filled(v) {
  return v !== null && v !== undefined && String(v).trim() !== '';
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
  const id = explicitId !== undefined ? explicitId : requestedBranchId(req);
  if (id && id !== 'all') {
    const b = await getBranch(req.company.id, id);
    if (!b) throw Object.assign(new Error('That branch does not belong to this company.'), { status: 400 });
    if (!Number(b.is_active)) throw Object.assign(new Error(`Branch "${b.name}" is switched off. Switch it on in Settings → Branches first.`), { status: 400 });
    return b;
  }
  return getHeadOffice(req.company.id);
}

/**
 * The company as seen from a branch: its address, state, GSTIN, bank and
 * numbering. Used to prepare, number and print documents.
 */
export async function companyForBranch(company, branch, exec = null) {
  if (!branch) return company;
  const view = { ...company, __branch: branch };
  if (!isHeadOffice(branch)) {
    for (const [from, to] of OVERLAY) if (filled(branch[from])) view[to] = branch[from];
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
  const id = req.get?.('X-Branch-Id') || req.query?.branchId;
  if (!id || id === 'all') return { sql: '', params: [] };
  const b = await getBranch(req.company.id, id);
  if (!b) return { sql: '', params: [] };
  if (isHeadOffice(b)) return { sql: ` AND (${alias}.branch_id = ? OR ${alias}.branch_id IS NULL)`, params: [b.id] };
  return { sql: ` AND ${alias}.branch_id = ?`, params: [b.id] };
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
  for (const [from, to] of Object.entries(map)) if (filled(branch[from])) out[to] = branch[from];
  return out;
}
