import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Pencil, Plus, Repeat, Search, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal, Toggle } from '../components/common/Modal.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { AttachmentsPanel, uploadPendingAttachments } from '../components/common/AttachmentsPanel.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { PAYMENT_MODES } from '../utils/docTypes.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const CATEGORIES = [
  'Freight & Logistics',
  'Cloud & Software',
  'Factory Electricity & Utilities',
  'Office Rent & Maintenance',
  'Professional & CA Fees',
  'Salaries & Wages',
  'Travel & Conveyance',
  'Marketing & Advertising',
  'Repairs & Maintenance',
  'Telephone & Internet',
  'Office & Operations',
];
const FREQUENCIES = [
  ['NONE', 'Does not repeat'],
  ['WEEKLY', 'Weekly'],
  ['MONTHLY', 'Monthly'],
  ['QUARTERLY', 'Quarterly'],
  ['HALF_YEARLY', 'Every 6 months'],
  ['YEARLY', 'Yearly'],
];
const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const blank = () => ({
  category: 'Freight & Logistics',
  vendorName: '',
  vendorGstin: '',
  expenseDate: new Date().toISOString().slice(0, 10),
  taxableAmount: '',
  gstRate: 18,
  supplyType: 'INTRA_STATE',
  itcEligible: true,
  reverseCharge: false,
  paymentMode: 'UPI',
  tdsSection: '',
  tdsRate: 0,
  notes: '',
  recurringFrequency: 'NONE',
  recurringEndDate: '',
  recurringActive: true,
});

export function ExpensesPage() {
  const { can } = useAuth();
  const [data, setData] = useState({ expenses: [], summary: {} });
  const [editing, setEditing] = useState(null); // null | 'new' | expense
  const [form, setForm] = useState(blank());
  const [pending, setPending] = useState([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [itcFilter, setItcFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const load = () => apiRequest('/expenses').then(setData).catch(loadError);
  useEffect(() => {
    load();
  }, []);

  const openNew = () => {
    setForm(blank());
    setPending([]);
    setError('');
    setEditing('new');
  };

  const openEdit = (ex) => {
    setForm({
      category: ex.category,
      vendorName: ex.vendor_name,
      vendorGstin: ex.vendor_gstin || '',
      expenseDate: String(ex.expense_date).slice(0, 10),
      taxableAmount: ex.taxable_amount,
      gstRate: Number(ex.gst_rate),
      supplyType: ex.supply_type || (Number(ex.igst_amount) > 0 ? 'INTER_STATE' : 'INTRA_STATE'),
      itcEligible: Boolean(ex.itc_eligible),
      reverseCharge: Boolean(ex.reverse_charge),
      paymentMode: ex.payment_mode,
      tdsSection: ex.tds_section || '',
      tdsRate: Number(ex.tds_rate || 0),
      notes: ex.notes || '',
      recurringFrequency: ex.recurring_frequency || 'NONE',
      recurringEndDate: ex.recurring_end_date ? String(ex.recurring_end_date).slice(0, 10) : '',
      recurringActive: Boolean(ex.recurring_active),
    });
    setError('');
    setEditing(ex);
  };

  const save = async () => {
    setError('');
    const missing = [];
    if (!String(form.vendorName || '').trim()) missing.push('Vendor');
    if (!(Number(form.taxableAmount) > 0)) missing.push('Taxable amount');
    if (form.recurringFrequency !== 'NONE' && form.recurringEndDate && form.recurringEndDate < form.expenseDate) {
      setError('Stop after date cannot be earlier than the expense date.');
      return;
    }
    if (missing.length) {
      setError(`${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} required.`);
      return;
    }
    try {
      const body = { ...form, recurringEndDate: form.recurringEndDate || null };
      if (editing === 'new') {
        const res = await apiRequest('/expenses', { method: 'POST', body });
        if (pending.length) await uploadPendingAttachments('EXPENSE', res.expense.id, pending).catch((e) => toast.error(`Saved, but attachments failed: ${e.message}`));
      } else {
        await apiRequest(`/expenses/${editing.id}`, { method: 'PUT', body });
      }
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (ex) => {
    if (!await confirmAction(`Delete the ${formatINR(ex.total_amount)} expense from ${ex.vendor_name}? This cannot be undone.`)) return;
    await apiRequest(`/expenses/${ex.id}`, { method: 'DELETE' }).catch((e) => toast.error(e.message));
    load();
  };

  const taxable = Number(form.taxableAmount || 0);
  const gst = Math.round(taxable * Number(form.gstRate || 0)) / 100;
  const tdsAmount = Math.round(taxable * Number(form.tdsRate || 0)) / 100;
  const netPayable = Math.max(0, Math.round((taxable + gst - tdsAmount) * 100) / 100);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data.expenses || []).filter((ex) => {
      if (filter === 'RECURRING' && ex.recurring_frequency === 'NONE') return false;
      if (filter === 'AUTO' && !ex.source_expense_id) return false;
      if (categoryFilter !== 'ALL' && ex.category !== categoryFilter) return false;
      if (itcFilter === 'ITC' && !ex.itc_eligible) return false;
      if (itcFilter === 'NON_ITC' && ex.itc_eligible) return false;
      const start = String(ex.expense_date || '').slice(0, 10);
      const end = ex.recurring_frequency && ex.recurring_frequency !== 'NONE' && ex.recurring_end_date
        ? String(ex.recurring_end_date).slice(0, 10)
        : start;
      if (fromDate && end < fromDate) return false;
      if (toDate && start > toDate) return false;
      if (q && ![ex.vendor_name, ex.category, ex.notes].some((v) => String(v || '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [data.expenses, filter, categoryFilter, itcFilter, fromDate, toDate, search]);
  const canWrite = can('expenses.write');
  const canDelete = can('records.delete');
  const listCtrl = useListControls(rows, { defaultPageSize: 15 });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Expenses</h1>
          <p className="text-body-md text-light-on-surface-variant">Track operating expenses, GST input credit and recurring costs like rent, salaries and subscriptions.</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2.5">
            <ExcelImportButton entity="expenses" onImported={load} />
            <button type="button" onClick={openNew} className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Plus className="w-4 h-4" /> Log Expense
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Total spend</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(data.summary?.total_spend)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">GST on expenses</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(data.summary?.total_gst)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Eligible ITC</div>
          <div className="font-headline text-headline-md text-success tabular-nums mt-1">{formatINR(data.summary?.eligible_itc)}</div>
        </div>
      </div>

      {error && !editing && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-md bg-light-surface-container p-1 text-label-md">
          {[['ALL', 'All'], ['RECURRING', 'Recurring templates'], ['AUTO', 'Auto-created']].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setFilter(v)} className={`px-3 py-1 rounded-sm ${filter === v ? 'bg-light-surface-container-lowest shadow-sm font-semibold' : ''}`}>{l}</button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search vendor, category, notes..." className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Category" className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">Category: All</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={itcFilter} onChange={(e) => setItcFilter(e.target.value)} aria-label="ITC filter" className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">ITC: All</option>
          <option value="ITC">ITC Eligible</option>
          <option value="NON_ITC">Non-ITC</option>
        </select>
        <input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        <input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
      </div>

      <BulkActionBar
        control={listCtrl}
        entityLabel="expenses"
        canDelete={canDelete}
        deleteOne={(id) => apiRequest(`/expenses/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setError(`Deleted ${deleted.length}; ${failed.length} failed: ${failed[0].error}`);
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
                {['Date', 'Category & Vendor', 'Taxable', 'GST', 'Total', 'ITC', 'Repeats', ''].map((h, i) => (
                  <th key={h || i} className={`px-4 py-3 font-label text-label-md ${['Taxable', 'GST', 'Total'].includes(h) ? 'text-right' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {rows.length === 0 ? (
                <tr><td colSpan={canDelete ? 9 : 8} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No expenses match your filter.</td></tr>
              ) : listCtrl.paginatedRows.map((ex) => (
                <tr key={ex.id}>
                  {canDelete && (
                    <td className="pl-4 pr-2 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select expense #${ex.id}`}
                        checked={listCtrl.isSelected(ex.id)}
                        onChange={() => listCtrl.toggleOne(ex.id)}
                        className="rounded border-light-outline-variant"
                      />
                    </td>
                  )}
                <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(ex.expense_date)}</td>
                <td className="px-4 py-3">
                  <div className="font-medium">{ex.vendor_name}</div>
                  <div className="text-body-sm text-light-outline">{ex.category}{ex.notes ? ` · ${ex.notes}` : ''}</div>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(ex.taxable_amount)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(Number(ex.cgst_amount) + Number(ex.sgst_amount) + Number(ex.igst_amount))}</td>
                <td className="px-4 py-3 text-right tabular-nums font-medium">
                  <div>{formatINR(ex.total_amount)}</div>
                  {Number(ex.tds_amount || 0) > 0 && (
                    <div className="text-label-sm text-light-outline">
                      TDS {formatINR(ex.tds_amount)} · Net {formatINR(ex.net_payable ?? Math.max(0, Number(ex.total_amount) - Number(ex.tds_amount)))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3"><Badge variant={ex.itc_eligible ? 'success' : 'neutral'}>{ex.itc_eligible ? 'ITC' : 'Non-ITC'}</Badge></td>
                <td className="px-4 py-3 text-body-sm">
                  {ex.recurring_frequency && ex.recurring_frequency !== 'NONE' ? (
                    <span className={`inline-flex flex-col gap-0.5 ${ex.recurring_active ? 'text-light-primary' : 'text-light-outline'}`}>
                      <span className="inline-flex items-center gap-1">
                        <Repeat className="w-3.5 h-3.5" /> {FREQUENCIES.find(([v]) => v === ex.recurring_frequency)?.[1]}
                        {ex.recurring_active ? ` · next ${formatDate(ex.next_recurring_date)}` : ' · stopped'}
                      </span>
                      {ex.recurring_end_date && (
                        <span className="text-label-sm text-light-on-surface-variant">Stop after {formatDate(ex.recurring_end_date)}</span>
                      )}
                    </span>
                  ) : ex.source_expense_id ? <span className="text-light-outline">Auto</span> : '—'}
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  {canWrite && (
                    <button type="button" onClick={() => openEdit(ex)} aria-label="Edit expense" className="p-1.5 rounded border border-light-outline-variant mr-1.5"><Pencil className="w-3.5 h-3.5" /></button>
                  )}
                  {can('records.delete') && (
                    <button type="button" onClick={() => remove(ex)} aria-label="Delete expense" className="p-1.5 rounded border border-light-outline-variant text-light-error"><Trash2 className="w-3.5 h-3.5" /></button>
                  )}
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
        <PaginationBar control={listCtrl} itemLabel="expenses" />
      </div>

      <Modal
        open={Boolean(editing)}
        title={editing === 'new' ? 'Log expense' : 'Edit expense'}
        onClose={() => setEditing(null)}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" onClick={() => setEditing(null)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save expense</button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Category</span>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
              {[...new Set([...CATEGORIES, form.category])].map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor *</span>
            <input required value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor GSTIN</span>
            <input value={form.vendorGstin} onChange={(e) => setForm({ ...form, vendorGstin: e.target.value })} className={`${inputCls} font-mono`} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Date</span>
            <input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className={inputCls} />
          </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Taxable amount *</span>
              <NumberInput required min="0.01" step="0.01" value={form.taxableAmount} onChange={(e) => setForm({ ...form, taxableAmount: e.target.value })} className={inputCls} />
            </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">GST rate</span>
            <select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })} className={inputCls}>
              {[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r === 0 ? '0% (exempt)' : `${r}%`}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Supply</span>
            <select value={form.supplyType} onChange={(e) => setForm({ ...form, supplyType: e.target.value })} className={inputCls}>
              <option value="INTRA_STATE">Same state (CGST+SGST)</option>
              <option value="INTER_STATE">Other state (IGST)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Paid via</span>
            <select value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value })} className={inputCls}>
              {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">TDS section (optional)</span>
            <select
              value={form.tdsSection}
              onChange={(e) => {
                const sec = e.target.value;
                const rates = { '': 0, '194C': 1, '194C-CO': 2, '194J': 10, '194H': 5, '194I': 10 };
                setForm((f) => ({ ...f, tdsSection: sec, tdsRate: sec in rates ? rates[sec] : f.tdsRate }));
              }}
              className={inputCls}
            >
              <option value="">None (No TDS)</option>
              <option value="194C">194C — Contractor Ind/HUF (1%)</option>
              <option value="194C-CO">194C — Contractor Co/Firm (2%)</option>
              <option value="194J">194J — Professional / Tech (10%)</option>
              <option value="194H">194H — Commission (5%)</option>
              <option value="194I">194I — Rent (10%)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">TDS % (on taxable)</span>
            <NumberInput min="0" max="30" step="0.01" value={form.tdsRate} onChange={(e) => setForm({ ...form, tdsRate: Number(e.target.value) })} className={inputCls} />
          </label>
          <div className="flex flex-col justify-end text-body-sm">
            <span className="text-light-on-surface-variant">
              GST {formatINR(gst)}{tdsAmount > 0 ? ` · −TDS ${formatINR(tdsAmount)}` : ''} · {tdsAmount > 0 ? 'Net Payable' : 'Total'}
            </span>
            <span className="font-title text-title-md tabular-nums">{formatINR(netPayable)}</span>
          </div>
          <label className="flex flex-col gap-1 sm:col-span-3">
            <span className="font-label text-label-md">Notes</span>
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputCls} />
          </label>
          <div className="sm:col-span-3">
            <Toggle checked={form.itcEligible} onChange={(v) => setForm({ ...form, itcEligible: v })} label="Eligible for GST input tax credit" />
            <Toggle checked={form.reverseCharge} onChange={(v) => setForm({ ...form, reverseCharge: v })} label="Reverse charge (RCM): vendor bills without GST, you pay the GST" />
          </div>

          <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-light-outline-variant">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md inline-flex items-center gap-1.5"><Repeat className="w-3.5 h-3.5" /> Repeat</span>
              <select value={form.recurringFrequency} onChange={(e) => setForm({ ...form, recurringFrequency: e.target.value })} className={inputCls}>
                {FREQUENCIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            {form.recurringFrequency !== 'NONE' && (
              <>
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Stop after (optional)</span>
                  <input type="date" min={form.expenseDate} value={form.recurringEndDate} onChange={(e) => setForm({ ...form, recurringEndDate: e.target.value })} className={inputCls} />
                </label>
                {editing !== 'new' && (
                  <div className="sm:pt-5">
                    <Toggle checked={form.recurringActive} onChange={(v) => setForm({ ...form, recurringActive: v })} label="Keep repeating" />
                  </div>
                )}
                <p className="sm:col-span-3 text-body-sm text-light-on-surface-variant">
                  A copy of this expense is logged automatically on each due date.
                </p>
              </>
            )}
          </div>

          <div className="sm:col-span-3">
            {editing === 'new' ? (
              <AttachmentsPanel entityType="EXPENSE" pending={pending} onPendingChange={setPending} compact />
            ) : (
              editing && <AttachmentsPanel entityType="EXPENSE" entityId={editing.id} compact canEdit={canWrite} canDelete={canDelete} />
            )}
          </div>
        </div>
        {error && <p className="mt-3 text-body-sm text-light-error" role="alert">{error}</p>}
      </Modal>
    </div>
  );
}

