import { query } from './pool.js';
import { env } from '../config/env.js';

/**
 * Schema for: sales orders, stock-moving sales/purchase returns, item masters
 * (groups / categories / units), stock adjustments and custom fields.
 * Additive and idempotent — safe on every boot.
 */

async function columns(table) {
  const rows = await query(
    `SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [env.db.database, table]
  );
  return new Map(rows.map((r) => [r.COLUMN_NAME, String(r.COLUMN_TYPE)]));
}

async function addColumns(table, desired) {
  const have = await columns(table);
  const clauses = desired.filter(([c]) => !have.has(c)).map(([, sql]) => sql);
  if (clauses.length) await query(`ALTER TABLE ${table} ${clauses.join(', ')}`);
}

export const SALES_DOC_ENUM = [
  'TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY', 'SALES_RECEIPT',
  'QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN', 'CREDIT_NOTE', 'DEBIT_NOTE',
];

export async function ensureModulesSchema() {
  // ---------- Sales documents ----------
  const si = await columns('sales_invoices');
  if (si.get('doc_type') && !si.get('doc_type').includes("'SALES_ORDER'")) {
    await query(`ALTER TABLE sales_invoices MODIFY COLUMN doc_type ENUM(${SALES_DOC_ENUM.map((v) => `'${v}'`).join(', ')}) NOT NULL DEFAULT 'TAX_INVOICE'`);
  }
  await addColumns('companies', [
    ['ai_voice_language', "ADD COLUMN ai_voice_language VARCHAR(8) NOT NULL DEFAULT 'auto'"],
  ]);
  // Wrong-code counter: a code is thrown away after 5 bad guesses.
  await addColumns('users', [
    ['otp_attempts', 'ADD COLUMN otp_attempts INT NOT NULL DEFAULT 0'],
  ]);
  // Codes are stored as an HMAC (64 hex chars), never in plain text.
  const userCols = await columns('users');
  if (userCols.get('otp_code') && !/varchar\((6[4-9]|[7-9]\d|\d{3,})\)/.test(userCols.get('otp_code'))) {
    await query(`ALTER TABLE users MODIFY COLUMN otp_code VARCHAR(64) NULL`);
  }
  await addColumns('expenses', [
    ['reverse_charge', 'ADD COLUMN reverse_charge TINYINT(1) NOT NULL DEFAULT 0'],
  ]);
  await addColumns('payments', [
    ['advance_gst_rate', 'ADD COLUMN advance_gst_rate DECIMAL(5,2) NULL'],
  ]);
  await addColumns('sales_invoices', [
    ['returns_stock', 'ADD COLUMN returns_stock TINYINT(1) NOT NULL DEFAULT 0'],
    ['against_invoice_id', 'ADD COLUMN against_invoice_id INT NULL'],
    ['credited_amount', 'ADD COLUMN credited_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['custom_fields_json', 'ADD COLUMN custom_fields_json JSON NULL'],
  ]);

  await addColumns('companies', [
    ['so_prefix', "ADD COLUMN so_prefix VARCHAR(30) NOT NULL DEFAULT 'SO/{FY}/'"],
    ['next_so_seq', 'ADD COLUMN next_so_seq INT NOT NULL DEFAULT 1'],
    ['pr_prefix', "ADD COLUMN pr_prefix VARCHAR(30) NOT NULL DEFAULT 'PR/{FY}/'"],
    ['next_pr_seq', 'ADD COLUMN next_pr_seq INT NOT NULL DEFAULT 1'],
    ['adj_prefix', "ADD COLUMN adj_prefix VARCHAR(30) NOT NULL DEFAULT 'ADJ/{FY}/'"],
    ['next_adj_seq', 'ADD COLUMN next_adj_seq INT NOT NULL DEFAULT 1'],
  ]);

  await addColumns('purchase_bills', [
    ['returned_amount', 'ADD COLUMN returned_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['custom_fields_json', 'ADD COLUMN custom_fields_json JSON NULL'],
  ]);
  await addColumns('purchase_orders', [['custom_fields_json', 'ADD COLUMN custom_fields_json JSON NULL']]);
  await addColumns('parties', [['custom_fields_json', 'ADD COLUMN custom_fields_json JSON NULL']]);
  await addColumns('items', [
    ['group_name', 'ADD COLUMN group_name VARCHAR(120) NULL'],
    ['custom_fields_json', 'ADD COLUMN custom_fields_json JSON NULL'],
  ]);

  // ---------- Purchase returns ----------
  await query(`
    CREATE TABLE IF NOT EXISTS purchase_returns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      vendor_id INT NOT NULL,
      bill_id INT NULL,
      return_number VARCHAR(60) NOT NULL,
      financial_year VARCHAR(20) NOT NULL,
      return_date DATE NOT NULL,
      place_of_supply_code VARCHAR(4) NOT NULL DEFAULT '27',
      place_of_supply_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
      supply_type ENUM('INTRA_STATE', 'INTER_STATE') NOT NULL DEFAULT 'INTRA_STATE',
      taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      igst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      round_off DECIMAL(8,2) NOT NULL DEFAULT 0.00,
      grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      reason VARCHAR(200) NULL,
      notes TEXT NULL,
      status ENUM('APPROVED', 'CANCELLED') NOT NULL DEFAULT 'APPROVED',
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_pr_comp (company_id, return_date),
      CONSTRAINT fk_pr_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      CONSTRAINT fk_pr_vendor FOREIGN KEY (vendor_id) REFERENCES parties(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS purchase_return_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      return_id INT NOT NULL,
      item_id INT NULL,
      item_name VARCHAR(200) NOT NULL,
      hsn_sac VARCHAR(20) NULL,
      qty DECIMAL(12,3) NOT NULL DEFAULT 1.000,
      unit VARCHAR(30) NOT NULL DEFAULT 'Nos',
      rate DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18.00,
      taxable_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      igst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      line_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      CONSTRAINT fk_pri_ret FOREIGN KEY (return_id) REFERENCES purchase_returns(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- Item masters ----------
  await query(`
    CREATE TABLE IF NOT EXISTS item_masters (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      kind ENUM('GROUP', 'CATEGORY', 'UNIT') NOT NULL,
      name VARCHAR(120) NOT NULL,
      code VARCHAR(20) NULL,
      description VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_item_master (company_id, kind, name),
      CONSTRAINT fk_im_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- Stock adjustments ----------
  await query(`
    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      adj_number VARCHAR(60) NOT NULL,
      adj_date DATE NOT NULL,
      reason VARCHAR(40) NOT NULL,
      notes TEXT NULL,
      status ENUM('POSTED', 'CANCELLED') NOT NULL DEFAULT 'POSTED',
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_adj_comp (company_id, adj_date),
      CONSTRAINT fk_adj_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS stock_adjustment_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      adjustment_id INT NOT NULL,
      item_id INT NOT NULL,
      item_name VARCHAR(200) NOT NULL,
      unit VARCHAR(30) NULL,
      qty_before DECIMAL(14,3) NOT NULL DEFAULT 0,
      qty_change DECIMAL(14,3) NOT NULL DEFAULT 0,
      qty_after DECIMAL(14,3) NOT NULL DEFAULT 0,
      rate DECIMAL(14,2) NOT NULL DEFAULT 0,
      value DECIMAL(14,2) NOT NULL DEFAULT 0,
      CONSTRAINT fk_adji_adj FOREIGN KEY (adjustment_id) REFERENCES stock_adjustments(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- Custom fields ----------
  await query(`
    CREATE TABLE IF NOT EXISTS custom_fields (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      entity VARCHAR(30) NOT NULL,
      label VARCHAR(80) NOT NULL,
      field_key VARCHAR(60) NOT NULL,
      field_type VARCHAR(20) NOT NULL DEFAULT 'TEXT',
      options_json JSON NULL,
      required TINYINT(1) NOT NULL DEFAULT 0,
      show_on_pdf TINYINT(1) NOT NULL DEFAULT 1,
      sort_order INT NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cf (company_id, entity, field_key),
      CONSTRAINT fk_cf_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- Financial-year rollover ----------
  await addColumns('companies', [['auto_fy_rollover', 'ADD COLUMN auto_fy_rollover TINYINT(1) NOT NULL DEFAULT 1']]);
  await query(`
    CREATE TABLE IF NOT EXISTS fy_rollovers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      from_fy VARCHAR(20) NULL,
      to_fy VARCHAR(20) NOT NULL,
      trigger_type VARCHAR(10) NOT NULL DEFAULT 'AUTO',
      details_json JSON NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fyr_comp (company_id, created_at),
      CONSTRAINT fk_fyr_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- On-account payments: allocations of a receipt / payout to documents ----------
  await query(`
    CREATE TABLE IF NOT EXISTS payment_allocations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      payment_id INT NOT NULL,
      sales_invoice_id INT NULL,
      purchase_bill_id INT NULL,
      amount DECIMAL(14,2) NOT NULL,
      allocated_on DATE NOT NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_pa_payment (payment_id),
      INDEX idx_pa_inv (sales_invoice_id),
      INDEX idx_pa_bill (purchase_bill_id),
      CONSTRAINT fk_pa_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      CONSTRAINT fk_pa_pay FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- Accounts: cash / bank / capital / loans / assets, opening balances, money entries ----------
  await query(`
    CREATE TABLE IF NOT EXISTS ledger_accounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      kind VARCHAR(20) NOT NULL,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      account_no VARCHAR(40) NULL,
      notes VARCHAR(255) NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_la_comp (company_id, kind),
      CONSTRAINT fk_la_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS account_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      entry_date DATE NOT NULL,
      entry_type VARCHAR(30) NOT NULL DEFAULT 'OTHER',
      from_account_id INT NOT NULL,
      to_account_id INT NOT NULL,
      amount DECIMAL(14,2) NOT NULL,
      reference_no VARCHAR(80) NULL,
      narration VARCHAR(255) NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ae_comp (company_id, entry_date),
      CONSTRAINT fk_ae_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      CONSTRAINT fk_ae_from FOREIGN KEY (from_account_id) REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
      CONSTRAINT fk_ae_to FOREIGN KEY (to_account_id) REFERENCES ledger_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB
  `);
  await addColumns('payments', [['account_id', 'ADD COLUMN account_id INT NULL']]);
  await addColumns('expenses', [['account_id', 'ADD COLUMN account_id INT NULL']]);
  await addColumns('companies', [['books_start_date', 'ADD COLUMN books_start_date DATE NULL']]);

  // ---------- AI assistant (chat that proposes actions; the user confirms each one) ----------
  await query(`
    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      account_id INT NOT NULL,
      source VARCHAR(12) NOT NULL,
      source_id INT NOT NULL,
      bank_date DATE NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_br_src (company_id, source, source_id),
      INDEX idx_br_acc (company_id, account_id),
      CONSTRAINT fk_br_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS credit_note_applications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      credit_note_id INT NOT NULL,
      sales_invoice_id INT NOT NULL,
      amount DECIMAL(14,2) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cna_cn (credit_note_id),
      INDEX idx_cna_inv (sales_invoice_id),
      CONSTRAINT fk_cna_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS ai_agent_actions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      user_id INT NULL,
      action_type VARCHAR(40) NOT NULL,
      method VARCHAR(10) NOT NULL,
      endpoint VARCHAR(200) NOT NULL,
      payload_json JSON NOT NULL,
      preview_json JSON NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'PENDING',
      result_json JSON NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      done_at DATETIME NULL,
      INDEX idx_aaa_comp (company_id, status),
      CONSTRAINT fk_aaa_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  const usageType = await query(`SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ai_usage_logs' AND COLUMN_NAME = 'request_type'`);
  if (usageType.length && !String(usageType[0].t).includes("'VOICE'")) {
    await query(`ALTER TABLE ai_usage_logs MODIFY request_type ENUM('BILL_SCAN','ASSISTANT','AGENT_CHAT','AGENT_ACTION','VOICE') NOT NULL`);
  }
}
