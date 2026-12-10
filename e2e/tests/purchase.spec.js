import { test, expect } from '@playwright/test';
import { api, state } from './helpers.js';

async function openForm(page) {
  const s = state();
  await page.goto('/purchases/manual');
  await page.locator('select', { has: page.locator('option', { hasText: s.vendor.name }) }).first().selectOption(String(s.vendor.id));
  await page.getByPlaceholder('BST/25-26/910').fill(`V-${Date.now()}`);
  return s;
}
const billsFor = async (vendorId) => ((await api('/purchases/bills')).bills || []).filter((b) => b.vendor_id === vendorId).length;

test('manual purchase rejects a numbers-only item name (GST_006)', async ({ page }) => {
  const s = await openForm(page);
  const before = await billsFor(s.vendor.id);
  await page.getByPlaceholder('Type or search catalog item...').first().fill('12345');
  await page.keyboard.press('Escape');
  await page.locator('input[type="number"][min="0.01"]').last().fill('100');
  await page.getByRole('button', { name: 'Save Purchase Bill' }).click();
  await expect(page.getByText(/cannot be only numbers/)).toBeVisible();
  expect(await billsFor(s.vendor.id)).toBe(before);
});

test('manual purchase needs a rate above zero (GST_006)', async ({ page }) => {
  const s = await openForm(page);
  const before = await billsFor(s.vendor.id);
  await page.getByPlaceholder('Type or search catalog item...').first().fill('Cement bags');
  await page.keyboard.press('Escape');
  const rate = page.locator('input[type="number"][min="0.01"]').last();
  await rate.fill('0');
  await page.getByRole('button', { name: 'Save Purchase Bill' }).click();
  const blocked = await rate.evaluate((el) => !el.checkValidity());
  if (!blocked) await expect(page.getByText(/Rate is required/)).toBeVisible();
  expect(await billsFor(s.vendor.id)).toBe(before);
});

test('manual purchase saves a valid bill', async ({ page }) => {
  const s = await openForm(page);
  const before = await billsFor(s.vendor.id);
  await page.getByPlaceholder('Type or search catalog item...').first().fill('Cement bags');
  await page.keyboard.press('Escape');
  await page.locator('input[type="number"][min="0.01"]').last().fill('350');
  await page.getByRole('button', { name: 'Save Purchase Bill' }).click();
  await expect.poll(() => billsFor(s.vendor.id)).toBe(before + 1);
});
