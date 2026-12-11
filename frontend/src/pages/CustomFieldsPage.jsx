import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link } from 'react-router-dom';
import { ArrowLeft, Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal, Toggle } from '../components/common/Modal.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const TYPE_LABELS = { TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', DROPDOWN: 'Dropdown', CHECKBOX: 'Checkbox (yes / no)' };
const ENTITY_LABELS = {
  SALES: 'Sales documents',
  PURCHASE_BILL: 'Purchase bills',
  PURCHASE_ORDER: 'Purchase orders',
  PARTY: 'Customers & vendors',
  ITEM: 'Products & services',
};
const emptyForm = { label: '', fieldType: 'TEXT', options: '', required: false, showOnPdf: true, active: true };

export function CustomFieldsPage() {
  const { can } = useAuth();
  const canManage = can('settings.manage');
  const [entity, setEntity] = useState('SALES');
  const [fields, setFields] = useState([]);
  const [entities, setEntities] = useState({});
  const [edit, setEdit] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState('');

  const load = () =>
    apiRequest('/custom-fields')
      .then((d) => {
        setFields(d.fields || []);
        setEntities(d.entities || {});
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const open = (f = null) => {
    setError('');
    setForm(
      f
        ? { label: f.label, fieldType: f.field_type, options: (f.options || []).join(', '), required: Boolean(f.required), showOnPdf: Boolean(f.show_on_pdf), active: Boolean(f.active) }
        : emptyForm
    );
    setEdit(f || {});
  };

  const save = async () => {
    setError('');
    const body = { ...form, entity, options: form.options };
    try {
      if (edit.id) await apiRequest(`/custom-fields/${edit.id}`, { method: 'PUT', body });
      else await apiRequest('/custom-fields', { method: 'POST', body });
      setEdit(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async (f) => {
    if (!await confirmAction(`Delete the field “${f.label}”? Values already saved on documents stay in the database but are no longer shown.`)) return;
    await apiRequest(`/custom-fields/${f.id}`, { method: 'DELETE' }).catch((e) => toast.error(e.message));
    load();
  };

  const list = fields.filter((f) => f.entity === entity);
  const showPdfToggle = ['SALES', 'PURCHASE_ORDER'].includes(entity);

  return (
    <div className="flex flex-col gap-5">
      <Link to="/settings" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
        <ArrowLeft className="w-4 h-4" /> Settings
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-sm inline-flex items-center gap-2"><SlidersHorizontal className="w-5 h-5" /> Custom Fields</h1>
          <p className="text-body-sm text-light-on-surface-variant">Add your own fields — vehicle number, batch, site name, credit days — to documents, customers and items.</p>
        </div>
        {canManage && (
          <button type="button" onClick={() => open()} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
            <Plus className="w-4 h-4" /> Add field
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1 border-b border-light-outline-variant">
        {Object.keys(ENTITY_LABELS).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setEntity(key)}
            className={`px-4 py-2 -mb-px border-b-2 text-label-md ${entity === key ? 'border-light-primary text-light-primary' : 'border-transparent text-light-on-surface-variant'}`}
          >
            {ENTITY_LABELS[key]} <span className="text-light-outline">({fields.filter((f) => f.entity === key).length})</span>
          </button>
        ))}
      </div>
      {entities[entity] && <p className="text-body-sm text-light-on-surface-variant -mt-2">Appears on: {entities[entity]}.</p>}
      {error && !edit && <div className="text-body-sm text-light-error">{error}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <table className="w-full text-body-sm">
          <thead className="bg-light-surface-container text-left text-label-md">
            <tr>
              <th className="px-4 py-2.5">Field</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5">Options</th>
              <th className="px-4 py-2.5">Rules</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {list.map((f) => (
              <tr key={f.id} className={`border-t border-light-outline-variant ${f.active ? '' : 'opacity-60'}`}>
                <td className="px-4 py-2.5 font-medium">{f.label}</td>
                <td className="px-4 py-2.5">{TYPE_LABELS[f.field_type]}</td>
                <td className="px-4 py-2.5 text-light-on-surface-variant">{f.options?.length ? f.options.join(', ') : '—'}</td>
                <td className="px-4 py-2.5 flex flex-wrap gap-1">
                  {Boolean(f.required) && <Badge variant="warning">Required</Badge>}
                  {Boolean(f.show_on_pdf) && showPdfToggle && <Badge variant="info">On PDF</Badge>}
                  {!f.active && <Badge>Hidden</Badge>}
                </td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {canManage && (
                    <>
                      <button type="button" onClick={() => open(f)} className="p-1.5 rounded border border-light-outline-variant mr-1.5" aria-label={`Edit ${f.label}`}>
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => remove(f)} className="p-1.5 rounded border border-light-outline-variant text-light-error" aria-label={`Delete ${f.label}`}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-light-on-surface-variant">No custom fields for {ENTITY_LABELS[entity].toLowerCase()} yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(edit)}
        title={`${edit?.id ? 'Edit' : 'Add'} field · ${ENTITY_LABELS[entity]}`}
        onClose={() => setEdit(null)}
        footer={
          <>
            <button type="button" onClick={() => setEdit(null)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save</button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {error && <div className="text-body-sm text-light-error">{error}</div>}
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Field name *</span>
            <input autoFocus value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Vehicle No" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Type</span>
            <select value={form.fieldType} onChange={(e) => setForm({ ...form, fieldType: e.target.value })} className={inputCls}>
              {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {form.fieldType === 'DROPDOWN' && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Options (comma separated) *</span>
              <input value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} placeholder="Road, Rail, Air" className={inputCls} />
            </label>
          )}
          {form.fieldType !== 'CHECKBOX' && (
            <Toggle checked={form.required} onChange={(v) => setForm({ ...form, required: v })} label="Required" description="Must be filled before a document is finalized." />
          )}
          {showPdfToggle && (
            <Toggle checked={form.showOnPdf} onChange={(v) => setForm({ ...form, showOnPdf: v })} label="Show on PDF / print" description="Printed in the document header with the other details." />
          )}
          <Toggle checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Active" description="Hidden fields keep their saved values." />
        </div>
      </Modal>
    </div>
  );
}
