import crypto from 'crypto';
import ExcelJS from 'exceljs';
import { query, withTransaction } from '../db/pool.js';
import { calculateInvoiceTotals, getStateName, round2, validateGstin } from './gstEngine.js';
import { ALL_DOC_TYPES, formatDocNumber } from './docTypes.js';
import { insertSalesDocument, prepareSalesDocument, financialYearForDate } from './salesDocumentService.js';
import { insertPurchaseBill } from './purchaseBillService.js';
import { logAudit } from './auditService.js';

const PAYMENT_MODES = ['UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE'];
const PARTY_TYPES = ['CUSTOMER', 'VENDOR', 'BOTH'];

export const IMPORT_SCHEMAS = {
  parties: {
    label: 'Parties (Customers & Vendors)',
    permission: 'parties.write',
    filename: 'parties-sample.xlsx',
    fields: [
      { key: 'type', label: 'Party Type', required: false, example: 'CUSTOMER', description: 'CUSTOMER, VENDOR, or BOTH (default: CUSTOMER)', aliases: ['party_type'] },
      { key: 'name', label: 'Party / Business Name', required: true, example: 'Acme Digital Systems Pvt Ltd', description: 'Legal or trade name of the customer or vendor', aliases: ['party_name', 'business_name', 'customer_name', 'vendor_name'] },
      { key: 'gstin', label: 'GSTIN', required: false, example: '27AAACA5678B1Z2', description: '15-character GSTIN (leave blank if unregistered)', aliases: ['gst_no', 'gst_number'] },
      { key: 'state_code', label: 'State Code', required: false, example: '27', description: '2-digit Indian GST state code (auto-detected from GSTIN if present)', aliases: ['state', 'statecode'] },
      { key: 'email', label: 'Email', required: false, example: 'accounts@acmedigital.in', description: 'Contact email address', aliases: ['email_id'] },
      { key: 'phone', label: 'Phone', required: false, example: '+91 98220 11223', description: 'Contact mobile or landline number', aliases: ['mobile', 'contact_number'] },
      { key: 'billing_address', label: 'Billing Address', required: false, example: 'Plot 14, MIDC Andheri East, Mumbai', description: 'Full billing street address', aliases: ['address'] },
      { key: 'shipping_address', label: 'Shipping Address', required: false, example: 'Plot 14, MIDC Andheri East, Mumbai', description: 'Defaults to billing address if blank', aliases: ['delivery_address'] },
      { key: 'opening_balance', label: 'Opening Balance', required: false, example: '0', description: 'Numeric opening balance in INR', aliases: ['balance'] },
    ],
    sampleRows: [
      {
        type: 'CUSTOMER',
        name: 'Acme Digital Systems Pvt Ltd',
        gstin: '27AAACA5678B1Z2',
        state_code: '27',
        email: 'accounts@acmedigital.in',
        phone: '+91 98220 11223',
        billing_address: 'Plot 14, MIDC Andheri East, Mumbai',
        shipping_address: 'Plot 14, MIDC Andheri East, Mumbai',
        opening_balance: 0,
      },
      {
        type: 'VENDOR',
        name: 'Bharat Cloud Hosting LLP',
        gstin: '27AABCB3456D1Z4',
        state_code: '27',
        email: 'finance@bharatcloud.in',
        phone: '+91 97654 32109',
        billing_address: 'Cyber Park Tower B, Hinjewadi, Pune',
        shipping_address: '',
        opening_balance: 0,
      },
    ],
  },
  items: {
    label: 'Products & Services',
    permission: 'items.write',
    filename: 'items-sample.xlsx',
    fields: [
      { key: 'item_type', label: 'Item Type', required: false, example: 'GOODS', description: 'GOODS or SERVICE (default depends on tab)', aliases: ['type'] },
      { key: 'name', label: 'Item Name', required: true, example: 'Thermal Barcode Printer X200', description: 'Product or service name', aliases: ['item_name', 'product_name', 'service_name'] },
      { key: 'sku', label: 'SKU / Code', required: false, example: 'TX-HW-200', description: 'Internal SKU or item code', aliases: ['item_code', 'code'] },
      { key: 'hsn_sac', label: 'HSN / SAC', required: false, example: '844332', description: 'HSN code for goods or SAC code for services', aliases: ['hsn', 'sac', 'hsn_code', 'sac_code'] },
      { key: 'unit', label: 'Unit', required: false, example: 'Pcs', description: 'Nos, Pcs, Box, Kg, Hrs, Job, Month, etc.', aliases: ['uom'] },
      { key: 'sale_price', label: 'Sale Price', required: false, example: '8500', description: 'Default selling rate before/after GST', aliases: ['selling_price', 'rate', 'price'] },
      { key: 'purchase_price', label: 'Purchase Price', required: false, example: '6200', description: 'Default purchase cost', aliases: ['cost_price', 'buy_price'] },
      { key: 'mrp', label: 'MRP', required: false, example: '9990', description: 'Optional Maximum Retail Price', aliases: [] },
      { key: 'gst_rate', label: 'GST Rate (%)', required: false, example: '18', description: '0, 0.25, 3, 5, 12, 18, or 28', aliases: ['tax_rate', 'gst'] },
      { key: 'stock_qty', label: 'Opening Stock', required: false, example: '25', description: 'Opening quantity (0 for SERVICE)', aliases: ['stock', 'qty', 'quantity'] },
      { key: 'low_stock_alert', label: 'Low Stock Alert', required: false, example: '5', description: 'Alert threshold for GOODS', aliases: ['reorder_level'] },
      { key: 'category', label: 'Category', required: false, example: 'Hardware', description: 'Product or service category', aliases: [] },
      { key: 'description', label: 'Description', required: false, example: 'USB + LAN thermal printer', description: 'Printed below item name on invoices', aliases: ['notes'] },
      { key: 'default_qty', label: 'Default Qty', required: false, example: '1', description: 'Default quantity when picked in editor', aliases: [] },
    ],
    sampleRows: [
      {
        item_type: 'GOODS',
        name: 'Thermal Barcode Printer X200',
        sku: 'TX-HW-200',
        hsn_sac: '844332',
        unit: 'Pcs',
        sale_price: 8500,
        purchase_price: 6200,
        mrp: 9990,
        gst_rate: 18,
        stock_qty: 25,
        low_stock_alert: 5,
        category: 'Hardware',
        description: 'High-speed USB + LAN receipt printer',
        default_qty: 1,
      },
      {
        item_type: 'SERVICE',
        name: 'Cloud ERP Annual License',
        sku: 'TX-ERP-01',
        hsn_sac: '998314',
        unit: 'Nos',
        sale_price: 25000,
        purchase_price: 0,
        mrp: '',
        gst_rate: 18,
        stock_qty: 0,
        low_stock_alert: 0,
        category: 'Software',
        description: 'Annual SaaS subscription',
        default_qty: 1,
      },
    ],
  },
  expenses: {
    label: 'Business Expenses',
    permission: 'expenses.write',
    filename: 'expenses-sample.xlsx',
    fields: [
      { key: 'expense_date', label: 'Expense Date', required: false, example: '2026-04-15', description: 'YYYY-MM-DD (defaults to today)', aliases: ['date'] },
      { key: 'category', label: 'Category', required: false, example: 'Cloud & Software', description: 'Expense head / category', aliases: ['expense_category'] },
      { key: 'vendor_name', label: 'Vendor Name', required: true, example: 'Bharat Cloud Hosting LLP', description: 'Paid-to vendor or payee name', aliases: ['vendor', 'payee'] },
      { key: 'vendor_gstin', label: 'Vendor GSTIN', required: false, example: '27AABCB3456D1Z4', description: 'Optional 15-char GSTIN for ITC claim', aliases: ['gstin'] },
      { key: 'taxable_amount', label: 'Taxable Amount', required: true, example: '10000', description: 'Positive pre-tax expense amount in INR', aliases: ['amount', 'base_amount'] },
      { key: 'gst_rate', label: 'GST Rate (%)', required: false, example: '18', description: 'GST rate % (0, 5, 12, 18, 28)', aliases: ['tax_rate', 'gst'] },
      { key: 'supply_type', label: 'Supply Type', required: false, example: 'INTRA_STATE', description: 'INTRA_STATE or INTER_STATE (default: INTRA_STATE)', aliases: [] },
      { key: 'payment_mode', label: 'Payment Mode', required: false, example: 'UPI', description: 'UPI, NEFT_RTGS, BANK_TRANSFER, CASH, CARD, or CHEQUE', aliases: ['mode'] },
      { key: 'itc_eligible', label: 'ITC Eligible', required: false, example: 'YES', description: 'YES/NO or 1/0 (default: YES)', aliases: ['itc'] },
      { key: 'notes', label: 'Notes', required: false, example: 'Monthly VPS hosting charges', description: 'Optional expense narration', aliases: ['description'] },
    ],
    sampleRows: [
      {
        expense_date: '2026-04-15',
        category: 'Cloud & Software',
        vendor_name: 'Bharat Cloud Hosting LLP',
        vendor_gstin: '27AABCB3456D1Z4',
        taxable_amount: 10000,
        gst_rate: 18,
        supply_type: 'INTRA_STATE',
        payment_mode: 'BANK_TRANSFER',
        itc_eligible: 'YES',
        notes: 'Monthly production server hosting',
      },
      {
        expense_date: '2026-04-16',
        category: 'Travel & Conveyance',
        vendor_name: 'IndiGo Airlines',
        vendor_gstin: '',
        taxable_amount: 5500,
        gst_rate: 5,
        supply_type: 'INTER_STATE',
        payment_mode: 'CARD',
        itc_eligible: 'YES',
        notes: 'Client onboarding visit',
      },
    ],
  },
  sales_invoices: {
    label: 'Sales Documents & Invoices',
    permission: 'sales.write',
    filename: 'sales-invoices-sample.xlsx',
    fields: [
      { key: 'doc_type', label: 'Document Type', required: false, example: 'TAX_INVOICE', description: 'TAX_INVOICE, B2C_RETAIL, EXPORT, BILL_OF_SUPPLY, SALES_RECEIPT, QUOTATION, PROFORMA, DELIVERY_CHALLAN, CREDIT_NOTE, DEBIT_NOTE', aliases: ['type'] },
      { key: 'invoice_number', label: 'Document Number', required: false, example: 'IMP-INV-001', description: 'Optional (auto-generated if blank). Repeat the same number across rows to add multiple line items to one document.', aliases: ['doc_number', 'document_number', 'number'] },
      { key: 'invoice_date', label: 'Document Date', required: false, example: '2026-04-15', description: 'YYYY-MM-DD (defaults to today)', aliases: ['date'] },
      { key: 'due_date', label: 'Due Date', required: false, example: '2026-04-30', description: 'YYYY-MM-DD (defaults to invoice_date)', aliases: [] },
      { key: 'party_name', label: 'Customer Name', required: true, example: 'Acme Digital Systems Pvt Ltd', description: 'Matches existing customer or creates a new customer automatically', aliases: ['customer_name', 'customer', 'party'] },
      { key: 'party_gstin', label: 'Customer GSTIN', required: false, example: '27AAACA5678B1Z2', description: 'Used when creating a new customer automatically', aliases: ['customer_gstin', 'gstin'] },
      { key: 'place_of_supply_code', label: 'Place of Supply Code', required: false, example: '27', description: '2-digit state code (defaults to customer state)', aliases: ['state_code', 'pos_code'] },
      { key: 'price_mode', label: 'Price Mode', required: false, example: 'EXCLUSIVE', description: 'EXCLUSIVE or INCLUSIVE', aliases: [] },
      { key: 'status', label: 'Status', required: false, example: 'FINALIZED', description: 'FINALIZED or DRAFT (default: FINALIZED)', aliases: [] },
      { key: 'item_name', label: 'Item Name', required: true, example: 'Cloud ERP Annual License', description: 'Line item product/service name', aliases: ['item', 'description'] },
      { key: 'hsn_sac', label: 'HSN / SAC', required: false, example: '998314', description: 'HSN or SAC code for line item', aliases: ['hsn', 'sac'] },
      { key: 'qty', label: 'Quantity', required: false, example: '1', description: 'Numeric quantity (default: 1)', aliases: ['quantity'] },
      { key: 'unit', label: 'Unit', required: false, example: 'Nos', description: 'Nos, Pcs, Hrs, Box, etc.', aliases: [] },
      { key: 'rate', label: 'Unit Rate', required: true, example: '25000', description: 'Unit price in INR', aliases: ['price', 'unit_price'] },
      { key: 'discount_pct', label: 'Discount %', required: false, example: '0', description: 'Line discount percentage (0-100)', aliases: ['discount'] },
      { key: 'gst_rate', label: 'GST Rate (%)', required: false, example: '18', description: '0, 0.25, 3, 5, 12, 18, or 28', aliases: ['tax_rate', 'gst'] },
      { key: 'notes', label: 'Notes', required: false, example: 'Imported via Excel', description: 'Customer-visible notes', aliases: [] },
      { key: 'terms', label: 'Terms & Conditions', required: false, example: 'Net 15 Days', description: 'Document terms', aliases: [] },
    ],
    sampleRows: [
      {
        doc_type: 'TAX_INVOICE',
        invoice_number: 'IMP-INV-001',
        invoice_date: '2026-04-15',
        due_date: '2026-04-30',
        party_name: 'Acme Digital Systems Pvt Ltd',
        party_gstin: '27AAACA5678B1Z2',
        place_of_supply_code: '27',
        price_mode: 'EXCLUSIVE',
        status: 'FINALIZED',
        item_name: 'Cloud ERP Annual License',
        hsn_sac: '998314',
        qty: 1,
        unit: 'Nos',
        rate: 25000,
        discount_pct: 0,
        gst_rate: 18,
        notes: 'Annual subscription',
        terms: 'Net 15 Days',
      },
      {
        doc_type: 'TAX_INVOICE',
        invoice_number: 'IMP-INV-001',
        invoice_date: '2026-04-15',
        due_date: '2026-04-30',
        party_name: 'Acme Digital Systems Pvt Ltd',
        party_gstin: '27AAACA5678B1Z2',
        place_of_supply_code: '27',
        price_mode: 'EXCLUSIVE',
        status: 'FINALIZED',
        item_name: 'GST Implementation & Training',
        hsn_sac: '998313',
        qty: 1,
        unit: 'Job',
        rate: 12000,
        discount_pct: 0,
        gst_rate: 18,
        notes: 'Annual subscription',
        terms: 'Net 15 Days',
      },
    ],
  },
  purchase_bills: {
    label: 'Purchase Bills',
    permission: 'purchases.write',
    filename: 'purchase-bills-sample.xlsx',
    fields: [
      { key: 'vendor_name', label: 'Vendor Name', required: true, example: 'Bharat Cloud Hosting LLP', description: 'Matches existing vendor or creates a new vendor automatically', aliases: ['vendor', 'party_name'] },
      { key: 'vendor_gstin', label: 'Vendor GSTIN', required: false, example: '27AABCB3456D1Z4', description: 'Optional 15-char vendor GSTIN', aliases: ['gstin'] },
      { key: 'vendor_invoice_no', label: 'Vendor Invoice #', required: true, example: 'BC-2026-019', description: 'Vendor bill number (repeat on multiple rows to add multiple items to one bill)', aliases: ['bill_number', 'invoice_no'] },
      { key: 'bill_date', label: 'Bill Date', required: false, example: '2026-04-15', description: 'YYYY-MM-DD (defaults to today)', aliases: ['date'] },
      { key: 'due_date', label: 'Due Date', required: false, example: '2026-05-15', description: 'YYYY-MM-DD (defaults to bill_date)', aliases: [] },
      { key: 'place_of_supply_code', label: 'Place of Supply Code', required: false, example: '27', description: '2-digit state code', aliases: ['state_code'] },
      { key: 'status', label: 'Status', required: false, example: 'APPROVED', description: 'APPROVED or DRAFT (default: APPROVED)', aliases: [] },
      { key: 'item_name', label: 'Item Name', required: true, example: 'Thermal Barcode Printer X200', description: 'Purchased product/service description', aliases: ['item', 'description'] },
      { key: 'hsn_sac', label: 'HSN / SAC', required: false, example: '844332', description: 'HSN or SAC code', aliases: ['hsn', 'sac'] },
      { key: 'qty', label: 'Quantity', required: false, example: '5', description: 'Numeric quantity (default: 1)', aliases: ['quantity'] },
      { key: 'unit', label: 'Unit', required: false, example: 'Pcs', description: 'Pcs, Nos, Box, etc.', aliases: [] },
      { key: 'rate', label: 'Rate', required: true, example: '6200', description: 'Purchase rate per unit', aliases: ['price'] },
      { key: 'gst_rate', label: 'GST Rate (%)', required: false, example: '18', description: '0, 5, 12, 18, or 28', aliases: ['tax_rate', 'gst'] },
      { key: 'notes', label: 'Notes', required: false, example: 'Stock restock', description: 'Optional bill notes', aliases: [] },
    ],
    sampleRows: [
      {
        vendor_name: 'Bharat Cloud Hosting LLP',
        vendor_gstin: '27AABCB3456D1Z4',
        vendor_invoice_no: 'BC-2026-019',
        bill_date: '2026-04-15',
        due_date: '2026-05-15',
        place_of_supply_code: '27',
        status: 'APPROVED',
        item_name: 'Thermal Barcode Printer X200',
        hsn_sac: '844332',
        qty: 5,
        unit: 'Pcs',
        rate: 6200,
        gst_rate: 18,
        notes: 'Warehouse restock',
      },
    ],
  },
  purchase_orders: {
    label: 'Purchase Orders',
    permission: 'purchases.write',
    filename: 'purchase-orders-sample.xlsx',
    fields: [
      { key: 'po_number', label: 'PO Number', required: false, example: 'IMP-PO-001', description: 'Optional (auto-generated if blank). Repeat to group multiple lines.', aliases: ['order_number'] },
      { key: 'po_date', label: 'PO Date', required: false, example: '2026-04-15', description: 'YYYY-MM-DD (defaults to today)', aliases: ['date'] },
      { key: 'expected_date', label: 'Expected Delivery Date', required: false, example: '2026-04-25', description: 'YYYY-MM-DD', aliases: [] },
      { key: 'vendor_name', label: 'Vendor Name', required: true, example: 'Nirmaan Office Supplies', description: 'Matches existing vendor or creates a new vendor automatically', aliases: ['vendor', 'party_name'] },
      { key: 'vendor_gstin', label: 'Vendor GSTIN', required: false, example: '24AABCN7890E1Z1', description: 'Optional 15-char vendor GSTIN', aliases: ['gstin'] },
      { key: 'place_of_supply_code', label: 'Place of Supply Code', required: false, example: '24', description: '2-digit state code', aliases: ['state_code'] },
      { key: 'status', label: 'Status', required: false, example: 'OPEN', description: 'OPEN, DRAFT, or SENT (default: OPEN)', aliases: [] },
      { key: 'item_name', label: 'Item Name', required: true, example: 'POS Thermal Paper Roll (50 Pack)', description: 'Ordered product/service name', aliases: ['item', 'description'] },
      { key: 'hsn_sac', label: 'HSN / SAC', required: false, example: '480255', description: 'HSN or SAC code', aliases: ['hsn', 'sac'] },
      { key: 'qty', label: 'Quantity', required: false, example: '10', description: 'Numeric quantity (default: 1)', aliases: ['quantity'] },
      { key: 'unit', label: 'Unit', required: false, example: 'Box', description: 'Box, Pcs, Nos, etc.', aliases: [] },
      { key: 'rate', label: 'Rate', required: true, example: '1250', description: 'Unit purchase rate', aliases: ['price'] },
      { key: 'gst_rate', label: 'GST Rate (%)', required: false, example: '12', description: '0, 5, 12, 18, or 28', aliases: ['tax_rate', 'gst'] },
      { key: 'notes', label: 'Notes', required: false, example: 'Deliver to Pune office', description: 'PO instructions', aliases: [] },
      { key: 'terms', label: 'Terms', required: false, example: 'Net 30 Days', description: 'Payment terms', aliases: [] },
    ],
    sampleRows: [
      {
        po_number: 'IMP-PO-001',
        po_date: '2026-04-15',
        expected_date: '2026-04-25',
        vendor_name: 'Nirmaan Office Supplies',
        vendor_gstin: '24AABCN7890E1Z1',
        place_of_supply_code: '24',
        status: 'OPEN',
        item_name: 'POS Thermal Paper Roll (50 Pack)',
        hsn_sac: '480255',
        qty: 10,
        unit: 'Box',
        rate: 1250,
        gst_rate: 12,
        notes: 'Deliver to Pune office',
        terms: 'Net 30 Days',
      },
    ],
  },
  payments: {
    label: 'Payments & Receipts',
    permission: 'payments.write',
    filename: 'payments-sample.xlsx',
    fields: [
      { key: 'direction', label: 'Direction', required: false, example: 'INCOMING', description: 'INCOMING (customer receipt) or OUTGOING (vendor payout)', aliases: ['type'] },
      { key: 'party_name', label: 'Party Name', required: true, example: 'Acme Digital Systems Pvt Ltd', description: 'Exact customer or vendor name in Parties', aliases: ['party', 'customer_name', 'vendor_name'] },
      { key: 'invoice_or_bill_number', label: 'Invoice / Bill #', required: false, example: 'INV/26-27/001', description: 'Optional invoice # (INCOMING) or bill # (OUTGOING) to adjust balance', aliases: ['invoice_number', 'bill_number', 'document_number'] },
      { key: 'payment_date', label: 'Payment Date', required: false, example: '2026-04-16', description: 'YYYY-MM-DD (defaults to today)', aliases: ['date'] },
      { key: 'amount', label: 'Amount', required: true, example: '5000', description: 'Positive payment amount in INR', aliases: ['paid_amount'] },
      { key: 'payment_mode', label: 'Payment Mode', required: false, example: 'UPI', description: 'UPI, NEFT_RTGS, BANK_TRANSFER, CASH, CARD, or CHEQUE', aliases: ['mode'] },
      { key: 'reference_no', label: 'Reference / UTR #', required: false, example: 'UPI618273645', description: 'UTR, cheque, or transaction ID', aliases: ['utr', 'reference'] },
      { key: 'notes', label: 'Notes', required: false, example: 'Part payment via UPI', description: 'Optional payment note', aliases: [] },
    ],
    sampleRows: [
      {
        direction: 'INCOMING',
        party_name: 'Acme Digital Systems Pvt Ltd',
        invoice_or_bill_number: '',
        payment_date: '2026-04-16',
        amount: 5000,
        payment_mode: 'UPI',
        reference_no: 'UPI618273645',
        notes: 'On-account customer receipt',
      },
      {
        direction: 'OUTGOING',
        party_name: 'Bharat Cloud Hosting LLP',
        invoice_or_bill_number: '',
        payment_date: '2026-04-16',
        amount: 3500,
        payment_mode: 'BANK_TRANSFER',
        reference_no: 'UTR99228811',
        notes: 'Vendor payout',
      },
    ],
  },
};

export function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function cellToString(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text || '').join('');
    if (val.result !== undefined) return cellToString(val.result);
    if (val.text !== undefined) return String(val.text);
  }
  return String(val).trim();
}

function toYmd(val) {
  const s = cellToString(val);
  if (!s) return new Date().toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function toNum(val, fallback = 0) {
  const s = cellToString(val).replace(/[₹,\s]/g, '');
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(val, fallback = true) {
  const s = cellToString(val).toLowerCase();
  if (!s) return fallback;
  return !['0', 'no', 'false', 'n'].includes(s);
}

/** Lightweight RFC4180 CSV parser supporting quoted commas & newlines. */
export function parseCsvText(text) {
  const input = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function mapMatrixToObjects(entity, matrix) {
  const schema = IMPORT_SCHEMAS[entity];
  if (!schema) throw Object.assign(new Error(`Unsupported import entity: ${entity}`), { status: 400 });
  if (!matrix.length) return [];

  const aliasMap = new Map();
  for (const f of schema.fields) {
    aliasMap.set(f.key, f.key);
    aliasMap.set(normalizeHeader(f.label), f.key);
    for (const a of f.aliases || []) aliasMap.set(normalizeHeader(a), f.key);
  }

  const rawHeaders = matrix[0].map((h) => aliasMap.get(normalizeHeader(h)) || normalizeHeader(h));
  const out = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r];
    if (!line || line.every((c) => cellToString(c) === '')) continue;
    const obj = { _rowNumber: r + 1 };
    rawHeaders.forEach((key, idx) => {
      if (key) obj[key] = cellToString(line[idx]);
    });
    out.push(obj);
  }
  return out;
}

/** Parses an uploaded .xlsx or .csv buffer into canonical row objects for the entity. */
export async function parseImportFile(entity, buffer, filename = '') {
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isCsv = String(filename).toLowerCase().endsWith('.csv') || !isZip;

  if (isCsv && !String(filename).toLowerCase().endsWith('.xlsx')) {
    const matrix = parseCsvText(buffer.toString('utf8'));
    return mapMatrixToObjects(entity, matrix);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.getWorksheet('Data') || wb.worksheets[0];
  if (!ws) return [];

  const matrix = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = [];
    const maxCol = row.cellCount;
    for (let c = 1; c <= maxCol; c++) {
      vals.push(row.getCell(c).value);
    }
    matrix.push(vals);
  });
  return mapMatrixToObjects(entity, matrix);
}

/** Generates a styled two-sheet .xlsx template (Data + Field Guide) for any entity. */
export async function buildSampleWorkbook(entity, options = {}) {
  const schema = IMPORT_SCHEMAS[entity];
  if (!schema) throw Object.assign(new Error(`Unknown import entity: ${entity}`), { status: 400 });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'TechX Invoice AI';
  wb.created = new Date();

  const dataSheet = wb.addWorksheet('Data');
  dataSheet.views = [{ state: 'frozen', ySplit: 1 }];
  dataSheet.columns = schema.fields.map((f) => ({
    header: f.key,
    key: f.key,
    width: Math.max(16, f.key.length + 4, String(f.example || '').length + 4),
  }));

  const headerRow = dataSheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  let sampleRows = schema.sampleRows;
  if (entity === 'items' && options.itemType === 'SERVICE') {
    sampleRows = [schema.sampleRows[1], ...schema.sampleRows.slice(0, 1)];
  }
  for (const row of sampleRows) {
    dataSheet.addRow(row);
  }

  const guideSheet = wb.addWorksheet('Field Guide');
  guideSheet.views = [{ state: 'frozen', ySplit: 1 }];
  guideSheet.columns = [
    { header: 'field_name', key: 'field_name', width: 24 },
    { header: 'label', key: 'label', width: 24 },
    { header: 'required', key: 'required', width: 12 },
    { header: 'example', key: 'example', width: 32 },
    { header: 'accepted_values_and_notes', key: 'description', width: 64 },
  ];
  const gHeader = guideSheet.getRow(1);
  gHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  gHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
  gHeader.height = 24;
  for (const f of schema.fields) {
    guideSheet.addRow({
      field_name: f.key,
      label: f.label,
      required: f.required ? 'YES' : 'OPTIONAL',
      example: f.example,
      description: f.description,
    });
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

async function resolveOrCreateParty(conn, company, { name, gstin = '', stateCode = '', defaultType = 'CUSTOMER' }) {
  const cleanName = String(name || '').trim();
  const [byName] = await conn.execute(
    `SELECT * FROM parties WHERE company_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`,
    [company.id, cleanName]
  );
  if (byName.length) return byName[0];

  const cleanGstin = String(gstin || '').trim().toUpperCase();
  let sc = String(stateCode || company.state_code || '27').padStart(2, '0');
  if (cleanGstin) {
    const v = validateGstin(cleanGstin);
    if (!v.valid) throw new Error(v.error);
    if (v.stateCode) sc = v.stateCode;
  }
  const [ins] = await conn.execute(
    `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name) VALUES (?, ?, ?, ?, ?, ?)`,
    [company.id, defaultType, cleanName, cleanGstin, sc, getStateName(sc)]
  );
  const [rows] = await conn.execute(`SELECT * FROM parties WHERE id = ?`, [ins.insertId]);
  return rows[0];
}

function groupRowsByDocument(rows, numberKey, fallbackPrefix) {
  const groups = new Map();
  let autoSeq = 1;
  for (const r of rows) {
    const rawNum = String(r[numberKey] || '').trim();
    const key = rawNum ? `NUM:${rawNum}` : `AUTO:${fallbackPrefix}-${autoSeq++}`;
    if (!groups.has(key)) groups.set(key, { docNumber: rawNum || null, rows: [] });
    groups.get(key).rows.push(r);
  }
  return Array.from(groups.values());
}

/** Imports parsed spreadsheet rows into the requested module for a tenant company. */
export async function importEntityRows({ entity, company, user, rows, defaults = {} }) {
  if (!rows.length) {
    return { importedCount: 0, skippedCount: 0, totalRows: 0, errors: [{ row: 1, message: 'No data rows found in spreadsheet.' }] };
  }
  if (rows.length > 2000) {
    throw Object.assign(new Error('Maximum 2,000 rows per upload.'), { status: 400 });
  }

  const errors = [];
  let importedCount = 0;
  // "Historical" (default): documents describe past transactions — don't move stock again.
  const historical = !(defaults.historical === false || defaults.historical === 'false' || defaults.historical === '0');

  if (entity === 'parties') {
    for (const r of rows) {
      try {
        const name = String(r.name || '').trim();
        if (!name) throw new Error('Party name (name) is required.');
        const type = PARTY_TYPES.includes(String(r.type || '').toUpperCase()) ? String(r.type).toUpperCase() : 'CUSTOMER';
        const gstin = String(r.gstin || '').trim().toUpperCase();
        let sc = String(r.state_code || company.state_code || '27').padStart(2, '0');
        if (gstin) {
          const v = validateGstin(gstin);
          if (!v.valid) throw new Error(v.error);
          if (v.stateCode) sc = v.stateCode;
        }
        await query(
          `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name, email, phone, billing_address, shipping_address, opening_balance)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            company.id, type, name, gstin, sc, getStateName(sc),
            r.email || '', r.phone || '', r.billing_address || '', r.shipping_address || r.billing_address || '',
            round2(toNum(r.opening_balance, 0)),
          ]
        );
        importedCount++;
      } catch (err) {
        errors.push({ row: r._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'items') {
    for (const r of rows) {
      try {
        const name = String(r.name || '').trim();
        if (!name) throw new Error('Item name (name) is required.');
        const rawType = String(r.item_type || defaults.itemType || 'GOODS').toUpperCase();
        const type = rawType === 'SERVICE' ? 'SERVICE' : 'GOODS';
        const mrpRaw = r.mrp !== undefined && r.mrp !== '' ? toNum(r.mrp, null) : null;
        await query(
          `INSERT INTO items (company_id, item_type, name, sku, hsn_sac, unit, sale_price, purchase_price, gst_rate, stock_qty, low_stock_alert, description, mrp, category, default_qty)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            company.id, type, name, r.sku || '', r.hsn_sac || '',
            r.unit || (type === 'SERVICE' ? 'Hrs' : 'Nos'),
            round2(toNum(r.sale_price, 0)), round2(toNum(r.purchase_price, 0)),
            toNum(r.gst_rate, 18),
            type === 'SERVICE' ? 0 : toNum(r.stock_qty, 0),
            type === 'SERVICE' ? 0 : toNum(r.low_stock_alert, 5),
            r.description || '', mrpRaw, r.category || null, Math.max(0.001, toNum(r.default_qty, 1)),
          ]
        );
        importedCount++;
      } catch (err) {
        errors.push({ row: r._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'expenses') {
    for (const r of rows) {
      try {
        const vendorName = String(r.vendor_name || '').trim();
        const taxable = round2(toNum(r.taxable_amount, 0));
        if (!vendorName || taxable <= 0) throw new Error('vendor_name and positive taxable_amount are required.');
        const rate = toNum(r.gst_rate, 18);
        const totalTax = round2((taxable * rate) / 100);
        const intra = String(r.supply_type || 'INTRA_STATE').toUpperCase() !== 'INTER_STATE';
        const cgst = intra ? round2(totalTax / 2) : 0;
        const sgst = intra ? round2(totalTax - cgst) : 0;
        const igst = intra ? 0 : totalTax;
        const payMode = PAYMENT_MODES.includes(String(r.payment_mode || '').toUpperCase())
          ? String(r.payment_mode).toUpperCase()
          : 'UPI';
        await query(
          `INSERT INTO expenses (company_id, created_by, category, vendor_name, vendor_gstin, expense_date, taxable_amount, gst_rate, cgst_amount, sgst_amount, igst_amount, total_amount, payment_mode, itc_eligible, notes, supply_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            company.id, user.id, r.category || 'Office & Operations', vendorName,
            String(r.vendor_gstin || '').toUpperCase(), toYmd(r.expense_date),
            taxable, rate, cgst, sgst, igst, round2(taxable + totalTax),
            payMode, toBool(r.itc_eligible, true) ? 1 : 0, r.notes || '',
            intra ? 'INTRA_STATE' : 'INTER_STATE',
          ]
        );
        importedCount++;
      } catch (err) {
        errors.push({ row: r._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'sales_invoices') {
    const groups = groupRowsByDocument(rows, 'invoice_number', 'INV');
    for (const g of groups) {
      const head = g.rows[0];
      try {
        const partyName = String(head.party_name || '').trim();
        if (!partyName) throw new Error('party_name is required.');
        const lineItems = g.rows.map((r) => {
          const itemName = String(r.item_name || '').trim();
          if (!itemName) throw new Error(`Row ${r._rowNumber}: item_name is required.`);
          return {
            itemName,
            hsnSac: r.hsn_sac || '',
            qty: Math.max(0.001, toNum(r.qty, 1)),
            unit: r.unit || 'Nos',
            rate: Math.max(0, toNum(r.rate, 0)),
            discountPct: Math.min(100, Math.max(0, toNum(r.discount_pct, 0))),
            gstRate: toNum(r.gst_rate, 18),
          };
        });
        await withTransaction(async (conn) => {
          const party = await resolveOrCreateParty(conn, company, {
            name: partyName,
            gstin: head.party_gstin,
            stateCode: head.place_of_supply_code,
            defaultType: 'CUSTOMER',
          });
          const rawDoc = String(head.doc_type || 'TAX_INVOICE').toUpperCase();
          const docType = ALL_DOC_TYPES.includes(rawDoc) ? rawDoc : 'TAX_INVOICE';
          const status = String(head.status || 'FINALIZED').toUpperCase() === 'DRAFT' ? 'DRAFT' : 'FINALIZED';
          const docDate = toYmd(head.invoice_date);
          const fy = financialYearForDate(docDate);
          const prep = await prepareSalesDocument(
            company,
            {
              docType,
              partyId: party.id,
              invoiceNumber: g.docNumber || undefined,
              invoiceDate: toYmd(head.invoice_date),
              dueDate: head.due_date ? toYmd(head.due_date) : toYmd(head.invoice_date),
              placeOfSupplyCode: head.place_of_supply_code || party.state_code,
              priceMode: String(head.price_mode || '').toUpperCase() === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
              status,
              notes: head.notes || '',
              terms: head.terms || '',
              items: lineItems,
            },
            { requireNumber: false, financialYear: g.docNumber ? fy : null, enforceGstStatus: false }
          );
          if (!prep.ok) throw new Error(prep.error);
          // Past documents (default): file under their own financial year, leave stock and the
          // numbering counter alone. Auto-numbered rows still take the next number in the series.
          await insertSalesDocument(conn, company, prep, user.id, {
            financialYear: g.docNumber ? fy : null,
            moveStock: !historical,
            advanceSeries: !g.docNumber,
            importSource: 'EXCEL',
          });
        });
        importedCount++;
      } catch (err) {
        errors.push({ row: head._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'purchase_bills') {
    const groups = groupRowsByDocument(rows, 'vendor_invoice_no', 'BILL');
    for (const g of groups) {
      const head = g.rows[0];
      try {
        const vendorName = String(head.vendor_name || '').trim();
        const vendorInvNo = String(head.vendor_invoice_no || '').trim();
        if (!vendorName || !vendorInvNo) throw new Error('vendor_name and vendor_invoice_no are required.');
        const lineItems = g.rows.map((r) => {
          const itemName = String(r.item_name || '').trim();
          if (!itemName) throw new Error(`Row ${r._rowNumber}: item_name is required.`);
          return {
            itemId: null,
            itemName,
            hsnSac: r.hsn_sac || '',
            qty: Math.max(0.001, toNum(r.qty, 1)),
            unit: r.unit || 'Pcs',
            rate: Math.max(0, toNum(r.rate, 0)),
            gstRate: toNum(r.gst_rate, 18),
          };
        });
        await withTransaction(async (conn) => {
          const vendor = await resolveOrCreateParty(conn, company, {
            name: vendorName,
            gstin: head.vendor_gstin,
            stateCode: head.place_of_supply_code,
            defaultType: 'VENDOR',
          });
          const posCode = String(head.place_of_supply_code || vendor.state_code || company.state_code || '27').padStart(2, '0');
          const calc = calculateInvoiceTotals({
            companyStateCode: company.state_code || '27',
            placeOfSupplyCode: posCode,
            priceMode: 'EXCLUSIVE',
            autoRoundOff: Boolean(company.auto_round_off),
            items: lineItems,
          });
          await insertPurchaseBill(conn, company, {
            financialYear: financialYearForDate(toYmd(head.bill_date)),
            moveStock: !historical,
            importSource: 'EXCEL',
            vendorId: vendor.id,
            vendorInvoiceNo: vendorInvNo,
            billDate: toYmd(head.bill_date),
            dueDate: head.due_date ? toYmd(head.due_date) : toYmd(head.bill_date),
            posCode,
            posName: getStateName(posCode),
            calc,
            status: String(head.status || 'APPROVED').toUpperCase() === 'DRAFT' ? 'DRAFT' : 'APPROVED',
            notes: head.notes || '',
            userId: user.id,
          });
        });
        importedCount++;
      } catch (err) {
        errors.push({ row: head._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'purchase_orders') {
    const groups = groupRowsByDocument(rows, 'po_number', 'PO');
    for (const g of groups) {
      const head = g.rows[0];
      try {
        const vendorName = String(head.vendor_name || '').trim();
        if (!vendorName) throw new Error('vendor_name is required.');
        const lineItems = g.rows.map((r) => {
          const itemName = String(r.item_name || '').trim();
          if (!itemName) throw new Error(`Row ${r._rowNumber}: item_name is required.`);
          return {
            itemId: null,
            itemName,
            hsnSac: r.hsn_sac || '',
            qty: Math.max(0.001, toNum(r.qty, 1)),
            unit: r.unit || 'Nos',
            rate: Math.max(0, toNum(r.rate, 0)),
            gstRate: toNum(r.gst_rate, 18),
          };
        });
        await withTransaction(async (conn) => {
          const vendor = await resolveOrCreateParty(conn, company, {
            name: vendorName,
            gstin: head.vendor_gstin,
            stateCode: head.place_of_supply_code,
            defaultType: 'VENDOR',
          });
          const [compRows] = await conn.execute(
            `SELECT po_prefix, next_po_seq, financial_year, number_digits FROM companies WHERE id = ? FOR UPDATE`,
            [company.id]
          );
          const fresh = compRows[0] || company;
          const poNumber = g.docNumber || formatDocNumber(
            fresh.po_prefix || 'PO/{FY}/',
            fresh.next_po_seq || 1,
            fresh.financial_year,
            fresh.number_digits ?? 3
          );
          const posCode = String(head.place_of_supply_code || vendor.state_code || company.state_code || '27').padStart(2, '0');
          const calc = calculateInvoiceTotals({
            companyStateCode: company.state_code || '27',
            placeOfSupplyCode: posCode,
            priceMode: 'EXCLUSIVE',
            autoRoundOff: Boolean(company.auto_round_off),
            items: lineItems,
          });
          const rawStatus = String(head.status || 'OPEN').toUpperCase();
          const status = ['DRAFT', 'OPEN', 'SENT'].includes(rawStatus) ? rawStatus : 'OPEN';
          const [poIns] = await conn.execute(
            `INSERT INTO purchase_orders (
              company_id, vendor_id, po_number, financial_year, po_date, expected_date,
              place_of_supply_code, place_of_supply_name, supply_type,
              taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total,
              status, notes, terms, public_token, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              company.id, vendor.id, poNumber, fresh.financial_year, toYmd(head.po_date),
              head.expected_date ? toYmd(head.expected_date) : null,
              posCode, getStateName(posCode), calc.supplyType,
              calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal, calc.roundOff, calc.grandTotal,
              status, head.notes || '', head.terms || '', crypto.randomBytes(12).toString('hex'), user.id,
            ]
          );
          for (let i = 0; i < calc.items.length; i++) {
            const l = calc.items[i];
            await conn.execute(
              `INSERT INTO purchase_order_items (po_id, item_id, item_name, hsn_sac, qty, unit, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [poIns.insertId, null, l.itemName, l.hsnSac, l.qty, l.unit, l.rate, l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal, i]
            );
          }
          await conn.execute(`UPDATE companies SET next_po_seq = next_po_seq + 1 WHERE id = ?`, [company.id]);
        });
        importedCount++;
      } catch (err) {
        errors.push({ row: head._rowNumber, message: err.message });
      }
    }
  } else if (entity === 'payments') {
    for (const r of rows) {
      try {
        const partyName = String(r.party_name || '').trim();
        const payAmount = round2(toNum(r.amount, 0));
        if (!partyName || payAmount <= 0) throw new Error('party_name and positive amount are required.');
        const direction = String(r.direction || 'INCOMING').toUpperCase() === 'OUTGOING' ? 'OUTGOING' : 'INCOMING';
        const payMode = PAYMENT_MODES.includes(String(r.payment_mode || '').toUpperCase())
          ? String(r.payment_mode).toUpperCase()
          : 'UPI';
        const docRef = String(r.invoice_or_bill_number || '').trim();

        await withTransaction(async (conn) => {
          const [partyRows] = await conn.execute(
            `SELECT * FROM parties WHERE company_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`,
            [company.id, partyName]
          );
          if (!partyRows.length) throw new Error(`Party "${partyName}" not found. Import/create the party first.`);
          const party = partyRows[0];

          let salesInvoiceId = null;
          let purchaseBillId = null;
          if (docRef && direction === 'INCOMING') {
            const [invRows] = await conn.execute(
              `SELECT * FROM sales_invoices WHERE company_id = ? AND invoice_number = ? LIMIT 1 FOR UPDATE`,
              [company.id, docRef]
            );
            if (invRows.length) {
              salesInvoiceId = invRows[0].id;
              const newPaid = round2(Number(invRows[0].paid_amount) + payAmount);
              const newBal = Math.max(0, round2(Number(invRows[0].grand_total) - newPaid));
              await conn.execute(
                `UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
                [newPaid, newBal, newBal <= 0.01 ? 'PAID' : 'PARTIAL', salesInvoiceId]
              );
            }
          } else if (docRef && direction === 'OUTGOING') {
            const [billRows] = await conn.execute(
              `SELECT * FROM purchase_bills WHERE company_id = ? AND (bill_number = ? OR vendor_invoice_no = ?) LIMIT 1 FOR UPDATE`,
              [company.id, docRef, docRef]
            );
            if (billRows.length) {
              purchaseBillId = billRows[0].id;
              const newPaid = round2(Number(billRows[0].paid_amount) + payAmount);
              const newBal = Math.max(0, round2(Number(billRows[0].grand_total) - newPaid));
              await conn.execute(
                `UPDATE purchase_bills SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
                [newPaid, newBal, newBal <= 0.01 ? 'PAID' : 'PARTIAL', purchaseBillId]
              );
            }
          }

          await conn.execute(
            `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, purchase_bill_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [company.id, direction, party.id, salesInvoiceId, purchaseBillId, toYmd(r.payment_date), payAmount, payMode, r.reference_no || '', r.notes || '', user.id]
          );
        });
        importedCount++;
      } catch (err) {
        errors.push({ row: r._rowNumber, message: err.message });
      }
    }
  } else {
    throw Object.assign(new Error(`Unsupported import entity: ${entity}`), { status: 400 });
  }

  await logAudit({
    companyId: company.id,
    userId: user.id,
    actorName: user.full_name,
    entityType: 'EXCEL_IMPORT',
    entityId: entity,
    action: 'EXCEL_IMPORT_COMPLETED',
    details: { entity, importedCount, skippedCount: errors.length, totalRows: rows.length },
  });

  return {
    entity,
    importedCount,
    skippedCount: errors.length,
    totalRows: rows.length,
    errors: errors.slice(0, 50),
  };
}
