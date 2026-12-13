import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requireWritePermission } from '../middleware/auth.js';
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_TYPES, listCustomFields, parseJson } from '../services/customFields.js';

const router = Router();
router.use(requireAuth, requireCompany);
router.use(requireWritePermission('settings.manage'));
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));

function cleanDef(body, existing = {}) {
  const label = body.label !== undefined ? String(body.label || '').trim().slice(0, 80) : existing.label;
  if (!label) return { error: 'Field name is required.' };
  const fieldType = body.fieldType !== undefined ? String(body.fieldType).toUpperCase() : existing.field_type || 'TEXT';
  if (!CUSTOM_FIELD_TYPES.includes(fieldType)) return { error: 'Unknown field type.' };
  let options = body.options !== undefined ? body.options : existing.options || [];
  if (typeof options === 'string') options = options.split(',');
  options = [...new Set((options || []).map((o) => String(o).trim().slice(0, 80)).filter(Boolean))].slice(0, 50);
  if (fieldType === 'DROPDOWN' && !options.length) return { error: 'Add at least one option for a dropdown.' };
  const bool = (v, d) => (v === undefined ? d : v === true || v === 1 || v === '1' ? 1 : 0);
  return {
    label,
    fieldType,
    options: fieldType === 'DROPDOWN' ? options : [],
    required: bool(body.required, existing.required ?? 0),
    showOnPdf: bool(body.showOnPdf, existing.show_on_pdf ?? 1),
    active: bool(body.active, existing.active ?? 1),
    sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) || 0 : existing.sort_order ?? 0,
  };
}

function keyFrom(label) {
  return String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'field';
}

router.get('/', async (req, res, next) => {
  try {
    const entity = req.query.entity && CUSTOM_FIELD_ENTITIES[req.query.entity] ? req.query.entity : null;
    const fields = await listCustomFields(req.company.id, entity, { activeOnly: req.query.active === '1' });
    res.json({ fields, entities: CUSTOM_FIELD_ENTITIES, types: CUSTOM_FIELD_TYPES });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const entity = String(req.body.entity || '');
    if (!CUSTOM_FIELD_ENTITIES[entity]) return res.status(400).json({ error: 'Choose where the field appears.' });
    const d = cleanDef(req.body);
    if (d.error) return res.status(400).json({ error: d.error });
    const count = await query(`SELECT COUNT(*) AS n FROM custom_fields WHERE company_id = ? AND entity = ?`, [req.company.id, entity]);
    if (Number(count[0].n) >= 20) return res.status(400).json({ error: 'Up to 20 custom fields per document type.' });

    // Unique, stable key derived from the label.
    const base = keyFrom(d.label);
    const taken = new Set((await query(`SELECT field_key FROM custom_fields WHERE company_id = ? AND entity = ?`, [req.company.id, entity])).map((r) => r.field_key));
    let key = base;
    for (let i = 2; taken.has(key); i += 1) key = `${base}_${i}`;

    const ins = await query(
      `INSERT INTO custom_fields (company_id, entity, label, field_key, field_type, options_json, required, show_on_pdf, sort_order, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.company.id, entity, d.label, key, d.fieldType, JSON.stringify(d.options), d.required, d.showOnPdf, d.sortOrder || Number(count[0].n), d.active]
    );
    const fields = await listCustomFields(req.company.id, entity);
    res.status(201).json({ field: fields.find((f) => f.id === ins.insertId), fields });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM custom_fields WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    if (!rows.length) return res.status(404).json({ error: 'Field not found.' });
    const existing = { ...rows[0], options: parseJson(rows[0].options_json, []) };
    const d = cleanDef(req.body, existing);
    if (d.error) return res.status(400).json({ error: d.error });
    // The key never changes, so values already saved on documents stay attached.
    await query(
      `UPDATE custom_fields SET label = ?, field_type = ?, options_json = ?, required = ?, show_on_pdf = ?, sort_order = ?, active = ? WHERE id = ?`,
      [d.label, d.fieldType, JSON.stringify(d.options), d.required, d.showOnPdf, d.sortOrder, d.active, existing.id]
    );
    const fields = await listCustomFields(req.company.id, existing.entity);
    res.json({ field: fields.find((f) => f.id === existing.id), fields });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await query(`DELETE FROM custom_fields WHERE id = ? AND company_id = ?`, [req.params.id, req.company.id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
