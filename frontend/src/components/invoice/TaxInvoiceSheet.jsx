import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { amountInWordsINR, formatDateSlash, formatNumberIN, INDIAN_STATES } from '../../utils/format.js';

function getDocTitle(docType) {
  switch (String(docType || 'TAX_INVOICE').toUpperCase()) {
    case 'QUOTATION':
      return 'Quotation';
    case 'DELIVERY_CHALLAN':
      return 'Delivery Challan';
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

function getStateLabel(code, fallbackName) {
  if (fallbackName) return fallbackName;
  const padded = String(code || '').padStart(2, '0');
  return INDIAN_STATES.find((s) => s.code === padded)?.name || '';
}

function KVRow({ label, value, boldValue = false }) {
  return (
    <div className="grid grid-cols-[108px_10px_1fr] items-baseline leading-[1.45]">
      <span className="font-semibold text-black">{label}</span>
      <span className="text-center text-black">:</span>
      <span className={boldValue ? 'font-semibold text-black break-words' : 'text-black break-words'}>
        {value || ''}
      </span>
    </div>
  );
}

/**
 * Print-ready Indian GST B2B Boxed Tax Invoice Sheet matching the classic red-accent boxed layout.
 */
export function TaxInvoiceSheet({
  company = {},
  invoice = {},
  items = [],
  compact = false,
}) {
  const companyName = invoice.company_name || company.legal_name || 'YOUR COMPANY';
  const companyAddress = invoice.company_address ?? company.address ?? '';
  const companyPincode = invoice.company_pincode ?? company.pincode ?? '';
  const companyEmail = invoice.company_email ?? company.email ?? '';
  const companyPhone = invoice.company_phone ?? company.phone ?? '';
  const companyGstin = (invoice.company_gstin ?? company.gstin ?? '').toUpperCase();
  const companyPan = companyGstin.length >= 12 ? companyGstin.slice(2, 12) : '';
  const companyStateCode = String(invoice.company_state_code ?? company.state_code ?? '27').padStart(2, '0');
  const companyStateName = getStateLabel(companyStateCode, invoice.company_state_name ?? company.state_name);
  const logoUrl = invoice.logo_url ?? company.logo_url ?? '';

  const bankHolder = companyName.toUpperCase();
  const bankName = invoice.bank_name ?? company.bank_name ?? '';
  const bankBranch = invoice.bank_branch ?? company.bank_branch ?? '';
  const bankAcc = invoice.bank_account_no ?? company.bank_account_no ?? '';
  const bankIfsc = invoice.bank_ifsc ?? company.bank_ifsc ?? '';
  const bankAccType = invoice.bank_account_type ?? company.bank_account_type ?? '';
  const upiId = invoice.upi_id ?? company.upi_id ?? '';
  const tagline = invoice.tagline ?? company.tagline ?? 'TECHNOLOGY SOLUTIONS THAT DELIVER';

  const paymentTerms = invoice.default_payment_terms ?? company.default_payment_terms ?? 'Net 15';
  const partyStateCode = invoice.party_state_code ? String(invoice.party_state_code).padStart(2, '0') : '';
  const partyStateName = getStateLabel(partyStateCode, invoice.party_state_name);
  const posName = invoice.place_of_supply_name || getStateLabel(invoice.place_of_supply_code);

  const isIntra = invoice.supply_type === 'INTRA_STATE';
  const taxableTotal = Number(invoice.taxable_total || 0);
  const cgstTotal = Number(invoice.cgst_total || 0);
  const sgstTotal = Number(invoice.sgst_total || 0);
  const igstTotal = Number(invoice.igst_total || 0);
  const totalGst = cgstTotal + sgstTotal + igstTotal;
  const roundOff = Number(invoice.round_off || 0);
  const grandTotal = Number(invoice.grand_total || 0);

  const isQuote = String(invoice.doc_type || '').toUpperCase() === 'QUOTATION';
  const isChallan = String(invoice.doc_type || '').toUpperCase() === 'DELIVERY_CHALLAN';
  const payableAmount = Number(invoice.balance_due ?? grandTotal ?? 0);
  const [upiQrSrc, setUpiQrSrc] = useState('');

  useEffect(() => {
    const cleanUpi = String(upiId || '').trim();
    if (!cleanUpi || !cleanUpi.includes('@')) {
      setUpiQrSrc('');
      return;
    }
    const params = new URLSearchParams({
      pa: cleanUpi,
      pn: companyName.slice(0, 40),
      cu: 'INR',
      tn: String(invoice.invoice_number || 'Invoice Payment').slice(0, 50),
    });
    if (payableAmount > 0 && !isQuote && !isChallan) {
      params.set('am', payableAmount.toFixed(2));
    }
    const upiUri = `upi://pay?${params.toString()}`;
    let cancelled = false;
    QRCode.toDataURL(upiUri, {
      width: 140,
      margin: 1,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setUpiQrSrc(url);
      })
      .catch(() => {
        if (!cancelled) setUpiQrSrc('');
      });
    return () => {
      cancelled = true;
    };
  }, [upiId, companyName, invoice.invoice_number, payableAmount, isQuote, isChallan]);
  const configuredTermsText = isQuote
    ? (invoice.quotation_terms ?? company.quotation_terms ?? '')
    : (invoice.invoice_terms ?? company.invoice_terms ?? '');
  const defaultTerms = [
    'Prices are as per the quotation / agreed commercial terms.',
    'GST will be charged extra as applicable.',
    'Software license / service access is subject to payment clearance.',
    'Support and AMC (if any) are as per the signed agreement.',
    `Subject to ${companyStateName || 'local'} jurisdiction only.`,
  ];
  const rawTermsSource = invoice.terms || configuredTermsText;
  const conditionLines = String(rawTermsSource || '')
    .split('\n')
    .map((l) => l.trim().replace(/^[•\-*]\s*/, ''))
    .filter(Boolean);
  const displayConditions = conditionLines.length ? conditionLines : defaultTerms;

  const baseText = compact ? 'text-[10px]' : 'text-[11.5px]';
  const tableText = compact ? 'text-[9.5px]' : 'text-[11px]';
  const pad = compact ? 'p-2' : 'p-2.5';

  return (
    <div className="tax-invoice-sheet bg-white text-black font-sans">
      <div className="border border-black bg-white">
        {/* TOP HEADER: Company Details + Logo & Document Title */}
        <div className="grid grid-cols-12">
          <div className={`col-span-7 border-r border-black ${pad} flex flex-col justify-between gap-1`}>
            <div>
              <h2 className={`${compact ? 'text-[13px]' : 'text-[15px]'} font-bold uppercase tracking-wide text-[#B91C1C]`}>
                {companyName}
              </h2>
              {companyAddress && (
                <p className={`${baseText} text-black leading-[1.35] mt-0.5`}>
                  {companyAddress}
                  {companyPincode ? ` - ${companyPincode}` : ''}
                </p>
              )}
              {companyEmail && (
                <div className={`${baseText} text-black`}>Email - {companyEmail}</div>
              )}
              {companyPhone && (
                <div className={`${baseText} text-black`}>Phone - {companyPhone}</div>
              )}
            </div>
            {(companyPan || companyGstin) && (
              <div className={`${baseText} font-bold text-black pt-1`}>
                {companyPan ? `PAN - ${companyPan}` : ''}
                {companyPan && companyGstin ? ' & ' : ''}
                {companyGstin ? `GST - ${companyGstin}` : ''}
              </div>
            )}
          </div>

          <div className={`col-span-5 ${pad} flex flex-col items-center justify-center text-center gap-2`}>
            {logoUrl ? (
              <img src={logoUrl} alt={companyName} className="max-h-14 max-w-[140px] object-contain" />
            ) : (
              <div className="px-3 py-2 bg-[#FAF4F4] border border-neutral-200 flex flex-col items-center justify-center rounded-sm">
                <svg className="w-8 h-8" viewBox="0 0 40 40" fill="none" aria-hidden="true">
                  <circle cx="20" cy="18" r="11" stroke="#111827" strokeWidth="2.5" strokeDasharray="52 16" />
                  <path d="M20 7v11M14 14l6-7 6 7" stroke="#B91C1C" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-[9px] font-bold tracking-wider uppercase text-black mt-0.5">
                  {companyName.split(' ')[0]}
                </span>
              </div>
            )}
            <div className={`${compact ? 'text-[15px]' : 'text-[19px]'} font-bold text-black leading-tight`}>
              {getDocTitle(invoice.doc_type)}
            </div>
          </div>
        </div>

        {/* METADATA ROW: Invoice Info & Contact Info */}
        <div className={`grid grid-cols-12 border-t border-black ${baseText}`}>
          <div className={`col-span-6 border-r border-black ${pad} flex flex-col gap-0.5`}>
            <KVRow label="Invoice No." value={invoice.invoice_number} />
            <KVRow label="Invoice Date" value={formatDateSlash(invoice.invoice_date)} />
            <KVRow label="State" value={companyStateName} />
            <KVRow label="State Code" value={companyStateCode} />
            <KVRow
              label="Place of Supply"
              value={posName ? `${posName}${invoice.place_of_supply_code ? ` (${invoice.place_of_supply_code})` : ''}` : ''}
            />
          </div>
          <div className={`col-span-6 ${pad} flex flex-col gap-0.5`}>
            <KVRow label="Due Date" value={formatDateSlash(invoice.due_date || invoice.invoice_date)} />
            <KVRow label="Contact Person" value={invoice.created_by_name || 'Admin'} />
            <KVRow label="Phone No" value={companyPhone} />
            <KVRow label="Email" value={companyEmail} />
          </div>
        </div>

        {/* CUSTOMER SECTION HEADER BAND */}
        <div className={`border-t border-black bg-[#FAF0F0] px-2.5 py-1 font-bold ${baseText} text-black`}>
          Details of Customer :
        </div>

        {/* CUSTOMER DETAILS SPLIT ROW */}
        <div className={`grid grid-cols-12 border-t border-black ${baseText}`}>
          <div className={`col-span-7 border-r border-black ${pad} flex flex-col gap-0.5`}>
            <KVRow label="Name" value={invoice.party_name} />
            <KVRow label="Address" value={invoice.party_address} />
            <KVRow label="State" value={partyStateName} />
            <KVRow label="State Code" value={partyStateCode} />
            <KVRow label="GST No." value={invoice.party_gstin || 'Unregistered'} />
          </div>
          <div className={`col-span-5 ${pad} flex flex-col gap-0.5`}>
            <KVRow label="Customer Code" value={invoice.party_id ? `CUST-${String(invoice.party_id).padStart(4, '0')}` : ''} />
            <KVRow label="Contact Person" value={invoice.party_contact_person || invoice.party_email || invoice.party_phone || ''} />
            <KVRow label="Payment Terms" value={paymentTerms} />
          </div>
        </div>

        {/* LINE ITEMS TABLE */}
        <div className="overflow-x-auto border-t border-black">
          <table className={`w-full border-collapse ${tableText} text-black`}>
            <thead>
              <tr className="bg-[#FAF0F0]">
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold w-8">
                  Sr<br />No.
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold whitespace-nowrap">
                  Item Code
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-2 py-1.5 text-center font-bold min-w-[140px]">
                  Item / Service Description
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold">
                  HSN /<br />SAC
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold">
                  Qty
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold">
                  UOM
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold whitespace-nowrap">
                  Unit Price
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold">
                  Disc
                </th>
                <th rowSpan={2} className="border-r border-b border-black px-1.5 py-1.5 text-center font-bold whitespace-nowrap">
                  Price Af Disc
                </th>
                {isIntra ? (
                  <>
                    <th colSpan={2} className="border-r border-b border-black px-1.5 py-1 text-center font-bold">
                      CGST
                    </th>
                    <th colSpan={2} className="border-r border-b border-black px-1.5 py-1 text-center font-bold">
                      SGST
                    </th>
                  </>
                ) : (
                  <th colSpan={2} className="border-r border-b border-black px-1.5 py-1 text-center font-bold">
                    IGST
                  </th>
                )}
                <th rowSpan={2} className="border-b border-black px-1.5 py-1.5 text-center font-bold whitespace-nowrap">
                  Total Amount
                </th>
              </tr>
              <tr className="bg-[#FAF0F0]">
                {isIntra ? (
                  <>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Rate</th>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Amt.</th>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Rate</th>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Amt.</th>
                  </>
                ) : (
                  <>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Rate</th>
                    <th className="border-r border-b border-black px-1 py-1 text-center font-bold">Amt.</th>
                  </>
                )}
              </tr>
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

                return (
                  <tr key={it.id || idx} className="align-top">
                    <td className="border-r border-b border-black px-1.5 py-2 text-center tabular-nums">{idx + 1}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 font-mono whitespace-nowrap">{code}</td>
                    <td className="border-r border-b border-black px-2 py-2">{it.item_name || it.itemName || '—'}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-center tabular-nums">{it.hsn_sac || it.hsnSac || '—'}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{qty}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-center">{it.unit || 'Nos'}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(rate)}</td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-center tabular-nums">
                      {discPct > 0 ? `${discPct}%` : '-'}
                    </td>
                    <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(taxable)}</td>
                    {isIntra ? (
                      <>
                        <td className="border-r border-b border-black px-1 py-2 text-center tabular-nums">{cgstRate}%</td>
                        <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(cgstAmt)}</td>
                        <td className="border-r border-b border-black px-1 py-2 text-center tabular-nums">{sgstRate}%</td>
                        <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(sgstAmt)}</td>
                      </>
                    ) : (
                      <>
                        <td className="border-r border-b border-black px-1 py-2 text-center tabular-nums">{igstRate}%</td>
                        <td className="border-r border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(igstAmt)}</td>
                      </>
                    )}
                    <td className="border-b border-black px-1.5 py-2 text-right tabular-nums">{formatNumberIN(lineTotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* BANK DETAILS + TOTALS BREAKDOWN */}
        <div className={`grid grid-cols-12 ${baseText}`}>
          <div className={`col-span-6 sm:col-span-7 border-r border-black ${pad} flex items-start justify-between gap-3`}>
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="font-bold text-black mb-0.5">Bank Details</div>
              <div>A/C Holder : {bankHolder}</div>
              {bankName && <div>Bank : {bankName}</div>}
              {bankBranch && <div>Branch : {bankBranch}</div>}
              {bankAcc && <div>A/C No. : <span className="font-mono">{bankAcc}</span></div>}
              {bankIfsc && <div>IFSC : <span className="font-mono">{bankIfsc}</span></div>}
              {bankAccType && <div>A/C Type : {bankAccType}</div>}
              {upiId && <div>UPI ID : {upiId}</div>}
              {!bankName && !bankAcc && !upiId && (
                <div className="text-neutral-600">Configure Bank / UPI details in Company settings.</div>
              )}
            </div>
            {upiQrSrc && (
              <div className="shrink-0 flex flex-col items-center border border-black p-1 bg-white">
                <img
                  src={upiQrSrc}
                  alt={`UPI QR ${upiId}`}
                  className={compact ? 'w-14 h-14' : 'w-20 h-20'}
                />
                <span className="text-[8.5px] font-bold uppercase tracking-wide text-black mt-0.5">
                  Scan to Pay
                </span>
              </div>
            )}
          </div>

          <div className="col-span-6 sm:col-span-5 flex flex-col">
            <table className="w-full border-collapse h-full">
              <tbody>
                <tr>
                  <td className="border-r border-b border-black px-2.5 py-1 font-bold">Sub Total</td>
                  <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(taxableTotal)}</td>
                </tr>
                {isIntra ? (
                  <>
                    <tr>
                      <td className="border-r border-b border-black px-2.5 py-1 font-bold">Add : CGST</td>
                      <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(cgstTotal)}</td>
                    </tr>
                    <tr>
                      <td className="border-r border-b border-black px-2.5 py-1 font-bold">Add : SGST</td>
                      <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(sgstTotal)}</td>
                    </tr>
                  </>
                ) : (
                  <tr>
                    <td className="border-r border-b border-black px-2.5 py-1 font-bold">Add : IGST</td>
                    <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(igstTotal)}</td>
                  </tr>
                )}
                <tr>
                  <td className="border-r border-b border-black px-2.5 py-1 font-bold">Total GST</td>
                  <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(totalGst)}</td>
                </tr>
                {roundOff !== 0 && (
                  <tr>
                    <td className="border-r border-b border-black px-2.5 py-1 font-bold">Round Off</td>
                    <td className="border-b border-black px-2.5 py-1 text-right tabular-nums">{formatNumberIN(roundOff)}</td>
                  </tr>
                )}
                <tr className="bg-[#FAF0F0]">
                  <td className="border-r border-b border-black px-2.5 py-1.5 font-bold">Total</td>
                  <td className="border-b border-black px-2.5 py-1.5 text-right font-bold tabular-nums">
                    {formatNumberIN(grandTotal)}
                  </td>
                </tr>
                <tr>
                  <td className="border-r border-black px-2.5 py-2">&nbsp;</td>
                  <td className="px-2.5 py-2">&nbsp;</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* AMOUNT IN WORDS */}
        <div className={`border-t border-black px-2.5 py-1.5 ${baseText}`}>
          <span className="font-bold">Amount in Words :</span>{' '}
          <span>{amountInWordsINR(grandTotal)}</span>
        </div>

        {/* REMARKS */}
        <div className={`border-t border-black px-2.5 py-1.5 ${baseText}`}>
          <span className="font-bold">Remarks :</span>{' '}
          <span>{invoice.notes || ''}</span>
        </div>

        {/* FOOTER: GENERAL CONDITIONS & AUTHORISED SIGNATORY */}
        <div className={`grid grid-cols-12 border-t border-black ${baseText}`}>
          <div className={`col-span-7 border-r border-black ${pad}`}>
            <div className="font-bold mb-1">General Conditions :</div>
            <ul className="space-y-0.5 leading-[1.4]">
              {displayConditions.map((line, i) => (
                <li key={i}>• {line}</li>
              ))}
            </ul>
          </div>
          <div className={`col-span-5 ${pad} flex flex-col justify-between items-center text-center min-h-[104px]`}>
            <div className="font-bold">For {companyName}</div>
            <div className="pt-8">
              <div className="text-[10.5px] text-neutral-500">Authorised Signatory</div>
              <div className="font-bold text-black">{companyName}</div>
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM TAGLINE BELOW OUTER FRAME */}
      {tagline && (
        <div className="text-center font-bold uppercase tracking-[0.22em] text-[10px] text-black pt-2">
          {tagline}
        </div>
      )}
    </div>
  );
}
