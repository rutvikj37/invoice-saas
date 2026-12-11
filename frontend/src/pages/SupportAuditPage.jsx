import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Clock, LifeBuoy, Mail, MessageCircle, Phone, Plus, Send, Star } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate } from '../utils/format.js';
import { AttachmentList, FilePicker, toFormData } from '../components/support/Attachments.jsx';

const STATUS_LABEL = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_ON_CUSTOMER: 'Awaiting your reply', RESOLVED: 'Resolved' };
const PRIORITY_HINT = { LOW: 'General question', MEDIUM: 'Affects my work', HIGH: 'Blocking an important task', URGENT: 'Cannot bill / filing due today' };
const timeOf = (at) => (at ? new Date(at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const input = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm';
const EMPTY = { subject: '', category: 'GST & Billing', priority: 'MEDIUM', message: '', preferredChannel: 'IN_APP', contactPhone: '' };

function ContactCards({ contacts }) {
  if (!contacts) return null;
  const wa = String(contacts.whatsapp || '').replace(/[^\d]/g, '');
  const cards = [
    wa && { icon: MessageCircle, title: 'WhatsApp', sub: 'Fastest reply', href: `https://wa.me/${wa}?text=${encodeURIComponent('Hi TechX Support, I need help with ')}`, cls: 'text-green-700 bg-green-50' },
    contacts.phone && { icon: Phone, title: 'Call us', sub: contacts.phone, href: `tel:${contacts.phone}`, cls: 'text-sky-700 bg-sky-50' },
    contacts.email && { icon: Mail, title: 'Email', sub: contacts.email, href: `mailto:${contacts.email}`, cls: 'text-violet-700 bg-violet-50' },
  ].filter(Boolean);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {cards.map((c) => (
        <a key={c.title} href={c.href} target={c.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer" className="flex items-center gap-3 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-4 hover:border-light-primary">
          <span className={`rounded-lg p-2 ${c.cls}`}><c.icon className="w-5 h-5" /></span>
          <span className="min-w-0">
            <span className="block font-title text-title-sm">{c.title}</span>
            <span className="block truncate text-body-sm text-light-outline">{c.sub}</span>
          </span>
        </a>
      ))}
      <div className="flex items-center gap-3 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-4">
        <span className="rounded-lg p-2 text-amber-700 bg-amber-50"><Clock className="w-5 h-5" /></span>
        <span>
          <span className="block font-title text-title-sm">Support hours</span>
          <span className="block text-body-sm text-light-outline">{contacts.hours}</span>
        </span>
      </div>
    </div>
  );
}

function Thread({ ticket, onBack, onChanged }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const formRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [rating, setRating] = useState(0);
  const [err, setErr] = useState('');
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [ticket.messages?.length]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() && !files.length) return;
    setBusy(true); setErr('');
    try {
      const d = files.length
        ? await apiRequest(`/workspace/support-tickets/${ticket.id}/reply`, { method: 'POST', body: toFormData({ text }, files), isFormData: true })
        : await apiRequest(`/workspace/support-tickets/${ticket.id}/reply`, { method: 'POST', body: { text } });
      setText(''); setFiles([]); onChanged(d.ticket);
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  const resolve = async () => {
    setBusy(true);
    try {
      const d = await apiRequest(`/workspace/support-tickets/${ticket.id}/resolve`, { method: 'POST', body: { rating } });
      onChanged(d.ticket);
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col rounded-xl border border-light-outline-variant bg-light-surface-container-lowest min-h-[480px]">
      <div className="flex items-start gap-2 border-b border-light-outline-variant p-4">
        <button type="button" onClick={onBack} className="lg:hidden p-1 -ml-1" aria-label="Back"><ArrowLeft className="w-5 h-5" /></button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-mono-sm text-light-primary">{ticket.ticket_number}</span>
            <Badge variant={ticket.status === 'WAITING_ON_CUSTOMER' ? 'warning' : statusVariant(ticket.status)}>{STATUS_LABEL[ticket.status] || ticket.status}</Badge>
            {ticket.priority === 'URGENT' || ticket.priority === 'HIGH' ? <Badge variant="error">{ticket.priority}</Badge> : null}
          </div>
          <div className="font-title text-title-md mt-0.5">{ticket.subject}</div>
          <div className="text-body-sm text-light-outline">{ticket.category} · opened {formatDate(ticket.created_at)}</div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 max-h-[60vh]">
        {(ticket.messages || []).map((m, i) => m.role === 'SYSTEM' ? (
          <div key={i} className="text-center text-body-sm text-light-outline">{m.text} · {timeOf(m.at)}</div>
        ) : (
          <div key={i} className={`flex ${m.role === 'USER' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-xl px-3.5 py-2.5 ${m.role === 'USER' ? 'bg-light-primary text-light-on-primary' : 'bg-light-surface-container'}`}>
              <div className={`text-[11px] font-label mb-0.5 ${m.role === 'USER' ? 'opacity-80' : 'text-light-primary'}`}>{m.role === 'USER' ? 'You' : `${m.sender || 'Support'} · TechX Support`}</div>
              {m.text && <div className="whitespace-pre-wrap text-body-sm">{m.text}</div>}
              <AttachmentList items={m.attachments} dark={m.role === 'USER'} urlFor={(a) => `/workspace/support-tickets/${ticket.id}/attachments/${a.id}`} />
              <div className="text-[10px] opacity-70 mt-1 text-right">{timeOf(m.at)}</div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {err && <div className="mx-4 mb-2 rounded-md bg-light-error-container px-3 py-2 text-body-sm text-light-on-error-container">{err}</div>}
      <form ref={formRef} onSubmit={send} className="border-t border-light-outline-variant p-3 flex flex-col gap-2">
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={ticket.status === 'RESOLVED' ? 'Still need help? Reply to reopen this ticket…' : 'Write a reply…'} className="p-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(e); }} />
        <FilePicker files={files} setFiles={setFiles} onError={setErr} pasteTarget={formRef} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          {ticket.status !== 'RESOLVED' ? (
            <div className="flex items-center gap-1.5 text-body-sm">
              <span className="text-light-outline">Solved?</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} stars`}><Star className={`w-4 h-4 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-light-outline'}`} /></button>
              ))}
              <button type="button" disabled={busy} onClick={resolve} className="ml-1 inline-flex items-center gap-1 h-8 px-3 rounded-md border border-light-outline-variant font-label text-label-md"><CheckCircle2 className="w-4 h-4" /> Mark resolved</button>
            </div>
          ) : (
            <span className="text-body-sm text-light-outline">{ticket.rating ? `You rated this ${ticket.rating}/5. Thank you!` : 'This ticket is resolved.'}</span>
          )}
          <button type="submit" disabled={busy || (!text.trim() && !files.length)} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-50"><Send className="w-4 h-4" /> Send</button>
        </div>
      </form>
    </div>
  );
}

export function SupportAuditPage() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('TICKETS');
  const [tickets, setTickets] = useState([]);
  const [meta, setMeta] = useState(null);
  const [logs, setLogs] = useState([]);
  const [filter, setFilter] = useState('ACTIVE');
  const [active, setActive] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [newFiles, setNewFiles] = useState([]);
  const newFormRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');

  const loadList = () => apiRequest('/workspace/support-tickets').then((d) => setTickets(d.tickets || [])).catch(() => {});
  const openTicket = async (id) => {
    setCreating(false);
    try {
      const d = await apiRequest(`/workspace/support-tickets/${id}`);
      setActive(d.ticket);
      setTickets((list) => list.map((t) => (t.id === d.ticket.id ? { ...t, unread_by_user: 0 } : t)));
      setParams({ ticket: String(id) }, { replace: true });
    } catch (ex) { setErr(ex.message); }
  };

  useEffect(() => {
    loadList();
    apiRequest('/workspace/support/meta').then(setMeta).catch(() => {});
    apiRequest('/workspace/audit-logs').then((d) => setLogs(d.logs || [])).catch(() => {});
    const id = params.get('ticket');
    if (id) openTicket(id);
    // Pick up replies from the team without a page refresh.
    const timer = setInterval(loadList, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => {
      apiRequest(`/workspace/support-tickets/${active.id}`).then((d) => setActive((cur) => (cur?.id === d.ticket.id ? d.ticket : cur))).catch(() => {});
    }, 20000);
    return () => clearInterval(timer);
  }, [active?.id]);

  const shown = useMemo(() => tickets.filter((t) => (filter === 'ALL' ? true : filter === 'RESOLVED' ? t.status === 'RESOLVED' : t.status !== 'RESOLVED')), [tickets, filter]);
  const unread = tickets.filter((t) => t.unread_by_user).length;

  const createTicket = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const body = { ...form, context: { page: document.referrer ? new URL(document.referrer).pathname : '' } };
      const d = newFiles.length
        ? await apiRequest('/workspace/support-tickets', { method: 'POST', body: toFormData(body, newFiles), isFormData: true })
        : await apiRequest('/workspace/support-tickets', { method: 'POST', body });
      setForm(EMPTY); setNewFiles([]); setCreating(false); setNotice(d.message || 'Ticket created.');
      await loadList();
      setActive(d.ticket);
      setParams({ ticket: String(d.ticket.id) }, { replace: true });
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const onChanged = (t) => {
    setActive(t);
    loadList();
  };

  const right = creating ? (
    <form ref={newFormRef} onSubmit={createTicket} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setCreating(false)} className="lg:hidden p-1 -ml-1" aria-label="Back"><ArrowLeft className="w-5 h-5" /></button>
        <h2 className="font-title text-title-md">New support request</h2>
      </div>
      <input type="text" required maxLength={200} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Short summary, e.g. GSTR-1 export shows wrong total" className={input} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-body-sm">Topic
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={input}>
            {(meta?.categories || ['GST & Billing']).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-body-sm">How urgent?
          <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={input}>
            {(meta?.priorities || ['LOW', 'MEDIUM', 'HIGH', 'URGENT']).map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()} — {PRIORITY_HINT[p]}</option>)}
          </select>
        </label>
      </div>
      <textarea rows={5} required maxLength={5000} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="What happened, what you expected, and the invoice/bill number if any…" className="p-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
      <FilePicker files={newFiles} setFiles={setNewFiles} onError={setErr} pasteTarget={newFormRef} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-body-sm">Reach me by
          <select value={form.preferredChannel} onChange={(e) => setForm({ ...form, preferredChannel: e.target.value })} className={input}>
            <option value="IN_APP">Reply here in the app</option>
            <option value="PHONE">Phone call</option>
            <option value="WHATSAPP">WhatsApp</option>
          </select>
        </label>
        {form.preferredChannel !== 'IN_APP' && (
          <label className="flex flex-col gap-1 text-body-sm">Mobile number
            <input type="tel" required maxLength={20} value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} placeholder="+91…" className={input} />
          </label>
        )}
      </div>
      {err && <div className="rounded-md bg-light-error-container px-3 py-2 text-body-sm text-light-on-error-container">{err}</div>}
      <button type="submit" disabled={busy} className="h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center justify-center gap-1.5 disabled:opacity-60">
        <Send className="w-4 h-4" /> {busy ? 'Sending…' : 'Submit ticket'}
      </button>
    </form>
  ) : active ? (
    <Thread ticket={active} onBack={() => { setActive(null); setParams({}, { replace: true }); }} onChanged={onChanged} />
  ) : (
    <div className="hidden lg:flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-light-outline-variant p-10 text-center min-h-[480px]">
      <LifeBuoy className="w-10 h-10 text-light-primary" />
      <div className="font-title text-title-md">How can we help?</div>
      <p className="text-body-sm text-light-outline max-w-sm">Raise a ticket and chat with our support team right here. You'll get a notification as soon as we reply.</p>
      <button type="button" onClick={() => setCreating(true)} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5"><Plus className="w-4 h-4" /> New ticket</button>
    </div>
  );

  const hasDetail = creating || active;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Help Center</h1>
          <p className="text-body-md text-light-on-surface-variant">Talk to the TechX support team, track your tickets, and review workspace activity.</p>
        </div>
        {tab === 'TICKETS' && (
          <button type="button" onClick={() => { setCreating(true); setActive(null); setErr(''); }} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5"><Plus className="w-4 h-4" /> New ticket</button>
        )}
      </div>

      {notice && <div className="rounded-md bg-green-50 border border-green-200 px-3 py-2 text-body-sm text-green-800" onClick={() => setNotice('')}>{notice}</div>}

      <div className="flex rounded-md bg-light-surface-container p-1 w-fit">
        <button type="button" onClick={() => setTab('TICKETS')} className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === 'TICKETS' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>
          Support ({tickets.length}){unread ? <span className="ml-1.5 rounded-full bg-light-error px-1.5 text-[10px] text-white">{unread} new</span> : null}
        </button>
        <button type="button" onClick={() => setTab('AUDIT')} className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === 'AUDIT' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>
          Audit Logs ({logs.length})
        </button>
      </div>

      {tab === 'TICKETS' ? (
        <>
          <ContactCards contacts={meta?.contacts} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className={`lg:col-span-5 flex flex-col gap-3 ${hasDetail ? 'hidden lg:flex' : ''}`}>
              <div className="flex gap-1 text-label-md font-label">
                {[['ACTIVE', 'Active'], ['RESOLVED', 'Resolved'], ['ALL', 'All']].map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setFilter(k)} className={`px-3 py-1 rounded-full border ${filter === k ? 'border-light-primary text-light-primary bg-light-primary/5' : 'border-light-outline-variant'}`}>{l}</button>
                ))}
              </div>
              {shown.length === 0 && (
                <div className="rounded-lg border border-dashed border-light-outline-variant p-6 text-center text-body-sm text-light-outline">
                  {filter === 'ACTIVE' ? 'No open tickets. Need help? Start a new ticket.' : 'Nothing here yet.'}
                </div>
              )}
              {shown.map((t) => (
                <button key={t.id} type="button" onClick={() => openTicket(t.id)} className={`text-left bg-light-surface-container-lowest border rounded-lg p-4 hover:border-light-primary ${active?.id === t.id ? 'border-light-primary' : 'border-light-outline-variant'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {t.unread_by_user ? <span className="w-2 h-2 rounded-full bg-light-error shrink-0" title="New reply" /> : null}
                      <span className="font-title text-title-sm truncate">{t.subject}</span>
                    </div>
                    <Badge variant={t.status === 'WAITING_ON_CUSTOMER' ? 'warning' : statusVariant(t.status)}>{STATUS_LABEL[t.status] || t.status}</Badge>
                  </div>
                  <div className="text-body-sm text-light-outline mt-0.5">{t.ticket_number} · {t.category} · {timeOf(t.last_message_at || t.created_at)}</div>
                  {t.last_message && (
                    <div className="text-body-sm mt-1.5 line-clamp-2 text-light-on-surface-variant">
                      <span className="font-medium">{t.last_message.role === 'ADMIN' ? 'Support: ' : 'You: '}</span>{t.last_message.text}
                    </div>
                  )}
                </button>
              ))}
            </div>
            <div className={`lg:col-span-7 ${hasDetail ? '' : 'hidden lg:block'}`}>{right}</div>
          </div>
        </>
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
