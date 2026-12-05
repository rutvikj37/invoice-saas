import { Router } from 'express';
import multer from 'multer';
import { requireActiveSubscription, requireAuth, requireCompany, requireWritePermission } from '../middleware/auth.js';
import { buildSampleWorkbook, IMPORT_SCHEMAS, importEntityRows, parseImportFile } from '../services/excelImportService.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

router.use(requireAuth, requireCompany);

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
      defaults: { itemType: req.body?.itemType || req.query?.itemType },
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
