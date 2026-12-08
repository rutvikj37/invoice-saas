import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../api/client.js';

/** Loads the company's active custom field definitions for one entity (SALES, PURCHASE_BILL, ...). */
export function useCustomFields(entity) {
  const [fields, setFields] = useState([]);
  useEffect(() => {
    let alive = true;
    apiRequest(`/custom-fields?entity=${entity}&active=1`)
      .then((r) => alive && setFields(r.fields || []))
      .catch(() => alive && setFields([]));
    return () => {
      alive = false;
    };
  }, [entity]);
  return fields;
}

export function parseCustomValues(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

const defaultInput = 'h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm w-full';

/**
 * Renders one input per custom field. `values` is { field_key: value }.
 * Wrap it in the page's own grid; each field renders as a labelled block.
 */
export function CustomFieldsInputs({ fields, values, onChange, inputCls = defaultInput, labelCls = 'font-label text-label-md' }) {
  if (!fields?.length) return null;
  const set = (key, v) => onChange({ ...values, [key]: v });
  return fields.map((f) => {
    const v = values?.[f.field_key];
    const label = (
      <span className={labelCls}>
        {f.label}
        {f.required ? <span className="text-light-error"> *</span> : null}
      </span>
    );
    if (f.field_type === 'CHECKBOX') {
      return (
        <label key={f.id} className="flex items-center gap-2 pt-6 text-body-sm">
          <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(f.field_key, e.target.checked)} />
          {f.label}
        </label>
      );
    }
    return (
      <label key={f.id} className="flex flex-col gap-1">
        {label}
        {f.field_type === 'DROPDOWN' ? (
          <select value={v ?? ''} onChange={(e) => set(f.field_key, e.target.value)} className={inputCls}>
            <option value="">— Select —</option>
            {(f.options || []).map((o) => (
              <option key={o} value={o}>{o}</option>
            ))}
          </select>
        ) : (
          <input
            type={f.field_type === 'NUMBER' ? 'number' : f.field_type === 'DATE' ? 'date' : 'text'}
            value={v ?? ''}
            onChange={(e) => set(f.field_key, e.target.value)}
            className={inputCls}
          />
        )}
      </label>
    );
  });
}
