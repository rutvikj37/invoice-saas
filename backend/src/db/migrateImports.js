import { query } from './pool.js';
import { env } from '../config/env.js';

/**
 * Columns that let imported records (Tally migration, Excel) be traced back to
 * their source and safely re-imported without duplicates.
 *
 * - external_ref : stable id from the source system (Tally GUID / REMOTEID)
 * - import_source: 'TALLY' | 'EXCEL' (NULL for records created in the app)
 * - bill_ref     : Tally bill-wise reference name, used to link receipts/payments
 */
const TABLES = {
  parties: ['external_ref', 'import_source'],
  items: ['external_ref', 'import_source'],
  sales_invoices: ['external_ref', 'import_source', 'bill_ref'],
  purchase_bills: ['external_ref', 'import_source', 'bill_ref'],
  payments: ['external_ref', 'import_source'],
  purchase_returns: ['external_ref', 'import_source', 'cess_total'],
};

/** Compensation cess carried over from Tally (kept out of GST totals, included in grand_total). */
const CESS_TABLES = ['sales_invoices', 'purchase_bills'];

const DEFS = {
  external_ref: 'ADD COLUMN external_ref VARCHAR(120) NULL',
  import_source: 'ADD COLUMN import_source VARCHAR(20) NULL',
  bill_ref: 'ADD COLUMN bill_ref VARCHAR(120) NULL',
  cess_total: 'ADD COLUMN cess_total DECIMAL(14,2) NOT NULL DEFAULT 0.00',
};

export async function ensureImportSchema() {
  await ensurePlanSchema();
  for (const [table, cols] of Object.entries(TABLES)) {
    const existing = await query(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [env.db.database, table]
    );
    if (!existing.length) continue; // table created later (purchase_returns on a fresh database: next start)
    const names = new Set(existing.map((c) => c.COLUMN_NAME));
    const want = CESS_TABLES.includes(table) ? [...cols, 'cess_total'] : cols;
    const clauses = want.filter((c) => !names.has(c)).map((c) => DEFS[c]);
    if (clauses.length) await query(`ALTER TABLE ${table} ${clauses.join(', ')}`);

    const idx = await query(
      `SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [env.db.database, table, `idx_${table}_extref`]
    );
    if (!idx.length) await query(`ALTER TABLE ${table} ADD INDEX idx_${table}_extref (company_id, external_ref)`);
  }
}

/** Multi-plan pricing: admin-editable plan list and free-form plan codes. */
export async function ensurePlanSchema() {
  const cfgCols = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'platform_config'`,
    [env.db.database]
  );
  if (!cfgCols.some((c) => c.COLUMN_NAME === 'plans_json')) {
    await query(`ALTER TABLE platform_config ADD COLUMN plans_json JSON NULL`);
  }
  const subCol = await query(
    `SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'subscriptions' AND COLUMN_NAME = 'plan_code'`,
    [env.db.database]
  );
  if (subCol[0] && String(subCol[0].DATA_TYPE).toLowerCase() === 'enum') {
    await query(`ALTER TABLE subscriptions MODIFY COLUMN plan_code VARCHAR(40) NOT NULL DEFAULT 'PLAN_12M'`);
  }
}

