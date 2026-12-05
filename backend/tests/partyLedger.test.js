import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPartyLedgerEntries } from '../src/routes/parties.routes.js';

test('buildPartyLedgerEntries calculates chronological debit, credit, and running balances', () => {
  const { entries, totals } = buildPartyLedgerEntries(
    { id: 1, opening_balance: 500 },
    [{ id: 10, invoice_number: 'INV-10', invoice_date: '2026-04-05', grand_total: 1180, payment_status: 'PARTIAL' }],
    [{ id: 20, bill_number: 'PUR-20', vendor_invoice_no: 'V-20', bill_date: '2026-04-06', grand_total: 590 }],
    [
      { id: 30, direction: 'INCOMING', payment_date: '2026-04-08', amount: 1000, payment_mode: 'UPI', reference_no: 'UTR1', notes: '' },
      { id: 31, direction: 'OUTGOING', payment_date: '2026-04-09', amount: 590, payment_mode: 'NEFT_RTGS', reference_no: 'UTR2', notes: '' },
    ]
  );

  assert.equal(entries.length, 4);
  assert.equal(entries[0].runningBalance, 1680);
  assert.equal(entries[1].runningBalance, 1090);
  assert.equal(entries[2].runningBalance, 90);
  assert.equal(entries[3].runningBalance, 680);
  assert.equal(totals.openingBalance, 500);
  assert.equal(totals.totalDebit, 1770);
  assert.equal(totals.totalCredit, 1590);
  assert.equal(totals.closingBalance, 680);
});
