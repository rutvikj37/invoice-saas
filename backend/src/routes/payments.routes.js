import { Router } from 'express';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { sendMail } from '../services/mailService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('payments.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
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

    const receivables = await query(
      `SELECT si.id, si.invoice_number, si.doc_type, si.public_token, si.invoice_date, si.due_date, si.grand_total, si.paid_amount, si.balance_due, si.payment_status, p.id AS party_id, p.name AS party_name, p.email AS party_email, p.phone AS party_phone
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.balance_due > 0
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

    res.json({ payments, receivables, payables });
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
    } = req.body;

    const payAmount = round2(amount);
    if (!partyId || !payAmount || payAmount <= 0) {
      return res.status(400).json({ error: 'Party and valid positive payment amount are required.' });
    }

    const paymentId = await withTransaction(async (conn) => {
      const [ins] = await conn.execute(
        `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, purchase_bill_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.company.id,
          direction,
          partyId,
          salesInvoiceId || null,
          purchaseBillId || null,
          paymentDate || new Date().toISOString().slice(0, 10),
          payAmount,
          paymentMode,
          referenceNo,
          notes,
          req.user.id,
        ]
      );

      if (salesInvoiceId) {
        const [invRows] = await conn.execute(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? FOR UPDATE`, [salesInvoiceId, req.company.id]);
        if (invRows.length) {
          const inv = invRows[0];
          const netTarget = Math.max(0, round2(Number(inv.grand_total || 0) + Number(inv.tcs_amount || 0) - Number(inv.tds_amount || 0) - Number(inv.credited_amount || 0)));
          const openBal = Math.max(0, round2(netTarget - Number(inv.paid_amount || 0)));
          if (payAmount - openBal > 0.009) {
            const err = new Error(`Amount cannot exceed the open balance of ${openBal}.`);
            err.status = 400;
            throw err;
          }
          const newPaid = round2(Number(inv.paid_amount) + payAmount);
          const newBal = Math.max(0, round2(netTarget - newPaid));
          const pStatus = newBal <= 0.01 ? 'PAID' : 'PARTIAL';
          await conn.execute(
            `UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
            [newPaid, newBal, pStatus, inv.id]
          );
        }
      }

      if (purchaseBillId) {
        const [billRows] = await conn.execute(`SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? FOR UPDATE`, [purchaseBillId, req.company.id]);
        if (billRows.length) {
          const bill = billRows[0];
          const netTarget = Math.max(0, round2(Number(bill.grand_total || 0) + Number(bill.tcs_amount || 0) - Number(bill.tds_amount || 0) - Number(bill.returned_amount || 0)));
          const openBal = Math.max(0, round2(netTarget - Number(bill.paid_amount || 0)));
          if (payAmount - openBal > 0.009) {
            const err = new Error(`Amount cannot exceed the open balance of ${openBal}.`);
            err.status = 400;
            throw err;
          }
          const newPaid = round2(Number(bill.paid_amount) + payAmount);
          const newBal = Math.max(0, round2(netTarget - newPaid));
          const pStatus = newBal <= 0.01 ? 'PAID' : 'PARTIAL';
          await conn.execute(
            `UPDATE purchase_bills SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
            [newPaid, newBal, pStatus, bill.id]
          );
        }
      }

      return ins.insertId;
    });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PAYMENT',
      entityId: paymentId,
      action: 'PAYMENT_RECORDED',
      details: { direction, amount: payAmount, paymentMode },
    });

    await createNotification({
      companyId: req.company.id,
      userId: req.user.id,
      category: 'PAYMENT',
      title: direction === 'INCOMING' ? 'Customer receipt recorded' : 'Vendor payout recorded',
      message: `₹${payAmount.toLocaleString('en-IN')} recorded via ${paymentMode}.`,
      linkPath: '/payments',
    });

    res.status(201).json({ paymentId });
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

      if (pay.sales_invoice_id) {
        const [invRows] = await conn.execute(
          `SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? FOR UPDATE`,
          [pay.sales_invoice_id, req.company.id]
        );
        if (invRows.length) {
          const inv = invRows[0];
          const netTarget = Math.max(0, round2(Number(inv.grand_total || 0) + Number(inv.tcs_amount || 0) - Number(inv.tds_amount || 0) - Number(inv.credited_amount || 0)));
          const newPaid = Math.max(0, round2(Number(inv.paid_amount || 0) - payAmt));
          const newBal = Math.min(netTarget, round2(netTarget - newPaid));
          const pStatus = newBal <= 0.01 ? 'PAID' : newPaid > 0.01 || Number(inv.credited_amount || 0) > 0 ? 'PARTIAL' : 'UNPAID';
          await conn.execute(
            `UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
            [newPaid, newBal, pStatus, inv.id]
          );
        }
      }

      if (pay.purchase_bill_id) {
        const [billRows] = await conn.execute(
          `SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? FOR UPDATE`,
          [pay.purchase_bill_id, req.company.id]
        );
        if (billRows.length) {
          const bill = billRows[0];
          const netTarget = Math.max(0, round2(Number(bill.grand_total || 0) + Number(bill.tcs_amount || 0) - Number(bill.tds_amount || 0) - Number(bill.returned_amount || 0)));
          const newPaid = Math.max(0, round2(Number(bill.paid_amount || 0) - payAmt));
          const newBal = Math.min(netTarget, round2(netTarget - newPaid));
          const pStatus = newBal <= 0.01 ? 'PAID' : newPaid > 0.01 || Number(bill.returned_amount || 0) > 0 ? 'PARTIAL' : 'UNPAID';
          await conn.execute(
            `UPDATE purchase_bills SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`,
            [newPaid, newBal, pStatus, bill.id]
          );
        }
      }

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
