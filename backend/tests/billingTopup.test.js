import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { TOPUP_PACKS, verifyRazorpaySignature } from '../src/routes/billing.routes.js';

test('TOPUP_PACKS expose valid credit packs and pricing', () => {
  assert.ok(TOPUP_PACKS.length >= 3);
  for (const pack of TOPUP_PACKS) {
    assert.ok(pack.code && pack.name);
    assert.ok(pack.credits > 0 && pack.priceInr > 0);
  }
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
