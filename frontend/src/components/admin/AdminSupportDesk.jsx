import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, MessageCircle, Phone, RefreshCw, Save, Send } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { Badge, statusVariant } from '../ui/Badge.jsx';
import { AttachmentList, FilePicker, toFormData } from '../support/Attachments.jsx';

const STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const label = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const timeOf = (at) => (at ? new Date(at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const field = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm';
const QUICK = [
  'Thanks for reaching out! We are looking into this and will update you shortly.',
  'Could you share a screenshot and the invoice/bill number so we can check this?',
  'This is fixed now. Please refresh the page and try again, and let us know if it works.',
];

export function AdminSupportDesk() {
  const [data, setData] = useState({ tickets: [], stats: {} });
  const [filter, setFilter] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(null);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const composeRef = useRef(null);
  const [contacts, setContacts] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');

  const load = () => apiRequest('/workspace/admin/support-tickets').then(setData).catch(() => {});
  useEffect(() => {
    load();
    apiRequest('/workspace/admin/support-contacts').then((d) => setContacts(d.contacts)).catch(() => {});
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);

  const tickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data.tickets || []).filter((t) => {
      if (filter === 'ACTIVE' && t.status === 'RESOLVED') return false;
      if (filter === 'UNREAD' && !t.unread_by_admin) return false;
      if (STATUSES.includes(filter) && t.status !== filter) return false;
      if (!q) return true;
      return [t.ticket_number, t.subject, t.client_name, t.requester_email, t.requester_name].some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [data, filter, search]);
  const active = (data.tickets || []).find((t) => t.id === activeId) || null;

  const open = (t) => {
    setActiveId(t.id); setReply(''); setInternal(false); setFiles([]); setErr('');
    if (t.unread_by_admin) {
      apiRequest(`/workspace/admin/support-tickets/${t.id}/read`, { method: 'POST' }).catch(() => {});
      setData((d) => ({ ...d, tickets: d.tickets.map((x) => (x.id === t.id ? { ...x, unread_by_admin: 0 } : x)) }));
    }
  };

  const update = async (body) => {
    setBusy(true);
    try {
      setErr('');
      const withFiles = body.reply !== undefined && files.length;
      const d = withFiles
        ? await apiRequest(`/workspace/admin/tickets/${active.id}`, { method: 'PATCH', body: toFormData(body, files), isFormData: true })
        : await apiRequest(`/workspace/admin/tickets/${active.id}`, { method: 'PATCH', body });
      setData((s) => ({ ...s, tickets: s.tickets.map((x) => (x.id === d.ticket.id ? { ...x, ...d.ticket } : x)) }));
      if (body.reply !== undefined) { setReply(''); setFiles([]); }
      load();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const saveContacts = async () => {
    const d = await apiRequest('/workspace/admin/support-contacts', { method: 'PUT', body: contacts });
    setContacts(d.contacts); setSavedMsg('Saved'); setTimeout(() => setSavedMsg(''), 2000);
  };

  const s = data.stats || {};
  const wa = String(active?.contact_phone || active?.requester_phone || '').replace(/[^\d]/g, '');

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {[['Unread', s.unread, 'UNREAD'], ['Urgent open', s.urgent, 'ACTIVE'], ['Open', s.open, 'OPEN'], ['In progress', s.inProgress, 'IN_PROGRESS'], ['Awaiting customer', s.waiting, 'WAITING_ON_CUSTOMER'], ['Resolved', s.resolved, 'RESOLVED']].map(([l, v, f]) => (
          <button key={l} type="button" onClick={() => setFilter(f)} className={`text-left rounded-lg border p-3 bg-light-surface-container-lowest ${filter === f ? 'border-light-primary' : 'border-light-outline-variant'}`}>
            <div className="text-body-sm text-light-outline">{l}</div>
            <div className="font-headline text-title-lg tabular-nums">{v || 0}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
          <div className="flex gap-2 p-3 border-b border-light-outline-variant">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticket, client, email…" className={`${field} flex-1`} />
            <select value={filter} onChange={(e) => setFilter(e.target.value)} className={field}>
              <option value="ACTIVE">Active</option><option value="UNREAD">Unread</option>
              {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
              <option value="ALL">All</option>
            </select>
            <button type="button" onClick={load} className="p-2" aria-label="Refresh"><RefreshCw className="w-4 h-4" /></button>
          </div>
          <div className="divide-y divide-light-outline-variant max-h-[640px] overflow-y-auto">
            {tickets.length === 0 && <div className="p-8 text-center text-body-sm text-light-outline">No tickets.</div>}
            {tickets.map((t) => (
              <button key={t.id} type="button" onClick={() => open(t)} className={`w-full text-left p-3.5 hover:bg-light-surface-container ${activeId === t.id ? 'bg-light-surface-container' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {t.unread_by_admin ? <span className="w-2 h-2 rounded-full bg-light-error shrink-0" /> : null}
                    <span className="font-mono text-mono-sm text-light-primary">{t.ticket_number}</span>
                    <span className="font-title text-title-sm truncate">{t.subject}</span>
                  </div>
                  {(t.priority === 'URGENT' || t.priority === 'HIGH') && <Badge variant="error">{t.priority}</Badge>}
                </div>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="text-body-sm text-light-outline truncate">{t.client_name} · {t.category}</span>
                  <span className="text-[11px] text-light-outline shrink-0">{timeOf(t.last_message_at || t.created_at)}</span>
                </div>
                <div className="mt-1"><Badge variant={statusVariant(t.status)}>{label(t.status)}</Badge>{t.assigned_to && <span className="ml-2 text-[11px] text-light-outline">→ {t.assigned_to}</span>}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7">
          {!active ? (
            <div className="h-full min-h-[300px] flex items-center justify-center rounded-xl border border-dashed border-light-outline-variant text-body-sm text-light-outline">Select a ticket to view the conversation.</div>
          ) : (
            <div className="flex flex-col bg-light-surface-container-lowest border border-light-outline-variant rounded-xl">
              <div className="p-4 border-b border-light-outline-variant flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-mono-sm text-light-primary">{active.ticket_number}</span>
                  <span className="font-title text-title-md">{active.subject}</span>
                </div>
                <div className="text-body-sm text-light-outline">
                  {active.client_name}{active.client_gstin ? ` (${active.client_gstin})` : ''} · {active.requester_name} &lt;{active.requester_email}&gt;
                  {active.context?.plan ? ` · ${active.context.plan} (${active.context.planStatus})` : ''}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-body-sm">
                  <span>Prefers: <b>{label(active.preferred_channel)}</b></span>
                  {(active.contact_phone || active.requester_phone) && (
                    <>
                      <a href={`tel:${active.contact_phone || active.requester_phone}`} className="inline-flex items-center gap-1 rounded border border-light-outline-variant px-2 py-0.5"><Phone className="w-3.5 h-3.5" /> {active.contact_phone || active.requester_phone}</a>
                      {wa && <a href={`https://wa.me/${wa.length === 10 ? `91${wa}` : wa}?text=${encodeURIComponent(`Hi ${active.requester_name || ''}, this is TechX Support about ticket ${active.ticket_number}.`)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border border-green-300 text-green-700 px-2 py-0.5"><MessageCircle className="w-3.5 h-3.5" /> WhatsApp</a>}
                    </>
                  )}
                  {active.rating && <span>· Rated {active.rating}/5{active.rating_comment ? `: ${active.rating_comment}` : ''}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <select value={active.status} disabled={busy} onChange={(e) => update({ status: e.target.value })} className={field}>
                    {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                  </select>
                  <select value={active.priority} disabled={busy} onChange={(e) => update({ priority: e.target.value })} className={field}>
                    {PRIORITIES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                  </select>
                  <input defaultValue={active.assigned_to || ''} key={`as-${active.id}`} placeholder="Assign to…" onBlur={(e) => { if ((e.target.value || null) !== (active.assigned_to || null)) update({ assignedTo: e.target.value }); }} className={`${field} w-36`} />
                </div>
              </div>

              <div className="p-4 flex flex-col gap-3 max-h-[420px] overflow-y-auto">
                {(active.messages || []).map((m, i) => m.role === 'SYSTEM' ? (
                  <div key={i} className="text-center text-body-sm text-light-outline">{m.text} · {timeOf(m.at)}</div>
                ) : (
                  <div key={i} className={`flex ${m.role === 'ADMIN' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-xl px-3.5 py-2.5 ${m.internal ? 'bg-amber-50 border border-amber-200' : m.role === 'ADMIN' ? 'bg-light-primary text-light-on-primary' : 'bg-light-surface-container'}`}>
                      <div className="text-[11px] font-label mb-0.5 opacity-80">{m.internal ? <span className="inline-flex items-center gap-1 text-amber-800"><Lock className="w-3 h-3" /> Internal note · {m.sender}</span> : m.sender}</div>
                      {m.text && <div className="whitespace-pre-wrap text-body-sm">{m.text}</div>}
                      <AttachmentList items={m.attachments} dark={m.role === 'ADMIN' && !m.internal} urlFor={(a) => `/workspace/admin/support-attachments/${a.id}`} />
                      <div className="text-[10px] opacity-70 mt-1 text-right">{timeOf(m.at)}</div>
                    </div>
                  </div>
                ))}
              </div>

              <div ref={composeRef} className="border-t border-light-outline-variant p-3 flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK.map((q) => <button key={q} type="button" onClick={() => setReply(q)} className="text-[11px] rounded-full border border-light-outline-variant px-2 py-0.5 hover:border-light-primary">{q.slice(0, 38)}…</button>)}
                </div>
                <textarea rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={internal ? 'Internal note (the customer will not see this)…' : 'Reply to the customer…'} className={`p-3 rounded-md border text-body-sm ${internal ? 'border-amber-300 bg-amber-50' : 'border-light-outline-variant bg-light-surface'}`} />
                <FilePicker files={files} setFiles={setFiles} onError={setErr} pasteTarget={composeRef} />
                {err && <div className="rounded-md bg-light-error-container px-3 py-2 text-body-sm text-light-on-error-container">{err}</div>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-body-sm"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note</label>
                  <div className="flex gap-2">
                    {!internal && <button type="button" disabled={busy || (!reply.trim() && !files.length)} onClick={() => update({ reply, status: 'RESOLVED' })} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md disabled:opacity-50">Send & resolve</button>}
                    <button type="button" disabled={busy || (!reply.trim() && !files.length)} onClick={() => update({ reply, internal })} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-50"><Send className="w-4 h-4" /> {internal ? 'Add note' : 'Send reply'}</button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {contacts && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 flex flex-col gap-3">
          <div className="font-title text-title-md">Support contact channels shown to clients</div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-body-sm">Phone<input value={contacts.phone || ''} onChange={(e) => setContacts({ ...contacts, phone: e.target.value })} placeholder="+91 98xxxxxxx" className={field} /></label>
            <label className="flex flex-col gap-1 text-body-sm">WhatsApp number (with country code)<input value={contacts.whatsapp || ''} onChange={(e) => setContacts({ ...contacts, whatsapp: e.target.value })} placeholder="9198xxxxxxxx" className={field} /></label>
            <label className="flex flex-col gap-1 text-body-sm">Support hours<input value={contacts.hours || ''} onChange={(e) => setContacts({ ...contacts, hours: e.target.value })} className={field} /></label>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={saveContacts} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5"><Save className="w-4 h-4" /> Save channels</button>
            <span className="text-body-sm text-light-outline">Support email comes from Platform Settings ({contacts.email}). {savedMsg}</span>
          </div>
        </div>
      )}
    </div>
  );
}
