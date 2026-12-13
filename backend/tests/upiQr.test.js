import test from 'node:test';
import assert from 'node:assert/strict';
import { amountInWords, joinAddress, upiPayUri, renderInvoicePdf } from '../src/services/pdfService.js';

const base = { doc_type: 'TAX_INVOICE', invoice_number: 'INV-1', company_name: 'Sharma Traders', upi_id: 'sharma@okhdfc', grand_total: 1180, balance_due: 1180 };

test('upiPayUri fills payee, invoice number and amount due', () => {
  const u = new URL(upiPayUri(base));
  assert.equal(u.protocol, 'upi:');
  assert.equal(u.searchParams.get('pa'), 'sharma@okhdfc');
  assert.equal(u.searchParams.get('tn'), 'INV-1');
  assert.equal(u.searchParams.get('am'), '1180.00');
});

test('upiPayUri: no amount on quotations; no QR for paid, cancelled, POs, credit notes, challans, foreign currency or bad UPI id', () => {
  assert.equal(new URL(upiPayUri({ ...base, doc_type: 'QUOTATION' })).searchParams.get('am'), null);
  assert.equal(upiPayUri({ ...base, balance_due: 0 }), '');
  assert.equal(upiPayUri({ ...base, status: 'CANCELLED' }), '');
  assert.equal(upiPayUri({ ...base, doc_type: 'CREDIT_NOTE' }), '');
  assert.equal(upiPayUri({ ...base, doc_type: 'DELIVERY_CHALLAN' }), '');
  assert.equal(upiPayUri({ ...base, doc_type: 'PURCHASE_ORDER' }), '');
  assert.equal(upiPayUri({ ...base, currency_code: 'USD' }), '');
  assert.equal(upiPayUri({ ...base, upi_id: 'not-an-id' }), '');
});

test('renderInvoicePdf embeds the UPI QR image', async () => {
  const pdf = await renderInvoicePdf({ invoice: base, items: [] });
  assert.match(pdf.toString('latin1'), /\/Subtype \/Image/);
  const off = await renderInvoicePdf({ invoice: { ...base, pdf_settings_json: JSON.stringify({ sections: { upiQr: false } }) }, items: [] });
  assert.doesNotMatch(off.toString('latin1'), /\/Subtype \/Image/);
});

test('amountInWords keeps the paise', () => {
  assert.equal(amountInWords(2948.82), 'Rupees Two Thousand Nine Hundred Forty Eight and Eighty Two Paise Only');
  assert.equal(amountInWords(141600), 'Rupees One Lakh Forty One Thousand Six Hundred Only');
});

test('joinAddress does not repeat a city or pincode already in the address', () => {
  assert.equal(joinAddress(['Shop 12, Laxmi Road, Pune', '', 'Pune', '411002']), 'Shop 12, Laxmi Road, Pune, 411002');
  assert.equal(joinAddress(['Ring Road', 'Surat', '395002']), 'Ring Road, Surat, 395002');
});

test('a cancelled invoice PDF is stamped CANCELLED, and long invoices number their pages', async () => {
  const line = { item_name: 'Cable', hsn_sac: '85444999', qty: 1, unit: 'Nos', rate: 100, taxable_amount: 100, gst_rate: 18, cgst_amount: 9, sgst_amount: 9, line_total: 118 };
  const cancelled = await renderInvoicePdf({ invoice: { ...base, status: 'CANCELLED', supply_type: 'INTRA_STATE' }, items: [line] });
  assert.match(cancelled.toString('latin1'), /\/ca 0\.18/); // the faint red CANCELLED watermark
  const long = await renderInvoicePdf({ invoice: { ...base, supply_type: 'INTRA_STATE' }, items: Array.from({ length: 60 }, () => line) });
  assert.match(long.toString('latin1'), /\/Count [2-9]/);
});
