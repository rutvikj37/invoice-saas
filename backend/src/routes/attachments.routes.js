import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany } from '../middleware/auth.js';
import { hasPermission } from '../services/permissions.js';
import { logAudit } from '../services/auditService.js';
import { assertBranchAllowed } from '../services/branchService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../uploads/attachments');
fs.mkdirSync(ROOT, { recursive: true });

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

/** entity type → [table, write permission] */
const ENTITIES = {
  SALES_INVOICE: ['sales_invoices', 'sales.write'],
  PURCHASE_ORDER: ['purchase_orders', 'purchases.write'],
  PURCHASE_BILL: ['purchase_bills', 'purchases.write'],
  EXPENSE: ['expenses', 'expenses.write'],
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 5 } });

const router = Router();
router.use(requireAuth, requireCompany);

/**
 * The document an attachment belongs to must exist in this company and be in a
 * branch the caller may use. Returns null when allowed, else { status, error }.
 */
async function docAccess(req, entityType, entityId) {
  const def = ENTITIES[entityType];
  if (!def) return { status: 400, error: 'Unknown document type for attachment.' };
  const rows = await query(`SELECT id, branch_id FROM ${def[0]} WHERE id = ? AND company_id = ? LIMIT 1`, [entityId, req.company.id]);
  if (!rows.length) return { status: 404, error: 'Document not found.' };
  try {
    await assertBranchAllowed(req, rows[0].branch_id);
  } catch (e) {
    return { status: e.status || 403, error: e.message };
  }
  return null;
}

function canWrite(req, entityType) {
  if (req.user.role === 'SUPER_ADMIN') return true;
  return hasPermission(req.companyRole, ENTITIES[entityType]?.[1]);
}

function canDelete(req) {
  return req.user.role === 'SUPER_ADMIN' || hasPermission(req.companyRole, 'records.delete');
}

router.get('/', async (req, res, next) => {
  try {
    const { entityType, entityId } = req.query;
    if (!ENTITIES[entityType] || !entityId) return res.status(400).json({ error: 'entityType and entityId are required.' });
    const denied = await docAccess(req, entityType, entityId);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const attachments = await query(
      `SELECT a.id, a.file_name, a.file_mime, a.file_size, a.created_at, u.full_name AS uploaded_by_name
       FROM document_attachments a LEFT JOIN users u ON u.id = a.uploaded_by
       WHERE a.company_id = ? AND a.entity_type = ? AND a.entity_id = ? ORDER BY a.id ASC`,
      [req.company.id, entityType, entityId]
    );
    res.json({ attachments });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireActiveSubscription, upload.array('files', 5), async (req, res, next) => {
  try {
    const { entityType, entityId } = req.body;
    if (!ENTITIES[entityType]) return res.status(400).json({ error: 'Unknown document type for attachment.' });
    if (!canWrite(req, entityType)) return res.status(403).json({ error: 'Your role cannot add attachments here.' });
    const denied = await docAccess(req, entityType, entityId);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: 'Choose at least one file (max 10 MB each).' });

    const dir = path.join(ROOT, String(req.company.id));
    fs.mkdirSync(dir, { recursive: true });
    const saved = [];
    for (const f of files) {
      const ext = ALLOWED[f.mimetype];
      if (!ext) return res.status(415).json({ error: `${f.originalname}: only PDF, images, Word, Excel, CSV and text files are allowed.` });
      const storageName = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(dir, storageName), f.buffer, { mode: 0o600 });
      const ins = await query(
        `INSERT INTO document_attachments (company_id, entity_type, entity_id, file_name, file_mime, file_size, storage_name, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.company.id, entityType, entityId, String(f.originalname).slice(0, 255), f.mimetype, f.size, storageName, req.user.id]
      );
      saved.push({ id: ins.insertId, file_name: f.originalname, file_mime: f.mimetype, file_size: f.size });
    }
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType, entityId: String(entityId), action: 'ATTACHMENT_ADDED', details: { files: saved.map((s) => s.file_name) } });
    res.status(201).json({ attachments: saved });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/file', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM document_attachments WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Attachment not found.' });
    const a = rows[0];
    const denied = await docAccess(req, a.entity_type, a.entity_id);
    // A file whose document was deleted stays reachable as before; only another branch's is refused.
    if (denied && denied.status === 403) return res.status(403).json({ error: denied.error });
    const abs = path.join(ROOT, String(req.company.id), a.storage_name);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: 'File is missing from storage.' });
    res.setHeader('Content-Type', a.file_mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(a.file_name)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(abs).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireActiveSubscription, async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM document_attachments WHERE id = ? AND company_id = ? LIMIT 1`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Attachment not found.' });
    const a = rows[0];
    const denied = await docAccess(req, a.entity_type, a.entity_id);
    // A file whose document was deleted stays reachable as before; only another branch's is refused.
    if (denied && denied.status === 403) return res.status(403).json({ error: denied.error });
    if (!canDelete(req)) return res.status(403).json({ error: 'Your role cannot remove attachments here.' });
    const abs = path.join(ROOT, String(req.company.id), a.storage_name);
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
    await query(`DELETE FROM document_attachments WHERE id = ?`, [a.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or smaller.' : err.message });
  }
  next(err);
});

export default router;
