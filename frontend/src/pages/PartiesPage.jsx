import React, { useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { formatINR, INDIAN_STATES } from '../utils/format.js';

export function PartiesPage() {
  const [parties, setParties] = useState([]);
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    type: 'CUSTOMER',
    name: '',
    gstin: '',
    stateCode: '27',
    email: '',
    phone: '',
    billingAddress: '',
  });

  const load = () => {
    const params = new URLSearchParams();
    if (typeFilter !== 'ALL') params.set('type', typeFilter);
    if (search.trim()) params.set('search', search.trim());
    apiRequest(`/parties?${params.toString()}`)
      .then((d) => setParties(d.parties || []))
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, [typeFilter]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/parties', { method: 'POST', body: form });
      setShowForm(false);
      setForm({ type: 'CUSTOMER', name: '', gstin: '', stateCode: '27', email: '', phone: '', billingAddress: '' });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Parties — Customers & Vendors</h1>
          <p className="text-body-md text-light-on-surface-variant">Manage GSTINs, billing states, receivables, and payables.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <ExcelImportButton entity="parties" onImported={load} />
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
          >
            <Plus className="w-4 h-4" /> Add Party
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4">
          <h2 className="font-title text-title-md">New Customer or Vendor</h2>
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
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Cancel</button>
            <button type="submit" className="h-9 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save Party</button>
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
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Party Name</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Type</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">GSTIN & State</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Receivable</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Payable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {parties.map((p) => (
                <tr key={p.id} className="hover:bg-light-surface-container-low">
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
