import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../src/config/env.js';
import { extractEmailAddress, getMailStatus, sendMail, verifySmtpConnection } from '../src/services/mailService.js';

test('extractEmailAddress parses angle-bracket and plain addresses', () => {
  assert.equal(extractEmailAddress('TechX Invoice AI <invoices@techxsolutions.io>'), 'invoices@techxsolutions.io');
  assert.equal(extractEmailAddress('invoices@techxsolutions.io'), 'invoices@techxsolutions.io');
  assert.equal(extractEmailAddress('resend'), '');
});

test('getMailStatus and sendMail use Resend API when RESEND_API_KEY is configured', async () => {
  const prevKey = env.resendApiKey;
  const prevFrom = env.resendFrom;
  const prevFetch = globalThis.fetch;

  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ id: 're_msg_123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    env.resendApiKey = 're_test_key_123';
    env.resendFrom = 'TechX Invoice AI <invoices@techxsolutions.io>';

    const status = getMailStatus();
    assert.equal(status.provider, 'resend');
    assert.equal(status.configured, true);
    assert.equal(status.user, 'invoices@techxsolutions.io');
    assert.equal(await verifySmtpConnection(), true);

    const result = await sendMail({
      to: 'buyer@example.com',
      fromName: 'Acme Pvt Ltd',
      subject: 'Invoice INV-1',
      text: 'Hello',
      html: '<p>Hello</p>',
      attachments: [{ filename: 'inv.pdf', content: Buffer.from('PDFDATA') }],
    });

    assert.equal(result.messageId, 're_msg_123');
    assert.equal(captured.url, 'https://api.resend.com/emails');
    assert.equal(captured.init.headers.Authorization, 'Bearer re_test_key_123');
    assert.equal(captured.body.from, '"Acme Pvt Ltd" <invoices@techxsolutions.io>');
    assert.deepEqual(captured.body.to, ['buyer@example.com']);
    assert.equal(captured.body.attachments[0].filename, 'inv.pdf');
    assert.equal(captured.body.attachments[0].content, Buffer.from('PDFDATA').toString('base64'));

    env.resendFrom = 'invoices@techxsolutions.io';
    await sendMail({ to: 'buyer@example.com', subject: 'OTP', text: '123456' });
    assert.equal(captured.body.from, '"TechX Invoice AI" <invoices@techxsolutions.io>');
  } finally {
    env.resendApiKey = prevKey;
    env.resendFrom = prevFrom;
    globalThis.fetch = prevFetch;
  }
});
