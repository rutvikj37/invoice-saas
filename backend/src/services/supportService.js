import { query } from '../db/pool.js';
import { env } from '../config/env.js';
import { createNotification } from './auditService.js';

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
