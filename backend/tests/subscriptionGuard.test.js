import test from 'node:test';
import assert from 'node:assert/strict';
import { requireActiveSubscription } from '../src/middleware/auth.js';

function mockRes() {
  const out = { statusCode: 200, body: null };
  return {
    status(code) {
      out.statusCode = code;
      return this;
    },
    json(payload) {
      out.body = payload;
      return this;
    },
    out,
  };
}

test('requireActiveSubscription blocks expired or missing subscriptions with 402', () => {
  const res1 = mockRes();
  let next1 = false;
  requireActiveSubscription(
    { user: { role: 'OWNER' }, subscription: { status: 'EXPIRED', expires_at: new Date(Date.now() + 86400000) } },
    res1,
    () => { next1 = true; }
  );
  assert.equal(next1, false);
  assert.equal(res1.out.statusCode, 402);
  assert.equal(res1.out.body.code, 'SUBSCRIPTION_EXPIRED');

  const res2 = mockRes();
  let next2 = false;
  requireActiveSubscription(
    { user: { role: 'OWNER' }, subscription: { status: 'ACTIVE', expires_at: new Date(Date.now() - 86400000) } },
    res2,
    () => { next2 = true; }
  );
  assert.equal(next2, false);
  assert.equal(res2.out.statusCode, 402);
});

test('requireActiveSubscription allows active non-expired subscriptions and SUPER_ADMIN', () => {
  const res1 = mockRes();
  let next1 = false;
  requireActiveSubscription(
    { user: { role: 'OWNER' }, subscription: { status: 'ACTIVE', expires_at: new Date(Date.now() + 86400000) } },
    res1,
    () => { next1 = true; }
  );
  assert.equal(next1, true);

  const res2 = mockRes();
  let next2 = false;
  requireActiveSubscription(
    { user: { role: 'SUPER_ADMIN' }, subscription: null },
    res2,
    () => { next2 = true; }
  );
  assert.equal(next2, true);
});
