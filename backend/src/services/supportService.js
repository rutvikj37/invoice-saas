import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createNotification } from './auditService.js';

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

export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED'];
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
       MODIFY COLUMN status ENUM('OPEN','IN_PROGRESS','WAITING_ON_CUSTOMER','RESOLVED') NOT NULL DEFAULT 'OPEN',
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
  await query(`UPDATE support_tickets SET last_message_at = COALESCE(last_message_at, updated_at, created_at) WHERE last_message_at IS NULL`);
}

export const ticketNumber = (id) => `TKT-${String(id).padStart(5, '0')}`;

export function parseMessages(t) {
  const raw = typeof t.messages_json === 'string' ? JSON.parse(t.messages_json || '[]') : t.messages_json || [];
  return Array.isArray(raw) ? raw : [];
}

/** Ticket as the client sees it: internal staff notes removed. */
export function clientView(t) {
  const messages = parseMessages(t).filter((m) => !m.internal);
  return { ...shape(t), messages };
}

export function adminView(t) {
  return { ...shape(t), messages: parseMessages(t) };
}

function shape(t) {
  const ctx = typeof t.context_json === 'string' ? JSON.parse(t.context_json || 'null') : t.context_json;
  const { messages_json, context_json, ...rest } = t;
  return { ...rest, ticket_number: ticketNumber(t.id), context: ctx || null };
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
  await createNotification({
    companyId: ticket.company_id,
    userId: ticket.user_id,
    category: 'SYSTEM',
    title: text ? `Support replied on ${num}` : `${num} is now ${status.replace(/_/g, ' ').toLowerCase()}`,
    message: text ? text.slice(0, 180) : ticket.subject,
    linkPath: `/support?ticket=${ticket.id}`,
  });
}
