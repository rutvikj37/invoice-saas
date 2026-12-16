import { test, expect } from '@playwright/test';
import { API } from '../playwright.config.js';
import { api, makeInvoice, state } from './helpers.js';

// Every role may delete records of its own company and branches; issued invoices are cancelled, not deleted.
test.describe.configure({ mode: 'serial' });

const today = new Date().toISOString().slice(0, 10);
const uniq = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;
const who = {};
let db;
let branchId;

/** A signed-in user, as a member of the test company when a role is given. */
async function makeUser(label, { role = null, branches = null } = {}) {
  const { query } = db;
  const { signToken } = await import('../../backend/src/middleware/auth.js');
  const u = await query("INSERT INTO users (email, full_name, role, is_active) VALUES (?, ?, 'STAFF', 1)", [`e2e.${label}.${uniq()}@test.local`, `E2E ${label}`]);
  if (role) {
    const cu = await query("INSERT INTO company_users (company_id, user_id, role, status, all_branches) VALUES (?, ?, ?, 'ACTIVE', ?)", [state().companyId, u.insertId, role, branches ? 0 : 1]);
    for (const b of branches || []) await query('INSERT INTO company_user_branches (company_user_id, branch_id) VALUES (?, ?)', [cu.insertId, b]);
  }
  const sess = await query("INSERT INTO user_sessions (user_id, device_label, ip_address) VALUES (?, 'e2e', '127.0.0.1')", [u.insertId]);
  const [row] = await query('SELECT * FROM users WHERE id = ?', [u.insertId]);
  return { id: u.insertId, token: signToken(row, sess.insertId), companyId: state().companyId };
}

async function as(user, path, method = 'GET') {
  const r = await fetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${user.token}`, 'x-company-id': String(user.companyId) } });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

async function post(path, body) {
  const r = await api(path, { method: 'POST', body });
  expect(r.status, `${path} ${JSON.stringify(r)}`).toBeLessThan(300);
  return r;
}
const exists = async (table, id) => (await db.query(`SELECT id FROM ${table} WHERE id = ?`, [id])).length === 1;

async function makeDraft() {
  const s = state();
  const n = await api('/sales/next-number?docType=TAX_INVOICE');
  const items = [{ itemId: s.item.id, itemName: s.item.name, hsnSac: '8544', qty: 1, rate: 100, gstRate: 18, unit: 'Nos', lineType: 'PRODUCT' }];
  return (await post('/sales', { invoiceNumber: n.invoiceNumber, partyId: s.customer.id, docType: 'TAX_INVOICE', status: 'DRAFT', items })).invoice;
}

/** One of each record: [name, table, delete path]. */
async function makeRecords() {
  const s = state();
  const t = uniq();
  const line = { itemId: s.item.id, itemName: s.item.name, hsnSac: '8544', qty: 2, rate: 100, gstRate: 18, unit: 'Nos' };
  const draft = await makeDraft();
  const expense = (await post('/expenses', { vendorName: 'Tea stall', category: 'Office', expenseDate: today, taxableAmount: 100, gstRate: 0 })).expense;
  const item = (await post('/items', { name: `Spare ${t}`, hsnSac: '8544', unit: 'Nos', salePrice: 10, gstRate: 18 })).item;
  const party = (await post('/parties', { type: 'CUSTOMER', name: `Spare party ${t}`, stateCode: '27' })).party;
  const master = (await post('/inventory/masters', { kind: 'GROUP', name: `Group ${t}` })).master;
  const bill = await post('/purchases/bills', { vendorId: s.vendor.id, vendorInvoiceNo: `V${t}`, billDate: today, items: [line] });
  await post('/purchase-orders', { vendorId: s.vendor.id, poDate: today, items: [line] });
  await post('/payments', { direction: 'INCOMING', partyId: s.customer.id, amount: 50, paymentMode: 'CASH' });
  await post('/sales/recurring', { partyId: s.customer.id, title: `Rent ${t}`, nextRunDate: '2099-01-01', amountEstimate: 100 });
  const [ho] = await db.query('SELECT id FROM branches WHERE company_id = ? AND is_default = 1', [s.companyId]);
  await post('/stock-transfers', { fromBranchId: ho.id, toBranchId: branchId, date: today, lines: [{ itemId: s.item.id, qty: 1 }] });
  const last = async (table) => (await db.query(`SELECT MAX(id) AS id FROM ${table} WHERE company_id = ?`, [s.companyId]))[0].id;
  const att = await db.query(
    "INSERT INTO document_attachments (company_id, entity_type, entity_id, file_name, storage_name, file_mime, file_size) VALUES (?, 'EXPENSE', ?, 'a.txt', ?, 'text/plain', 1)",
    [s.companyId, expense.id, `none-${t}.txt`]
  );
  expect(bill).toBeTruthy();
  const rows = [
    ['attachment', 'document_attachments', '/attachments', att.insertId],
    ['draft invoice', 'sales_invoices', '/sales', draft.id],
    ['expense', 'expenses', '/expenses', expense.id],
    ['item', 'items', '/items', item.id],
    ['party', 'parties', '/parties', party.id],
    ['item group', 'item_masters', '/inventory/masters', master.id],
    ['purchase bill', 'purchase_bills', '/purchases/bills', await last('purchase_bills')],
    ['purchase order', 'purchase_orders', '/purchase-orders', await last('purchase_orders')],
    ['payment', 'payments', '/payments', await last('payments')],
    ['recurring schedule', 'recurring_schedules', '/sales/recurring', await last('recurring_schedules')],
    ['stock transfer draft', 'stock_transfers', '/stock-transfers', await last('stock_transfers')],
  ];
  return rows.map(([name, table, path, id]) => ({ name, table, id, path: `${path}/${id}` }));
}

test.beforeAll(async () => {
  db = await import('../../backend/src/db/pool.js');
  const s = state();
  await api('/company/branches');
  const b = await db.query("INSERT INTO branches (company_id, name, code, is_default, is_active, state_code) VALUES (?, 'E2E Branch', ?, 0, 1, '27')", [s.companyId, `E${String(Date.now()).slice(-4)}`]);
  branchId = b.insertId;
  who.STAFF = await makeUser('staff', { role: 'STAFF' });
  who.ACCOUNTANT = await makeUser('accountant', { role: 'ACCOUNTANT' });
  who.BRANCH_MANAGER = await makeUser('manager', { role: 'BRANCH_MANAGER' });
  who.ADMIN = await makeUser('admin', { role: 'ADMIN' });
  who.branchStaff = await makeUser('branchstaff', { role: 'STAFF', branches: [branchId] });
  who.branchAccountant = await makeUser('branchacc', { role: 'ACCOUNTANT', branches: [branchId] });
  // Another company's owner, with a live plan of their own.
  const stranger = await makeUser('stranger');
  await db.query("INSERT INTO subscriptions (user_id, plan_name, status, expires_at) VALUES (?, 'E2E', 'ACTIVE', DATE_ADD(NOW(), INTERVAL 1 YEAR))", [stranger.id]);
  const c = await db.query("INSERT INTO companies (owner_user_id, legal_name, state_code, state_name) VALUES (?, 'Stranger Co', '27', 'Maharashtra')", [stranger.id]);
  who.stranger = { ...stranger, companyId: c.insertId };
});

test.afterAll(async () => {
  // The other specs expect a company with only its head office.
  await db.query("DELETE FROM stock_transfers WHERE company_id = ? AND status = 'DRAFT'", [state().companyId]);
  await db.query('DELETE FROM branches WHERE id = ?', [branchId]);
  await db.pool.end();
});

for (const role of ['STAFF', 'ACCOUNTANT', 'BRANCH_MANAGER', 'ADMIN']) {
  test(`${role} can delete every record type`, async () => {
    for (const r of await makeRecords()) {
      const res = await as(who[role], r.path, 'DELETE');
      expect(res.status, `${r.name}: ${JSON.stringify(res)}`).toBe(200);
      expect(await exists(r.table, r.id), r.name).toBe(false);
    }
  });
}

test('another company cannot delete any of them, even when it asks for this company', async () => {
  for (const r of await makeRecords()) {
    for (const companyId of [who.stranger.companyId, state().companyId]) {
      await as({ ...who.stranger, companyId }, r.path, 'DELETE');
      expect(await exists(r.table, r.id), r.name).toBe(true);
    }
  }
});

test('staff of one branch cannot delete documents of another branch', async () => {
  const branchDocs = ['attachment', 'draft invoice', 'expense', 'purchase bill', 'purchase order', 'payment', 'recurring schedule', 'stock transfer draft'];
  for (const r of (await makeRecords()).filter((x) => branchDocs.includes(x.name))) {
    expect((await as(who.branchStaff, r.path, 'DELETE')).status, r.name).toBe(403);
    expect(await exists(r.table, r.id), r.name).toBe(true);
  }
});

test('undoing an advance keeps the invoice balance right and stays inside the branch', async () => {
  const s = state();
  const inv = await makeInvoice();
  await post('/payments', { direction: 'INCOMING', partyId: s.customer.id, amount: 100, paymentMode: 'CASH' });
  await post('/payments/apply-advance', { invoiceId: inv.id });
  const balance = async () => Number((await db.query('SELECT balance_due FROM sales_invoices WHERE id = ?', [inv.id]))[0].balance_due);
  const allocations = await db.query('SELECT id FROM payment_allocations WHERE sales_invoice_id = ?', [inv.id]);
  expect(allocations.length).toBeGreaterThan(0);
  expect(await balance()).toBeLessThan(Number(inv.grand_total));
  expect((await as(who.branchStaff, `/payments/allocations/${allocations[0].id}`, 'DELETE')).status).toBe(403);
  expect((await as(who.stranger, `/payments/allocations/${allocations[0].id}`, 'DELETE')).status).toBe(404);
  for (const a of allocations) expect((await as(who.STAFF, `/payments/allocations/${a.id}`, 'DELETE')).status).toBe(200);
  expect(await balance()).toBe(Number(inv.grand_total));
});

test('deleting a purchase bill as staff takes its stock back', async () => {
  const s = state();
  const stock = async () => Number((await db.query('SELECT stock_qty FROM items WHERE id = ?', [s.item.id]))[0].stock_qty);
  const before = await stock();
  await post('/purchases/bills', { vendorId: s.vendor.id, vendorInvoiceNo: `S${uniq()}`, billDate: today, items: [{ itemId: s.item.id, itemName: s.item.name, hsnSac: '8544', qty: 3, rate: 100, gstRate: 18, unit: 'Nos' }] });
  expect(await stock()).toBe(before + 3);
  const [{ id }] = await db.query('SELECT MAX(id) AS id FROM purchase_bills WHERE company_id = ?', [s.companyId]);
  expect((await as(who.STAFF, `/purchases/bills/${id}`, 'DELETE')).status).toBe(200);
  expect(await stock()).toBe(before);
});

test('issued invoices cannot be deleted by any role', async () => {
  const inv = await makeInvoice();
  for (const role of ['STAFF', 'ACCOUNTANT', 'BRANCH_MANAGER', 'ADMIN']) {
    expect((await as(who[role], `/sales/${inv.id}`, 'DELETE')).status, role).toBe(409);
  }
  expect((await api(`/sales/${inv.id}`, { method: 'DELETE' })).status).toBe(409);
});

test('staff cancel an issued invoice: stock returns, and other branches, companies and paid invoices are refused', async () => {
  const s = state();
  const stock = async () => Number((await db.query('SELECT stock_qty FROM items WHERE id = ?', [s.item.id]))[0].stock_qty);
  const status = async (id) => (await db.query('SELECT status FROM sales_invoices WHERE id = ?', [id]))[0].status;
  const before = await stock();
  const inv = await makeInvoice();
  expect(await stock()).toBe(before - 1);
  expect((await as(who.branchStaff, `/sales/${inv.id}/cancel`, 'POST')).status).toBe(403);
  expect((await as(who.stranger, `/sales/${inv.id}/cancel`, 'POST')).status).toBe(404);
  expect(await status(inv.id)).toBe('FINALIZED');
  expect((await as(who.STAFF, `/sales/${inv.id}/cancel`, 'POST')).status).toBe(200);
  expect(await status(inv.id)).toBe('CANCELLED');
  expect(await stock()).toBe(before);

  const paid = await makeInvoice();
  await post('/payments', { direction: 'INCOMING', partyId: s.customer.id, salesInvoiceId: paid.id, amount: 10, paymentMode: 'CASH' });
  expect((await as(who.STAFF, `/sales/${paid.id}/cancel`, 'POST')).status).toBe(409);
  expect(await status(paid.id)).toBe('FINALIZED');
});

test('accounts: accountants delete within their branches, staff (who cannot open accounts) cannot', async () => {
  const s = state();
  const mk = async (branch) => (await post('/accounts', { name: `Bank ${uniq()}`, kind: 'BANK', branchId: branch })).id;
  const mine = await mk(branchId);
  const ho = await mk(null);
  const ho2 = await mk(null);
  const entry = await post('/accounts/entries', { entryType: 'OTHER', amount: 10, date: today, fromAccountId: ho, toAccountId: ho2 });
  expect((await as(who.STAFF, `/accounts/${mine}`, 'DELETE')).status).toBe(403);
  expect((await as(who.branchAccountant, `/accounts/entries/${entry.id}`, 'DELETE')).status).toBe(403);
  const list = await as(who.branchAccountant, '/accounts/entries/list');
  expect(list.entries.find((e) => e.id === entry.id).can_delete).toBe(false);
  expect((await as(who.branchAccountant, `/accounts/${ho}`, 'DELETE')).status).toBe(403);
  expect((await as(who.branchAccountant, `/accounts/${mine}`, 'DELETE')).status).toBe(200);
  expect((await as(who.ACCOUNTANT, `/accounts/entries/${entry.id}`, 'DELETE')).status).toBe(200);
  expect((await as(who.ACCOUNTANT, `/accounts/${ho}`, 'DELETE')).status).toBe(200);
  expect((await as(who.stranger, `/accounts/${ho2}`, 'DELETE')).status).toBe(404);
  expect(s.companyId).toBeTruthy();
});

test('staff still cannot delete settings, branches or scans', async () => {
  for (const path of [`/company/branches/${branchId}`, '/company/logo', '/custom-fields/1', '/purchases/scans/1']) {
    expect((await as(who.STAFF, path, 'DELETE')).status, path).toBe(403);
  }
});

test.describe('in the app, signed in as staff', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(([t, c]) => {
      localStorage.setItem('techx_token', t);
      localStorage.setItem('techx_company_id', String(c));
    }, [who.STAFF.token, state().companyId]);
  });

  test('a draft is deleted after confirming; an issued invoice has no Delete', async ({ page }) => {
    const draft = await makeDraft();
    const issued = await makeInvoice();
    await page.goto('/sales/invoices');
    await expect(page.getByRole('cell', { name: issued.invoice_number }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: `Delete ${issued.invoice_number}` })).toHaveCount(0);
    const del = page.getByRole('button', { name: `Delete ${draft.invoice_number}` });
    await del.click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Go back' }).click();
    expect(await exists('sales_invoices', draft.id)).toBe(true);
    await del.click();
    await dialog.getByRole('button', { name: /delete/i }).click();
    await expect(del).toHaveCount(0);
    expect(await exists('sales_invoices', draft.id)).toBe(false);
  });

  test('an issued invoice is cancelled from its page after confirming', async ({ page }) => {
    const inv = await makeInvoice();
    await page.goto(`/sales/${inv.id}`);
    await page.getByRole('button', { name: /^Cancel/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /cancel/i }).click();
    await expect.poll(async () => (await db.query('SELECT status FROM sales_invoices WHERE id = ?', [inv.id]))[0].status).toBe('CANCELLED');
  });

  test('a recurring schedule and a stock transfer draft show Delete without the edit buttons', async ({ page }) => {
    const rows = await makeRecords();
    await page.goto('/sales/recurring');
    await expect(page.getByRole('button', { name: 'Delete schedule' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit schedule' })).toHaveCount(0);
    const transfer = rows.find((r) => r.name === 'stock transfer draft');
    const [{ transfer_number: number }] = await db.query('SELECT transfer_number FROM stock_transfers WHERE id = ?', [transfer.id]);
    await page.goto('/items/transfers');
    await page.getByText(number).locator('visible=true').first().click();
    await expect(page.getByRole('button', { name: 'Dispatch' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: /delete/i }).click();
    await expect.poll(() => exists('stock_transfers', transfer.id)).toBe(false);
  });

  test('on a phone, a purchase bill and a party are deleted from their detail panel', async ({ page }) => {
    const rows = await makeRecords();
    const bill = rows.find((r) => r.name === 'purchase bill');
    const party = rows.find((r) => r.name === 'party');
    const [{ bill_number: billNumber }] = await db.query('SELECT bill_number FROM purchase_bills WHERE id = ?', [bill.id]);
    const [{ name }] = await db.query('SELECT name FROM parties WHERE id = ?', [party.id]);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const [path, label, table, id] of [['/purchases/bills', billNumber, 'purchase_bills', bill.id], ['/parties', name, 'parties', party.id]]) {
      await page.goto(path);
      const search = page.getByPlaceholder(/search/i).locator('visible=true').last();
      await search.fill(label);
      await page.getByRole('button').filter({ hasText: label }).first().click();
      await page.getByRole('button', { name: `Delete ${label}` }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: /delete/i }).click();
      await expect.poll(() => exists(table, id)).toBe(false);
    }
  });
});
