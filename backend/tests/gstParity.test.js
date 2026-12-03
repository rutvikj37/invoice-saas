import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInvoiceTotals } from '../src/services/gstEngine.js';
import { computeGstPreview } from '../../frontend/src/utils/gstCalc.js';

const TOTAL_KEYS = [
  'supplyType', 'subtotal', 'discountTotal', 'invoiceDiscountAmount', 'shippingCost', 'shippingTaxRate',
  'shippingTaxAmount', 'taxableTotal', 'cgstTotal', 'sgstTotal', 'igstTotal', 'roundOff', 'grandTotal',
  'tdsRate', 'tdsAmount', 'tcsRate', 'tcsAmount', 'netPayable', 'depositAmount', 'amountDue',
];

function pick(obj) {
  return Object.fromEntries(TOTAL_KEYS.map((k) => [k, obj[k]]));
}

test('invoice discount before tax reduces taxable value proportionally', () => {
  const res = calculateInvoiceTotals({
    companyStateCode: '27',
    placeOfSupplyCode: '27',
    invoiceDiscountType: 'PERCENT',
    invoiceDiscountValue: 10,
    discountBeforeTax: true,
    autoRoundOff: false,
    items: [
      { itemName: 'A', qty: 1, rate: 1000, gstRate: 18 },
      { itemName: 'B', qty: 1, rate: 500, gstRate: 5 },
    ],
  });
  assert.equal(res.invoiceDiscountAmount, 150);
  assert.equal(res.taxableTotal, 1350);
  // A: 900 taxable @18% = 162; B: 450 @5% = 22.5
  assert.equal(res.cgstTotal + res.sgstTotal, 184.5);
  assert.equal(res.grandTotal, 1534.5);
});

test('invoice discount after tax is deducted from the gross total', () => {
  const res = calculateInvoiceTotals({
    invoiceDiscountType: 'AMOUNT',
    invoiceDiscountValue: 100,
    discountBeforeTax: false,
    autoRoundOff: false,
    items: [{ itemName: 'A', qty: 1, rate: 1000, gstRate: 18 }],
  });
  assert.equal(res.taxableTotal, 1000);
  assert.equal(res.invoiceDiscountAmount, 100);
  assert.equal(res.grandTotal, 1080);
});

test('shipping is taxed and deposit reduces amount due only', () => {
  const res = calculateInvoiceTotals({
    companyStateCode: '27',
    placeOfSupplyCode: '24',
    shippingCost: 200,
    shippingTaxRate: 18,
    depositAmount: 500,
    autoRoundOff: false,
    items: [{ itemName: 'A', qty: 2, rate: 1000, gstRate: 18 }],
  });
  assert.equal(res.supplyType, 'INTER_STATE');
  assert.equal(res.shippingTaxAmount, 36);
  assert.equal(res.taxableTotal, 2200);
  assert.equal(res.igstTotal, 396);
  assert.equal(res.grandTotal, 2596);
  assert.equal(res.depositAmount, 500);
  assert.equal(res.amountDue, 2096);
});

test('bill of supply (zeroTax) charges no GST', () => {
  const res = calculateInvoiceTotals({
    zeroTax: true,
    shippingCost: 100,
    shippingTaxRate: 18,
    items: [{ itemName: 'A', qty: 1, rate: 999, gstRate: 18 }],
  });
  assert.equal(res.cgstTotal + res.sgstTotal + res.igstTotal, 0);
  assert.equal(res.grandTotal, 1099);
});

test('TDS deducts from taxable value and TCS adds on gross total cleanly', () => {
  const res = calculateInvoiceTotals({
    autoRoundOff: false,
    tdsRate: 10,
    tcsRate: 1,
    depositAmount: 500,
    items: [{ itemName: 'Consulting', qty: 1, rate: 10000, gstRate: 18 }],
  });
  assert.equal(res.taxableTotal, 10000);
  assert.equal(res.grandTotal, 11800);
  assert.equal(res.tdsAmount, 1000);
  assert.equal(res.tcsAmount, 118);
  assert.equal(res.netPayable, 10918);
  assert.equal(res.amountDue, 10418);
});

test('backend engine and frontend preview stay in parity', () => {
  const scenarios = [];
  const modes = ['EXCLUSIVE', 'INCLUSIVE'];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  for (let i = 0; i < 60; i++) {
    const lineCount = 1 + Math.floor(rnd() * 4);
    scenarios.push({
      companyStateCode: '27',
      placeOfSupplyCode: rnd() > 0.5 ? '27' : '29',
      priceMode: modes[i % 2],
      autoRoundOff: rnd() > 0.5,
      zeroTax: rnd() > 0.9,
      invoiceDiscountType: rnd() > 0.5 ? 'PERCENT' : 'AMOUNT',
      invoiceDiscountValue: rnd() > 0.4 ? Math.round(rnd() * 30 * 100) / 100 : 0,
      discountBeforeTax: rnd() > 0.3,
      shippingCost: rnd() > 0.5 ? Math.round(rnd() * 500) : 0,
      shippingTaxRate: [0, 5, 12, 18][Math.floor(rnd() * 4)],
      depositAmount: rnd() > 0.6 ? Math.round(rnd() * 1000) : 0,
      tdsRate: rnd() > 0.7 ? [1, 2, 5, 10][Math.floor(rnd() * 4)] : 0,
      tcsRate: rnd() > 0.8 ? 1 : 0,
      items: Array.from({ length: lineCount }, () => ({
        itemName: 'X',
        qty: Math.round(rnd() * 20 * 100) / 100,
        rate: Math.round(rnd() * 5000 * 100) / 100,
        discountPct: rnd() > 0.6 ? Math.round(rnd() * 25) : 0,
        gstRate: [0, 5, 12, 18, 28][Math.floor(rnd() * 5)],
      })),
    });
  }
  for (const s of scenarios) {
    const back = calculateInvoiceTotals(s);
    const front = computeGstPreview(s);
    assert.deepEqual(pick(front), pick(back));
    back.items.forEach((l, i) => {
      assert.equal(front.lines[i].taxableAmount, l.taxableAmount);
      assert.equal(front.lines[i].lineTotal, l.lineTotal);
    });
  }
});

test('recurring periods keep the anchor day without drifting', async () => {
  const { addPeriod } = await import('../src/services/recurringService.js');
  assert.equal(addPeriod('2026-10-31', 'MONTHLY', 31), '2026-11-30');
  assert.equal(addPeriod('2026-11-30', 'MONTHLY', 31), '2026-12-31');
  assert.equal(addPeriod('2027-01-31', 'MONTHLY', 31), '2027-02-28');
  assert.equal(addPeriod('2027-02-28', 'MONTHLY', 30), '2027-03-30');
  assert.equal(addPeriod('2026-11-30', 'QUARTERLY', 30), '2027-02-28');
  assert.equal(addPeriod('2026-12-28', 'WEEKLY'), '2027-01-04');
  assert.equal(addPeriod('2026-04-15', 'YEARLY', 15), '2027-04-15');
});
