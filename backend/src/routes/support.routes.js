import fs from 'fs';
import multer from 'multer';
import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireCompany, requireSuperAdmin } from '../middleware/auth.js';
import { branchAccess, listBranches } from '../services/branchService.js';
import {
  TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES, DONE_STATUSES, STATUS_LABEL, SLA_HOURS, AUTOMATION, SLA_SELECT,
  SUPPORT_MAX_BYTES, SUPPORT_MAX_FILES, checkSupportFiles, saveSupportFiles, supportFilePath,
  adminView, clientView, cleanTags, getSupportContacts, notifyClientOfReply, notifyNewTicket, notifyTeamOfCustomerReply,
  parseMessages, parseTags, ticketNumber,
} from '../services/supportService.js';

/** Mounted inside workspace.routes (requireAuth already applied). */
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: SUPPORT_MAX_BYTES, files: SUPPORT_MAX_FILES } });
/** Accepts JSON or multipart (fields + up to 5 `files`). */
const maybeFiles = (req, res, next) => (req.is('multipart/form-data') ? upload.array('files', SUPPORT_MAX_FILES)(req, res, next) : next());

function sendFile(res, a, download) {
  const abs = supportFilePath(a);
  if (!fs.existsSync(abs)) return res.status(404).json({ error: 'File is missing from storage.' });
  res.setHeader('Content-Type', a.file_mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(a.file_name)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  return fs.createReadStream(abs).pipe(res);
}

const clip = (s, n) => String(s ?? '').trim().slice(0, n);
const who = (u) => u.full_name || u.email;
const now = () => new Date().toISOString();
const prettyStatus = (s) => STATUS_LABEL[s] || s;

const ADMIN_SELECT = `SELECT t.*, ${SLA_SELECT}, c.legal_name AS client_name, c.gstin AS client_gstin,
    u.full_name AS requester_name, u.email AS requester_email, u.phone AS requester_phone,
    br.name AS branch_name, br.code AS branch_code, br.city AS branch_city, br.gstin AS branch_gstin,
    (SELECT COUNT(*) FROM support_tickets x WHERE x.company_id = t.company_id) AS client_ticket_count
  FROM support_tickets t JOIN companies c ON c.id = t.company_id JOIN users u ON u.id = t.user_id
  LEFT JOIN branches br ON br.id = t.branch_id`;

const CLIENT_SELECT = `SELECT t.*, ${SLA_SELECT}, u.full_name AS requester_name, br.name AS branch_name, br.code AS branch_code
  FROM support_tickets t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN branches br ON br.id = t.branch_id`;

/**
 * Which of the company's tickets the caller sees: owners, admins and "All branches"
 * members see every ticket; members limited to some branches see tickets of those
 * branches (no branch = head office) plus the tickets they raised themselves.
 */
async function ticketVisibility(req, alias = 't') {
  const access = await branchAccess(req);
  if (access.all) return { sql: '', params: [] };
  const ho = (await listBranches(req.company.id)).find((b) => Number(b.is_default) === 1);
  const ids = access.ids.filter((x) => Number.isInteger(Number(x))).map(Number);
  const inIds = ids.length ? `${alias}.branch_id IN (${ids.join(',')})` : '1 = 0';
  const hoOk = ho && ids.includes(Number(ho.id)) ? ` OR ${alias}.branch_id IS NULL` : '';
  return { sql: ` AND (${alias}.user_id = ? OR ${inIds}${hoOk})`, params: [req.user.id] };
}

/** Branch a new ticket is about: the one picked on the form, else the header's, else the member's default. */
async function ticketBranch(req, picked) {
  const branches = await listBranches(req.company.id);
  if (branches.length < 2) return null;
  const access = await branchAccess(req);
  const usable = (id) => {
    const b = branches.find((x) => String(x.id) === String(id));
    return b && (access.all || access.ids.includes(Number(b.id))) ? b : null;
  };
  if (picked) {
    const b = usable(picked);
    if (!b) throw Object.assign(new Error("You can only raise tickets for your own branches."), { status: 403 });
    return b;
  }
  const hdr = req.get('X-Branch-Id');
  return (hdr && hdr !== 'all' && usable(hdr)) || usable(access.defaultId) || (access.all ? branches.find((x) => Number(x.is_default) === 1) : usable(access.ids[0])) || null;
}

async function ownTicket(req) {
  const vis = await ticketVisibility(req);
  const rows = await query(`${CLIENT_SELECT} WHERE t.id = ? AND t.company_id = ?${vis.sql} LIMIT 1`, [req.params.id, req.company.id, ...vis.params]);
  return rows[0] || null;
}
async function adminTicket(id) {
  const rows = await query(`${ADMIN_SELECT} WHERE t.id = ? LIMIT 1`, [id]);
  return rows[0] || null;
}

// ---------- Client side ----------

router.get('/support/meta', requireCompany, async (_req, res, next) => {
  try {
    res.json({ contacts: await getSupportContacts(), categories: TICKET_CATEGORIES, priorities: TICKET_PRIORITIES, sla: SLA_HOURS, automation: AUTOMATION });
  } catch (err) { next(err); }
});

router.get('/support-tickets', requireCompany, async (req, res, next) => {
  try {
    const vis = await ticketVisibility(req);
    const branchPick = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
    const rows = await query(
      `${CLIENT_SELECT}
       WHERE t.company_id = ?${vis.sql}${branchPick ? ' AND t.branch_id = ?' : ''} ORDER BY COALESCE(t.last_message_at, t.created_at) DESC, t.id DESC`,
      [req.company.id, ...vis.params, ...(branchPick ? [branchPick] : [])]
    );
    const tickets = rows.map((t) => {
      const v = clientView(t);
      const last = v.messages.filter((m) => m.role !== 'SYSTEM').pop();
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

router.post('/support-tickets', requireCompany, maybeFiles, async (req, res, next) => {
  try {
    const b = req.body || {};
    const subject = clip(b.subject, 200);
    const message = clip(b.message, 5000);
    if (!subject || !message) return res.status(400).json({ error: 'Subject and message are required.' });
    const bad = checkSupportFiles(req.files);
    if (bad) return res.status(415).json({ error: bad });
    const ctxIn = typeof b.context === 'string' ? (() => { try { return JSON.parse(b.context); } catch { return {}; } })() : b.context;
    const category = TICKET_CATEGORIES.includes(b.category) ? b.category : 'Other';
    const priority = TICKET_PRIORITIES.includes(b.priority) ? b.priority : 'MEDIUM';
    const channel = ['IN_APP', 'PHONE', 'WHATSAPP'].includes(b.preferredChannel) ? b.preferredChannel : 'IN_APP';
    const related = Number(b.relatedTicketId) || null;
    const branch = await ticketBranch(req, b.branchId);
    const context = {
      page: clip(ctxIn?.page, 200),
      userAgent: clip(req.headers['user-agent'], 250),
      plan: req.subscription?.plan_name || null,
      planStatus: req.subscription?.status || null,
      ...(related ? { relatedTicket: ticketNumber(related) } : {}),
      ...(branch ? { branch: branch.name } : {}),
    };
    const sla = SLA_HOURS[priority];
    const messages = [{ sender: who(req.user), role: 'USER', text: message, at: now() }];
    const ins = await query(
      `INSERT INTO support_tickets (company_id, branch_id, user_id, subject, category, priority, status, messages_json, contact_phone, preferred_channel, context_json,
         unread_by_admin, unread_by_user, last_message_at, last_message_role, first_response_due_at, resolution_due_at)
       VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, 1, 0, NOW(), 'USER', DATE_ADD(NOW(), INTERVAL ? HOUR), DATE_ADD(NOW(), INTERVAL ? HOUR))`,
      [req.company.id, branch?.id || null, req.user.id, subject, category, priority, JSON.stringify(messages), clip(b.contactPhone || req.user.phone, 30) || null, channel, JSON.stringify(context), sla.firstResponse, sla.resolution]
    );
    const files = await saveSupportFiles({ files: req.files, ticketId: ins.insertId, companyId: req.company.id, userId: req.user.id, role: 'USER' });
    if (files.length) {
      messages[0].attachments = files;
      await query(`UPDATE support_tickets SET messages_json = ? WHERE id = ?`, [JSON.stringify(messages), ins.insertId]);
    }
    req.params.id = ins.insertId;
    const t = await ownTicket(req);
    notifyNewTicket(t, { requester: req.user, companyName: `${req.company.legal_name || 'a client'}${branch ? ` (${branch.name} branch)` : ''}`, message }).catch(() => {});
    res.status(201).json({ ticket: clientView(t), message: `Ticket ${ticketNumber(t.id)} created. Our team will reply here.` });
  } catch (err) { next(err); }
});

router.post('/support-tickets/:id/reply', requireCompany, maybeFiles, async (req, res, next) => {
  try {
    const text = clip(req.body?.text, 5000);
    if (!text && !req.files?.length) return res.status(400).json({ error: 'Type a message or attach a file.' });
    const bad = checkSupportFiles(req.files);
    if (bad) return res.status(415).json({ error: bad });
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    if (t.status === 'CLOSED') return res.status(409).json({ error: `${ticketNumber(t.id)} is closed. Please open a new ticket and we will link it to this one.` });
    const files = await saveSupportFiles({ files: req.files, ticketId: t.id, companyId: t.company_id, userId: req.user.id, role: 'USER' });
    const msgs = parseMessages(t);
    const reopening = t.status === 'RESOLVED';
    if (reopening) msgs.push({ sender: who(req.user), role: 'SYSTEM', text: 'Ticket reopened by the customer.', at: now() });
    msgs.push({ sender: who(req.user), role: 'USER', text, at: now(), ...(files.length ? { attachments: files } : {}) });
    // A client reply on a resolved or waiting ticket puts it back in the team's queue.
    const status = t.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'OPEN';
    await query(
      `UPDATE support_tickets SET messages_json = ?, status = ?, unread_by_admin = 1, unread_by_user = 0, last_message_at = NOW(), last_message_role = 'USER',
         resolved_at = NULL, reminder_sent_at = NULL, reopened_count = reopened_count + ?,
         resolution_due_at = IF(?, DATE_ADD(NOW(), INTERVAL ? HOUR), resolution_due_at)
       WHERE id = ?`,
      [JSON.stringify(msgs), status, reopening ? 1 : 0, reopening ? 1 : 0, (SLA_HOURS[t.priority] || SLA_HOURS.MEDIUM).resolution, t.id]
    );
    notifyTeamOfCustomerReply(t, { requester: req.user, text }).catch(() => {});
    res.json({ ticket: clientView(await ownTicket(req)) });
  } catch (err) { next(err); }
});

router.post('/support-tickets/:id/resolve', requireCompany, async (req, res, next) => {
  try {
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    if (DONE_STATUSES.includes(t.status)) return res.json({ ticket: clientView(t) });
    const rating = Number(req.body?.rating);
    const msgs = parseMessages(t);
    msgs.push({ sender: who(req.user), role: 'SYSTEM', text: 'Marked as resolved by the customer.', at: now() });
    await query(
      `UPDATE support_tickets SET status = 'RESOLVED', resolved_at = NOW(), messages_json = ?, rating = COALESCE(?, rating), rating_comment = COALESCE(?, rating_comment), unread_by_admin = 1 WHERE id = ?`,
      [JSON.stringify(msgs), rating >= 1 && rating <= 5 ? rating : null, clip(req.body?.comment, 500) || null, t.id]
    );
    res.json({ ticket: clientView(await ownTicket(req)) });
  } catch (err) { next(err); }
});

/** Customer satisfaction rating, once the ticket is resolved or closed. */
router.post('/support-tickets/:id/rate', requireCompany, async (req, res, next) => {
  try {
    const t = await ownTicket(req);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    if (!DONE_STATUSES.includes(t.status)) return res.status(409).json({ error: 'You can rate a ticket once it is resolved.' });
    const rating = Number(req.body?.rating);
    if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'Pick a rating from 1 to 5.' });
    await query(`UPDATE support_tickets SET rating = ?, rating_comment = ?, unread_by_admin = 1 WHERE id = ?`, [Math.round(rating), clip(req.body?.comment, 500) || null, t.id]);
    res.json({ ticket: clientView(await ownTicket(req)) });
  } catch (err) { next(err); }
});

router.get('/support-tickets/:id/attachments/:aid', requireCompany, async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT a.*, t.messages_json FROM support_attachments a JOIN support_tickets t ON t.id = a.ticket_id
       WHERE a.id = ? AND a.ticket_id = ? AND t.company_id = ? LIMIT 1`,
      [req.params.aid, req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Attachment not found.' });
    // Files on internal staff notes stay hidden from the client.
    const internal = parseMessages(rows[0]).some((m) => m.internal && (m.attachments || []).some((x) => Number(x.id) === Number(rows[0].id)));
    if (internal) return res.status(404).json({ error: 'Attachment not found.' });
    return sendFile(res, rows[0], req.query.download);
  } catch (err) { next(err); }
});

// ---------- Platform admin side ----------

router.get('/admin/support-attachments/:aid', requireSuperAdmin, async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM support_attachments WHERE id = ? LIMIT 1`, [req.params.aid]);
    if (!rows.length) return res.status(404).json({ error: 'Attachment not found.' });
    return sendFile(res, rows[0], req.query.download);
  } catch (err) { next(err); }
});

router.get('/admin/support-tickets', requireSuperAdmin, async (req, res, next) => {
  try {
    const rows = await query(
      `${ADMIN_SELECT}
       ORDER BY (t.status IN ('RESOLVED','CLOSED')), t.unread_by_admin DESC, FIELD(t.priority, 'URGENT','HIGH','MEDIUM','LOW'), COALESCE(t.last_message_at, t.created_at) DESC
       LIMIT 1000`
    );
    const tickets = rows.map(adminView);
    const by = (s) => tickets.filter((t) => t.status === s).length;
    const live = tickets.filter((t) => !DONE_STATUSES.includes(t.status));
    const [m] = await query(
      `SELECT
         AVG(CASE WHEN first_response_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, created_at, first_response_at) END) AS avg_first_min,
         AVG(CASE WHEN resolved_at IS NOT NULL THEN TIMESTAMPDIFF(MINUTE, created_at, resolved_at) END) AS avg_resolve_min,
         AVG(rating) AS csat, COUNT(rating) AS rated,
         SUM(first_response_at IS NOT NULL) AS responded,
         SUM(first_response_at IS NOT NULL AND first_response_at <= first_response_due_at) AS responded_in_sla,
         COUNT(*) AS created
       FROM support_tickets WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)`
    );
    const tagSet = new Set();
    tickets.forEach((t) => t.tags.forEach((x) => tagSet.add(x)));
    res.json({
      tickets,
      tags: [...tagSet].sort(),
      stats: {
        open: by('OPEN'), inProgress: by('IN_PROGRESS'), waiting: by('WAITING_ON_CUSTOMER'), resolved: by('RESOLVED'), closed: by('CLOSED'),
        unread: tickets.filter((t) => t.unread_by_admin).length,
        urgent: live.filter((t) => t.priority === 'URGENT').length,
        breached: live.filter((t) => t.sla.state === 'BREACHED').length,
        atRisk: live.filter((t) => t.sla.state === 'AT_RISK').length,
        unassigned: live.filter((t) => !t.assigned_user_id && !t.assigned_to).length,
        mine: live.filter((t) => Number(t.assigned_user_id) === Number(req.user.id)).length,
      },
      metrics: {
        windowDays: 30,
        created: Number(m?.created || 0),
        avgFirstResponseMin: m?.avg_first_min == null ? null : Math.round(Number(m.avg_first_min)),
        avgResolutionMin: m?.avg_resolve_min == null ? null : Math.round(Number(m.avg_resolve_min)),
        firstResponseSlaPct: Number(m?.responded) ? Math.round((Number(m.responded_in_sla) / Number(m.responded)) * 100) : null,
        csat: m?.csat == null ? null : Math.round(Number(m.csat) * 10) / 10,
        rated: Number(m?.rated || 0),
      },
    });
  } catch (err) { next(err); }
});

router.get('/admin/support-tickets/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    const t = await adminTicket(req.params.id);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    const history = await query(
      `SELECT id, subject, status, priority, created_at FROM support_tickets WHERE company_id = ? AND id <> ? ORDER BY id DESC LIMIT 10`,
      [t.company_id, t.id]
    );
    res.json({ ticket: adminView(t), history: history.map((h) => ({ ...h, ticket_number: ticketNumber(h.id) })) });
  } catch (err) { next(err); }
});

router.post('/admin/support-tickets/:id/read', requireSuperAdmin, async (req, res, next) => {
  try {
    await query(`UPDATE support_tickets SET unread_by_admin = 0 WHERE id = ?`, [req.params.id]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.get('/admin/support-agents', requireSuperAdmin, async (_req, res, next) => {
  try {
    const agents = await query(`SELECT id, full_name, email FROM users WHERE role = 'SUPER_ADMIN' AND is_active = 1 ORDER BY full_name`);
    res.json({ agents });
  } catch (err) { next(err); }
});

/** Reply, internal note, status / priority / assignee / tags change: any combination in one call. */
router.patch('/admin/tickets/:id', requireSuperAdmin, maybeFiles, async (req, res, next) => {
  try {
    const b = req.body || {};
    const t = await adminTicket(req.params.id);
    if (!t) return res.status(404).json({ error: 'Ticket not found.' });
    const msgs = parseMessages(t);
    const text = clip(b.reply, 5000);
    const internal = b.internal === true || b.internal === 'true' || b.internal === '1';
    const bad = checkSupportFiles(req.files);
    if (bad) return res.status(415).json({ error: bad });
    const files = await saveSupportFiles({ files: req.files, ticketId: t.id, companyId: t.company_id, userId: req.user.id, role: 'ADMIN' });
    const me = req.user.full_name || 'Support Team';
    const hasMsg = Boolean(text || files.length);
    const isPublicReply = hasMsg && !internal;
    if (hasMsg) msgs.push({ sender: me, role: 'ADMIN', text, at: now(), ...(internal ? { internal: true } : {}), ...(files.length ? { attachments: files } : {}) });

    let status = TICKET_STATUSES.includes(b.status) ? b.status : t.status;
    // A public reply without an explicit status waits for the customer.
    if (isPublicReply && !b.status && !DONE_STATUSES.includes(t.status)) status = 'WAITING_ON_CUSTOMER';
    const priority = TICKET_PRIORITIES.includes(b.priority) ? b.priority : t.priority;

    // Assignment: by agent id (preferred) or free-text name (legacy).
    let assignedUserId = t.assigned_user_id;
    let assignedTo = t.assigned_to;
    if (b.assignedUserId !== undefined) {
      const id = Number(b.assignedUserId) || null;
      if (id) {
        const [a] = await query(`SELECT id, full_name, email FROM users WHERE id = ? AND role = 'SUPER_ADMIN' LIMIT 1`, [id]);
        if (!a) return res.status(400).json({ error: 'That agent was not found.' });
        assignedUserId = a.id; assignedTo = a.full_name || a.email;
      } else { assignedUserId = null; assignedTo = null; }
    } else if (b.assignedTo !== undefined) {
      assignedTo = clip(b.assignedTo, 120) || null; assignedUserId = null;
    }
    const tagsBefore = parseTags(t);
    const tags = b.tags !== undefined ? cleanTags(typeof b.tags === 'string' && b.tags.startsWith('[') ? (() => { try { return JSON.parse(b.tags); } catch { return []; } })() : b.tags) : tagsBefore;

    // Activity trail: status changes are visible to the customer, the rest is staff-only.
    if (status !== t.status) msgs.push({ sender: me, role: 'SYSTEM', text: `Status changed from ${prettyStatus(t.status)} to ${prettyStatus(status)} by ${me}.`, at: now() });
    if (priority !== t.priority) msgs.push({ sender: me, role: 'SYSTEM', internal: true, text: `Priority changed from ${t.priority} to ${priority} by ${me}.`, at: now() });
    if ((assignedTo || null) !== (t.assigned_to || null)) msgs.push({ sender: me, role: 'SYSTEM', internal: true, text: assignedTo ? `Assigned to ${assignedTo} by ${me}.` : `Unassigned by ${me}.`, at: now() });
    if (tags.join(',') !== tagsBefore.join(',')) msgs.push({ sender: me, role: 'SYSTEM', internal: true, text: `Tags set to ${tags.length ? tags.join(', ') : '(none)'} by ${me}.`, at: now() });

    const publicChange = isPublicReply || status !== t.status;
    const sla = SLA_HOURS[priority];
    const reopened = DONE_STATUSES.includes(t.status) && !DONE_STATUSES.includes(status);
    await query(
      `UPDATE support_tickets SET messages_json = ?, status = ?, priority = ?, assigned_to = ?, assigned_user_id = ?, tags_json = ?, unread_by_admin = 0,
         unread_by_user = IF(?, 1, unread_by_user),
         last_message_at = IF(?, NOW(), last_message_at), last_message_role = IF(?, 'ADMIN', last_message_role),
         first_response_at = IF(? AND first_response_at IS NULL, NOW(), first_response_at),
         first_response_due_at = IF(?, DATE_ADD(created_at, INTERVAL ? HOUR), first_response_due_at),
         resolution_due_at = IF(?, DATE_ADD(created_at, INTERVAL ? HOUR), IF(?, DATE_ADD(NOW(), INTERVAL ? HOUR), resolution_due_at)),
         reminder_sent_at = IF(?, NULL, reminder_sent_at),
         reopened_count = reopened_count + ?,
         resolved_at = IF(? IN ('RESOLVED','CLOSED'), COALESCE(resolved_at, NOW()), NULL),
         closed_at = IF(? = 'CLOSED', COALESCE(closed_at, NOW()), NULL)
       WHERE id = ?`,
      [
        JSON.stringify(msgs), status, priority, assignedTo, assignedUserId, JSON.stringify(tags),
        publicChange ? 1 : 0,
        isPublicReply ? 1 : 0, isPublicReply ? 1 : 0,
        isPublicReply ? 1 : 0,
        priority !== t.priority ? 1 : 0, sla.firstResponse,
        priority !== t.priority && !reopened ? 1 : 0, sla.resolution, reopened ? 1 : 0, sla.resolution,
        isPublicReply ? 1 : 0,
        reopened ? 1 : 0,
        status, status, t.id,
      ]
    );
    const u = await adminTicket(t.id);
    if (publicChange) await notifyClientOfReply(u, { text: isPublicReply ? text || `Sent ${files.length} file(s).` : '', status });
    res.json({ ticket: adminView(u) });
  } catch (err) { next(err); }
});

// ---------- Saved replies (macros) ----------

router.get('/admin/support-macros', requireSuperAdmin, async (_req, res, next) => {
  try { res.json({ macros: await query(`SELECT id, title, body FROM support_macros ORDER BY title`) }); } catch (err) { next(err); }
});

router.post('/admin/support-macros', requireSuperAdmin, async (req, res, next) => {
  try {
    const title = clip(req.body?.title, 80);
    const body = clip(req.body?.body, 5000);
    if (!title || !body) return res.status(400).json({ error: 'Title and reply text are required.' });
    const ins = await query(`INSERT INTO support_macros (title, body, created_by) VALUES (?, ?, ?)`, [title, body, req.user.id]);
    res.status(201).json({ macro: { id: ins.insertId, title, body } });
  } catch (err) { next(err); }
});

router.put('/admin/support-macros/:mid', requireSuperAdmin, async (req, res, next) => {
  try {
    const title = clip(req.body?.title, 80);
    const body = clip(req.body?.body, 5000);
    if (!title || !body) return res.status(400).json({ error: 'Title and reply text are required.' });
    await query(`UPDATE support_macros SET title = ?, body = ? WHERE id = ?`, [title, body, req.params.mid]);
    res.json({ macro: { id: Number(req.params.mid), title, body } });
  } catch (err) { next(err); }
});

router.delete('/admin/support-macros/:mid', requireSuperAdmin, async (req, res, next) => {
  try {
    await query(`DELETE FROM support_macros WHERE id = ?`, [req.params.mid]);
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ---------- Contact channels ----------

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

router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or smaller.' : err.code === 'LIMIT_FILE_COUNT' ? 'Attach up to 5 files at a time.' : err.message });
  }
  next(err);
});

export default router;
