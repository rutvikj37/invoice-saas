import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveRole, hasPermission, permissionsFor } from '../src/services/permissions.js';
import { requirePermission } from '../src/middleware/auth.js';

test('owner of the company is always OWNER regardless of membership row', () => {
  assert.equal(effectiveRole({ id: 7, role: 'STAFF' }, { owner_user_id: 7, company_role: 'STAFF' }), 'OWNER');
  assert.equal(effectiveRole({ id: 8, role: 'STAFF' }, { owner_user_id: 7, company_role: 'ACCOUNTANT' }), 'ACCOUNTANT');
  assert.equal(effectiveRole({ id: 9, role: 'SUPER_ADMIN' }, { owner_user_id: 7 }), 'OWNER');
});

test('role matrix', () => {
  assert.ok(hasPermission('ADMIN', 'settings.manage'));
  assert.ok(!hasPermission('ADMIN', 'billing.manage'));
  assert.ok(hasPermission('ACCOUNTANT', 'reports.view'));
  assert.ok(!hasPermission('ACCOUNTANT', 'team.manage'));
  assert.ok(hasPermission('STAFF', 'sales.write'));
  assert.ok(!hasPermission('STAFF', 'records.delete'));
  assert.ok(!hasPermission('STAFF', 'payments.write'));
  assert.equal(permissionsFor('NOPE').length, 0);
});

test('requirePermission middleware blocks and allows', () => {
  const run = (role, perm) => {
    let status = 200;
    let nextCalled = false;
    const res = { status(s) { status = s; return this; }, json() { return this; } };
    requirePermission(perm)({ user: { role: 'OWNER' }, companyRole: role }, res, () => { nextCalled = true; });
    return { status, nextCalled };
  };
  assert.deepEqual(run('STAFF', 'settings.manage'), { status: 403, nextCalled: false });
  assert.deepEqual(run('OWNER', 'settings.manage'), { status: 200, nextCalled: true });
});
