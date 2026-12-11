export const DOC_TYPES = {
  TAX_INVOICE: { title: 'Tax Invoice', short: 'Invoice', list: '/sales/invoices', revenue: true },
  B2C_RETAIL: { title: 'Retail Invoice', short: 'Retail', list: '/sales/invoices', revenue: true },
  EXPORT: { title: 'Export Invoice', short: 'Export', list: '/sales/invoices', revenue: true },
  BILL_OF_SUPPLY: { title: 'Bill of Supply', short: 'Bill of Supply', list: '/sales/invoices', revenue: true, zeroTax: true },
  SALES_RECEIPT: { title: 'Sales Receipt', short: 'Receipt', list: '/sales/receipts', revenue: true },
  QUOTATION: { title: 'Quotation / Estimate', short: 'Estimate', list: '/sales/quotations', convertible: true },
  PROFORMA: { title: 'Proforma Invoice', short: 'Proforma', list: '/sales/proforma', convertible: true },
  SALES_ORDER: { title: 'Sales Order', short: 'Order', list: '/sales/orders', convertible: true },
  DELIVERY_CHALLAN: { title: 'Delivery Challan', short: 'Challan', list: '/sales/challans', convertible: true },
  CREDIT_NOTE: { title: 'Credit Note', short: 'Credit Note', list: '/sales/credit-notes' },
  DEBIT_NOTE: { title: 'Debit Note', short: 'Debit Note', list: '/sales/credit-notes' },
};

export const DOC_TYPE_OPTIONS = [
  ['TAX_INVOICE', 'B2B Tax Invoice'],
  ['B2C_RETAIL', 'B2C Retail Invoice'],
  ['EXPORT', 'Export Invoice'],
  ['BILL_OF_SUPPLY', 'Bill of Supply (no GST)'],
  ['SALES_RECEIPT', 'Sales Receipt (paid now)'],
  ['QUOTATION', 'Quotation / Estimate'],
  ['PROFORMA', 'Proforma Invoice'],
  ['SALES_ORDER', 'Sales Order'],
  ['DELIVERY_CHALLAN', 'Delivery Challan'],
  ['CREDIT_NOTE', 'Credit Note'],
  ['DEBIT_NOTE', 'Debit Note'],
];

export function docTitle(docType) {
  return DOC_TYPES[docType]?.title || 'Tax Invoice';
}

export function docListPath(docType) {
  return DOC_TYPES[docType]?.list || '/sales/invoices';
}

export const PAYMENT_MODES = [
  ['UPI', 'UPI'],
  ['CASH', 'Cash'],
  ['CARD', 'Card'],
  ['NEFT_RTGS', 'NEFT / RTGS'],
  ['BANK_TRANSFER', 'Bank Transfer'],
  ['CHEQUE', 'Cheque'],
];

/** Default visibility of optional invoice-editor fields & columns (Moon-style toggles). */
export const DEFAULT_FIELD_SETTINGS = {
  fields: {
    dueDate: true,
    subTitle: false,
    poNumber: true,
    poDate: false,
    shippingMethod: false,
    salesperson: false,
    recipientName: false,
    shippingAddress: true,
    shippingCost: true,
    shippingTax: true,
    invoiceDiscount: true,
    deposit: true,
    notes: true,
    terms: true,
    internalNotes: true,
    attachments: true,
  },
  columns: {
    hsn: true,
    description: true,
    discount: true,
    mrp: false,
    tax: true,
    itemCode: true,
    unit: true,
  },
  suggestions: {
    stock: true,
    description: true,
    buyPrice: false,
    itemCode: true,
  },
};

export function resolveFieldSettings(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  parsed = parsed || {};
  return {
    fields: { ...DEFAULT_FIELD_SETTINGS.fields, ...(parsed.fields || {}) },
    columns: { ...DEFAULT_FIELD_SETTINGS.columns, ...(parsed.columns || {}) },
    suggestions: { ...DEFAULT_FIELD_SETTINGS.suggestions, ...(parsed.suggestions || {}) },
  };
}

export const FIELD_LABELS = {
  dueDate: 'Due Date',
  subTitle: 'Sub Title',
  poNumber: 'Customer PO #',
  poDate: 'Customer P.O. Date',
  shippingMethod: 'Shipping Method',
  salesperson: 'Salesperson',
  recipientName: 'Recipient Name',
  shippingAddress: 'Shipping Address',
  shippingCost: 'Shipping Cost',
  shippingTax: 'Shipping Tax',
  invoiceDiscount: 'Invoice Discount',
  deposit: 'Deposit',
  notes: 'Notes',
  terms: 'Terms & Conditions',
  internalNotes: 'Internal Notes',
  attachments: 'Attachments',
};

export const COLUMN_LABELS = {
  hsn: 'HSN / SAC',
  description: 'Line Description',
  discount: 'Discount',
  mrp: 'MRP',
  tax: 'Tax',
  itemCode: 'Item Code',
  unit: 'Unit',
};

export const SUGGESTION_LABELS = {
  stock: 'Stock in suggestion list',
  description: 'Description in suggestion list',
  buyPrice: 'Buy price in suggestion list',
  itemCode: 'Item code in suggestion list',
};

/** Documents that charge GST; only a regular GST-registered business may issue them. */
export const GST_ONLY_DOC_TYPES = ['TAX_INVOICE', 'B2C_RETAIL'];

export const GST_REG_OPTIONS = [
  ['REGULAR', 'Regular GST registration', 'Issue tax invoices and charge GST.'],
  ['COMPOSITION', 'Composition scheme', 'Pay GST at a flat rate; issue Bills of Supply without GST.'],
  ['UNREGISTERED', 'Not GST-registered', 'No GSTIN; issue Bills of Supply without GST.'],
];

/** REGULAR, COMPOSITION or UNREGISTERED (mirrors backend docTypes.companyGstStatus). */
export function companyGstStatus(company) {
  if (!company) return 'REGULAR';
  if (company.gst_registered !== undefined && company.gst_registered !== null && !Number(company.gst_registered)) return 'UNREGISTERED';
  return ['REGULAR', 'COMPOSITION', 'UNREGISTERED'].includes(company.gst_reg_type) ? company.gst_reg_type : 'REGULAR';
}

export function isNonGstCompany(company) {
  return companyGstStatus(company) !== 'REGULAR';
}

/** A business that cannot charge GST gets a Bill of Supply wherever a tax invoice would be used. */
export function allowedDocType(company, docType) {
  return isNonGstCompany(company) && GST_ONLY_DOC_TYPES.includes(docType) ? 'BILL_OF_SUPPLY' : docType;
}

export function docTypeOptionsFor(company) {
  return isNonGstCompany(company) ? DOC_TYPE_OPTIONS.filter(([v]) => !GST_ONLY_DOC_TYPES.includes(v)) : DOC_TYPE_OPTIONS;
}

export const COMPOSITION_DECLARATION = 'Composition taxable person, not eligible to collect tax on supplies';
