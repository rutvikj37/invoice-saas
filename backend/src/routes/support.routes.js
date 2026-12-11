import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireCompany, requireSuperAdmin } from '../middleware/auth.js';
import {
  TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES,
  adminView, clientView, getSupportContacts, notifyClientOfReply, parseMessages, ticketNumber,
} from '../services/supportService.js';

/** Mounted inside workspace.routes (requireAuth already applied). */
const router = Router();
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

async function ownTicket(req) {
  const rows = await query(`SELECT * FROM support_tickets WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
  return rows[0] || null;
}

// ---------- Client side ----------

router.get('/support/meta', requireCompany, async (_req, res, next) => {
  try {
    res.json({ contacts: await getSupportContacts(), categories: TICKET_CATEGORIES, priorities: TICKET_PRIORITIES });
  } catch (err) { next(err); }
});

router.get('/support-tickets', requireCompany, async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM support_tickets WHERE company_id = ? ORDER BY COALESCE(last_message_at, created_at) DESC, id DESC`, [req.company.id]);
    const tickets = rows.map((t) => {
      const v = clientView(t);
      const last = v.messages[v.messages.length - 1];
      return { ...v, messages: undefined, message_count: v.messages.length, last_message: last ? { role: last.role, text: clip(last.text, 140), at: last.at } : null };
    });
    res.json({ tickets, unread: tickets.filter((t) => t.unread_by_user).length });
  } catch (err) { next(err); }
});

router.get('/support-tickets/:id', requireCompany, async (req, res, next) => {
  try {
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    if (t.unread_by_user) await query(`UPDATE support_tickets SET unread_by_user = 0 WHERE id = ?`, [t.id]);
    res.json({ ticket: clientView({ ...t, unread_by_user: 0 }) });
  } catch (err) { next(err); }
});

router.post('/support-tickets', requireCompany, async (req, res, next) => {
  try {
    const b = req.body || {};
    const subject = clip(b.subject, 200);
    const message = clip(b.message, 5000);
    if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required.' });
    const category = TICKET_CATEGORIES.includes(b.category) ? b.category : 'Other';
    const priority = TICKET_PRIORITIES.includes(b.priority) ? b.priority : 'MEDIUM';
    const channel = ['IN_APP', 'PHONE', 'WHATSAPP'].includes(b.preferredChannel) ? b.preferredChannel : 'IN_APP';
    const context = {
      page: clip(b.context?.page, 200),
      userAgent: clip(req.headers['user-agent'], 250),
      plan: req.subscription?.plan_name || null,
      planStatus: req.subscription?.status || null,
    };
    const now = new Date().toISOString();
    const messages = [{ sender: req.user.full_name || req.user.email, role: 'USER', text: message, at: now }];
    const ins = await query(
      `INSERT INTO support_tickets (company_id, user_id, subject, category, priority, status, messages_json, contact_phone, preferred_channel, context_json, unread_by_admin, unread_by_user, last_message_at, last_message_role)
       VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, 1, 0, NOW(), 'USER')`,
      [req.company.id, req.user.id, subject, category, priority, JSON.stringify(messages), clip(b.contactPhone || req.user.phone, 30) || null, channel, JSON.stringify(context)]
    );
    const [t] = await query(`SELECT * FROM support_tickets WHERE id = ?`, [ins.insertId]);
    res.status(201).json({ ticket: clientView(t), message: `Ticket ${ticketNumber(t.id)} created. Our team will reply here.` });
  } catch (err) { next(err); }
});

router.post('/support-tickets/:id/reply', requireCompany, async (req, res, next) => {
  try {
    const text = clip(req.body?.text, 5000);
    if (!text) return res.status(400).json({ error: 'Type a message.' });
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    const msgs = parseMessages(t);
    msgs.push({ sender: req.user.full_name || req.user.email, role: 'USER', text, at: new Date().toISOString() });
    // A client reply on a resolved or waiting ticket puts it back in the team's queue.
    const status = t.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'OPEN';
    await query(
      `UPDATE support_tickets SET messages_json = ?, status = ?, unread_by_admin = 1, unread_by_user = 0, last_message_at = NOW(), last_message_role = 'USER', resolved_at = NULL WHERE id = ?`,
      [JSON.stringify(msgs), status, t.id]
    );
    const [u] = await query(`SELECT * FROM support_tickets WHERE id = ?`, [t.id]);
    res.json({ ticket: clientView(u) });
  } catch (err) { next(err); }
});

router.post('/support-tickets/:id/resolve', requireCompany, async (req, res, next) => {
  try {
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    const rating = Number(req.body?.rating);
    const msgs = parseMessages(t);
    msgs.push({ sender: req.user.full_name || req.user.email, role: 'SYSTEM', text: 'Marked as resolved by the customer.', at: new Date().toISOString() });
    await query(
      `UPDATE support_tickets SET status = 'RESOLVED', resolved_at = NOW(), messages_json = ?, rating = ?, rating_comment = ?, unread_by_admin = 1 WHERE id = ?`,
      [JSON.stringify(msgs), rating >= 1 && rating <= 5 ? rating : null, clip(req.body?.comment, 500) || null, t.id]
    );
    const [u] = await query(`SELECT * FROM support_tickets WHERE id = ?`, [t.id]);
    res.json({ ticket: clientView(u) });
  } catch (err) { next(err); }
});

// ---------- Platform admin side ----------

router.get('/admin/support-tickets', requireSuperAdmin, async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT t.*, c.legal_name AS client_name, c.gstin AS client_gstin, u.full_name AS requester_name, u.email AS requester_email, u.phone AS requester_phone
       FROM support_tickets t JOIN companies c ON c.id = t.company_id JOIN users u ON u.id = t.user_id
       ORDER BY (t.status = 'RESOLVED'), t.unread_by_admin DESC, FIELD(t.priority, 'URGENT','HIGH','MEDIUM','LOW'), COALESCE(t.last_message_at, t.created_at) DESC
       LIMIT 500`
    );
    const tickets = rows.map(adminView);
    const by = (s) => tickets.filter((t) => t.status === s).length;
    res.json({
      tickets,
      stats: { open: by('OPEN'), inProgress: by('IN_PROGRESS'), waiting: by('WAITING_ON_CUSTOMER'), resolved: by('RESOLVED'), unread: tickets.filter((t) => t.unread_by_admin).length, urgent: tickets.filter((t) => t.priority === 'URGENT' && t.status !== 'RESOLVED').length },
    });
  } catch (err) { next(err); }
});

router.post('/admin/support-tickets/:id/read', requireSuperAdmin, async (req, res, next) => {
  try {
    await query(`UPDATE support_tickets SET unread_by_admin = 0 WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

/** Reply, internal note, status/priority/assignee change: any combination in one call. */
router.patch('/admin/tickets/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    const b = req.body || {};
    const rows = await query(`SELECT * FROM support_tickets WHERE id = ? LIMIT 1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Ticket not found.' });
    const t = rows[0];
    const msgs = parseMessages(t);
    const text = clip(b.reply, 5000);
    const internal = Boolean(b.internal);
    const now = new Date().toISOString();
    if (text) msgs.push({ sender: req.user.full_name || 'Support Team', role: 'ADMIN', text, at: now, ...(internal ? { internal: true } : {}) });
    let status = TICKET_STATUSES.includes(b.status) ? b.status : t.status;
    // A public reply without an explicit status waits for the customer.
    if (text && !internal && !b.status && t.status !== 'RESOLVED') status = 'WAITING_ON_CUSTOMER';
    const priority = TICKET_PRIORITIES.includes(b.priority) ? b.priority : t.priority;
    const assigned = b.assignedTo !== undefined ? clip(b.assignedTo, 120) || null : t.assigned_to;
    const publicChange = (text && !internal) || status !== t.status;
    await query(
      `UPDATE support_tickets SET messages_json = ?, status = ?, priority = ?, assigned_to = ?, unread_by_admin = 0,
         unread_by_user = IF(?, 1, unread_by_user),
         last_message_at = IF(?, NOW(), last_message_at), last_message_role = IF(?, 'ADMIN', last_message_role),
         resolved_at = IF(? = 'RESOLVED', COALESCE(resolved_at, NOW()), NULL)
       WHERE id = ?`,
      [JSON.stringify(msgs), status, priority, assigned, publicChange ? 1 : 0, text && !internal ? 1 : 0, text && !internal ? 1 : 0, status, t.id]
    );
    const [u] = await query(`SELECT * FROM support_tickets WHERE id = ?`, [t.id]);
    if (publicChange) await notifyClientOfReply(u, { text: internal ? '' : text, status });
    res.json({ ticket: adminView(u) });
  } catch (err) { next(err); }
});

router.get('/admin/support-contacts', requireSuperAdmin, async (_req, res, next) => {
  try { res.json({ contacts: await getSupportContacts() }); } catch (err) { next(err); }
});

router.put('/admin/support-contacts', requireSuperAdmin, async (req, res, next) => {
  try {
    const b = req.body || {};
    await query(
      `UPDATE platform_config SET support_phone = ?, support_whatsapp = ?, support_hours = ? WHERE id = 1`,
      [clip(b.phone, 30) || null, clip(b.whatsapp, 30).replace(/[^\d+]/g, '') || null, clip(b.hours, 120) || null]
    );
    res.json({ contacts: await getSupportContacts() });
  } catch (err) { next(err); }
});

export default router;
