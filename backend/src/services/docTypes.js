/**
 * Central registry of sales document types.
 *
 * SALES_DOC_TYPES are revenue documents: they reduce stock, count toward
 * sales reports / GSTR-1 and can receive payments.
 */
export const SALES_DOC_TYPES = ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY', 'SALES_RECEIPT'];

/** Non-accounting documents that can be converted into a tax invoice. */
export const CONVERTIBLE_DOC_TYPES = ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN'];

/** Documents excluded from GST returns. */
export const NON_GST_RETURN_DOC_TYPES = ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN'];

export const ALL_DOC_TYPES = [
  'TAX_INVOICE',
  'B2C_RETAIL',
  'EXPORT',
  'BILL_OF_SUPPLY',
  'SALES_RECEIPT',
  'QUOTATION',
  'PROFORMA',
  'SALES_ORDER',
  'DELIVERY_CHALLAN',
  'CREDIT_NOTE',
  'DEBIT_NOTE',
];

/** Document types for which no GST is charged on the face of the document. */
export const ZERO_TAX_DOC_TYPES = ['EXPORT', 'BILL_OF_SUPPLY'];

/** Documents that charge GST; only a regular GST-registered business may issue them. */
export const GST_ONLY_DOC_TYPES = ['TAX_INVOICE', 'B2C_RETAIL'];

export const GST_REG_TYPES = ['REGULAR', 'COMPOSITION', 'UNREGISTERED'];

/**
 * The company's GST status: REGULAR, COMPOSITION or UNREGISTERED.
 * Unregistered businesses and composition dealers may not collect GST, so they
 * issue a Bill of Supply instead of a Tax Invoice.
 */
export function companyGstStatus(company) {
  if (!company) return 'REGULAR';
  if (company.gst_registered !== undefined && company.gst_registered !== null && !Number(company.gst_registered)) return 'UNREGISTERED';
  return GST_REG_TYPES.includes(company.gst_reg_type) ? company.gst_reg_type : 'REGULAR';
}

export function isNonGstCompany(company) {
  return companyGstStatus(company) !== 'REGULAR';
}

/**
 * Numbering series per document type: which company columns hold the
 * prefix and the next sequence, and the default prefix.
 */
export const DOC_SERIES = {
  TAX_INVOICE: { prefixCol: 'invoice_prefix', seqCol: 'next_invoice_seq', defaultPrefix: 'TX/{FY}/' },
  B2C_RETAIL: { prefixCol: 'invoice_prefix', seqCol: 'next_invoice_seq', defaultPrefix: 'TX/{FY}/' },
  EXPORT: { prefixCol: 'invoice_prefix', seqCol: 'next_invoice_seq', defaultPrefix: 'TX/{FY}/' },
  QUOTATION: { prefixCol: 'quotation_prefix', seqCol: 'next_quotation_seq', defaultPrefix: 'TX/QT/{FY}/' },
  BILL_OF_SUPPLY: { prefixCol: 'bos_prefix', seqCol: 'next_bos_seq', defaultPrefix: 'BOS/{FY}/' },
  SALES_RECEIPT: { prefixCol: 'receipt_prefix', seqCol: 'next_receipt_seq', defaultPrefix: 'SR/{FY}/' },
  PROFORMA: { prefixCol: 'proforma_prefix', seqCol: 'next_proforma_seq', defaultPrefix: 'PI/{FY}/' },
  SALES_ORDER: { prefixCol: 'so_prefix', seqCol: 'next_so_seq', defaultPrefix: 'SO/{FY}/' },
  DELIVERY_CHALLAN: { prefixCol: 'challan_prefix', seqCol: 'next_challan_seq', defaultPrefix: 'DC/{FY}/' },
  CREDIT_NOTE: { prefixCol: 'credit_note_prefix', seqCol: 'next_credit_note_seq', defaultPrefix: 'CN/{FY}/' },
  DEBIT_NOTE: { prefixCol: 'debit_note_prefix', seqCol: 'next_debit_note_seq', defaultPrefix: 'DN/{FY}/' },
};

export const DOC_TITLES = {
  TAX_INVOICE: 'Tax Invoice',
  B2C_RETAIL: 'Retail Invoice',
  EXPORT: 'Export Invoice',
  BILL_OF_SUPPLY: 'Bill of Supply',
  SALES_RECEIPT: 'Sales Receipt',
  QUOTATION: 'Quotation',
  PROFORMA: 'Proforma Invoice',
  SALES_ORDER: 'Sales Order',
  DELIVERY_CHALLAN: 'Delivery Challan',
  CREDIT_NOTE: 'Credit Note',
  SALES_RETURN: 'Sales Return',
  PURCHASE_RETURN: 'Purchase Return',
  DEBIT_NOTE: 'Debit Note',
  PURCHASE_ORDER: 'Purchase Order',
};

export function sqlList(values) {
  return values.map((v) => `'${v}'`).join(',');
}

export const SALES_DOC_SQL = sqlList(SALES_DOC_TYPES);
export const NON_GST_RETURN_SQL = sqlList(NON_GST_RETURN_DOC_TYPES);

export function formatDocNumber(prefix, seq, financialYear, digits = 3) {
  const fyToken = String(financialYear || '2026-27').replace(/^FY\s*/i, '').trim();
  const resolved = String(prefix || 'INV-').replace(/\{FY\}/gi, fyToken);
  return `${resolved}${String(seq).padStart(Math.min(6, Math.max(1, Number(digits || 3))), '0')}`;
}

export function nextNumberFor(company, docType) {
  const series = DOC_SERIES[docType] || DOC_SERIES.TAX_INVOICE;
  const prefix = company[series.prefixCol] || series.defaultPrefix;
  const seq = company[series.seqCol] || 1;
  return formatDocNumber(prefix, seq, company.financial_year, company.number_digits ?? 3);
}
