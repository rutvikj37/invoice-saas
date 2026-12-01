import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInvoiceTotals, validateGstin } from '../src/services/gstEngine.js';

test('validateGstin validates standard 15-char Indian GSTIN and extracts state code', () => {
  const ok = validateGstin('27AABCA8912K1Z5');
  assert.equal(ok.valid, true);
  assert.equal(ok.stateCode, '27');
  assert.equal(ok.stateName, 'Maharashtra');

  const bad = validateGstin('27INVALID');
  assert.equal(bad.valid, false);
});

test('calculateInvoiceTotals computes intra-state CGST + SGST deterministically', () => {
  const res = calculateInvoiceTotals({
    companyStateCode: '27',
    placeOfSupplyCode: '27',
    priceMode: 'EXCLUSIVE',
    autoRoundOff: true,
    items: [
      { itemName: 'CNC Flange', hsnSac: '8483', qty: 10, rate: 1000, discountPct: 0, gstRate: 18 },
    ],
  });

  assert.equal(res.supplyType, 'INTRA_STATE');
  assert.equal(res.taxableTotal, 10000);
  assert.equal(res.cgstTotal, 900);
  assert.equal(res.sgstTotal, 900);
  assert.equal(res.igstTotal, 0);
  assert.equal(res.grandTotal, 11800);
});

test('calculateInvoiceTotals computes inter-state IGST and inclusive pricing', () => {
  const res = calculateInvoiceTotals({
    companyStateCode: '27',
    placeOfSupplyCode: '24',
    priceMode: 'INCLUSIVE',
    autoRoundOff: false,
    items: [
      { itemName: 'Manifold', hsnSac: '8412', qty: 1, rate: 11800, discountPct: 0, gstRate: 18 },
    ],
  });

  assert.equal(res.supplyType, 'INTER_STATE');
  assert.equal(res.taxableTotal, 10000);
  assert.equal(res.cgstTotal, 0);
  assert.equal(res.sgstTotal, 0);
  assert.equal(res.igstTotal, 1800);
  assert.equal(res.grandTotal, 11800);
});
