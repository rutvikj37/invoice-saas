function fmtTallyDate(dateVal) {
  if (!dateVal) return new Date().toISOString().slice(0, 10).replace(/-/g, '');
  if (dateVal instanceof Date) {
    if (Number.isNaN(dateVal.getTime())) return new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${dateVal.getFullYear()}${String(dateVal.getMonth() + 1).padStart(2, '0')}${String(dateVal.getDate()).padStart(2, '0')}`;
  }
  const s = String(dateVal).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}${iso[2]}${iso[3]}`;
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}${String(parsed.getMonth() + 1).padStart(2, '0')}${String(parsed.getDate()).padStart(2, '0')}`;
  }
  return s.slice(0, 10).replace(/-/g, '');
}

function escapeXml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function gstRegType(gstin) {
  return String(gstin || '').trim() ? 'Regular' : 'Unregistered/Consumer';
}

function salesVoucherXml(s) {
  const isCreditNote = s.doc_type === 'CREDIT_NOTE';
  const vType = isCreditNote ? 'Credit Note' : s.doc_type === 'DEBIT_NOTE' ? 'Debit Note' : 'Sales';
  const total = Number(s.grand_total || 0);
  const tds = Number(s.tds_amount || 0);
  const tcs = Number(s.tcs_amount || 0);
  const netParty = Math.max(0, Number((total + tcs - tds).toFixed(2)));
  const taxable = Number(s.taxable_total || 0);
  const cgst = Number(s.cgst_total || 0);
  const sgst = Number(s.sgst_total || 0);
  const igst = Number(s.igst_total || 0);
  const roundOff = Number(s.round_off || 0);
  const shipping = Number(s.shipping_cost || 0) + Number(s.shipping_tax_amount || 0);

  // Tally Prime sign convention: Credit Note flips party credit vs debit; Sales/Debit Note debits party (-)
  const partySign = isCreditNote ? '' : '-';
  const incomeSign = isCreditNote ? '-' : '';
  const partyDeemedPos = isCreditNote ? 'No' : 'Yes';
  const incomeDeemedPos = isCreditNote ? 'Yes' : 'No';

  const taxEntries = [
    cgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output CGST</LEDGERNAME><ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${incomeSign}${cgst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    sgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output SGST</LEDGERNAME><ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${incomeSign}${sgst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    igst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Output IGST</LEDGERNAME><ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${incomeSign}${igst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    tcs > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>TCS Payable</LEDGERNAME><ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${incomeSign}${tcs.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    tds > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>TDS Receivable</LEDGERNAME><ISDEEMEDPOSITIVE>${partyDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${partySign}${tds.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    shipping > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Freight &amp; Shipping Recovered</LEDGERNAME><ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE><AMOUNT>${incomeSign}${shipping.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    Math.abs(roundOff) >= 0.01
      ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>${roundOff < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${(isCreditNote ? -roundOff : roundOff).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`
      : '',
  ].filter(Boolean);

  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${vType}" ACTION="Create" OBJVIEW="Invoice Voucher View">
          <DATE>${fmtTallyDate(s.invoice_date)}</DATE>
          <EFFECTIVEDATE>${fmtTallyDate(s.invoice_date)}</EFFECTIVEDATE>
          <VOUCHERTYPENAME>${vType}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(s.invoice_number)}</VOUCHERNUMBER>
          ${s.po_number ? `<REFERENCE>${escapeXml(s.po_number)}</REFERENCE>` : ''}
          <PARTYNAME>${escapeXml(s.party_name)}</PARTYNAME>
          <PARTYLEDGERNAME>${escapeXml(s.party_name)}</PARTYLEDGERNAME>
          ${s.party_gstin ? `<PARTYGSTIN>${escapeXml(s.party_gstin)}</PARTYGSTIN>` : ''}
          <GSTREGISTRATIONTYPE>${gstRegType(s.party_gstin)}</GSTREGISTRATIONTYPE>
          ${s.place_of_supply_name ? `<PLACEOFSUPPLY>${escapeXml(s.place_of_supply_name)}</PLACEOFSUPPLY><STATENAME>${escapeXml(s.place_of_supply_name)}</STATENAME>` : ''}
          <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
          <NARRATION>${escapeXml(s.notes || `${vType} ${s.invoice_number}`)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(s.party_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${partyDeemedPos}</ISDEEMEDPOSITIVE>
            <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
            <AMOUNT>${partySign}${netParty.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Sales GST Account</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${incomeDeemedPos}</ISDEEMEDPOSITIVE>
            <AMOUNT>${incomeSign}${taxable.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          ${taxEntries.join('\n          ')}
        </VOUCHER>
      </TALLYMESSAGE>`;
}

function purchaseVoucherXml(p) {
  const total = Number(p.grand_total || 0);
  const tds = Number(p.tds_amount || 0);
  const tcs = Number(p.tcs_amount || 0);
  const netParty = Math.max(0, Number((total + tcs - tds).toFixed(2)));
  const taxable = Number(p.taxable_total || 0);
  const cgst = Number(p.cgst_total || 0);
  const sgst = Number(p.sgst_total || 0);
  const igst = Number(p.igst_total || 0);
  const roundOff = Number(p.round_off || 0);

  const taxEntries = [
    cgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Input CGST</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${cgst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    sgst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Input SGST</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${sgst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    igst > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Input IGST</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${igst.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    tcs > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>TCS Receivable</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${tcs.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    tds > 0 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>TDS Payable</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${tds.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : '',
    Math.abs(roundOff) >= 0.01
      ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>${roundOff > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${(-roundOff).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`
      : '',
  ].filter(Boolean);

  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Purchase" ACTION="Create" OBJVIEW="Invoice Voucher View">
          <DATE>${fmtTallyDate(p.bill_date)}</DATE>
          <EFFECTIVEDATE>${fmtTallyDate(p.bill_date)}</EFFECTIVEDATE>
          <VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(p.bill_number)}</VOUCHERNUMBER>
          <REFERENCE>${escapeXml(p.vendor_invoice_no)}</REFERENCE>
          <PARTYNAME>${escapeXml(p.vendor_name)}</PARTYNAME>
          <PARTYLEDGERNAME>${escapeXml(p.vendor_name)}</PARTYLEDGERNAME>
          ${p.vendor_gstin ? `<PARTYGSTIN>${escapeXml(p.vendor_gstin)}</PARTYGSTIN>` : ''}
          <GSTREGISTRATIONTYPE>${gstRegType(p.vendor_gstin)}</GSTREGISTRATIONTYPE>
          ${p.place_of_supply_name ? `<PLACEOFSUPPLY>${escapeXml(p.place_of_supply_name)}</PLACEOFSUPPLY><STATENAME>${escapeXml(p.place_of_supply_name)}</STATENAME>` : ''}
          <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
          <NARRATION>${escapeXml(p.notes || `Purchase ${p.bill_number} (Vendor Inv ${p.vendor_invoice_no})`)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(p.vendor_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
            <AMOUNT>${netParty.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Purchase GST Account</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${taxable.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          ${taxEntries.join('\n          ')}
        </VOUCHER>
      </TALLYMESSAGE>`;
}

/** Purchase return → Tally "Debit Note": supplier debited, purchases and input GST reversed. */
function purchaseReturnVoucherXml(r) {
  const taxable = Number(r.taxable_total || 0);
  const cgst = Number(r.cgst_total || 0);
  const sgst = Number(r.sgst_total || 0);
  const igst = Number(r.igst_total || 0);
  const roundOff = Number(r.round_off || 0);
  const total = Number(r.grand_total || 0);
  const credit = (ledger, amt) => (amt > 0
    ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${ledger}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`
    : '');
  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Debit Note" ACTION="Create" OBJVIEW="Invoice Voucher View">
          <DATE>${fmtTallyDate(r.return_date)}</DATE>
          <EFFECTIVEDATE>${fmtTallyDate(r.return_date)}</EFFECTIVEDATE>
          <VOUCHERTYPENAME>Debit Note</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(r.return_number)}</VOUCHERNUMBER>
          ${r.vendor_invoice_no ? `<REFERENCE>${escapeXml(r.vendor_invoice_no)}</REFERENCE>` : ''}
          <PARTYNAME>${escapeXml(r.vendor_name)}</PARTYNAME>
          <PARTYLEDGERNAME>${escapeXml(r.vendor_name)}</PARTYLEDGERNAME>
          ${r.vendor_gstin ? `<PARTYGSTIN>${escapeXml(r.vendor_gstin)}</PARTYGSTIN>` : ''}
          <GSTREGISTRATIONTYPE>${gstRegType(r.vendor_gstin)}</GSTREGISTRATIONTYPE>
          <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
          <NARRATION>${escapeXml(`Purchase return ${r.return_number}${r.bill_number ? ` against ${r.bill_number}` : ''}${r.reason ? ` — ${r.reason}` : ''}`)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(r.vendor_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
            <AMOUNT>-${total.toFixed(2)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          ${credit('Purchase GST Account', taxable)}
          ${credit('Input CGST', cgst)}
          ${credit('Input SGST', sgst)}
          ${credit('Input IGST', igst)}
          ${Math.abs(roundOff) >= 0.01 ? `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>${roundOff < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${roundOff.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>` : ''}
        </VOUCHER>
      </TALLYMESSAGE>`;
}

/**
 * Generates Tally Prime XML voucher import envelope for Sales, Credit/Debit Notes, Purchases and Purchase Returns.
 */
export function buildTallyPrimeXml({ company = {}, sales = [], purchases = [], purchaseReturns = [] }) {
  const vouchers = [
    ...(sales || []).map(salesVoucherXml),
    ...(purchases || []).map(purchaseVoucherXml),
    ...(purchaseReturns || []).map(purchaseReturnVoucherXml),
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(company.legal_name || company.name || 'Company')}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${vouchers.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
