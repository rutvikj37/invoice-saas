import { test, expect } from '@playwright/test';
import { api, state } from './helpers.js';

// Typed key by key (not fill) because the bug was a 0 that came back while typing.
test('opening stock: the default 0 goes away when you type, and comes back if left empty', async ({ page }) => {
  const name = `Number box ${Date.now()}`;
  await page.goto('/items');
  await page.getByRole('button', { name: /add product|new product|add item/i }).first().click();
  const stock = page.getByLabel('Opening stock');
  await expect(stock).toHaveValue('0');
  await stock.click();
  await expect(stock).toHaveValue('');
  await page.keyboard.type('25');
  await expect(stock).toHaveValue('25');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(stock).toHaveValue('');
  await page.keyboard.press('Tab');
  await expect(stock).toHaveValue('0');
  await stock.click();
  await page.keyboard.type('12.5');
  await page.keyboard.press('Tab');
  await expect(stock).toHaveValue('12.5');
  await page.getByLabel(/name/i).first().fill(name);
  await page.getByLabel(/sale price/i).fill('10');
  await page.getByRole('button', { name: /^(save|add|create)/i }).last().click();
  await expect.poll(async () => Number((await api(`/items?search=${encodeURIComponent(name)}`)).items?.[0]?.stock_qty)).toBe(12.5);
});

test('invoice line: quantity and rate can be cleared and retyped', async ({ page }) => {
  await page.goto('/sales/new?docType=TAX_INVOICE');
  await page.getByPlaceholder('Search or type a product…').first().fill(String(state().stamp));
  await expect(page.getByRole('option', { name: new RegExp(String(state().stamp)) })).not.toHaveCount(0);
  await page.keyboard.press('Enter');
  const rate = page.locator('input[type="number"][value="1250"]').first();
  await expect(rate).toBeVisible();
  const box = await rate.elementHandle();
  await box.click();
  await page.keyboard.press('End');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  expect(await box.inputValue()).toBe('');
  await page.keyboard.type('80.05');
  expect(await box.inputValue()).toBe('80.05');
});

test('payment amount is still capped at the open balance while typing', async ({ page }) => {
  const s = state();
  const n = await api('/sales/next-number?docType=TAX_INVOICE');
  const { invoice } = await api('/sales', { method: 'POST', body: { invoiceNumber: n.invoiceNumber, partyId: s.customer.id, docType: 'TAX_INVOICE', status: 'FINALIZED', items: [{ itemId: s.item.id, itemName: s.item.name, hsnSac: '8544', qty: 1, rate: 100, gstRate: 18, unit: 'Nos', lineType: 'PRODUCT' }] } });
  await page.goto(`/sales/${invoice.id}`);
  await page.getByRole('button', { name: 'Record Payment' }).click();
  const amount = page.locator('input[type="number"]').first();
  await amount.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('999');
  await expect(amount).toHaveValue('118');
});
