import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { DOC_TITLES, companyGstStatus } from './docTypes.js';
import { docLabels } from './docLabels.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_DIR = path.resolve(__dirname, '../../uploads/logos');
const FONT_DIR = path.resolve(__dirname, '../../assets/fonts');

export const DEFAULT_PDF_SETTINGS = {
  template: 'MODERN',
  accentColor: '#B91C1C',
  textColor: '#111111',
  borderColor: '#111111',
  fillColor: '#FAF0F0',
  fillTextColor: '#111111',
  font: 'Helvetica',
  fontSize: 'MEDIUM',
  paperSize: 'A4',
  margin: 28,
  showHorizontalLines: true,
  showVerticalLines: true,
  outerBorder: true,
  compactMode: false,
  sections: {
    header: true,
    logo: true,
    companyDetails: true,
    contactDetails: true,
    customerDetails: true,
    shippingAddress: true,
    summary: true,
    amountInWords: true,
    bankDetails: true,
    upiQr: true,
    notesTerms: true,
    signature: true,
    footer: true,
  },
};

export const TEMPLATE_PRESETS = {
  MODERN: { accentColor: '#B91C1C', fillColor: '#FAF0F0', fillTextColor: '#111111', borderColor: '#111111', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  CLASSIC: { accentColor: '#111111', fillColor: '#F1F5F9', fillTextColor: '#111111', borderColor: '#334155', font: 'Times', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  ROYAL_INDIGO: { accentColor: '#4338CA', fillColor: '#EEF2FF', fillTextColor: '#1E1B4B', borderColor: '#4338CA', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  EMERALD_GST: { accentColor: '#047857', fillColor: '#ECFDF5', fillTextColor: '#064E3B', borderColor: '#047857', font: 'Helvetica', showVerticalLines: true, showHorizontalLines: true, outerBorder: true, compactMode: false },
  MINIMAL_SLATE: { accentColor: '#0F172A', fillColor: '#F8FAFC', fillTextColor: '#0F172A', borderColor: '#CBD5E1', font: 'Helvetica', showVerticalLines: false, showHorizontalLines: true, outerBorder: false, compactMode: false },
  COMPACT: { accentColor: '#1D4ED8', fillColor: '#EFF6FF', fillTextColor: '#1E3A8A', borderColor: '#94A3B8', font: 'Helvetica', showVerticalLines: false, showHorizontalLines: true, outerBorder: true, compactMode: true },
};

export function resolvePdfSettings(raw) {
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
    ...DEFAULT_PDF_SETTINGS,
    ...parsed,
    sections: { ...DEFAULT_PDF_SETTINGS.sections, ...(parsed.sections || {}) },
  };
}

const PDF_FONTS = {
  Helvetica: { regular: 'Helvetica', bold: 'Helvetica-Bold' },
  Times: { regular: 'Times-Roman', bold: 'Times-Bold' },
  Courier: { regular: 'Courier', bold: 'Courier-Bold' },
};

// Embedded Noto fonts: each has Latin, digits and the ₹ sign, plus its own script.
const NOTO_FILES = {
  latin: ['NotoSans_400Regular.ttf', 'NotoSans_700Bold.ttf'],
  deva: ['NotoSansDevanagari_400Regular.ttf', 'NotoSansDevanagari_700Bold.ttf'],
  gujr: ['NotoSansGujarati_400Regular.ttf', 'NotoSansGujarati_700Bold.ttf'],
};
const SCRIPT_BY_LANG = { hi: 'deva', mr: 'deva', gu: 'gujr' };

/**
 * Registers the fonts a document needs and returns { regular, bold, embedded }.
 * Indian-language documents always use the matching Noto font. English keeps Times / Courier
 * when chosen (built-in, no ₹ glyph); the default sans face uses Noto Sans so ₹ prints.
 */
export function pickPdfFonts(doc, fontChoice, lang = 'en') {
  const script = SCRIPT_BY_LANG[lang] || (fontChoice === 'Times' || fontChoice === 'Courier' ? null : 'latin');
  if (script) {
    const [reg, bold] = NOTO_FILES[script].map((n) => path.join(FONT_DIR, n));
    if (fs.existsSync(reg) && fs.existsSync(bold)) {
      doc.registerFont('Body', reg);
      doc.registerFont('Body-Bold', bold);
      return { regular: 'Body', bold: 'Body-Bold', embedded: true };
    }
  }
  return { ...(PDF_FONTS[fontChoice] || PDF_FONTS.Helvetica), embedded: false };
}

/** Prefix for amounts: ₹ when the font can draw it, otherwise the ISO code. */
function currencyMark(currency, embedded) {
  if (currency === 'INR') return embedded ? '₹' : 'INR';
  const symbols = { USD: '$', EUR: '€', GBP: '£', AED: 'AED', SGD: 'S$', AUD: 'A$', CAD: 'C$', JPY: '¥' };
  return embedded && symbols[currency] ? symbols[currency] : currency;
}

function money(value, invoice) {
  const decimals = Number.isFinite(Number(invoice.decimal_places)) ? Number(invoice.decimal_places) : 2;
  const locale = invoice.number_system === 'INTERNATIONAL' ? 'en-US' : 'en-IN';
  const num = Number(value || 0);
  return `${num < 0 ? '-' : ''}${Math.abs(num).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function fmtDate(value, format = 'DD/MM/YYYY') {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  switch (format) {
    case 'MM/DD/YYYY': return `${mm}/${dd}/${yyyy}`;
    case 'YYYY-MM-DD': return `${yyyy}-${mm}-${dd}`;
    case 'DD-MM-YYYY': return `${dd}-${mm}-${yyyy}`;
    case 'DD MMM YYYY': return `${dd} ${mon} ${yyyy}`;
    case 'MMM DD, YYYY': return `${mon} ${dd}, ${yyyy}`;
    default: return `${dd}/${mm}/${yyyy}`;
  }
}

export function amountInWords(amount, currency = 'INR') {
  const totalPaise = Math.round(Math.abs(Number(amount || 0)) * 100);
  const num = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const unit = currency === 'INR' ? 'Rupees' : currency;
  if (!num && !paise) return `${unit} Zero Only`;
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
  const three = (n) => (n < 100 ? two(n) : `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${two(n % 100)}` : ''}`);
  let n = num;
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  if (!parts.length) parts.push('Zero');
  const fraction = paise ? ` and ${two(paise)} ${currency === 'INR' ? 'Paise' : 'Cents'}` : '';
  return `${unit} ${parts.join(' ')}${fraction} Only`;
}

function loadLogo(logoUrl) {
  const url = String(logoUrl || '');
  if (!url.startsWith('/api/company/logo/')) return null;
  const name = url.split('/').pop();
  if (!/^[0-9]+-[0-9]+\.(png|jpg)$/.test(name)) return null; // pdfkit supports PNG/JPEG only
  const abs = path.join(LOGO_DIR, name);
  return fs.existsSync(abs) ? abs : null;
}

function dataUrlToBuffer(dataUrl) {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[2], 'base64') : null;
}

/** "Shop 12, Laxmi Road, Pune" + city "Pune" -> no second "Pune"; same for a pincode already in the address. */
export function joinAddress(parts) {
  const out = [];
  for (const raw of parts) {
    const part = String(raw ?? '').trim();
    if (!part) continue;
    const esc = part.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const seen = out.join(', ').toLowerCase();
    if (new RegExp(`(^|[\\s,\\-])${esc}($|[\\s,\\-])`).test(seen)) continue;
    out.push(part);
  }
  return out.join(', ');
}

function parseFieldSettings(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Renders a sales document to a PDF Buffer using the company's PDF & print settings.
 */
/** UPI payment link (upi://pay) for an invoice, or '' when no QR should be shown. Mirrors TaxInvoiceSheet.jsx. */
export function upiPayUri(invoice) {
  const upi = String(invoice.upi_id || '').trim();
  const currency = invoice.currency_code || invoice.company_currency_code || 'INR';
  if (!upi.includes('@') || currency !== 'INR') return '';
  // Nothing to collect on these: a PO / credit note / challan, a cancelled document, or a fully paid invoice.
  if (['PURCHASE_ORDER', 'CREDIT_NOTE', 'DELIVERY_CHALLAN'].includes(invoice.doc_type) || invoice.status === 'CANCELLED') return '';
  const params = new URLSearchParams({
    pa: upi,
    pn: String(invoice.company_name || '').slice(0, 40),
    cu: 'INR',
    tn: String(invoice.invoice_number || 'Invoice Payment').slice(0, 50),
  });
  const docType = invoice.doc_type || 'TAX_INVOICE';
  const noAmount = ['QUOTATION', 'PROFORMA', 'DELIVERY_CHALLAN'].includes(docType);
  const payable = Number(invoice.balance_due ?? invoice.grand_total ?? 0);
  if (!noAmount && !(payable > 0)) return '';
  if (payable > 0 && !noAmount) params.set('am', payable.toFixed(2));
  return `upi://pay?${params.toString()}`;
}

export async function renderInvoicePdf({ invoice, items }) {
  const s = resolvePdfSettings(invoice.pdf_settings_json);
  const uri = s.sections.upiQr && s.sections.bankDetails ? upiPayUri(invoice) : '';
  let upiQr = null;
  if (uri) {
    try {
      upiQr = await QRCode.toBuffer(uri, { type: 'png', width: 220, margin: 1 });
    } catch {
      upiQr = null;
    }
  }
  return buildInvoicePdf({ invoice, items, upiQr });
}

function buildInvoicePdf({ invoice, items, upiQr }) {
  const s = resolvePdfSettings(invoice.pdf_settings_json);
  const fields = parseFieldSettings(invoice.invoice_field_settings_json);
  const cols = { hsn: true, discount: true, mrp: false, tax: true, ...(fields.columns || {}) };
  const lang = ['en', 'hi', 'gu', 'mr'].includes(invoice.document_language) ? invoice.document_language : 'en';
  const T = docLabels(lang);
  const base = { SMALL: 7.5, MEDIUM: 8.5, LARGE: 9.5 }[s.fontSize] || 8.5;
  const size = s.compactMode ? base - 0.5 : base;
  const paper = ['A4', 'LETTER', 'A5', 'LEGAL'].includes(s.paperSize) ? s.paperSize : 'A4';
  const margin = Math.min(72, Math.max(12, Number(s.margin) || 28));
  const currency = invoice.currency_code || invoice.company_currency_code || 'INR';
  const dateFormat = invoice.date_format || 'DD/MM/YYYY';
  const isIntra = invoice.supply_type === 'INTRA_STATE';
  const title = (lang !== 'en' && T[invoice.doc_type]) || DOC_TITLES[invoice.doc_type] || 'Tax Invoice';
  const gstStatus = companyGstStatus({ gst_registered: invoice.company_gst_registered, gst_reg_type: invoice.company_gst_reg_type });
  // No GST columns or totals on tax-free documents or for businesses that cannot collect GST.
  const zeroTax = gstStatus !== 'REGULAR' || ['BILL_OF_SUPPLY', 'EXPORT'].includes(invoice.doc_type);
  if (zeroTax) cols.tax = false;
  const companyGstin = gstStatus === 'UNREGISTERED' ? '' : invoice.company_gstin;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: paper, margin, bufferPages: true, info: { Title: `${title} ${invoice.invoice_number}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    let pageCount = 1;
    doc.on('pageAdded', () => { pageCount += 1; });
    const fonts = pickPdfFonts(doc, s.font, lang);
    const cur = currencyMark(currency, fonts.embedded);

    const W = doc.page.width - margin * 2;
    const L = margin;
    let y = margin;
    const pad = s.compactMode ? 4 : 6;

    const text = (t, x, yy, opts = {}) => {
      doc.font(opts.bold ? fonts.bold : fonts.regular).fontSize(opts.size || size).fillColor(opts.color || s.textColor);
      doc.text(String(t ?? ''), x, yy, { width: opts.width, align: opts.align || 'left', lineGap: 1 });
      return doc.y;
    };
    const hline = (yy) => {
      if (!s.showHorizontalLines) return;
      doc.moveTo(L, yy).lineTo(L + W, yy).strokeColor(s.borderColor).lineWidth(0.6).stroke();
    };
    let onNewPage = null; // set while the items table is drawn, to repeat its header row
    const ensureSpace = (needed) => {
      if (y + needed > doc.page.height - margin) {
        doc.addPage();
        y = margin;
        if (onNewPage) onNewPage();
        return true;
      }
      return false;
    };

    // ---------- Header ----------
    if (s.sections.header) {
      const leftW = W * 0.6;
      let ly = y + pad;
      if (s.sections.companyDetails) {
        ly = text(invoice.company_name, L + pad, ly, { bold: true, size: size + 4, color: s.accentColor, width: leftW - pad * 2 });
        const addr = joinAddress([invoice.company_address, invoice.company_address_line2, invoice.company_city, invoice.company_pincode]);
        if (addr) ly = text(addr, L + pad, ly + 2, { width: leftW - pad * 2 });
        if (s.sections.contactDetails) {
          const contact = [invoice.company_phone && `${T.phone}: ${invoice.company_phone}`, invoice.company_email && `${T.email}: ${invoice.company_email}`, invoice.company_website].filter(Boolean).join('  |  ');
          if (contact) ly = text(contact, L + pad, ly + 2, { width: leftW - pad * 2 });
        }
        if (companyGstin) ly = text(`${T.gstNo}: ${companyGstin}`, L + pad, ly + 2, { bold: true, width: leftW - pad * 2 });
        if (gstStatus === 'COMPOSITION') ly = text('Composition taxable person, not eligible to collect tax on supplies', L + pad, ly + 2, { width: leftW - pad * 2 });
      }
      let ry = y + pad;
      const logo = s.sections.logo ? loadLogo(invoice.logo_url) : null;
      if (logo) {
        try {
          doc.image(logo, L + leftW + 10, ry, { fit: [W - leftW - 20, 40], align: 'right' });
          ry += 44;
        } catch {
          /* unreadable logo: skip */
        }
      }
      ry = text(lang === 'en' ? title.toUpperCase() : title, L + leftW, ry, { bold: true, size: size + 6, width: W - leftW - pad, align: 'right' });
      if (invoice.status === 'CANCELLED') ry = text('CANCELLED', L + leftW, ry + 1, { bold: true, color: '#DC2626', width: W - leftW - pad, align: 'right' });
      ry = text(`# ${invoice.invoice_number}`, L + leftW, ry + 2, { bold: true, width: W - leftW - pad, align: 'right' });
      if (invoice.sub_title) ry = text(invoice.sub_title, L + leftW, ry + 2, { width: W - leftW - pad, align: 'right' });
      y = Math.max(ly, ry) + pad;
      hline(y);
    }

    // ---------- Meta ----------
    const meta = [
      [T.date, fmtDate(invoice.invoice_date, dateFormat)],
      !['SALES_RECEIPT', 'DELIVERY_CHALLAN', 'CREDIT_NOTE'].includes(invoice.doc_type) && invoice.due_date
        ? [invoice.doc_type === 'QUOTATION' ? T.validTill : invoice.doc_type === 'PURCHASE_ORDER' ? T.expected : T.dueDate, fmtDate(invoice.due_date, dateFormat)]
        : null,
      [T.placeOfSupply, `${invoice.place_of_supply_name || ''}${invoice.place_of_supply_code ? ` (${invoice.place_of_supply_code})` : ''}`.trim()],
      invoice.po_number && invoice.doc_type !== 'PURCHASE_ORDER' ? [T.poNo, `${invoice.po_number}${invoice.po_date ? ` dt. ${fmtDate(invoice.po_date, dateFormat)}` : ''}`] : null,
      invoice.salesperson ? [T.salesperson, invoice.salesperson] : null,
      invoice.shipping_method ? [T.shippingMethod, invoice.shipping_method] : null,
      currency !== 'INR' ? ['Currency', currency] : null,
      invoice.against_invoice_number ? ['Against Invoice', invoice.against_invoice_number] : null,
      ...(invoice.custom_fields_print || []).map((f) => [f.label, f.value]),
    ].filter(Boolean);
    const metaColW = W / 3;
    for (let i = 0; i < meta.length; i += 3) {
      const rowMeta = meta.slice(i, i + 3);
      const rowTop = y + pad;
      let rowBottom = rowTop;
      rowMeta.forEach((m, colIdx) => {
        const cx = L + pad + colIdx * metaColW;
        const maxColW = metaColW - pad * 1.5;
        const lbl = `${m[0]}: `;
        doc.font(fonts.bold).fontSize(size);
        const lw = doc.widthOfString(lbl);
        if (lw + 32 <= maxColW) {
          const lEnd = text(lbl, cx, rowTop, { bold: true, width: maxColW });
          const vEnd = text(m[1], cx + lw + 3, rowTop, { width: Math.max(24, maxColW - lw - 3) });
          rowBottom = Math.max(rowBottom, lEnd, vEnd);
        } else {
          const lEnd = text(lbl, cx, rowTop, { bold: true, width: maxColW });
          const vEnd = text(m[1], cx, lEnd + 1, { width: maxColW });
          rowBottom = Math.max(rowBottom, vEnd);
        }
      });
      y = rowBottom + pad;
    }
    hline(y);

    // ---------- Customer ----------
    if (s.sections.customerDetails) {
      const half = W / 2;
      let by = text(invoice.doc_type === 'PURCHASE_ORDER' ? T.vendor : T.customer, L + pad, y + pad, { bold: true, color: s.accentColor });
      by = text(invoice.party_name, L + pad, by + 2, { bold: true, width: half - pad * 2 });
      if (invoice.party_address) by = text(invoice.party_address, L + pad, by + 2, { width: half - pad * 2 });
      const partyState = invoice.party_state_name || invoice.party_state_code
        ? `   ${T.state}: ${invoice.party_state_name || ''}${invoice.party_state_code ? ` (${invoice.party_state_code})` : ''}`
        : '';
      by = text(`${T.gstNo}: ${invoice.party_gstin || T.unregistered}${partyState}`, L + pad, by + 2, { width: half - pad * 2 });
      let sy = y + pad;
      const shipTo = invoice.shipping_address || invoice.party_shipping_address;
      if (s.sections.shippingAddress && shipTo) {
        sy = text(T.shipTo, L + half + pad, y + pad, { bold: true, color: s.accentColor });
        if (invoice.recipient_name) sy = text(invoice.recipient_name, L + half + pad, sy + 2, { bold: true, width: half - pad * 2 });
        sy = text(shipTo, L + half + pad, sy + 2, { width: half - pad * 2 });
      }
      y = Math.max(by, sy) + pad;
      hline(y);
    }

    // ---------- Items table ----------
    const anyDiscount = items.some((it) => Number(it.discount_pct) > 0);
    const narrow = W < 420; // A5 and very wide margins
    const columns = [
      { key: 'sr', label: '#', w: 22, align: 'center' },
      { key: 'item', label: T.description, w: 0 },
      cols.hsn !== false ? { key: 'hsn', label: T.hsn, w: 46, align: 'center' } : null,
      { key: 'qty', label: T.qty, w: 42, align: 'right' },
      cols.mrp ? { key: 'mrp', label: T.mrp, w: 48, align: 'right' } : null,
      { key: 'rate', label: T.unitPrice, w: 54, align: 'right' },
      cols.discount !== false && !(narrow && !anyDiscount) ? { key: 'disc', label: T.disc, w: 35, align: 'right' } : null,
      { key: 'taxable', label: T.afterDisc, w: 58, align: 'right' },
      cols.tax !== false ? { key: 'gstRate', label: '%', w: 28, align: 'center' } : null,
      cols.tax !== false ? { key: 'gstAmt', label: isIntra ? 'CGST+SGST' : 'IGST', w: 56, align: 'right' } : null,
      { key: 'total', label: T.totalAmount, w: 62, align: 'right' },
    ].filter(Boolean);
    let fixed = columns.reduce((sum, c) => sum + c.w, 0);
    const minItemW = Math.min(110, W * 0.25);
    if (fixed + minItemW > W) {
      const scale = (W - minItemW) / fixed;
      columns.forEach((c) => {
        if (c.key !== 'item') c.w = Math.max(18, Math.floor(c.w * scale));
      });
      fixed = columns.reduce((sum, c) => sum + c.w, 0);
    }
    columns.find((c) => c.key === 'item').w = Math.max(60, W - fixed);

    // Figures (amounts, HSN, qty, %) never break across lines: shrink the cell's font to fit its column instead.
    const cellSize = (c, value, bold) => {
      if (c.key === 'item' || opts0.header) return size;
      const str = String(value ?? '');
      let fs = size;
      doc.font(bold ? fonts.bold : fonts.regular);
      while (fs > 5 && doc.fontSize(fs).widthOfString(str) > c.w - 6) fs -= 0.25;
      return fs;
    };
    const opts0 = { header: false };
    const drawRow = (cells, opts = {}) => {
      opts0.header = Boolean(opts.header);
      const sizes = columns.map((c) => cellSize(c, cells[c.key], opts.bold));
      const heights = columns.map((c, i) => {
        doc.font(opts.bold ? fonts.bold : fonts.regular).fontSize(sizes[i]);
        return doc.heightOfString(String(cells[c.key] ?? ''), { width: c.w - 6, lineGap: 1 });
      });
      const h = Math.max(...heights) + pad;
      ensureSpace(h + 4);
      if (opts.fill) doc.rect(L, y, W, h).fillColor(s.fillColor).fill();
      let x = L;
      columns.forEach((c, i) => {
        text(cells[c.key], x + 3, y + pad / 2, { bold: opts.bold, size: sizes[i], width: c.w - 6, align: c.align || 'left', color: opts.fill ? s.fillTextColor : s.textColor });
        if (s.showVerticalLines && x > L) doc.moveTo(x, y).lineTo(x, y + h).strokeColor(s.borderColor).lineWidth(0.4).stroke();
        x += c.w;
      });
      y += h;
      hline(y);
    };

    const headerCells = Object.fromEntries(columns.map((c) => [c.key, c.label]));
    drawRow(headerCells, { bold: true, fill: true, header: true });
    onNewPage = () => { hline(y); drawRow(headerCells, { bold: true, fill: true, header: true }); };
    items.forEach((it, idx) => {
      const gstAmt = Number(it.cgst_amount || 0) + Number(it.sgst_amount || 0) + Number(it.igst_amount || 0);
      drawRow({
        sr: idx + 1,
        item: `${it.item_name}${it.description ? `\n${it.description}` : ''}`,
        hsn: it.hsn_sac || '',
        qty: `${Number(it.qty)} ${it.unit || ''}`.trim(),
        mrp: it.mrp ? money(it.mrp, invoice) : '',
        rate: money(it.rate, invoice),
        disc: Number(it.discount_pct) ? `${Number(it.discount_pct)}%` : '-',
        taxable: money(it.taxable_amount, invoice),
        gstRate: `${Number(it.gst_rate)}%`,
        gstAmt: money(gstAmt, invoice),
        total: money(it.line_total, invoice),
      });
    });

    onNewPage = null;
    // ---------- Totals ----------
    if (s.sections.summary) {
      const totals = [
        [T.subTotal, invoice.taxable_total],
        Number(invoice.invoice_discount_amount) > 0 ? [`${T.discount}${Number(invoice.discount_before_tax) ? ' (before tax)' : ' (after tax)'}`, -Number(invoice.invoice_discount_amount)] : null,
        Number(invoice.shipping_cost) > 0 ? [T.shipping, invoice.shipping_cost] : null,
        ...(zeroTax
          ? []
          : isIntra
            ? [['CGST', invoice.cgst_total], ['SGST', invoice.sgst_total]]
            : [['IGST', invoice.igst_total]]),
        Number(invoice.cess_total) > 0 ? ['Compensation Cess', invoice.cess_total] : null,
        Number(invoice.round_off) ? [T.roundOff, invoice.round_off] : null,
        [`${T.total} (${cur})`, invoice.grand_total, true],
        Number(invoice.tds_amount) > 0 ? [`Less: TDS (${invoice.tds_section ? `${invoice.tds_section} @ ` : ''}${Number(invoice.tds_rate || 0)}%)`, -Number(invoice.tds_amount)] : null,
        Number(invoice.tcs_amount) > 0 ? [`Add: TCS (${Number(invoice.tcs_rate || 0)}%)`, Number(invoice.tcs_amount)] : null,
        (Number(invoice.tds_amount) > 0 || Number(invoice.tcs_amount) > 0)
          ? [`Net Receivable (${cur})`, Number((Number(invoice.grand_total) + Number(invoice.tcs_amount || 0) - Number(invoice.tds_amount || 0)).toFixed(2)), true]
          : null,
        Number(invoice.deposit_amount) > 0 ? [T.deposit, -Number(invoice.deposit_amount)] : null,
        Number(invoice.paid_amount) > 0 ? [T.balanceDue, invoice.balance_due, true] : null,
      ].filter(Boolean);
      const tw = 200;
      ensureSpace(totals.length * (size + 8) + 12);
      let ty = y + pad;
      totals.forEach(([label, val, bold]) => {
        const lEnd = text(label, L + W - tw, ty, { bold, width: tw - 72 });
        const vEnd = text(`${bold && cur.length === 1 ? cur : ''}${money(val, invoice)}`, L + W - 70, ty, { bold, width: 66, align: 'right' });
        ty = Math.max(ty + size + 6, lEnd + 2, vEnd + 2);
      });
      let ay = y + pad;
      if (s.sections.amountInWords) {
        ay = text(`${T.inWords}:`, L + pad, y + pad, { bold: true, width: W - tw - 16 });
        ay = text(amountInWords(invoice.grand_total, currency), L + pad, ay + 2, { width: W - tw - 16 });
      }
      y = Math.max(ty, ay) + pad;
      hline(y);
    }

    // ---------- Bank / Notes / Terms / Signature ----------
    const half = W / 2;
    {
      // Measure the bank / notes / terms / signature block (and footer) so it moves to the next page as a whole.
      const h = (t, bold = false) => { doc.font(bold ? fonts.bold : fonts.regular).fontSize(size); return doc.heightOfString(String(t || ''), { width: half - pad * 2, lineGap: 1 }) + 4; };
      let left = 0;
      if (s.sections.bankDetails && (invoice.bank_name || invoice.upi_id)) left += h(T.bankDetails, true) + Math.max(h('x\nx\nx\nx'), upiQr ? 62 + size + 8 : 0);
      if (s.sections.notesTerms) {
        if (invoice.notes) left += h(T.remarks, true) + h(invoice.notes);
        const t = invoice.terms || (invoice.doc_type === 'QUOTATION' ? invoice.quotation_terms : invoice.invoice_terms);
        if (t) left += h(T.conditions, true) + h(t);
      }
      const right = s.sections.signature ? size * 2 + 70 + (invoice.customer_signature && invoice.customer_signed_name ? 70 : 0) : 0;
      const footer = s.sections.footer && invoice.tagline ? size + 14 : 0;
      ensureSpace(Math.min(doc.page.height - margin * 2 - 10, Math.max(left, right) + footer + pad * 3));
    }
    const blockTop = y + pad;
    let ly = blockTop;
    if (s.sections.bankDetails && (invoice.bank_name || invoice.upi_id)) {
      ly = text(T.bankDetails, L + pad, ly, { bold: true, color: s.accentColor });
      const bank = [
        invoice.bank_name && `Bank: ${invoice.bank_name}${invoice.bank_branch ? `, ${invoice.bank_branch}` : ''}`,
        invoice.bank_account_no && `A/C No: ${invoice.bank_account_no}`,
        invoice.bank_ifsc && `IFSC: ${invoice.bank_ifsc}`,
        invoice.upi_id && `UPI: ${invoice.upi_id}`,
      ].filter(Boolean).join('\n');
      const qrSize = 62;
      const qrX = L + half - pad - qrSize;
      const headTop = ly;
      ly = text(bank, L + pad, ly + 1, { width: half - pad * 2 - (upiQr ? qrSize + 8 : 0) }) + 4;
      if (upiQr) {
        try {
          doc.image(upiQr, qrX, headTop, { width: qrSize, height: qrSize });
          text('Scan to pay (UPI)', qrX - 14, headTop + qrSize + 1, { width: qrSize + 28, align: 'center' });
          ly = Math.max(ly, headTop + qrSize + size + 8);
        } catch {
          /* ignore */
        }
      }
    }
    if (s.sections.notesTerms) {
      if (invoice.notes) {
        ly = text(T.remarks, L + pad, ly, { bold: true, color: s.accentColor });
        ly = text(invoice.notes, L + pad, ly + 1, { width: half - pad * 2 }) + 4;
      }
      const terms = invoice.terms || (invoice.doc_type === 'QUOTATION' ? invoice.quotation_terms : invoice.invoice_terms);
      if (terms) {
        ly = text(T.conditions, L + pad, ly, { bold: true, color: s.accentColor });
        ly = text(terms, L + pad, ly + 1, { width: half - pad * 2 });
      }
    }
    let ry = blockTop;
    if (s.sections.signature) {
      ry = text(`${T.for} ${invoice.company_name}`, L + half, ry, { bold: true, width: half - pad, align: 'right' });
      const sig = Number(invoice.show_signature) !== 0 ? dataUrlToBuffer(invoice.signature_image) : null;
      if (sig) {
        try {
          doc.image(sig, L + W - 148, ry + 4, { fit: [140, 48], align: 'center', valign: 'center' });
        } catch {
          /* ignore */
        }
      }
      ry += 54;
      ry = text(invoice.signatory_name || T.signatory, L + half, ry, { width: half - pad, align: 'right' });
      if (invoice.customer_signature && invoice.customer_signed_name) {
        const cs = dataUrlToBuffer(invoice.customer_signature);
        ry = text(T.acceptedBy, L + half, ry + 8, { bold: true, width: half - pad, align: 'right' });
        if (cs) {
          try {
            doc.image(cs, L + W - 140, ry + 2, { fit: [130, 40] });
          } catch {
            /* ignore */
          }
        }
        ry = text(`${invoice.customer_signed_name} · ${fmtDate(invoice.customer_signed_at, dateFormat)}`, L + half, ry + 44, { width: half - pad, align: 'right' });
      }
    }
    y = Math.max(ly, ry) + pad;

    if (s.sections.footer && invoice.tagline) {
      ensureSpace(20);
      y = text(invoice.tagline, L, y + 6, { bold: true, width: W, align: 'center', size: size - 0.5 }) + pad;
    }
    const range = doc.bufferedPageRange();
    const total = range.count;
    const cancelled = invoice.status === 'CANCELLED';
    for (let i = range.start; i < range.start + total; i += 1) {
      doc.switchToPage(i);
      const last = i === range.start + total - 1;
      const bottom = doc.page.height - margin;
      if (s.outerBorder) {
        doc.rect(L, margin, W, (last ? Math.min(y, bottom) : bottom) - margin).strokeColor(s.borderColor).lineWidth(0.8).stroke();
      }
      const keepBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing inside the bottom margin must not start a new page
      if (total > 1) {
        doc.font(fonts.regular).fontSize(size - 1).fillColor('#64748B')
          .text(`${invoice.invoice_number}  ·  Page ${i - range.start + 1} of ${total}`, L, bottom + 4, { width: W, align: 'right', lineBreak: false });
      }
      if (cancelled) {
        doc.save();
        const cy = last ? (margin + Math.min(y, bottom)) / 2 : doc.page.height / 2;
        doc.rotate(-30, { origin: [doc.page.width / 2, cy] });
        doc.font(fonts.bold).fontSize(Math.round(doc.page.width / 7)).fillColor('#DC2626').fillOpacity(0.18)
          .text('CANCELLED', 0, cy - doc.page.width / 14, { width: doc.page.width, align: 'center', lineBreak: false });
        doc.restore();
        doc.fillOpacity(1);
      }
      doc.page.margins.bottom = keepBottom;
    }
    doc.end();
  });
}

export function formatTopupInvoiceNumber(topup) {
  if (!topup) return 'TX-TOP-0000';
  return topup.invoice_number || `TX-TOP-${String(topup.id || 0).padStart(4, '0')}`;
}

export function formatSubscriptionInvoiceNumber(sub) {
  if (!sub) return 'TX-SUB-0000';
  return sub.invoice_number || `TX-SUB-${String(sub.id || 0).padStart(4, '0')}`;
}

const inr2 = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function renderBillingTaxInvoicePdf({
  invoiceNumber,
  issueDate,
  paymentId,
  orderId,
  itemTitle,
  itemSubtitle,
  qtyLabel = '1',
  qtyHeader = 'Qty',
  sac = '998314',
  baseAmt = 0,
  gstAmt = 0,
  totalAmt = 0,
  footerNote = '',
  buyer = {},
  platform = {},
}) {
  const gstPct = baseAmt > 0 && gstAmt > 0 ? Math.round((gstAmt / baseAmt) * 100) : 0;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const bf = pickPdfFonts(doc, 'Helvetica', 'en');

    const L = 40;
    const W = doc.page.width - 80;

    // Header band
    doc.save().rect(L, 38, W, 62).fill('#0F172A').restore();
    doc.font(bf.bold).fontSize(16).fillColor('#FFFFFF').text('TechX Invoice AI', L + 16, 52);
    doc.font(bf.regular).fontSize(9).fillColor('#CBD5E1').text(
      `${platform.primary_domain || 'app.techxsolutions.io'}  |  ${platform.support_email || 'billing@techxsolutions.io'}`,
      L + 16,
      74
    );
    doc.font(bf.bold).fontSize(13).fillColor('#FFFFFF').text('TAX INVOICE', L, 52, { width: W - 16, align: 'right' });
    doc.font(bf.regular).fontSize(9).fillColor('#86EFAC').text(`PAID  •  ${invoiceNumber}`, L, 72, { width: W - 16, align: 'right' });

    // Metadata + Buyer row (dynamic height so long company/GSTIN/IDs never clip)
    let y = 118;
    const buyerBoxY = y;
    doc.font(bf.bold).fontSize(8.5).fillColor('#64748B').text('BILLED TO', L + 14, y + 12);
    doc.font(bf.bold).fontSize(10.5).fillColor('#0F172A').text(
      buyer.companyName || buyer.fullName || 'Workspace Customer',
      L + 14,
      y + 26,
      { width: W * 0.52 }
    );
    let by = doc.y + 2;
    doc.font(bf.regular).fontSize(9).fillColor('#334155');
    if (buyer.fullName && buyer.companyName) {
      doc.text(`Attn: ${buyer.fullName}`, L + 14, by, { width: W * 0.52 });
      by = doc.y + 1;
    }
    if (buyer.email) {
      doc.text(`Email: ${buyer.email}`, L + 14, by, { width: W * 0.52 });
      by = doc.y + 1;
    }
    if (buyer.gstin) {
      doc.text(`GSTIN: ${buyer.gstin}`, L + 14, by, { width: W * 0.52 });
      by = doc.y + 1;
    }

    const rx = L + W * 0.57;
    const rW = W * 0.43 - 14;
    doc.font(bf.bold).fontSize(8.5).fillColor('#64748B').text('INVOICE DETAILS', rx, y + 12, { width: rW });
    doc.font(bf.regular).fontSize(9).fillColor('#0F172A');
    let ryMeta = y + 26;
    for (const line of [
      `Invoice No: ${invoiceNumber}`,
      `Date: ${issueDate}`,
      `Payment ID: ${paymentId || '—'}`,
      `Order ID: ${orderId || '—'}`,
    ]) {
      doc.text(line, rx, ryMeta, { width: rW });
      ryMeta = doc.y + 2;
    }
    const metaBoxH = Math.max(86, Math.max(by, ryMeta) - buyerBoxY + 10);
    doc.save().rect(L, buyerBoxY, W, metaBoxH).lineWidth(0.75).stroke('#CBD5E1').restore();

    // Table Header
    y = buyerBoxY + metaBoxH + 18;
    doc.save().rect(L, y, W, 24).fill('#F1F5F9').restore();
    doc.font(bf.bold).fontSize(8.5).fillColor('#334155');
    doc.text('Description', L + 12, y + 8, { width: 215 });
    doc.text('SAC', L + 232, y + 8, { width: 55 });
    doc.text(qtyHeader, L + 290, y + 8, { width: 60, align: 'right' });
    doc.text(`Taxable (${bf.embedded ? '₹' : 'INR'})`, L + 356, y + 8, { width: 74, align: 'right' });
    doc.text(`Total (${bf.embedded ? '₹' : 'INR'})`, L + 436, y + 8, { width: 67, align: 'right' });

    // Line Row (dynamic height so wrapped titles/subtitles stay inside border)
    y += 24;
    const rowTop = y;
    doc.font(bf.bold).fontSize(9.5).fillColor('#0F172A').text(itemTitle, L + 12, y + 9, { width: 215 });
    const titleEnd = doc.y + 2;
    doc.font(bf.regular).fontSize(8).fillColor('#64748B').text(itemSubtitle, L + 12, titleEnd, { width: 215 });
    const rowH = Math.max(38, doc.y - rowTop + 10);
    doc.font(bf.regular).fontSize(9).fillColor('#0F172A');
    doc.text(sac, L + 232, rowTop + 13, { width: 55 });
    doc.text(qtyLabel, L + 290, rowTop + 13, { width: 60, align: 'right' });
    doc.text(inr2(baseAmt), L + 356, rowTop + 13, { width: 74, align: 'right' });
    doc.text(inr2(totalAmt), L + 436, rowTop + 13, { width: 67, align: 'right' });
    doc.save().rect(L, rowTop, W, rowH).lineWidth(0.5).stroke('#E2E8F0').restore();

    // Totals block
    y = rowTop + rowH + 14;
    const tx = L + W - 210;
    doc.font(bf.regular).fontSize(9.5).fillColor('#475569');
    doc.text('Taxable Amount:', tx, y, { width: 120 });
    doc.text(`${bf.embedded ? "₹" : "INR "}${inr2(baseAmt)}`, tx + 120, y, { width: 90, align: 'right' });
    y += 16;
    doc.text(`GST (${gstPct}%):`, tx, y, { width: 120 });
    doc.text(`${bf.embedded ? "₹" : "INR "}${inr2(gstAmt)}`, tx + 120, y, { width: 90, align: 'right' });
    y += 18;
    doc.save().moveTo(tx, y - 3).lineTo(L + W, y - 3).lineWidth(0.75).stroke('#CBD5E1').restore();
    doc.font(bf.bold).fontSize(11).fillColor('#0F172A');
    doc.text('Total Paid:', tx, y + 2, { width: 120 });
    doc.text(`${bf.embedded ? "₹" : "INR "}${inr2(totalAmt)}`, tx + 120, y + 2, { width: 90, align: 'right' });

    // Amount in words & footer
    y += 32;
    doc.font(bf.bold).fontSize(8.5).fillColor('#64748B').text('AMOUNT IN WORDS', L, y);
    doc.font(bf.regular).fontSize(9.5).fillColor('#0F172A').text(amountInWords(totalAmt, 'INR'), L, y + 13);

    doc.font(bf.regular).fontSize(8).fillColor('#64748B').text(
      footerNote || 'This is a computer-generated GST tax invoice & payment receipt issued by TechX Invoice AI.',
      L,
      doc.page.height - 65,
      { width: W, align: 'center' }
    );

    doc.end();
  });
}

/**
 * Renders a GST Tax Invoice PDF for an AI Credit Top-Up purchase.
 */
export function renderTopupInvoicePdf({ topup, buyer = {}, platform = {} }) {
  const invoiceNumber = formatTopupInvoiceNumber(topup);
  const issueDate = new Date(topup.paid_at || topup.created_at || Date.now()).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const baseAmt = Number(topup.amount_inr || 0);
  const gstAmt = Number(topup.gst_inr || 0);
  const totalAmt = Number(topup.total_inr || baseAmt + gstAmt);

  return renderBillingTaxInvoicePdf({
    invoiceNumber,
    issueDate,
    paymentId: topup.razorpay_payment_id,
    orderId: topup.razorpay_order_id,
    itemTitle: topup.pack_name || 'AI Scan Credits Top-Up',
    itemSubtitle: `Code: ${topup.pack_code || 'TOPUP'} · Instant wallet credit`,
    qtyLabel: `+${Number(topup.credits_added || 0)}`,
    qtyHeader: 'Credits',
    baseAmt,
    gstAmt,
    totalAmt,
    footerNote: 'This is a computer-generated GST tax invoice & payment receipt for digital AI bill scan credits purchased on TechX Invoice AI.',
    buyer,
    platform,
  });
}

/** "1 Year", "6 Months"... from the plan's start and end dates. */
function termLabel(start, end) {
  if (!end || Number.isNaN(end.getTime())) return '1 Year';
  const months = Math.max(1, Math.round((end - start) / (30.4375 * 86400000)));
  if (months % 12 === 0) return months === 12 ? '1 Year' : `${months / 12} Years`;
  return months === 1 ? '1 Month' : `${months} Months`;
}

/**
 * Renders a GST Tax Invoice PDF for an annual subscription purchase or renewal.
 */
export function renderSubscriptionInvoicePdf({ subscription, buyer = {}, platform = {} }) {
  const invoiceNumber = formatSubscriptionInvoiceNumber(subscription);
  const startDt = new Date(subscription.starts_at || subscription.created_at || Date.now());
  const endDt = subscription.expires_at ? new Date(subscription.expires_at) : null;
  const issueDate = startDt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const endStr = endDt && !Number.isNaN(endDt.getTime())
    ? endDt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : '1 Year';
  const baseAmt = Number(subscription.amount_inr || 0);
  const defaultGstRate = Number(platform.gst_rate ?? 18);
  const gstAmt = Number(subscription.gst_inr || 0) > 0
    ? Number(subscription.gst_inr)
    : Number(((baseAmt * defaultGstRate) / 100).toFixed(2));
  const totalAmt = Number(subscription.total_inr || 0) > 0
    ? Number(subscription.total_inr)
    : Number((baseAmt + gstAmt).toFixed(2));

  return renderBillingTaxInvoicePdf({
    invoiceNumber,
    issueDate,
    paymentId: subscription.razorpay_payment_id,
    orderId: subscription.razorpay_order_id,
    itemTitle: subscription.plan_name || 'TechX Annual SaaS Plan',
    itemSubtitle: `Valid ${issueDate} to ${endStr} · ${Number(subscription.ai_credits_total || 100)} AI Scan Credits`,
    qtyLabel: termLabel(startDt, endDt),
    qtyHeader: 'Term',
    baseAmt,
    gstAmt,
    totalAmt,
    footerNote: 'This is a computer-generated GST tax invoice for your TechX Invoice AI cloud SaaS subscription (SAC 998314).',
    buyer,
    platform,
  });
}
