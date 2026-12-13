import { query } from './pool.js';
import { env } from '../config/env.js';

/**
 * Ensures OCR batch/page tables and extended telemetry/hash columns exist on
 * existing MySQL/MariaDB databases without dropping existing rows.
 */
export async function ensureOcrSchema() {
  await query(`
    CREATE TABLE IF NOT EXISTS ai_scan_batches (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      user_id INT NOT NULL,
      total_files INT NOT NULL DEFAULT 1,
      completed_files INT NOT NULL DEFAULT 0,
      failed_files INT NOT NULL DEFAULT 0,
      status ENUM('QUEUED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'QUEUED',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_scan_batch_comp (company_id, created_at),
      CONSTRAINT fk_scan_batch_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS ai_scan_pages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      scan_id INT NOT NULL,
      page_number INT NOT NULL,
      width INT NOT NULL DEFAULT 0,
      height INT NOT NULL DEFAULT 0,
      processing_path VARCHAR(40) NOT NULL DEFAULT 'GEMINI_2_5_FLASH',
      raw_text LONGTEXT NULL,
      raw_markdown LONGTEXT NULL,
      raw_json JSON NULL,
      bounding_boxes_json JSON NULL,
      inference_duration_ms INT NOT NULL DEFAULT 0,
      error_message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_scan_page (scan_id, page_number),
      CONSTRAINT fk_scan_page_parent FOREIGN KEY (scan_id) REFERENCES ai_bill_scans(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  const cols = await query(
    `SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'ai_bill_scans'`,
    [env.db.database]
  );
  const colNames = new Set(cols.map((c) => c.COLUMN_NAME));
  const alterStatements = [];

  const desired = [
    ['batch_id', 'ADD COLUMN batch_id INT NULL AFTER user_id'],
    ['sha256_hash', 'ADD COLUMN sha256_hash VARCHAR(64) NULL AFTER file_path'],
    ['storage_provider', "ADD COLUMN storage_provider ENUM('LOCAL_PRIVATE', 'S3') NOT NULL DEFAULT 'LOCAL_PRIVATE' AFTER sha256_hash"],
    ['storage_key', 'ADD COLUMN storage_key VARCHAR(500) NULL AFTER storage_provider'],
    ['is_duplicate', 'ADD COLUMN is_duplicate TINYINT(1) NOT NULL DEFAULT 0 AFTER storage_key'],
    ['duplicate_of_scan_id', 'ADD COLUMN duplicate_of_scan_id INT NULL AFTER is_duplicate'],
    ['processing_path', 'ADD COLUMN processing_path VARCHAR(40) NULL AFTER credits_used'],
    ['model_id', 'ADD COLUMN model_id VARCHAR(120) NULL AFTER processing_path'],
    ['model_version', 'ADD COLUMN model_version VARCHAR(40) NULL AFTER model_id'],
    ['device_used', 'ADD COLUMN device_used VARCHAR(40) NULL AFTER model_version'],
    ['inference_duration_ms', 'ADD COLUMN inference_duration_ms INT NULL AFTER device_used'],
    ['inference_config_json', 'ADD COLUMN inference_config_json JSON NULL AFTER inference_duration_ms'],
    ['gst_validation_json', 'ADD COLUMN gst_validation_json JSON NULL AFTER confidence_json'],
    ['warnings_json', 'ADD COLUMN warnings_json JSON NULL AFTER gst_validation_json'],
    ['raw_markdown', 'ADD COLUMN raw_markdown LONGTEXT NULL AFTER warnings_json'],
    ['error_message', 'ADD COLUMN error_message TEXT NULL AFTER raw_markdown'],
    ['updated_at', 'ADD COLUMN updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at'],
  ];

  for (const [col, clause] of desired) {
    if (!colNames.has(col)) alterStatements.push(clause);
  }

  const statusCol = cols.find((c) => c.COLUMN_NAME === 'status');
  if (statusCol && (!String(statusCol.COLUMN_TYPE).includes('FAILED') || !String(statusCol.COLUMN_TYPE).includes('CANCELLED'))) {
    alterStatements.push(
      "MODIFY COLUMN status ENUM('QUEUED', 'PROCESSING', 'READY_FOR_REVIEW', 'FAILED', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'QUEUED'"
    );
  }

  if (alterStatements.length > 0) {
    await query(`ALTER TABLE ai_bill_scans ${alterStatements.join(', ')}`);
  }

  // Ensure SHA-256 index exists for fast duplicate detection per tenant
  const idxs = await query(
    `SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'ai_bill_scans' AND INDEX_NAME = 'idx_scan_comp_hash'`,
    [env.db.database]
  );
  if (!idxs.length) {
    await query(`ALTER TABLE ai_bill_scans ADD INDEX idx_scan_comp_hash (company_id, sha256_hash)`);
  }

  // Per-line discount on purchase bills (scanned supplier bills print Disc % / scheme per line)
  const pbiCols = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'purchase_bill_items'`,
    [env.db.database]
  );
  if (pbiCols.length && !pbiCols.some((c) => c.COLUMN_NAME === 'discount_pct')) {
    await query(`ALTER TABLE purchase_bill_items ADD COLUMN discount_pct DECIMAL(8,4) NOT NULL DEFAULT 0 AFTER rate`);
  }

  // Ensure extended company numbering, terms, and bank columns exist
  const compCols = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'companies'`,
    [env.db.database]
  );
  const compColNames = new Set(compCols.map((c) => c.COLUMN_NAME));
  const compAlters = [];
  const compDesired = [
    ['number_digits', 'ADD COLUMN number_digits INT NOT NULL DEFAULT 3 AFTER next_purchase_seq'],
    ['invoice_due_days', 'ADD COLUMN invoice_due_days INT NOT NULL DEFAULT 15 AFTER number_digits'],
    ['quotation_valid_days', 'ADD COLUMN quotation_valid_days INT NOT NULL DEFAULT 15 AFTER invoice_due_days'],
    ['default_place_of_supply', 'ADD COLUMN default_place_of_supply VARCHAR(160) NULL AFTER quotation_valid_days'],
    ['invoice_terms', 'ADD COLUMN invoice_terms TEXT NULL AFTER default_payment_terms'],
    ['quotation_terms', 'ADD COLUMN quotation_terms TEXT NULL AFTER invoice_terms'],
    ['bank_branch', 'ADD COLUMN bank_branch VARCHAR(160) NULL AFTER bank_name'],
    ['bank_account_type', 'ADD COLUMN bank_account_type VARCHAR(80) NULL AFTER bank_ifsc'],
    ['tagline', 'ADD COLUMN tagline VARCHAR(200) NULL AFTER upi_id'],
    ['whatsapp_enabled', 'ADD COLUMN whatsapp_enabled TINYINT(1) NOT NULL DEFAULT 1 AFTER tagline'],
    ['whatsapp_invoice_template', 'ADD COLUMN whatsapp_invoice_template TEXT NULL AFTER whatsapp_enabled'],
    ['whatsapp_reminder_template', 'ADD COLUMN whatsapp_reminder_template TEXT NULL AFTER whatsapp_invoice_template'],
  ];
  for (const [col, clause] of compDesired) {
    if (!compColNames.has(col)) compAlters.push(clause);
  }
  if (compAlters.length > 0) {
    await query(`ALTER TABLE companies ${compAlters.join(', ')}`);
  }

  // Ensure DELIVERY_CHALLAN is supported on sales_invoices.doc_type
  const siDocType = await query(
    `SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'sales_invoices' AND COLUMN_NAME = 'doc_type'`,
    [env.db.database]
  );
  if (siDocType[0] && !String(siDocType[0].COLUMN_TYPE).includes('DELIVERY_CHALLAN')) {
    await query(
      `ALTER TABLE sales_invoices MODIFY COLUMN doc_type ENUM('TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'QUOTATION', 'DELIVERY_CHALLAN', 'CREDIT_NOTE', 'DEBIT_NOTE') NOT NULL DEFAULT 'TAX_INVOICE'`
    );
  }

  // Ensure team invite columns on company_users
  const cuCols = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'company_users'`,
    [env.db.database]
  );
  const cuNames = new Set(cuCols.map((c) => c.COLUMN_NAME));
  const cuAlters = [];
  if (!cuNames.has('invite_token')) cuAlters.push('ADD COLUMN invite_token VARCHAR(96) NULL AFTER status');
  if (!cuNames.has('invited_at')) cuAlters.push('ADD COLUMN invited_at DATETIME NULL AFTER invite_token');
  if (cuAlters.length > 0) {
    await query(`ALTER TABLE company_users ${cuAlters.join(', ')}`);
  }

  // Ensure Purchase Orders tables exist
  await query(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      vendor_id INT NOT NULL,
      po_number VARCHAR(60) NOT NULL,
      financial_year VARCHAR(20) NOT NULL DEFAULT 'FY 2026-27',
      po_date DATE NOT NULL,
      expected_date DATE NULL,
      place_of_supply_code VARCHAR(4) NOT NULL DEFAULT '27',
      place_of_supply_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
      supply_type ENUM('INTRA_STATE', 'INTER_STATE') NOT NULL DEFAULT 'INTRA_STATE',
      taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      cgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      sgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      igst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      round_off DECIMAL(8,2) NOT NULL DEFAULT 0.00,
      grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
      status ENUM('OPEN', 'CONVERTED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
      linked_bill_id INT NULL,
      notes TEXT NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_po_comp (company_id, status),
      CONSTRAINT fk_po_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      CONSTRAINT fk_po_vendor FOREIGN KEY (vendor_id) REFERENCES parties(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      po_id INT NOT NULL,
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
      CONSTRAINT fk_poi_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
}
