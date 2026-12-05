import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDateFilter } from '../src/services/assistantService.js';

test('resolveDateFilter resolves today, this month, last month, and overall windows', () => {
  const today = resolveDateFilter('Show sales today', 'si.invoice_date');
  assert.equal(today.label, 'today');
  assert.equal(today.params.length, 1);

  const month = resolveDateFilter('How much did I sell this month?', 'si.invoice_date');
  assert.equal(month.label, 'this month');
  assert.equal(month.params.length, 2);

  const lastMonth = resolveDateFilter('Expenses last month', 'expense_date');
  assert.equal(lastMonth.label, 'last month');
  assert.equal(lastMonth.params.length, 2);

  const all = resolveDateFilter('All time sales', 'si.invoice_date');
  assert.equal(all.label, 'overall');
  assert.equal(all.sql, '');
});
