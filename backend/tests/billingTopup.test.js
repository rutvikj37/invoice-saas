import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { TOPUP_PACKS, normalizeTopupPacks, verifyRazorpaySignature } from '../src/routes/billing.routes.js';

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
