import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Layers, Pencil, Plus, Ruler, Tags, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Modal } from '../components/common/Modal.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const TABS = [
  ['GROUP', 'Item groups', Layers, 'Broad families such as Electricals, Plumbing, Stationery.'],
  ['CATEGORY', 'Categories', Tags, 'Finer classification used in reports (sales by category).'],
  ['UNIT', 'Units', Ruler, 'Units of measure with their GST UQC code, used on invoices and e-way bills.'],
];

export function ItemMastersPage() {
  const { can } = useAuth();
  const canWrite = can('items.write');
  const [tab, setTab] = useState('GROUP');
  const [rows, setRows] = useState([]);
  const [unlisted, setUnlisted] = useState([]);
  const [edit, setEdit] = useState(null); // null | {} (new) | row
  const [form, setForm] = useState({ name: '', code: '', description: '' });
  const [error, setError] = useState('');

  const load = () =>
    apiRequest('/inventory/masters')
      .then((d) => {
        setRows(d.masters || []);
        setUnlisted(d.unlisted || []);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const open = (row = {}) => {
    setError('');
    setForm({ name: row.name || '', code: row.code || '', description: row.description || '' });
    setEdit(row);
  };

  const save = async () => {
    setError('');
    try {
      if (edit.id) await apiRequest(`/inventory/masters/${edit.id}`, { method: 'PUT', body: form });
      else await apiRequest('/inventory/masters', { method: 'POST', body: { ...form, kind: tab } });
      setEdit(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const addUnlisted = async (u) => {
    await apiRequest('/inventory/masters', { method: 'POST', body: { kind: u.kind, name: u.name } }).catch((e) => toast.error(e.message));
    load();
  };

  const remove = async (row) => {
    if (!await confirmAction(`Delete ${row.name}?`)) return;
    try {
      await apiRequest(`/inventory/masters/${row.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const list = rows.filter((r) => r.kind === tab);
  const extra = unlisted.filter((u) => u.kind === tab);
  const meta = TABS.find((t) => t[0] === tab);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-sm">Groups, Categories & Units</h1>
          <p className="text-body-sm text-light-on-surface-variant">Masters for organising products. Renaming one updates every item that uses it.</p>
        </div>
        {canWrite && (
          <button type="button" onClick={() => open()} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
            <Plus className="w-4 h-4" /> Add {meta[1].replace(/s$/, '').toLowerCase()}
          </button>
        )}
      </div>

      <div className="flex gap-1 border-b border-light-outline-variant">
        {TABS.map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 -mb-px border-b-2 text-label-md ${tab === key ? 'border-light-primary text-light-primary' : 'border-transparent text-light-on-surface-variant'}`}
          >
            <Icon className="w-4 h-4" /> {label} <span className="text-light-outline">({rows.filter((r) => r.kind === key).length})</span>
          </button>
        ))}
      </div>
      <p className="text-body-sm text-light-on-surface-variant -mt-2">{meta[3]}</p>

      {extra.length > 0 && canWrite && (
        <div className="p-3 rounded-lg border border-dashed border-light-outline-variant text-body-sm flex flex-wrap items-center gap-2">
          <span className="text-light-on-surface-variant">Used on items but not in this list:</span>
          {extra.map((u) => (
            <button key={u.name} type="button" onClick={() => addUnlisted(u)} className="px-2 py-0.5 rounded-full bg-light-primary-container text-light-primary text-label-sm">+ {u.name}</button>
          ))}
        </div>
      )}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <table className="w-full text-body-sm">
          <thead className="bg-light-surface-container text-left text-label-md">
            <tr>
              <th className="px-4 py-2.5">Name</th>
              {tab === 'UNIT' && <th className="px-4 py-2.5">UQC</th>}
              <th className="px-4 py-2.5">Description</th>
              <th className="px-4 py-2.5 text-right">Items</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} className="border-t border-light-outline-variant">
                <td className="px-4 py-2.5 font-medium">{r.name}</td>
                {tab === 'UNIT' && <td className="px-4 py-2.5 font-mono">{r.code || '—'}</td>}
                <td className="px-4 py-2.5 text-light-on-surface-variant">{r.description || '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{Number(r.item_count || 0)}</td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                  {canWrite && (
                    <button type="button" onClick={() => open(r)} className="p-1.5 rounded border border-light-outline-variant mr-1.5" aria-label={`Edit ${r.name}`}>
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {can('records.delete') && (
                    <button type="button" onClick={() => remove(r)} className="p-1.5 rounded border border-light-outline-variant text-light-error" aria-label={`Delete ${r.name}`}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-light-on-surface-variant">Nothing here yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(edit)}
        title={`${edit?.id ? 'Edit' : 'Add'} ${meta[1].replace(/s$/, '').toLowerCase()}`}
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
            <span className="font-label text-label-md">Name *</span>
            <input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
          </label>
          {tab === 'UNIT' && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">GST UQC code</span>
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="NOS, KGS, LTR, MTR, BOX…" className={`${inputCls} font-mono`} />
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Description</span>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
          </label>
        </div>
      </Modal>
    </div>
  );
}
