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
