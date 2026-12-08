import { query } from '../db/pool.js';

/**
 * Company-defined extra fields on documents and masters.
 * Values are stored per record in a `custom_fields_json` column as { field_key: value }.
 */
export const CUSTOM_FIELD_ENTITIES = {
  SALES: 'Sales documents (invoices, estimates, orders, challans, notes)',
  PURCHASE_BILL: 'Purchase bills',
  PURCHASE_ORDER: 'Purchase orders',
  PARTY: 'Customers & vendors',
  ITEM: 'Products & services',
};

export const CUSTOM_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'DROPDOWN', 'CHECKBOX'];

export function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export async function listCustomFields(companyId, entity = null, { activeOnly = false } = {}) {
  let sql = `SELECT * FROM custom_fields WHERE company_id = ?`;
  const params = [companyId];
  if (entity) {
    sql += ` AND entity = ?`;
    params.push(entity);
  }
  if (activeOnly) sql += ` AND active = 1`;
  const rows = await query(`${sql} ORDER BY entity, sort_order, id`, params);
  return rows.map((r) => ({ ...r, options: parseJson(r.options_json, []) }));
}

/**
 * Checks submitted values against the company's active field definitions.
 * Unknown keys are dropped. Returns { ok, json } or { ok: false, error }.
 * `enforceRequired` is off for drafts so a half-filled draft can still be saved.
 */
export async function sanitizeCustomFields(companyId, entity, input, { enforceRequired = true } = {}) {
  const defs = await listCustomFields(companyId, entity, { activeOnly: true });
  const values = parseJson(input, {}) || {};
  if (!defs.length) return { ok: true, json: null };
  const out = {};
  for (const d of defs) {
    let v = values[d.field_key];
    if (typeof v === 'string') v = v.trim();
    const empty = v === undefined || v === null || v === '' || (d.field_type === 'CHECKBOX' && v === false);
    if (empty) {
      if (d.required && enforceRequired && d.field_type !== 'CHECKBOX') {
        return { ok: false, statusCode: 400, error: `${d.label} is required.` };
      }
      continue;
    }
    switch (d.field_type) {
      case 'NUMBER': {
        const n = Number(v);
        if (!Number.isFinite(n)) return { ok: false, statusCode: 400, error: `${d.label} must be a number.` };
        out[d.field_key] = n;
        break;
      }
      case 'DATE':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return { ok: false, statusCode: 400, error: `${d.label} must be a date.` };
        out[d.field_key] = String(v);
        break;
      case 'CHECKBOX':
        out[d.field_key] = Boolean(v);
        break;
      case 'DROPDOWN':
        if (!d.options.includes(String(v))) return { ok: false, statusCode: 400, error: `${d.label}: choose one of the listed options.` };
        out[d.field_key] = String(v);
        break;
      default:
        out[d.field_key] = String(v).slice(0, 500);
    }
  }
  return { ok: true, json: Object.keys(out).length ? JSON.stringify(out) : null };
}

/** Label/value pairs to print on a document (only fields marked "show on PDF"). */
export async function printableCustomFields(companyId, entity, stored) {
  const values = parseJson(stored, {}) || {};
  if (!Object.keys(values).length) return [];
  const defs = await listCustomFields(companyId, entity, { activeOnly: true });
  return defs
    .filter((d) => d.show_on_pdf && values[d.field_key] !== undefined && values[d.field_key] !== '')
    .map((d) => ({
      label: d.label,
      value: d.field_type === 'CHECKBOX' ? (values[d.field_key] ? 'Yes' : 'No') : String(values[d.field_key]),
    }));
}
