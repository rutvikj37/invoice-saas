import { query } from './pool.js';
import { env } from '../config/env.js';

/**
 * Additive schema migration for the Moon-parity feature set.
 * Safe to run on every boot: every change is guarded by an information_schema check.
 */

async function columnSet(table) {
  const cols = await query(
    `SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [env.db.database, table]
  );
  return new Map(cols.map((c) => [c.COLUMN_NAME, String(c.COLUMN_TYPE)]));
}

async function addColumns(table, desired) {
  const existing = await columnSet(table);
  const clauses = desired.filter(([col]) => !existing.has(col)).map(([, clause]) => clause);
  if (clauses.length) {
    await query(`ALTER TABLE ${table} ${clauses.join(', ')}`);
  }
  return existing;
}

async function ensureEnum(table, column, values, defaultValue) {
  const existing = await columnSet(table);
  const type = existing.get(column);
  if (!type) return;
  const missing = values.some((v) => !type.includes(`'${v}'`));
  if (missing) {
    const list = values.map((v) => `'${v}'`).join(', ');
    await query(`ALTER TABLE ${table} MODIFY COLUMN ${column} ENUM(${list}) NOT NULL DEFAULT '${defaultValue}'`);
  }
}

export async function ensureV2Schema() {
  // ---------- Companies ----------
  await ensureEnum(
    'companies',
    'invoice_template',
    ['MODERN', 'CLASSIC', 'COMPACT', 'ROYAL_INDIGO', 'EMERALD_GST', 'MINIMAL_SLATE'],
    'MODERN'
  );
  await addColumns('companies', [
    ['payment_link_url', 'ADD COLUMN payment_link_url VARCHAR(500) NULL'],
    ['address_line2', 'ADD COLUMN address_line2 VARCHAR(255) NULL'],
    ['city', 'ADD COLUMN city VARCHAR(120) NULL'],
    ['website', 'ADD COLUMN website VARCHAR(190) NULL'],
    ['shipping_address', 'ADD COLUMN shipping_address TEXT NULL'],
    ['shipping_city', 'ADD COLUMN shipping_city VARCHAR(120) NULL'],
    ['shipping_state_code', 'ADD COLUMN shipping_state_code VARCHAR(4) NULL'],
    ['shipping_pincode', 'ADD COLUMN shipping_pincode VARCHAR(12) NULL'],
    ['shipping_same_as_billing', 'ADD COLUMN shipping_same_as_billing TINYINT(1) NOT NULL DEFAULT 1'],
    ['purchase_payment_terms', "ADD COLUMN purchase_payment_terms VARCHAR(60) NOT NULL DEFAULT 'Net 30 Days'"],
    ['purchase_due_days', 'ADD COLUMN purchase_due_days INT NOT NULL DEFAULT 30'],
    ['currency_code', "ADD COLUMN currency_code VARCHAR(8) NOT NULL DEFAULT 'INR'"],
    ['show_currency_symbol', 'ADD COLUMN show_currency_symbol TINYINT(1) NOT NULL DEFAULT 1'],
    ['show_currency_code', 'ADD COLUMN show_currency_code TINYINT(1) NOT NULL DEFAULT 0'],
    ['multi_currency_enabled', 'ADD COLUMN multi_currency_enabled TINYINT(1) NOT NULL DEFAULT 0'],
    ['decimal_places', 'ADD COLUMN decimal_places INT NOT NULL DEFAULT 2'],
    ['number_system', "ADD COLUMN number_system VARCHAR(20) NOT NULL DEFAULT 'INDIAN'"],
    ['date_format', "ADD COLUMN date_format VARCHAR(20) NOT NULL DEFAULT 'DD/MM/YYYY'"],
    ['document_language', "ADD COLUMN document_language VARCHAR(10) NOT NULL DEFAULT 'en'"],
    ['timezone', "ADD COLUMN timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata'"],
    ['signature_image', 'ADD COLUMN signature_image MEDIUMTEXT NULL'],
    ['signatory_name', 'ADD COLUMN signatory_name VARCHAR(160) NULL'],
    ['pdf_settings_json', 'ADD COLUMN pdf_settings_json JSON NULL'],
    ['invoice_field_settings_json', 'ADD COLUMN invoice_field_settings_json JSON NULL'],
    ['email_subject_template', 'ADD COLUMN email_subject_template VARCHAR(255) NULL'],
    ['email_body_template', 'ADD COLUMN email_body_template TEXT NULL'],
    ['email_attach_pdf', 'ADD COLUMN email_attach_pdf TINYINT(1) NOT NULL DEFAULT 1'],
    ['bos_prefix', "ADD COLUMN bos_prefix VARCHAR(30) NOT NULL DEFAULT 'BOS/{FY}/'"],
    ['next_bos_seq', 'ADD COLUMN next_bos_seq INT NOT NULL DEFAULT 1'],
    ['receipt_prefix', "ADD COLUMN receipt_prefix VARCHAR(30) NOT NULL DEFAULT 'SR/{FY}/'"],
    ['next_receipt_seq', 'ADD COLUMN next_receipt_seq INT NOT NULL DEFAULT 1'],
    ['proforma_prefix', "ADD COLUMN proforma_prefix VARCHAR(30) NOT NULL DEFAULT 'PI/{FY}/'"],
    ['next_proforma_seq', 'ADD COLUMN next_proforma_seq INT NOT NULL DEFAULT 1'],
    ['challan_prefix', "ADD COLUMN challan_prefix VARCHAR(30) NOT NULL DEFAULT 'DC/{FY}/'"],
    ['next_challan_seq', 'ADD COLUMN next_challan_seq INT NOT NULL DEFAULT 1'],
    ['credit_note_prefix', "ADD COLUMN credit_note_prefix VARCHAR(30) NOT NULL DEFAULT 'CN/{FY}/'"],
    ['next_credit_note_seq', 'ADD COLUMN next_credit_note_seq INT NOT NULL DEFAULT 1'],
    ['debit_note_prefix', "ADD COLUMN debit_note_prefix VARCHAR(30) NOT NULL DEFAULT 'DN/{FY}/'"],
    ['next_debit_note_seq', 'ADD COLUMN next_debit_note_seq INT NOT NULL DEFAULT 1'],
    ['po_prefix', "ADD COLUMN po_prefix VARCHAR(30) NOT NULL DEFAULT 'PO/{FY}/'"],
    ['next_po_seq', 'ADD COLUMN next_po_seq INT NOT NULL DEFAULT 1'],
  ]);

  // ---------- Sales documents ----------
  await ensureEnum(
    'sales_invoices',
    'doc_type',
    ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY', 'SALES_RECEIPT', 'QUOTATION', 'PROFORMA', 'DELIVERY_CHALLAN', 'CREDIT_NOTE', 'DEBIT_NOTE'],
    'TAX_INVOICE'
  );
  await ensureEnum(
    'sales_invoices',
    'template_style',
    ['MODERN', 'CLASSIC', 'COMPACT', 'ROYAL_INDIGO', 'EMERALD_GST', 'MINIMAL_SLATE'],
    'MODERN'
  );
  await addColumns('sales_invoices', [
    ['sub_title', 'ADD COLUMN sub_title VARCHAR(200) NULL'],
    ['po_number', 'ADD COLUMN po_number VARCHAR(80) NULL'],
    ['po_date', 'ADD COLUMN po_date DATE NULL'],
    ['shipping_method', 'ADD COLUMN shipping_method VARCHAR(120) NULL'],
    ['salesperson', 'ADD COLUMN salesperson VARCHAR(160) NULL'],
    ['recipient_name', 'ADD COLUMN recipient_name VARCHAR(160) NULL'],
    ['shipping_address', 'ADD COLUMN shipping_address TEXT NULL'],
    ['internal_notes', 'ADD COLUMN internal_notes TEXT NULL'],
    ['invoice_discount_type', "ADD COLUMN invoice_discount_type VARCHAR(10) NOT NULL DEFAULT 'PERCENT'"],
    ['invoice_discount_value', 'ADD COLUMN invoice_discount_value DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['discount_before_tax', 'ADD COLUMN discount_before_tax TINYINT(1) NOT NULL DEFAULT 1'],
    ['invoice_discount_amount', 'ADD COLUMN invoice_discount_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['shipping_cost', 'ADD COLUMN shipping_cost DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['shipping_tax_rate', 'ADD COLUMN shipping_tax_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['shipping_tax_amount', 'ADD COLUMN shipping_tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['deposit_amount', 'ADD COLUMN deposit_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['currency_code', "ADD COLUMN currency_code VARCHAR(8) NOT NULL DEFAULT 'INR'"],
    ['exchange_rate', 'ADD COLUMN exchange_rate DECIMAL(14,6) NOT NULL DEFAULT 1.000000'],
    ['receipt_payment_mode', 'ADD COLUMN receipt_payment_mode VARCHAR(20) NULL'],
    ['customer_signature', 'ADD COLUMN customer_signature MEDIUMTEXT NULL'],
    ['customer_signed_name', 'ADD COLUMN customer_signed_name VARCHAR(160) NULL'],
    ['customer_signed_at', 'ADD COLUMN customer_signed_at DATETIME NULL'],
    ['recurring_schedule_id', 'ADD COLUMN recurring_schedule_id INT NULL'],
    ['pdf_settings_json', 'ADD COLUMN pdf_settings_json JSON NULL'],
    ['tds_section', 'ADD COLUMN tds_section VARCHAR(24) NULL'],
    ['tds_rate', 'ADD COLUMN tds_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['tds_amount', 'ADD COLUMN tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['tcs_rate', 'ADD COLUMN tcs_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['tcs_amount', 'ADD COLUMN tcs_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
  ]);

  await addColumns('sales_invoice_items', [
    ['line_type', "ADD COLUMN line_type VARCHAR(10) NOT NULL DEFAULT 'PRODUCT'"],
    ['description', 'ADD COLUMN description TEXT NULL'],
    ['mrp', 'ADD COLUMN mrp DECIMAL(14,2) NULL'],
    ['sort_order', 'ADD COLUMN sort_order INT NOT NULL DEFAULT 0'],
  ]);

  // ---------- Items ----------
  await addColumns('items', [
    ['mrp', 'ADD COLUMN mrp DECIMAL(14,2) NULL'],
    ['category', 'ADD COLUMN category VARCHAR(120) NULL'],
    ['default_qty', 'ADD COLUMN default_qty DECIMAL(12,3) NOT NULL DEFAULT 1.000'],
  ]);

  // ---------- Expenses (edit + recurring) ----------
  await addColumns('expenses', [
    ['recurring_frequency', "ADD COLUMN recurring_frequency VARCHAR(12) NOT NULL DEFAULT 'NONE'"],
    ['next_recurring_date', 'ADD COLUMN next_recurring_date DATE NULL'],
    ['recurring_active', 'ADD COLUMN recurring_active TINYINT(1) NOT NULL DEFAULT 0'],
    ['recurring_end_date', 'ADD COLUMN recurring_end_date DATE NULL'],
    ['recurring_anchor_day', 'ADD COLUMN recurring_anchor_day TINYINT NULL'],
    ['source_expense_id', 'ADD COLUMN source_expense_id INT NULL'],
    ['supply_type', "ADD COLUMN supply_type VARCHAR(12) NOT NULL DEFAULT 'INTRA_STATE'"],
    ['updated_at', 'ADD COLUMN updated_at DATETIME NULL'],
    ['tds_section', 'ADD COLUMN tds_section VARCHAR(24) NULL'],
    ['tds_rate', 'ADD COLUMN tds_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['tds_amount', 'ADD COLUMN tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['net_payable', 'ADD COLUMN net_payable DECIMAL(14,2) NULL'],
  ]);

  // ---------- Recurring invoice schedules ----------
  await ensureEnum('recurring_schedules', 'frequency', ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'], 'MONTHLY');
  await addColumns('recurring_schedules', [
    ['end_date', 'ADD COLUMN end_date DATE NULL'],
    ['runs_count', 'ADD COLUMN runs_count INT NOT NULL DEFAULT 0'],
    ['last_error', 'ADD COLUMN last_error TEXT NULL'],
    ['last_invoice_id', 'ADD COLUMN last_invoice_id INT NULL'],
    ['created_by', 'ADD COLUMN created_by INT NULL'],
    ['anchor_day', 'ADD COLUMN anchor_day TINYINT NULL'],
  ]);

  // ---------- Purchase orders ----------
  await addColumns('purchase_orders', [
    ['shipping_address', 'ADD COLUMN shipping_address TEXT NULL'],
    ['terms', 'ADD COLUMN terms TEXT NULL'],
    ['public_token', 'ADD COLUMN public_token VARCHAR(64) NULL'],
  ]);
  await ensureEnum('purchase_orders', 'status', ['DRAFT', 'OPEN', 'SENT', 'CONVERTED', 'CANCELLED'], 'OPEN');
  await addColumns('purchase_order_items', [
    ['description', 'ADD COLUMN description TEXT NULL'],
    ['sort_order', 'ADD COLUMN sort_order INT NOT NULL DEFAULT 0'],
  ]);

  // ---------- Document attachments ----------
  await query(`
    CREATE TABLE IF NOT EXISTS document_attachments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      entity_type VARCHAR(40) NOT NULL,
      entity_id INT NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_mime VARCHAR(120) NULL,
      file_size INT NOT NULL DEFAULT 0,
      storage_name VARCHAR(255) NOT NULL,
      uploaded_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_att_entity (company_id, entity_type, entity_id),
      CONSTRAINT fk_att_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- AI Request Usage Logs (Daily & Per-Client Telemetry) ----------
  await query(`
    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      user_id INT NULL,
      request_type ENUM('BILL_SCAN', 'ASSISTANT') NOT NULL,
      provider VARCHAR(24) NOT NULL DEFAULT 'openai',
      model_id VARCHAR(80) NULL,
      credits_used INT NOT NULL DEFAULT 0,
      total_tokens INT NOT NULL DEFAULT 0,
      status ENUM('SUCCESS', 'FAILED') NOT NULL DEFAULT 'SUCCESS',
      source_scan_id INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ai_usage_scan (source_scan_id),
      INDEX idx_ai_usage_comp_date (company_id, created_at),
      INDEX idx_ai_usage_date (created_at),
      CONSTRAINT fk_ai_usage_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);

  // ---------- AI Credit Top-Up Purchases ----------
  await query(`
    CREATE TABLE IF NOT EXISTS ai_credit_topups (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NULL,
      user_id INT NOT NULL,
      subscription_id INT NOT NULL,
      pack_code VARCHAR(40) NOT NULL,
      pack_name VARCHAR(120) NOT NULL,
      credits_added INT NOT NULL,
      amount_inr DECIMAL(12,2) NOT NULL,
      gst_inr DECIMAL(12,2) NOT NULL,
      total_inr DECIMAL(12,2) NOT NULL,
      razorpay_order_id VARCHAR(120) NOT NULL UNIQUE,
      razorpay_payment_id VARCHAR(120) NULL,
      status ENUM('PENDING', 'PAID') NOT NULL DEFAULT 'PENDING',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      paid_at DATETIME NULL,
      INDEX idx_topup_user (user_id, created_at),
      CONSTRAINT fk_topup_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await addColumns('ai_credit_topups', [
    ['invoice_number', 'ADD COLUMN invoice_number VARCHAR(40) NULL'],
  ]);

  // Idempotently backfill historical bill scans into ai_usage_logs once.
  await query(`
    INSERT IGNORE INTO ai_usage_logs (company_id, user_id, request_type, provider, model_id, credits_used, total_tokens, status, source_scan_id, created_at)
    SELECT
      company_id,
      user_id,
      'BILL_SCAN',
      CASE WHEN processing_path LIKE '%OPENAI%' THEN 'openai' ELSE 'gemini' END,
      model_id,
      credits_used,
      COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(inference_config_json, '$.total_tokens')) AS UNSIGNED), 0),
      CASE WHEN status = 'FAILED' THEN 'FAILED' ELSE 'SUCCESS' END,
      id,
      created_at
    FROM ai_bill_scans
  `);

  // ---------- Platform Config: Customizable AI Credit Top-Up Packs & Promo Codes ----------
  await addColumns('platform_config', [
    ['topup_packs_json', 'ADD COLUMN topup_packs_json JSON NULL'],
    ['promo_codes_json', 'ADD COLUMN promo_codes_json JSON NULL'],
  ]);

  // ---------- Subscriptions: GST Tax Invoice & Promo fields ----------
  await addColumns('subscriptions', [
    ['invoice_number', 'ADD COLUMN invoice_number VARCHAR(40) NULL'],
    ['gst_inr', 'ADD COLUMN gst_inr DECIMAL(12,2) NOT NULL DEFAULT 0.00'],
    ['total_inr', 'ADD COLUMN total_inr DECIMAL(12,2) NOT NULL DEFAULT 0.00'],
    ['promo_code', 'ADD COLUMN promo_code VARCHAR(40) NULL'],
    ['discount_inr', 'ADD COLUMN discount_inr DECIMAL(12,2) NOT NULL DEFAULT 0.00'],
  ]);

  // ---------- Paid Orders: Promo fields ----------
  await addColumns('paid_orders', [
    ['promo_code', 'ADD COLUMN promo_code VARCHAR(40) NULL'],
    ['discount_inr', 'ADD COLUMN discount_inr DECIMAL(12,2) NOT NULL DEFAULT 0.00'],
  ]);

  // ---------- Purchase Bills: TDS / TCS fields ----------
  await addColumns('purchase_bills', [
    ['tds_section', 'ADD COLUMN tds_section VARCHAR(24) NULL'],
    ['tds_rate', 'ADD COLUMN tds_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['tds_amount', 'ADD COLUMN tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
    ['tcs_rate', 'ADD COLUMN tcs_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00'],
    ['tcs_amount', 'ADD COLUMN tcs_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00'],
  ]);

  // ---------- Default annual AI credits: 100/year ----------
  const platCols = await query(
    `SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'platform_config' AND COLUMN_NAME = 'default_ai_pages'`,
    [env.db.database]
  );
  if (platCols.length && String(platCols[0].COLUMN_DEFAULT) === '50') {
    await query(`ALTER TABLE platform_config MODIFY COLUMN default_ai_pages INT NOT NULL DEFAULT 100`);
    await query(`UPDATE platform_config SET default_ai_pages = 100 WHERE id = 1 AND default_ai_pages = 50`);
    await query(`ALTER TABLE subscriptions MODIFY COLUMN ai_credits_total INT NOT NULL DEFAULT 100`).catch(() => {});
    await query(`ALTER TABLE paid_orders MODIFY COLUMN ai_credits_total INT NOT NULL DEFAULT 100`).catch(() => {});
  }
}
