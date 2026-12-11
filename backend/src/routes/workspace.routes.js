import { Router } from 'express';
import { SALES_DOC_SQL } from '../services/docTypes.js';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany, requireSuperAdmin, requirePermission } from '../middleware/auth.js';
import { getAdminAiAnalytics } from '../services/aiTelemetryService.js';
import { getSalesAnalytics } from '../services/salesAnalyticsService.js';
import { listTechxInvoiceSync, retryTechxInvoiceSync } from '../services/techxInvoiceSync.js';
import { normalizeTopupPacks, normalizePromoCodes, getPromoUsageCounts, normalizePlans } from './billing.routes.js';

const router = Router();
router.use(requireAuth);

router.get('/search', requireCompany, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ invoices: [], parties: [], items: [], bills: [] });
    const term = `%${q}%`;
    const cid = req.company.id;

    const [invoices, parties, items, bills] = await Promise.all([
      query(
        `SELECT si.id, si.invoice_number, si.doc_type, si.grand_total, si.status, p.name AS party_name
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id
         WHERE si.company_id = ? AND (si.invoice_number LIKE ? OR p.name LIKE ?) LIMIT 6`,
        [cid, term, term]
      ),
      query(
        `SELECT id, name, type, gstin, state_name FROM parties WHERE company_id = ? AND (name LIKE ? OR gstin LIKE ?) LIMIT 6`,
        [cid, term, term]
      ),
      query(
        `SELECT id, name, sku, hsn_sac, sale_price FROM items WHERE company_id = ? AND (name LIKE ? OR sku LIKE ? OR hsn_sac LIKE ?) LIMIT 6`,
        [cid, term, term, term]
      ),
      query(
        `SELECT pb.id, pb.bill_number, pb.vendor_invoice_no, pb.grand_total, p.name AS vendor_name
         FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
         WHERE pb.company_id = ? AND (pb.bill_number LIKE ? OR pb.vendor_invoice_no LIKE ? OR p.name LIKE ?) LIMIT 6`,
        [cid, term, term, term]
      ),
    ]);

    res.json({ invoices, parties, items, bills });
  } catch (err) {
    next(err);
  }
});

router.get('/notifications', requireCompany, async (req, res, next) => {
  try {
    const notifications = await query(
      `SELECT * FROM notifications WHERE company_id = ? ORDER BY id DESC LIMIT 30`,
      [req.company.id]
    );
    res.json({ notifications });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/:id/read', requireCompany, async (req, res, next) => {
  try {
    if (req.params.id === 'all') {
      await query(`UPDATE notifications SET is_read = 1 WHERE company_id = ?`, [req.company.id]);
    } else {
      await query(`UPDATE notifications SET is_read = 1 WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/audit-logs', requireCompany, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const logs = await query(
      `SELECT * FROM audit_logs WHERE company_id = ? ORDER BY id DESC LIMIT 100`,
      [req.company.id]
    );
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

router.get('/support-tickets', requireCompany, async (req, res, next) => {
  try {
    const tickets = await query(
      `SELECT * FROM support_tickets WHERE company_id = ? ORDER BY id DESC`,
      [req.company.id]
    );
    res.json({ tickets });
  } catch (err) {
    next(err);
  }
});

router.post('/support-tickets', requireCompany, async (req, res, next) => {
  try {
    const { subject, category = 'GST & Billing', priority = 'MEDIUM', message } = req.body;
    if (!subject || !message) {
      return res.status(400).json({ error: 'Subject and message are required.' });
    }
    const messages = [{ sender: req.user.full_name, role: 'USER', text: message, at: new Date().toISOString() }];
    const ins = await query(
      `INSERT INTO support_tickets (company_id, user_id, subject, category, priority, status, messages_json)
       VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`,
      [req.company.id, req.user.id, subject, category, priority, JSON.stringify(messages)]
    );
    const rows = await query(`SELECT * FROM support_tickets WHERE id = ?`, [ins.insertId]);
    res.status(201).json({ ticket: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Platform Admin Console
router.get('/admin/overview', requireSuperAdmin, async (_req, res, next) => {
  try {
    const [stats] = await query(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE role != 'SUPER_ADMIN') AS total_users,
         (SELECT COUNT(*) FROM companies) AS total_tenants,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'ACTIVE') AS active_subscriptions,
         (SELECT COUNT(*) FROM subscriptions WHERE status = 'EXPIRED') AS expired_subscriptions,
         (SELECT COALESCE(SUM(amount_inr), 0) FROM subscriptions WHERE status = 'ACTIVE') AS arr_inr,
         (SELECT COALESCE(SUM(gst_inr), 0) FROM paid_orders) AS gst_collected_inr,
         (SELECT COUNT(*) FROM paid_orders) AS total_paid_orders,
         (SELECT COUNT(*) FROM paid_orders WHERE status = 'PAID_PENDING_ACCOUNT') AS pending_activation_orders,
         (SELECT COUNT(*) FROM sales_invoices WHERE status = 'FINALIZED' AND doc_type != 'QUOTATION') AS total_invoices_issued,
         (SELECT COALESCE(SUM(grand_total), 0) FROM sales_invoices WHERE status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL})) AS total_client_sales_inr,
         (SELECT COUNT(*) FROM purchase_bills WHERE status = 'APPROVED') AS total_purchase_bills,
         (SELECT COALESCE(SUM(grand_total), 0) FROM purchase_bills WHERE status = 'APPROVED') AS total_client_purchases_inr,
         (SELECT COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) FROM purchase_bills WHERE status = 'APPROVED') AS total_client_itc_inr,
         (SELECT COALESCE(SUM(credits_used), 0) FROM ai_bill_scans) AS total_ai_pages_scanned,
         (SELECT COUNT(*) FROM ai_bill_scans WHERE status = 'REJECTED') AS failed_ai_scans,
         (SELECT COUNT(*) FROM support_tickets WHERE status != 'RESOLVED') AS open_tickets`
    );

    const tenants = await query(
      `SELECT c.id, c.legal_name, c.gstin, c.state_name, c.created_at,
              u.id AS owner_id, u.email AS owner_email, u.full_name AS owner_name, u.is_active AS owner_active,
              s.id AS subscription_id, s.plan_code, s.plan_name, s.amount_inr, s.status AS sub_status,
              s.ai_credits_total, s.ai_credits_used, s.expires_at, s.razorpay_payment_id,
              (SELECT COUNT(*) FROM sales_invoices si WHERE si.company_id = c.id AND si.status = 'FINALIZED') AS invoice_count,
              (SELECT COALESCE(SUM(si.grand_total), 0) FROM sales_invoices si WHERE si.company_id = c.id AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL})) AS sales_total,
              (SELECT COUNT(*) FROM purchase_bills pb WHERE pb.company_id = c.id AND pb.status = 'APPROVED') AS purchase_count,
              (SELECT COALESCE(SUM(pb.grand_total), 0) FROM purchase_bills pb WHERE pb.company_id = c.id AND pb.status = 'APPROVED') AS purchases_total,
              (SELECT COALESCE(SUM(pb.cgst_total + pb.sgst_total + pb.igst_total), 0) FROM purchase_bills pb WHERE pb.company_id = c.id AND pb.status = 'APPROVED') AS purchases_itc
       FROM companies c
       JOIN users u ON u.id = c.owner_user_id
       LEFT JOIN subscriptions s ON s.id = (
         SELECT s2.id FROM subscriptions s2 WHERE s2.user_id = u.id ORDER BY s2.id DESC LIMIT 1
       )
       ORDER BY c.id DESC`
    );

    const recentPurchases = await query(
      `SELECT pb.id, pb.bill_number, pb.vendor_invoice_no, pb.bill_date, pb.grand_total,
              pb.cgst_total, pb.sgst_total, pb.igst_total, pb.entry_source, pb.payment_status,
              c.id AS company_id, c.legal_name AS client_name, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb
       JOIN companies c ON c.id = pb.company_id
       JOIN parties p ON p.id = pb.vendor_id
       ORDER BY pb.bill_date DESC, pb.id DESC
       LIMIT 25`
    );

    const subscriptionPayments = await query(
      `SELECT s.id, s.plan_name, s.amount_inr, s.status, s.razorpay_order_id, s.razorpay_payment_id, s.starts_at, s.expires_at,
              u.full_name, u.email, c.legal_name AS client_name
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN companies c ON c.owner_user_id = u.id
       ORDER BY s.id DESC LIMIT 20`
    );

    const paidOrders = await query(
      `SELECT id, razorpay_order_id, razorpay_payment_id, plan_name, amount_inr, gst_inr, total_inr,
              buyer_name, buyer_email, buyer_phone, status, created_at, activated_at
       FROM paid_orders
       ORDER BY id DESC LIMIT 30`
    );

    const purchaseBySource = await query(
      `SELECT entry_source, COUNT(*) AS bill_count, COALESCE(SUM(grand_total), 0) AS total_amount
       FROM purchase_bills WHERE status = 'APPROVED' GROUP BY entry_source`
    );

    res.json({
      stats,
      tenants,
      recentPurchases,
      subscriptionPayments,
      paidOrders,
      purchaseBySource,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/sales-analytics', requireSuperAdmin, async (req, res, next) => {
  try {
    res.json(await getSalesAnalytics({ months: req.query.months }));
  } catch (err) {
    next(err);
  }
});

// Purchases pushed (or waiting to be pushed) to TechX's own billing software as tax invoices.
router.get('/admin/techx-invoice-sync', requireSuperAdmin, async (_req, res, next) => {
  try {
    res.json(await listTechxInvoiceSync());
  } catch (err) {
    next(err);
  }
});

router.post('/admin/techx-invoice-sync/:id/retry', requireSuperAdmin, async (req, res, next) => {
  try {
    const out = await retryTechxInvoiceSync(Number(req.params.id));
    if (!out) return res.status(404).json({ error: 'Sync entry not found.' });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

router.get('/admin/tenants/:companyId', requireSuperAdmin, async (req, res, next) => {
  try {
    const cid = Number(req.params.companyId);
    const [company] = await query(
      `SELECT c.*, u.full_name AS owner_name, u.email AS owner_email, u.phone AS owner_phone, u.is_active AS owner_active
       FROM companies c JOIN users u ON u.id = c.owner_user_id WHERE c.id = ? LIMIT 1`,
      [cid]
    );
    if (!company) return res.status(404).json({ error: 'Client workspace not found.' });

    const [subscription] = await query(
      `SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [company.owner_user_id]
    );
    const purchases = await query(
      `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? ORDER BY pb.bill_date DESC, pb.id DESC`,
      [cid]
    );
    const invoices = await query(
      `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? ORDER BY si.invoice_date DESC, si.id DESC LIMIT 25`,
      [cid]
    );
    const scans = await query(
      `SELECT * FROM ai_bill_scans WHERE company_id = ? ORDER BY id DESC LIMIT 20`,
      [cid]
    );
    const expenses = await query(
      `SELECT * FROM expenses WHERE company_id = ? ORDER BY expense_date DESC LIMIT 20`,
      [cid]
    );

    res.json({ company, subscription: subscription || null, purchases, invoices, scans, expenses });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/tenants/:companyId/grant-credits', requireSuperAdmin, async (req, res, next) => {
  try {
    const cid = Number(req.params.companyId);
    const addCredits = Number(req.body.addCredits || 0);
    const setTotal = req.body.setTotal !== undefined ? Number(req.body.setTotal) : null;

    const [comp] = await query(`SELECT id, owner_user_id, legal_name FROM companies WHERE id = ? LIMIT 1`, [cid]);
    if (!comp) return res.status(404).json({ error: 'Client workspace not found.' });

    const [sub] = await query(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [comp.owner_user_id]);
    if (!sub) return res.status(404).json({ error: 'No subscription found for client.' });

    const newTotal = setTotal !== null ? Math.max(0, setTotal) : Math.max(0, Number(sub.ai_credits_total) + addCredits);
    await query(`UPDATE subscriptions SET ai_credits_total = ? WHERE id = ?`, [newTotal, sub.id]);

    await query(
      `INSERT INTO audit_logs (company_id, user_id, actor_name, entity_type, entity_id, action, details_json)
       VALUES (?, ?, ?, 'SUBSCRIPTION', ?, 'ADMIN_AI_CREDITS_UPDATED', ?)`,
      [cid, req.user.id, req.user.email, String(sub.id), JSON.stringify({ previous: sub.ai_credits_total, updated: newTotal })]
    );

    res.json({ ai_credits_total: newTotal });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/tenants/:companyId/subscription', requireSuperAdmin, async (req, res, next) => {
  try {
    const cid = Number(req.params.companyId);
    const { status, extendDays } = req.body;
    const [comp] = await query(`SELECT id, owner_user_id FROM companies WHERE id = ? LIMIT 1`, [cid]);
    if (!comp) return res.status(404).json({ error: 'Client workspace not found.' });

    const [sub] = await query(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [comp.owner_user_id]);
    if (!sub) return res.status(404).json({ error: 'Subscription not found.' });

    if (status && ['ACTIVE', 'TRIAL', 'EXPIRED', 'PENDING'].includes(status)) {
      await query(`UPDATE subscriptions SET status = ? WHERE id = ?`, [status, sub.id]);
    }
    if (extendDays && Number(extendDays) > 0) {
      await query(`UPDATE subscriptions SET expires_at = DATE_ADD(GREATEST(expires_at, NOW()), INTERVAL ? DAY), status = 'ACTIVE' WHERE id = ?`, [Number(extendDays), sub.id]);
    }

    await query(
      `INSERT INTO audit_logs (company_id, user_id, actor_name, entity_type, entity_id, action, details_json)
       VALUES (?, ?, ?, 'SUBSCRIPTION', ?, 'ADMIN_SUBSCRIPTION_UPDATED', ?)`,
      [cid, req.user.id, req.user.email, String(sub.id), JSON.stringify({ status, extendDays })]
    );

    const [updated] = await query(`SELECT * FROM subscriptions WHERE id = ?`, [sub.id]);
    res.json({ subscription: updated });
  } catch (err) {
    next(err);
  }
});

async function formatAdminConfig(row) {
  if (!row) return null;
  const usageCounts = await getPromoUsageCounts();
  const promos = normalizePromoCodes(row.promo_codes_json ?? null).map((p) => ({
    ...p,
    usedCount: usageCounts[p.code] || 0,
  }));
  return {
    ...row,
    topup_packs: normalizeTopupPacks(row.topup_packs_json),
    promo_codes: promos,
    plans: normalizePlans(row.plans_json ?? null),
  };
}

router.get('/admin/config', requireSuperAdmin, async (_req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM platform_config WHERE id = 1 LIMIT 1`);
    const config = await formatAdminConfig(rows[0] || null);
    res.json({ config });
  } catch (err) {
    next(err);
  }
});

router.put('/admin/config', requireSuperAdmin, async (req, res, next) => {
  try {
    const b = req.body;
    const packsJson = Array.isArray(b.topup_packs)
      ? JSON.stringify(normalizeTopupPacks(b.topup_packs, { strict: true }))
      : null;
    const promosJson = Array.isArray(b.promo_codes)
      ? JSON.stringify(normalizePromoCodes(b.promo_codes, { strict: true }))
      : null;
    const plans = Array.isArray(b.plans) ? normalizePlans(b.plans, { strict: true }) : null;
    await query(
      `INSERT INTO platform_config (id, annual_base_price, gst_rate, subscription_days, annual_invoice_limit, default_ai_pages, grace_period_days, primary_domain, public_url, support_email, require_auto_renew_consent, retain_readonly_after_expiry, send_renewal_reminders, topup_packs_json, promo_codes_json)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         annual_base_price = VALUES(annual_base_price),
         gst_rate = VALUES(gst_rate),
         subscription_days = VALUES(subscription_days),
         annual_invoice_limit = VALUES(annual_invoice_limit),
         default_ai_pages = VALUES(default_ai_pages),
         grace_period_days = VALUES(grace_period_days),
         primary_domain = VALUES(primary_domain),
         public_url = VALUES(public_url),
         support_email = VALUES(support_email),
         require_auto_renew_consent = VALUES(require_auto_renew_consent),
         retain_readonly_after_expiry = VALUES(retain_readonly_after_expiry),
         send_renewal_reminders = VALUES(send_renewal_reminders),
         topup_packs_json = COALESCE(VALUES(topup_packs_json), topup_packs_json),
         promo_codes_json = COALESCE(VALUES(promo_codes_json), promo_codes_json)`,
      [
        Number(b.annual_base_price ?? 1999),
        Number(b.gst_rate ?? 18),
        Number(b.subscription_days ?? 365),
        Number(b.annual_invoice_limit ?? 10000),
        Number(b.default_ai_pages ?? 100),
        Number(b.grace_period_days ?? 15),
        b.primary_domain || 'app.techxsolutions.io',
        b.public_url || 'https://app.techxsolutions.io',
        b.support_email || 'billing@techxsolutions.io',
        b.require_auto_renew_consent ? 1 : 0,
        b.retain_readonly_after_expiry ? 1 : 0,
        b.send_renewal_reminders ? 1 : 0,
        packsJson,
        promosJson,
      ]
    );
    if (plans) {
      // Keep the legacy yearly fields in sync for older screens/emails.
      const yearly = plans.find((p) => p.months === 12 && p.enabled);
      await query(
        `UPDATE platform_config SET plans_json = ?${yearly ? ', annual_base_price = ?, subscription_days = ?' : ''} WHERE id = 1`,
        yearly ? [JSON.stringify(plans), yearly.priceInr, yearly.days] : [JSON.stringify(plans)]
      );
    }
    const [cfg] = await query(`SELECT * FROM platform_config WHERE id = 1`);
    const config = await formatAdminConfig(cfg || null);
    res.json({ config });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
});

router.get('/admin/ai-telemetry', requireSuperAdmin, async (req, res, next) => {
  try {
    const [scans, analytics] = await Promise.all([
      query(
        `SELECT s.*, c.legal_name AS client_name, c.gstin AS client_gstin
         FROM ai_bill_scans s
         JOIN companies c ON c.id = s.company_id
         ORDER BY s.id DESC LIMIT 40`
      ),
      getAdminAiAnalytics(req.query.days),
    ]);
    res.json({ scans, ...analytics });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/support-audit', requireSuperAdmin, async (_req, res, next) => {
  try {
    const tickets = await query(
      `SELECT t.*, c.legal_name AS client_name, u.full_name AS requester_name, u.email AS requester_email
       FROM support_tickets t
       JOIN companies c ON c.id = t.company_id
       JOIN users u ON u.id = t.user_id
       ORDER BY t.id DESC`
    );
    const auditLogs = await query(
      `SELECT a.*, c.legal_name AS client_name
       FROM audit_logs a
       LEFT JOIN companies c ON c.id = a.company_id
       ORDER BY a.id DESC LIMIT 80`
    );
    res.json({ tickets, auditLogs });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/tickets/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    const { status, reply } = req.body;
    const rows = await query(`SELECT * FROM support_tickets WHERE id = ? LIMIT 1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Ticket not found.' });
    const t = rows[0];
    const msgs = typeof t.messages_json === 'string' ? JSON.parse(t.messages_json) : t.messages_json || [];
    if (reply && String(reply).trim()) {
      msgs.push({ sender: req.user.full_name || 'Platform Admin', role: 'ADMIN', text: String(reply).trim(), at: new Date().toISOString() });
    }
    const nextStatus = ['OPEN', 'IN_PROGRESS', 'RESOLVED'].includes(status) ? status : t.status;
    await query(`UPDATE support_tickets SET status = ?, messages_json = ? WHERE id = ?`, [nextStatus, JSON.stringify(msgs), t.id]);
    const [updated] = await query(`SELECT * FROM support_tickets WHERE id = ?`, [t.id]);
    res.json({ ticket: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
