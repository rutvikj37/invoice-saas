import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEinvoiceIrnJson, buildBulkEinvoiceIrnJson } from '../src/services/einvoiceService.js';
import { buildTallyPrimeXml } from '../src/services/tallyXmlService.js';

test('buildEinvoiceIrnJson generates valid NIC v1.1 schema for B2B and Credit Note invoices', () => {
  const company = {
    legal_name: 'TechX Solutions Pvt Ltd',
    gstin: '27AABCT1234F1Z5',
    state_code: '27',
    state_name: 'Maharashtra',
    address: 'Plot 14 MIDC',
    city: 'Mumbai',
    pincode: '400093',
  };
  const invoice = {
    doc_type: 'TAX_INVOICE',
    invoice_number: 'INV-2026-001',
    invoice_date: new Date('2026-12-03T00:00:00.000Z'),
    party_name: 'Acme Traders',
    party_gstin: '29AABCA1111B1Z2',
    place_of_supply_code: '29',
    place_of_supply_name: 'Karnataka',
    taxable_total: 10000,
    cgst_total: 0,
    sgst_total: 0,
    igst_total: 1800,
    round_off: 0,
    grand_total: 11800,
  };
  const items = [
    {
      item_name: 'Cloud License',
      line_type: 'SERVICE',
      hsn_sac: '998314',
      qty: 1,
      unit: 'NOS',
      rate: 10000,
      gst_rate: 18,
      taxable_amount: 10000,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 1800,
      line_total: 11800,
    },
  ];

  const payload = buildEinvoiceIrnJson({ company, invoice, items });
  assert.equal(payload.Version, '1.1');
  assert.equal(payload.TranDtls.SupTyp, 'B2B');
  assert.equal(payload.DocDtls.Typ, 'INV');
  assert.equal(payload.DocDtls.Dt, '03/12/2026');
  assert.equal(payload.SellerDtls.Gstin, '27AABCT1234F1Z5');
  assert.equal(payload.SellerDtls.Addr2, '');
  assert.equal(payload.BuyerDtls.Gstin, '29AABCA1111B1Z2');
  assert.equal(payload.BuyerDtls.Pos, '29');
  assert.equal(payload.ItemList[0].IsServc, 'Y');
  assert.equal(payload.ItemList[0].HsnCd, '998314');
  assert.equal(payload.ValDtls.AssVal, 10000);
  assert.equal(payload.ValDtls.IgstVal, 1800);
  assert.equal(payload.ValDtls.TotInvVal, 11800);

  const bulk = buildBulkEinvoiceIrnJson({
    company,
    entries: [{ invoice: { ...invoice, doc_type: 'CREDIT_NOTE' }, items }],
  });
  assert.equal(bulk.length, 1);
  assert.equal(bulk[0].DocDtls.Typ, 'CRN');
});

test('buildTallyPrimeXml emits balanced Tally Prime voucher XML with GSTIN and round-off ledgers', () => {
  const xml = buildTallyPrimeXml({
    company: { legal_name: 'TechX Solutions Pvt Ltd' },
    sales: [
      {
        doc_type: 'TAX_INVOICE',
        invoice_number: 'INV-101',
        invoice_date: '2026-12-03',
        party_name: 'Acme & Co',
        party_gstin: '27AABCA1111B1Z2',
        place_of_supply_name: 'Maharashtra',
        taxable_total: 1000,
        cgst_total: 90,
        sgst_total: 90,
        igst_total: 0,
        round_off: 0.4,
        grand_total: 1180.4,
      },
    ],
    purchases: [
      {
        bill_number: 'PUR-12',
        vendor_invoice_no: 'V-991',
        bill_date: '2026-12-02',
        vendor_name: 'Supplier Ltd',
        vendor_gstin: '29AABCS9999K1Z1',
        place_of_supply_name: 'Karnataka',
        taxable_total: 500,
        cgst_total: 0,
        sgst_total: 0,
        igst_total: 90,
        round_off: 0,
        grand_total: 590,
      },
    ],
  });

  assert.ok(xml.includes('<ENVELOPE>'));
  assert.ok(xml.includes('TechX Solutions Pvt Ltd'));
  assert.ok(xml.includes('<LEDGER NAME="Acme &amp; Co">'), 'party ledger master is created');
  assert.ok(xml.includes('<PARENT>Sundry Debtors</PARENT>'));
  assert.ok(xml.includes('<GSTDUTYHEAD>Integrated Tax</GSTDUTYHEAD>'));
  assert.ok(xml.includes('<BILLTYPE>New Ref</BILLTYPE>'));
  assert.ok(xml.includes('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>'));
  assert.ok(xml.includes('<PARTYGSTIN>27AABCA1111B1Z2</PARTYGSTIN>'));
  assert.ok(xml.includes('<LEDGERNAME>Acme &amp; Co</LEDGERNAME>'));
  assert.ok(xml.includes('<LEDGERNAME>Round Off</LEDGERNAME>'));
  assert.ok(xml.includes('<VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>'));
  assert.ok(xml.includes('<LEDGERNAME>Input IGST</LEDGERNAME>'));
});

test('buildTallyPrimeXml balances TDS and TCS ledgers against net party amount', () => {
  const xml = buildTallyPrimeXml({
    company: { legal_name: 'TechX Solutions Pvt Ltd' },
    sales: [
      {
        doc_type: 'TAX_INVOICE',
        invoice_number: 'INV-202',
        invoice_date: '2026-12-03',
        party_name: 'Client Ltd',
        taxable_total: 10000,
        cgst_total: 900,
        sgst_total: 900,
        igst_total: 0,
        round_off: 0,
        grand_total: 11800,
        tds_amount: 1000,
        tcs_amount: 118,
      },
    ],
    purchases: [
      {
        bill_number: 'PUR-99',
        vendor_invoice_no: 'V-77',
        bill_date: '2026-12-03',
        vendor_name: 'Vendor Corp',
        taxable_total: 5000,
        cgst_total: 0,
        sgst_total: 0,
        igst_total: 900,
        round_off: 0,
        grand_total: 5900,
        tds_amount: 500,
        tcs_amount: 0,
      },
    ],
  });
  assert.ok(xml.includes('<LEDGERNAME>TDS Receivable</LEDGERNAME>'));
  assert.ok(xml.includes('<LEDGERNAME>TCS Payable</LEDGERNAME>'));
  assert.ok(xml.includes('-10918.00'));
  assert.ok(xml.includes('<LEDGERNAME>TDS Payable</LEDGERNAME>'));
  assert.ok(xml.includes('<AMOUNT>5400.00</AMOUNT>'));
});

/** Sum of ledger amounts in each voucher (bill allocations excluded) must be zero. */
function voucherSums(xml) {
  return [...xml.matchAll(/<VOUCHER [\s\S]*?<\/VOUCHER>/g)].map((m) => {
    const body = m[0].replace(/<BILLALLOCATIONS\.LIST>[\s\S]*?<\/BILLALLOCATIONS\.LIST>/g, '');
    const amts = [...body.matchAll(/<ALLLEDGERENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((a) => Number(a[1]));
    return Math.round(amts.reduce((x, y) => x + y, 0) * 100) / 100;
  });
}

test('buildTallyPrimeXml adds receipts, payments and expenses as balanced vouchers with their ledgers', () => {
  const xml = buildTallyPrimeXml({
    company: { name: 'TechX' },
    sales: [{ doc_type: 'TAX_INVOICE', invoice_number: 'INV-1', invoice_date: '2026-12-01', party_name: 'Client Ltd', taxable_total: 1000, cgst_total: 90, sgst_total: 90, igst_total: 0, round_off: 0, grand_total: 1180 }],
    payments: [
      { id: 7, direction: 'INCOMING', party_name: 'Client Ltd', payment_date: '2026-12-05', amount: 1180, payment_mode: 'UPI', invoice_number: 'INV-1', account_name: 'HDFC Current' },
      { id: 8, direction: 'OUTGOING', party_name: 'Steel Co', payment_date: '2026-12-06', amount: 500, payment_mode: 'CASH' },
    ],
    expenses: [
      { id: 3, category: 'Rent', vendor_name: 'Landlord', expense_date: '2026-12-02', taxable_amount: 10000, cgst_amount: 900, sgst_amount: 900, igst_amount: 0, total_amount: 11800, payment_mode: 'NEFT_RTGS', itc_eligible: 1 },
      { id: 4, category: 'Food', vendor_name: 'Cafe', expense_date: '2026-12-02', taxable_amount: 100, cgst_amount: 2.5, sgst_amount: 2.5, igst_amount: 0, total_amount: 105, payment_mode: 'CASH', itc_eligible: 0 },
    ],
    accounts: [{ name: 'HDFC Current', kind: 'BANK' }],
  });
  assert.deepEqual(voucherSums(xml), [0, 0, 0, 0, 0]);
  assert.ok(xml.includes('<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>'));
  assert.ok(xml.includes('<BILLTYPE>Agst Ref</BILLTYPE>'));
  assert.ok(xml.includes('<LEDGER NAME="HDFC Current">'));
  assert.ok(xml.includes('<LEDGER NAME="Rent Expenses">'));
  assert.ok(xml.includes('<LEDGER NAME="Steel Co">') && xml.includes('<PARENT>Sundry Creditors</PARENT>'));
  assert.ok(xml.includes('<LEDGER NAME="Cash">'));
  assert.ok(!xml.includes('SVCURRENTCOMPANY'));
  // Food expense without ITC books the whole 105 to the expense head.
  assert.ok(xml.includes('<LEDGERNAME>Food Expenses</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-105.00</AMOUNT>'));
  const mastersOnly = buildTallyPrimeXml({ sales: [{ party_name: 'A', invoice_number: '1', grand_total: 1 }], part: 'masters' });
  assert.ok(mastersOnly.includes('<REPORTNAME>All Masters</REPORTNAME>') && !mastersOnly.includes('<VOUCHER '));
});
