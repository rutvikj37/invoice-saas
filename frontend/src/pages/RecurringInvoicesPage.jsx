import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Play, Plus } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';

export function RecurringInvoicesPage() {
  const navigate = useNavigate();
  const [schedules, setSchedules] = useState([]);
  const [parties, setParties] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    partyId: '',
    title: '',
    frequency: 'MONTHLY',
    nextRunDate: new Date().toISOString().slice(0, 10),
    amountEstimate: '',
  });

  const load = () => {
    Promise.all([apiRequest('/sales/recurring'), apiRequest('/parties?type=CUSTOMER')])
      .then(([r1, r2]) => {
        setSchedules(r1.schedules || []);
        setParties(r2.parties || []);
      })
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    await apiRequest('/sales/recurring', { method: 'POST', body: form });
    setShowForm(false);
    setForm({ partyId: '', title: '', frequency: 'MONTHLY', nextRunDate: new Date().toISOString().slice(0, 10), amountEstimate: '' });
    load();
  };

  const toggleActive = async (id) => {
    await apiRequest(`/sales/recurring/${id}/toggle`, { method: 'POST' });
    load();
  };

  const runNow = async (id) => {
    const res = await apiRequest(`/sales/recurring/${id}/run`, { method: 'POST' });
    navigate(`/sales/${res.invoiceId}`);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-headline text-headline-lg">Recurring Invoices & Schedules</h1>
          <p className="text-body-md text-light-on-surface-variant">Automate AMC, retainer, and monthly SaaS billing.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
        >
          <Plus className="w-4 h-4" /> New Schedule
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="font-label text-label-md">Schedule Title *</span>
            <input type="text" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Monthly AMC Support" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Customer *</span>
            <select required value={form.partyId} onChange={(e) => setForm({ ...form, partyId: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value="">Select...</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Frequency</span>
            <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value="MONTHLY">Monthly</option>
              <option value="QUARTERLY">Quarterly</option>
              <option value="YEARLY">Yearly</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Est. Amount (₹)</span>
            <input type="number" value={form.amountEstimate} onChange={(e) => setForm({ ...form, amountEstimate: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <div className="sm:col-span-5 flex justify-end gap-2">
            <button type="submit" className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save Schedule</button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {schedules.map((s) => (
          <div key={s.id} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-md bg-light-primary-container text-light-primary inline-flex items-center justify-center shrink-0">
                <CalendarClock className="w-4 h-4" />
              </span>
              <div>
                <div className="font-title text-title-md">{s.title}</div>
                <div className="text-body-sm text-light-on-surface-variant">{s.party_name} · {s.frequency}</div>
                <div className="text-body-sm text-light-outline mt-1">Next run: {formatDate(s.next_run_date)} · {formatINR(s.amount_estimate)}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => runNow(s.id)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm hover:bg-light-primary hover:text-light-on-primary"
              >
                <Play className="w-3 h-3" /> Generate
              </button>
              <button type="button" onClick={() => toggleActive(s.id)}>
                <Badge dot variant={s.is_active ? 'success' : 'neutral'}>{s.is_active ? 'Active' : 'Paused'}</Badge>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
