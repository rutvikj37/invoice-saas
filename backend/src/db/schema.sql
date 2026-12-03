-- TechX Invoice AI — MySQL / MariaDB Schema
CREATE DATABASE IF NOT EXISTS `techx_invoice_ai`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `techx_invoice_ai`;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  phone VARCHAR(30) NULL,
  google_id VARCHAR(128) NULL,
  role ENUM('SUPER_ADMIN', 'OWNER', 'ACCOUNTANT', 'STAFF') NOT NULL DEFAULT 'OWNER',
  password_hash VARCHAR(255) NULL,
  otp_code VARCHAR(16) NULL,
  otp_expires_at DATETIME NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS subscriptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  plan_code ENUM('STARTER_ANNUAL', 'GROWTH_ANNUAL', 'ENTERPRISE_ANNUAL') NOT NULL DEFAULT 'STARTER_ANNUAL',
  plan_name VARCHAR(120) NOT NULL,
  amount_inr DECIMAL(12,2) NOT NULL DEFAULT 1999.00,
  status ENUM('ACTIVE', 'TRIAL', 'EXPIRED', 'PENDING') NOT NULL DEFAULT 'ACTIVE',
  ai_credits_total INT NOT NULL DEFAULT 100,
  ai_credits_used INT NOT NULL DEFAULT 0,
  razorpay_order_id VARCHAR(120) NULL,
  razorpay_payment_id VARCHAR(120) NULL,
  starts_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sub_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS companies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  owner_user_id INT NOT NULL,
  legal_name VARCHAR(200) NOT NULL,
  business_type VARCHAR(100) NOT NULL DEFAULT 'Private Limited (Pvt Ltd)',
  gst_registered TINYINT(1) NOT NULL DEFAULT 1,
  gstin VARCHAR(20) NULL,
  gst_reg_type ENUM('REGULAR', 'COMPOSITION', 'UNREGISTERED') NOT NULL DEFAULT 'REGULAR',
  state_code VARCHAR(4) NOT NULL DEFAULT '27',
  state_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  address TEXT NULL,
  pincode VARCHAR(12) NULL,
  email VARCHAR(190) NULL,
  phone VARCHAR(30) NULL,
  logo_url VARCHAR(500) NULL,
  financial_year VARCHAR(20) NOT NULL DEFAULT 'FY 2025-26',
  invoice_prefix VARCHAR(30) NOT NULL DEFAULT 'INV-2025-',
  next_invoice_seq INT NOT NULL DEFAULT 1043,
  quotation_prefix VARCHAR(30) NOT NULL DEFAULT 'QTN-2025-',
  next_quotation_seq INT NOT NULL DEFAULT 415,
  purchase_prefix VARCHAR(30) NOT NULL DEFAULT 'PUR-2025-',
  next_purchase_seq INT NOT NULL DEFAULT 210,
  number_digits INT NOT NULL DEFAULT 3,
  invoice_due_days INT NOT NULL DEFAULT 15,
  quotation_valid_days INT NOT NULL DEFAULT 15,
  default_place_of_supply VARCHAR(160) NULL,
  default_payment_terms VARCHAR(60) NOT NULL DEFAULT 'Net 15 Days',
  invoice_terms TEXT NULL,
  quotation_terms TEXT NULL,
  default_gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  price_mode ENUM('EXCLUSIVE', 'INCLUSIVE') NOT NULL DEFAULT 'EXCLUSIVE',
  auto_round_off TINYINT(1) NOT NULL DEFAULT 1,
  bank_name VARCHAR(140) NULL,
  bank_branch VARCHAR(160) NULL,
  bank_account_no VARCHAR(60) NULL,
  bank_ifsc VARCHAR(20) NULL,
  bank_account_type VARCHAR(80) NULL,
  upi_id VARCHAR(120) NULL,
  tagline VARCHAR(200) NULL,
  whatsapp_enabled TINYINT(1) NOT NULL DEFAULT 1,
  whatsapp_invoice_template TEXT NULL,
  whatsapp_reminder_template TEXT NULL,
  invoice_template ENUM('MODERN', 'CLASSIC', 'COMPACT') NOT NULL DEFAULT 'MODERN',
  show_signature TINYINT(1) NOT NULL DEFAULT 1,
  onboarding_completed TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_comp_owner FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS company_users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  user_id INT NOT NULL,
  role ENUM('OWNER', 'ADMIN', 'ACCOUNTANT', 'STAFF') NOT NULL DEFAULT 'STAFF',
  status ENUM('ACTIVE', 'INVITED', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
  invite_token VARCHAR(96) NULL,
  invited_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_company_user (company_id, user_id),
  CONSTRAINT fk_cu_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_cu_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS parties (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  type ENUM('CUSTOMER', 'VENDOR', 'BOTH') NOT NULL DEFAULT 'CUSTOMER',
  name VARCHAR(200) NOT NULL,
  gstin VARCHAR(20) NULL,
  state_code VARCHAR(4) NOT NULL DEFAULT '27',
  state_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  email VARCHAR(190) NULL,
  phone VARCHAR(30) NULL,
  billing_address TEXT NULL,
  shipping_address TEXT NULL,
  opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_parties_comp_type (company_id, type),
  CONSTRAINT fk_party_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  item_type ENUM('GOODS', 'SERVICE') NOT NULL DEFAULT 'GOODS',
  name VARCHAR(200) NOT NULL,
  sku VARCHAR(80) NULL,
  hsn_sac VARCHAR(20) NULL,
  unit VARCHAR(30) NOT NULL DEFAULT 'Nos',
  sale_price DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  purchase_price DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  stock_qty DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  low_stock_alert DECIMAL(14,2) NOT NULL DEFAULT 5.00,
  description TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_items_comp (company_id),
  CONSTRAINT fk_item_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sales_invoices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  party_id INT NOT NULL,
  doc_type ENUM('TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'QUOTATION', 'DELIVERY_CHALLAN', 'CREDIT_NOTE', 'DEBIT_NOTE') NOT NULL DEFAULT 'TAX_INVOICE',
  invoice_number VARCHAR(60) NOT NULL,
  financial_year VARCHAR(20) NOT NULL DEFAULT 'FY 2025-26',
  invoice_date DATE NOT NULL,
  due_date DATE NULL,
  place_of_supply_code VARCHAR(4) NOT NULL DEFAULT '27',
  place_of_supply_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  supply_type ENUM('INTRA_STATE', 'INTER_STATE') NOT NULL DEFAULT 'INTRA_STATE',
  price_mode ENUM('EXCLUSIVE', 'INCLUSIVE') NOT NULL DEFAULT 'EXCLUSIVE',
  subtotal DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  discount_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  cgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  sgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  igst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  round_off DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance_due DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  status ENUM('DRAFT', 'FINALIZED', 'CANCELLED', 'CONVERTED') NOT NULL DEFAULT 'DRAFT',
  payment_status ENUM('UNPAID', 'PARTIAL', 'PAID', 'OVERDUE') NOT NULL DEFAULT 'UNPAID',
  notes TEXT NULL,
  terms TEXT NULL,
  source_doc_id INT NULL,
  template_style ENUM('MODERN', 'CLASSIC', 'COMPACT') NOT NULL DEFAULT 'MODERN',
  public_token VARCHAR(64) NULL,
  created_by INT NULL,
  finalized_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_comp_inv_num (company_id, financial_year, invoice_number),
  INDEX idx_si_comp_type (company_id, doc_type, status),
  CONSTRAINT fk_si_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_si_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS sales_invoice_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT NOT NULL,
  item_id INT NULL,
  item_name VARCHAR(200) NOT NULL,
  hsn_sac VARCHAR(20) NULL,
  qty DECIMAL(12,3) NOT NULL DEFAULT 1.000,
  unit VARCHAR(30) NOT NULL DEFAULT 'Nos',
  rate DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  taxable_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  cgst_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  sgst_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  igst_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  igst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  line_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  CONSTRAINT fk_sii_inv FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ai_bill_scans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  user_id INT NOT NULL,
  batch_id INT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_mime VARCHAR(100) NULL,
  file_size INT NOT NULL DEFAULT 0,
  file_path VARCHAR(500) NULL,
  sha256_hash VARCHAR(64) NULL,
  storage_provider ENUM('LOCAL_PRIVATE', 'S3') NOT NULL DEFAULT 'LOCAL_PRIVATE',
  storage_key VARCHAR(500) NULL,
  is_duplicate TINYINT(1) NOT NULL DEFAULT 0,
  duplicate_of_scan_id INT NULL,
  page_count INT NOT NULL DEFAULT 1,
  credits_used INT NOT NULL DEFAULT 1,
  processing_path VARCHAR(40) NULL,
  model_id VARCHAR(120) NULL,
  model_version VARCHAR(40) NULL,
  device_used VARCHAR(40) NULL,
  inference_duration_ms INT NULL,
  inference_config_json JSON NULL,
  status ENUM('QUEUED', 'PROCESSING', 'READY_FOR_REVIEW', 'FAILED', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'QUEUED',
  extracted_json JSON NULL,
  confidence_json JSON NULL,
  gst_validation_json JSON NULL,
  warnings_json JSON NULL,
  raw_markdown LONGTEXT NULL,
  error_message TEXT NULL,
  matched_vendor_id INT NULL,
  linked_bill_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_scan_comp_hash (company_id, sha256_hash),
  INDEX idx_scan_batch (batch_id),
  CONSTRAINT fk_scan_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS purchase_bills (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  vendor_id INT NOT NULL,
  bill_number VARCHAR(60) NOT NULL,
  vendor_invoice_no VARCHAR(80) NOT NULL,
  financial_year VARCHAR(20) NOT NULL DEFAULT 'FY 2025-26',
  bill_date DATE NOT NULL,
  due_date DATE NULL,
  place_of_supply_code VARCHAR(4) NOT NULL DEFAULT '27',
  place_of_supply_name VARCHAR(80) NOT NULL DEFAULT 'Maharashtra',
  supply_type ENUM('INTRA_STATE', 'INTER_STATE') NOT NULL DEFAULT 'INTRA_STATE',
  taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  cgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  sgst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  igst_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  round_off DECIMAL(8,2) NOT NULL DEFAULT 0.00,
  grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance_due DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  status ENUM('DRAFT', 'APPROVED', 'CANCELLED') NOT NULL DEFAULT 'APPROVED',
  payment_status ENUM('UNPAID', 'PARTIAL', 'PAID') NOT NULL DEFAULT 'UNPAID',
  entry_source ENUM('MANUAL', 'AI_SCAN') NOT NULL DEFAULT 'MANUAL',
  ai_scan_id INT NULL,
  notes TEXT NULL,
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_pb_comp (company_id, status),
  CONSTRAINT fk_pb_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_pb_vendor FOREIGN KEY (vendor_id) REFERENCES parties(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS purchase_bill_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  bill_id INT NOT NULL,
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
  CONSTRAINT fk_pbi_bill FOREIGN KEY (bill_id) REFERENCES purchase_bills(id) ON DELETE CASCADE
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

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
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  direction ENUM('INCOMING', 'OUTGOING') NOT NULL DEFAULT 'INCOMING',
  party_id INT NOT NULL,
  sales_invoice_id INT NULL,
  purchase_bill_id INT NULL,
  payment_date DATE NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_mode ENUM('UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE') NOT NULL DEFAULT 'UPI',
  reference_no VARCHAR(120) NULL,
  notes TEXT NULL,
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pay_comp (company_id, payment_date),
  CONSTRAINT fk_pay_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_pay_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS expenses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  category VARCHAR(100) NOT NULL,
  vendor_name VARCHAR(180) NOT NULL,
  vendor_gstin VARCHAR(20) NULL,
  expense_date DATE NOT NULL,
  taxable_amount DECIMAL(14,2) NOT NULL,
  gst_rate DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  cgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  sgst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  igst_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(14,2) NOT NULL,
  payment_mode VARCHAR(40) NOT NULL DEFAULT 'UPI',
  itc_eligible TINYINT(1) NOT NULL DEFAULT 1,
  notes TEXT NULL,
  created_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_exp_comp (company_id, expense_date),
  CONSTRAINT fk_exp_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recurring_schedules (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  party_id INT NOT NULL,
  title VARCHAR(180) NOT NULL,
  frequency ENUM('MONTHLY', 'QUARTERLY', 'YEARLY') NOT NULL DEFAULT 'MONTHLY',
  next_run_date DATE NOT NULL,
  amount_estimate DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  template_payload_json JSON NULL,
  auto_send TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_run_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rec_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  CONSTRAINT fk_rec_party FOREIGN KEY (party_id) REFERENCES parties(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  user_id INT NULL,
  category ENUM('PAYMENT', 'GST', 'AI_SCAN', 'SUBSCRIPTION', 'SYSTEM') NOT NULL DEFAULT 'SYSTEM',
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  link_path VARCHAR(200) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  user_id INT NULL,
  actor_name VARCHAR(160) NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(60) NULL,
  action VARCHAR(120) NOT NULL,
  details_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_comp (company_id, created_at),
  CONSTRAINT fk_audit_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS support_tickets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  user_id INT NOT NULL,
  subject VARCHAR(200) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'GST & Billing',
  priority ENUM('LOW', 'MEDIUM', 'HIGH') NOT NULL DEFAULT 'MEDIUM',
  status ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED') NOT NULL DEFAULT 'OPEN',
  messages_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ticket_comp FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  device_label VARCHAR(160) NOT NULL DEFAULT 'Chrome on Linux',
  ip_address VARCHAR(64) NOT NULL DEFAULT '127.0.0.1',
  is_revoked TINYINT(1) NOT NULL DEFAULT 0,
  last_active_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sess_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS platform_config (
  id INT PRIMARY KEY DEFAULT 1,
  annual_base_price DECIMAL(10,2) NOT NULL DEFAULT 1999.00,
  gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18.00,
  subscription_days INT NOT NULL DEFAULT 365,
  annual_invoice_limit INT NOT NULL DEFAULT 10000,
  default_ai_pages INT NOT NULL DEFAULT 100,
  grace_period_days INT NOT NULL DEFAULT 15,
  primary_domain VARCHAR(190) NOT NULL DEFAULT 'app.techxsolutions.io',
  public_url VARCHAR(190) NOT NULL DEFAULT 'https://app.techxsolutions.io',
  support_email VARCHAR(190) NOT NULL DEFAULT 'billing@techxsolutions.io',
  require_auto_renew_consent TINYINT(1) NOT NULL DEFAULT 1,
  retain_readonly_after_expiry TINYINT(1) NOT NULL DEFAULT 1,
  send_renewal_reminders TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

INSERT IGNORE INTO platform_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS paid_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  razorpay_order_id VARCHAR(120) NOT NULL UNIQUE,
  razorpay_payment_id VARCHAR(120) NOT NULL,
  razorpay_signature VARCHAR(255) NOT NULL,
  plan_code VARCHAR(60) NOT NULL DEFAULT 'STARTER_ANNUAL',
  plan_name VARCHAR(120) NOT NULL DEFAULT 'TechX Annual Plan',
  amount_inr DECIMAL(12,2) NOT NULL DEFAULT 1999.00,
  gst_inr DECIMAL(12,2) NOT NULL DEFAULT 179.82,
  total_inr DECIMAL(12,2) NOT NULL DEFAULT 1178.82,
  ai_credits_total INT NOT NULL DEFAULT 100,
  duration_days INT NOT NULL DEFAULT 365,
  buyer_name VARCHAR(160) NULL,
  buyer_email VARCHAR(190) NULL,
  buyer_phone VARCHAR(30) NULL,
  buyer_company VARCHAR(200) NULL,
  buyer_gstin VARCHAR(20) NULL,
  activation_token VARCHAR(96) NOT NULL UNIQUE,
  status ENUM('PAID_PENDING_ACCOUNT', 'ACTIVATED') NOT NULL DEFAULT 'PAID_PENDING_ACCOUNT',
  activated_user_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  activated_at DATETIME NULL
) ENGINE=InnoDB;
