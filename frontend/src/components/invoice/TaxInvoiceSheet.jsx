import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { amountInWordsINR, currencySymbol, formatDateWith, getFormatSettings, INDIAN_STATES } from '../../utils/format.js';
import { FONT_FAMILIES, resolvePdfSettings, sheetLabels } from '../../utils/pdfSettings.js';
import { COMPOSITION_DECLARATION, companyGstStatus, resolveFieldSettings } from '../../utils/docTypes.js';

/** Joins address parts, skipping a city already written in the address ("…, Pune" + "Pune"). */
function joinAddress(parts) {
  const out = [];
  for (const raw of parts) {
    const part = String(raw ?? '').trim();
    if (!part) continue;
    const seen = out.join(', ').toLowerCase();
    const esc = part.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[\\s,\\-])${esc}($|[\\s,\\-])`).test(seen)) continue;
    out.push(part);
  }
  return out.join(', ');
}

function getStateLabel(code, fallbackName) {
  if (fallbackName) return fallbackName;
  const padded = String(code || '').padStart(2, '0');
  return INDIAN_STATES.find((s) => s.code === padded)?.name || '';
}

/** Text that is empty or a stray "undefined" / "null" from old data is treated as missing. */
const clean = (v) => {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return /^(undefined|null)$/i.test(s) ? '' : s;
};

function KVRow({ label, value, boldValue = false }) {
  if (clean(value) === '') return null;
  return (
    <div className="grid grid-cols-[108px_10px_1fr] items-baseline leading-[1.45]">
      <span className="font-semibold">{label}</span>
      <span className="text-center">:</span>
      <span className={boldValue ? 'font-semibold break-words' : 'break-words'}>{value}</span>
    </div>
  );
}

/**
 * Print-ready GST document sheet. Its look follows the company's PDF & Print settings
 * (template, colours, font, size, lines and visible sections), and its labels follow
 * the company's document language.
 */
export function TaxInvoiceSheet({
  company = {},
  invoice = {},
  items = [],
  compact = false,
  settingsOverride = null,
  partyRole = 'customer',
}) {
  const s = resolvePdfSettings(settingsOverride ?? invoice.pdf_settings_json ?? company.pdf_settings_json);
  const fieldSettings = resolveFieldSettings(invoice.invoice_field_settings_json ?? company.invoice_field_settings_json);
  const cols = fieldSettings.columns;
  const sec = s.sections;
  const lang = invoice.document_language ?? company.document_language ?? 'en';
  const L = sheetLabels(lang);
  const fmt = getFormatSettings();
  const dateFormat = invoice.date_format ?? company.date_format ?? fmt.dateFormat;
  const currency = invoice.currency_code || company.currency_code || 'INR';
  const decimals = Number.isFinite(Number(invoice.decimal_places ?? company.decimal_places)) ? Number(invoice.decimal_places ?? company.decimal_places) : 2;
  const locale = (invoice.number_system ?? company.number_system) === 'INTERNATIONAL' ? 'en-US' : 'en-IN';
  const num = (v) => {
    const n = Number(v || 0);
    return `${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  };
  const dt = (v) => (v ? formatDateWith(v, dateFormat) : '');

  const docType = String(invoice.doc_type || 'TAX_INVOICE').toUpperCase();
  const companyName = invoice.company_name || company.legal_name || 'YOUR COMPANY';
  const companyAddress = joinAddress([invoice.company_address ?? company.address, invoice.company_address_line2 ?? company.address_line2, invoice.company_city ?? company.city]);
  const pin = String(invoice.company_pincode ?? company.pincode ?? '').trim();
  const companyPincode = pin && !companyAddress.includes(pin) ? pin : '';
  const companyEmail = invoice.company_email ?? company.email ?? '';
  const companyPhone = invoice.company_phone ?? company.phone ?? '';
  const companyWebsite = invoice.company_website ?? company.website ?? '';
  // Saved documents carry the company's GST status; the live preview falls back to the current company.
  const gstStatus = companyGstStatus(
    invoice.company_gst_registered !== undefined
      ? { gst_registered: invoice.company_gst_registered, gst_reg_type: invoice.company_gst_reg_type }
      : company
  );
  const companyGstin = gstStatus === 'UNREGISTERED' ? '' : (invoice.company_gstin ?? company.gstin ?? '').toUpperCase();
  const companyPan = companyGstin.length >= 12 ? companyGstin.slice(2, 12) : '';
  const companyStateCode = String(invoice.company_state_code ?? company.state_code ?? '27').padStart(2, '0');
  const companyStateName = getStateLabel(companyStateCode, invoice.company_state_name ?? company.state_name);
  const logoUrl = invoice.logo_url ?? company.logo_url ?? '';
  const signature = invoice.signature_image ?? company.signature_image ?? '';
  const showSignatureImage = (invoice.show_signature ?? company.show_signature) !== 0 && signature;
  const signatoryName = invoice.signatory_name ?? company.signatory_name ?? '';

  const bankName = invoice.bank_name ?? company.bank_name ?? '';
  const bankBranch = invoice.bank_branch ?? company.bank_branch ?? '';
  const bankAcc = invoice.bank_account_no ?? company.bank_account_no ?? '';
  const bankIfsc = invoice.bank_ifsc ?? company.bank_ifsc ?? '';
  const bankAccType = invoice.bank_account_type ?? company.bank_account_type ?? '';
  const upiId = invoice.upi_id ?? company.upi_id ?? '';
  const tagline = invoice.tagline ?? company.tagline ?? '';

  const paymentTerms = invoice.default_payment_terms ?? company.default_payment_terms ?? '';
  const partyStateCode = invoice.party_state_code ? String(invoice.party_state_code).padStart(2, '0') : '';
  const partyStateName = getStateLabel(partyStateCode, invoice.party_state_name);
  const posName = invoice.place_of_supply_name || getStateLabel(invoice.place_of_supply_code);
  const shipTo = clean(invoice.shipping_address);

  const isIntra = invoice.supply_type === 'INTRA_STATE';
  const zeroTax = gstStatus !== 'REGULAR' || ['BILL_OF_SUPPLY', 'EXPORT'].includes(docType);
  const taxableTotal = Number(invoice.taxable_total || 0);
  const cgstTotal = Number(invoice.cgst_total || 0);
  const sgstTotal = Number(invoice.sgst_total || 0);
  const igstTotal = Number(invoice.igst_total || 0);
  const totalGst = cgstTotal + sgstTotal + igstTotal;
  const roundOff = Number(invoice.round_off || 0);
  const grandTotal = Number(invoice.grand_total || 0);
  const tdsRate = Number(invoice.tds_rate || 0);
  const tdsAmount = Number(invoice.tds_amount || 0);
  const tcsRate = Number(invoice.tcs_rate || 0);
  const tcsAmount = Number(invoice.tcs_amount || 0);
  const netPayable = Math.max(0, grandTotal + tcsAmount - tdsAmount);
  const invDiscount = Number(invoice.invoice_discount_amount || 0);
  const shippingCost = Number(invoice.shipping_cost || 0);
  const deposit = Number(invoice.deposit_amount || 0);
  const paidAmount = Number(invoice.paid_amount || 0);

  const isQuote = ['QUOTATION', 'PROFORMA'].includes(docType);
  const isChallan = docType === 'DELIVERY_CHALLAN';
  const isPO = docType === 'PURCHASE_ORDER';
  const isCancelled = invoice.status === 'CANCELLED';
  const payableAmount = Number(invoice.balance_due ?? netPayable ?? 0);
  // Mirrors upiPayUri in the PDF: nothing to collect on credit notes, challans, POs, cancelled or fully paid documents.
  const noQr = isPO || isChallan || docType === 'CREDIT_NOTE' || isCancelled || (!isQuote && !(payableAmount > 0));
  const [upiQrSrc, setUpiQrSrc] = useState('');

  useEffect(() => {
    const cleanUpi = String(upiId || '').trim();
    if (!sec.upiQr || !cleanUpi || !cleanUpi.includes('@') || noQr || currency !== 'INR') {
      setUpiQrSrc('');
      return;
    }
    const params = new URLSearchParams({
      pa: cleanUpi,
      pn: companyName.slice(0, 40),
      cu: 'INR',
      tn: String(invoice.invoice_number || 'Invoice Payment').slice(0, 50),
    });
    if (payableAmount > 0 && !isQuote && !isChallan) params.set('am', payableAmount.toFixed(2));
    let cancelled = false;
    QRCode.toDataURL(`upi://pay?${params.toString()}`, { width: 140, margin: 1, color: { dark: '#000000', light: '#FFFFFF' } })
      .then((url) => !cancelled && setUpiQrSrc(url))
      .catch(() => !cancelled && setUpiQrSrc(''));
    return () => {
      cancelled = true;
    };
  }, [upiId, companyName, invoice.invoice_number, payableAmount, isQuote, isChallan, noQr, currency, sec.upiQr]);

  const configuredTermsText = isQuote ? invoice.quotation_terms ?? company.quotation_terms ?? '' : invoice.invoice_terms ?? company.invoice_terms ?? '';
  const conditionLines = String(invoice.terms || configuredTermsText || '')
    .split('\n')
    .map((l) => l.trim().replace(/^[•\-*]\s*/, ''))
    .filter(Boolean);

  const small = compact || s.compactMode;
  const scale = { SMALL: -1, MEDIUM: 0, LARGE: 1 }[s.fontSize] || 0;
  const px = (base) => `${base + scale * 0.75}px`;
  const baseSize = px(small ? 10 : 11.5);
  const tableSize = px(small ? 9.5 : 11);
  const pad = small ? 'p-2' : 'p-2.5';

  // Line & colour styling driven by settings.
  const vb = s.showVerticalLines ? 'border-r' : '';
  const hb = s.showHorizontalLines ? 'border-b' : '';
  const ht = s.showHorizontalLines ? 'border-t' : '';
  const fill = { backgroundColor: s.fillColor, color: s.fillTextColor };

  const showMrp = cols.mrp && items.some((it) => Number(it.mrp) > 0);
  const showDisc = cols.discount !== false && items.some((it) => Number(it.discount_pct ?? it.discountPct ?? 0) > 0);
  const showHsn = cols.hsn !== false;
  const showCode = cols.itemCode !== false;
  const showUnit = cols.unit !== false;
  const showTax = cols.tax !== false && !zeroTax;

  const partyHeading = isPO || partyRole === 'vendor' ? L.vendor : L.customer;
  const dueLabel = isQuote ? L.validTill : isPO ? L.expected : L.dueDate;
  const showDue = !['SALES_RECEIPT', 'DELIVERY_CHALLAN', 'CREDIT_NOTE'].includes(docType);

  return (
    <div
      className="tax-invoice-sheet bg-white"
      data-paper={s.paperSize}
      style={{ color: s.textColor, fontFamily: FONT_FAMILIES[s.font] || FONT_FAMILIES.Helvetica, '--sb': s.borderColor }}
    >
      <div className={`${s.outerBorder ? 'border' : ''} border-[color:var(--sb)] bg-white relative`}>
        {isCancelled && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden z-10">
            <span className="font-bold tracking-widest select-none" style={{ color: 'rgba(220, 38, 38, 0.18)', fontSize: '84px', transform: 'rotate(-30deg)' }}>CANCELLED</span>
          </div>
        )}
        {/* HEADER */}
        {sec.header && (
          <div className="grid grid-cols-12">
            <div className={`col-span-7 ${vb} border-[color:var(--sb)] ${pad} flex flex-col justify-between gap-1`}>
              {sec.companyDetails && (
                <div>
                  <h2 className="font-bold uppercase tracking-wide" style={{ color: s.accentColor, fontSize: px(small ? 13 : 15) }}>
                    {companyName}
                  </h2>
                  {companyAddress && (
                    <p className="leading-[1.35] mt-0.5" style={{ fontSize: baseSize }}>
                      {companyAddress}
                      {companyPincode ? ` - ${companyPincode}` : ''}
                    </p>
                  )}
                  {sec.contactDetails && (
                    <div style={{ fontSize: baseSize }}>
                      {companyEmail && <div>{L.email} - {companyEmail}</div>}
                      {companyPhone && <div>{L.phone} - {companyPhone}</div>}
                      {companyWebsite && <div>{companyWebsite}</div>}
                    </div>
                  )}
                </div>
              )}
              {sec.companyDetails && (companyPan || companyGstin) && (
                <div className="font-bold pt-1" style={{ fontSize: baseSize }}>
                  {companyPan ? `PAN - ${companyPan}` : ''}
                  {companyPan && companyGstin ? ' & ' : ''}
                  {companyGstin ? `GST - ${companyGstin}` : ''}
                </div>
              )}
              {gstStatus === 'COMPOSITION' && (
                <div className="pt-1 italic" style={{ fontSize: px(small ? 9 : 10.5) }}>{COMPOSITION_DECLARATION}</div>
              )}
            </div>

            <div className={`col-span-5 ${pad} flex flex-col items-center justify-center text-center gap-2`}>
              {sec.logo && logoUrl && <img src={logoUrl} alt={companyName} className="max-h-14 max-w-[140px] object-contain" />}
              <div className="font-bold leading-tight" style={{ fontSize: px(small ? 15 : 19) }}>
                {L[docType] || L.TAX_INVOICE}
              </div>
              {isCancelled && <div className="font-bold text-red-600" style={{ fontSize: baseSize }}>CANCELLED</div>}
              {invoice.sub_title && <div style={{ fontSize: baseSize }}>{invoice.sub_title}</div>}
            </div>
          </div>
        )}

        {/* METADATA */}
        <div className={`grid grid-cols-12 ${sec.header ? ht : ''} border-[color:var(--sb)]`} style={{ fontSize: baseSize }}>
          <div className={`col-span-6 ${vb} border-[color:var(--sb)] ${pad} flex flex-col gap-0.5`}>
            <KVRow label={L.number} value={invoice.invoice_number} boldValue />
            <KVRow label={L.date} value={dt(invoice.invoice_date)} />
            {showDue && <KVRow label={dueLabel} value={dt(invoice.due_date || invoice.invoice_date)} />}
            <KVRow label={L.state} value={`${companyStateName} (${companyStateCode})`} />
            <KVRow label={L.placeOfSupply} value={posName ? `${posName}${invoice.place_of_supply_code ? ` (${invoice.place_of_supply_code})` : ''}` : ''} />
          </div>
          <div className={`col-span-6 ${pad} flex flex-col gap-0.5`}>
            <KVRow label={L.poNo} value={invoice.po_number ? `${invoice.po_number}${invoice.po_date ? ` · ${dt(invoice.po_date)}` : ''}` : ''} />
            <KVRow label={L.salesperson} value={invoice.salesperson} />
            <KVRow label={L.shippingMethod} value={invoice.shipping_method} />
            <KVRow label={L.paymentMode} value={docType === 'SALES_RECEIPT' ? String(invoice.receipt_payment_mode || '').replace('_', ' / ') : ''} />
            {sec.contactDetails && <KVRow label={L.contactPerson} value={invoice.created_by_name || ''} />}
            <KVRow label="Against Invoice" value={invoice.against_invoice_number} />
            {(invoice.custom_fields_print || []).map((f) => <KVRow key={f.label} label={f.label} value={f.value} />)}
            {currency !== 'INR' && <KVRow label="Currency" value={`${currency}${Number(invoice.exchange_rate) && Number(invoice.exchange_rate) !== 1 ? ` (1 ${currency} = ₹${Number(invoice.exchange_rate)})` : ''}`} />}
          </div>
        </div>

        {/* CUSTOMER / VENDOR */}
        {sec.customerDetails && (
          <>
            <div className={`${ht} border-[color:var(--sb)] px-2.5 py-1 font-bold`} style={{ ...fill, fontSize: baseSize }}>
              {partyHeading} :
            </div>
            <div className={`grid grid-cols-12 ${ht} border-[color:var(--sb)]`} style={{ fontSize: baseSize }}>
              <div className={`${sec.shippingAddress && shipTo ? 'col-span-6' : 'col-span-7'} ${vb} border-[color:var(--sb)] ${pad} flex flex-col gap-0.5`}>
                <KVRow label={L.name} value={invoice.party_name} boldValue />
                <KVRow label={L.address} value={invoice.party_address} />
                <KVRow label={L.state} value={partyStateName ? `${partyStateName} (${partyStateCode})` : ''} />
                <KVRow label={L.gstNo} value={invoice.party_gstin || L.unregistered} />
              </div>
              {sec.shippingAddress && shipTo ? (
                <div className={`col-span-6 ${pad} flex flex-col gap-0.5`}>
                  <div className="font-bold" style={{ color: s.accentColor }}>{L.shipTo}</div>
                  {invoice.recipient_name && <div className="font-semibold">{invoice.recipient_name}</div>}
                  <div className="whitespace-pre-line">{shipTo}</div>
                </div>
              ) : (
                <div className={`col-span-5 ${pad} flex flex-col gap-0.5`}>
                  {!isPO && <KVRow label={L.customerCode} value={invoice.party_id ? `CUST-${String(invoice.party_id).padStart(4, '0')}` : ''} />}
                  <KVRow label={L.recipient} value={invoice.recipient_name} />
                  <KVRow label={L.contactPerson} value={invoice.party_email || invoice.party_phone || ''} />
                  {!isPO && <KVRow label={L.paymentTerms} value={paymentTerms} />}
                </div>
              )}
            </div>
          </>
        )}

        {/* LINE ITEMS */}
        <div className={`overflow-x-auto ${ht} border-[color:var(--sb)]`}>
          <table className="w-full border-collapse" style={{ fontSize: tableSize }}>
            <thead>
              <tr style={fill}>
                <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold w-8`}>{L.srNo}</th>
                {showCode && <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold whitespace-nowrap`}>{L.itemCode}</th>}
                <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-2 py-1.5 text-center font-bold min-w-[140px]`}>{L.description}</th>
                {showHsn && <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold`}>{L.hsn}</th>}
                <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold`}>{L.qty}</th>
                {showUnit && <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold`}>{L.uom}</th>}
                {showMrp && <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold`}>{L.mrp}</th>}
                <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold whitespace-nowrap`}>{L.unitPrice}</th>
                {showDisc && <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold`}>{L.disc}</th>}
                <th rowSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold whitespace-nowrap`}>{L.afterDisc}</th>
                {showTax && (isIntra ? (
                  <>
                    <th colSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1 text-center font-bold`}>CGST</th>
                    <th colSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1 text-center font-bold`}>SGST</th>
                  </>
                ) : (
                  <th colSpan={2} className={`${vb} ${hb} border-[color:var(--sb)] px-1.5 py-1 text-center font-bold`}>IGST</th>
                ))}
                <th rowSpan={2} className={`${hb} border-[color:var(--sb)] px-1.5 py-1.5 text-center font-bold whitespace-nowrap`}>{L.totalAmount}</th>
              </tr>
              {showTax && (
                <tr style={fill}>
                  {(isIntra ? [0, 1] : [0]).map((k) => (
                    <React.Fragment key={k}>
                      <th className={`${vb} ${hb} border-[color:var(--sb)] px-1 py-1 text-center font-bold`}>%</th>
                      <th className={`${vb} ${hb} border-[color:var(--sb)] px-1 py-1 text-center font-bold`}>Amt.</th>
                    </React.Fragment>
                  ))}
                </tr>
              )}
            </thead>
            <tbody>
              {items.map((it, idx) => {
                const qty = Number(it.qty || 0);
                const rate = Number(it.rate || 0);
                const discPct = Number(it.discount_pct ?? it.discountPct ?? 0);
                const taxable = Number(it.taxable_amount ?? it.taxableAmount ?? 0);
                const gstRate = Number(it.gst_rate ?? it.gstRate ?? 0);
                const cgstRate = Number(it.cgst_rate ?? it.cgstRate ?? gstRate / 2);
                const sgstRate = Number(it.sgst_rate ?? it.sgstRate ?? gstRate / 2);
                const igstRate = Number(it.igst_rate ?? it.igstRate ?? gstRate);
                const cgstAmt = Number(it.cgst_amount ?? it.cgstAmount ?? 0);
                const sgstAmt = Number(it.sgst_amount ?? it.sgstAmount ?? 0);
                const igstAmt = Number(it.igst_amount ?? it.igstAmount ?? 0);
                const lineTotal = Number(it.line_total ?? it.lineTotal ?? 0);
                const code = it.item_sku || it.sku || `ITM-${String(idx + 1).padStart(2, '0')}`;
                const desc = cols.description !== false ? it.description || '' : '';
                const cell = `${vb} ${hb} border-[color:var(--sb)]`;

                return (
                  <tr key={it.id || idx} className="align-top">
                    <td className={`${cell} px-1.5 py-2 text-center tabular-nums`}>{idx + 1}</td>
                    {showCode && <td className={`${cell} px-1.5 py-2 font-mono whitespace-nowrap`}>{code}</td>}
                    <td className={`${cell} px-2 py-2`}>
                      <div>{it.item_name || it.itemName || '—'}</div>
                      {desc && <div className="opacity-75 whitespace-pre-line">{desc}</div>}
                    </td>
                    {showHsn && <td className={`${cell} px-1.5 py-2 text-center tabular-nums`}>{it.hsn_sac || it.hsnSac || '—'}</td>}
                    <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{qty}</td>
                    {showUnit && <td className={`${cell} px-1.5 py-2 text-center`}>{it.unit || 'Nos'}</td>}
                    {showMrp && <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{Number(it.mrp) > 0 ? num(it.mrp) : '-'}</td>}
                    <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{num(rate)}</td>
                    {showDisc && <td className={`${cell} px-1.5 py-2 text-center tabular-nums`}>{discPct > 0 ? `${discPct}%` : '-'}</td>}
                    <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{num(taxable)}</td>
                    {showTax && (isIntra ? (
                      <>
                        <td className={`${cell} px-1 py-2 text-center tabular-nums`}>{cgstRate}%</td>
                        <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{num(cgstAmt)}</td>
                        <td className={`${cell} px-1 py-2 text-center tabular-nums`}>{sgstRate}%</td>
                        <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{num(sgstAmt)}</td>
                      </>
                    ) : (
                      <>
                        <td className={`${cell} px-1 py-2 text-center tabular-nums`}>{igstRate}%</td>
                        <td className={`${cell} px-1.5 py-2 text-right tabular-nums`}>{num(igstAmt)}</td>
                      </>
                    ))}
                    <td className={`${hb} border-[color:var(--sb)] px-1.5 py-2 text-right tabular-nums`}>{num(lineTotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* BANK + TOTALS */}
        <div className="grid grid-cols-12" style={{ fontSize: baseSize }}>
          <div className={`col-span-6 sm:col-span-7 ${vb} border-[color:var(--sb)] ${pad} flex items-start justify-between gap-3`}>
            {sec.bankDetails && !isPO ? (
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="font-bold mb-0.5" style={{ color: s.accentColor }}>{L.bankDetails}</div>
                <div>A/C Holder : {companyName.toUpperCase()}</div>
                {bankName && <div>Bank : {bankName}</div>}
                {bankBranch && <div>Branch : {bankBranch}</div>}
                {bankAcc && <div>A/C No. : <span className="font-mono">{bankAcc}</span></div>}
                {bankIfsc && <div>IFSC : <span className="font-mono">{bankIfsc}</span></div>}
                {bankAccType && <div>A/C Type : {bankAccType}</div>}
                {upiId && <div>UPI ID : {upiId}</div>}
                {!bankName && !bankAcc && !upiId && <div className="opacity-60">Configure Bank / UPI details in Company settings.</div>}
              </div>
            ) : (
              <div />
            )}
            {upiQrSrc && (
              <div className="shrink-0 flex flex-col items-center border border-[color:var(--sb)] p-1 bg-white">
                <img src={upiQrSrc} alt={`UPI QR ${upiId}`} className={small ? 'w-14 h-14' : 'w-20 h-20'} />
                <span className="text-[8.5px] font-bold uppercase tracking-wide mt-0.5">{L.scanToPay}</span>
              </div>
            )}
          </div>

          {sec.summary ? (
            <div className="col-span-6 sm:col-span-5 flex flex-col">
              <table className="w-full border-collapse h-full">
                <tbody>
                  {[
                    [L.subTotal, taxableTotal],
                    invDiscount > 0 ? [`${L.discount}${Number(invoice.discount_before_tax) === 0 ? '' : ' *'}`, -invDiscount] : null,
                    shippingCost > 0 ? [`${L.shipping} *`, shippingCost] : null,
                    ...(zeroTax ? [] : isIntra ? [['CGST', cgstTotal], ['SGST', sgstTotal]] : [['IGST', igstTotal]]),
                    !zeroTax ? [L.totalGst, totalGst] : null,
                    roundOff !== 0 ? [L.roundOff, roundOff] : null,
                  ]
                    .filter(Boolean)
                    .map(([label, value]) => (
                      <tr key={label}>
                        <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1 font-bold`}>{label}</td>
                        <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1 text-right tabular-nums`}>{num(value)}</td>
                      </tr>
                    ))}
                  <tr style={fill}>
                    <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1.5 font-bold`}>
                      {L.total} {currency !== 'INR' ? `(${currency})` : `(${currencySymbol('INR').trim()})`}
                    </td>
                    <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1.5 text-right font-bold tabular-nums`}>{num(grandTotal)}</td>
                  </tr>
                  {tdsAmount > 0 && (
                    <tr>
                      <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1 font-bold`}>
                        Less: TDS ({invoice.tds_section ? `${invoice.tds_section} @ ` : ''}{tdsRate}%)
                      </td>
                      <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1 text-right tabular-nums`}>{num(-tdsAmount)}</td>
                    </tr>
                  )}
                  {tcsAmount > 0 && (
                    <tr>
                      <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1 font-bold`}>
                        Add: TCS ({tcsRate}%)
                      </td>
                      <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1 text-right tabular-nums`}>{num(tcsAmount)}</td>
                    </tr>
                  )}
                  {(tdsAmount > 0 || tcsAmount > 0) && (
                    <tr style={fill}>
                      <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1.5 font-bold`}>
                        Net Receivable {currency !== 'INR' ? `(${currency})` : `(${currencySymbol('INR').trim()})`}
                      </td>
                      <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1.5 text-right font-bold tabular-nums`}>{num(netPayable)}</td>
                    </tr>
                  )}
                  {deposit > 0 && (
                    <tr>
                      <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1 font-bold`}>{L.deposit}</td>
                      <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1 text-right tabular-nums`}>{num(-deposit)}</td>
                    </tr>
                  )}
                  {!isQuote && !isChallan && !isPO && paidAmount > 0 && (
                    <tr>
                      <td className={`${vb} ${hb} border-[color:var(--sb)] px-2.5 py-1 font-bold`}>{L.balanceDue}</td>
                      <td className={`${hb} border-[color:var(--sb)] px-2.5 py-1 text-right font-bold tabular-nums`}>{num(invoice.balance_due)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {(invDiscount > 0 && Number(invoice.discount_before_tax) !== 0) || shippingCost > 0 ? (
                <div className="px-2.5 py-1 text-[9px] opacity-70">* included in taxable value</div>
              ) : null}
            </div>
          ) : (
            <div className="col-span-6 sm:col-span-5" />
          )}
        </div>

        {sec.amountInWords && (
          <div className={`${ht} border-[color:var(--sb)] px-2.5 py-1.5`} style={{ fontSize: baseSize }}>
            <span className="font-bold">{L.inWords} :</span> <span>{amountInWordsINR(grandTotal, currency)}</span>
          </div>
        )}

        {sec.notesTerms && invoice.notes && (
          <div className={`${ht} border-[color:var(--sb)] px-2.5 py-1.5 whitespace-pre-line`} style={{ fontSize: baseSize }}>
            <span className="font-bold">{L.remarks} :</span> <span>{invoice.notes}</span>
          </div>
        )}

        {/* TERMS & SIGNATURE */}
        {(sec.notesTerms || sec.signature) && (
          <div className={`grid grid-cols-12 ${ht} border-[color:var(--sb)]`} style={{ fontSize: baseSize }}>
            <div className={`col-span-7 ${vb} border-[color:var(--sb)] ${pad}`}>
              {sec.notesTerms && conditionLines.length > 0 && (
                <>
                  <div className="font-bold mb-1">{L.conditions} :</div>
                  <ul className="space-y-0.5 leading-[1.4]">
                    {conditionLines.map((line, i) => (
                      <li key={i}>• {line}</li>
                    ))}
                  </ul>
                </>
              )}
              {invoice.customer_signed_name && (
                <div className="mt-2 pt-2 border-t border-dashed border-[color:var(--sb)]">
                  <div className="font-bold">{L.acceptedBy}</div>
                  {invoice.customer_signature && <img src={invoice.customer_signature} alt="Customer signature" className="h-10 object-contain" />}
                  <div>{invoice.customer_signed_name} · {dt(invoice.customer_signed_at)}</div>
                </div>
              )}
            </div>
            <div className={`col-span-5 ${pad} flex flex-col justify-between items-center text-center min-h-[104px]`}>
              {sec.signature && (
                <>
                  <div className="font-bold">{L.for} {companyName}</div>
                  {showSignatureImage ? (
                    <div className="w-44 h-14 flex items-center justify-center overflow-hidden my-1">
                      <img src={signature} alt="Authorised signature" className="max-h-full max-w-full object-contain" />
                    </div>
                  ) : (
                    <div className="pt-8" />
                  )}
                  <div>
                    <div className="text-[10.5px] opacity-70">{L.signatory}</div>
                    <div className="font-bold">{signatoryName || companyName}</div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {sec.footer && tagline && (
        <div className="text-center font-bold uppercase tracking-[0.22em] text-[10px] pt-2">{tagline}</div>
      )}
    </div>
  );
}
