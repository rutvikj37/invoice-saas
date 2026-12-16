import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { useSearchParams } from 'react-router-dom';
import { Ban, Plus, Search, Trash2, Undo2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container';
const REASONS = ['Damaged goods', 'Wrong item supplied', 'Quality issue', 'Excess quantity', 'Expired', 'Other'];

const blankLine = () => ({ itemId: '', itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, gstRate: 18, maxQty: null });

export function PurchaseReturnsPage() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [vendors, setVendors] = useState([]);
  const [items, setItems] = useState([]);
  const [bills, setBills] = useState([]);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [form, setForm] = useState({ vendorId: '', billId: '', returnDate: new Date().toISOString().slice(0, 10), reason: REASONS[0], notes: '' });
  const [lines, setLines] = useState([blankLine()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    const p = new URLSearchParams();
    if (search.trim()) p.set('search', search.trim());
    apiRequest(`/purchase-returns?${p}`).then((d) => setRows(d.returns || [])).catch((e) => setError(e.message));
  };

  useEffect(() => {
    load();
    apiRequest('/parties?type=VENDOR').then((d) => setVendors(d.parties || [])).catch(loadError);
    apiRequest('/items?type=GOODS').then((d) => setItems(d.items || [])).catch(loadError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bills of the chosen vendor, to return against.
  useEffect(() => {
    if (!form.vendorId) {
      setBills([]);
      return;
    }
    apiRequest('/purchases/bills?status=APPROVED')
      .then((d) => setBills((d.bills || []).filter((b) => String(b.vendor_id) === String(form.vendorId))))
      .catch(() => setBills([]));
  }, [form.vendorId]);

  const startFromBill = async (billId) => {
    const d = await apiRequest(`/purchases/bills/${billId}`);
    const prior = await apiRequest(`/purchase-returns?billId=${billId}`);
    const returned = {};
    for (const r of (prior.returns || []).filter((x) => x.status === 'APPROVED')) {
      const det = await apiRequest(`/purchase-returns/${r.id}`);
      for (const it of det.items) if (it.item_id) returned[it.item_id] = (returned[it.item_id] || 0) + Number(it.qty);
    }
    setForm((f) => ({ ...f, vendorId: String(d.bill.vendor_id), billId: String(billId) }));
    setLines(
      d.items.map((it) => {
        const left = Math.max(0, Number(it.qty) - (returned[it.item_id] || 0));
        return {
          itemId: it.item_id || '',
          itemName: it.item_name,
          hsnSac: it.hsn_sac || '',
          qty: left,
          unit: it.unit || 'Nos',
          rate: Number(it.rate),
          gstRate: Number(it.gst_rate),
          maxQty: it.item_id ? left : null,
        };
      })
    );
  };

  const openNew = async (billId = null) => {
    setError('');
    setForm({ vendorId: '', billId: '', returnDate: new Date().toISOString().slice(0, 10), reason: REASONS[0], notes: '' });
    setLines([blankLine()]);
    setOpen(true);
    if (billId) await startFromBill(billId).catch((e) => setError(e.message));
  };

  // Deep link from a purchase bill: /purchases/returns?billId=12
  useEffect(() => {
    const billId = searchParams.get('billId');
    if (billId && can('purchases.write')) {
      openNew(billId);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totals = useMemo(() => {
    let taxable = 0;
    let tax = 0;
    for (const l of lines) {
      const t = Number(l.qty || 0) * Number(l.rate || 0);
      taxable += t;
      tax += (t * Number(l.gstRate || 0)) / 100;
    }
    return { taxable, tax, total: taxable + tax };
  }, [lines]);

  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pickItem = (i, id) => {
    const it = items.find((x) => String(x.id) === String(id));
    if (!it) return setLine(i, { itemId: '', itemName: '' });
    setLine(i, { itemId: it.id, itemName: it.name, hsnSac: it.hsn_sac || '', unit: it.unit || 'Nos', rate: Number(it.purchase_price || 0), gstRate: Number(it.gst_rate ?? 18) });
  };

  const save = async () => {
    setError('');
    if (!form.vendorId) return setError('Choose a vendor.');
    const over = lines.find((l) => l.maxQty !== null && Number(l.qty) > l.maxQty);
    if (over) return setError(`Only ${over.maxQty} of ${over.itemName} can be returned against this bill.`);
    setBusy(true);
    try {
      await apiRequest('/purchase-returns', {
        method: 'POST',
        body: {
          vendorId: Number(form.vendorId),
          billId: form.billId ? Number(form.billId) : null,
          returnDate: form.returnDate,
          reason: form.reason,
          notes: form.notes,
          items: lines.filter((l) => Number(l.qty) > 0),
        },
      });
      setOpen(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const openView = async (r) => {
    const d = await apiRequest(`/purchase-returns/${r.id}`);
    setView(d);
  };

  const cancelReturn = async (r) => {
    if (!await confirmAction(`Cancel ${r.return_number}? The goods are added back to stock and the bill balance is restored.`)) return;
    try {
      await apiRequest(`/purchase-returns/${r.id}/cancel`, { method: 'POST' });
      setView(null);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-sm">Purchase Returns</h1>
          <p className="text-body-sm text-light-on-surface-variant">Goods sent back to a supplier. Stock goes down and the amount owed on the bill is reduced.</p>
        </div>
        {can('purchases.write') && (
          <button type="button" onClick={() => openNew()} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
            <Plus className="w-4 h-4" /> New Purchase Return
          </button>
        )}
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-light-outline" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search return #, vendor, bill #" className={`${inputCls} pl-9`} />
        </div>
        <button type="button" onClick={load} className={btn}>Search</button>
      </div>
      {error && !open && <div className="text-body-sm text-light-error">{error}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
        <table className="w-full text-body-sm">
          <thead className="bg-light-surface-container text-left text-label-md">
            <tr>
              <th className="px-4 py-2.5">Return #</th>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Vendor</th>
              <th className="px-4 py-2.5">Against bill</th>
              <th className="px-4 py-2.5">Reason</th>
              <th className="px-4 py-2.5 text-right">Amount</th>
              <th className="px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-light-outline-variant hover:bg-light-surface-container-low cursor-pointer" onClick={() => openView(r)}>
                <td className="px-4 py-2.5 font-medium text-light-primary">{r.return_number}</td>
                <td className="px-4 py-2.5">{formatDate(r.return_date)}</td>
                <td className="px-4 py-2.5">{r.vendor_name}</td>
                <td className="px-4 py-2.5">{r.bill_number ? `${r.bill_number}${r.vendor_invoice_no ? ` (${r.vendor_invoice_no})` : ''}` : '—'}</td>
                <td className="px-4 py-2.5">{r.reason || '—'}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{formatINR(r.grand_total)}</td>
                <td className="px-4 py-2.5"><Badge variant={r.status === 'APPROVED' ? 'success' : 'neutral'}>{r.status === 'APPROVED' ? 'Returned' : 'Cancelled'}</Badge></td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-light-on-surface-variant">
                  <Undo2 className="w-6 h-6 mx-auto mb-2 text-light-outline" />
                  No purchase returns yet. Open a purchase bill and choose “Return goods”, or create one here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={open}
        title="New Purchase Return"
        width="max-w-4xl"
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={btn}>Cancel</button>
            <button type="button" disabled={busy} onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-60">
              {busy ? 'Saving…' : `Save return · ${formatINR(totals.total)}`}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <div className="p-2.5 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Vendor *</span>
              <select value={form.vendorId} onChange={(e) => { setForm({ ...form, vendorId: e.target.value, billId: '' }); setLines([blankLine()]); }} className={inputCls}>
                <option value="">Select vendor…</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Against bill</span>
              <select
                value={form.billId}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id) startFromBill(id).catch((er) => setError(er.message));
                  else {
                    setForm({ ...form, billId: '' });
                    setLines([blankLine()]);
                  }
                }}
                className={inputCls}
                disabled={!form.vendorId}
              >
                <option value="">— Not linked to a bill —</option>
                {bills.map((b) => (
                  <option key={b.id} value={b.id}>{b.bill_number} · {b.vendor_invoice_no} · {formatDate(b.bill_date)} · {formatINR(b.grand_total)}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Return date</span>
              <input type="date" value={form.returnDate} onChange={(e) => setForm({ ...form, returnDate: e.target.value })} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Reason</span>
              <select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputCls}>
                {REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Notes</span>
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} placeholder="e.g. Debit note sent by email" />
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-body-sm">
              <thead className="text-left text-label-md text-light-on-surface-variant">
                <tr>
                  <th className="py-1.5 pr-2 min-w-[200px]">Item</th>
                  <th className="py-1.5 pr-2 w-24">Qty</th>
                  <th className="py-1.5 pr-2 w-28">Rate</th>
                  <th className="py-1.5 pr-2 w-20">GST %</th>
                  <th className="py-1.5 pr-2 w-28 text-right">Amount</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-t border-light-outline-variant">
                    <td className="py-1.5 pr-2">
                      {form.billId ? (
                        <span className="font-medium">{l.itemName}</span>
                      ) : (
                        <select value={l.itemId} onChange={(e) => pickItem(i, e.target.value)} className={inputCls}>
                          <option value="">Select item…</option>
                          {items.map((it) => <option key={it.id} value={it.id}>{it.name} (stock {Number(it.stock_qty)})</option>)}
                        </select>
                      )}
                      {l.maxQty !== null && <span className="block text-[11px] text-light-outline">Up to {l.maxQty} {l.unit}</span>}
                    </td>
                    <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} className={inputCls} /></td>
                    <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} className={inputCls} /></td>
                    <td className="py-1.5 pr-2"><NumberInput min="0" step="any" value={l.gstRate} onChange={(e) => setLine(i, { gstRate: e.target.value })} className={inputCls} /></td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{formatINR(Number(l.qty || 0) * Number(l.rate || 0) * (1 + Number(l.gstRate || 0) / 100))}</td>
                    <td>
                      <button type="button" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls))} className="p-1.5 rounded hover:bg-light-surface-container" aria-label="Remove line">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!form.billId && (
              <button type="button" onClick={() => setLines((ls) => [...ls, blankLine()])} className="mt-2 text-label-md text-light-primary">+ Add item</button>
            )}
          </div>
          <div className="flex justify-end gap-6 text-body-sm">
            <span>Taxable {formatINR(totals.taxable)}</span>
            <span>GST {formatINR(totals.tax)}</span>
            <span className="font-semibold">Total {formatINR(totals.total)}</span>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(view)} title={view ? `Purchase Return ${view.purchaseReturn.return_number}` : ''} width="max-w-2xl" onClose={() => setView(null)}
        footer={view && view.purchaseReturn.status === 'APPROVED' && can('purchases.write') ? (
          <button type="button" onClick={() => cancelReturn(view.purchaseReturn)} className={`${btn} text-light-error`}><Ban className="w-4 h-4" /> Cancel return</button>
        ) : null}
      >
        {view && (
          <div className="flex flex-col gap-3 text-body-sm">
            <div className="grid grid-cols-2 gap-2">
              <span>Vendor: <b>{view.purchaseReturn.vendor_name}</b></span>
              <span>Date: {formatDate(view.purchaseReturn.return_date)}</span>
              <span>Against bill: {view.purchaseReturn.bill_number || '—'}</span>
              <span>Reason: {view.purchaseReturn.reason || '—'}</span>
            </div>
            <table className="w-full">
              <thead className="text-left text-label-md text-light-on-surface-variant">
                <tr><th className="py-1">Item</th><th className="py-1 text-right">Qty</th><th className="py-1 text-right">Rate</th><th className="py-1 text-right">GST</th><th className="py-1 text-right">Total</th></tr>
              </thead>
              <tbody>
                {view.items.map((it) => (
                  <tr key={it.id} className="border-t border-light-outline-variant">
                    <td className="py-1">{it.item_name}</td>
                    <td className="py-1 text-right">{Number(it.qty)} {it.unit}</td>
                    <td className="py-1 text-right">{formatINR(it.rate)}</td>
                    <td className="py-1 text-right">{Number(it.gst_rate)}%</td>
                    <td className="py-1 text-right">{formatINR(it.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right font-semibold">Total {formatINR(view.purchaseReturn.grand_total)}</div>
            {view.purchaseReturn.notes && <p className="text-light-on-surface-variant">{view.purchaseReturn.notes}</p>}
          </div>
        )}
      </Modal>
    </div>
  );
}
