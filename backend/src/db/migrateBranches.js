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
}
