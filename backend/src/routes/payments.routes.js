import { Router } from 'express';
import { assertBranchAllowed, branchFilter, branchScope, guardDocs, noteBranch, resolveBranch } from '../services/branchService.js';
import {
  RECEIVABLE_DOC_SQL,
  adjustBillPaid,
  adjustInvoicePaid,
  allocatePayment,
  applyAdvancesToDocument,
  openAdvances,
  openDocuments,
  releaseAllocations,
} from '../services/settlementService.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requireRecordPermission } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { sendMail } from '../services/mailService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(branchScope(), guardDocs([[/^\/remind\/(\d+)/, 'sales_invoices'], [/^\/(\d+)(?:\/|$)/, 'payments']]));
router.use(requireRecordPermission('payments.write'));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const { direction, search, mode, fromDate, toDate } = req.query;
    let sql = `
      SELECT pay.*, p.name AS party_name, p.gstin AS party_gstin,
             si.invoice_number, pb.bill_number
      FROM payments pay
      JOIN parties p ON p.id = pay.party_id
      LEFT JOIN sales_invoices si ON si.id = pay.sales_invoice_id
      LEFT JOIN purchase_bills pb ON pb.id = pay.purchase_bill_id
      WHERE pay.company_id = ?
    `;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'pay');
    sql += bf.sql;
    params.push(...bf.params);
    if (direction && direction !== 'ALL') {
      sql += ` AND pay.direction = ?`;
      params.push(direction);
    }
    if (mode && mode !== 'ALL') {
      sql += ` AND pay.payment_mode = ?`;
      params.push(mode);
    }
    if (fromDate) {
      sql += ` AND pay.payment_date >= ?`;
      params.push(fromDate);
    }
    if (toDate) {
      sql += ` AND pay.payment_date <= ?`;
      params.push(toDate);
    }
    if (search && String(search).trim()) {
      const term = `%${String(search).trim()}%`;
      sql += ` AND (p.name LIKE ? OR pay.reference_no LIKE ? OR si.invoice_number LIKE ? OR pb.bill_number LIKE ?)`;
      params.push(term, term, term, term);
    }
    sql += ` ORDER BY pay.payment_date DESC, pay.id DESC`;
    const payments = await query(sql, params);

    // On-account payments: which documents they were applied to, and what is left.
    const allocs = await query(
      `SELECT a.*, si.invoice_number, pb.bill_number
       FROM payment_allocations a
       LEFT JOIN sales_invoices si ON si.id = a.sales_invoice_id
       LEFT JOIN purchase_bills pb ON pb.id = a.purchase_bill_id
       WHERE a.company_id = ? ORDER BY a.id ASC`,
      [req.company.id]
    );
    const byPayment = new Map();
    for (const a of allocs) {
      if (!byPayment.has(a.payment_id)) byPayment.set(a.payment_id, []);
      byPayment.get(a.payment_id).push(a);
    }
    for (const pay of payments) {
      const list = byPayment.get(pay.id) || [];
      const onAccount = !pay.sales_invoice_id && !pay.purchase_bill_id;
      const used = round2(list.reduce((t, a) => t + Number(a.amount), 0));
      pay.on_account = onAccount;
      pay.allocations = list;
      pay.unallocated_amount = onAccount ? Math.max(0, round2(Number(pay.amount) - used)) : 0;
    }
    const advances = await query(
      `SELECT p.id AS party_id, p.name AS party_name, pay.direction,
              ROUND(SUM(pay.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = pay.id), 0)), 2) AS unallocated
       FROM payments pay JOIN parties p ON p.id = pay.party_id
       WHERE pay.company_id = ? AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL
       GROUP BY p.id, p.name, pay.direction
       HAVING unallocated > 0.009
       ORDER BY unallocated DESC`,
      [req.company.id]
    );

    const receivables = await query(
      `SELECT si.id, si.invoice_number, si.doc_type, si.public_token, si.invoice_date, si.due_date, si.grand_total, si.paid_amount, si.balance_due, si.payment_status, p.id AS party_id, p.name AS party_name, p.email AS party_email, p.phone AS party_phone
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${RECEIVABLE_DOC_SQL}) AND si.balance_due > 0
       ORDER BY si.due_date ASC`,
      [req.company.id]
    );

    const payables = await query(
      `SELECT pb.id, pb.bill_number, pb.vendor_invoice_no, pb.bill_date, pb.due_date, pb.grand_total, pb.paid_amount, pb.balance_due, pb.payment_status, p.id AS party_id, p.name AS party_name
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED' AND pb.balance_due > 0
       ORDER BY pb.due_date ASC`,
      [req.company.id]
    );

    res.json({ payments, receivables, payables, advances });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const {
      direction = 'INCOMING',
      partyId,
      salesInvoiceId = null,
      purchaseBillId = null,
      paymentDate,
      amount,
      paymentMode = 'UPI',
      referenceNo = '',
      notes = '',
      allocations = null, // on-account: [{ docId, amount }]
      autoAllocate = false, // on-account: settle oldest open documents first
      advanceGstRate = null, // advance received for services: GST is due on it when received
    } = req.body;

    const payAmount = round2(amount);
    if (!partyId || !payAmount || payAmount <= 0) {
      return res.status(400).json({ error: 'Party and valid positive payment amount are required.' });
    }
    if (!['INCOMING', 'OUTGOING'].includes(direction)) return res.status(400).json({ error: 'Invalid direction.' });
    const party = await query(`SELECT id FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [partyId, req.company.id]);
    if (!party.length) return res.status(404).json({ error: 'Party not found.' });
    const linkedInvoice = direction === 'INCOMING' ? salesInvoiceId || null : null;
    const linkedBill = direction === 'OUTGOING' ? purchaseBillId || null : null;
    // A payment against a document belongs to that document's branch; otherwise to the picked branch.
    let payBranchId;
    if (linkedInvoice || linkedBill) {
      const doc = await query(
        linkedInvoice ? `SELECT branch_id FROM sales_invoices WHERE id = ? AND company_id = ?` : `SELECT branch_id FROM purchase_bills WHERE id = ? AND company_id = ?`,
        [linkedInvoice || linkedBill, req.company.id]
      );
      if (doc.length) {
        await assertBranchAllowed(req, doc[0].branch_id);
        payBranchId = doc[0].branch_id || (await resolveBranch(req, null)).id;
      }
    }
    if (!payBranchId) payBranchId = (await resolveBranch(req)).id;
    noteBranch(payBranchId);

    const result = await withTransaction(async (conn) => {
      const payDate = paymentDate || new Date().toISOString().slice(0, 10);
      const [ins] = await conn.execute(
        `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, purchase_bill_id, payment_date, amount, payment_mode, reference_no, notes, created_by, advance_gst_rate)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.company.id, direction, partyId, linkedInvoice, linkedBill, payDate, payAmount, paymentMode, referenceNo, notes, req.user.id,
          direction === 'INCOMING' && !linkedInvoice && [5, 12, 18, 28].includes(Number(advanceGstRate)) ? Number(advanceGstRate) : null]
      );
      await conn.execute(`UPDATE payments SET branch_id = ? WHERE id = ?`, [payBranchId, ins.insertId]);

      if (linkedInvoice) {
        const inv = await adjustInvoicePaid(conn, req.company.id, linkedInvoice, payAmount);
        if (Number(inv.party_id) !== Number(partyId)) throw Object.assign(new Error('That invoice belongs to another customer.'), { status: 400 });
      }
      if (linkedBill) {
        const bill = await adjustBillPaid(conn, req.company.id, linkedBill, payAmount);
        if (Number(bill.vendor_id) !== Number(partyId)) throw Object.assign(new Error('That bill belongs to another vendor.'), { status: 400 });
      }

      let allocated = [];
      if (!linkedInvoice && !linkedBill && (autoAllocate || (Array.isArray(allocations) && allocations.length))) {
        const [rows] = await conn.execute(`SELECT * FROM payments WHERE id = ?`, [ins.insertId]);
        allocated = await allocatePayment(conn, req.company.id, rows[0], {
          allocations: Array.isArray(allocations) ? allocations : null,
          auto: Boolean(autoAllocate) && !(Array.isArray(allocations) && allocations.length),
          userId: req.user.id,
          date: payDate,
        });
      }
      const usedAmt = round2(allocated.reduce((t, a) => t + a.amount, 0));
      return {
        paymentId: ins.insertId,
        allocations: allocated,
        unallocated: linkedInvoice || linkedBill ? 0 : round2(payAmount - usedAmt),
      };
    });
    const paymentId = result.paymentId;

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PAYMENT',
      entityId: paymentId,
      action: 'PAYMENT_RECORDED',
      details: { direction, amount: payAmount, paymentMode, onAccount: !linkedInvoice && !linkedBill, allocations: result.allocations, unallocated: result.unallocated },
    });

    await createNotification({
      companyId: req.company.id,
      userId: req.user.id,
      category: 'PAYMENT',
      title: direction === 'INCOMING' ? 'Customer receipt recorded' : 'Vendor payout recorded',
      message: `₹${payAmount.toLocaleString('en-IN')} recorded via ${paymentMode}.`,
      linkPath: '/payments',
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/** Open documents and unadjusted advances of one party (for the allocation screen). */
router.get('/open-items', async (req, res, next) => {
  try {
    const partyId = Number(req.query.partyId);
    const direction = req.query.direction === 'OUTGOING' ? 'OUTGOING' : 'INCOMING';
    if (!partyId) return res.status(400).json({ error: 'partyId is required.' });
    const data = await withTransaction(async (conn) => ({
      documents: await openDocuments(conn, req.company.id, partyId, direction),
      advances: await openAdvances(conn, req.company.id, partyId, direction),
    }));
    const advanceTotal = round2(data.advances.reduce((t, a) => t + Number(a.unallocated), 0));
    const dueTotal = round2(data.documents.reduce((t, d) => t + Number(d.balance_due), 0));
    res.json({ ...data, advanceTotal, dueTotal });
  } catch (err) {
    next(err);
  }
});

/** Apply an on-account payment to documents: { allocations: [{docId, amount}] } or { auto: true }. */
router.post('/:id/allocate', async (req, res, next) => {
  try {
    const made = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(`SELECT * FROM payments WHERE id = ? AND company_id = ? FOR UPDATE`, [req.params.id, req.company.id]);
      if (!rows.length) throw Object.assign(new Error('Payment not found.'), { status: 404 });
      return allocatePayment(conn, req.company.id, rows[0], {
        allocations: Array.isArray(req.body?.allocations) ? req.body.allocations : null,
        auto: Boolean(req.body?.auto),
        userId: req.user.id,
      });
    });
    if (!made.length) return res.status(400).json({ error: 'Nothing was allocated — no open documents or no amount left on this payment.' });
    await logAudit({
      companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name,
      entityType: 'PAYMENT', entityId: Number(req.params.id), action: 'PAYMENT_ALLOCATED', details: { allocations: made },
    });
    res.json({ allocations: made });
  } catch (err) {
    next(err);
  }
});

/** Use the party's advance(s) to settle one invoice / bill: { invoiceId } or { billId }. */
router.post('/apply-advance', async (req, res, next) => {
  try {
    const invoiceId = req.body?.invoiceId ? Number(req.body.invoiceId) : null;
    const billId = req.body?.billId ? Number(req.body.billId) : null;
    if (!invoiceId === !billId) return res.status(400).json({ error: 'Send either invoiceId or billId.' });
    const made = await withTransaction((conn) => applyAdvancesToDocument(conn, req.company.id, { invoiceId, billId, userId: req.user.id }));
    await logAudit({
      companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name,
      entityType: invoiceId ? 'SALES_INVOICE' : 'PURCHASE_BILL', entityId: invoiceId || billId, action: 'ADVANCE_APPLIED', details: { allocations: made },
    });
    res.json({ allocations: made, applied: round2(made.reduce((t, a) => t + a.amount, 0)) });
  } catch (err) {
    next(err);
  }
});

/** Undo one allocation: the document becomes due again and the money returns to the advance. */
router.delete('/allocations/:allocationId', async (req, res, next) => {
  try {
    const docs = await query(
      `SELECT COALESCE(si.branch_id, pb.branch_id) AS branch_id
       FROM payment_allocations a LEFT JOIN sales_invoices si ON si.id = a.sales_invoice_id LEFT JOIN purchase_bills pb ON pb.id = a.purchase_bill_id
       WHERE a.id = ? AND a.company_id = ?`,
      [req.params.allocationId, req.company.id]
    );
    if (!docs.length) return res.status(404).json({ error: 'Allocation not found.' });
    await assertBranchAllowed(req, docs[0].branch_id);
    const released = await withTransaction((conn) => releaseAllocations(conn, req.company.id, { allocationId: Number(req.params.allocationId) }));
    if (!released.length) return res.status(404).json({ error: 'Allocation not found.' });
    await logAudit({
      companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name,
      entityType: 'PAYMENT', entityId: released[0].payment_id, action: 'PAYMENT_ALLOCATION_REMOVED', details: { allocation: released[0] },
    });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT * FROM payments WHERE id = ? AND company_id = ? LIMIT 1`,
        [req.params.id, req.company.id]
      );
      if (!rows.length) return null;
      const pay = rows[0];
      const payAmt = round2(Number(pay.amount || 0));
      // Money applied from this payment goes back onto the documents' balances.
      await releaseAllocations(conn, req.company.id, { paymentId: pay.id });
      if (pay.sales_invoice_id) await adjustInvoicePaid(conn, req.company.id, pay.sales_invoice_id, -payAmt).catch(() => {});
      if (pay.purchase_bill_id) await adjustBillPaid(conn, req.company.id, pay.purchase_bill_id, -payAmt).catch(() => {});

      await conn.execute(`DELETE FROM payments WHERE id = ? AND company_id = ?`, [pay.id, req.company.id]);
      return pay;
    });

    if (!deleted) return res.status(404).json({ error: 'Payment record not found.' });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PAYMENT',
      entityId: deleted.id,
      action: 'PAYMENT_DELETED',
      details: { direction: deleted.direction, amount: deleted.amount },
    });

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/remind/:salesInvoiceId', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT si.*, p.name AS party_name, p.email AS party_email
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       WHERE si.id = ? AND si.company_id = ? LIMIT 1`,
      [req.params.salesInvoiceId, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invoice not found.' });
    const inv = rows[0];
    if (Number(inv.balance_due || 0) <= 0) {
      return res.status(409).json({ error: 'Invoice is already fully paid.' });
    }
    const targetEmail = String(req.body?.toEmail || inv.party_email || '').trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      return res.status(400).json({ error: 'Customer email address is required to send a payment reminder.' });
    }

    const companyName = req.company.name || 'TechX Invoice AI';
    const balanceFormatted = `₹${Number(inv.balance_due || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    const dueStr = inv.due_date ? String(inv.due_date).slice(0, 10) : String(inv.invoice_date || '').slice(0, 10);
    const subject = `Payment Reminder: Invoice ${inv.invoice_number} (${balanceFormatted} due) — ${companyName}`;
    const text = [
      `Dear ${inv.party_name},`,
      '',
      `This is a gentle reminder regarding your pending invoice ${inv.invoice_number} from ${companyName}.`,
      `Balance Due: ${balanceFormatted}`,
      `Due Date: ${dueStr}`,
      '',
      'Kindly arrange the payment at your earliest convenience. Please ignore this message if already paid.',
      '',
      `Regards,`,
      companyName,
    ].join('\n');
    const html = `
      <div style="font-family: Arial, sans-serif; color: #1e293b; max-width: 560px; line-height: 1.6;">
        <h2 style="margin-bottom: 8px; color: #0f172a;">Payment Reminder</h2>
        <p>Dear <strong>${inv.party_name}</strong>,</p>
        <p>This is a friendly reminder regarding your outstanding invoice from <strong>${companyName}</strong>:</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; margin: 14px 0;">
          <div><strong>Invoice #:</strong> ${inv.invoice_number}</div>
          <div><strong>Balance Due:</strong> ${balanceFormatted}</div>
          <div><strong>Due Date:</strong> ${dueStr}</div>
        </div>
        <p>Please arrange payment at your earliest convenience. If you have already paid, kindly ignore this reminder.</p>
        <p style="margin-top: 20px;">Regards,<br/><strong>${companyName}</strong></p>
      </div>
    `;

    await sendMail({
      to: targetEmail,
      subject,
      text,
      html,
      fromName: companyName,
      replyTo: req.company.email || undefined,
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'SALES_INVOICE',
      entityId: inv.id,
      action: 'PAYMENT_REMINDER_SENT',
      details: { invoiceNumber: inv.invoice_number, toEmail: targetEmail, balanceDue: inv.balance_due },
    });

    await createNotification({
      companyId: req.company.id,
      userId: req.user.id,
      category: 'PAYMENT',
      title: 'Payment reminder emailed',
      message: `Sent reminder for ${inv.invoice_number} (${balanceFormatted}) to ${targetEmail}.`,
      linkPath: '/payments',
    });

    res.json({ success: true, toEmail: targetEmail, invoiceNumber: inv.invoice_number });
  } catch (err) {
    next(err);
  }
});

export default router;
