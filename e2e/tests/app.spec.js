import { test, expect } from '@playwright/test';
import { api, makeInvoice } from './helpers.js';

test('product needs a sale price (GST_007)', async ({ page }) => {
  await page.goto('/items');
  const r = await api('/items', { method: 'POST', body: { name: 'No price item' } });
  expect(r.status).toBe(400);
  expect(r.error).toMatch(/Sale price/);
});

test('notifications close on an outside click (GST_009)', async ({ page }) => {
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Notifications' }).click();
  // The panel's title ("Mark all read" shows only when something is unread).
  const panel = page.locator('span.font-title', { hasText: 'Notifications' });
  await expect(panel).toBeVisible();
  await page.mouse.click(700, 500);
  await expect(panel).toBeHidden();
});

test('sidebar keeps its scroll position across pages (GST_008)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 600 });
  await page.goto('/dashboard');
  const nav = page.locator('aside nav').first();
  await nav.evaluate((el) => { el.scrollTop = 250; el.dispatchEvent(new Event('scroll')); });
  const top = await nav.evaluate((el) => el.scrollTop);
  test.skip(top === 0, 'sidebar is not scrollable at this size');
  await page.locator('aside nav a[href="/items/adjustments"]').click();
  await expect(page).toHaveURL(/adjustments/);
  await expect.poll(() => page.locator('aside nav').first().evaluate((el) => el.scrollTop)).toBe(top);
});

test('GST returns page shows the GSTR-1 check, and exports parse', async ({ page }) => {
  await makeInvoice(2);
  await page.goto('/reports?view=gst&tab=GSTR1');
  await expect(page.getByText(/GSTR-1 check/)).toBeVisible();
  const month = new Date().toISOString().slice(0, 7);
  const g1 = await api(`/reports/gstr1/json?month=${month}`, { raw: true });
  const j = JSON.parse(g1.text);
  expect(j.hsn.hsn_b2c.length + j.hsn.hsn_b2b.length).toBeGreaterThan(0);
  expect(g1.text).not.toContain('null');
  const tally = await api('/reports/export/tally-xml', { raw: true });
  expect(tally.text).toContain('<LEDGER NAME=');
  expect(tally.text).toContain('<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>');
});
