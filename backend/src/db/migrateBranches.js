import { query } from './pool.js';
import { env } from '../config/env.js';

/**
 * Branches (multi-location companies). Additive and idempotent — safe on every boot.
 * Every company gets a "Head Office" branch; existing documents are moved into it.
 */

export const BRANCH_DOC_TABLES = ['sales_invoices', 'purchase_bills', 'purchase_orders', 'payments', 'expenses', 'recurring_schedules'];

async function tableExists(table) {
  const rows = await query(
    `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1`,
    [env.db.database, table]
  );
  return rows.length > 0;
}

async function hasColumn(table, column) {
  const rows = await query(
    `SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [env.db.database, table, column]
  );
  return rows.length > 0;
}

export async function ensureBranchSchema() {
  await query(`
    CREATE TABLE IF NOT EXISTS branches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      code VARCHAR(12) NOT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      address TEXT NULL,
      address_line2 VARCHAR(255) NULL,
      city VARCHAR(100) NULL,
      pincode VARCHAR(12) NULL,
      state_code VARCHAR(4) NULL,
      state_name VARCHAR(80) NULL,
      gstin VARCHAR(20) NULL,
      phone VARCHAR(30) NULL,
      email VARCHAR(190) NULL,
      bank_name VARCHAR(160) NULL,
      bank_branch VARCHAR(160) NULL,
      bank_account_no VARCHAR(40) NULL,
      bank_ifsc VARCHAR(20) NULL,
      upi_id VARCHAR(100) NULL,
      logo_url VARCHAR(500) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_branch_code (company_id, code),
      KEY idx_branch_company (company_id),
      CONSTRAINT fk_branch_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS branch_series (
      branch_id INT NOT NULL,
      seq_col VARCHAR(40) NOT NULL,
      next_seq INT NOT NULL DEFAULT 1,
      PRIMARY KEY (branch_id, seq_col),
      CONSTRAINT fk_bs_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  for (const table of BRANCH_DOC_TABLES) {
    if (!(await tableExists(table))) continue;
    if (!(await hasColumn(table, 'branch_id'))) {
      await query(`ALTER TABLE ${table} ADD COLUMN branch_id INT NULL, ADD KEY idx_${table}_branch (company_id, branch_id)`);
    }
  }

  // ---- Phase 2: branch access per team member ----
  if (!(await hasColumn('company_users', 'all_branches'))) {
    await query(`ALTER TABLE company_users ADD COLUMN all_branches TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN default_branch_id INT NULL`);
  }
  const roleCol = await query(
    `SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'company_users' AND COLUMN_NAME = 'role'`,
    [env.db.database]
  );
  if (roleCol[0] && !String(roleCol[0].COLUMN_TYPE).includes('BRANCH_MANAGER')) {
    await query(`ALTER TABLE company_users MODIFY COLUMN role ENUM('OWNER', 'ADMIN', 'BRANCH_MANAGER', 'ACCOUNTANT', 'STAFF') NOT NULL DEFAULT 'STAFF'`);
  }
  await query(`
    CREATE TABLE IF NOT EXISTS company_user_branches (
      company_user_id INT NOT NULL,
      branch_id INT NOT NULL,
      PRIMARY KEY (company_user_id, branch_id),
      KEY idx_cub_branch (branch_id),
      CONSTRAINT fk_cub_member FOREIGN KEY (company_user_id) REFERENCES company_users(id) ON DELETE CASCADE,
      CONSTRAINT fk_cub_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  if (!(await hasColumn('audit_logs', 'branch_id'))) {
    await query(`ALTER TABLE audit_logs ADD COLUMN branch_id INT NULL, ADD KEY idx_audit_branch (company_id, branch_id)`);
  }

  // One Head Office per company, from its own profile.
  await query(`
    INSERT INTO branches (company_id, name, code, is_default, is_active, state_code, state_name, gstin)
    SELECT c.id, 'Head Office', 'HO', 1, 1, c.state_code, c.state_name, c.gstin
    FROM companies c
    WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.company_id = c.id AND b.is_default = 1)
      AND NOT EXISTS (SELECT 1 FROM branches b WHERE b.company_id = c.id AND b.code = 'HO')
  `);

  // Existing documents belong to the head office.
  for (const table of BRANCH_DOC_TABLES) {
    if (!(await tableExists(table))) continue;
    await query(`
      UPDATE ${table} t
      JOIN branches b ON b.company_id = t.company_id AND b.is_default = 1
      SET t.branch_id = b.id
      WHERE t.branch_id IS NULL
    `);
  }

  await ensureBranchPhase3Schema();
}

/**
 * Phase 3 + 5: stock per branch, stock transfers, money accounts per branch,
 * approval workflow and branch-level document settings.
 *
 * Stock model: items.stock_qty stays the company total (every existing report keeps
 * working). item_branch_stock holds the quantity at each branch other than the head
 * office; the head office has what is left (total − other branches − goods in transit).
 */
async function ensureBranchPhase3Schema() {
  await query(`
    CREATE TABLE IF NOT EXISTS item_branch_stock (
      item_id INT NOT NULL,
      branch_id INT NOT NULL,
      company_id INT NOT NULL,
      qty DECIMAL(14,3) NOT NULL DEFAULT 0.000,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (item_id, branch_id),
      KEY idx_ibs_branch (company_id, branch_id),
      CONSTRAINT fk_ibs_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
      CONSTRAINT fk_ibs_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS stock_transfers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      transfer_number VARCHAR(40) NOT NULL,
      transfer_date DATE NOT NULL,
      from_branch_id INT NOT NULL,
      to_branch_id INT NOT NULL,
      status ENUM('DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
      doc_kind ENUM('CHALLAN', 'TRANSFER_INVOICE') NOT NULL DEFAULT 'CHALLAN',
      supply_type ENUM('INTRA', 'INTER') NOT NULL DEFAULT 'INTRA',
      from_gstin VARCHAR(20) NULL,
      to_gstin VARCHAR(20) NULL,
      taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      igst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      vehicle_no VARCHAR(30) NULL,
      notes VARCHAR(500) NULL,
      created_by INT NULL,
      dispatched_by INT NULL,
      dispatched_at DATETIME NULL,
      received_by INT NULL,
      received_at DATETIME NULL,
      cancelled_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_transfer_no (company_id, transfer_number),
      KEY idx_st_comp (company_id, transfer_date),
      CONSTRAINT fk_st_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      CONSTRAINT fk_st_from FOREIGN KEY (from_branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
      CONSTRAINT fk_st_to FOREIGN KEY (to_branch_id) REFERENCES branches(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS stock_transfer_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      transfer_id INT NOT NULL,
      item_id INT NOT NULL,
      item_name VARCHAR(200) NOT NULL,
      hsn_sac VARCHAR(20) NULL,
      unit VARCHAR(20) NULL,
      qty DECIMAL(14,3) NOT NULL,
      rate DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      gst_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
      taxable_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      igst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      line_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      KEY idx_sti_transfer (transfer_id),
      CONSTRAINT fk_sti_transfer FOREIGN KEY (transfer_id) REFERENCES stock_transfers(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  if (!(await hasColumn('companies', 'next_transfer_seq'))) {
    await query(`ALTER TABLE companies ADD COLUMN next_transfer_seq INT NOT NULL DEFAULT 1`);
  }
  for (const table of ['purchase_returns', 'stock_adjustments', 'ledger_accounts']) {
    if (!(await tableExists(table))) continue;
    if (!(await hasColumn(table, 'branch_id'))) {
      await query(`ALTER TABLE ${table} ADD COLUMN branch_id INT NULL, ADD KEY idx_${table}_branch (company_id, branch_id)`);
    }
  }
  // A purchase return belongs to the branch of the bill it was raised against.
  if (await tableExists('purchase_returns')) {
    await query(`
      UPDATE purchase_returns r JOIN purchase_bills b ON b.id = r.bill_id
      SET r.branch_id = b.branch_id WHERE r.branch_id IS NULL AND b.branch_id IS NOT NULL
    `);
  }

  // Phase 5: branch-level document settings and approval limits.
  const branchCols = [
    ['invoice_terms', 'ADD COLUMN invoice_terms TEXT NULL'],
    ['quotation_terms', 'ADD COLUMN quotation_terms TEXT NULL'],
    ['invoice_template', 'ADD COLUMN invoice_template VARCHAR(20) NULL'],
    ['default_payment_terms', 'ADD COLUMN default_payment_terms VARCHAR(60) NULL'],
    ['sender_name', 'ADD COLUMN sender_name VARCHAR(120) NULL'],
    ['approval_limit', 'ADD COLUMN approval_limit DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['discount_limit_pct', 'ADD COLUMN discount_limit_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
  ];
  for (const [col, ddl] of branchCols) {
    if (!(await hasColumn('branches', col))) await query(`ALTER TABLE branches ${ddl}`);
  }
  const approvalCols = [
    ['approval_status', 'ADD COLUMN approval_status VARCHAR(12) NULL'],
    ['approval_requested_by', 'ADD COLUMN approval_requested_by INT NULL'],
    ['approval_requested_at', 'ADD COLUMN approval_requested_at DATETIME NULL'],
    ['approval_reason', 'ADD COLUMN approval_reason VARCHAR(255) NULL'],
    ['approved_by', 'ADD COLUMN approved_by INT NULL'],
    ['approved_at', 'ADD COLUMN approved_at DATETIME NULL'],
    ['approval_note', 'ADD COLUMN approval_note VARCHAR(255) NULL'],
  ];
  for (const [col, ddl] of approvalCols) {
    if (!(await hasColumn('sales_invoices', col))) await query(`ALTER TABLE sales_invoices ${ddl}`);
  }
}
