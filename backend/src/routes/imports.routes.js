import { Router } from 'express';
import multer from 'multer';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireWritePermission } from '../middleware/auth.js';
import { buildSampleWorkbook, IMPORT_SCHEMAS, importEntityRows, parseImportFile } from '../services/excelImportService.js';
import { getTallyJob, previewTallyImport, startTallyImport } from '../services/tally/tallyImportService.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const tallyUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 80 * 1024 * 1024, files: 6 },
});

router.use(requireAuth, requireCompany);

// ---------------- Migrate from Tally (XML) ----------------
// Migration writes customers, items, invoices, bills and payments together,
// so it is limited to roles that can manage company settings (Owner / Admin).
function tallyFiles(req) {
  return (req.files || []).map((f) => ({ name: f.originalname, buffer: f.buffer }));
}

function rejectNonXml(req, res, next) {
  const bad = (req.files || []).find((f) => !/\.xml$/i.test(f.originalname || ''));
  if (bad) return res.status(400).json({ error: `${bad.originalname}: please upload the XML file exported from Tally.` });
  if (!(req.files || []).length) return res.status(400).json({ error: 'Choose the Tally XML export file(s) to upload.' });
  next();
}

router.post('/tally/preview', requirePermission('settings.manage'), tallyUpload.array('files', 6), rejectNonXml, async (req, res, next) => {
  try {
    res.json(await previewTallyImport(req.company, tallyFiles(req), req.body?.options));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.post('/tally/start', requireActiveSubscription, requirePermission('settings.manage'), tallyUpload.array('files', 6), rejectNonXml, (req, res, next) => {
  try {
    res.status(202).json(startTallyImport({ company: req.company, user: req.user, files: tallyFiles(req), options: req.body?.options }));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.get('/tally/jobs/:id', requirePermission('settings.manage'), (req, res) => {
  const job = getTallyJob(req.params.id, req.company.id);
  if (!job) return res.status(404).json({ error: 'Import job not found (it may have expired).' });
  res.json({ job });
});

router.get('/meta', (req, res) => {
  const { entity } = req.query;
  if (entity) {
    const schema = IMPORT_SCHEMAS[entity];
    if (!schema) return res.status(404).json({ error: 'Unknown import module.' });
    return res.json({ entity, label: schema.label, filename: schema.filename, fields: schema.fields });
  }
  const modules = Object.entries(IMPORT_SCHEMAS).map(([key, s]) => ({
    entity: key,
    label: s.label,
    filename: s.filename,
    fields: s.fields,
  }));
  res.json({ modules });
});

router.get('/:entity/sample', async (req, res, next) => {
  try {
    const { entity } = req.params;
    const schema = IMPORT_SCHEMAS[entity];
    if (!schema) return res.status(404).json({ error: 'Unknown import module.' });
    const buffer = await buildSampleWorkbook(entity, { itemType: req.query.itemType });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${schema.filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

function checkEntityWritePermission(req, res, next) {
  const schema = IMPORT_SCHEMAS[req.params.entity];
  if (!schema) return res.status(404).json({ error: 'Unknown import module.' });
  return requireWritePermission(schema.permission)(req, res, next);
}

router.post('/:entity', requireActiveSubscription, checkEntityWritePermission, upload.single('file'), async (req, res, next) => {
  try {
    const { entity } = req.params;
    const schema = IMPORT_SCHEMAS[entity];
    if (!schema) return res.status(404).json({ error: 'Unknown import module.' });

    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file to upload.' });
    }
    const name = String(req.file.originalname || '').toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.csv')) {
      return res.status(400).json({ error: 'Only .xlsx or .csv files are supported.' });
    }

    const rows = await parseImportFile(entity, req.file.buffer, req.file.originalname);
    const result = await importEntityRows({
      entity,
      company: req.company,
      user: req.user,
      rows,
      defaults: {
        itemType: req.body?.itemType || req.query?.itemType,
        historical: req.body?.historical ?? req.query?.historical,
      },
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (Tally XML: max 80 MB per file; Excel: 10 MB).' : err.message });
  }
  next(err);
});

export default router;
