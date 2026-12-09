import { SALES_DOC_TYPES, sqlList } from './docTypes.js';
import { round2 } from './gstEngine.js';

/**
 * On-account settlement.
 *
 * A receipt (or payout) can be linked to one document directly
 * (payments.sales_invoice_id / purchase_bill_id), or recorded "on account"
 * against the party and then allocated to any number of open documents
 * through payment_allocations. The unallocated part of an on-account payment
 * is the party's advance, available for future invoices / bills.
 *
 * The party ledger is unaffected by allocation (the money was already
 * credited when received); allocation only decides which documents it paid.
 */

/** Sales documents that carry a receivable: invoices and debit notes. */
export const RECEIVABLE_DOC_TYPES = [...SALES_DOC_TYPES, 'DEBIT_NOTE'];
export const RECEIVABLE_DOC_SQL = sqlList(RECEIVABLE_DOC_TYPES);

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

function invoiceTarget(inv) {
  return Math.max(0, round2(Number(inv.grand_total || 0) + Number(inv.tcs_amount || 0) - Number(inv.tds_amount || 0) - Number(inv.credited_amount || 0)));
}
function billTarget(bill) {
  return Math.max(0, round2(Number(bill.grand_total || 0) + Number(bill.tcs_amount || 0) - Number(bill.tds_amount || 0) - Number(bill.returned_amount || 0)));
}
function status(target, paid, hasOtherReduction) {
  const balance = Math.max(0, round2(target - paid));
  if (balance <= 0.01) return { balance: 0, status: 'PAID' };
  return { balance, status: paid > 0.01 || hasOtherReduction ? 'PARTIAL' : 'UNPAID' };
}

/**
 * Adds `delta` (negative to reverse) to a sales document's paid amount.
 * Refuses to take a document above its open balance.
 */
export async function adjustInvoicePaid(conn, companyId, invoiceId, delta) {
  const [rows] = await conn.execute(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? FOR UPDATE`, [invoiceId, companyId]);
  if (!rows.length) throw fail('Invoice not found.', 404);
  const inv = rows[0];
  const target = invoiceTarget(inv);
  const open = Math.max(0, round2(target - Number(inv.paid_amount || 0)));
  if (delta > 0 && delta - open > 0.009) throw fail(`₹${round2(delta)} is more than the open balance of ₹${open} on ${inv.invoice_number}.`);
  const paid = Math.max(0, round2(Number(inv.paid_amount || 0) + delta));
  const s = status(target, paid, Number(inv.credited_amount || 0) > 0);
  await conn.execute(`UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, s.balance, s.status, inv.id]);
  return inv;
}

/** Same as adjustInvoicePaid for purchase bills. */
export async function adjustBillPaid(conn, companyId, billId, delta) {
  const [rows] = await conn.execute(`SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? FOR UPDATE`, [billId, companyId]);
  if (!rows.length) throw fail('Purchase bill not found.', 404);
  const bill = rows[0];
  const target = billTarget(bill);
  const open = Math.max(0, round2(target - Number(bill.paid_amount || 0)));
  if (delta > 0 && delta - open > 0.009) throw fail(`₹${round2(delta)} is more than the open balance of ₹${open} on ${bill.bill_number}.`);
  const paid = Math.max(0, round2(Number(bill.paid_amount || 0) + delta));
  const s = status(target, paid, Number(bill.returned_amount || 0) > 0);
  await conn.execute(`UPDATE purchase_bills SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, s.balance, s.status, bill.id]);
  return bill;
}

/** Amount of a payment not yet applied to any document. */
export async function unallocatedOf(conn, payment) {
  if (payment.sales_invoice_id || payment.purchase_bill_id) return 0;
  const [r] = await conn.execute(`SELECT COALESCE(SUM(amount), 0) AS used FROM payment_allocations WHERE payment_id = ?`, [payment.id]);
  return Math.max(0, round2(Number(payment.amount) - Number(r[0].used || 0)));
}

/** Open documents of a party, oldest first (the order used for automatic allocation). */
export async function openDocuments(conn, companyId, partyId, direction) {
  if (direction === 'OUTGOING') {
    const [rows] = await conn.execute(
      `SELECT id, bill_number AS number, 'PURCHASE_BILL' AS doc_type, bill_date AS doc_date, due_date, grand_total, paid_amount, balance_due
       FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND status = 'APPROVED' AND balance_due > 0.009
       ORDER BY COALESCE(due_date, bill_date) ASC, bill_date ASC, id ASC`,
      [companyId, partyId]
    );
    return rows;
  }
  const [rows] = await conn.execute(
    `SELECT id, invoice_number AS number, doc_type, invoice_date AS doc_date, due_date, grand_total, paid_amount, balance_due
     FROM sales_invoices WHERE company_id = ? AND party_id = ? AND status = 'FINALIZED' AND doc_type IN (${RECEIVABLE_DOC_SQL}) AND balance_due > 0.009
     ORDER BY COALESCE(due_date, invoice_date) ASC, invoice_date ASC, id ASC`,
    [companyId, partyId]
  );
  return rows;
}

/** On-account payments of a party that still have money left, oldest first. */
export async function openAdvances(conn, companyId, partyId, direction) {
  const [rows] = await conn.execute(
    `SELECT pay.*, ROUND(pay.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = pay.id), 0), 2) AS unallocated
     FROM payments pay
     WHERE pay.company_id = ? AND pay.party_id = ? AND pay.direction = ? AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL
     HAVING unallocated > 0.009
     ORDER BY pay.payment_date ASC, pay.id ASC`,
    [companyId, partyId, direction]
  );
  return rows;
}

/**
 * Applies an on-account payment to documents.
 * - allocations: [{ docId, amount }] chosen by the user, or
 * - auto: true → oldest open documents first until the money runs out.
 * Returns the allocations made.
 */
export async function allocatePayment(conn, companyId, payment, { allocations = null, auto = false, userId = null, date = null } = {}) {
  if (payment.sales_invoice_id || payment.purchase_bill_id) throw fail('This payment is already linked to a single document.');
  const outgoing = payment.direction === 'OUTGOING';
  let left = await unallocatedOf(conn, payment);
  const plan = [];
  if (auto) {
    for (const d of await openDocuments(conn, companyId, payment.party_id, payment.direction)) {
      if (left <= 0.009) break;
      const amt = round2(Math.min(left, Number(d.balance_due)));
      plan.push({ docId: d.id, amount: amt });
      left = round2(left - amt);
    }
  } else {
    const total = round2((allocations || []).reduce((s, a) => s + round2(a.amount), 0));
    if (total - left > 0.009) throw fail(`Allocations total ₹${total} but only ₹${left} of this payment is unallocated.`);
    for (const a of allocations || []) {
      const amt = round2(a.amount);
      if (!a.docId || !(amt > 0)) continue;
      plan.push({ docId: Number(a.docId), amount: amt });
    }
  }

  const made = [];
  const on = date || new Date().toISOString().slice(0, 10);
  for (const p of plan) {
    if (outgoing) {
      const bill = await adjustBillPaid(conn, companyId, p.docId, p.amount);
      if (Number(bill.vendor_id) !== Number(payment.party_id)) throw fail(`${bill.bill_number} belongs to another vendor.`);
      const [ins] = await conn.execute(
        `INSERT INTO payment_allocations (company_id, payment_id, purchase_bill_id, amount, allocated_on, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [companyId, payment.id, bill.id, p.amount, on, userId]
      );
      made.push({ id: ins.insertId, docId: bill.id, number: bill.bill_number, amount: p.amount });
    } else {
      const inv = await adjustInvoicePaid(conn, companyId, p.docId, p.amount);
      if (Number(inv.party_id) !== Number(payment.party_id)) throw fail(`${inv.invoice_number} belongs to another customer.`);
      if (inv.status !== 'FINALIZED' || !RECEIVABLE_DOC_TYPES.includes(inv.doc_type)) throw fail(`${inv.invoice_number} cannot receive payments.`);
      const [ins] = await conn.execute(
        `INSERT INTO payment_allocations (company_id, payment_id, sales_invoice_id, amount, allocated_on, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [companyId, payment.id, inv.id, p.amount, on, userId]
      );
      made.push({ id: ins.insertId, docId: inv.id, number: inv.invoice_number, amount: p.amount });
    }
  }
  return made;
}

/**
 * Applies a party's advances (oldest first) to one document, up to its balance.
 * Used by "Apply advance" on an invoice / bill.
 */
export async function applyAdvancesToDocument(conn, companyId, { invoiceId = null, billId = null, userId = null }) {
  const outgoing = Boolean(billId);
  const [docRows] = outgoing
    ? await conn.execute(`SELECT id, vendor_id AS party_id, balance_due FROM purchase_bills WHERE id = ? AND company_id = ? AND status = 'APPROVED'`, [billId, companyId])
    : await conn.execute(`SELECT id, party_id, balance_due FROM sales_invoices WHERE id = ? AND company_id = ? AND status = 'FINALIZED' AND doc_type IN (${RECEIVABLE_DOC_SQL})`, [invoiceId, companyId]);
  if (!docRows.length) throw fail('Document not found or not open for payment.', 404);
  let need = round2(Number(docRows[0].balance_due));
  if (need <= 0.009) throw fail('Nothing is due on this document.');
  const made = [];
  for (const adv of await openAdvances(conn, companyId, docRows[0].party_id, outgoing ? 'OUTGOING' : 'INCOMING')) {
    if (need <= 0.009) break;
    const amt = round2(Math.min(need, Number(adv.unallocated)));
    made.push(...(await allocatePayment(conn, companyId, adv, { allocations: [{ docId: docRows[0].id, amount: amt }], userId })));
    need = round2(need - amt);
  }
  if (!made.length) throw fail('This party has no unadjusted advance.');
  return made;
}

/** Removes allocations (by id, payment, invoice or bill) and gives the money back to the advance. */
export async function releaseAllocations(conn, companyId, { allocationId = null, paymentId = null, invoiceId = null, billId = null }) {
  let where = 'company_id = ?';
  const params = [companyId];
  if (allocationId) { where += ' AND id = ?'; params.push(allocationId); }
  if (paymentId) { where += ' AND payment_id = ?'; params.push(paymentId); }
  if (invoiceId) { where += ' AND sales_invoice_id = ?'; params.push(invoiceId); }
  if (billId) { where += ' AND purchase_bill_id = ?'; params.push(billId); }
  const [rows] = await conn.execute(`SELECT * FROM payment_allocations WHERE ${where}`, params);
  for (const a of rows) {
    if (a.sales_invoice_id) await adjustInvoicePaid(conn, companyId, a.sales_invoice_id, -Number(a.amount)).catch(() => {});
    if (a.purchase_bill_id) await adjustBillPaid(conn, companyId, a.purchase_bill_id, -Number(a.amount)).catch(() => {});
    await conn.execute(`DELETE FROM payment_allocations WHERE id = ?`, [a.id]);
  }
  return rows;
}
