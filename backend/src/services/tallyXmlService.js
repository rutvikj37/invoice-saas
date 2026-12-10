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

/** Bill-wise reference so outstanding reports in Tally show each invoice. */
function billRef(name, signedAmount, type = 'New Ref') {
  if (!name) return '';
  return `<BILLALLOCATIONS.LIST><NAME>${escapeXml(name)}</NAME><BILLTYPE>${type}</BILLTYPE><AMOUNT>${signedAmount}</AMOUNT></BILLALLOCATIONS.LIST>`;
}

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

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
            ${billRef(s.invoice_number, `${partySign}${netParty.toFixed(2)}`)}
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
            ${billRef(p.vendor_invoice_no || p.bill_number, netParty.toFixed(2))}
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
            ${r.vendor_invoice_no || r.bill_number ? billRef(r.vendor_invoice_no || r.bill_number, `-${total.toFixed(2)}`, 'Agst Ref') : ''}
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
/** Cash / bank ledger a payment or expense went through. */
function moneyLedger(row) {
  if (row.account_name) return row.account_name;
  return String(row.payment_mode || '').toUpperCase() === 'CASH' ? 'Cash' : 'Bank Account';
}

/** Customer receipt (Receipt voucher) or supplier payment (Payment voucher). */
function paymentVoucherXml(pay) {
  const incoming = pay.direction !== 'OUTGOING';
  const vType = incoming ? 'Receipt' : 'Payment';
  const amt = r2(pay.amount).toFixed(2);
  const bank = moneyLedger(pay);
  const ref = incoming ? pay.invoice_number : pay.vendor_invoice_no || pay.bill_number;
  // Receipt: bank Dr, party Cr.  Payment: party Dr, bank Cr.
  const partyEntry = `<ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(pay.party_name)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${incoming ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE>
            <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
            <AMOUNT>${incoming ? '' : '-'}${amt}</AMOUNT>
            ${billRef(ref || `On Account ${pay.id}`, `${incoming ? '' : '-'}${amt}`, ref ? 'Agst Ref' : 'On Account')}
          </ALLLEDGERENTRIES.LIST>`;
  const bankEntry = `<ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(bank)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${incoming ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
            <AMOUNT>${incoming ? '-' : ''}${amt}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${vType}" ACTION="Create">
          <DATE>${fmtTallyDate(pay.payment_date)}</DATE>
          <VOUCHERTYPENAME>${vType}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${incoming ? 'RCPT' : 'PYMT'}-${pay.id}</VOUCHERNUMBER>
          ${pay.reference_no ? `<REFERENCE>${escapeXml(pay.reference_no)}</REFERENCE>` : ''}
          <PARTYLEDGERNAME>${escapeXml(pay.party_name)}</PARTYLEDGERNAME>
          <NARRATION>${escapeXml(pay.notes || `${vType} via ${pay.payment_mode || ''}${ref ? ` against ${ref}` : ''}`)}</NARRATION>
          ${incoming ? bankEntry + partyEntry : partyEntry + bankEntry}
        </VOUCHER>
      </TALLYMESSAGE>`;
}

/** Expense → Payment voucher: expense head (and input GST when ITC is claimable) Dr, cash / bank Cr. */
function expenseVoucherXml(e) {
  const total = r2(e.total_amount);
  const claim = Number(e.itc_eligible ?? 1) === 1 && !Number(e.reverse_charge || 0);
  const taxes = claim
    ? [['Input CGST', r2(e.cgst_amount)], ['Input SGST', r2(e.sgst_amount)], ['Input IGST', r2(e.igst_amount)]].filter(([, v]) => v > 0)
    : [];
  const head = r2(total - taxes.reduce((a, [, v]) => a + v, 0));
  const dr = (name, v) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${v.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="Payment" ACTION="Create">
          <DATE>${fmtTallyDate(e.expense_date)}</DATE>
          <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
          <VOUCHERNUMBER>EXP-${e.id}</VOUCHERNUMBER>
          <NARRATION>${escapeXml(`${e.category} - ${e.vendor_name}${e.vendor_gstin ? ` (${e.vendor_gstin})` : ''}${e.notes ? `: ${e.notes}` : ''}`)}</NARRATION>
          ${dr(expenseLedger(e.category), head)}
          ${taxes.map(([n, v]) => dr(n, v)).join('\n          ')}
          <ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(moneyLedger(e))}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${total.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`;
}

const expenseLedger = (category) => `${String(category || 'General').trim() || 'General'} Expenses`.replace(/ Expenses Expenses$/i, ' Expenses');

/** Ledger master; no ACTION so Tally's "ignore duplicates / modify" import choice decides for existing ledgers. */
function ledgerXml(name, parent, extra = '') {
  return `
      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <LEDGER NAME="${escapeXml(name)}">
          <NAME.LIST><NAME>${escapeXml(name)}</NAME></NAME.LIST>
          <PARENT>${escapeXml(parent)}</PARENT>
          ${extra}
        </LEDGER>
      </TALLYMESSAGE>`;
}

const gstLedger = (name, head) => ledgerXml(name, 'Duties & Taxes', `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${head}</GSTDUTYHEAD>`);

function partyLedgerXml(p, parent) {
  const gstin = String(p.gstin || '').trim().toUpperCase();
  return ledgerXml(
    p.name,
    parent,
    `<ISBILLWISEON>Yes</ISBILLWISEON>
          ${p.state_name ? `<LEDSTATENAME>${escapeXml(p.state_name)}</LEDSTATENAME><COUNTRYNAME>India</COUNTRYNAME>` : ''}
          <GSTREGISTRATIONTYPE>${gstRegType(gstin)}</GSTREGISTRATIONTYPE>
          ${gstin ? `<PARTYGSTIN>${escapeXml(gstin)}</PARTYGSTIN>` : ''}
          ${p.billing_address ? `<ADDRESS.LIST><ADDRESS>${escapeXml(String(p.billing_address).slice(0, 200))}</ADDRESS></ADDRESS.LIST>` : ''}`
  );
}

/** Every ledger the vouchers use, so Tally never stops with "Ledger does not exist". */
function mastersXml({ sales, purchases, purchaseReturns, payments, expenses, parties, accounts }) {
  const out = [];
  const seen = new Set();
  const add = (name, xml) => {
    const k = String(name || '').trim().toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(xml());
  };
  // Parties: customers under Sundry Debtors, suppliers under Sundry Creditors (a party that is both stays a debtor).
  const byName = new Map((parties || []).map((p) => [String(p.name).toLowerCase(), p]));
  const debtorNames = new Set([...sales.map((s) => s.party_name), ...payments.filter((p) => p.direction !== 'OUTGOING').map((p) => p.party_name)]);
  const creditorNames = new Set([...purchases.map((p) => p.vendor_name), ...purchaseReturns.map((r) => r.vendor_name), ...payments.filter((p) => p.direction === 'OUTGOING').map((p) => p.party_name)]);
  for (const n of debtorNames) add(n, () => partyLedgerXml(byName.get(String(n).toLowerCase()) || { name: n }, 'Sundry Debtors'));
  for (const n of creditorNames) add(n, () => partyLedgerXml(byName.get(String(n).toLowerCase()) || { name: n }, 'Sundry Creditors'));

  add('Sales GST Account', () => ledgerXml('Sales GST Account', 'Sales Accounts'));
  add('Purchase GST Account', () => ledgerXml('Purchase GST Account', 'Purchase Accounts'));
  for (const [n, h] of [['Output CGST', 'Central Tax'], ['Output SGST', 'State Tax'], ['Output IGST', 'Integrated Tax'], ['Input CGST', 'Central Tax'], ['Input SGST', 'State Tax'], ['Input IGST', 'Integrated Tax']]) {
    add(n, () => gstLedger(n, h));
  }
  add('TCS Payable', () => ledgerXml('TCS Payable', 'Duties & Taxes'));
  add('TDS Payable', () => ledgerXml('TDS Payable', 'Duties & Taxes'));
  add('TCS Receivable', () => ledgerXml('TCS Receivable', 'Current Assets'));
  add('TDS Receivable', () => ledgerXml('TDS Receivable', 'Current Assets'));
  add('Freight & Shipping Recovered', () => ledgerXml('Freight & Shipping Recovered', 'Indirect Incomes'));
  add('Round Off', () => ledgerXml('Round Off', 'Indirect Expenses'));
  for (const a of accounts || []) {
    add(a.name, () => ledgerXml(a.name, String(a.kind).toUpperCase() === 'CASH' ? 'Cash-in-Hand' : 'Bank Accounts', a.account_no ? `<BANKDETAILS>${escapeXml(a.account_no)}</BANKDETAILS>` : ''));
  }
  for (const row of [...payments, ...expenses]) {
    const n = moneyLedger(row);
    add(n, () => ledgerXml(n, n === 'Cash' ? 'Cash-in-Hand' : 'Bank Accounts'));
  }
  for (const e of expenses) add(expenseLedger(e.category), () => ledgerXml(expenseLedger(e.category), 'Indirect Expenses'));
  return out;
}

export function buildTallyPrimeXml({ company = {}, sales = [], purchases = [], purchaseReturns = [], payments = [], expenses = [], parties = [], accounts = [], part = 'all' }) {
  sales = sales || [];
  purchases = purchases || [];
  purchaseReturns = purchaseReturns || [];
  payments = payments || [];
  expenses = expenses || [];
  const masters = part !== 'vouchers' ? mastersXml({ sales, purchases, purchaseReturns, payments, expenses, parties, accounts }) : [];
  const vouchers = part === 'masters' ? [] : [
    ...sales.map(salesVoucherXml),
    ...purchases.map(purchaseVoucherXml),
    ...purchaseReturns.map(purchaseReturnVoucherXml),
    ...payments.map(paymentVoucherXml),
    ...expenses.map(expenseVoucherXml),
  ];

  // No SVCURRENTCOMPANY: the file imports into whichever company is open in Tally
  // (a company name that differs by one letter would make Tally reject the whole file).
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${escapeXml(company.legal_name || company.name || 'Company')}: ${masters.length} ledgers, ${vouchers.length} vouchers. Tally Prime: Import > Masters, then Import > Transactions (or both at once from Data). -->
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>${part === 'masters' ? 'All Masters' : 'Vouchers'}</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>${masters.join('\n')}${vouchers.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
