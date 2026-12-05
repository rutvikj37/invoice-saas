import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate } from '../utils/format.js';

export function SupportAuditPage() {
  const [tab, setTab] = useState('TICKETS');
  const [tickets, setTickets] = useState([]);
  const [logs, setLogs] = useState([]);
  const [form, setForm] = useState({ subject: '', category: 'GST & Billing', message: '' });

  const load = () => {
    apiRequest('/workspace/support-tickets').then((d) => setTickets(d.tickets || [])).catch(() => {});
    apiRequest('/workspace/audit-logs').then((d) => setLogs(d.logs || [])).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const createTicket = async (e) => {
    e.preventDefault();
    await apiRequest('/workspace/support-tickets', { method: 'POST', body: form });
    setForm({ subject: '', category: 'GST & Billing', message: '' });
    load();
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="font-headline text-headline-lg">Help Center & Workspace Audit Logs</h1>
        <p className="text-body-md text-light-on-surface-variant">Raise GST/CA support tickets and review immutable workspace activity logs.</p>
      </div>

      <div className="flex rounded-md bg-light-surface-container p-1 w-fit">
        <button type="button" onClick={() => setTab('TICKETS')} className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === 'TICKETS' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>
          Support Tickets ({tickets.length})
        </button>
        <button type="button" onClick={() => setTab('AUDIT')} className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === 'AUDIT' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>
          Audit Logs ({logs.length})
        </button>
      </div>

      {tab === 'TICKETS' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={createTicket} className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3 h-fit">
            <h2 className="font-title text-title-md">New Support Request</h2>
            <input type="text" required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Subject" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option>GST & Billing</option>
              <option>AI Bill Scanner</option>
              <option>Subscription & Payments</option>
            </select>
            <textarea rows={3} required value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Describe your question..." className="p-3 rounded-md border border-light-outline-variant bg-light-surface" />
            <button type="submit" className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center justify-center gap-1.5">
              <Plus className="w-4 h-4" /> Submit Ticket
            </button>
          </form>

          <div className="lg:col-span-7 flex flex-col gap-3">
            {tickets.map((t) => (
              <div key={t.id} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-title text-title-md">{t.subject}</div>
                  <Badge variant={statusVariant(t.status)}>{t.status}</Badge>
                </div>
                <div className="text-body-sm text-light-outline mt-0.5">{t.category} · {formatDate(t.created_at)}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">Time</th>
                <th className="px-4 py-3 font-label text-label-md">Actor</th>
                <th className="px-4 py-3 font-label text-label-md">Action</th>
                <th className="px-4 py-3 font-label text-label-md">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(l.created_at)}</td>
                  <td className="px-4 py-3 font-medium">{l.actor_name}</td>
                  <td className="px-4 py-3 font-mono text-mono-sm">{l.action}</td>
                  <td className="px-4 py-3 text-body-sm">{l.entity_type} #{l.entity_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
