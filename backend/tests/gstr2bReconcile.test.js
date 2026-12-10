import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGstr2bInput, reconcileGstr2bWithPurchases } from '../src/services/gstr2bService.js';

test('parseGstr2bInput parses GSTN docdata.b2b JSON format', async () => {
  const rows = await parseGstr2bInput({
    jsonPayload: {
      data: {
        docdata: {
          b2b: [
            {
              ctin: '27AABCB3456D1Z4',
              trdnm: 'Bharat Cloud Hosting LLP',
              inv: [
                {
                  inum: 'BCH/25-26/01',
                  dt: '15-04-2026',
                  val: 11800,
                  items: [{ txval: 10000, cgst: 900, sgst: 900, igst: 0 }],
                },
              ],
            },
          ],
        },
      },
    },
  });

  assert.equal(rows.length, 1);
  assert.equal(rows[0].gstin, '27AABCB3456D1Z4');
  assert.equal(rows[0].invoiceDate, '2026-04-15');
  assert.equal(rows[0].taxable, 10000);
  assert.equal(rows[0].cgst, 900);
  assert.equal(rows[0].sgst, 900);
});

test('reconcileGstr2bWithPurchases classifies MATCHED, MISMATCH, MISSING_IN_BOOKS, and MISSING_IN_2B', async () => {
  const twoBRows = await parseGstr2bInput({
    csvText: [
      'GSTIN,Supplier Name,Invoice No,Invoice Date,Taxable Value,CGST,SGST,IGST,Invoice Value',
      '27AABCB3456D1Z4,Bharat Cloud,BCH-01,2026-04-10,10000,900,900,0,11800',
      '24AAACA5678B1Z2,Gujarat Steel,GS-09,2026-04-11,5000,0,0,900,5900',
      '29AAACZ1111C1Z5,Unbooked Vendor,UV-77,2026-04-12,2000,0,0,360,2360',
    ].join('\n'),
  });

  const books = [
    {
      id: 1,
      bill_number: 'PUR-1',
      vendor_name: 'Bharat Cloud Hosting LLP',
      vendor_gstin: '27AABCB3456D1Z4',
      vendor_invoice_no: 'BCH/01',
      bill_date: '2026-04-10',
      taxable_total: 10000,
      cgst_total: 900,
      sgst_total: 900,
      igst_total: 0,
      grand_total: 11800,
    },
    {
      id: 2,
      bill_number: 'PUR-2',
      vendor_name: 'Gujarat Steel',
      vendor_gstin: '24AAACA5678B1Z2',
      vendor_invoice_no: 'GS-09',
      bill_date: '2026-04-11',
      taxable_total: 5000,
      cgst_total: 0,
      sgst_total: 0,
      igst_total: 750,
      grand_total: 5750,
    },
    {
      id: 3,
      bill_number: 'PUR-3',
      vendor_name: 'NonFiling Supplier',
      vendor_gstin: '27AAACN2222D1Z9',
      vendor_invoice_no: 'NF-03',
      bill_date: '2026-04-14',
      taxable_total: 1000,
      cgst_total: 90,
      sgst_total: 90,
      igst_total: 0,
      grand_total: 1180,
    },
  ];

  const out = reconcileGstr2bWithPurchases(twoBRows, books);
  assert.equal(out.summary.matchedCount, 1);
  assert.equal(out.summary.mismatchCount, 1);
  assert.equal(out.summary.missingInBooksCount, 1);
  assert.equal(out.summary.missingIn2bCount, 1);
  assert.equal(out.summary.itcAtRisk, 690);
});

test('GSTR-2B second pass finds probable matches and suggests a fix', () => {
  const twoB = [
    { gstin: '27AABCB3456D1Z4', supplierName: 'Bharat', invoiceNumber: 'INV-0012', invoiceDate: '2026-04-10', taxable: 1000, cgst: 90, sgst: 90, igst: 0, grandTotal: 1180 },
    { gstin: '27AABCB3456D1Z4', supplierName: 'Bharat', invoiceNumber: 'B-77', invoiceDate: '2026-04-20', taxable: 500, cgst: 45, sgst: 45, igst: 0, grandTotal: 590 },
    { gstin: '24AAACA5678B1Z2', supplierName: 'Guj Steel', invoiceNumber: 'GS-5', invoiceDate: '2026-04-11', taxable: 2000, cgst: 0, sgst: 0, igst: 360, grandTotal: 2360 },
    { gstin: '27AAACM1111A1Z1', supplierName: 'Head clash', invoiceNumber: 'HC-1', invoiceDate: '2026-04-11', taxable: 1000, cgst: 0, sgst: 0, igst: 180, grandTotal: 1180 },
  ];
  const books = [
    { id: 11, vendor_id: 5, bill_number: 'PUR-11', vendor_name: 'Bharat', vendor_gstin: '27AABCB3456D1Z4', vendor_invoice_no: '12', bill_date: '2026-04-10', taxable_total: 1000, cgst_total: 90, sgst_total: 90, igst_total: 0, grand_total: 1180 },
    { id: 12, vendor_id: 5, bill_number: 'PUR-12', vendor_name: 'Bharat', vendor_gstin: '27AABCB3456D1Z4', vendor_invoice_no: 'X/2026/1', bill_date: '2026-04-19', taxable_total: 500, cgst_total: 45, sgst_total: 45, igst_total: 0, grand_total: 590 },
    { id: 13, vendor_id: 6, bill_number: 'PUR-13', vendor_name: 'Guj Steel', vendor_gstin: '24AAACA5678B1Z3', vendor_invoice_no: 'GS-5', bill_date: '2026-04-11', taxable_total: 2000, cgst_total: 0, sgst_total: 0, igst_total: 360, grand_total: 2360 },
    { id: 14, vendor_id: 7, bill_number: 'PUR-14', vendor_name: 'Head clash', vendor_gstin: '27AAACM1111A1Z1', vendor_invoice_no: 'HC-1', bill_date: '2026-04-11', taxable_total: 1000, cgst_total: 90, sgst_total: 90, igst_total: 0, grand_total: 1180 },
  ];
  const out = reconcileGstr2bWithPurchases(twoB, books, { periodTo: '2026-04-30' });
  const by = (n) => out.rows.find((r) => r.invoiceNumber === n);
  assert.equal(out.summary.probableCount, 3);
  assert.equal(by('INV-0012').matchReason, 'INVOICE_NO_FORMAT');
  assert.deepEqual(by('INV-0012').suggestion.action, { type: 'SET_INVOICE_NO', billId: 11, value: 'INV-0012', label: 'Use 2B invoice number' });
  assert.equal(by('B-77').matchReason, 'INVOICE_NO_DIFFERENT');
  assert.equal(by('GS-5').matchReason, 'GSTIN_DIFFERENT');
  assert.equal(by('GS-5').suggestion.action.type, 'SET_VENDOR_GSTIN');
  assert.equal(by('HC-1').status, 'AMOUNT_MISMATCH', 'IGST vs CGST+SGST is not a match even with equal totals');
  assert.match(by('HC-1').suggestion.text, /place of supply/);
  assert.equal(out.summary.missingIn2bCount, 0);
});
