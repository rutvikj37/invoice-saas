import test from 'node:test';
import assert from 'node:assert/strict';
import { adminView, clientView, ticketNumber } from '../src/services/supportService.js';

const row = {
  id: 42, company_id: 1, user_id: 2, subject: 'GSTR-1 total wrong', status: 'OPEN', priority: 'HIGH',
  context_json: JSON.stringify({ page: '/reports' }),
  messages_json: JSON.stringify([
    { role: 'USER', text: 'Total is off', at: '2026-12-11T10:00:00Z' },
    { role: 'ADMIN', text: 'Customer on old plan, check rounding', internal: true, at: '2026-12-11T10:05:00Z' },
    { role: 'ADMIN', text: 'Looking into it', at: '2026-12-11T10:06:00Z' },
  ]),
};

test('ticket numbers are zero-padded', () => {
  assert.equal(ticketNumber(42), 'TKT-00042');
});

test('clients never see internal staff notes; admins see everything', () => {
  const c = clientView(row);
  assert.equal(c.messages.length, 2);
  assert.ok(c.messages.every((m) => !m.internal));
  assert.equal(c.messages_json, undefined);
  assert.equal(c.ticket_number, 'TKT-00042');
  assert.equal(c.context.page, '/reports');
  assert.equal(adminView(row).messages.length, 3);
});

import { checkSupportFiles } from '../src/services/supportService.js';

test('support attachments allow screenshots and documents, reject executables', () => {
  assert.equal(checkSupportFiles([{ originalname: 'shot.png', mimetype: 'image/png' }, { originalname: 'a.pdf', mimetype: 'application/pdf' }]), null);
  assert.match(checkSupportFiles([{ originalname: 'x.exe', mimetype: 'application/x-msdownload' }]), /x\.exe/);
  assert.match(checkSupportFiles([{ originalname: 'p.html', mimetype: 'text/html' }]), /p\.html/);
});

import { cleanTags, slaOf } from '../src/services/supportService.js';

test('SLA: unanswered tickets track first response; breaches and at-risk are flagged', () => {
  assert.deepEqual(slaOf({ status: 'OPEN', priority: 'MEDIUM', fr_minutes_left: 400 }), { target: 'FIRST_RESPONSE', state: 'OK', minutesLeft: 400 });
  assert.equal(slaOf({ status: 'OPEN', priority: 'MEDIUM', fr_minutes_left: 60 }).state, 'AT_RISK');
  assert.equal(slaOf({ status: 'OPEN', priority: 'URGENT', fr_minutes_left: -5 }).state, 'BREACHED');
});

test('SLA: answered tickets track resolution, pause while waiting on customer, and report met/missed once done', () => {
  assert.equal(slaOf({ status: 'IN_PROGRESS', priority: 'HIGH', first_response_at: new Date(), res_minutes_left: 600 }).target, 'RESOLUTION');
  assert.equal(slaOf({ status: 'WAITING_ON_CUSTOMER', priority: 'HIGH', first_response_at: new Date(), res_minutes_left: -100 }).target, 'PAUSED');
  assert.equal(slaOf({ status: 'RESOLVED', priority: 'LOW', res_missed: 0, fr_missed: 0 }).state, 'MET');
  assert.equal(slaOf({ status: 'CLOSED', priority: 'LOW', res_missed: 1 }).state, 'MISSED');
});

test('clients never see SLA internals, tags or assignee', () => {
  const c = clientView({ ...row, tags_json: '["vip"]', assigned_to: 'Asha', fr_minutes_left: -3, first_response_due_at: '2026-12-11T18:00:00Z' });
  assert.equal(c.tags, undefined);
  assert.equal(c.sla, undefined);
  assert.equal(c.assigned_to, undefined);
  assert.equal(c.fr_minutes_left, undefined);
  assert.equal(c.expected_reply_by, '2026-12-11T18:00:00Z');
  assert.deepEqual(adminView({ ...row, tags_json: '["vip"]' }).tags, ['vip']);
});

test('tags are normalised, de-duplicated and capped', () => {
  assert.deepEqual(cleanTags(['GST ', 'gst', 'Bug<script>', '']), ['gst', 'bugscript']);
  assert.deepEqual(cleanTags('a, b ,c'), ['a', 'b', 'c']);
  assert.equal(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 10);
});
