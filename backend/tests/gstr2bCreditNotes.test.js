import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGstr2bJsonObject, reconcileGstr2bWithPurchases } from '../src/services/gstr2bService.js';
import { buildGstr1Json } from '../src/services/gstr1Service.js';
import { renderInvoicePdf } from '../src/services/pdfService.js';

const G = '27AAACS1234A1Z5';

test('2B JSON credit notes (CDNR) are parsed as CREDIT_NOTE rows', () => {
  const rows = parseGstr2bJsonObject({
    data: { docdata: {
      b2b: [{ ctin: G, trdnm: 'Steel Supply', inv: [{ inum: 'SSC-991', dt: '05-04-2025', val: 17700, items: [{ txval: 15000, cgst: 1350, sgst: 1350 }] }] }],
      cdnr: [{ ctin: G, trdnm: 'Steel Supply', nt: [{ ntnum: 'CN-12', typ: 'C', dt: '10-04-2025', val: 1770, items: [{ txval: 1500, cgst: 135, sgst: 135 }] }] }],
    } },
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].docKind, 'CREDIT_NOTE');
  assert.equal(rows[1].invoiceNumber, 'CN-12');
});

test('credit notes match purchase returns and reduce ITC on both sides', () => {
  const twoB = [
    { docKind: 'INVOICE', gstin: G, invoiceNumber: 'SSC-991', invoiceDate: '2025-04-05', taxable: 15000, cgst: 1350, sgst: 1350, igst: 0, grandTotal: 17700 },
    { docKind: 'CREDIT_NOTE', gstin: G, invoiceNumber: 'CN-12', invoiceDate: '2025-04-10', taxable: 1500, cgst: 135, sgst: 135, igst: 0, grandTotal: 1770 },
    { docKind: 'CREDIT_NOTE', gstin: G, invoiceNumber: 'CN-13', invoiceDate: '2025-04-20', taxable: 100, cgst: 9, sgst: 9, igst: 0, grandTotal: 118 },
  ];
  const bills = [{ id: 1, vendor_gstin: G, vendor_invoice_no: 'SSC-991', bill_date: '2025-04-05', taxable_total: 15000, cgst_total: 1350, sgst_total: 1350, igst_total: 0, grand_total: 17700 }];
  const returns = [
    { id: 7, vendor_gstin: G, return_number: 'PR-0001', return_date: '2025-04-09', taxable_total: 1500, cgst_total: 135, sgst_total: 135, igst_total: 0, grand_total: 1770 },
    { id: 8, vendor_gstin: G, return_number: 'PR-0002', return_date: '2025-04-25', taxable_total: 400, cgst_total: 36, sgst_total: 36, igst_total: 0, grand_total: 472 },
  ];
  const out = reconcileGstr2bWithPurchases(twoB, bills, { purchaseReturns: returns });
  const cn = out.rows.filter((r) => r.docKind === 'CREDIT_NOTE');
  assert.equal(cn.find((r) => r.invoiceNumber === 'CN-12').status, 'MATCHED');
  assert.equal(cn.find((r) => r.invoiceNumber === 'CN-12').bookBillNumber, 'PR-0001');
  assert.equal(cn.find((r) => r.invoiceNumber === 'CN-13').status, 'MISSING_IN_BOOKS');
  assert.equal(cn.find((r) => r.bookBillNumber === 'PR-0002').status, 'MISSING_IN_2B');
  assert.equal(out.summary.itcIn2b, 2700 - 270 - 18);
  assert.equal(out.summary.itcInBooks, 2700 - 270 - 72);
  assert.equal(out.summary.matchedCount, 2);
});

test('GSTR-1 reports cess per rate row', () => {
  const inv = { id: 1, doc_type: 'TAX_INVOICE', status: 'FINALIZED', invoice_number: 'SI/1', invoice_date: '2025-04-12', party_gstin: '27AAAAA0000A1Z5', supply_type: 'INTRA_STATE', place_of_supply_code: '27', grand_total: 610, cess_total: 10 };
  const lines = [{ invoice_id: 1, gst_rate: 18, taxable_amount: 500, cgst_amount: 45, sgst_amount: 45, igst_amount: 0, qty: 1, hsn_sac: '7326', item_name: 'x', unit: 'NOS' }];
  const json = buildGstr1Json({ gstin: '27ABCDE1234F1Z5', fp: '042025', invoices: [inv], items: lines });
  assert.equal(json.b2b[0].inv[0].itms[0].itm_det.csamt, 10);
});

test('Hindi document PDF embeds a Devanagari font and the ₹ sign', async () => {
  const invoice = { invoice_number: 'INV-1', doc_type: 'TAX_INVOICE', document_language: 'hi', company_name: 'Patil', company_gst_registered: 1, company_gst_reg_type: 'REGULAR', invoice_date: '2025-04-01', supply_type: 'INTRA_STATE', party_name: 'Ganesh', taxable_total: 100, cgst_total: 9, sgst_total: 9, grand_total: 118 };
  const buf = await renderInvoicePdf({ invoice, items: [{ item_name: 'Rice', qty: 1, rate: 100, taxable_amount: 100, gst_rate: 18, cgst_amount: 9, sgst_amount: 9, line_total: 118 }] });
  const raw = buf.toString('latin1');
  assert.match(raw, /NotoSansDevanagari/);
  assert.doesNotMatch(raw, /Helvetica/);
});
