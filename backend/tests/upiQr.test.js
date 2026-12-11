import test from 'node:test';
import assert from 'node:assert/strict';
import { upiPayUri, renderInvoicePdf } from '../src/services/pdfService.js';

const base = { doc_type: 'TAX_INVOICE', invoice_number: 'INV-1', company_name: 'Sharma Traders', upi_id: 'sharma@okhdfc', grand_total: 1180, balance_due: 1180 };

test('upiPayUri fills payee, invoice number and amount due', () => {
  const u = new URL(upiPayUri(base));
  assert.equal(u.protocol, 'upi:');
  assert.equal(u.searchParams.get('pa'), 'sharma@okhdfc');
  assert.equal(u.searchParams.get('tn'), 'INV-1');
  assert.equal(u.searchParams.get('am'), '1180.00');
});

test('upiPayUri: no amount on quotations or paid invoices; no QR for POs, foreign currency or bad UPI id', () => {
  assert.equal(new URL(upiPayUri({ ...base, doc_type: 'QUOTATION' })).searchParams.get('am'), null);
  assert.equal(new URL(upiPayUri({ ...base, balance_due: 0 })).searchParams.get('am'), null);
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
