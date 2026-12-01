import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';

export function ExpensesPage() {
  const [data, setData] = useState({ expenses: [], summary: {} });
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    category: 'Freight & Logistics',
    vendorName: '',
    vendorGstin: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    taxableAmount: '',
    gstRate: 18,
    itcEligible: true,
    paymentMode: 'UPI',
  });

  const load = () => apiRequest('/expenses').then(setData).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    await apiRequest('/expenses', { method: 'POST', body: form });
    setShowForm(false);
    setForm({ category: 'Freight & Logistics', vendorName: '', vendorGstin: '', expenseDate: new Date().toISOString().slice(0, 10), taxableAmount: '', gstRate: 18, itcEligible: true, paymentMode: 'UPI' });
    load();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-headline text-headline-lg">Expenses & Tax Breakdown</h1>
          <p className="text-body-md text-light-on-surface-variant">Track operating expenses and eligible GST Input Tax Credit.</p>
        </div>
        <button type="button" onClick={() => setShowForm((s) => !s)} className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
          <Plus className="w-4 h-4" /> Log Expense
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Total Operating Spend</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(data.summary?.total_spend)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Total GST on Expenses</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(data.summary?.total_gst)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Eligible Expense ITC</div>
          <div className="font-headline text-headline-md text-success tabular-nums mt-1">{formatINR(data.summary?.eligible_itc)}</div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Category</span>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option>Freight & Logistics</option>
              <option>Cloud & Software</option>
              <option>Factory Electricity & Utilities</option>
              <option>Office Rent & Maintenance</option>
              <option>Professional & CA Fees</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor Name *</span>
            <input type="text" required value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Taxable Amount (₹) *</span>
            <input type="number" required value={form.taxableAmount} onChange={(e) => setForm({ ...form, taxableAmount: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">GST Rate</span>
            <select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value={0}>0% (Exempt)</option>
              <option value={5}>5%</option>
              <option value={12}>12%</option>
              <option value={18}>18%</option>
            </select>
          </label>
          <div className="sm:col-span-4 flex justify-end">
            <button type="submit" className="h-9 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save Expense</button>
          </div>
        </form>
      )}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-light-surface-container border-b border-light-outline-variant">
              <th className="px-4 py-3 font-label text-label-md">Date</th>
              <th className="px-4 py-3 font-label text-label-md">Category & Vendor</th>
              <th className="px-4 py-3 font-label text-label-md text-right">Taxable</th>
              <th className="px-4 py-3 font-label text-label-md text-right">GST</th>
              <th className="px-4 py-3 font-label text-label-md text-right">Total</th>
              <th className="px-4 py-3 font-label text-label-md">ITC</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {data.expenses.map((ex) => (
              <tr key={ex.id}>
                <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(ex.expense_date)}</td>
                <td className="px-4 py-3">
                  <div className="font-medium">{ex.vendor_name}</div>
                  <div className="text-body-sm text-light-outline">{ex.category}</div>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(ex.taxable_amount)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(Number(ex.cgst_amount) + Number(ex.sgst_amount) + Number(ex.igst_amount))}</td>
                <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(ex.total_amount)}</td>
                <td className="px-4 py-3">
                  <Badge variant={ex.itc_eligible ? 'success' : 'neutral'}>{ex.itc_eligible ? 'ITC Eligible' : 'Non-ITC'}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
