import { test, expect } from '@playwright/test';
import { api, state } from './helpers.js';

// These tests switch the shared test company's GST status, so they run in order and put it back afterwards.
test.describe.configure({ mode: 'serial' });

const GSTIN = '27AAPFU0939F1ZV';

async function setGstStatus(gstRegType, extra = {}) {
  const r = await api('/company/settings', { method: 'PUT', body: { gst_reg_type: gstRegType, ...extra } });
  expect(r.status, JSON.stringify(r)).toBe(200);
  return r.company;
}

async function addProductLine(page) {
  const s = state();
  await page.locator('select', { has: page.locator('option', { hasText: 'Select customer' }) }).selectOption(String(s.customer.id));
  await page.getByPlaceholder('Search or type a product…').first().fill(String(s.stamp));
  await expect(page.getByRole('option', { name: new RegExp(String(s.stamp)) })).not.toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('input[value="1250"], input[value="1250.00"]').first()).toBeVisible();
}

test.afterAll(async () => {
  await setGstStatus('REGULAR', { gstin: GSTIN });
});

test('not GST-registered: settings keep both GST fields in step and drop the GSTIN', async () => {
  const company = await setGstStatus('UNREGISTERED');
  expect(company.gst_registered).toBe(0);
  expect(company.gst_reg_type).toBe('UNREGISTERED');
  expect(company.gstin || '').toBe('');
});

test('not GST-registered: new invoice is a Bill of Supply with no GST', async ({ page }) => {
  await page.goto('/sales/new?docType=TAX_INVOICE');
  await expect(page.getByText('Your business is not GST-registered')).toBeVisible();
  const typeSelect = page.locator('select', { has: page.locator('option', { hasText: 'Quotation / Estimate' }) });
  await expect(typeSelect).toHaveValue('BILL_OF_SUPPLY');
  await expect(typeSelect.locator('option', { hasText: 'B2B Tax Invoice' })).toHaveCount(0);
  await expect(typeSelect.locator('option', { hasText: 'B2C Retail Invoice' })).toHaveCount(0);

  await addProductLine(page);
  await expect(page.getByText('No GST on this document')).toBeVisible();
  await page.getByRole('button', { name: 'Approve & Finalize' }).click();

  await expect(page).toHaveURL(/\/sales\/\d+$/);
  await expect(page.getByText('1,250.00').first()).toBeVisible(); // no 18% added
  await expect(page.getByText('1,475.00')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(`GST - ${GSTIN}`);
  await expect(page.getByRole('button', { name: /e-invoice/i })).toHaveCount(0);
});

test('not GST-registered: the API refuses a numbered tax invoice and makes quotations tax-free', async () => {
  const s = state();
  const items = [{ itemId: s.item.id, itemName: s.item.name, hsnSac: '8544', qty: 1, rate: 1000, gstRate: 18, unit: 'Nos', lineType: 'PRODUCT' }];
  const tax = await api('/sales', { method: 'POST', body: { invoiceNumber: `ZZ-TX-${s.stamp}`, partyId: s.customer.id, docType: 'TAX_INVOICE', status: 'FINALIZED', items } });
  expect(tax.status).toBe(400);
  expect(tax.error).toMatch(/Bill of Supply/);

  const qn = await api('/sales/next-number?docType=QUOTATION');
  const quote = await api('/sales', { method: 'POST', body: { invoiceNumber: qn.invoiceNumber, partyId: s.customer.id, docType: 'QUOTATION', status: 'FINALIZED', items } });
  expect(quote.status, JSON.stringify(quote)).toBe(201);
  expect(Number(quote.invoice.grand_total)).toBe(1000);

  // Converting it to an invoice gives a Bill of Supply, not a tax invoice.
  const conv = await api(`/sales/${quote.invoice.id}/convert-to-invoice`, { method: 'POST', body: { targetDocType: 'TAX_INVOICE' } });
  expect(conv.status, JSON.stringify(conv)).toBe(201);
  const converted = await api(`/sales/${conv.invoiceId}`);
  expect(converted.invoice.doc_type).toBe('BILL_OF_SUPPLY');
  expect(Number(converted.invoice.grand_total)).toBe(1000);
});

test('composition dealer: GSTIN kept and the composition declaration is printed', async ({ page }) => {
  const company = await setGstStatus('COMPOSITION', { gstin: GSTIN });
  expect(company.gst_registered).toBe(1);
  expect(company.gstin).toBe(GSTIN);

  await page.goto('/sales/new');
  await expect(page.getByText('composition scheme').first()).toBeVisible();
  await addProductLine(page);
  await expect(page.getByText('Composition taxable person, not eligible to collect tax on supplies').first()).toBeVisible();
  await expect(page.getByText(`GST - ${GSTIN}`).first()).toBeVisible();
});

test('settings page offers the three GST registration types and hides GSTIN when not registered', async ({ page }) => {
  await setGstStatus('UNREGISTERED');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Company profile' }).click();
  const reg = page.locator('select', { has: page.locator('option', { hasText: 'Composition scheme' }) });
  await expect(reg).toHaveValue('UNREGISTERED');
  await expect(page.getByText('GSTIN', { exact: true })).toHaveCount(0);
  await reg.selectOption('REGULAR');
  await expect(page.getByText('GSTIN', { exact: true })).toBeVisible();
});
