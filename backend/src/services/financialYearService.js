import { query, withTransaction } from '../db/pool.js';
import { logAudit } from './auditService.js';

/**
 * Indian financial year (1 April – 31 March) handling.
 *
 * Every number series whose prefix contains {FY} restarts at 1 when a new
 * financial year begins. A company's "current FY" is rolled forward
 * automatically on the first request made on/after 1 April (IST), so April
 * invoices never carry last year's FY in their number.
 */

/** [prefix column, sequence column, default prefix] for every numbered series. */
export const NUMBER_SERIES = [
  ['invoice_prefix', 'next_invoice_seq', 'TX/{FY}/', 'Invoices'],
  ['quotation_prefix', 'next_quotation_seq', 'TX/QT/{FY}/', 'Quotations'],
  ['bos_prefix', 'next_bos_seq', 'BOS/{FY}/', 'Bills of supply'],
  ['receipt_prefix', 'next_receipt_seq', 'SR/{FY}/', 'Sales receipts'],
  ['proforma_prefix', 'next_proforma_seq', 'PI/{FY}/', 'Proforma invoices'],
  ['so_prefix', 'next_so_seq', 'SO/{FY}/', 'Sales orders'],
  ['challan_prefix', 'next_challan_seq', 'DC/{FY}/', 'Delivery challans'],
  ['credit_note_prefix', 'next_credit_note_seq', 'CN/{FY}/', 'Credit notes'],
  ['debit_note_prefix', 'next_debit_note_seq', 'DN/{FY}/', 'Debit notes'],
  ['po_prefix', 'next_po_seq', 'PO/{FY}/', 'Purchase orders'],
  ['purchase_prefix', 'next_purchase_seq', 'PUR-', 'Purchase bills'],
  ['pr_prefix', 'next_pr_seq', 'PR/{FY}/', 'Purchase returns'],
  ['adj_prefix', 'next_adj_seq', 'ADJ/{FY}/', 'Stock adjustments'],
];

/** Where each series' numbers are stored, to find the highest number already used. */
const SERIES_TABLES = {
  invoice_prefix: ['sales_invoices', 'invoice_number', "doc_type IN ('TAX_INVOICE','B2C_RETAIL','EXPORT')"],
  quotation_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'QUOTATION'"],
  bos_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'BILL_OF_SUPPLY'"],
  receipt_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'SALES_RECEIPT'"],
  proforma_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'PROFORMA'"],
  so_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'SALES_ORDER'"],
  challan_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'DELIVERY_CHALLAN'"],
  credit_note_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'CREDIT_NOTE'"],
  debit_note_prefix: ['sales_invoices', 'invoice_number', "doc_type = 'DEBIT_NOTE'"],
  po_prefix: ['purchase_orders', 'po_number', '1=1'],
  purchase_prefix: ['purchase_bills', 'bill_number', '1=1'],
  pr_prefix: ['purchase_returns', 'return_number', '1=1'],
  adj_prefix: ['stock_adjustments', 'adj_number', '1=1', 'adj_date'],
};

/** Today's date in India as YYYY-MM-DD (servers run in UTC). */
export function todayIST(now = new Date()) {
  return new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
}

/** 'FY 2026-27' for a YYYY-MM-DD date. */
export function fyLabelForDate(ymd) {
  const m = /^(\d{4})-(\d{2})/.exec(String(ymd || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const start = Number(m[2]) >= 4 ? y : y - 1;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function currentFyLabel(now = new Date()) {
  return fyLabelForDate(todayIST(now));
}

/** Start year of an FY label ('FY 2026-27' → 2026, '2026-2027' → 2026); null if unparseable. */
export function fyStartYear(label) {
  const m = /(\d{4})/.exec(String(label || ''));
  return m ? Number(m[1]) : null;
}

/** First and last date of an FY label. */
export function fyRange(label) {
  const y = fyStartYear(label);
  if (!y) return null;
  return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
}

function fyToken(label) {
  return String(label || '').replace(/^FY\s*/i, '').trim();
}

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Highest sequence already used in a series for a given FY (0 if none).
 * Only numbers of the form <resolved prefix><digits> are counted.
 */
export async function maxSeqUsed(conn, companyId, prefixCol, prefix, fyLabel) {
  const spec = SERIES_TABLES[prefixCol];
  if (!spec) return 0;
  const [table, col, where, dateCol] = spec;
  const resolved = String(prefix || '').replace(/\{FY\}/gi, fyToken(fyLabel));
  const exec = conn ? (sql, p) => conn.execute(sql, p).then(([r]) => r) : query;
  const range = fyRange(fyLabel);
  const fyWhere = dateCol ? `${dateCol} BETWEEN ? AND ?` : 'financial_year = ?';
  const fyParams = dateCol ? [range.from, range.to] : [fyLabel];
  const rows = await exec(
    `SELECT ${col} AS num FROM ${table} WHERE company_id = ? AND ${fyWhere} AND ${where} AND ${col} LIKE ?`,
    [companyId, ...fyParams, `${escapeLike(resolved)}%`]
  );
  let max = 0;
  for (const r of rows) {
    const rest = String(r.num).slice(resolved.length);
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest));
  }
  return max;
}

/**
 * Moves a company to `toFy` and restarts every series whose prefix contains
 * {FY}. Series without {FY} keep counting (their numbers would otherwise
 * repeat). If documents already exist in the new FY the series continues
 * after the highest one, so no number is ever reused.
 */
async function rollCompany(conn, company, toFy, { userId = null, actorName = 'System', trigger = 'AUTO' } = {}) {
  const fromFy = company.financial_year;
  const reset = [];
  const kept = [];
  const sets = ['financial_year = ?'];
  const params = [toFy];
  for (const [prefixCol, seqCol, def, label] of NUMBER_SERIES) {
    if (!(prefixCol in company)) continue;
    const prefix = company[prefixCol] || def;
    if (/\{FY\}/i.test(prefix)) {
      const next = (await maxSeqUsed(conn, company.id, prefixCol, prefix, toFy)) + 1;
      sets.push(`${seqCol} = ?`);
      params.push(next);
      reset.push({ series: label, next });
    } else {
      kept.push({ series: label, next: Number(company[seqCol] || 1) });
    }
  }
  await conn.execute(`UPDATE companies SET ${sets.join(', ')} WHERE id = ?`, [...params, company.id]);
  await rollBranchSeries(conn, company, toFy);
  await conn.execute(
    `INSERT INTO fy_rollovers (company_id, from_fy, to_fy, trigger_type, details_json, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
    [company.id, fromFy, toFy, trigger, JSON.stringify({ reset, kept }), userId]
  );
  return { companyId: company.id, fromFy, toFy, reset, kept, trigger, userId, actorName };
}

/** Restarts each branch's own {FY} series for the new year (head office uses the company row). */
async function rollBranchSeries(conn, company, toFy) {
  const [branches] = await conn.execute(`SELECT id, code FROM branches WHERE company_id = ? AND is_default = 0`, [company.id]).catch(() => [[]]);
  for (const b of branches) {
    for (const [prefixCol, seqCol, def] of NUMBER_SERIES) {
      if (!(prefixCol in company)) continue;
      const base = company[prefixCol] || def;
      if (!/\{FY\}/i.test(base)) continue;
      const prefix = /\{BR\}/i.test(base) ? base.replace(/\{BR\}/gi, b.code) : `${b.code}/${base}`;
      const next = (await maxSeqUsed(conn, company.id, prefixCol, prefix, toFy)) + 1;
      await conn.execute(
        `INSERT INTO branch_series (branch_id, seq_col, next_seq) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE next_seq = VALUES(next_seq)`,
        [b.id, seqCol, next]
      );
    }
  }
}

/** Audit entry written after the rollover commits (audit_logs references the locked company row). */
async function auditRollover(r) {
  if (!r) return;
  await logAudit({
    companyId: r.companyId,
    userId: r.userId,
    actorName: r.actorName,
    entityType: 'COMPANY',
    entityId: r.companyId,
    action: 'FY_ROLLOVER',
    details: { fromFy: r.fromFy, toFy: r.toFy, trigger: r.trigger, reset: r.reset, kept: r.kept },
  }).catch(() => {});
}

/**
 * Called on every authenticated request. Cheap when nothing is due
 * (a string comparison). When the company's FY is behind today's FY and
 * auto-rollover is on, rolls it forward once (row-locked, so concurrent
 * requests cannot roll twice) and updates the passed company object.
 */
export async function autoRolloverIfDue(company, now = new Date()) {
  if (!company || Number(company.auto_fy_rollover ?? 1) !== 1) return null;
  const target = currentFyLabel(now);
  const have = fyStartYear(company.financial_year);
  if (!have || have >= fyStartYear(target)) return null;
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.execute(`SELECT * FROM companies WHERE id = ? FOR UPDATE`, [company.id]);
    const fresh = rows[0];
    if (!fresh || (fyStartYear(fresh.financial_year) || 0) >= fyStartYear(target)) return null;
    return rollCompany(conn, fresh, target);
  });
  await auditRollover(result);
  const [updated] = await query(`SELECT * FROM companies WHERE id = ?`, [company.id]);
  if (updated) Object.assign(company, updated, { company_role: company.company_role, effective_role: company.effective_role, permissions: company.permissions });
  return result;
}

/** Manual "Start new financial year" from Settings (also used to catch up several years). */
export async function rolloverTo(companyId, toFy, { userId, actorName }) {
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.execute(`SELECT * FROM companies WHERE id = ? FOR UPDATE`, [companyId]);
    if (!rows.length) throw Object.assign(new Error('Company not found.'), { status: 404 });
    const fresh = rows[0];
    if (fyStartYear(toFy) === fyStartYear(fresh.financial_year)) {
      throw Object.assign(new Error(`The company is already in ${toFy}.`), { status: 409 });
    }
    return rollCompany(conn, fresh, toFy, { userId, actorName, trigger: 'MANUAL' });
  });
  await auditRollover(result);
  return result;
}

export function normalizeFyLabel(input) {
  const y = fyStartYear(input);
  if (!y || y < 2000 || y > 2100) return null;
  return `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
}
