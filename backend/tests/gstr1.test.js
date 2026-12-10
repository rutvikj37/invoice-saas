import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGstr1Json, checkGstr1, toUqc } from '../src/services/gstr1Service.js';

const B2B = { id: 1, doc_type: 'TAX_INVOICE', invoice_number: 'INV/001', invoice_date: '2026-11-05', party_id: 9, party_name: 'Acme', party_gstin: '29AABCA1111B1Z2', supply_type: 'INTER_STATE', place_of_supply_code: '29', grand_total: 2360, igst_total: 360 };
const B2C = { id: 2, doc_type: 'TAX_INVOICE', invoice_number: 'INV/002', invoice_date: '2026-11-06', party_id: 10, party_name: 'Walk-in', party_gstin: '', supply_type: 'INTRA_STATE', place_of_supply_code: '27', grand_total: 118 };
const EXP = { id: 3, doc_type: 'EXPORT', invoice_number: 'EXP/001', invoice_date: '2026-11-07', party_id: 11, party_gstin: '', supply_type: 'INTER_STATE', grand_total: 5000, igst_total: 0 };
const items = [
  { invoice_id: 1, item_name: 'Steel rod', hsn_sac: '7214', qty: 2, unit: 'Kg', gst_rate: 18, taxable_amount: 1000, igst_amount: 180 },
  { invoice_id: 1, item_name: 'Steel bar', hsn_sac: '7214', qty: 3, unit: 'Kg', gst_rate: 18, taxable_amount: 1000, igst_amount: 180 },
  { invoice_id: 2, item_name: 'Consulting', hsn_sac: '998314', qty: 1, unit: 'Hrs', gst_rate: 18, taxable_amount: 100, cgst_amount: 9, sgst_amount: 9 },
  { invoice_id: 3, item_name: 'Widget', hsn_sac: '8471', qty: 10, unit: 'Pcs', gst_rate: 0, taxable_amount: 5000 },
];

test('GSTR-1 JSON merges same-rate lines, uses portal item shapes, splits HSN and adds Table 13', () => {
  const j = buildGstr1Json({
    gstin: '27AABCT1234F1Z5', fp: '112026', invoices: [B2B, B2C, EXP], items,
    allDocs: [{ doc_type: 'TAX_INVOICE', invoice_number: 'INV/001', status: 'FINALIZED' }, { doc_type: 'TAX_INVOICE', invoice_number: 'INV/002', status: 'FINALIZED' }, { doc_type: 'TAX_INVOICE', invoice_number: 'INV/003', status: 'CANCELLED' }],
  });
  const inv = j.b2b[0].inv[0];
  assert.equal(inv.itms.length, 1, 'two 18% lines become one rate row');
  assert.deepEqual(inv.itms[0], { num: 1, itm_det: { txval: 2000, rt: 18, iamt: 360, csamt: 0 } });
  assert.equal(inv.idt, '05-11-2026');
  assert.deepEqual(j.b2cs[0], { sply_ty: 'INTRA', pos: '27', typ: 'OE', rt: 18, txval: 100, camt: 9, samt: 9, csamt: 0 });
  assert.equal(j.exp[0].exp_typ, 'WOPAY');
  assert.deepEqual(j.exp[0].inv[0].itms[0], { txval: 5000, rt: 0, iamt: 0, csamt: 0 }, 'export items are flat');
  assert.equal(j.hsn.hsn_b2b[0].uqc, 'KGS');
  assert.equal(j.hsn.hsn_b2b[0].qty, 5);
  assert.equal(j.hsn.hsn_b2c.find((h) => h.hsn_sc === '998314').uqc, 'NA', 'services use NA');
  assert.ok(j.hsn.hsn_b2b[0].desc);
  assert.deepEqual(j.doc_issue.doc_det[0].docs[0], { num: 1, from: 'INV/001', to: 'INV/003', totnum: 3, cancel: 1, net_issue: 2 });
  assert.ok(!JSON.stringify(j).includes('null'));
});

test('GSTR-1 check flags what the portal rejects', () => {
  const bad = [
    { ...B2B, party_gstin: '29AABCA1111B1Z9', invoice_number: 'INVOICE/2026-27/00001' },
    { ...B2C, id: 5, invoice_number: 'INV 2', place_of_supply_code: '27', supply_type: 'INTRA_STATE' },
  ];
  const r = checkGstr1({
    companyGstin: '27AABCT1234F1Z5', companyStateCode: '27', invoices: bad,
    items: [...items.slice(0, 1), { invoice_id: 5, item_name: 'Thing', hsn_sac: '', unit: 'Zz', gst_rate: 15, taxable_amount: 10, igst_amount: 1.5 }],
  });
  const msgs = r.issues.map((i) => i.message).join('\n');
  assert.match(msgs, /16/);
  assert.match(msgs, /not valid/);
  assert.match(msgs, /letters, numbers/);
  assert.match(msgs, /no HSN/);
  assert.match(msgs, /not a GST slab/);
  assert.match(msgs, /IGST charged/);
  assert.ok(r.errors >= 6);
});

test('unit names map to GST unit codes', () => {
  assert.equal(toUqc('Nos'), 'NOS');
  assert.equal(toUqc('kgs'), 'KGS');
  assert.equal(toUqc('Litre'), 'LTR');
  assert.equal(toUqc('Hrs', '998314'), 'NA');
  assert.equal(toUqc('Thingies'), 'OTH');
});
