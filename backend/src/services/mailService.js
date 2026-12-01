import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;

export function getMailStatus() {
  const { host, port, secure, user, pass, from, imapHost, imapPort } = env.smtp;
  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    from,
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
      host: status.host,
      port: status.port,
      secure: status.secure,
      auth: {
        user: status.user,
        pass: env.smtp.pass,
      },
      pool: true,
      maxConnections: 3,
      connectionTimeout: 15000,
    });
  }
  return transporter;
}

export async function sendMail({ to, subject, html, text, replyTo, fromName }) {
  const mailer = getTransporter();
  const fromAddress = fromName ? `"${String(fromName).replace(/"/g, '')}" <${env.smtp.user}>` : env.smtp.from;
  const info = await mailer.sendMail({
    from: fromAddress,
    to,
    replyTo: replyTo || env.smtp.user,
    subject,
    text,
    html,
  });
  return { messageId: info.messageId, accepted: info.accepted || [] };
}

export async function verifySmtpConnection() {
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
      <p style="font-size: 12px; color: #64748b; margin: 0;">Valid for 10 minutes. Sent via ${env.smtp.user}.</p>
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

export async function sendInvoiceEmail({ to, company, invoice, shareUrl, customMessage }) {
  const docLabel = String(invoice.doc_type || 'TAX_INVOICE').replace(/_/g, ' ');
  const subject = `${docLabel} ${invoice.invoice_number} from ${company.legal_name}`;
  const grandTotal = Number(invoice.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
  const text = `${customMessage ? `${customMessage}\n\n` : ''}${docLabel} #: ${invoice.invoice_number}\nAmount: ₹${grandTotal}\nView & Print PDF: ${shareUrl}\n\nRegards,\n${company.legal_name}`;
  const html = `
    <div style="font-family: 'IBM Plex Sans', Arial, sans-serif; max-width: 580px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px; color: #0f172a;">
      <div style="font-weight: 700; font-size: 16px; color: #991b1b; text-transform: uppercase;">${company.legal_name}</div>
      ${company.gstin ? `<div style="font-family: monospace; font-size: 12px; color: #64748b; margin-bottom: 14px;">GSTIN: ${company.gstin}</div>` : ''}
      ${customMessage ? `<p style="font-size: 14px; white-space: pre-line;">${customMessage}</p>` : ''}
      <div style="background: #faf0f0; border: 1px solid #fecaca; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
        <div style="font-size: 12px; color: #7f1d1d; text-transform: uppercase; font-weight: 600;">${docLabel}</div>
        <div style="font-family: monospace; font-size: 17px; font-weight: 700; color: #0f172a; margin-top: 2px;">${invoice.invoice_number}</div>
        <div style="font-size: 14px; margin-top: 6px;">Total Amount: <strong>₹${grandTotal}</strong></div>
      </div>
      <p style="margin: 18px 0;">
        <a href="${shareUrl}" style="display: inline-block; background: #991b1b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 10px 20px; border-radius: 8px;">View / Print Tax Invoice</a>
      </p>
      ${company.bank_name ? `<p style="font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px;"><strong>Bank Details:</strong> ${company.bank_name} · A/C ${company.bank_account_no} · IFSC ${company.bank_ifsc}${company.upi_id ? ` · UPI: ${company.upi_id}` : ''}</p>` : ''}
    </div>
  `;
  return sendMail({
    to,
    fromName: company.legal_name,
    replyTo: company.email || env.smtp.user,
    subject,
    text,
    html,
  });
}
