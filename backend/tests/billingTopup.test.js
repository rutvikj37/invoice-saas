import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import {
  TOPUP_PACKS,
  normalizeTopupPacks,
  DEFAULT_PROMO_CODES,
  normalizePromoCodes,
  applyPromoDiscount,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from '../src/routes/billing.routes.js';
import { activeCreditsRemaining } from '../src/routes/purchases.routes.js';
import { formatSubscriptionInvoiceNumber, formatTopupInvoiceNumber, renderSubscriptionInvoicePdf, renderTopupInvoicePdf } from '../src/services/pdfService.js';

test('TOPUP_PACKS expose valid credit packs and pricing', () => {
  assert.ok(TOPUP_PACKS.length >= 3);
  for (const pack of TOPUP_PACKS) {
    assert.ok(pack.code && pack.name);
    assert.ok(pack.credits > 0 && pack.priceInr > 0);
  }
});

test('normalizeTopupPacks sanitizes custom admin packs and validates strict edits', () => {
  const normalized = normalizeTopupPacks([
    { code: 'custom pro', name: 'Pro 250 Scans', credits: 250, priceInr: 349.5, badge: 'Popular', featured: true, enabled: true },
    { code: 'custom pro', credits: 1000, priceInr: 1200, enabled: false },
  ], { strict: true });
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].code, 'CUSTOM_PRO');
  assert.equal(normalized[0].featured, true);
  assert.equal(normalized[1].code, 'CUSTOM_PRO_2');
  assert.equal(normalized[1].enabled, false);

  assert.throws(
    () => normalizeTopupPacks([{ code: 'ONLY', credits: 50, priceInr: 99, enabled: false }], { strict: true }),
    /At least one AI top-up pack must be enabled/
  );
  assert.throws(
    () => normalizeTopupPacks([{ code: 'BAD', credits: 0, priceInr: 99, enabled: true }], { strict: true }),
    /credits must be between/
  );
  assert.equal(normalizeTopupPacks(null).length, TOPUP_PACKS.length);
});

test('verifyRazorpaySignature validates genuine HMAC-SHA256 signature and rejects tampered ones', () => {
  const prevSecret = env.razorpayKeySecret;
  try {
    env.razorpayKeySecret = 'rzp_test_secret_123';
    const sig = crypto
      .createHmac('sha256', env.razorpayKeySecret)
      .update('order_abc|pay_xyz')
      .digest('hex');
    assert.equal(verifyRazorpaySignature('order_abc', 'pay_xyz', sig), true);
    assert.equal(verifyRazorpaySignature('order_abc', 'pay_tampered', sig), false);
  } finally {
    env.razorpayKeySecret = prevSecret;
  }
});

test('renderTopupInvoicePdf builds a valid PDF tax invoice for AI credit top-up purchases', async () => {
  const topup = {
    id: 12,
    pack_code: 'TOPUP_150',
    pack_name: '150 AI Scan Credits',
    credits_added: 150,
    amount_inr: 249,
    gst_inr: 44.82,
    total_inr: 293.82,
    razorpay_order_id: 'order_test123',
    razorpay_payment_id: 'pay_test456',
    paid_at: '2026-12-03T08:00:00Z',
  };
  assert.equal(formatTopupInvoiceNumber(topup), 'TX-TOP-0012');
  const buf = await renderTopupInvoicePdf({
    topup,
    buyer: { companyName: 'TechX Demo Co', gstin: '27AABCT1234F1Z5', fullName: 'Demo Owner', email: 'demo@techxsolutions.io' },
    platform: { primary_domain: 'app.techxsolutions.io', support_email: 'billing@techxsolutions.io' },
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 1000);
  assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('activeCreditsRemaining enforces yearly expiry and returns active remaining credits', () => {
  const now = new Date('2026-12-03T10:00:00Z');
  assert.equal(activeCreditsRemaining(null, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'EXPIRED', ai_credits_total: 100, ai_credits_used: 10, expires_at: '2027-12-03T00:00:00Z' }, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'ACTIVE', ai_credits_total: 100, ai_credits_used: 20, expires_at: '2026-12-01T00:00:00Z' }, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'ACTIVE', ai_credits_total: 100, ai_credits_used: 12, expires_at: '2027-12-03T00:00:00Z' }, now), 88);
});

test('DEFAULT_PROMO_CODES and normalizePromoCodes handle limited-time flat discounts cleanly', () => {
  assert.equal(DEFAULT_PROMO_CODES[0].code, 'SAVE200');
  assert.equal(DEFAULT_PROMO_CODES[0].discountInr, 200);
  assert.equal(normalizePromoCodes(null)[0].code, 'SAVE200');
  assert.deepEqual(normalizePromoCodes('[]'), []);

  const normalized = normalizePromoCodes([
    { code: 'festive 250!', discountInr: 250, title: 'Diwali Offer', enabled: true, showOnLanding: true, expiresAt: '2026-12-31', maxUses: 50 },
  ], { strict: true });
  assert.equal(normalized[0].code, 'FESTIVE250');
  assert.equal(normalized[0].maxUses, 50);

  assert.throws(() => normalizePromoCodes([{ code: '', discountInr: 200 }], { strict: true }), /required/);
  assert.throws(() => normalizePromoCodes([{ code: 'BAD', discountInr: 0 }], { strict: true }), /required/);
  assert.throws(
    () => normalizePromoCodes([{ code: 'DUP', discountInr: 100 }, { code: 'DUP', discountInr: 200 }], { strict: true }),
    /Duplicate promo code/
  );
});

test('applyPromoDiscount deducts flat ₹200 before GST and keeps positive payable base', () => {
  const res = applyPromoDiscount({ baseInr: 1999, gstPct: 18, discountInr: 200 });
  assert.equal(res.basePriceInr, 1999);
  assert.equal(res.discountInr, 200);
  assert.equal(res.subtotal, 1799);
  assert.equal(res.gstAmount, 323.82);
  assert.equal(res.totalAmount, 2122.82);

  const clamped = applyPromoDiscount({ baseInr: 100, gstPct: 18, discountInr: 500 });
  assert.equal(clamped.discountInr, 99);
  assert.equal(clamped.subtotal, 1);
});

test('verifyRazorpayWebhookSignature verifies exact raw JSON payload', () => {
  const prevSecret = env.razorpayWebhookSecret;
  try {
    env.razorpayWebhookSecret = 'whsec_test_123';
    const raw = '{\n  "event": "payment.captured"\n}';
    const sig = crypto.createHmac('sha256', env.razorpayWebhookSecret).update(raw).digest('hex');
    assert.equal(verifyRazorpayWebhookSignature(raw, sig), true);
    assert.equal(verifyRazorpayWebhookSignature(raw, ''), false);
    assert.equal(verifyRazorpayWebhookSignature('{"event":"payment.captured"}', sig), false);
  } finally {
    env.razorpayWebhookSecret = prevSecret;
  }
});

test('renderSubscriptionInvoicePdf builds a valid GST Tax Invoice PDF for annual plan subscriptions', async () => {
  const sub = {
    id: 7,
    plan_code: 'PRO_ANNUAL',
    amount_inr: 1999,
    gst_inr: 359.82,
    total_inr: 2358.82,
    starts_at: '2026-12-03',
    expires_at: '2027-12-03',
    razorpay_order_id: 'order_sub123',
    razorpay_payment_id: 'pay_sub456',
    created_at: '2026-12-03T08:30:00Z',
  };
  assert.equal(formatSubscriptionInvoiceNumber(sub), 'TX-SUB-0007');
  const buf = await renderSubscriptionInvoicePdf({
    subscription: sub,
    buyer: { companyName: 'Acme Infra Pvt Ltd', gstin: '27AABCA1234E1Z2', fullName: 'Raj Sharma', email: 'raj@acme.in' },
    platform: { primary_domain: 'app.techxsolutions.io', support_email: 'invoices@techxsolutions.io' },
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 1000);
  assert.equal(buf.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('activeCreditsRemaining enforces yearly expiry and returns active remaining credits', () => {
  const now = new Date('2026-12-03T10:00:00Z');
  assert.equal(activeCreditsRemaining(null, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'EXPIRED', ai_credits_total: 100, ai_credits_used: 10, expires_at: '2027-12-03T00:00:00Z' }, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'ACTIVE', ai_credits_total: 100, ai_credits_used: 20, expires_at: '2026-12-01T00:00:00Z' }, now), 0);
  assert.equal(activeCreditsRemaining({ status: 'ACTIVE', ai_credits_total: 100, ai_credits_used: 12, expires_at: '2027-12-03T00:00:00Z' }, now), 88);
});

test('DEFAULT_PROMO_CODES and normalizePromoCodes handle limited-time flat discounts cleanly', () => {
  assert.equal(DEFAULT_PROMO_CODES[0].code, 'SAVE200');
  assert.equal(DEFAULT_PROMO_CODES[0].discountInr, 200);
  assert.equal(normalizePromoCodes(null)[0].code, 'SAVE200');
  assert.deepEqual(normalizePromoCodes('[]'), []);

  const normalized = normalizePromoCodes([
    { code: 'festive 250!', discountInr: 250, title: 'Diwali Offer', enabled: true, showOnLanding: true, expiresAt: '2026-12-31', maxUses: 50 },
  ], { strict: true });
  assert.equal(normalized[0].code, 'FESTIVE250');
  assert.equal(normalized[0].maxUses, 50);

  assert.throws(() => normalizePromoCodes([{ code: '', discountInr: 200 }], { strict: true }), /required/);
  assert.throws(() => normalizePromoCodes([{ code: 'BAD', discountInr: 0 }], { strict: true }), /required/);
  assert.throws(
    () => normalizePromoCodes([{ code: 'DUP', discountInr: 100 }, { code: 'DUP', discountInr: 200 }], { strict: true }),
    /Duplicate promo code/
  );
});

test('applyPromoDiscount deducts flat ₹200 before GST and keeps positive payable base', () => {
  const res = applyPromoDiscount({ baseInr: 1999, gstPct: 18, discountInr: 200 });
  assert.equal(res.basePriceInr, 1999);
  assert.equal(res.discountInr, 200);
  assert.equal(res.subtotal, 1799);
  assert.equal(res.gstAmount, 323.82);
  assert.equal(res.totalAmount, 2122.82);

  const clamped = applyPromoDiscount({ baseInr: 100, gstPct: 18, discountInr: 500 });
  assert.equal(clamped.discountInr, 99);
  assert.equal(clamped.subtotal, 1);
});
