import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Ban, PackageCheck, Plus, Printer, Send, Trash2, Truck, Warehouse } from 'lucide-react';
import { apiRequest, getActiveBranchId } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useBranches } from '../utils/branches.js';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { confirmAction, loadError, toast } from '../components/ui/feedback.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container disabled:opacity-60';
const primary = 'inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-60';

const STATUS = {
  DRAFT: ['Draft', 'neutral'],
  IN_TRANSIT: ['In transit', 'warning'],
  RECEIVED: ['Received', 'success'],
  CANCELLED: ['Cancelled', 'error'],
};
const KIND = { CHALLAN: 'Delivery challan', TRANSFER_INVOICE: 'Branch transfer invoice' };
const qty = (v) => Number(Number(v || 0).toFixed(3));
const blankLine = () => ({ itemId: '', qty: '', rate: '' });
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Items → Stock Transfers: move goods between branches (draft → in transit → received)
 * and see how much of each item every branch holds.
 */
export function StockTransfersPage() {
  const { can } = useAuth();
  const canWrite = can('items.write');
  const { activeBranch } = useBranches();
  // Every active branch of the company: goods may go to a branch the sender doesn't manage.
  const [allBranches, setAllBranches] = useState(null);
  useEffect(() => {
    apiRequest('/stock-transfers/branches').then((d) => setAllBranches(d.branches || [])).catch(() => setAllBranches([]));
  }, []);
  const branches = allBranches || [];
  const activeBranches = branches;
  const defaultBranch = branches.find((b) => Number(b.is_default)) || null;
  const [tab, setTab] = useState('transfers');
  const [rows, setRows] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [stock, setStock] = useState({ branches: [], items: [] });
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [form, setForm] = useState({ fromBranchId: '', toBranchId: '', date: today(), vehicleNo: '', notes: '' });
  const [lines, setLines] = useState([blankLine()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mine = useMemo(() => branches.filter((b) => b.canSend), [branches]);

  const load = () => {
    const p = new URLSearchParams();
    if (statusFilter) p.set('status', statusFilter);
    apiRequest(`/stock-transfers?${p}`).then((d) => setRows(d.transfers || [])).catch(loadError);
  };
  const loadStock = () => {
    const p = new URLSearchParams();
    if (search.trim()) p.set('search', search.trim());
    apiRequest(`/inventory/stock-by-branch?${p}`).then(setStock).catch(loadError);
  };
  useEffect(load, [statusFilter, getActiveBranchId()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(loadStock, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [search, getActiveBranchId()]); // eslint-disable-line react-hooks/exhaustive-deps

  const stockOf = (itemId, branchId) => {
    const it = stock.items.find((x) => String(x.id) === String(itemId));
    if (!it || !branchId) return null;
    const v = it.byBranch?.[branchId];
    return v === undefined ? null : v;
  };
  const itemOf = (id) => stock.items.find((x) => String(x.id) === String(id));

  const openNew = () => {
    setError('');
    const from = (activeBranch && mine.some((b) => String(b.id) === String(activeBranch.id)) ? activeBranch.id : null) || (defaultBranch?.canSend ? defaultBranch.id : mine[0]?.id) || '';
    const to = activeBranches.find((b) => String(b.id) !== String(from))?.id || '';
    setForm({ fromBranchId: String(from), toBranchId: String(to), date: today(), vehicleNo: '', notes: '' });
    setLines([blankLine()]);
    if (!stock.items.length) loadStock();
    setOpen(true);
  };

  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const save = async (dispatch) => {
    setError('');
    const clean = lines.filter((l) => l.itemId && Number(l.qty) > 0);
    if (!form.fromBranchId || !form.toBranchId) return setError('Pick both branches.');
    if (form.fromBranchId === form.toBranchId) return setError('The sending and receiving branch must be different.');
    if (!clean.length) return setError('Add at least one item with a quantity.');
    if (dispatch) {
      const short = clean.find((l) => {
        const have = stockOf(l.itemId, form.fromBranchId);
        return have !== null && Number(l.qty) > have + 0.0005;
      });
      if (short) return setError(`${itemOf(short.itemId)?.name}: only ${stockOf(short.itemId, form.fromBranchId)} at the sending branch.`);
    }
    setBusy(true);
    try {
      const doc = await apiRequest('/stock-transfers', {
        method: 'POST',
        body: { ...form, dispatch, lines: clean.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), rate: l.rate === '' ? null : Number(l.rate) })) },
      });
      setOpen(false);
      toast.success(dispatch ? `${doc.transfer.transfer_number} dispatched` : `${doc.transfer.transfer_number} saved as draft`);
      load();
      loadStock();
      setView(doc);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const act = async (t, action, question) => {
    if (question && !(await confirmAction(question))) return;
    try {
      if (action === 'delete') {
        await apiRequest(`/stock-transfers/${t.id}`, { method: 'DELETE' });
        setView(null);
      } else {
        const doc = await apiRequest(`/stock-transfers/${t.id}/${action}`, { method: 'POST' });
        setView(doc);
      }
      load();
      loadStock();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const open1 = (id) => apiRequest(`/stock-transfers/${id}`).then(setView).catch((e) => toast.error(e.message));

  const fromBranch = branches.find((b) => String(b.id) === String(form.fromBranchId));
  const toBranch = branches.find((b) => String(b.id) === String(form.toBranchId));
  const gstinOf = (b) => (b?.gstin || '').toUpperCase();
  const willBeInvoice = fromBranch && toBranch && gstinOf(fromBranch) && gstinOf(toBranch) && gstinOf(fromBranch) !== gstinOf(toBranch);

  if (allBranches && allBranches.length < 2) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-headline text-headline-sm">Stock Transfers</h1>
        <div className="p-6 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-body-md">
          <Warehouse className="w-6 h-6 mb-2 text-light-outline" />
          Stock transfers move goods between branches. Add a second branch in <b>Settings → Branches</b> to start.
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-sm">Stock Transfers</h1>
          <p className="text-body-sm text-light-on-surface-variant">
            Move goods between branches. Stock leaves the sender when dispatched and reaches the receiver when they mark it received.
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={openNew} className={primary}>
            <Plus className="w-4 h-4" /> New Transfer
          </button>
        )}
      </div>

      <div className="flex gap-1 border-b border-light-outline-variant">
        {[
          ['transfers', 'Transfers'],
          ['stock', 'Stock by branch'],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 h-10 text-label-lg border-b-2 -mb-px ${tab === k ? 'border-light-primary text-light-primary' : 'border-transparent text-light-on-surface-variant'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'transfers' && (
        <>
          <div className="flex gap-2">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputCls} max-w-xs`} aria-label="Status filter">
              <option value="">All statuses</option>
              {Object.entries(STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
            <table className="w-full text-body-sm">
              <thead className="bg-light-surface-container text-left text-label-md">
                <tr>
                  <th className="px-4 py-2.5">Transfer #</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">From → To</th>
                  <th className="px-4 py-2.5">Document</th>
                  <th className="px-4 py-2.5 text-right">Items</th>
                  <th className="px-4 py-2.5 text-right">Value</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className="border-t border-light-outline-variant hover:bg-light-surface-container-low cursor-pointer" onClick={() => open1(t.id)}>
                    <td className="px-4 py-2.5 font-medium text-light-primary">{t.transfer_number}</td>
                    <td className="px-4 py-2.5">{formatDate(t.transfer_date)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{t.from_branch_name} <ArrowRight className="inline w-3.5 h-3.5 mx-1" /> {t.to_branch_name}</td>
                    <td className="px-4 py-2.5">{KIND[t.doc_kind]}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{t.line_count} · {qty(t.total_qty)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatINR(t.grand_total)}</td>
                    <td className="px-4 py-2.5"><Badge variant={STATUS[t.status][1]}>{STATUS[t.status][0]}</Badge></td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-light-on-surface-variant">
                      <Truck className="w-6 h-6 mx-auto mb-2 text-light-outline" />
                      No transfers yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'stock' && (
        <>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item or SKU…" className={`${inputCls} max-w-sm`} aria-label="Search items" />
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
            <table className="w-full text-body-sm">
              <thead className="bg-light-surface-container text-left text-label-md">
                <tr>
                  <th className="px-4 py-2.5">Item</th>
                  {stock.branches.map((b) => <th key={b.id} className="px-4 py-2.5 text-right whitespace-nowrap">{b.name}</th>)}
                  <th className="px-4 py-2.5 text-right">In transit</th>
                  <th className="px-4 py-2.5 text-right">Company total</th>
                </tr>
              </thead>
              <tbody>
                {stock.items.map((it) => (
                  <tr key={it.id} className="border-t border-light-outline-variant">
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{it.name}</div>
                      {it.sku && <div className="text-label-sm text-light-on-surface-variant">{it.sku}</div>}
                    </td>
                    {stock.branches.map((b) => {
                      const v = it.byBranch[b.id] ?? 0;
                      return (
                        <td key={b.id} className={`px-4 py-2.5 text-right tabular-nums ${v < 0 ? 'text-light-error font-semibold' : v <= it.lowStockAlert ? 'text-amber-600' : ''}`}>
                          {qty(v)}
                        </td>
                      );
                    })}
                    <td className="px-4 py-2.5 text-right tabular-nums text-light-on-surface-variant">{it.inTransit ? qty(it.inTransit) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums font-medium">{qty(it.total)} {it.unit}</td>
                  </tr>
                ))}
                {!stock.items.length && (
                  <tr><td colSpan={stock.branches.length + 3} className="px-4 py-10 text-center text-light-on-surface-variant">No goods items.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-label-sm text-light-on-surface-variant">
            The head office holds whatever is not at another branch or on the road. Amber = at or below the item's low-stock alert.
          </p>
        </>
      )}

      <Modal
        open={open}
        title="New stock transfer"
        width="max-w-3xl"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btn}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => save(false)} className={btn}>Save draft</button>
            <button type="button" disabled={busy} onClick={() => save(true)} className={primary}><Send className="w-4 h-4" /> {busy ? 'Saving…' : 'Dispatch now'}</button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <div className="p-2.5 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">From branch *</span>
              <select value={form.fromBranchId} onChange={(e) => setForm({ ...form, fromBranchId: e.target.value })} className={inputCls}>
                <option value="">Select…</option>
                {mine.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">To branch *</span>
              <select value={form.toBranchId} onChange={(e) => setForm({ ...form, toBranchId: e.target.value })} className={inputCls}>
                <option value="">Select…</option>
                {activeBranches.filter((b) => String(b.id) !== String(form.fromBranchId)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Date</span>
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Vehicle no.</span>
              <input value={form.vehicleNo} onChange={(e) => setForm({ ...form, vehicleNo: e.target.value })} className={inputCls} placeholder="e.g. MH12AB1234" />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Notes</span>
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
            </label>
          </div>
          {fromBranch && toBranch && (
            <div className="text-body-sm p-2.5 rounded-md bg-light-surface-container">
              {willBeInvoice
                ? <>Different GSTINs ({gstinOf(fromBranch)} → {gstinOf(toBranch)}): this is a <b>branch transfer invoice</b> with GST, valued at the rate below (purchase price by default).</>
                : <>Same GST registration: this goes as a <b>delivery challan</b> (no GST).</>}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-body-sm">
              <thead className="text-left text-label-md text-light-on-surface-variant">
                <tr>
                  <th className="py-1.5 pr-2 min-w-[200px]">Item</th>
                  <th className="py-1.5 pr-2 w-28 text-right">At sender</th>
                  <th className="py-1.5 pr-2 w-24">Qty</th>
                  <th className="py-1.5 pr-2 w-28">Rate (₹)</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const it = itemOf(l.itemId);
                  const have = stockOf(l.itemId, form.fromBranchId);
                  const short = have !== null && l.qty !== '' && Number(l.qty) > have + 0.0005;
                  return (
                    <tr key={i} className="border-t border-light-outline-variant">
                      <td className="py-1.5 pr-2">
                        <select value={l.itemId} onChange={(e) => setLine(i, { itemId: e.target.value })} className={inputCls}>
                          <option value="">Select item…</option>
                          {stock.items.map((x) => <option key={x.id} value={x.id}>{x.name}{x.sku ? ` (${x.sku})` : ''}</option>)}
                        </select>
                      </td>
                      <td className={`py-1.5 pr-2 text-right tabular-nums ${short ? 'text-light-error font-semibold' : ''}`}>{it && have !== null ? `${qty(have)} ${it.unit}` : '—'}</td>
                      <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className={inputCls} /></td>
                      <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.rate} placeholder={it ? String(it.purchasePrice) : ''} onChange={(e) => setLine(i, { rate: e.target.value })} className={inputCls} /></td>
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
          <button type="button" onClick={() => setLines((ls) => [...ls, blankLine()])} className="self-start text-label-md text-light-primary">+ Add item</button>
        </div>
      </Modal>

      <Modal
        open={Boolean(view)}
        title={view ? `${KIND[view.transfer.doc_kind]} ${view.transfer.transfer_number}` : ''}
        width="max-w-3xl"
        onClose={() => setView(null)}
        footer={view && (
          <>
            <button type="button" onClick={() => printTransfer(view)} className={btn}><Printer className="w-4 h-4" /> Print</button>
            {can('records.delete') && view.transfer.status === 'DRAFT' && (
              <button type="button" onClick={() => act(view.transfer, 'delete', `Delete draft ${view.transfer.transfer_number}?`)} className={`${btn} text-light-error`}><Trash2 className="w-4 h-4" /> Delete</button>
            )}
            {canWrite && view.transfer.status === 'DRAFT' && (
                <button type="button" onClick={() => act(view.transfer, 'dispatch')} className={primary}><Send className="w-4 h-4" /> Dispatch</button>
            )}
            {canWrite && view.transfer.status === 'IN_TRANSIT' && (
              <>
                <button type="button" onClick={() => act(view.transfer, 'cancel', `Cancel ${view.transfer.transfer_number}? The goods go back into ${view.transfer.from_branch_name}'s stock.`)} className={`${btn} text-light-error`}><Ban className="w-4 h-4" /> Cancel</button>
                <button type="button" onClick={() => act(view.transfer, 'receive', `Mark ${view.transfer.transfer_number} as received at ${view.transfer.to_branch_name}?`)} className={primary}><PackageCheck className="w-4 h-4" /> Mark received</button>
              </>
            )}
          </>
        )}
      >
        {view && <TransferBody doc={view} />}
      </Modal>
    </div>
  );
}

function TransferBody({ doc }) {
  const t = doc.transfer;
  const taxed = t.doc_kind === 'TRANSFER_INVOICE';
  return (
    <div className="flex flex-col gap-3 text-body-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={STATUS[t.status][1]}>{STATUS[t.status][0]}</Badge>
        <span>{formatDate(t.transfer_date)}</span>
        {t.vehicle_no && <span>· Vehicle {t.vehicle_no}</span>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-2.5 rounded-md bg-light-surface-container">
          <div className="text-label-sm text-light-on-surface-variant">From</div>
          <div className="font-medium">{t.from_branch_name}</div>
          {t.from_gstin && <div className="text-label-sm">GSTIN {t.from_gstin}</div>}
        </div>
        <div className="p-2.5 rounded-md bg-light-surface-container">
          <div className="text-label-sm text-light-on-surface-variant">To</div>
          <div className="font-medium">{t.to_branch_name}</div>
          {t.to_gstin && <div className="text-label-sm">GSTIN {t.to_gstin}</div>}
        </div>
      </div>
      <table className="w-full">
        <thead className="text-left text-label-md text-light-on-surface-variant">
          <tr>
            <th className="py-1">Item</th><th className="py-1">HSN</th><th className="py-1 text-right">Qty</th><th className="py-1 text-right">Rate</th>
            <th className="py-1 text-right">Value</th>{taxed && <th className="py-1 text-right">GST</th>}{taxed && <th className="py-1 text-right">Total</th>}
          </tr>
        </thead>
        <tbody>
          {doc.items.map((it) => (
            <tr key={it.id} className="border-t border-light-outline-variant">
              <td className="py-1">{it.item_name}</td>
              <td className="py-1">{it.hsn_sac || '—'}</td>
              <td className="py-1 text-right tabular-nums">{qty(it.qty)} {it.unit}</td>
              <td className="py-1 text-right tabular-nums">{formatINR(it.rate)}</td>
              <td className="py-1 text-right tabular-nums">{formatINR(it.taxable_amount)}</td>
              {taxed && <td className="py-1 text-right tabular-nums">{Number(it.gst_rate)}% · {formatINR(Number(it.cgst_amount) + Number(it.sgst_amount) + Number(it.igst_amount))}</td>}
              {taxed && <td className="py-1 text-right tabular-nums">{formatINR(it.line_total)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="self-end text-right">
        <div>Value: <b>{formatINR(t.taxable_total)}</b></div>
        {taxed && Number(t.igst_total) > 0 && <div>IGST: {formatINR(t.igst_total)}</div>}
        {taxed && Number(t.cgst_total) > 0 && <div>CGST: {formatINR(t.cgst_total)} · SGST: {formatINR(t.sgst_total)}</div>}
        {taxed && <div className="text-title-sm">Total: {formatINR(t.grand_total)}</div>}
      </div>
      {t.notes && <div className="text-light-on-surface-variant">{t.notes}</div>}
      <div className="text-label-sm text-light-on-surface-variant">
        Created by {t.created_by_name || '—'}
        {t.dispatched_at && <> · dispatched {formatDate(t.dispatched_at)} by {t.dispatched_by_name || '—'}</>}
        {t.received_at && <> · received {formatDate(t.received_at)} by {t.received_by_name || '—'}</>}
      </div>
    </div>
  );
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** Prints the challan / transfer invoice in a new window. */
function printTransfer(doc) {
  const t = doc.transfer;
  const taxed = t.doc_kind === 'TRANSFER_INVOICE';
  const c = doc.company || {};
  const addr = (b) => [b?.address, b?.city, b?.pincode, b?.state_name].filter(Boolean).map(esc).join(', ');
  const rows = doc.items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.item_name)}</td><td>${esc(it.hsn_sac || '')}</td><td class="r">${qty(it.qty)} ${esc(it.unit || '')}</td><td class="r">${formatINR(it.rate)}</td><td class="r">${formatINR(it.taxable_amount)}</td>${taxed ? `<td class="r">${Number(it.gst_rate)}%</td><td class="r">${formatINR(it.line_total)}</td>` : ''}</tr>`).join('');
  const html = `<!DOCTYPE html><html><head><title>${esc(t.transfer_number)}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:12px}
    th,td{border:1px solid #999;padding:5px 6px;text-align:left}th{background:#f1f5f9}.r{text-align:right}.grid{display:flex;gap:12px;margin-top:12px}.box{flex:1;border:1px solid #999;padding:8px}
    .muted{color:#555}.tot{margin-top:10px;text-align:right}.sign{margin-top:48px;display:flex;justify-content:space-between}
  </style></head><body>
    <h1>${esc(KIND[t.doc_kind]).toUpperCase()}</h1>
    <div class="muted">${esc(c.legal_name || '')} · No. <b>${esc(t.transfer_number)}</b> · Date ${formatDate(t.transfer_date)}${t.vehicle_no ? ` · Vehicle ${esc(t.vehicle_no)}` : ''}</div>
    <div class="grid">
      <div class="box"><b>From:</b> ${esc(t.from_branch_name)}<br/>${addr(doc.fromBranch)}${t.from_gstin ? `<br/>GSTIN: ${esc(t.from_gstin)}` : ''}</div>
      <div class="box"><b>To:</b> ${esc(t.to_branch_name)}<br/>${addr(doc.toBranch)}${t.to_gstin ? `<br/>GSTIN: ${esc(t.to_gstin)}` : ''}</div>
    </div>
    <table><thead><tr><th>#</th><th>Item</th><th>HSN</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Value</th>${taxed ? '<th class="r">GST</th><th class="r">Total</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>
    <div class="tot">Value: <b>${formatINR(t.taxable_total)}</b>${taxed ? `<br/>${Number(t.igst_total) > 0 ? `IGST ${formatINR(t.igst_total)}` : `CGST ${formatINR(t.cgst_total)} · SGST ${formatINR(t.sgst_total)}`}<br/><b>Total ${formatINR(t.grand_total)}</b>` : ''}</div>
    ${taxed ? '' : '<p class="muted">Goods moved between branches of the same business under one GST registration — not a sale.</p>'}
    ${t.notes ? `<p>${esc(t.notes)}</p>` : ''}
    <div class="sign"><span>Dispatched by</span><span>Received by</span></div>
    <script>window.onload=()=>window.print()</script>
  </body></html>`;
  const w = window.open('', '_blank');
  if (!w) return toast.error('Allow pop-ups to print.');
  w.document.write(html);
  w.document.close();
}
