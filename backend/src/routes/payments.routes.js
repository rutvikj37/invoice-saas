import { Router } from 'express';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { round2 } from '../services/gstEngine.js';
import { createNotification, logAudit } from '../services/auditService.js';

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
    const { direction } = req.query;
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
    sql += ` ORDER BY pay.payment_date DESC, pay.id DESC`;
    const payments = await query(sql, params);

    const receivables = await query(
      `SELECT si.id, si.invoice_number, si.invoice_date, si.due_date, si.grand_total, si.paid_amount, si.balance_due, si.payment_status, p.id AS party_id, p.name AS party_name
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
          const newPaid = round2(Number(inv.paid_amount) + payAmount);
          const newBal = Math.max(0, round2(Number(inv.grand_total) - newPaid));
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
          const newPaid = round2(Number(bill.paid_amount) + payAmount);
          const newBal = Math.max(0, round2(Number(bill.grand_total) - newPaid));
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

export default router;
