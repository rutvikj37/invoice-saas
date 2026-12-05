import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEwayBillJson } from '../src/services/ewayBillService.js';

test('buildEwayBillJson generates NIC v1.0.0821 JSON with header totals and itemList', () => {
  const payload = buildEwayBillJson({
    company: { legal_name: 'TechX Solutions', gstin: '27AABCT1234D1Z5', state_code: '27', address: 'Mumbai' },
    invoice: {
      invoice_number: 'INV-2026-042',
      doc_type: 'TAX_INVOICE',
      invoice_date: '2026-04-18',
      party_name: 'Gujarat Infra Ltd',
      party_gstin: '24AAACG5678B1Z2',
      place_of_supply_code: '24',
      taxable_total: 100000,
      cgst_total: 0,
      sgst_total: 0,
      igst_total: 18000,
      grand_total: 118000,
    },
    items: [
      { item_name: 'Steel Beams', hsn_sac: '7216', qty: 20, unit: 'MTS', taxable_amount: 100000, gst_rate: 18, igst_amount: 18000 },
    ],
  });

  assert.equal(payload.version, '1.0.0821');
  const bill = payload.billLists[0];
  assert.equal(bill.docNo, 'INV-2026-042');
  assert.equal(bill.docDate, '18/04/2026');
  assert.equal(bill.fromStateCode, 27);
  assert.equal(bill.toStateCode, 24);
  assert.equal(bill.totInvValue, 118000);
  assert.equal(bill.itemList[0].hsnCode, 7216);
  assert.equal(bill.itemList[0].igstRate, 18);
});
