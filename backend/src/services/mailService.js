import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;

export function extractEmailAddress(value) {
  const str = String(value || '').trim();
  const match = str.match(/<([^>]+@[^>]+)>/);
  if (match) return match[1].trim();
  return str.includes('@') ? str : '';
}

function getBaseFromHeader() {
  if (env.resendApiKey) {
    return env.resendFrom || env.smtp.from || 'TechX Invoice AI <onboarding@resend.dev>';
  }
  return env.smtp.from;
}

function getDefaultSenderEmail() {
  const fromEmail = extractEmailAddress(getBaseFromHeader());
  if (fromEmail) return fromEmail;
  if (env.smtp.user && env.smtp.user.includes('@')) return env.smtp.user;
  return env.resendApiKey ? 'onboarding@resend.dev' : 'invoices@techxsolutions.io';
}

function buildFromAddress(fromName) {
  const base = String(getBaseFromHeader() || '').trim();
  const email = getDefaultSenderEmail();
  if (fromName) {
    const cleanName = String(fromName).replace(/"/g, '').trim();
    return `"${cleanName}" <${email}>`;
  }
  if (base.includes('<') && base.includes('>')) return base;
  return `"TechX Invoice AI" <${email}>`;
}

export function getMailStatus() {
  const { host, port, secure, user, pass, imapHost, imapPort } = env.smtp;
  const provider = env.resendApiKey ? 'resend' : 'smtp';
  return {
    provider,
    configured: provider === 'resend' ? Boolean(env.resendApiKey) : Boolean(host && user && pass),
    host: provider === 'resend' ? 'api.resend.com' : host,
    port: provider === 'resend' ? 443 : port,
    secure: provider === 'resend' ? true : secure,
    user: getDefaultSenderEmail(),
    from: getBaseFromHeader(),
    imapHost,
    imapPort,
  };
}

export function getTransporter() {
  const status = getMailStatus();
  if (!status.configured) {
    throw new Error('Mail delivery credentials are not configured yet.');
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
      pool: true,
      maxConnections: 3,
      connectionTimeout: 15000,
    });
  }
  return transporter;
}

async function sendViaResend({ from, to, replyTo, subject, text, html, attachments = [] }) {
  const toList = (Array.isArray(to) ? to : [to]).map((v) => String(v || '').trim()).filter(Boolean);
  const payload = {
    from,
    to: toList,
    reply_to: replyTo || getDefaultSenderEmail(),
    subject,
    ...(html ? { html } : {}),
    ...(text ? { text } : {}),
  };
  if (attachments.length > 0) {
    payload.attachments = attachments.map((att) => ({
      filename: att.filename,
      content: Buffer.isBuffer(att.content)
        ? att.content.toString('base64')
        : Buffer.from(String(att.content ?? ''), 'utf8').toString('base64'),
    }));
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `Resend API error (${res.status})`);
  }
  return { messageId: data.id || '', accepted: toList };
}

export async function sendMail({ to, subject, html, text, replyTo, fromName, attachments = [] }) {
  const fromAddress = buildFromAddress(fromName);
  const resolvedReplyTo = replyTo || getDefaultSenderEmail();
  if (env.resendApiKey) {
    return sendViaResend({
      from: fromAddress,
      to,
      replyTo: resolvedReplyTo,
      subject,
      text,
      html,
      attachments,
    });
  }
  const mailer = getTransporter();
  const info = await mailer.sendMail({
    from: fromAddress,
    to,
    replyTo: resolvedReplyTo,
    subject,
    text,
    html,
    attachments,
  });
  return { messageId: info.messageId, accepted: info.accepted || [] };
}

export async function verifySmtpConnection() {
  if (env.resendApiKey) return true;
  const mailer = getTransporter();
  return mailer.verify();
}

export async function sendOtpEmail({ to, fullName, otp }) {
  const subject = `${otp} is your TechX Invoice AI verification code`;
  const text = `Hello ${fullName || 'there'},\n\nYour 6-digit login OTP for TechX Invoice AI is: ${otp}\nThis code expires in 10 minutes.\n\nIf you did not request this, you can safely ignore this email.\n`;
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; margin-bottom: 12px;">TechX Invoice AI</div>
      <p style="font-size: 14px; margin: 0 0 12px;">Hello ${fullName || 'there'},</p>
      <p style="font-size: 14px; margin: 0 0 16px;">Use the verification code below to sign in to your workspace:</p>
      <div style="font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 20px; text-align: center; color: #0f172a; margin-bottom: 16px;">
        ${otp}
      </div>
      <p style="font-size: 12px; color: #64748b; margin: 0;">Valid for 10 minutes. Sent via ${getDefaultSenderEmail()}.</p>
    </div>
  `;
  return sendMail({ to, subject, text, html });
}

export async function sendActivationEmail({ to, buyerName, activationUrl, orderId, totalInr }) {
  const subject = 'Payment Confirmed — Activate your TechX Invoice AI account';
  const text = `Hello ${buyerName || 'Customer'},\n\nThank you for your payment (₹${totalInr}, Order ${orderId}).\nActivate your workspace here:\n${activationUrl}\n`;
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; margin-bottom: 12px;">TechX Invoice AI</div>
      <p style="font-size: 14px;">Hello ${buyerName || 'Customer'},</p>
      <p style="font-size: 14px;">Your annual subscription payment of <strong>₹${Number(totalInr || 0).toLocaleString('en-IN')}</strong> (Order <span style="font-family: monospace;">${orderId}</span>) is verified.</p>
      <p style="margin: 20px 0;">
        <a href="${activationUrl}" style="display: inline-block; background: #991b1b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 8px;">Activate Workspace</a>
      </p>
      <p style="font-size: 12px; color: #64748b;">Or open: ${activationUrl}</p>
    </div>
  `;
  return sendMail({ to, subject, text, html });
}

export async function sendTopupInvoiceEmail({ to, buyerName, invoiceNumber, topup, pdfBuffer }) {
  const totalInr = Number(topup.total_inr || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const subject = `Invoice ${invoiceNumber} — AI Credits Purchase (+${topup.credits_added} Credits)`;
  const text = [
    `Hello ${buyerName || 'Customer'},`,
    '',
    `Thank you for purchasing ${topup.pack_name} (+${topup.credits_added} AI Scan Credits).`,
    `Invoice No: ${invoiceNumber}`,
    `Total Paid (incl. GST): ₹${totalInr}`,
    `Payment ID: ${topup.razorpay_payment_id || '—'}`,
    '',
    'Your tax invoice PDF is attached to this email.',
  ].join('\n');
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; margin-bottom: 12px;">TechX Invoice AI — Tax Invoice</div>
      <p style="font-size: 14px;">Hello ${buyerName || 'Customer'},</p>
      <p style="font-size: 14px;">Thank you for your purchase. <strong>+${topup.credits_added} AI Scan Credits</strong> (${topup.pack_name}) have been credited to your workspace.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr><td style="padding: 6px 0; color: #64748b;">Invoice Number</td><td style="padding: 6px 0; font-family: monospace; font-weight: 600; text-align: right;">${invoiceNumber}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Base Amount</td><td style="padding: 6px 0; text-align: right;">₹${Number(topup.amount_inr || 0).toFixed(2)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">GST</td><td style="padding: 6px 0; text-align: right;">₹${Number(topup.gst_inr || 0).toFixed(2)}</td></tr>
        <tr style="border-top: 1px solid #e2e8f0;"><td style="padding: 8px 0; font-weight: 700;">Total Paid</td><td style="padding: 8px 0; font-weight: 700; text-align: right;">₹${totalInr}</td></tr>
        <tr><td style="padding: 4px 0; color: #64748b;">Payment Ref</td><td style="padding: 4px 0; font-family: monospace; text-align: right;">${topup.razorpay_payment_id || '—'}</td></tr>
      </table>
      <p style="font-size: 12px; color: #64748b; margin: 0;">Your Tax Invoice PDF (${invoiceNumber}.pdf) is attached. You can also download it anytime from Billing &amp; Credits.</p>
    </div>
  `;
  return sendMail({
    to,
    subject,
    text,
    html,
    attachments: pdfBuffer
      ? [{ filename: `${invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
      : [],
  });
}

export async function sendSubscriptionInvoiceEmail({ to, buyerName, invoiceNumber, subscription, pdfBuffer }) {
  const baseAmt = Number(subscription.amount_inr || 0);
  const gstAmt = Number(subscription.gst_inr || 0);
  const totalAmt = Number(subscription.total_inr || baseAmt + gstAmt);
  const totalStr = totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const subject = `Invoice ${invoiceNumber} — ${subscription.plan_name || 'TechX Annual Plan'}`;
  const text = [
    `Hello ${buyerName || 'Customer'},`,
    '',
    `Thank you for your subscription (${subscription.plan_name || 'TechX Annual Plan'}).`,
    `Invoice No: ${invoiceNumber}`,
    `Total Paid (incl. GST): ₹${totalStr}`,
    `Payment ID: ${subscription.razorpay_payment_id || '—'}`,
    '',
    'Your GST tax invoice PDF is attached to this email.',
  ].join('\n');
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; margin-bottom: 12px;">TechX Invoice AI — Subscription Tax Invoice</div>
      <p style="font-size: 14px;">Hello ${buyerName || 'Customer'},</p>
      <p style="font-size: 14px;">Your workspace subscription <strong>${subscription.plan_name || 'TechX Annual Plan'}</strong> is active.</p>
      <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
        <tr><td style="padding: 6px 0; color: #64748b;">Invoice Number</td><td style="padding: 6px 0; font-family: monospace; font-weight: 600; text-align: right;">${invoiceNumber}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">Base Amount</td><td style="padding: 6px 0; text-align: right;">₹${baseAmt.toFixed(2)}</td></tr>
        <tr><td style="padding: 6px 0; color: #64748b;">GST</td><td style="padding: 6px 0; text-align: right;">₹${gstAmt.toFixed(2)}</td></tr>
        <tr style="border-top: 1px solid #e2e8f0;"><td style="padding: 8px 0; font-weight: 700;">Total Paid</td><td style="padding: 8px 0; font-weight: 700; text-align: right;">₹${totalStr}</td></tr>
        <tr><td style="padding: 4px 0; color: #64748b;">Payment Ref</td><td style="padding: 4px 0; font-family: monospace; text-align: right;">${subscription.razorpay_payment_id || '—'}</td></tr>
      </table>
      <p style="font-size: 12px; color: #64748b; margin: 0;">Your GST Tax Invoice PDF (${invoiceNumber}.pdf) is attached for your accounting / ITC records.</p>
    </div>
  `;
  return sendMail({
    to,
    subject,
    text,
    html,
    attachments: pdfBuffer
      ? [{ filename: `${invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
      : [],
  });
}

export const DEFAULT_EMAIL_SUBJECT = '{doc_type} {invoice_number} from {company_name}';
export const DEFAULT_EMAIL_BODY = [
  'Dear {customer_name},',
  '',
  'Please find attached {doc_type} {invoice_number} dated {invoice_date} for {currency} {grand_total}.',
  'Balance due: {currency} {balance_due} (due {due_date}).',
  '',
  'You can view, print or download it online here: {invoice_link}',
  '',
  'Regards,',
  '{company_name}',
].join('\n');

function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtAmount(v) {
  return Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDay(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

/** Replaces {placeholders} (and Moon-style <placeholders>) in an email template. */
export function fillEmailTemplate(template, { company, invoice, shareUrl, docLabel }) {
  const values = {
    customer_name: invoice.party_name || 'Customer',
    fname: String(invoice.party_name || 'Customer').split(' ')[0],
    company_name: company.legal_name || invoice.company_name || '',
    doc_type: docLabel,
    invoice_number: invoice.invoice_number,
    'invoice#': invoice.invoice_number,
    invoice_date: fmtDay(invoice.invoice_date),
    due_date: fmtDay(invoice.due_date || invoice.invoice_date),
    grand_total: fmtAmount(invoice.grand_total),
    total: fmtAmount(invoice.grand_total),
    balance_due: fmtAmount(invoice.balance_due ?? invoice.grand_total),
    currency: invoice.currency_code || company.currency_code || 'INR',
    invoice_link: shareUrl,
    paynow: shareUrl,
  };
  return String(template || '').replace(/[{<]([a-z_#]+)[}>]/gi, (m, key) => (key.toLowerCase() in values ? values[key.toLowerCase()] : m));
}

export async function sendInvoiceEmail({ to, company, invoice, shareUrl, customMessage, docLabel, pdfBuffer = null }) {
  const label = docLabel || String(invoice.doc_type || 'TAX_INVOICE').replace(/_/g, ' ');
  const ctx = { company, invoice, shareUrl, docLabel: label };
  const subject = fillEmailTemplate(company.email_subject_template || DEFAULT_EMAIL_SUBJECT, ctx);
  const body = fillEmailTemplate(company.email_body_template || DEFAULT_EMAIL_BODY, ctx);
  const text = `${customMessage ? `${customMessage}\n\n` : ''}${body}`;
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; text-transform: uppercase;">${escapeHtml(company.legal_name)}</div>
      ${company.gstin ? `<div style="font-family: monospace; font-size: 12px; color: #64748b; margin-bottom: 14px;">GSTIN: ${escapeHtml(company.gstin)}</div>` : ''}
      ${customMessage ? `<p style="font-size: 14px; white-space: pre-line;">${escapeHtml(customMessage)}</p>` : ''}
      <div style="font-size: 14px; white-space: pre-line; line-height: 1.55;">${escapeHtml(body)}</div>
      <p style="margin: 18px 0;">
        <a href="${escapeHtml(shareUrl)}" style="display: inline-block; background: #991b1b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 8px;">View / Print ${escapeHtml(label)}</a>
      </p>
      ${pdfBuffer ? '<p style="font-size: 12px; color: #64748b;">The PDF copy is attached to this email.</p>' : ''}
    </div>
  `;
  const attachments = pdfBuffer
    ? [{ filename: `${String(invoice.invoice_number).replace(/[^\w.-]+/g, '_')}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }]
    : [];
  return sendMail({
    to,
    fromName: company.sender_name || company.legal_name,
    replyTo: company.email || getMailStatus().user,
    subject,
    text,
    html,
    attachments,
  });
}

/** Emails a tabular business report (HTML table + CSV attachment). */
export async function sendReportEmail({ to, company, title, periodLabel, columns, rows, totals }) {
  const head = columns.map((c) => `<th style="text-align:${c.type === 'money' || c.type === 'number' ? 'right' : 'left'};padding:6px 8px;border-bottom:1px solid #cbd5e1;background:#f8fafc;">${escapeHtml(c.label)}</th>`).join('');
  const cell = (c, v) => {
    const display = c.type === 'money' ? fmtAmount(v) : v ?? '';
    return `<td style="text-align:${c.type === 'money' || c.type === 'number' ? 'right' : 'left'};padding:5px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(display)}</td>`;
  };
  const body = rows.slice(0, 500).map((r) => `<tr>${columns.map((c) => cell(c, r[c.key])).join('')}</tr>`).join('');
  const foot = totals ? `<tr style="font-weight:700;">${columns.map((c) => cell(c, totals[c.key])).join('')}</tr>` : '';
  const csv = [columns.map((c) => `"${c.label}"`).join(','), ...rows.map((r) => columns.map((c) => `"${String(r[c.key] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  return sendMail({
    to,
    fromName: company.legal_name,
    replyTo: company.email || getMailStatus().user,
    subject: `${title} — ${company.legal_name}${periodLabel ? ` (${periodLabel})` : ''}`,
    text: `${title}${periodLabel ? ` for ${periodLabel}` : ''}. CSV attached.`,
    html: `<div style="font-family:Arial,sans-serif;color:#0f172a;"><h2 style="margin:0 0 4px;">${escapeHtml(title)}</h2><div style="color:#64748b;font-size:12px;margin-bottom:12px;">${escapeHtml(company.legal_name)}${periodLabel ? ` · ${escapeHtml(periodLabel)}` : ''}</div><table style="border-collapse:collapse;font-size:12px;width:100%;"><thead><tr>${head}</tr></thead><tbody>${body}${foot}</tbody></table></div>`,
    attachments: [{ filename: `${title.replace(/[^\w]+/g, '-').toLowerCase()}.csv`, content: csv, contentType: 'text/csv' }],
  });
}
