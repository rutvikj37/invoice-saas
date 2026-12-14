/**
 * Creates a fresh owner + company + customer, supplier and product for this run
 * (straight in the database for the user, then through the API like the app does),
 * and saves the login into .auth.json so every test starts signed in.
 */
import fs from 'node:fs';
import { API } from './playwright.config.js';

export default async function globalSetup(config) {
  const { query, pool } = await import('../backend/src/db/pool.js');
  const { signToken } = await import('../backend/src/middleware/auth.js');
  const stamp = Date.now();
  const email = `e2e.${stamp}@test.local`;
  const u = await query("INSERT INTO users (email, full_name, role, is_active) VALUES (?, 'E2E Owner', 'OWNER', 1)", [email]);
  await query("INSERT INTO subscriptions (user_id, plan_name, status, expires_at) VALUES (?, 'E2E', 'ACTIVE', DATE_ADD(NOW(), INTERVAL 1 YEAR))", [u.insertId]);
  // Tokens are tied to a user_sessions row (revoking it ends the login).
  const sess = await query("INSERT INTO user_sessions (user_id, device_label, ip_address) VALUES (?, 'e2e', '127.0.0.1')", [u.insertId]);
  const token = signToken((await query('SELECT * FROM users WHERE id = ?', [u.insertId]))[0], sess.insertId);
  await pool.end();

  const call = async (path, body) => {
    const r = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(state.companyId ? { 'x-company-id': String(state.companyId) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${path} → ${r.status} ${JSON.stringify(j)}`);
    return j;
  };
  const state = { token, email, stamp };
  const onb = await call('/company/onboarding', {
    legalName: `E2E Traders ${stamp}`, gstin: '27AAPFU0939F1ZV', stateCode: '27', financialYear: 'FY 2026-27', invoicePrefix: 'E2E/', nextInvoiceSeq: 1,
    address: 'Shop 1, Market Road, Pune',
  });
  state.companyId = onb.company.id;
  state.customer = (await call('/parties', { type: 'CUSTOMER', name: `Ravi Stores ${stamp}`, stateCode: '27', billingAddress: 'MG Road, Pune' })).party;
  state.vendor = (await call('/parties', { type: 'VENDOR', name: `Supply House ${stamp}`, stateCode: '27' })).party;
  // A long name so the print test catches a cut / scrolling item table.
  state.item = (await call('/items', { name: `Copper Wire Roll 2.5 sq mm Heavy Duty ${stamp}`, hsnSac: '8544', unit: 'Nos', salePrice: 1250, purchasePrice: 900, gstRate: 18, stockQty: 100 })).item;

  fs.writeFileSync(new URL('./.state.json', import.meta.url), JSON.stringify(state, null, 2));
  const origin = config.projects[0].use.baseURL;
  fs.writeFileSync(
    new URL('./.auth.json', import.meta.url),
    JSON.stringify({ cookies: [], origins: [{ origin, localStorage: [{ name: 'techx_token', value: token }, { name: 'techx_company_id', value: String(state.companyId) }] }] })
  );
}
