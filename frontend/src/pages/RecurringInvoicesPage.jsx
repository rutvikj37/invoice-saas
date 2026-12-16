import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CalendarClock, Mail, Pause, Pencil, Play, Plus, Search, Trash2, Zap } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal, Toggle } from '../components/common/Modal.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const FREQUENCIES = [
  ['WEEKLY', 'Weekly'],
  ['MONTHLY', 'Monthly'],
  ['QUARTERLY', 'Quarterly'],
  ['HALF_YEARLY', 'Every 6 months'],
  ['YEARLY', 'Yearly'],
];
const freqLabel = (f) => FREQUENCIES.find(([v]) => v === f)?.[1] || f;
const today = () => new Date().toISOString().slice(0, 10);
const blankItem = () => ({ itemName: '', hsnSac: '', qty: 1, rate: 0, gstRate: 18, lineType: 'SERVICE' });
const emptyForm = () => ({ partyId: '', title: '', frequency: 'MONTHLY', nextRunDate: today(), endDate: '', autoSend: true, source: 'ITEMS', sourceInvoiceId: '', items: [blankItem()] });

const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';

export function RecurringInvoicesPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canManage = can('recurring.manage');
  const canDelete = can('records.delete');
  const [schedules, setSchedules] = useState([]);
  const [history, setHistory] = useState([]);
  const [parties, setParties] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | schedule
  const [form, setForm] = useState(emptyForm());
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [freqFilter, setFreqFilter] = useState('ALL');

  const load = () => {
    Promise.all([apiRequest('/sales/recurring'), apiRequest('/parties?type=CUSTOMER'), apiRequest('/sales?docType=SALES&status=FINALIZED')])
      .then(([r1, r2, r3]) => {
        setSchedules(r1.schedules || []);
        setHistory(r1.history || []);
        setParties(r2.parties || []);
        setInvoices(r3.invoices || []);
      })
      .catch(loadError);
  };

  useEffect(load, []);

  const customerInvoices = useMemo(() => invoices.filter((i) => String(i.party_id) === String(form.partyId)), [invoices, form.partyId]);

  const openNew = () => {
    setForm(emptyForm());
    setError('');
    setEditing('new');
  };

  const openEdit = (s) => {
    const payload = typeof s.template_payload_json === 'string' ? JSON.parse(s.template_payload_json || '{}') : s.template_payload_json || {};
    setForm({
      partyId: String(s.party_id),
      title: s.title,
      frequency: s.frequency,
      nextRunDate: String(s.next_run_date).slice(0, 10),
      endDate: s.end_date ? String(s.end_date).slice(0, 10) : '',
      autoSend: Boolean(s.auto_send),
      source: payload.sourceInvoiceId ? 'INVOICE' : 'ITEMS',
      sourceInvoiceId: payload.sourceInvoiceId ? String(payload.sourceInvoiceId) : '',
      items: payload.items?.length ? payload.items : [blankItem()],
    });
    setError('');
    setEditing(s);
  };

  const save = async () => {
    setError('');
    const missing = [];
    if (!form.partyId) missing.push('Customer');
    if (!String(form.title || '').trim()) missing.push('Schedule name');
    if (!form.nextRunDate) missing.push('Next invoice date');
    if (missing.length) {
      setError(`${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} required.`);
      return;
    }
    const body = {
      partyId: Number(form.partyId),
      title: form.title.trim(),
      frequency: form.frequency,
      nextRunDate: form.nextRunDate,
      endDate: form.endDate || null,
      autoSend: form.autoSend,
      ...(form.source === 'INVOICE' ? { sourceInvoiceId: Number(form.sourceInvoiceId) } : { items: form.items.filter((i) => i.itemName.trim()) }),
    };
    try {
      if (editing === 'new') await apiRequest('/sales/recurring', { method: 'POST', body });
      else await apiRequest(`/sales/recurring/${editing.id}`, { method: 'PUT', body });
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const act = async (id, fn) => {
    setBusyId(id);
    setNotice('');
    try {
      await fn();
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusyId(null);
      load();
    }
  };

  const runNow = (s) =>
    act(s.id, async () => {
      const res = await apiRequest(`/sales/recurring/${s.id}/run`, { method: 'POST' });
      navigate(`/sales/${res.invoiceId}`);
    });

  const updateItem = (idx, patch) => setForm((f) => ({ ...f, items: f.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));
  const due = schedules.filter((s) => s.is_active && String(s.next_run_date).slice(0, 10) <= today());
  const filteredSchedules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schedules.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.is_active) return false;
      if (statusFilter === 'PAUSED' && s.is_active) return false;
      if (freqFilter !== 'ALL' && s.frequency !== freqFilter) return false;
      if (q && ![s.title, s.party_name].some((v) => String(v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [schedules, search, statusFilter, freqFilter]);
  const listCtrl = useListControls(filteredSchedules, { defaultPageSize: 15 });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Recurring Invoices</h1>
          <p className="text-body-md text-light-on-surface-variant">
            Invoices are created automatically on each due date (checked hourly) and, when auto-send is on, emailed to the customer with the PDF attached.
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2">
            {due.length > 0 && (
              <button type="button" onClick={() => act('due', () => apiRequest('/sales/recurring/run-due', { method: 'POST' }))} className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">
                <Zap className="w-4 h-4" /> Generate {due.length} due now
              </button>
            )}
            <button type="button" onClick={openNew} className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Plus className="w-4 h-4" /> New schedule
            </button>
          </div>
        )}
      </div>

      {notice && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm" role="alert">{notice}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search schedule title or customer..." className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">Status: All</option>
          <option value="ACTIVE">Active</option>
          <option value="PAUSED">Paused / Ended</option>
        </select>
        <select value={freqFilter} onChange={(e) => setFreqFilter(e.target.value)} aria-label="Frequency" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">Frequency: All</option>
          {FREQUENCIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>

      <BulkActionBar
        control={listCtrl}
        entityLabel="recurring schedules"
        canDelete={canDelete}
        deleteOne={(id) => apiRequest(`/sales/recurring/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setNotice(`Deleted ${deleted.length}; ${failed.length} failed: ${failed[0].error}`);
          load();
        }}
      />

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                {canDelete && (
                  <th className="pl-4 pr-2 py-3 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all on page"
                      checked={listCtrl.allPageSelected}
                      onChange={listCtrl.togglePageAll}
                      className="rounded border-light-outline-variant"
                    />
                  </th>
                )}
                {['Schedule', 'Customer', 'Repeats', 'Next invoice', 'Last invoice', 'Amount', 'Status', ''].map((h) => (
                  <th key={h} className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {filteredSchedules.length === 0 ? (
                <tr>
                  <td colSpan={canDelete ? 9 : 8} className="px-4 py-10 text-center text-body-sm text-light-on-surface-variant">
                    <CalendarClock className="w-6 h-6 mx-auto mb-2 text-light-outline" />
                    No recurring schedules match your filter.
                  </td>
                </tr>
              ) : (
                listCtrl.paginatedRows.map((s) => (
                  <tr key={s.id} className="hover:bg-light-surface-container-low align-top">
                    {canDelete && (
                      <td className="pl-4 pr-2 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${s.title}`}
                          checked={listCtrl.isSelected(s.id)}
                          onChange={() => listCtrl.toggleOne(s.id)}
                          className="rounded border-light-outline-variant"
                        />
                      </td>
                    )}
                  <td className="px-4 py-3">
                    <div className="font-medium">{s.title}</div>
                    <div className="text-label-sm text-light-on-surface-variant inline-flex items-center gap-1.5">
                      {s.auto_send ? (<><Mail className="w-3 h-3" /> Auto-email{s.party_email ? '' : ' (customer has no email)'}</>) : 'Create only'}
                      {s.runs_count > 0 && <span>· {s.runs_count} sent</span>}
                    </div>
                    {s.last_error && (
                      <div className="mt-1 text-label-sm text-light-error inline-flex items-start gap-1">
                        <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {s.last_error}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-body-sm">{s.party_name}</td>
                  <td className="px-4 py-3 text-body-sm">
                    {freqLabel(s.frequency)}
                    {s.end_date && <div className="text-label-sm text-light-on-surface-variant">until {formatDate(s.end_date)}</div>}
                  </td>
                  <td className="px-4 py-3 text-body-sm tabular-nums">{s.is_active ? formatDate(s.next_run_date) : '—'}</td>
                  <td className="px-4 py-3 text-body-sm">
                    {s.last_invoice_id ? <Link to={`/sales/${s.last_invoice_id}`} className="text-light-primary hover:underline font-mono">{s.last_invoice_number}</Link> : '—'}
                  </td>
                  <td className="px-4 py-3 text-body-sm tabular-nums">{formatINR(s.amount_estimate)}</td>
                  <td className="px-4 py-3">
                    <Badge dot variant={s.is_active ? 'success' : 'neutral'}>{s.is_active ? 'Active' : s.end_date && s.runs_count ? 'Ended' : 'Paused'}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      {canManage && (
                        <>
                        <button type="button" disabled={busyId === s.id} onClick={() => runNow(s)} title="Create the next invoice now" className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary-container text-light-primary text-label-sm">
                          <Play className="w-3 h-3" /> Run now
                        </button>
                        <button type="button" onClick={() => act(s.id, () => apiRequest(`/sales/recurring/${s.id}/toggle`, { method: 'POST' }))} title={s.is_active ? 'Pause' : 'Resume'} aria-label={s.is_active ? 'Pause schedule' : 'Resume schedule'} className="p-1.5 rounded border border-light-outline-variant">
                          {s.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </button>
                        <button type="button" onClick={() => openEdit(s)} aria-label="Edit schedule" className="p-1.5 rounded border border-light-outline-variant">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        </>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={async () => (await confirmAction(`Delete schedule "${s.title}"? Invoices already created are kept.`)) && act(s.id, () => apiRequest(`/sales/recurring/${s.id}`, { method: 'DELETE' }))}
                          aria-label="Delete schedule"
                          className="p-1.5 rounded border border-light-outline-variant text-light-error"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
              </tbody>
            </table>
          </div>
          <PaginationBar control={listCtrl} itemLabel="schedules" />
        </div>

      {history.length > 0 && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
          <h2 className="font-title text-title-md mb-3">Recently generated</h2>
          <div className="flex flex-col divide-y divide-light-outline-variant text-body-sm">
            {history.slice(0, 12).map((h) => (
              <div key={h.id} className="py-2 flex items-center justify-between gap-3">
                <Link to={`/sales/${h.id}`} className="font-mono text-light-primary hover:underline">{h.invoice_number}</Link>
                <span className="text-light-on-surface-variant">{schedules.find((s) => s.id === h.recurring_schedule_id)?.title || 'Schedule'}</span>
                <span>{formatDate(h.invoice_date)}</span>
                <span className="tabular-nums">{formatINR(h.grand_total)}</span>
                <Badge variant={h.payment_status === 'PAID' ? 'success' : 'warning'}>{h.payment_status}</Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal
        open={Boolean(editing)}
        title={editing === 'new' ? 'New recurring schedule' : 'Edit recurring schedule'}
        onClose={() => setEditing(null)}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" onClick={() => setEditing(null)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save schedule</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Customer *</span>
            <select value={form.partyId} onChange={(e) => setForm({ ...form, partyId: e.target.value, sourceInvoiceId: '' })} className={inputCls}>
              <option value="">Select customer…</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Schedule name *</span>
            <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Monthly AMC — Plant 2" className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Repeats</span>
            <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className={inputCls}>
              {FREQUENCIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Next invoice date *</span>
            <input type="date" required value={form.nextRunDate} onChange={(e) => setForm({ ...form, nextRunDate: e.target.value })} className={inputCls} />
            {editing === 'new' && (
              <span className="text-label-sm text-light-on-surface-variant">First invoice will be generated on this date.</span>
            )}
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">End date (optional)</span>
            <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className={inputCls} />
          </label>
          <div className="sm:pt-5">
            <Toggle checked={form.autoSend} onChange={(v) => setForm({ ...form, autoSend: v })} label="Email each invoice automatically" description="Uses your email template; the PDF is attached." />
          </div>

          <div className="sm:col-span-2 flex flex-col gap-2 pt-2 border-t border-light-outline-variant">
            <span className="font-label text-label-md">What to bill</span>
            <div className="inline-flex rounded-md bg-light-surface-container p-1 self-start text-label-md">
              {[['ITEMS', 'Enter line items'], ['INVOICE', 'Copy an existing invoice']].map(([v, l]) => (
                <button key={v} type="button" onClick={() => setForm({ ...form, source: v })} className={`px-3 py-1 rounded-sm ${form.source === v ? 'bg-light-surface-container-lowest shadow-sm font-semibold' : ''}`}>{l}</button>
              ))}
            </div>
            {form.source === 'INVOICE' ? (
              <select value={form.sourceInvoiceId} onChange={(e) => setForm({ ...form, sourceInvoiceId: e.target.value })} className={inputCls} aria-label="Source invoice">
                <option value="">{form.partyId ? 'Select one of this customer’s invoices…' : 'Pick a customer first'}</option>
                {customerInvoices.map((i) => (
                  <option key={i.id} value={i.id}>{i.invoice_number} · {formatDate(i.invoice_date)} · {formatINR(i.grand_total)}</option>
                ))}
              </select>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="hidden sm:grid grid-cols-12 gap-2 text-label-sm text-light-on-surface-variant px-0.5">
                  <span className="col-span-3">Item</span>
                  <span className="col-span-2">HSN/SAC</span>
                  <span className="col-span-2">Qty</span>
                  <span className="col-span-2">Rate</span>
                  <span className="col-span-2">GST %</span>
                  <span className="col-span-1 sr-only">Remove</span>
                </div>
                {form.items.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-end">
                    <input aria-label="Item" placeholder="Item / service" value={it.itemName} onChange={(e) => updateItem(idx, { itemName: e.target.value })} className={`${inputCls} col-span-12 sm:col-span-3`} />
                    <input aria-label="HSN/SAC" placeholder="SAC" value={it.hsnSac} onChange={(e) => updateItem(idx, { hsnSac: e.target.value })} className={`${inputCls} col-span-3 sm:col-span-2`} />
                    <NumberInput aria-label="Qty" min="0" value={it.qty} onChange={(e) => updateItem(idx, { qty: Number(e.target.value) })} className={`${inputCls} col-span-2`} />
                    <NumberInput aria-label="Rate" min="0" value={it.rate} onChange={(e) => updateItem(idx, { rate: Number(e.target.value) })} className={`${inputCls} col-span-3 sm:col-span-2`} />
                    <select aria-label="GST %" value={String(Number(it.gstRate ?? 0))} onChange={(e) => updateItem(idx, { gstRate: Number(e.target.value) })} className={`${inputCls} col-span-3 sm:col-span-2 px-2`}>
                      {[...new Set([0, 0.25, 3, 5, 12, 18, 28, Number(it.gstRate ?? 0)])].sort((a, b) => a - b).map((r) => <option key={r} value={String(r)}>{r}%</option>)}
                    </select>
                    <button type="button" aria-label="Remove line" disabled={form.items.length === 1} onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })} className="col-span-1 h-9 inline-flex items-center justify-center text-light-error disabled:opacity-30">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <button type="button" onClick={() => setForm({ ...form, items: [...form.items, blankItem()] })} className="self-start text-label-md text-light-primary">+ Add line</button>
              </div>
            )}
          </div>
        </div>
        {error && <p className="mt-3 text-body-sm text-light-error" role="alert">{error}</p>}
      </Modal>
    </div>
  );
}
