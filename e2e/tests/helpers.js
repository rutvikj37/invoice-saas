import fs from 'node:fs';
import { API } from '../playwright.config.js';

export const state = () => JSON.parse(fs.readFileSync(new URL('../.state.json', import.meta.url), 'utf8'));

/** Calls the API as the test owner (for setup data and checks the UI does not show). */
export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const s = state();
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${s.token}`, 'x-company-id': String(s.companyId), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: r.status, text: await r.text() };
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

/** A finalized invoice made through the API, for tests that start from an existing invoice. */
export async function makeInvoice(lines = 1) {
  const s = state();
  const n = await api('/sales/next-number?docType=TAX_INVOICE');
  const items = Array.from({ length: lines }, (_, i) => ({
    itemId: s.item.id, itemName: `${s.item.name} line ${i + 1}`, hsnSac: '8544', qty: 1 + i, rate: 1250, gstRate: 18, unit: 'Nos', lineType: 'PRODUCT',
  }));
  const inv = await api('/sales', { method: 'POST', body: { invoiceNumber: n.invoiceNumber, partyId: s.customer.id, docType: 'TAX_INVOICE', status: 'FINALIZED', items } });
  if (inv.status !== 201) throw new Error(`invoice not created: ${JSON.stringify(inv)}`);
  return inv.invoice;
}
