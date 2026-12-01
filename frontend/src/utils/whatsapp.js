import { formatDateSlash, formatNumberIN } from './format.js';

export const DEFAULT_WHATSAPP_INVOICE_TEMPLATE = [
  'Hello {customer_name},',
  'Please find your {doc_type} *{invoice_number}* dated {invoice_date} from *{company_name}*.',
  'Invoice Total: *₹{grand_total}*',
  'Balance Due: *₹{balance_due}*',
  'View / Download PDF: {invoice_link}',
].join('\n');

export const DEFAULT_WHATSAPP_REMINDER_TEMPLATE = [
  'Hello {customer_name},',
  'Gentle payment reminder for {doc_type} *{invoice_number}* (Due Date: {due_date}) from *{company_name}*.',
  'Outstanding Balance: *₹{balance_due}*',
  'View Invoice & Pay: {invoice_link}',
].join('\n');

export function normalizeWhatsAppPhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const trimmed = digits.replace(/^0+/, '');
  if (trimmed.length === 10) return `91${trimmed}`;
  if (trimmed.length >= 11 && trimmed.length <= 15) return trimmed;
  return '';
}

function getDocLabel(docType) {
  switch (String(docType || 'TAX_INVOICE').toUpperCase()) {
    case 'QUOTATION':
      return 'Quotation';
    case 'CREDIT_NOTE':
      return 'Credit Note';
    case 'DEBIT_NOTE':
      return 'Debit Note';
    case 'B2C_RETAIL':
      return 'Retail Invoice';
    case 'EXPORT':
      return 'Export Invoice';
    default:
      return 'Tax Invoice';
  }
}

export function buildWhatsAppMessage({
  template,
  mode = 'INVOICE',
  invoice = {},
  company = {},
  shareUrl = '',
}) {
  const chosenTemplate =
    (template && String(template).trim()) ||
    (mode === 'REMINDER' ? DEFAULT_WHATSAPP_REMINDER_TEMPLATE : DEFAULT_WHATSAPP_INVOICE_TEMPLATE);

  const vars = {
    customer_name: invoice.party_name || 'Customer',
    company_name: invoice.company_name || company.legal_name || 'TechX Solutions',
    doc_type: getDocLabel(invoice.doc_type),
    invoice_number: invoice.invoice_number || '',
    invoice_date: formatDateSlash(invoice.invoice_date),
    due_date: formatDateSlash(invoice.due_date || invoice.invoice_date),
    grand_total: formatNumberIN(invoice.grand_total || 0),
    balance_due: formatNumberIN(invoice.balance_due ?? invoice.grand_total ?? 0),
    upi_id: company.upi_id || invoice.upi_id || '',
    invoice_link: shareUrl || '',
  };

  return chosenTemplate.replace(/\{([a-z0-9_]+)\}/gi, (match, key) => {
    const k = key.toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : match;
  });
}

export function buildWhatsAppUrl({ phone, message }) {
  const normalized = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(String(message || '').trim());
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
