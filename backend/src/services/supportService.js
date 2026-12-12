import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNotification } from './auditService.js';
import { getMailStatus, sendMail } from './mailService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SUPPORT_UPLOAD_ROOT = path.resolve(__dirname, '../../uploads/support');
export const SUPPORT_MAX_BYTES = 10 * 1024 * 1024;
export const SUPPORT_MAX_FILES = 5;
export const SUPPORT_ALLOWED = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/json': 'json', 'text/xml': 'xml', 'application/xml': 'xml',
};

/** Rejects the whole batch if any file is not an allowed type (checked before anything is written). */
export function checkSupportFiles(files = []) {
  for (const f of files) {
    if (!SUPPORT_ALLOWED[f.mimetype]) return `${f.originalname}: only images, PDF, Excel, Word, CSV, text, JSON or XML files can be attached.`;
  }
  return null;
}

/** Saves uploaded files for a ticket; returns the summaries stored on the message. */
export async function saveSupportFiles({ files = [], ticketId, companyId, userId, role }) {
  if (!files.length) return [];
  const dir = path.join(SUPPORT_UPLOAD_ROOT, String(companyId));
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (const f of files) {
    const storageName = `${crypto.randomBytes(16).toString('hex')}.${SUPPORT_ALLOWED[f.mimetype]}`;
    fs.writeFileSync(path.join(dir, storageName), f.buffer, { mode: 0o600 });
    const name = String(f.originalname || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 255);
    const ins = await query(
      `INSERT INTO support_attachments (ticket_id, company_id, uploaded_by, uploader_role, file_name, file_mime, file_size, storage_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [ticketId, companyId, userId || null, role, name, f.mimetype, f.size, storageName]
    );
    out.push({ id: ins.insertId, name, mime: f.mimetype, size: f.size });
  }
  return out;
}

export function supportFilePath(a) {
  return path.join(SUPPORT_UPLOAD_ROOT, String(a.company_id), path.basename(a.storage_name));
}

export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED'];
export const DONE_STATUSES = ['RESOLVED', 'CLOSED'];
export const STATUS_LABEL = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_ON_CUSTOMER: 'Waiting on customer', RESOLVED: 'Resolved', CLOSED: 'Closed' };

/** Response targets in hours, by priority (calendar hours). */
export const SLA_HOURS = {
  URGENT: { firstResponse: 1, resolution: 8 },
  HIGH: { firstResponse: 4, resolution: 24 },
  MEDIUM: { firstResponse: 8, resolution: 48 },
  LOW: { firstResponse: 24, resolution: 96 },
};
/** Automation timings, in days. */
export const AUTOMATION = { remindAfterDays: 3, autoResolveAfterDays: 7, autoCloseAfterDays: 14 };
export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
export const TICKET_CATEGORIES = [
  'GST & Billing',
  'Invoices & Documents',
  'Purchases & AI Bill Scanner',
  'Inventory & Items',
  'Reports & GST Returns',
  'Tally / Data Import',
  'Subscription & Payments',
  'Account & Login',
  'Bug Report',
  'Feature Request',
  'Other',
];

const TICKET_COLS = {
  branch_id: 'ADD COLUMN branch_id INT NULL',
  contact_phone: 'ADD COLUMN contact_phone VARCHAR(30) NULL',
  preferred_channel: "ADD COLUMN preferred_channel VARCHAR(20) NOT NULL DEFAULT 'EMAIL'",
  context_json: 'ADD COLUMN context_json JSON NULL',
  unread_by_user: 'ADD COLUMN unread_by_user TINYINT(1) NOT NULL DEFAULT 0',
  unread_by_admin: 'ADD COLUMN unread_by_admin TINYINT(1) NOT NULL DEFAULT 1',
  last_message_at: 'ADD COLUMN last_message_at DATETIME NULL',
  last_message_role: "ADD COLUMN last_message_role VARCHAR(10) NOT NULL DEFAULT 'USER'",
  assigned_to: 'ADD COLUMN assigned_to VARCHAR(120) NULL',
  rating: 'ADD COLUMN rating TINYINT NULL',
  rating_comment: 'ADD COLUMN rating_comment VARCHAR(500) NULL',
  resolved_at: 'ADD COLUMN resolved_at DATETIME NULL',
  first_response_at: 'ADD COLUMN first_response_at DATETIME NULL',
  first_response_due_at: 'ADD COLUMN first_response_due_at DATETIME NULL',
  resolution_due_at: 'ADD COLUMN resolution_due_at DATETIME NULL',
  closed_at: 'ADD COLUMN closed_at DATETIME NULL',
  reminder_sent_at: 'ADD COLUMN reminder_sent_at DATETIME NULL',
  reopened_count: 'ADD COLUMN reopened_count INT NOT NULL DEFAULT 0',
  assigned_user_id: 'ADD COLUMN assigned_user_id INT NULL',
  tags_json: 'ADD COLUMN tags_json JSON NULL',
};
const CONFIG_COLS = {
  support_phone: 'ADD COLUMN support_phone VARCHAR(30) NULL',
  support_whatsapp: 'ADD COLUMN support_whatsapp VARCHAR(30) NULL',
  support_hours: 'ADD COLUMN support_hours VARCHAR(120) NULL',
};

async function addMissing(table, defs) {
  const existing = await query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
    [env.db.database, table]
  );
  if (!existing.length) return;
  const names = new Set(existing.map((c) => c.COLUMN_NAME));
  const clauses = Object.entries(defs).filter(([c]) => !names.has(c)).map(([, d]) => d);
  if (clauses.length) await query(`ALTER TABLE ${table} ${clauses.join(', ')}`);
}

export async function ensureSupportSchema() {
  await addMissing('support_tickets', TICKET_COLS);
  await addMissing('platform_config', CONFIG_COLS);
  await query(
    `ALTER TABLE support_tickets
       MODIFY COLUMN status ENUM('OPEN','IN_PROGRESS','WAITING_ON_CUSTOMER','RESOLVED','CLOSED') NOT NULL DEFAULT 'OPEN',
       MODIFY COLUMN priority ENUM('LOW','MEDIUM','HIGH','URGENT') NOT NULL DEFAULT 'MEDIUM'`
  );
  await query(
    `CREATE TABLE IF NOT EXISTS support_attachments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_id INT NOT NULL,
      company_id INT NOT NULL,
      uploaded_by INT NULL,
      uploader_role VARCHAR(10) NOT NULL DEFAULT 'USER',
      file_name VARCHAR(255) NOT NULL,
      file_mime VARCHAR(120) NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      storage_name VARCHAR(80) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sa_ticket (ticket_id),
      CONSTRAINT fk_sa_ticket FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`
  );
  await query(
    `CREATE TABLE IF NOT EXISTS support_macros (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(80) NOT NULL,
      body TEXT NOT NULL,
      created_by INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`
  );
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM support_macros`);
  if (!Number(n)) {
    for (const [title, body] of DEFAULT_MACROS) await query(`INSERT INTO support_macros (title, body) VALUES (?, ?)`, [title, body]);
  }
  await query(`UPDATE support_tickets SET last_message_at = COALESCE(last_message_at, updated_at, created_at) WHERE last_message_at IS NULL`);
  // Backfill SLA targets on tickets created before SLAs existed.
  for (const [p, h] of Object.entries(SLA_HOURS)) {
    await query(
      `UPDATE support_tickets SET first_response_due_at = DATE_ADD(created_at, INTERVAL ? HOUR), resolution_due_at = DATE_ADD(created_at, INTERVAL ? HOUR)
       WHERE priority = ? AND first_response_due_at IS NULL`,
      [h.firstResponse, h.resolution, p]
    );
  }
}

const DEFAULT_MACROS = [
  ['Acknowledge', 'Hi {{name}}, thanks for reaching out! We are looking into {{ticket}} and will update you shortly.'],
  ['Need details', 'Hi {{name}}, could you share a screenshot and the invoice/bill number so we can check this?'],
  ['Fixed — please retry', 'Hi {{name}}, this is fixed now. Please refresh the page and try again, and let us know if it works.'],
  ['Feature request logged', 'Hi {{name}}, thank you for the suggestion! We have added it to our product roadmap and will let you know when it ships.'],
];

/** SQL columns (ticket aliased `t`) that let slaOf() work without timezone drift between Node and MySQL. */
export const SLA_SELECT = `TIMESTAMPDIFF(MINUTE, NOW(), t.first_response_due_at) AS fr_minutes_left,
  TIMESTAMPDIFF(MINUTE, NOW(), t.resolution_due_at) AS res_minutes_left,
  (t.first_response_at IS NOT NULL AND t.first_response_due_at IS NOT NULL AND t.first_response_at > t.first_response_due_at) AS fr_missed,
  (t.resolved_at IS NOT NULL AND t.resolution_due_at IS NOT NULL AND t.resolved_at > t.resolution_due_at) AS res_missed`;

/**
 * SLA state of a ticket row that carries SLA_SELECT columns.
 * target: FIRST_RESPONSE | RESOLUTION | PAUSED (waiting on customer) | DONE
 * state: OK | AT_RISK | BREACHED | MET | MISSED
 */
export function slaOf(t) {
  const hours = SLA_HOURS[t.priority] || SLA_HOURS.MEDIUM;
  const missed = Number(t.fr_missed) === 1 || Number(t.res_missed) === 1;
  if (DONE_STATUSES.includes(t.status)) return { target: 'DONE', state: missed ? 'MISSED' : 'MET', minutesLeft: null };
  let target; let left; let windowMin;
  if (!t.first_response_at) { target = 'FIRST_RESPONSE'; left = t.fr_minutes_left; windowMin = hours.firstResponse * 60; }
  else if (t.status === 'WAITING_ON_CUSTOMER') return { target: 'PAUSED', state: Number(t.fr_missed) === 1 ? 'MISSED' : 'OK', minutesLeft: null };
  else { target = 'RESOLUTION'; left = t.res_minutes_left; windowMin = hours.resolution * 60; }
  if (left === null || left === undefined) return { target, state: 'OK', minutesLeft: null };
  left = Number(left);
  const state = left < 0 ? 'BREACHED' : left <= Math.max(30, windowMin * 0.25) ? 'AT_RISK' : 'OK';
  return { target, state, minutesLeft: left };
}

export function parseTags(t) {
  try {
    const raw = typeof t.tags_json === 'string' ? JSON.parse(t.tags_json || '[]') : t.tags_json || [];
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function cleanTags(input) {
  const list = Array.isArray(input) ? input : String(input || '').split(',');
  const out = [];
  for (const x of list) {
    const tag = String(x || '').trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').slice(0, 30);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out.slice(0, 10);
}

export const ticketNumber = (id) => `TKT-${String(id).padStart(5, '0')}`;

export function parseMessages(t) {
  const raw = typeof t.messages_json === 'string' ? JSON.parse(t.messages_json || '[]') : t.messages_json || [];
  return Array.isArray(raw) ? raw : [];
}

/** Ticket as the client sees it: internal staff notes removed. */
const INTERNAL_COLS = ['fr_minutes_left', 'res_minutes_left', 'fr_missed', 'res_missed', 'tags_json', 'assigned_user_id', 'assigned_to', 'reminder_sent_at', 'unread_by_admin'];

export function clientView(t) {
  const messages = parseMessages(t).filter((m) => !m.internal);
  const base = shape(t);
  for (const k of [...INTERNAL_COLS, 'tags', 'sla']) delete base[k];
  // The customer sees when to expect a first reply, not our internal SLA state.
  const expected = !t.first_response_at && !DONE_STATUSES.includes(t.status) ? t.first_response_due_at : null;
  return { ...base, expected_reply_by: expected || null, messages };
}

export function adminView(t) {
  return { ...shape(t), messages: parseMessages(t) };
}

function shape(t) {
  let ctx = null;
  try { ctx = typeof t.context_json === 'string' ? JSON.parse(t.context_json || 'null') : t.context_json; } catch { ctx = null; }
  const { messages_json, context_json, fr_minutes_left, res_minutes_left, fr_missed, res_missed, tags_json, ...rest } = t;
  return { ...rest, ticket_number: ticketNumber(t.id), context: ctx || null, tags: parseTags(t), sla: slaOf(t) };
}

export async function getSupportContacts() {
  const [cfg] = await query(`SELECT * FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []);
  return {
    email: cfg?.support_email || process.env.SUPPORT_EMAIL || 'billing@techxsolutions.io',
    phone: cfg?.support_phone || process.env.SUPPORT_PHONE || '',
    whatsapp: cfg?.support_whatsapp || process.env.SUPPORT_WHATSAPP || '',
    hours: cfg?.support_hours || process.env.SUPPORT_HOURS || 'Mon–Sat, 10:00 AM – 7:00 PM IST',
  };
}

export async function notifyClientOfReply(ticket, { text, status }) {
  const num = ticketNumber(ticket.id);
  const statusText = (STATUS_LABEL[status] || status).toLowerCase();
  await createNotification({
    companyId: ticket.company_id,
    userId: ticket.user_id,
    category: 'SYSTEM',
    title: text ? `Support replied on ${num}` : `${num} is now ${statusText}`,
    message: text ? text.slice(0, 180) : ticket.subject,
    linkPath: `/support?ticket=${ticket.id}`,
  });
  const to = await requesterEmail(ticket);
  if (!to) return;
  const url = `${await appUrl()}/support?ticket=${ticket.id}`;
  mailSafe({
    to,
    subject: `[${num}] ${text ? 'New reply' : `Ticket ${statusText}`}: ${ticket.subject}`,
    heading: text ? 'Our support team replied' : `Your ticket is now ${statusText}`,
    lines: [text || (status === 'RESOLVED' ? 'We believe this is sorted. If anything is still wrong, just reply in the app and the ticket reopens.' : `Status changed to ${statusText}.`)],
    cta: { label: 'View ticket', url },
    footer: `Ticket ${num} · reply in the app so the whole conversation stays in one place.`,
  });
}

// ---------- Email (best effort, never blocks the request) ----------

const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function appUrl() {
  const [cfg] = await query(`SELECT public_url FROM platform_config WHERE id = 1 LIMIT 1`).catch(() => []);
  return String(cfg?.public_url || process.env.PUBLIC_APP_URL || 'https://app.techxsolutions.io').replace(/\/+$/, '');
}

async function requesterEmail(ticket) {
  const [u] = await query(`SELECT email FROM users WHERE id = ? LIMIT 1`, [ticket.user_id]).catch(() => []);
  return u?.email || null;
}

export function supportEmailHtml({ heading, lines = [], cta, footer }) {
  const body = lines.filter(Boolean).map((l) => `<p style="font-size:14px;line-height:1.55;white-space:pre-line;margin:0 0 12px;">${escapeHtml(l)}</p>`).join('');
  const button = cta ? `<a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#991b1b;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:8px;">${escapeHtml(cta.label)}</a>` : '';
  return `<div style="font-family:Arial,sans-serif;color:#0f172a;max-width:560px;"><h2 style="font-size:18px;margin:0 0 12px;">${escapeHtml(heading)}</h2>${body}${button}${footer ? `<p style="font-size:12px;color:#64748b;margin-top:20px;">${escapeHtml(footer)}</p>` : ''}</div>`;
}

function mailSafe({ to, subject, heading, lines, cta, footer, replyTo }) {
  if (!to || !getMailStatus().configured) return;
  const text = [heading, ...(lines || []), cta ? `${cta.label}: ${cta.url}` : '', footer || ''].filter(Boolean).join('\n\n');
  sendMail({ to, subject, html: supportEmailHtml({ heading, lines, cta, footer }), text, replyTo, fromName: 'TechX Support' })
    .catch((err) => console.error('[support] email failed:', err.message));
}

/** Customer acknowledgement + alert to the support inbox for a brand-new ticket. */
export async function notifyNewTicket(ticket, { requester, companyName, message }) {
  const num = ticketNumber(ticket.id);
  const contacts = await getSupportContacts();
  const base = await appUrl();
  const hrs = (SLA_HOURS[ticket.priority] || SLA_HOURS.MEDIUM).firstResponse;
  mailSafe({
    to: requester?.email,
    subject: `[${num}] We received your request: ${ticket.subject}`,
    heading: `Ticket ${num} created`,
    lines: [`Hi ${requester?.full_name || 'there'}, thanks for contacting TechX Support.`, `Our team aims to reply within ${hrs} hour${hrs === 1 ? '' : 's'} (${contacts.hours}). You will get an email and an in-app notification when we do.`],
    cta: { label: 'View ticket', url: `${base}/support?ticket=${ticket.id}` },
  });
  mailSafe({
    to: contacts.email,
    replyTo: requester?.email,
    subject: `[${num}] ${ticket.priority} · New ticket from ${companyName}: ${ticket.subject}`,
    heading: `New ${ticket.priority.toLowerCase()} priority ticket — ${ticket.category}`,
    lines: [`${requester?.full_name || ''} <${requester?.email || ''}> · ${companyName}`, message],
    cta: { label: 'Open support desk', url: `${base}/admin` },
  });
}

/** Tell the support inbox (and the assigned agent) that the customer wrote back. */
export async function notifyTeamOfCustomerReply(ticket, { requester, text }) {
  const num = ticketNumber(ticket.id);
  const contacts = await getSupportContacts();
  const to = new Set([contacts.email]);
  if (ticket.assigned_user_id) {
    const [a] = await query(`SELECT email FROM users WHERE id = ? LIMIT 1`, [ticket.assigned_user_id]).catch(() => []);
    if (a?.email) to.add(a.email);
  }
  mailSafe({
    to: [...to].filter(Boolean).join(', '),
    replyTo: requester?.email,
    subject: `[${num}] Customer replied: ${ticket.subject}`,
    heading: `${requester?.full_name || 'The customer'} replied on ${num}`,
    lines: [text || '(sent attachments)'],
    cta: { label: 'Open support desk', url: `${await appUrl()}/admin` },
  });
}

// ---------- Automation: reminders, auto-resolve, auto-close ----------

const sysMsg = (text, extra = {}) => ({ sender: 'TechX Support', role: 'SYSTEM', text, at: new Date().toISOString(), ...extra });

export async function runSupportAutomation() {
  const { remindAfterDays, autoResolveAfterDays, autoCloseAfterDays } = AUTOMATION;
  const out = { reminded: 0, resolved: 0, closed: 0 };

  const remind = await query(
    `SELECT * FROM support_tickets WHERE status = 'WAITING_ON_CUSTOMER' AND reminder_sent_at IS NULL
       AND last_message_at < DATE_SUB(NOW(), INTERVAL ? DAY) AND last_message_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
    [remindAfterDays, autoResolveAfterDays]
  );
  for (const t of remind) {
    await query(`UPDATE support_tickets SET reminder_sent_at = NOW(), unread_by_user = 1 WHERE id = ?`, [t.id]);
    const num = ticketNumber(t.id);
    const left = autoResolveAfterDays - remindAfterDays;
    await createNotification({ companyId: t.company_id, userId: t.user_id, category: 'SYSTEM', title: `${num} is waiting for your reply`, message: `We will close it in ${left} days if we don't hear back.`, linkPath: `/support?ticket=${t.id}` });
    mailSafe({
      to: await requesterEmail(t),
      subject: `[${num}] Waiting for your reply: ${t.subject}`,
      heading: 'We are waiting for your reply',
      lines: [`We asked a question on ticket ${num} a few days ago. If you still need help, reply in the app. Otherwise it will be marked resolved in ${left} days.`],
      cta: { label: 'Reply now', url: `${await appUrl()}/support?ticket=${t.id}` },
    });
    out.reminded += 1;
  }

  const stale = await query(`SELECT * FROM support_tickets WHERE status = 'WAITING_ON_CUSTOMER' AND last_message_at < DATE_SUB(NOW(), INTERVAL ? DAY)`, [autoResolveAfterDays]);
  for (const t of stale) {
    const msgs = parseMessages(t);
    msgs.push(sysMsg(`Automatically resolved after ${autoResolveAfterDays} days without a reply. Reply here to reopen.`));
    await query(`UPDATE support_tickets SET status = 'RESOLVED', resolved_at = NOW(), messages_json = ?, unread_by_user = 1 WHERE id = ?`, [JSON.stringify(msgs), t.id]);
    out.resolved += 1;
  }

  const done = await query(`SELECT * FROM support_tickets WHERE status = 'RESOLVED' AND resolved_at < DATE_SUB(NOW(), INTERVAL ? DAY)`, [autoCloseAfterDays]);
  for (const t of done) {
    const msgs = parseMessages(t);
    msgs.push(sysMsg('Ticket closed. Need more help? Open a new ticket and mention this ticket number.'));
    await query(`UPDATE support_tickets SET status = 'CLOSED', closed_at = NOW(), messages_json = ? WHERE id = ?`, [JSON.stringify(msgs), t.id]);
    out.closed += 1;
  }
  return out;
}

let automationTimer = null;
export function startSupportAutomation() {
  if (automationTimer || process.env.DISABLE_SCHEDULER === '1') return;
  const tick = () => runSupportAutomation()
    .then((r) => { if (r.reminded || r.resolved || r.closed) console.log('[support] automation', r); })
    .catch((err) => console.error('[support] automation failed:', err.message));
  setTimeout(tick, 15000);
  automationTimer = setInterval(tick, 60 * 60000);
}
