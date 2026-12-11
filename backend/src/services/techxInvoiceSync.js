/**
 * Every paid plan purchase, renewal and AI-credit top-up also gets a tax invoice in TechX's own
 * billing software (techx_invoice, invoice.techxsolutions.in), so nobody has to type them in by hand.
 *
 * Flow: a verified Razorpay payment is written to `techx_invoice_sync` (one row per payment id, so verify +
 * webhook firing twice queue it once), then pushed to techx_invoice in the background. techx_invoice is itself
 * idempotent on the payment id. A failure never touches the customer's purchase: the row stays PENDING and is
 * retried with backoff; after too many failures, or a rejection that a retry cannot fix, it becomes
 * NEEDS_REVIEW and shows in Super Admin → Sales Analytics with a Retry button.
 */
import { env } from '../config/env.js';
import { query } from '../db/pool.js';

const MAX_AUTO_ATTEMPTS = 8;
// Minutes to wait after the Nth failure.
const BACKOFF_MIN = [1, 5, 15, 60, 180, 360, 720, 1440];
const STD_GST_RATES = [0, 5, 12, 18, 28];

let schemaReady = null;
let timer = null;
let warnedUnconfigured = false;

export function techxInvoiceConfigured() {
  return Boolean(env.techxInvoice.url && env.techxInvoice.secret);
}

export function ensureTechxInvoiceSyncSchema() {
  if (!schemaReady) {
    schemaReady = query(`
      CREATE TABLE IF NOT EXISTS techx_invoice_sync (
        id INT AUTO_INCREMENT PRIMARY KEY,
        razorpay_payment_id VARCHAR(120) NOT NULL,
        razorpay_order_id VARCHAR(120) NULL,
        purchase_kind ENUM('PLAN_PURCHASE', 'PLAN_RENEWAL', 'AI_CREDIT_TOPUP') NOT NULL,
        source_id INT NULL,
        buyer_label VARCHAR(255) NULL,
        amount_inr DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        payload_json JSON NOT NULL,
        status ENUM('PENDING', 'SYNCED', 'NEEDS_REVIEW') NOT NULL DEFAULT 'PENDING',
        attempts INT NOT NULL DEFAULT 0,
        last_error TEXT NULL,
        next_attempt_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        locked_until DATETIME NULL,
        remote_invoice_id INT NULL,
        remote_invoice_no VARCHAR(64) NULL,
        synced_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_tis_payment (razorpay_payment_id),
        INDEX idx_tis_due (status, next_attempt_at)
      ) ENGINE=InnoDB
    `).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** Calendar date in India for a timestamp (invoices are dated in IST). */
function istDate(d = new Date()) {
  return new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10);
}

/** GST % from stored amounts, snapped to the standard slab it obviously is (18.00 not 17.99). */
function gstPctFrom(taxable, gst, fallback = 18) {
  if (!(Number(taxable) > 0)) return fallback;
  const raw = (Number(gst) / Number(taxable)) * 100;
  const std = STD_GST_RATES.find((s) => Math.abs(s - raw) < 0.1);
  return std ?? r2(raw);
}

/** Buyer workspace address only counts once the owner has completed onboarding (before that it is a placeholder). */
function companyBuyer(comp = {}, user = {}) {
  const real = Number(comp.onboarding_completed) === 1;
  return {
    name: user.full_name || '',
    company_name: comp.legal_name || '',
    email: comp.email || user.email || '',
    phone: comp.phone || user.phone || '',
    gstin: comp.gstin || '',
    address: real ? comp.address || '' : '',
    state: real ? comp.state_name || '' : '',
    pincode: real ? comp.pincode || '' : '',
  };
}

async function loadBuyerForUser(userId, companyId = null) {
  const [comp] = companyId
    ? await query(`SELECT * FROM companies WHERE id = ? LIMIT 1`, [companyId])
    : await query(`SELECT * FROM companies WHERE owner_user_id = ? ORDER BY id ASC LIMIT 1`, [userId]);
  const [user] = await query(`SELECT full_name, email, phone FROM users WHERE id = ? LIMIT 1`, [userId]);
  return companyBuyer(comp, user);
}

function planLine({ planName, days, aiCredits, taxable, gstPct }) {
  return {
    description: `TechX Invoice AI - ${planName} plan subscription (${days} days${aiCredits ? `, incl. ${aiCredits} AI scan credits` : ''})`,
    hsn: env.techxInvoice.sac,
    unit: 'Nos',
    qty: 1,
    rate: r2(taxable),
    tax_rate: gstPct,
  };
}

function promoRemark(promoCode, discount) {
  return promoCode && Number(discount) > 0 ? ` · Promo ${promoCode} (−₹${r2(discount)} before GST)` : '';
}

async function buildPayload(kind, sourceId) {
  if (kind === 'PLAN_PURCHASE') {
    const [o] = await query(`SELECT * FROM paid_orders WHERE id = ? LIMIT 1`, [sourceId]);
    if (!o) return null;
    const gstPct = gstPctFrom(o.amount_inr, o.gst_inr);
    return {
      paymentId: o.razorpay_payment_id,
      orderId: o.razorpay_order_id,
      amount: r2(o.total_inr),
      label: o.buyer_company || o.buyer_name || o.buyer_email,
      body: {
        buyer: { name: o.buyer_name, company_name: o.buyer_company, email: o.buyer_email, phone: o.buyer_phone, gstin: o.buyer_gstin },
        items: [planLine({ planName: o.plan_name, days: o.duration_days, aiCredits: o.ai_credits_total, taxable: o.amount_inr, gstPct })],
        paid_on: istDate(o.created_at),
        remarks: `TechX Invoice AI · new subscription · Razorpay order ${o.razorpay_order_id}${promoRemark(o.promo_code, o.discount_inr)}`,
      },
    };
  }
  if (kind === 'PLAN_RENEWAL') {
    const [s] = await query(`SELECT * FROM subscriptions WHERE id = ? LIMIT 1`, [sourceId]);
    if (!s) return null;
    const buyer = await loadBuyerForUser(s.user_id);
    const gstPct = gstPctFrom(s.amount_inr, s.gst_inr);
    const days = s.expires_at && s.starts_at
      ? Math.round((new Date(s.expires_at) - new Date(s.starts_at)) / 86400000)
      : Math.round((new Date(s.expires_at) - new Date(s.created_at)) / 86400000);
    return {
      paymentId: s.razorpay_payment_id,
      orderId: s.razorpay_order_id,
      amount: r2(s.total_inr),
      label: buyer.company_name || buyer.name || buyer.email,
      body: {
        buyer,
        items: [planLine({ planName: s.plan_name, days, aiCredits: s.ai_credits_total, taxable: s.amount_inr, gstPct })],
        paid_on: istDate(s.created_at),
        remarks: `TechX Invoice AI · renewal · Razorpay order ${s.razorpay_order_id}${promoRemark(s.promo_code, s.discount_inr)}`,
      },
    };
  }
  if (kind === 'AI_CREDIT_TOPUP') {
    const [t] = await query(`SELECT * FROM ai_credit_topups WHERE id = ? LIMIT 1`, [sourceId]);
    if (!t) return null;
    const buyer = await loadBuyerForUser(t.user_id, t.company_id);
    const gstPct = gstPctFrom(t.amount_inr, t.gst_inr);
    return {
      paymentId: t.razorpay_payment_id,
      orderId: t.razorpay_order_id,
      amount: r2(t.total_inr),
      label: buyer.company_name || buyer.name || buyer.email,
      body: {
        buyer,
        items: [{
          description: `TechX Invoice AI - ${t.pack_name} (AI bill-scan credit top-up)`,
          hsn: env.techxInvoice.sac,
          unit: 'Nos',
          qty: 1,
          rate: r2(t.amount_inr),
          tax_rate: gstPct,
        }],
        paid_on: istDate(t.paid_at || t.created_at),
        remarks: `TechX Invoice AI · AI credit top-up · Razorpay order ${t.razorpay_order_id}`,
      },
    };
  }
  return null;
}

/**
 * Queue a TechX tax invoice for a verified payment. Safe to call any number of times for the same payment;
 * never throws (the customer's purchase must not depend on this).
 */
export async function queueTechxInvoice(kind, sourceId) {
  try {
    await ensureTechxInvoiceSyncSchema();
    const p = await buildPayload(kind, sourceId);
    if (!p || !/^pay_/.test(String(p.paymentId || ''))) return;
    const body = { ...p.body, razorpay_payment_id: p.paymentId, razorpay_order_id: p.orderId, purchase_kind: kind, amount_paid: p.amount };
    const res = await query(
      `INSERT IGNORE INTO techx_invoice_sync (razorpay_payment_id, razorpay_order_id, purchase_kind, source_id, buyer_label, amount_inr, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [p.paymentId, p.orderId || null, kind, sourceId, String(p.label || '').slice(0, 255), p.amount, JSON.stringify(body)]
    );
    if (res.affectedRows) setImmediate(() => syncTechxInvoiceByPayment(p.paymentId).catch(() => {}));
  } catch (err) {
    console.error('[TechX Invoice Sync] queue failed', kind, sourceId, err.message);
  }
}

class SyncError extends Error {
  constructor(message, { permanent = false } = {}) {
    super(message);
    this.permanent = permanent;
  }
}

async function postToTechxInvoice(body) {
  const url = `${env.techxInvoice.url.replace(/\/+$/, '')}/api/integrations/saas/invoices`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Integration-Key': env.techxInvoice.secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new SyncError(`Could not reach techx_invoice: ${err.cause?.code || err.name || ''} ${err.message}`.trim());
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.ok) return data;
  const msg = `techx_invoice ${res.status}: ${data.error || res.statusText}`;
  // Bad data (invalid GSTIN, totals mismatch) won't fix itself; auth/config/server errors might.
  throw new SyncError(msg, { permanent: [400, 404, 409, 422].includes(res.status) });
}

export async function syncTechxInvoiceByPayment(paymentId) {
  if (!techxInvoiceConfigured()) {
    if (!warnedUnconfigured) console.warn('[TechX Invoice Sync] TECHX_INVOICE_URL / TECHX_INVOICE_SECRET not set; invoices stay queued.');
    warnedUnconfigured = true;
    return { status: 'PENDING', error: 'Not configured' };
  }
  await ensureTechxInvoiceSyncSchema();
  // Claim the row for 2 minutes so the scheduler and an inline sync don't post it twice at once.
  const claim = await query(
    `UPDATE techx_invoice_sync SET locked_until = DATE_ADD(NOW(), INTERVAL 2 MINUTE)
     WHERE razorpay_payment_id = ? AND status <> 'SYNCED' AND (locked_until IS NULL OR locked_until < NOW())`,
    [paymentId]
  );
  if (!claim.affectedRows) return { status: 'SKIPPED' };
  const [row] = await query(`SELECT * FROM techx_invoice_sync WHERE razorpay_payment_id = ? LIMIT 1`, [paymentId]);
  const body = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
  try {
    const out = await postToTechxInvoice(body);
    await query(
      `UPDATE techx_invoice_sync SET status = 'SYNCED', attempts = attempts + 1, last_error = NULL, locked_until = NULL,
         remote_invoice_id = ?, remote_invoice_no = ?, synced_at = NOW() WHERE id = ?`,
      [out.invoice_id || null, out.invoice_no || null, row.id]
    );
    console.log(`[TechX Invoice Sync] ${paymentId} → ${out.invoice_no}${out.already_exists ? ' (already existed)' : ''}`);
    return { status: 'SYNCED', invoiceNo: out.invoice_no };
  } catch (err) {
    const attempts = Number(row.attempts) + 1;
    const review = err.permanent || attempts >= MAX_AUTO_ATTEMPTS;
    const waitMin = BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)];
    await query(
      `UPDATE techx_invoice_sync SET status = ?, attempts = ?, last_error = ?, locked_until = NULL,
         next_attempt_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ?`,
      [review ? 'NEEDS_REVIEW' : 'PENDING', attempts, String(err.message).slice(0, 2000), waitMin, row.id]
    );
    console.warn(`[TechX Invoice Sync] ${paymentId} attempt ${attempts} failed${review ? ' → needs review' : ''}: ${err.message}`);
    return { status: review ? 'NEEDS_REVIEW' : 'PENDING', error: err.message };
  }
}

export async function runTechxInvoiceSyncTick() {
  if (!techxInvoiceConfigured()) return;
  try {
    await ensureTechxInvoiceSyncSchema();
    const due = await query(
      `SELECT razorpay_payment_id FROM techx_invoice_sync
       WHERE status = 'PENDING' AND next_attempt_at <= NOW() ORDER BY next_attempt_at LIMIT 25`
    );
    for (const r of due) await syncTechxInvoiceByPayment(r.razorpay_payment_id);
  } catch (err) {
    console.error('[TechX Invoice Sync] tick failed', err.message);
  }
}

export function startTechxInvoiceSync() {
  if (timer || process.env.DISABLE_SCHEDULER === '1') return;
  const minutes = Math.max(1, Number(process.env.TECHX_INVOICE_SYNC_INTERVAL_MINUTES || 5));
  setTimeout(runTechxInvoiceSyncTick, 15000);
  timer = setInterval(runTechxInvoiceSyncTick, minutes * 60000);
  console.log(`[TechX Invoice Sync] ${techxInvoiceConfigured() ? `retry check every ${minutes} min` : 'not configured (TECHX_INVOICE_URL / TECHX_INVOICE_SECRET)'}`);
}

/** Super-admin view: everything not yet synced, plus the latest synced ones. */
export async function listTechxInvoiceSync({ limit = 30 } = {}) {
  await ensureTechxInvoiceSyncSchema();
  const cols = `id, razorpay_payment_id, razorpay_order_id, purchase_kind, buyer_label, amount_inr, status, attempts,
    last_error, next_attempt_at, remote_invoice_no, synced_at, created_at`;
  const [open, recent, counts] = await Promise.all([
    query(`SELECT ${cols} FROM techx_invoice_sync WHERE status <> 'SYNCED' ORDER BY created_at DESC LIMIT 200`),
    query(`SELECT ${cols} FROM techx_invoice_sync WHERE status = 'SYNCED' ORDER BY synced_at DESC LIMIT ${Math.min(100, Math.max(1, Number(limit) || 30))}`),
    query(`SELECT status, COUNT(*) AS n FROM techx_invoice_sync GROUP BY status`),
  ]);
  const byStatus = Object.fromEntries(counts.map((c) => [c.status, Number(c.n)]));
  return {
    configured: techxInvoiceConfigured(),
    targetUrl: env.techxInvoice.url || null,
    counts: { pending: byStatus.PENDING || 0, needsReview: byStatus.NEEDS_REVIEW || 0, synced: byStatus.SYNCED || 0 },
    open,
    recent,
  };
}

export async function retryTechxInvoiceSync(id) {
  await ensureTechxInvoiceSyncSchema();
  const [row] = await query(`SELECT razorpay_payment_id, status FROM techx_invoice_sync WHERE id = ? LIMIT 1`, [id]);
  if (!row) return null;
  if (row.status === 'SYNCED') return { status: 'SYNCED' };
  await query(`UPDATE techx_invoice_sync SET status = 'PENDING', next_attempt_at = NOW(), locked_until = NULL WHERE id = ?`, [id]);
  return syncTechxInvoiceByPayment(row.razorpay_payment_id);
}
