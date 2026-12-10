import { test, expect } from '@playwright/test';
import { makeInvoice, state } from './helpers.js';

test('create and finalize a tax invoice from the form', async ({ page }) => {
  const s = state();
  await page.goto('/sales/new');
  await page.locator('select', { has: page.locator('option', { hasText: 'Select customer' }) }).selectOption(String(s.customer.id));

  // Clearing the ship-to box must never leave "undefined" anywhere (GST_005).
  const shipTo = page.getByPlaceholder('Leave empty if same as billing address');
  await shipTo.fill('Temp address');
  await shipTo.fill('');

  await page.getByPlaceholder('Search or type a product…').first().fill(String(s.stamp));
  await expect(page.getByRole('option', { name: new RegExp(String(s.stamp)) })).not.toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('input[value="1250"], input[value="1250.00"]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Approve & Finalize' }).click();

  await expect(page).toHaveURL(/\/sales\/\d+$/);
  await expect(page.getByText(/E2E\/\d+/).first()).toBeVisible();
  await expect(page.getByText('1,475.00').first()).toBeVisible(); // 1250 + 18% GST
  await expect(page.locator('body')).not.toContainText(/undefined/i);
});

test('print shows only the invoice: no scrollbar, nothing cut, one page (GST_001 / GST_003)', async ({ page }) => {
  const inv = await makeInvoice(6);
  // Keep the print copy on screen: stub the dialog and skip the clean-up timer it schedules.
  await page.addInitScript(() => {
    window.print = () => {
      window.__printed = true;
      const realSetTimeout = window.setTimeout;
      window.setTimeout = () => { window.setTimeout = realSetTimeout; return 0; };
    };
  });
  await page.goto(`/sales/${inv.id}`);
  await page.getByRole('button', { name: 'Print' }).first().click();
  await expect.poll(() => page.evaluate(() => window.__printed === true)).toBe(true);
  await page.emulateMedia({ media: 'print' });

  const layout = await page.evaluate(() => {
    const root = document.getElementById('print-root');
    const shown = [...document.body.children].filter((e) => e !== root && getComputedStyle(e).display !== 'none' && e.tagName !== 'SCRIPT');
    const scrollers = [...root.querySelectorAll('*')].filter((e) => {
      const ox = getComputedStyle(e).overflowX;
      return (ox === 'auto' || ox === 'scroll') && e.scrollWidth > e.clientWidth + 1;
    });
    return { hasRoot: !!root, otherVisible: shown.map((e) => e.tagName + '#' + e.id), scrollers: scrollers.length, wide: root.scrollWidth - root.clientWidth };
  });
  expect(layout.hasRoot).toBe(true);
  expect(layout.otherVisible).toEqual([]);
  expect(layout.scrollers).toBe(0);
  expect(layout.wide).toBeLessThanOrEqual(1);

  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
  const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length;
  expect(pages, 'a 6-line invoice fits on one page').toBe(1);
});
