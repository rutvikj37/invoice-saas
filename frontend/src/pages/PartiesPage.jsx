import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError, EmptyState, Skeleton } from '../components/ui/feedback.jsx';
import { BookOpen, Download, Pencil, Plus, Search, Trash2, X, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CustomFieldsInputs, parseCustomValues, useCustomFields } from '../components/common/CustomFieldsInputs.jsx';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR, INDIAN_STATES } from '../utils/format.js';

const blankForm = () => ({
  type: 'CUSTOMER',
  name: '',
  gstin: '',
  stateCode: '27',
  email: '',
  phone: '',
  billingAddress: '',
  shippingAddress: '',
  openingBalance: 0,
  customFields: {},
});

export function PartiesPage() {
  const { can } = useAuth();
  const [parties, setParties] = useState([]);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [gstFilter, setGstFilter] = useState('ALL');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(blankForm());
  const customFieldDefs = useCustomFields('PARTY');

  const [ledgerData, setLedgerData] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const canDelete = can('records.delete');

  const filteredParties = useMemo(() => {
    return parties.filter((p) => {
      if (gstFilter === 'REGISTERED' && !p.gstin) return false;
      if (gstFilter === 'UNREGISTERED' && p.gstin) return false;
      if (stateFilter !== 'ALL' && p.state_code !== stateFilter) return false;
      return true;
    });
  }, [parties, gstFilter, stateFilter]);

  const listCtrl = useListControls(filteredParties, { defaultPageSize: 15 });

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (typeFilter !== 'ALL') params.set('type', typeFilter);
    if (search.trim()) params.set('search', search.trim());
    apiRequest(`/parties?${params.toString()}`)
      .then((d) => setParties(d.parties || []))
      .catch(loadError);
  }, [typeFilter, search]);

  useEffect(() => {
    load();
  }, [typeFilter]);

  const openCreate = () => {
    setEditingId(null);
    setForm(blankForm());
    setError('');
    setShowForm(true);
  };

  const openEdit = (p) => {
    setEditingId(p.id);
    setForm({
      type: p.type || 'CUSTOMER',
      name: p.name || '',
      gstin: p.gstin || '',
      stateCode: p.state_code || '27',
      email: p.email || '',
      phone: p.phone || '',
      billingAddress: p.billing_address || '',
      // Shown empty when it is the same as billing, so removing the billing address clears both.
      shippingAddress: p.shipping_address && p.shipping_address !== p.billing_address ? p.shipping_address : '',
      openingBalance: Number(p.opening_balance || 0),
      customFields: parseCustomValues(p.custom_fields_json),
    });
    setError('');
    setShowForm(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (editingId) {
        await apiRequest(`/parties/${editingId}`, { method: 'PUT', body: form });
      } else {
        await apiRequest('/parties', { method: 'POST', body: form });
      }
      setShowForm(false);
      setEditingId(null);
      setForm(blankForm());
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (p) => {
    if (!await confirmAction(`Delete "${p.name}"? Parties with existing invoices or bills cannot be deleted.`)) return;
    setError('');
    try {
      await apiRequest(`/parties/${p.id}`, { method: 'DELETE' });
      if (ledgerData?.party?.id === p.id) setLedgerData(null);
      load();
    } catch (err) {
      setError(err.message);
      if (ledgerData) toast.error(err.message); // the open statement covers the page's own message
    }
  };

  const openLedger = async (partyId) => {
    setLedgerLoading(true);
    setError('');
    try {
      const res = await apiRequest(`/parties/${partyId}/ledger`);
      setLedgerData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLedgerLoading(false);
    }
  };

  const exportLedgerCsv = () => {
    if (!ledgerData?.party) return;
    const header = 'Date,Voucher No,Type,Particulars,Debit,Credit,Running Balance\n';
    const openingRow = `"Opening","","OPENING","Opening Balance",${ledgerData.totals.openingBalance},0,${ledgerData.totals.openingBalance}\n`;
    const body = (ledgerData.entries || [])
      .map(
        (e) =>
          `"${e.date}","${e.voucherNo || ''}","${e.type}","${String(e.particulars || '').replace(/"/g, '""')}",${e.debit},${e.credit},${e.runningBalance}`
      )
      .join('\n');
    const blob = new Blob([header + openingRow + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-${String(ledgerData.party.name || 'party').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Parties — Customers & Vendors</h1>
          <p className="text-body-md text-light-on-surface-variant">Manage GSTINs, billing states, party ledgers, receivables, and payables.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {can('settings.manage') && (
            <Link to="/settings/migrate-tally" className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md">
              Migrate from Tally
            </Link>
          )}
          {can('parties.write') && <ExcelImportButton entity="parties" onImported={load} />}
          {can('parties.write') && (
            <button
              type="button"
              onClick={() => (showForm ? setShowForm(false) : openCreate())}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
            >
              <Plus className="w-4 h-4" /> Add Party
            </button>
          )}
        </div>
      </div>

      {error && !showForm && (
        <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">
          {error}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSave} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md">{editingId ? 'Edit Customer or Vendor' : 'New Customer or Vendor'}</h2>
            <button type="button" onClick={() => setShowForm(false)} className="p-1 rounded hover:bg-light-surface-container">
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Type</span>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
                <option value="CUSTOMER">Customer</option>
                <option value="VENDOR">Vendor</option>
                <option value="BOTH">Both</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Business / Party Name *</span>
              <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">GSTIN</span>
              <input
                type="text"
                value={form.gstin}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  const sc = val.length >= 2 && /^\d{2}/.test(val) ? val.slice(0, 2) : form.stateCode;
                  setForm({ ...form, gstin: val, stateCode: sc });
                }}
                placeholder="27AABCA8912K1Z5"
                className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">State</span>
              <select value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Phone</span>
              <input type="text" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Email</span>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Billing Address</span>
              <input type="text" value={form.billingAddress} onChange={(e) => setForm({ ...form, billingAddress: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Shipping Address</span>
              <input type="text" value={form.shippingAddress} placeholder="Leave empty if same as billing address" onChange={(e) => setForm({ ...form, shippingAddress: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <CustomFieldsInputs fields={customFieldDefs} values={form.customFields} onChange={(v) => setForm({ ...form, customFields: v })} inputCls="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Cancel</button>
            <button type="submit" className="h-9 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              {editingId ? 'Update Party' : 'Save Party'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap gap-3">
        <div className="flex rounded-md bg-light-surface-container p-1">
          {['ALL', 'CUSTOMER', 'VENDOR'].map((t) => (
            <button key={t} type="button" onClick={() => setTypeFilter(t)} className={`px-3 py-1 rounded-sm font-label text-label-md ${typeFilter === t ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>
              {t === 'ALL' ? 'All Parties' : t === 'CUSTOMER' ? 'Customers' : 'Vendors'}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search party name or GSTIN..." className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <select value={gstFilter} onChange={(e) => setGstFilter(e.target.value)} aria-label="GST status" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">GST: All</option>
          <option value="REGISTERED">GST Registered</option>
          <option value="UNREGISTERED">Unregistered</option>
        </select>
        <select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} aria-label="State" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">State: All</option>
          {INDIAN_STATES.map((st) => <option key={st.code} value={st.code}>{st.code} — {st.name}</option>)}
        </select>
        <button type="button" onClick={load} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Filter</button>
      </div>

      <BulkActionBar
        control={listCtrl}
        entityLabel="parties"
        canDelete={canDelete}
        deleteOne={(id) => apiRequest(`/parties/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setError(`Deleted ${deleted.length}; ${failed.length} skipped: ${failed[0].error}`);
          if (ledgerData?.party && deleted.includes(ledgerData.party.id)) setLedgerData(null);
          load();
        }}
      />

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="md:hidden divide-y divide-light-outline-variant">
          {filteredParties.length === 0 ? (
            <EmptyState icon={UserPlus} title="No parties found" description="Add your customers and suppliers to bill them faster." />
          ) : (
            listCtrl.paginatedRows.map((p) => (
              <button key={p.id} type="button" onClick={() => openLedger(p.id)} className="w-full text-left flex items-start justify-between gap-3 px-4 py-3 active:bg-light-surface-container-low">
                <div className="min-w-0 flex-1">
                  <div className="text-body-md font-medium truncate">{p.name}</div>
                  <div className="text-body-sm text-light-on-surface-variant truncate">{p.phone || p.email || '—'}</div>
                  <div className="font-mono text-mono-sm text-light-outline">{p.gstin || 'Unregistered'}</div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Badge variant={p.type === 'CUSTOMER' ? 'primary' : 'neutral'}>{p.type}</Badge>
                  {Number(p.receivable_balance || 0) > 0 && <div className="text-label-sm tabular-nums">Receive {formatINR(p.receivable_balance)}</div>}
                  {Number(p.payable_balance || 0) > 0 && <div className="text-label-sm text-warning tabular-nums">Pay {formatINR(p.payable_balance)}</div>}
                </div>
              </button>
            ))
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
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
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Party Name</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Type</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">GSTIN & State</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Receivable</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Payable</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {filteredParties.length === 0 ? (
                <tr><td colSpan={canDelete ? 7 : 6}><EmptyState icon={UserPlus} title="No matching parties" description="Add your customers and suppliers to bill them faster." /></td></tr>
              ) : (
                listCtrl.paginatedRows.map((p) => (
                  <tr key={p.id} onClick={() => openLedger(p.id)} className="hover:bg-light-surface-container-low cursor-pointer">
                    {canDelete && (
                      <td className="pl-4 pr-2 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${p.name}`}
                          checked={listCtrl.isSelected(p.id)}
                          onChange={() => listCtrl.toggleOne(p.id)}
                          className="rounded border-light-outline-variant"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3.5">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-body-sm text-light-outline">{p.email || p.phone || '—'}</div>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant={p.type === 'CUSTOMER' ? 'primary' : 'neutral'}>{p.type}</Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-mono text-mono-sm">{p.gstin || 'Unregistered'}</div>
                      <div className="text-body-sm text-light-on-surface-variant">{p.state_name} ({p.state_code})</div>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums font-medium">{formatINR(p.receivable_balance)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(p.payable_balance)}</td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openLedger(p.id)}
                          className="h-8 px-2.5 rounded border border-light-outline-variant hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-light-primary" /> Ledger
                        </button>
                        {can('parties.write') && (
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            title="Edit party"
                            className="p-1.5 rounded border border-light-outline-variant hover:bg-light-surface-container"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {can('records.delete') && (
                          <button
                            type="button"
                            onClick={() => handleDelete(p)}
                            title="Delete party"
                            className="p-1.5 rounded text-light-outline hover:text-light-error hover:bg-light-error-container"
                          >
                            <Trash2 className="w-4 h-4" />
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
        <PaginationBar control={listCtrl} itemLabel="parties" />
      </div>

      {/* Party Ledger / Statement Drawer */}
      {(ledgerData || ledgerLoading) && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end">
          <div className="w-full max-w-3xl bg-light-surface-container-lowest h-full overflow-y-auto p-6 flex flex-col gap-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-light-outline-variant pb-4">
              <div>
                <div className="text-label-sm font-label text-light-primary">Party Account Statement</div>
                <h2 className="font-title text-title-lg">{ledgerData?.party?.name || 'Loading...'}</h2>
                {ledgerData?.party && (
                  <div className="text-body-sm text-light-outline">
                    {ledgerData.party.type} · {ledgerData.party.gstin || 'Unregistered'} · {ledgerData.party.state_name} ({ledgerData.party.state_code})
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {ledgerData && (
                  <button
                    type="button"
                    onClick={exportLedgerCsv}
                    className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Statement CSV
                  </button>
                )}
                {canDelete && ledgerData?.party && (
                  <button
                    type="button"
                    onClick={() => handleDelete(ledgerData.party)}
                    title="Delete party"
                    aria-label={`Delete ${ledgerData.party.name}`}
                    className="p-1.5 rounded-lg border border-light-outline-variant text-light-error hover:bg-light-error-container"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLedgerData(null)}
                  className="p-1.5 rounded-lg border border-light-outline-variant hover:bg-light-surface-container"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {ledgerLoading && !ledgerData ? (
              <div className="py-12 text-center text-body-sm">Loading party statement...</div>
            ) : ledgerData && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-light-surface border border-light-outline-variant">
                    <div className="text-label-sm font-label text-light-on-surface-variant">Opening</div>
                    <div className="font-title text-title-md tabular-nums mt-1">{formatINR(ledgerData.totals.openingBalance)}</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-light-surface border border-light-outline-variant">
                    <div className="text-label-sm font-label text-light-on-surface-variant">Total Debit</div>
                    <div className="font-title text-title-md tabular-nums mt-1">{formatINR(ledgerData.totals.totalDebit)}</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-light-surface border border-light-outline-variant">
                    <div className="text-label-sm font-label text-light-on-surface-variant">Total Credit</div>
                    <div className="font-title text-title-md tabular-nums text-success mt-1">{formatINR(ledgerData.totals.totalCredit)}</div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-light-surface border border-light-outline-variant">
                    <div className="text-label-sm font-label text-light-on-surface-variant">Closing Net</div>
                    <div className="font-title text-title-md tabular-nums text-light-primary mt-1">
                      {formatINR(ledgerData.totals.closingBalance)}
                    </div>
                  </div>
                </div>

                <div className="border border-light-outline-variant rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-body-sm">
                    <thead className="bg-light-surface-container border-b border-light-outline-variant text-label-sm font-label text-light-on-surface-variant">
                      <tr>
                        <th className="p-3">Date</th>
                        <th className="p-3">Voucher #</th>
                        <th className="p-3">Particulars</th>
                        <th className="p-3 text-right">Debit</th>
                        <th className="p-3 text-right">Credit</th>
                        <th className="p-3 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant">
                      {!ledgerData.entries?.length ? (
                        <tr><td colSpan={6} className="p-6 text-center text-light-on-surface-variant">No finalized transactions recorded for this party yet.</td></tr>
                      ) : (
                        ledgerData.entries.map((e) => (
                          <tr key={e.id}>
                            <td className="p-3 tabular-nums whitespace-nowrap">{formatDate(e.date)}</td>
                            <td className="p-3 font-mono text-mono-sm text-light-primary whitespace-nowrap">{e.voucherNo}</td>
                            <td className="p-3">{e.particulars}</td>
                            <td className="p-3 text-right tabular-nums">{e.debit > 0 ? formatINR(e.debit) : '—'}</td>
                            <td className="p-3 text-right tabular-nums text-success">{e.credit > 0 ? formatINR(e.credit) : '—'}</td>
                            <td className="p-3 text-right tabular-nums font-medium">{formatINR(e.runningBalance)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
