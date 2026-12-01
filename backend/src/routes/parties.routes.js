import { Router } from 'express';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { getStateName, validateGstin } from '../services/gstEngine.js';
import { logAudit } from '../services/auditService.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('parties.write'));
router.use((req, res, next) => (req.method === 'DELETE' ? requirePermission('records.delete')(req, res, next) : next()));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const { type, search } = req.query;
    let sql = `
      SELECT p.*,
        COALESCE((SELECT SUM(si.balance_due) FROM sales_invoices si WHERE si.party_id = p.id AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})), 0) AS receivable_balance,
        COALESCE((SELECT SUM(pb.balance_due) FROM purchase_bills pb WHERE pb.vendor_id = p.id AND pb.status = 'APPROVED'), 0) AS payable_balance
      FROM parties p
      WHERE p.company_id = ?
    `;
    const params = [req.company.id];
    if (type && type !== 'ALL') {
      sql += ` AND (p.type = ? OR p.type = 'BOTH')`;
      params.push(type);
    }
    if (search) {
      sql += ` AND (p.name LIKE ? OR p.gstin LIKE ? OR p.email LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term);
    }
    sql += ` ORDER BY p.name ASC`;
    const parties = await query(sql, params);
    res.json({ parties });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { type = 'CUSTOMER', name, gstin = '', stateCode = '27', email = '', phone = '', billingAddress = '', shippingAddress = '', openingBalance = 0 } = req.body;
    if (!name) return res.status(400).json({ error: 'Party name is required.' });

    let resolvedStateCode = String(stateCode || '27').padStart(2, '0');
    if (gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
      if (v.stateCode) resolvedStateCode = v.stateCode;
    }
    const stateName = getStateName(resolvedStateCode);

    const ins = await query(
      `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name, email, phone, billing_address, shipping_address, opening_balance)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, type, name, gstin.toUpperCase(), resolvedStateCode, stateName, email, phone, billingAddress, shippingAddress || billingAddress, Number(openingBalance || 0)]
    );
    const rows = await query(`SELECT * FROM parties WHERE id = ?`, [ins.insertId]);
    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PARTY',
      entityId: ins.insertId,
      action: 'PARTY_CREATED',
      details: { name, type },
    });
    res.status(201).json({ party: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const { type, name, gstin, stateCode, email, phone, billingAddress, shippingAddress } = req.body;
    let resolvedStateCode = stateCode ? String(stateCode).padStart(2, '0') : null;
    if (gstin) {
      const v = validateGstin(gstin);
      if (!v.valid) return res.status(400).json({ error: v.error });
      if (v.stateCode) resolvedStateCode = v.stateCode;
    }
    const stateName = resolvedStateCode ? getStateName(resolvedStateCode) : null;

    await query(
      `UPDATE parties SET
        type = COALESCE(?, type),
        name = COALESCE(?, name),
        gstin = COALESCE(?, gstin),
        state_code = COALESCE(?, state_code),
        state_name = COALESCE(?, state_name),
        email = COALESCE(?, email),
        phone = COALESCE(?, phone),
        billing_address = COALESCE(?, billing_address),
        shipping_address = COALESCE(?, shipping_address)
       WHERE id = ? AND company_id = ?`,
      [type || null, name || null, gstin !== undefined ? gstin.toUpperCase() : null, resolvedStateCode, stateName, email ?? null, phone ?? null, billingAddress ?? null, shippingAddress ?? null, req.params.id, req.company.id]
    );
    const rows = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Party not found.' });
    res.json({ party: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query(`DELETE FROM parties WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ error: 'Cannot delete party with linked invoices or bills.' });
    }
    next(err);
  }
});

export default router;
