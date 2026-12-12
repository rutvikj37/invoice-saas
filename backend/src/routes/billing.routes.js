import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, signToken, requirePermission } from '../middleware/auth.js';
import { getMailStatus, sendActivationEmail, sendSubscriptionInvoiceEmail, sendTopupInvoiceEmail } from '../services/mailService.js';
import { formatSubscriptionInvoiceNumber, formatTopupInvoiceNumber, renderSubscriptionInvoicePdf, renderTopupInvoicePdf } from '../services/pdfService.js';
import { createNotification, logAudit } from '../services/auditService.js';
import { recordSession } from './auth.routes.js';
import { queueTechxInvoice } from '../services/techxInvoiceSync.js';

const router = Router();

export const TOPUP_PACKS = [
  { code: 'TOPUP_50', name: '50 AI Scan Credits', credits: 50, priceInr: 99, badge: 'Starter Pack', featured: false, enabled: true },
  { code: 'TOPUP_150', name: '150 AI Scan Credits', credits: 150, priceInr: 249, badge: 'Best Value', featured: true, enabled: true },
  { code: 'TOPUP_500', name: '500 AI Scan Credits', credits: 500, priceInr: 699, badge: 'High Volume', featured: false, enabled: true },
];

export function normalizeTopupPacks(raw, { strict = false } = {}) {
  let parsed = raw;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      if (strict) throw Object.assign(new Error('Invalid AI top-up packs format.'), { status: 400 });
      parsed = null;
    }
  }
  if (!Array.isArray(parsed)) {
    if (strict) throw Object.assign(new Error('AI top-up packs must be an array.'), { status: 400 });
    return TOPUP_PACKS.map((p) => ({ ...p }));
  }

  const usedCodes = new Set();
  const normalized = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const item = parsed[i] || {};
    const credits = Math.round(Number(item.credits));
    const priceInr = Number(Number(item.priceInr).toFixed(2));
    if (!Number.isFinite(credits) || credits < 1 || credits > 100000) {
      if (strict) throw Object.assign(new Error(`Pack #${i + 1}: credits must be between 1 and 100,000.`), { status: 400 });
      continue;
    }
    if (!Number.isFinite(priceInr) || priceInr <= 0 || priceInr > 1000000) {
      if (strict) throw Object.assign(new Error(`Pack #${i + 1}: price must be greater than 0.`), { status: 400 });
      continue;
    }

    const baseCode =
      String(item.code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 34) || `TOPUP_${credits}`;
    let code = baseCode;
    let suffix = 2;
    while (usedCodes.has(code)) {
      code = `${baseCode.slice(0, 34)}_${suffix}`;
      suffix += 1;
    }
    usedCodes.add(code);

    const name = String(item.name || '').trim().slice(0, 120) || `${credits} AI Scan Credits`;
    const badge = String(item.badge || '').trim().slice(0, 40);
    normalized.push({
      code,
      name,
      credits,
      priceInr,
      badge,
      featured: Boolean(item.featured),
      enabled: item.enabled !== false,
    });
  }

  if (!normalized.length) {
    if (strict) throw Object.assign(new Error('Please configure at least one valid AI top-up pack.'), { status: 400 });
    return TOPUP_PACKS.map((p) => ({ ...p }));
  }
  if (strict && !normalized.some((p) => p.enabled)) {
    throw Object.assign(new Error('At least one AI top-up pack must be enabled.'), { status: 400 });
  }
  return normalized;
}

export async function getConfiguredTopupPacks({ includeDisabled = false } = {}) {
  const rows = await query(`SELECT topup_packs_json FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []);
  const all = normalizeTopupPacks(rows[0]?.topup_packs_json);
  return includeDisabled ? all : all.filter((p) => p.enabled !== false);
}

/** Constant-time comparison of two hex signatures. */
function sameSignature(expected, given) {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(given || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyRazorpaySignature(orderId, paymentId, signature) {
  if (!env.razorpayKeySecret || !orderId || !paymentId) return false;
  const expected = crypto
    .createHmac('sha256', env.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return sameSignature(expected, signature);
}

/** Without a configured webhook secret every webhook is rejected: an unsigned event must never grant a plan or credits. */
export function verifyRazorpayWebhookSignature(rawBody, signature) {
  if (!env.razorpayWebhookSecret) return false;
  if (!signature || !rawBody) return false;
  const expected = crypto
    .createHmac('sha256', env.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex');
  return sameSignature(expected, signature);
}

async function createRazorpayOrder({ amountPaise, receipt, notes = {} }) {
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
  const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
  });
  const rzpData = await rzpRes.json().catch(() => ({}));
  if (!rzpRes.ok) {
    throw Object.assign(new Error(rzpData?.error?.description || 'Failed to create Razorpay order.'), { status: 502 });
  }
  return rzpData;
}

export const DEFAULT_PLANS = [
  { code: 'PLAN_6M', name: '6 Months', months: 6, days: 182, priceInr: 2499, aiCredits: 100, enabled: true, popular: true },
  { code: 'PLAN_12M', name: 'Yearly', months: 12, days: 365, priceInr: 3999, aiCredits: 100, enabled: true, popular: false },
];

// Subscriptions bought before multi-plan pricing used this code.
const LEGACY_PLAN_CODES = { STARTER_ANNUAL: 'PLAN_12M', GROWTH_ANNUAL: 'PLAN_12M', ENTERPRISE_ANNUAL: 'PLAN_12M' };

/** Validates the admin-editable plan list. strict = throw on bad input (admin save). */
export function normalizePlans(raw, { strict = false } = {}) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = null;
    }
  }
  if (!Array.isArray(list) || !list.length) {
    if (strict) throw Object.assign(new Error('Add at least one plan.'), { status: 400 });
    return DEFAULT_PLANS.map((p) => ({ ...p }));
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const code = String(item?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 32);
    const months = Math.round(Number(item?.months));
    const priceInr = Number(Number(item?.priceInr ?? item?.price_inr).toFixed(2));
    const name = String(item?.name || '').trim().slice(0, 60) || `${months} Months`;
    if (!code || seen.has(code) || !(months >= 1 && months <= 60) || !(priceInr > 0 && priceInr <= 1000000)) {
      if (strict) throw Object.assign(new Error(`Invalid plan${code ? ` ${code}` : ''}: needs a unique code, 1–60 months and a price above ₹0.`), { status: 400 });
      continue;
    }
    seen.add(code);
    const days = Math.round(Number(item?.days)) || (months === 12 ? 365 : Math.round(months * 30.4));
    out.push({
      code,
      name,
      months,
      days: Math.min(1900, Math.max(1, days)),
      priceInr,
      aiCredits: Math.max(0, Math.round(Number(item?.aiCredits ?? item?.ai_credits ?? 0))),
      // Branches a company on this plan may have, head office included (0 = unlimited).
      maxBranches: Math.max(0, Math.min(999, Math.round(Number(item?.maxBranches ?? item?.max_branches ?? 0)) || 0)),
      enabled: item?.enabled !== false && item?.enabled !== 0,
      popular: Boolean(item?.popular),
    });
  }
  if (!out.some((p) => p.enabled)) {
    if (strict) throw Object.assign(new Error('At least one plan must be enabled.'), { status: 400 });
    return DEFAULT_PLANS.map((p) => ({ ...p }));
  }
  return out.sort((a, b) => a.months - b.months);
}

/**
 * Savings are measured against the per-month rate of the shortest plan that is
 * actually on sale (e.g. yearly vs 6-month), never against a plan not offered.
 */
function decoratePlan(p, gstPct, refPerMonth, refMonths) {
  const perMonth = Math.round(p.priceInr / p.months);
  const savingsPct = refPerMonth && p.months > refMonths ? Math.max(0, Math.round((1 - p.priceInr / (refPerMonth * p.months)) * 100)) : 0;
  return {
    ...p,
    gstPct,
    gstInr: Number(((p.priceInr * gstPct) / 100).toFixed(2)),
    totalInr: Number((p.priceInr * (1 + gstPct / 100)).toFixed(2)),
    perMonthInr: perMonth,
    savingsPct,
    durationLabel: p.months === 1 ? '1 month' : p.months === 12 ? '1 year' : `${p.months} months`,
    badge: p.popular ? 'Most popular' : savingsPct ? `Save ${savingsPct}%` : '',
    dailyCostLabel: `₹${perMonth} / month`,
    features: [
      'Unlimited GST & Non-GST Invoices',
      'Quotations, Credit & Debit Notes',
      'Purchase Management & Inventory Tracking',
      `${p.aiCredits} AI Bill Scan Credits (1 image = 1 credit)`,
      p.maxBranches ? (p.maxBranches === 1 ? 'Single location' : `Up to ${p.maxBranches} branches`) : 'Unlimited branches',
      'GSTR-1 Preparation, PDF & Excel/CSV Reports',
      'Free migration from Tally & other software',
      'Cloud Access on Mobile & Desktop + Auto Backup',
    ],
  };
}

/** Enabled plans for customers (all plans when includeDisabled). */
export async function getPlans({ includeDisabled = false } = {}) {
  const rows = await query(`SELECT gst_rate, plans_json FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []);
  const cfg = rows[0] || {};
  const gstPct = Number(cfg.gst_rate ?? 18);
  const all = normalizePlans(cfg.plans_json ?? null);
  const shortest = all.filter((p) => p.enabled).sort((a, b) => a.months - b.months)[0] || null;
  const refPerMonth = shortest ? shortest.priceInr / shortest.months : null;
  return all.filter((p) => includeDisabled || p.enabled).map((p) => decoratePlan(p, gstPct, refPerMonth, shortest?.months || 0));
}

/** The plan for a code; falls back to the "most popular" (or first) enabled plan. */
export async function getActivePlan(code = null) {
  const plans = await getPlans();
  const wanted = LEGACY_PLAN_CODES[String(code || '').toUpperCase()] || String(code || '').toUpperCase();
  return plans.find((p) => p.code === wanted) || plans.find((p) => p.popular) || plans[0];
}

router.get('/plans', async (_req, res, next) => {
  try {
    res.json({
      plans: await getPlans(),
      razorpayConfigured: Boolean(env.razorpayKeyId && env.razorpayKeySecret),
    });
  } catch (err) {
    next(err);
  }
});

export const DEFAULT_PROMO_CODES = [
  {
    code: 'SAVE200',
    title: 'Limited-Time Offer · Flat ₹200 Off',
    discountInr: 200,
    enabled: true,
    showOnLanding: true,
    expiresAt: null,
    maxUses: null,
  },
];

export function normalizePromoCodes(raw, { strict = false } = {}) {
  let list = raw;
  if (raw == null || raw === '') {
    return strict ? [] : DEFAULT_PROMO_CODES.map((p) => ({ ...p }));
  }
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      if (strict) {
        const err = new Error('Invalid promo_codes JSON.');
        err.status = 400;
        throw err;
      }
      return DEFAULT_PROMO_CODES.map((p) => ({ ...p }));
    }
  }
  if (!Array.isArray(list)) {
    if (strict) {
      const err = new Error('promo_codes must be an array.');
      err.status = 400;
      throw err;
    }
    return DEFAULT_PROMO_CODES.map((p) => ({ ...p }));
  }

  const seen = new Set();
  const out = [];
  for (const item of list) {
    const code = String(item?.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 32);
    const title = String(item?.title || 'Limited-Time Promo').trim().slice(0, 120);
    const discountInr = Number(Number(item?.discountInr ?? item?.discount_inr ?? 0).toFixed(2));
    const enabled = item?.enabled !== false && item?.enabled !== 0;
    const showOnLanding = Boolean(item?.showOnLanding ?? item?.show_on_landing ?? false);
    const rawExp = String(item?.expiresAt ?? item?.expires_at ?? '').trim().slice(0, 32);
    const expiresAt = rawExp || null;
    const rawMax = item?.maxUses ?? item?.max_uses;
    const maxUses =
      rawMax !== null && rawMax !== undefined && rawMax !== ''
        ? Math.max(1, Math.round(Number(rawMax)))
        : null;

    if (!code || !(discountInr > 0) || discountInr > 100000) {
      if (strict) {
        const err = new Error(`Invalid promo entry${code ? ` (${code})` : ''}: code and discount (> ₹0) are required.`);
        err.status = 400;
        throw err;
      }
      continue;
    }
    if (expiresAt) {
      const expMs = new Date(expiresAt.length === 10 ? `${expiresAt}T23:59:59+05:30` : expiresAt).getTime();
      if (Number.isNaN(expMs)) {
        if (strict) {
          const err = new Error(`Invalid expiry date on promo ${code}.`);
          err.status = 400;
          throw err;
        }
        continue;
      }
    }
    if (seen.has(code)) {
      if (strict) {
        const err = new Error(`Duplicate promo code: ${code}`);
        err.status = 400;
        throw err;
      }
      continue;
    }
    seen.add(code);
    out.push({
      code,
      title: title || `Flat ₹${discountInr} Off`,
      discountInr,
      enabled,
      showOnLanding,
      expiresAt,
      maxUses: Number.isFinite(maxUses) ? maxUses : null,
    });
  }
  return out;
}

export function applyPromoDiscount({ baseInr, gstPct = 18, discountInr = 0 }) {
  const basePriceInr = Number(Number(baseInr || 0).toFixed(2));
  const cleanDiscount = Math.min(Math.max(0, Number(Number(discountInr || 0).toFixed(2))), Math.max(0, basePriceInr - 1));
  const subtotal = Number((basePriceInr - cleanDiscount).toFixed(2));
  const gstAmount = Number(((subtotal * Number(gstPct || 0)) / 100).toFixed(2));
  const totalAmount = Number((subtotal + gstAmount).toFixed(2));
  return {
    basePriceInr,
    discountInr: cleanDiscount,
    subtotal,
    gstAmount,
    totalAmount,
  };
}

function isPromoExpired(promo, now = new Date()) {
  if (!promo?.expiresAt) return false;
  const iso = promo.expiresAt.length === 10 ? `${promo.expiresAt}T23:59:59+05:30` : promo.expiresAt;
  const expMs = new Date(iso).getTime();
  return Number.isFinite(expMs) && expMs < now.getTime();
}

export async function getConfiguredPromoCodes() {
  const rows = await query(`SELECT promo_codes_json FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []);
  return normalizePromoCodes(rows[0]?.promo_codes_json ?? null);
}

export async function getPromoUsageCounts() {
  const rows = await query(`
    SELECT code, COUNT(*) AS cnt FROM (
      SELECT UPPER(promo_code) AS code, COALESCE(NULLIF(razorpay_order_id, ''), CONCAT('po-', id)) AS ref_key
      FROM paid_orders WHERE promo_code IS NOT NULL AND promo_code <> ''
      UNION
      SELECT UPPER(promo_code) AS code, COALESCE(NULLIF(razorpay_order_id, ''), CONCAT('sub-', id)) AS ref_key
      FROM subscriptions WHERE promo_code IS NOT NULL AND promo_code <> ''
    ) u
    GROUP BY code
  `).catch(() => []);
  const counts = {};
  for (const r of rows) counts[r.code] = Number(r.cnt || 0);
  return counts;
}

async function resolvePromoForOrder({ code, baseInr, gstPct, now = new Date() }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return null;
  const promos = await getConfiguredPromoCodes();
  const promo = promos.find((p) => p.code === cleanCode);
  if (!promo || !promo.enabled) {
    const err = new Error('Invalid or inactive promo code.');
    err.status = 400;
    throw err;
  }
  if (isPromoExpired(promo, now)) {
    const err = new Error(`Promo code ${promo.code} has expired.`);
    err.status = 400;
    throw err;
  }
  if (promo.maxUses != null) {
    const counts = await getPromoUsageCounts();
    if ((counts[promo.code] || 0) >= promo.maxUses) {
      const err = new Error(`Promo code ${promo.code} has reached its maximum usage limit.`);
      err.status = 400;
      throw err;
    }
  }
  return {
    promo,
    ...applyPromoDiscount({ baseInr, gstPct, discountInr: promo.discountInr }),
  };
}

router.get('/public-config', async (_req, res, next) => {
  try {
    const rows = await query(
      `SELECT annual_base_price, gst_rate, subscription_days, default_ai_pages, primary_domain, public_url, support_email, promo_codes_json
       FROM platform_config WHERE id = 1 LIMIT 1`
    );
    const cfg = rows[0] || {
      annual_base_price: 1999,
      gst_rate: 18,
      subscription_days: 365,
      default_ai_pages: 100,
      primary_domain: 'app.techxsolutions.io',
      public_url: 'https://app.techxsolutions.io',
      support_email: 'billing@techxsolutions.io',
      promo_codes_json: null,
    };
    const promos = normalizePromoCodes(cfg.promo_codes_json ?? null);
    let activePromo = null;
    const candidate = promos.find((p) => p.enabled && p.showOnLanding && !isPromoExpired(p));
    if (candidate) {
      let limitReached = false;
      if (candidate.maxUses != null) {
        const counts = await getPromoUsageCounts();
        limitReached = (counts[candidate.code] || 0) >= candidate.maxUses;
      }
      if (!limitReached) {
        activePromo = {
          code: candidate.code,
          title: candidate.title,
          discountInr: candidate.discountInr,
          expiresAt: candidate.expiresAt,
        };
      }
    }
    const { promo_codes_json: _ignored, plans_json: _plans, ...publicConfig } = cfg;
    res.json({
      config: publicConfig,
      plans: await getPlans(),
      activePromo,
      razorpayConfigured: Boolean(env.razorpayKeyId && env.razorpayKeySecret),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/promo/validate', async (req, res, next) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) {
      return res.status(400).json({ error: 'Please enter a promo code.' });
    }
    const plan = await getActivePlan(req.body?.planCode);
    const resolved = await resolvePromoForOrder({
      code,
      baseInr: plan.priceInr,
      gstPct: plan.gstPct,
    });
    res.json({
      valid: true,
      promo: {
        code: resolved.promo.code,
        title: resolved.promo.title,
        discountInr: resolved.promo.discountInr,
        expiresAt: resolved.promo.expiresAt,
      },
      basePriceInr: resolved.basePriceInr,
      discountInr: resolved.discountInr,
      subtotal: resolved.subtotal,
      gstAmount: resolved.gstAmount,
      totalAmount: resolved.totalAmount,
    });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
});

// Step 1 of Purchase Flow: Create Razorpay Order (no user account required yet)
router.post('/checkout/create-order', async (req, res, next) => {
  try {
    if (!env.razorpayKeyId || !env.razorpayKeySecret) {
      return res.status(503).json({
        error: 'Online payment checkout is currently unavailable. Please contact billing support.',
        code: 'RAZORPAY_NOT_CONFIGURED',
      });
    }

    const plan = await getActivePlan(req.body?.planCode);
    let appliedPromo = null;
    let pricing = applyPromoDiscount({ baseInr: plan.priceInr, gstPct: plan.gstPct, discountInr: 0 });
    const rawCode = String(req.body?.promoCode || '').trim().toUpperCase();
    if (rawCode) {
      try {
        const resolved = await resolvePromoForOrder({
          code: rawCode,
          baseInr: plan.priceInr,
          gstPct: plan.gstPct,
        });
        if (resolved) {
          appliedPromo = resolved.promo;
          pricing = resolved;
        }
      } catch (promoErr) {
        return res.status(promoErr.status || 400).json({ error: promoErr.message });
      }
    }
    const { basePriceInr, discountInr, subtotal, gstAmount, totalAmount } = pricing;
    const amountPaise = Math.round(totalAmount * 100);

    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `tx_${Date.now()}`,
        notes: {
          type: 'SUBSCRIPTION_CHECKOUT',
          planCode: plan.code,
          promoCode: appliedPromo?.code || '',
          discountInr: discountInr ? String(discountInr) : '0',
          buyerName: String(req.body.fullName || '').slice(0, 120),
          buyerEmail: String(req.body.email || '').slice(0, 120),
          buyerPhone: String(req.body.phone || '').slice(0, 30),
          buyerCompany: String(req.body.companyName || '').slice(0, 160),
          buyerGstin: String(req.body.gstin || '').toUpperCase().slice(0, 20),
        },
      }),
    });

    const rzpData = await rzpRes.json();
    if (!rzpRes.ok) {
      return res.status(502).json({
        error: rzpData?.error?.description || 'Failed to create Razorpay order.',
      });
    }

    res.json({
      orderId: rzpData.id,
      amountPaise: rzpData.amount,
      currency: rzpData.currency,
      keyId: env.razorpayKeyId,
      plan,
      basePriceInr,
      discountInr,
      promoCode: appliedPromo?.code || null,
      subtotal,
      gstAmount,
      totalAmount,
    });
  } catch (err) {
    next(err);
  }
});

// Step 2 of Purchase Flow: Verify Razorpay signature and issue activationToken for Account Creation
router.post('/checkout/verify', async (req, res, next) => {
  try {
    if (!env.razorpayKeyId || !env.razorpayKeySecret) {
      return res.status(503).json({ error: 'Razorpay credentials are not configured.' });
    }

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      fullName = '',
      email = '',
      phone = '',
      companyName = '',
      gstin = '',
      promoCode = '',
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Incomplete Razorpay payment verification payload.' });
    }

    if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      return res.status(400).json({
        status: 'FAILED',
        error: 'Razorpay payment signature verification failed.',
      });
    }

    const result = await fulfillPaidCheckoutOrder({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      // Promo/discount come only from the server-created order, never from the browser.
      buyer: { fullName, email, phone, companyName, gstin },
    });

    res.json({
      status: 'PAYMENT_VERIFIED',
      activationToken: result.activationToken,
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      promoCode: result.promoCode || null,
      discountInr: result.discountInr || 0,
      totalAmount: result.totalAmount,
      plan: result.plan,
    });
  } catch (err) {
    next(err);
  }
});

// Check activation token details before creating account
router.get('/activation/:token', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT id, razorpay_order_id, razorpay_payment_id, plan_name, amount_inr, gst_inr, total_inr,
              ai_credits_total, duration_days, buyer_name, buyer_email, buyer_phone, buyer_company, buyer_gstin, status
       FROM paid_orders WHERE activation_token = ? LIMIT 1`,
      [req.params.token]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Invalid or expired payment activation link.' });
    }
    res.json({ order: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Step 3 of Purchase Flow: Create Account (via Email+Password) linked to paid Razorpay order
router.post('/activate-account', async (req, res, next) => {
  try {
    const { activationToken, email, fullName, phone, password } = req.body;
    if (!activationToken) {
      return res.status(400).json({ error: 'Payment activation token is required.' });
    }

    const resolvedEmail = String(email || '').trim().toLowerCase();
    const resolvedName = String(fullName || '').trim();

    if (!resolvedEmail || !resolvedEmail.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid work email address.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Please set a password of at least 6 characters.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);

    const result = await withTransaction(async (conn) => {
      const [orders] = await conn.execute(
        `SELECT * FROM paid_orders WHERE activation_token = ? FOR UPDATE`,
        [activationToken]
      );
      if (!orders.length) {
        const err = new Error('Paid order not found.');
        err.status = 404;
        throw err;
      }
      const order = orders[0];
      if (order.status === 'ACTIVATED') {
        const err = new Error('This payment has already been used to activate an account. Please sign in.');
        err.status = 409;
        throw err;
      }

      const [existingUsers] = await conn.execute(`SELECT * FROM users WHERE email = ? LIMIT 1`, [resolvedEmail]);
      let user;
      if (existingUsers.length) {
        user = existingUsers[0];
        // Never let a payment take over an existing account: the buyer must prove they own it
        // with its current password. The password and role are never changed here.
        const owns = user.password_hash && user.role !== 'SUPER_ADMIN' && user.is_active
          && (await bcrypt.compare(String(password), user.password_hash));
        if (!owns) {
          const err = new Error(
            user.password_hash
              ? 'An account with this email already exists. Enter that account\'s current password to add this plan to it.'
              : 'An account with this email already exists. Set a password for it with "Forgot password" on the sign-in page, then come back to this link.'
          );
          err.status = 409;
          throw err;
        }
        await conn.execute(
          `UPDATE users SET
            full_name = COALESCE(NULLIF(?, ''), full_name),
            phone = COALESCE(NULLIF(?, ''), phone),
            last_login_at = NOW()
           WHERE id = ?`,
          [resolvedName || order.buyer_name || '', phone || order.buyer_phone || '', user.id]
        );
        const [uRows] = await conn.execute(`SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ?`, [user.id]);
        user = uRows[0];
      } else {
        const [uRes] = await conn.execute(
          `INSERT INTO users (email, full_name, phone, role, password_hash, is_active, last_login_at)
           VALUES (?, ?, ?, 'OWNER', ?, 1, NOW())`,
          [resolvedEmail, resolvedName || order.buyer_name || 'Business Owner', phone || order.buyer_phone || '', passwordHash]
        );
        const [uRows] = await conn.execute(`SELECT id, email, full_name, phone, role, is_active FROM users WHERE id = ?`, [uRes.insertId]);
        user = uRows[0];
      }

      const expiresAt = new Date(Date.now() + Number(order.duration_days || 365) * 24 * 60 * 60 * 1000);
      const [subRes] = await conn.execute(
        `INSERT INTO subscriptions (user_id, plan_code, plan_name, amount_inr, promo_code, discount_inr, gst_inr, total_inr, status, ai_credits_total, ai_credits_used, razorpay_order_id, razorpay_payment_id, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?)`,
        [
          user.id,
          order.plan_code,
          order.plan_name,
          order.amount_inr,
          order.promo_code || null,
          order.discount_inr || 0,
          order.gst_inr || 0,
          order.total_inr || order.amount_inr,
          order.ai_credits_total,
          order.razorpay_order_id,
          order.razorpay_payment_id,
          expiresAt,
        ]
      );
      const subInvNo = formatSubscriptionInvoiceNumber({ id: subRes.insertId });
      await conn.execute(`UPDATE subscriptions SET invoice_number = ? WHERE id = ?`, [subInvNo, subRes.insertId]);

      const [existingCompanies] = await conn.execute(`SELECT * FROM companies WHERE owner_user_id = ? LIMIT 1`, [user.id]);
      let company = existingCompanies[0] || null;
      if (!company && order.buyer_company) {
        const [cRes] = await conn.execute(
          `INSERT INTO companies (owner_user_id, legal_name, gstin, email, phone, onboarding_completed)
           VALUES (?, ?, ?, ?, ?, 0)`,
          [user.id, order.buyer_company, order.buyer_gstin || '', resolvedEmail, phone || order.buyer_phone || '']
        );
        await conn.execute(`INSERT INTO company_users (company_id, user_id, role, status) VALUES (?, ?, 'OWNER', 'ACTIVE')`, [cRes.insertId, user.id]);
        const [cRows] = await conn.execute(`SELECT * FROM companies WHERE id = ?`, [cRes.insertId]);
        company = cRows[0];
      }

      await conn.execute(
        `UPDATE paid_orders SET status = 'ACTIVATED', activated_user_id = ?, activated_at = NOW() WHERE id = ?`,
        [user.id, order.id]
      );

      const [subRows] = await conn.execute(`SELECT * FROM subscriptions WHERE id = ?`, [subRes.insertId]);
      return { user, subscription: subRows[0], company };
    });

    const sid = await recordSession(result.user.id, req);
    const token = signToken(result.user, sid);
    res.status(201).json({
      token,
      user: result.user,
      subscription: result.subscription,
      company: result.company,
    });
  } catch (err) {
    next(err);
  }
});

async function loadTopupInvoiceContext(topupRow, fallbackCompany = null, fallbackUser = null) {
  const [platRows, compRows, userRows] = await Promise.all([
    query(`SELECT primary_domain, support_email FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []),
    topupRow.company_id
      ? query(`SELECT legal_name, gstin FROM companies WHERE id = ? LIMIT 1`, [topupRow.company_id]).catch(() => [])
      : Promise.resolve([]),
    query(`SELECT email, full_name FROM users WHERE id = ? LIMIT 1`, [topupRow.user_id]).catch(() => []),
  ]);
  const comp = compRows[0] || fallbackCompany || {};
  const u = userRows[0] || fallbackUser || {};
  return {
    platform: platRows[0] || {},
    buyer: {
      companyName: comp.legal_name || '',
      gstin: comp.gstin || '',
      fullName: u.full_name || '',
      email: u.email || '',
    },
  };
}

/** Full Razorpay order (amount, status, notes), or null when it can't be fetched. */
async function fetchRazorpayOrder(orderId) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret || !orderId) return null;
  try {
    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const r = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!r.ok) return null;
    return await r.json().catch(() => null);
  } catch {
    return null;
  }
}

/**
 * A signed payment only proves money moved for *some* order. Before granting anything,
 * check the order was created for this purpose and for the full expected amount, so a
 * cheap order (e.g. a credit top-up) can't be redeemed for a plan, or one order used twice.
 */
function assertOrderMatches(order, { type, expectedTotalInr }) {
  const fail = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (!order) throw Object.assign(new Error('Could not confirm this payment with Razorpay. Please retry in a minute.'), { status: 502 });
  if (order.notes?.type !== type) throw fail('This payment was made for a different purchase and cannot be used here.');
  const expectedPaise = Math.round(Number(expectedTotalInr) * 100);
  if (Number(order.amount) !== expectedPaise || String(order.currency || 'INR') !== 'INR') {
    throw fail('The amount paid does not match the price of this plan.');
  }
  if (Number(order.amount_paid ?? order.amount) < expectedPaise) throw fail('This order has not been fully paid.');
}

async function fetchRazorpayOrderNotes(orderId) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret || !orderId) return {};
  try {
    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const r = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!r.ok) return {};
    const d = await r.json().catch(() => ({}));
    return d?.notes || {};
  } catch {
    return {};
  }
}

export async function fulfillPaidCheckoutOrder({ orderId, paymentId, signature = '', buyer: buyerIn = {}, trustedPlanCode = null }) {
  // The plan always comes from the Razorpay order (created server-side), never from the browser.
  const [alreadyPaid] = await query(`SELECT id FROM paid_orders WHERE razorpay_order_id = ? LIMIT 1`, [orderId]).catch(() => []);
  const rzpOrder = alreadyPaid ? null : await fetchRazorpayOrder(orderId);
  const orderNotes = rzpOrder?.notes || (alreadyPaid ? await fetchRazorpayOrderNotes(orderId) : {});
  // Buyer details typed on our checkout form: sent by the browser, and also saved in
  // the order notes at create-order time (used when the browser didn't send them).
  const buyer = {
    ...buyerIn,
    fullName: buyerIn.fullName || orderNotes.buyerName || '',
    email: buyerIn.email || orderNotes.buyerEmail || '',
    phone: buyerIn.phone || orderNotes.buyerPhone || '',
    companyName: buyerIn.companyName || orderNotes.buyerCompany || '',
    gstin: buyerIn.gstin || orderNotes.buyerGstin || '',
  };
  // Only the email/phone the buyer typed on our site are trusted. Razorpay Checkout
  // pre-fills the last contact used on that browser, so the payment's email/contact
  // can belong to a different (earlier) customer — never send activation there.
  const resolvedEmail = String(buyer.email || '').trim().toLowerCase();
  const resolvedPhone = String(buyer.phone || '').trim();

  const plan = await getActivePlan(trustedPlanCode || orderNotes.planCode);
  const promoCode = String(orderNotes.promoCode || buyer.promoCode || '').trim().toUpperCase().slice(0, 32) || null;
  let discountVal = Number(orderNotes.discountInr ?? buyer.discountInr ?? 0);
  if (promoCode && !(discountVal > 0)) {
    const resolved = await resolvePromoForOrder({
      code: promoCode,
      baseInr: plan.priceInr,
      gstPct: plan.gstPct,
    }).catch(() => null);
    if (resolved) discountVal = resolved.discountInr;
  }
  const { subtotal, gstAmount, totalAmount, discountInr } = applyPromoDiscount({
    baseInr: plan.priceInr,
    gstPct: plan.gstPct,
    discountInr: discountVal,
  });
  if (!alreadyPaid) assertOrderMatches(rzpOrder, { type: 'SUBSCRIPTION_CHECKOUT', expectedTotalInr: totalAmount });

  const outcome = await withTransaction(async (conn) => {
    const [existing] = await conn.execute(`SELECT * FROM paid_orders WHERE razorpay_order_id = ? LIMIT 1 FOR UPDATE`, [orderId]);
    if (existing.length) {
      return { alreadyProcessed: true, activationToken: existing[0].activation_token, order: existing[0] };
    }
    const activationToken = crypto.randomBytes(24).toString('hex');
    await conn.execute(
      `INSERT INTO paid_orders (
        razorpay_order_id, razorpay_payment_id, razorpay_signature,
        plan_code, plan_name, amount_inr, promo_code, discount_inr, gst_inr, total_inr, ai_credits_total, duration_days,
        buyer_name, buyer_email, buyer_phone, buyer_company, buyer_gstin, activation_token
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        paymentId || '',
        signature || 'WEBHOOK',
        plan.code,
        plan.name,
        subtotal,
        promoCode,
        discountInr,
        gstAmount,
        totalAmount,
        plan.aiCredits,
        plan.days,
        String(buyer.fullName || '').slice(0, 120),
        resolvedEmail,
        resolvedPhone,
        String(buyer.companyName || '').slice(0, 160),
        String(buyer.gstin || '').toUpperCase().slice(0, 20),
        activationToken,
      ]
    );
    return { alreadyProcessed: false, activationToken, order: null };
  });

  // TechX's own tax invoice in techx_invoice (queued once per payment; never blocks the purchase).
  const [paidRow] = await query(`SELECT id FROM paid_orders WHERE razorpay_order_id = ? LIMIT 1`, [orderId]).catch(() => []);
  if (paidRow) await queueTechxInvoice('PLAN_PURCHASE', paidRow.id);

  if (!outcome.alreadyProcessed && resolvedEmail && getMailStatus().configured) {
    sendActivationEmail({
      to: resolvedEmail,
      buyerName: buyer.fullName || '',
      activationUrl: `${env.clientUrl}/activate?token=${outcome.activationToken}`,
      orderId,
      totalInr: totalAmount,
    }).catch((e) => console.error('[Activation Email]', e.message));
  }

  return {
    alreadyProcessed: outcome.alreadyProcessed,
    activationToken: outcome.activationToken,
    promoCode: outcome.order ? outcome.order.promo_code : promoCode,
    discountInr: outcome.order ? Number(outcome.order.discount_inr || 0) : discountInr,
    totalAmount: outcome.order ? Number(outcome.order.total_inr) : totalAmount,
    plan,
  };
}

export async function fulfillPaidTopupOrder({ orderId, paymentId, subscriptionFallback = null, company = null, actorUser = null }) {
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.execute(`SELECT * FROM ai_credit_topups WHERE razorpay_order_id = ? LIMIT 1 FOR UPDATE`, [orderId]);
    let topup = rows[0];
    if (!topup) {
      if (!subscriptionFallback) return { notFound: true };
      // No pending row: the pack comes only from the server-created Razorpay order, never from the browser.
      const notes = await fetchRazorpayOrderNotes(orderId);
      if (notes.type !== 'AI_CREDIT_TOPUP' || !notes.packCode) return { notFound: true };
      const allPacks = await getConfiguredTopupPacks({ includeDisabled: true });
      const pack = allPacks.find((p) => p.code === notes.packCode);
      if (!pack) return { notFound: true };
      // Same pricing as /topup/create-order: pack price + GST (the customer was charged the GST-inclusive total).
      const plan = await getActivePlan().catch(() => null);
      const gstPct = Number(plan?.gstPct ?? 18);
      const fbGst = Number(((pack.priceInr * gstPct) / 100).toFixed(2));
      const fbTotal = Number((pack.priceInr + fbGst).toFixed(2));
      const [ins] = await conn.execute(
        `INSERT INTO ai_credit_topups
           (company_id, user_id, subscription_id, pack_code, pack_name, credits_added, amount_inr, gst_inr, total_inr, razorpay_order_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
        [company?.id || null, subscriptionFallback.user_id, subscriptionFallback.id, pack.code, pack.name, pack.credits, pack.priceInr, fbGst, fbTotal, orderId]
      );
      const [created] = await conn.execute(`SELECT * FROM ai_credit_topups WHERE id = ?`, [ins.insertId]);
      topup = created[0];
    }

    if (topup.status === 'PAID') {
      const [subs] = await conn.execute(`SELECT * FROM subscriptions WHERE id = ?`, [topup.subscription_id]);
      return { alreadyProcessed: true, topup, subscription: subs[0] };
    }

    const invoiceNumber = formatTopupInvoiceNumber(topup);
    await conn.execute(
      `UPDATE ai_credit_topups SET status = 'PAID', razorpay_payment_id = ?, invoice_number = COALESCE(invoice_number, ?), paid_at = NOW() WHERE id = ?`,
      [paymentId || '', invoiceNumber, topup.id]
    );
    await conn.execute(
      `UPDATE subscriptions SET ai_credits_total = ai_credits_total + ? WHERE id = ?`,
      [topup.credits_added, topup.subscription_id]
    );

    const [updatedTopup] = await conn.execute(`SELECT * FROM ai_credit_topups WHERE id = ?`, [topup.id]);
    const [updatedSub] = await conn.execute(`SELECT * FROM subscriptions WHERE id = ?`, [topup.subscription_id]);
    return { alreadyProcessed: false, topup: updatedTopup[0], subscription: updatedSub[0] };
  });

  if (result.notFound) return result;

  await queueTechxInvoice('AI_CREDIT_TOPUP', result.topup.id);

  const invoiceNumber = formatTopupInvoiceNumber(result.topup);
  let invoiceEmailSent = false;
  if (!result.alreadyProcessed) {
    const cid = result.topup.company_id || company?.id || null;
    const uid = actorUser?.id || result.topup.user_id;
    if (cid) {
      await logAudit({
        companyId: cid,
        userId: uid,
        actorName: actorUser?.full_name || 'Razorpay Webhook',
        entityType: 'SUBSCRIPTION',
        entityId: String(result.subscription.id),
        action: 'AI_CREDITS_TOPPED_UP',
        details: { packCode: result.topup.pack_code, creditsAdded: result.topup.credits_added, paymentId, invoiceNumber },
      });
      await createNotification({
        companyId: cid,
        userId: uid,
        category: 'SUBSCRIPTION',
        title: `AI Credits Top-Up Confirmed (+${result.topup.credits_added} Credits)`,
        message: `${result.topup.pack_name} credited. Tax invoice ${invoiceNumber} is ready in Billing & Credits.`,
        linkPath: '/billing',
      });
    }
    try {
      const ctx = await loadTopupInvoiceContext(result.topup, company, actorUser);
      if (ctx.buyer.email) {
        const pdfBuffer = await renderTopupInvoicePdf({ topup: result.topup, ...ctx });
        await sendTopupInvoiceEmail({
          to: ctx.buyer.email,
          buyerName: ctx.buyer.companyName || ctx.buyer.fullName,
          invoiceNumber,
          topup: result.topup,
          pdfBuffer,
        });
        invoiceEmailSent = true;
      }
    } catch (mailErr) {
      console.warn('[TopUp Invoice Email]', mailErr?.message || mailErr);
    }
  }

  return { alreadyProcessed: result.alreadyProcessed, topup: result.topup, subscription: result.subscription, invoiceNumber, invoiceEmailSent };
}

export async function fulfillSubscriptionRenewal({ userId, orderId, paymentId, promoCode = '', discountInr = null, trustedPlanCode = null }) {
  const [alreadyRenewed] = await query(`SELECT * FROM subscriptions WHERE razorpay_order_id = ? LIMIT 1`, [orderId]).catch(() => []);
  if (alreadyRenewed) {
    if (Number(alreadyRenewed.user_id) !== Number(userId)) throw Object.assign(new Error('This payment belongs to another account.'), { status: 403 });
    return { alreadyProcessed: true, subscription: alreadyRenewed, plan: await getActivePlan(alreadyRenewed.plan_code).catch(() => ({})) };
  }
  const rzpOrder = await fetchRazorpayOrder(orderId);
  const orderNotes = rzpOrder?.notes || {};
  if (String(orderNotes.userId || '') !== String(userId)) {
    throw Object.assign(new Error('This renewal payment was made for another account.'), { status: 403 });
  }
  const plan = await getActivePlan(trustedPlanCode || orderNotes.planCode);
  const resolvedPromoCode = String(orderNotes.promoCode || promoCode || '').trim().toUpperCase().slice(0, 32) || null;
  let discountVal = Number(orderNotes.discountInr ?? discountInr ?? 0);
  if (resolvedPromoCode && !(discountVal > 0)) {
    const resolved = await resolvePromoForOrder({
      code: resolvedPromoCode,
      baseInr: plan.priceInr,
      gstPct: plan.gstPct,
    }).catch(() => null);
    if (resolved) discountVal = resolved.discountInr;
  }
  const pricing = applyPromoDiscount({
    baseInr: plan.priceInr,
    gstPct: plan.gstPct,
    discountInr: discountVal,
  });
  const subtotalInr = pricing.subtotal;
  const appliedDiscountInr = pricing.discountInr;
  const gstInr = pricing.gstAmount;
  const totalInr = pricing.totalAmount;
  assertOrderMatches(rzpOrder, { type: 'SUBSCRIPTION_RENEWAL', expectedTotalInr: totalInr });
  const out = await withTransaction(async (conn) => {
    const [existing] = await conn.execute(`SELECT * FROM subscriptions WHERE razorpay_order_id = ? LIMIT 1 FOR UPDATE`, [orderId]);
    if (existing.length) return { alreadyProcessed: true, subscription: existing[0], plan };
    // Yearly AI credits expire when the annual term ends/renews; fresh annual credits start at 0 used.
    await conn.execute(`UPDATE subscriptions SET status = 'EXPIRED' WHERE user_id = ? AND status = 'ACTIVE'`, [userId]);
    const expiresAt = new Date(Date.now() + plan.days * 24 * 60 * 60 * 1000);
    const [ins] = await conn.execute(
      `INSERT INTO subscriptions (user_id, plan_code, plan_name, amount_inr, promo_code, discount_inr, gst_inr, total_inr, status, ai_credits_total, ai_credits_used, razorpay_order_id, razorpay_payment_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 0, ?, ?, ?)`,
      [userId, plan.code, plan.name, subtotalInr, resolvedPromoCode, appliedDiscountInr, gstInr, totalInr, plan.aiCredits, orderId, paymentId || '', expiresAt]
    );
    const invNo = formatSubscriptionInvoiceNumber({ id: ins.insertId });
    await conn.execute(`UPDATE subscriptions SET invoice_number = ? WHERE id = ?`, [invNo, ins.insertId]);
    const [created] = await conn.execute(`SELECT * FROM subscriptions WHERE id = ?`, [ins.insertId]);
    return { alreadyProcessed: false, subscription: created[0], plan };
  });

  if (out.subscription) await queueTechxInvoice('PLAN_RENEWAL', out.subscription.id);

  if (!out.alreadyProcessed && out.subscription) {
    try {
      const ctx = await loadSubscriptionInvoiceContext(out.subscription);
      if (ctx.buyer.email) {
        const invoiceNumber = formatSubscriptionInvoiceNumber(out.subscription);
        const pdfBuffer = await renderSubscriptionInvoicePdf({ subscription: out.subscription, ...ctx });
        await sendSubscriptionInvoiceEmail({
          to: ctx.buyer.email,
          buyerName: ctx.buyer.companyName || ctx.buyer.fullName,
          invoiceNumber,
          subscription: out.subscription,
          pdfBuffer,
        });
      }
    } catch (mailErr) {
      console.warn('[Subscription Invoice Email]', mailErr?.message || mailErr);
    }
  }
  return out;
}

async function loadSubscriptionInvoiceContext(subRow, fallbackCompany = null, fallbackUser = null) {
  const [platRows, compRows, userRows, orderRows] = await Promise.all([
    query(`SELECT primary_domain, support_email, gst_rate FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []),
    query(`SELECT legal_name, gstin FROM companies WHERE owner_user_id = ? ORDER BY id ASC LIMIT 1`, [subRow.user_id]).catch(() => []),
    query(`SELECT email, full_name FROM users WHERE id = ? LIMIT 1`, [subRow.user_id]).catch(() => []),
    subRow.razorpay_order_id
      ? query(`SELECT gst_inr, total_inr, buyer_company, buyer_gstin FROM paid_orders WHERE razorpay_order_id = ? LIMIT 1`, [subRow.razorpay_order_id]).catch(() => [])
      : Promise.resolve([]),
  ]);
  const plat = platRows[0] || {};
  const comp = compRows[0] || fallbackCompany || {};
  const u = userRows[0] || fallbackUser || {};
  const po = orderRows[0] || {};
  const gstPct = Number(plat.gst_rate ?? 18);
  const baseAmt = Number(subRow.amount_inr || 0);
  const gstAmt = Number(subRow.gst_inr || po.gst_inr || 0) || Number(((baseAmt * gstPct) / 100).toFixed(2));
  const totalAmt = Number(subRow.total_inr || po.total_inr || 0) || Number((baseAmt + gstAmt).toFixed(2));

  return {
    platform: plat,
    enrichedSub: { ...subRow, gst_inr: gstAmt, total_inr: totalAmt, invoice_number: formatSubscriptionInvoiceNumber(subRow) },
    buyer: {
      companyName: comp.legal_name || po.buyer_company || '',
      gstin: comp.gstin || po.buyer_gstin || '',
      fullName: u.full_name || '',
      email: u.email || '',
    },
  };
}

router.post('/razorpay/webhook', async (req, res, next) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    if (!env.razorpayWebhookSecret) {
      console.warn('[Razorpay Webhook] RAZORPAY_WEBHOOK_SECRET is not set; event ignored.');
      return res.status(503).json({ error: 'Webhook not configured' });
    }
    if (typeof req.rawBody !== 'string' || !verifyRazorpayWebhookSignature(req.rawBody, signature)) {
      return res.status(400).json({ error: 'Invalid webhook signature' });
    }

    const event = String(req.body?.event || '');
    if (['payment.captured', 'order.paid'].includes(event)) {
      const payEntity = req.body?.payload?.payment?.entity || {};
      const ordEntity = req.body?.payload?.order?.entity || {};
      const orderId = payEntity.order_id || ordEntity.id || '';
      const paymentId = payEntity.id || '';

      if (orderId) {
        let notes = { ...(ordEntity.notes || {}), ...(payEntity.notes || {}) };
        if (!notes.type) {
          const fetchedNotes = await fetchRazorpayOrderNotes(orderId);
          notes = { ...fetchedNotes, ...notes };
        }

        const existingTopups = await query(`SELECT id FROM ai_credit_topups WHERE razorpay_order_id = ? LIMIT 1`, [orderId]).catch(() => []);
        if (notes.type === 'AI_CREDIT_TOPUP' || existingTopups.length) {
          let subFallback = null;
          if (!existingTopups.length && notes.subscriptionId) {
            const sRows = await query(`SELECT * FROM subscriptions WHERE id = ? LIMIT 1`, [notes.subscriptionId]);
            subFallback = sRows[0] || null;
          }
          const out = await fulfillPaidTopupOrder({
            orderId,
            paymentId,
            subscriptionFallback: subFallback,
            company: notes.companyId ? { id: Number(notes.companyId) } : null,
          });
          return res.json({ received: true, recovered: 'AI_CREDIT_TOPUP', alreadyProcessed: Boolean(out.alreadyProcessed), invoiceNumber: out.invoiceNumber || null });
        }

        if (notes.type === 'SUBSCRIPTION_RENEWAL' && notes.userId) {
          const out = await fulfillSubscriptionRenewal({
            userId: Number(notes.userId),
            orderId,
            paymentId,
            promoCode: notes.promoCode || '',
            discountInr: notes.discountInr != null ? Number(notes.discountInr) : null,
            trustedPlanCode: notes.planCode || null,
          });
          return res.json({ received: true, recovered: 'SUBSCRIPTION_RENEWAL', alreadyProcessed: Boolean(out.alreadyProcessed) });
        }

        if (notes.type === 'SUBSCRIPTION_CHECKOUT' || notes.planCode || payEntity.email || ordEntity.receipt?.startsWith('tx_')) {
          const out = await fulfillPaidCheckoutOrder({
            orderId,
            paymentId,
            signature: 'WEBHOOK',
            trustedPlanCode: notes.planCode || null,
            buyer: {
              fullName: notes.buyerName || '',
              email: notes.buyerEmail || '',
              phone: notes.buyerPhone || '',
              companyName: notes.buyerCompany || '',
              gstin: notes.buyerGstin || '',
              promoCode: notes.promoCode || '',
              discountInr: notes.discountInr != null ? Number(notes.discountInr) : null,
            },
          });
          return res.json({ received: true, recovered: 'SUBSCRIPTION_CHECKOUT', alreadyProcessed: Boolean(out.alreadyProcessed) });
        }
      }
    }

    res.json({ received: true });
  } catch (err) {
    next(err);
  }
});

router.get('/subscription', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.company?.owner_user_id || req.user.id;
    const [subs, plans, configuredPacks, topups] = await Promise.all([
      query(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC`, [ownerId]),
      getPlans(),
      getConfiguredTopupPacks(),
      query(`SELECT * FROM ai_credit_topups WHERE user_id = ? AND status = 'PAID' ORDER BY id DESC LIMIT 20`, [ownerId]).catch(() => []),
    ]);
    const plan = plans.find((p) => p.popular) || plans[0];
    const gstPct = Number(plan?.gstPct ?? 18);
    const topupPacks = configuredPacks.map((p) => {
      const gstInr = Number(((p.priceInr * gstPct) / 100).toFixed(2));
      return { ...p, gstPct, gstInr, totalInr: Number((p.priceInr + gstInr).toFixed(2)) };
    });
    const enrichSub = (s) => {
      if (!s) return null;
      const baseAmt = Number(s.amount_inr || 0);
      const gstAmt = Number(s.gst_inr || 0) || Number(((baseAmt * gstPct) / 100).toFixed(2));
      const totalAmt = Number(s.total_inr || 0) || Number((baseAmt + gstAmt).toFixed(2));
      return { ...s, gst_inr: gstAmt, total_inr: totalAmt, invoice_number: formatSubscriptionInvoiceNumber(s) };
    };
    res.json({
      current: enrichSub(req.subscription || subs[0] || null),
      history: (subs || []).map(enrichSub),
      plans,
      topupPacks,
      topups: (topups || []).map((t) => ({ ...t, invoice_number: formatTopupInvoiceNumber(t) })),
      razorpayConfigured: Boolean(env.razorpayKeyId && env.razorpayKeySecret),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/topup/create-order', requireAuth, requireActiveSubscription, requirePermission('billing.manage'), async (req, res, next) => {
  try {
    if (!env.razorpayKeyId || !env.razorpayKeySecret) {
      return res.status(503).json({
        error: 'Online credit top-up checkout is currently unavailable. Please configure Razorpay keys.',
        code: 'RAZORPAY_NOT_CONFIGURED',
      });
    }
    const activePacks = await getConfiguredTopupPacks();
    const pack = activePacks.find((p) => p.code === req.body?.packCode);
    if (!pack) {
      return res.status(400).json({ error: 'Please select a valid AI credit top-up pack.' });
    }
    const sub = req.subscription;
    if (!sub) {
      return res.status(400).json({ error: 'No active subscription found to credit.' });
    }

    const plan = await getActivePlan();
    const gstPct = Number(plan.gstPct ?? 18);
    const subtotal = pack.priceInr;
    const gstAmount = Number(((subtotal * gstPct) / 100).toFixed(2));
    const totalAmount = Number((subtotal + gstAmount).toFixed(2));
    const amountPaise = Math.round(totalAmount * 100);

    const rzpData = await createRazorpayOrder({
      amountPaise,
      receipt: `topup_${sub.id}_${Date.now()}`,
      notes: {
        type: 'AI_CREDIT_TOPUP',
        packCode: pack.code,
        credits: String(pack.credits),
        companyId: String(req.company?.id || ''),
        subscriptionId: String(sub.id),
      },
    });

    await query(
      `INSERT INTO ai_credit_topups
         (company_id, user_id, subscription_id, pack_code, pack_name, credits_added, amount_inr, gst_inr, total_inr, razorpay_order_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      [req.company?.id || null, sub.user_id, sub.id, pack.code, pack.name, pack.credits, subtotal, gstAmount, totalAmount, rzpData.id]
    );

    res.json({
      orderId: rzpData.id,
      amountPaise: rzpData.amount,
      currency: rzpData.currency,
      keyId: env.razorpayKeyId,
      pack: { ...pack, gstPct, gstInr: gstAmount, totalInr: totalAmount },
      subtotal,
      gstAmount,
      totalAmount,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/topup/verify', requireAuth, requireActiveSubscription, requirePermission('billing.manage'), async (req, res, next) => {
  try {
    if (!env.razorpayKeySecret) return res.status(503).json({ error: 'Razorpay not configured.' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Incomplete Razorpay payment verification payload.' });
    }
    if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      return res.status(400).json({ error: 'Invalid Razorpay signature. Top-up rejected.' });
    }

    const result = await fulfillPaidTopupOrder({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      subscriptionFallback: req.subscription,
      company: req.company,
      actorUser: req.user,
    });
    if (result.notFound) {
      return res.status(404).json({ error: 'This payment does not match an AI credit top-up order.' });
    }

    res.json({
      success: true,
      creditsAdded: result.topup.credits_added,
      invoiceNumber: result.invoiceNumber,
      invoiceEmailSent: result.invoiceEmailSent,
      topup: { ...result.topup, invoice_number: result.invoiceNumber },
      subscription: result.subscription,
      message: `Added +${result.topup.credits_added} AI scan credits. Invoice ${result.invoiceNumber}${result.invoiceEmailSent ? ' emailed to you.' : ' is ready to download.'}`,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/topups/:id/invoice', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.company?.owner_user_id || req.user.id;
    const rows = await query(
      `SELECT * FROM ai_credit_topups WHERE id = ? AND status = 'PAID' AND (user_id = ? OR ? = 'SUPER_ADMIN') LIMIT 1`,
      [req.params.id, ownerId, req.user.role]
    );
    if (!rows.length) return res.status(404).json({ error: 'Top-up invoice not found.' });
    const topup = rows[0];
    const [platRows, compRows, userRows] = await Promise.all([
      query(`SELECT primary_domain, support_email FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []),
      topup.company_id
        ? query(`SELECT legal_name, gstin FROM companies WHERE id = ? LIMIT 1`, [topup.company_id]).catch(() => [])
        : Promise.resolve([]),
      query(`SELECT email, full_name FROM users WHERE id = ? LIMIT 1`, [topup.user_id]).catch(() => []),
    ]);
    const comp = compRows[0] || req.company || {};
    const u = userRows[0] || req.user || {};
    const pdf = await renderTopupInvoicePdf({
      topup,
      platform: platRows[0] || {},
      buyer: {
        companyName: comp.legal_name || '',
        gstin: comp.gstin || '',
        fullName: u.full_name || '',
        email: u.email || '',
      },
    });
    const invNo = formatTopupInvoiceNumber(topup);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${invNo}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

router.post('/topups/:id/email-invoice', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.company?.owner_user_id || req.user.id;
    const rows = await query(
      `SELECT * FROM ai_credit_topups WHERE id = ? AND status = 'PAID' AND (user_id = ? OR ? = 'SUPER_ADMIN') LIMIT 1`,
      [req.params.id, ownerId, req.user.role]
    );
    if (!rows.length) return res.status(404).json({ error: 'Top-up invoice not found.' });
    const topup = rows[0];
    const [platRows, compRows, userRows] = await Promise.all([
      query(`SELECT primary_domain, support_email FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []),
      topup.company_id
        ? query(`SELECT legal_name, gstin FROM companies WHERE id = ? LIMIT 1`, [topup.company_id]).catch(() => [])
        : Promise.resolve([]),
      query(`SELECT email, full_name FROM users WHERE id = ? LIMIT 1`, [topup.user_id]).catch(() => []),
    ]);
    const comp = compRows[0] || req.company || {};
    const u = userRows[0] || req.user || {};
    const to = String(req.body?.email || u.email || req.user?.email || '').trim();
    if (!to) return res.status(400).json({ error: 'Recipient email address is unavailable.' });
    const invoiceNumber = formatTopupInvoiceNumber(topup);
    const pdfBuffer = await renderTopupInvoicePdf({
      topup,
      platform: platRows[0] || {},
      buyer: {
        companyName: comp.legal_name || '',
        gstin: comp.gstin || '',
        fullName: u.full_name || '',
        email: to,
      },
    });
    await sendTopupInvoiceEmail({
      to,
      buyerName: comp.legal_name || u.full_name || '',
      invoiceNumber,
      topup,
      pdfBuffer,
    });
    res.json({ success: true, sentTo: to, invoiceNumber });
  } catch (err) {
    next(err);
  }
});

router.post('/subscription/renew/create-order', requireAuth, requirePermission('billing.manage'), async (req, res, next) => {
  try {
    if (!env.razorpayKeyId || !env.razorpayKeySecret) {
      return res.status(503).json({
        error: 'Subscription renewal checkout is currently unavailable.',
      });
    }
    const plan = await getActivePlan(req.body?.planCode);
    let appliedPromo = null;
    let pricing = applyPromoDiscount({ baseInr: plan.priceInr, gstPct: plan.gstPct, discountInr: 0 });
    const rawCode = String(req.body?.promoCode || '').trim().toUpperCase();
    if (rawCode) {
      try {
        const resolved = await resolvePromoForOrder({
          code: rawCode,
          baseInr: plan.priceInr,
          gstPct: plan.gstPct,
        });
        if (resolved) {
          appliedPromo = resolved.promo;
          pricing = resolved;
        }
      } catch (promoErr) {
        return res.status(promoErr.status || 400).json({ error: promoErr.message });
      }
    }
    const { basePriceInr, discountInr, subtotal, gstAmount, totalAmount } = pricing;
    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: Math.round(totalAmount * 100),
        currency: 'INR',
        receipt: `ren_${req.company?.owner_user_id || req.user.id}_${Date.now()}`,
        notes: {
          type: 'SUBSCRIPTION_RENEWAL',
          // The workspace's plan belongs to the company owner (see loadGoverningSubscription).
          userId: String(req.company?.owner_user_id || req.user.id),
          planCode: plan.code,
          promoCode: appliedPromo?.code || '',
          discountInr: discountInr ? String(discountInr) : '0',
        },
      }),
    });
    const rzpData = await rzpRes.json();
    if (!rzpRes.ok) return res.status(502).json({ error: rzpData?.error?.description || 'Razorpay order failed.' });
    res.json({
      orderId: rzpData.id,
      amountPaise: rzpData.amount,
      currency: rzpData.currency,
      keyId: env.razorpayKeyId,
      plan,
      basePriceInr,
      discountInr,
      promoCode: appliedPromo?.code || null,
      subtotal,
      gstAmount,
      totalAmount,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/subscription/renew/verify', requireAuth, requirePermission('billing.manage'), async (req, res, next) => {
  try {
    if (!env.razorpayKeySecret) return res.status(503).json({ error: 'Razorpay not configured.' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      return res.status(400).json({ error: 'Invalid Razorpay signature.' });
    }
    const out = await fulfillSubscriptionRenewal({
      userId: Number(req.company?.owner_user_id || req.user.id),
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
    });
    const invNo = formatSubscriptionInvoiceNumber(out.subscription);
    res.json({
      subscription: { ...out.subscription, invoice_number: invNo },
      invoiceNumber: invNo,
      message: `Renewed ${out.plan.name} successfully. Tax invoice ${invNo} is ready.`,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/subscriptions/:id/invoice', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.company?.owner_user_id || req.user.id;
    const rows = await query(
      `SELECT * FROM subscriptions WHERE id = ? AND (user_id = ? OR ? = 'SUPER_ADMIN') LIMIT 1`,
      [req.params.id, ownerId, req.user.role]
    );
    if (!rows.length) return res.status(404).json({ error: 'Subscription invoice not found.' });
    const ctx = await loadSubscriptionInvoiceContext(rows[0], req.company, req.user);
    const pdf = await renderSubscriptionInvoicePdf({
      subscription: ctx.enrichedSub,
      platform: ctx.platform,
      buyer: ctx.buyer,
    });
    const invNo = formatSubscriptionInvoiceNumber(ctx.enrichedSub);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${invNo}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

router.post('/subscriptions/:id/email-invoice', requireAuth, async (req, res, next) => {
  try {
    const ownerId = req.company?.owner_user_id || req.user.id;
    const rows = await query(
      `SELECT * FROM subscriptions WHERE id = ? AND (user_id = ? OR ? = 'SUPER_ADMIN') LIMIT 1`,
      [req.params.id, ownerId, req.user.role]
    );
    if (!rows.length) return res.status(404).json({ error: 'Subscription invoice not found.' });
    const ctx = await loadSubscriptionInvoiceContext(rows[0], req.company, req.user);
    const to = String(req.body?.email || ctx.buyer.email || req.user?.email || '').trim();
    if (!to) return res.status(400).json({ error: 'Recipient email address is unavailable.' });
    const invoiceNumber = formatSubscriptionInvoiceNumber(ctx.enrichedSub);
    const pdfBuffer = await renderSubscriptionInvoicePdf({
      subscription: ctx.enrichedSub,
      platform: ctx.platform,
      buyer: { ...ctx.buyer, email: to },
    });
    await sendSubscriptionInvoiceEmail({
      to,
      buyerName: ctx.buyer.companyName || ctx.buyer.fullName || '',
      invoiceNumber,
      subscription: ctx.enrichedSub,
      pdfBuffer,
    });
    res.json({ success: true, sentTo: to, invoiceNumber });
  } catch (err) {
    next(err);
  }
});

export default router;
