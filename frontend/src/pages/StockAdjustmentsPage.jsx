import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Ban, ClipboardList, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { useBranches } from '../utils/branches.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container';
const MODES = [
  ['REMOVE', 'Remove (−)'],
  ['ADD', 'Add (+)'],
  ['SET', 'Set to (count)'],
];

const blank = () => ({ itemId: '', mode: 'REMOVE', qty: '' });

export function StockAdjustmentsPage() {
  const { can } = useAuth();
  const canWrite = can('items.write');
  const [rows, setRows] = useState([]);
  const [items, setItems] = useState([]);
  const [reasons, setReasons] = useState([]);
  const [reasonFilter, setReasonFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [form, setForm] = useState({ date: new Date().toISOString().slice(0, 10), reason: 'Damaged', notes: '' });
  const [lines, setLines] = useState([blank()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // With several branches an adjustment counts the stock of the branch picked in the header (else the head office).
  const { multiBranch, activeBranch, defaultBranch } = useBranches();
  const [branchStock, setBranchStock] = useState(null);
  const adjBranch = activeBranch || defaultBranch;

  const load = () => {
    const p = new URLSearchParams();
    if (reasonFilter) p.set('reason', reasonFilter);
    apiRequest(`/inventory/adjustments?${p}`).then((d) => setRows(d.adjustments || [])).catch((e) => setError(e.message));
  };
  const loadItems = () => {
    apiRequest('/items?type=GOODS').then((d) => setItems(d.items || [])).catch(loadError);
    apiRequest('/inventory/stock-by-branch').then(setBranchStock).catch(() => setBranchStock(null));
  };
  const stockHere = (it) => {
    if (!it) return 0;
    if (!multiBranch || !branchStock || !adjBranch) return Number(it.stock_qty || 0);
    const row = branchStock.items.find((x) => String(x.id) === String(it.id));
    return Number(row?.byBranch?.[adjBranch.id] ?? it.stock_qty ?? 0);
  };

  useEffect(() => {
    apiRequest('/inventory/adjustments/reasons').then((d) => setReasons(d.reasons || [])).catch(() => {});
    loadItems();
  }, []);
  useEffect(load, [reasonFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const itemOf = (id) => items.find((x) => String(x.id) === String(id));
  const after = (l) => {
    const it = itemOf(l.itemId);
    if (!it || l.qty === '') return null;
    const before = stockHere(it);
    const q = Number(l.qty);
    return l.mode === 'SET' ? q : l.mode === 'ADD' ? before + q : before - q;
  };

  const openNew = () => {
    setError('');
    setForm({ date: new Date().toISOString().slice(0, 10), reason: reasons[1] || 'Damaged', notes: '' });
    setLines([blank()]);
    setOpen(true);
  };

  const save = async () => {
    setError('');
    const bad = lines.find((l) => l.itemId && after(l) !== null && after(l) < 0);
    if (bad) return setError(`${itemOf(bad.itemId).name}: not enough stock to remove ${bad.qty}.`);
    setBusy(true);
    try {
      await apiRequest('/inventory/adjustments', { method: 'POST', body: { ...form, lines: lines.filter((l) => l.itemId && l.qty !== '') } });
      setOpen(false);
      load();
      loadItems();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelAdj = async (a) => {
    if (!await confirmAction(`Reverse ${a.adj_number}? Each item's quantity is changed back by the same amount.`)) return;
    try {
      await apiRequest(`/inventory/adjustments/${a.id}/cancel`, { method: 'POST' });
      setView(null);
      load();
      loadItems();
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-sm">Stock Adjustments</h1>
          <p className="text-body-sm text-light-on-surface-variant">Correct stock for damage, expiry, theft, internal use or a physical count — every change keeps a reason and a trail.</p>
        </div>
        {canWrite && (
          <button type="button" onClick={openNew} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
            <Plus className="w-4 h-4" /> New Adjustment
          </button>
        )}
      </div>

      <div className="flex gap-2">
        <select value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)} className={`${inputCls} max-w-xs`} aria-label="Reason filter">
          <option value="">All reasons</option>
          {reasons.map((r) => <option key={r}>{r}</option>)}
        </select>
      </div>
      {error && !open && <div className="text-body-sm text-light-error">{error}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <table className="w-full text-body-sm">
          <thead className="bg-light-surface-container text-left text-label-md">
            <tr>
              <th className="px-4 py-2.5">Adjustment #</th>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Reason</th>
              <th className="px-4 py-2.5">Items</th>
              <th className="px-4 py-2.5 text-right">Value impact</th>
              <th className="px-4 py-2.5">By</th>
              <th className="px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-t border-light-outline-variant hover:bg-light-surface-container-low cursor-pointer" onClick={() => apiRequest(`/inventory/adjustments/${a.id}`).then(setView)}>
                <td className="px-4 py-2.5 font-medium text-light-primary">{a.adj_number}</td>
                <td className="px-4 py-2.5">{formatDate(a.adj_date)}</td>
                <td className="px-4 py-2.5">{a.reason}</td>
                <td className="px-4 py-2.5 max-w-[280px] truncate" title={a.item_names}>{a.item_names}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${Number(a.total_value) < 0 ? 'text-light-error' : ''}`}>{formatINR(a.total_value)}</td>
                <td className="px-4 py-2.5">{a.created_by_name || '—'}</td>
                <td className="px-4 py-2.5"><Badge variant={a.status === 'POSTED' ? 'success' : 'neutral'}>{a.status === 'POSTED' ? 'Posted' : 'Reversed'}</Badge></td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-light-on-surface-variant">
                  <ClipboardList className="w-6 h-6 mx-auto mb-2 text-light-outline" />
                  No adjustments yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={open}
        title="New stock adjustment"
        width="max-w-3xl"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btn}>Cancel</button>
            <button type="button" disabled={busy} onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-60">{busy ? 'Saving…' : 'Post adjustment'}</button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <div className="p-2.5 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
          {multiBranch && adjBranch && (
            <div className="text-body-sm p-2.5 rounded-md bg-light-surface-container">
              Adjusting stock at <b>{adjBranch.name}</b>. Switch branch in the header to adjust another branch.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Date</span>
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Reason *</span>
              <select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls}>
                {reasons.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Notes</span>
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} placeholder="e.g. Water damage in godown" />
            </label>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-body-sm">
            <thead className="text-left text-label-md text-light-on-surface-variant">
              <tr>
                <th className="py-1.5 pr-2 min-w-[180px]">Item</th>
                <th className="py-1.5 pr-2 w-24 text-right">In stock</th>
                <th className="py-1.5 pr-2 w-36">Action</th>
                <th className="py-1.5 pr-2 w-24">Qty</th>
                <th className="py-1.5 pr-2 w-24 text-right">After</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const it = itemOf(l.itemId);
                const a = after(l);
                return (
                  <tr key={i} className="border-t border-light-outline-variant">
                    <td className="py-1.5 pr-2">
                      <select value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value })} className={inputCls}>
                        <option value="">Select item…</option>
                        {items.map((x) => <option key={x.id} value={x.id}>{x.name}{x.sku ? ` (${x.sku})` : ''}</option>)}
                      </select>
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{it ? `${stockHere(it)} ${it.unit}` : '—'}</td>
                    <td className="py-1.5 pr-2">
                      <select value={l.mode} onChange={(e) => setLine(i, { mode: e.target.value })} className={inputCls}>
                        {MODES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                      </select>
                    </td>
                    <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className={inputCls} /></td>
                    <td className={`py-1.5 pr-2 text-right tabular-nums ${a !== null && a < 0 ? 'text-light-error font-semibold' : ''}`}>{a === null ? '—' : a}</td>
                    <td>
                      <button type="button" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls))} className="p-1.5 rounded hover:bg-light-surface-container" aria-label="Remove line">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <button type="button" onClick={() => setLines((ls) => [...ls, blank()])} className="self-start text-label-md text-light-primary">+ Add item</button>
        </div>
      </Modal>

      <Modal
        open={Boolean(view)}
        title={view ? `Adjustment ${view.adjustment.adj_number}` : ''}
        width="max-w-2xl"
        onClose={() => setView(null)}
        footer={view && view.adjustment.status === 'POSTED' && canWrite ? (
          <button type="button" onClick={() => cancelAdj(view.adjustment)} className={`${btn} text-light-error`}><Ban className="w-4 h-4" /> Reverse adjustment</button>
        ) : null}
      >
        {view && (
          <div className="flex flex-col gap-3 text-body-sm">
            <div className="grid grid-cols-2 gap-2">
              <span>Date: {formatDate(view.adjustment.adj_date)}</span>
              <span>Reason: <b>{view.adjustment.reason}</b></span>
              {view.adjustment.notes && <span className="col-span-2 text-light-on-surface-variant">{view.adjustment.notes}</span>}
            </div>
            <table className="w-full">
              <thead className="text-left text-label-md text-light-on-surface-variant">
                <tr><th className="py-1">Item</th><th className="py-1 text-right">Before</th><th className="py-1 text-right">Change</th><th className="py-1 text-right">After</th><th className="py-1 text-right">Value</th></tr>
              </thead>
              <tbody>
                {view.items.map((it) => (
                  <tr key={it.id} className="border-t border-light-outline-variant">
                    <td className="py-1">{it.item_name}</td>
                    <td className="py-1 text-right">{Number(it.qty_before)}</td>
                    <td className={`py-1 text-right ${Number(it.qty_change) < 0 ? 'text-light-error' : 'text-success'}`}>{Number(it.qty_change) > 0 ? '+' : ''}{Number(it.qty_change)}</td>
                    <td className="py-1 text-right">{Number(it.qty_after)} {it.unit}</td>
                    <td className="py-1 text-right">{formatINR(it.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
