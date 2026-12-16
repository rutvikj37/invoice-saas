import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveRole, hasPermission, permissionsFor, ROLE_PERMISSIONS } from '../src/services/permissions.js';
import { requirePermission, requireRecordPermission } from '../src/middleware/auth.js';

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
  assert.ok(hasPermission('STAFF', 'sales.cancel'));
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

test('every role can delete records, without gaining other rights', () => {
  for (const role of Object.keys(ROLE_PERMISSIONS)) assert.ok(hasPermission(role, 'records.delete'), role);
  assert.ok(!hasPermission('NOPE', 'records.delete'));
  for (const perm of ['settings.manage', 'team.manage', 'billing.manage', 'sales.approve']) {
    assert.ok(!hasPermission('STAFF', perm), perm);
  }
});

test('requireRecordPermission: deleting needs records.delete, writing needs the write permission', () => {
  const run = (role, method) => {
    let status = 200;
    const res = { status(s) { status = s; return this; }, json() { return this; } };
    requireRecordPermission('payments.write')({ method, user: { role: 'STAFF' }, companyRole: role }, res, () => {});
    return status;
  };
  assert.equal(run('STAFF', 'DELETE'), 200);
  assert.equal(run('STAFF', 'POST'), 403);
  assert.equal(run('STAFF', 'PUT'), 403);
  assert.equal(run('STAFF', 'GET'), 200);
  assert.equal(run('ACCOUNTANT', 'POST'), 200);
  assert.equal(run(null, 'DELETE'), 403);
});
