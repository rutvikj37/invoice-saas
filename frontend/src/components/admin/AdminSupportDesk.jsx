import React, { useEffect, useMemo, useRef, useState } from 'react';
import { confirmAction, toast, loadError } from '../ui/feedback.jsx';
import { ChevronDown, ChevronUp, Lock, MessageCircle, Pencil, Phone, Plus, RefreshCw, Save, Send, Tag, Trash2, UserCheck, X } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { Badge } from '../ui/Badge.jsx';
import { AttachmentList, FilePicker, toFormData } from '../support/Attachments.jsx';
import { ADMIN_STATUS_LABEL, DONE, SlaBadge, fillMacro, fmtMinutes, ticketStatusVariant, timeOf } from '../support/ticketUi.jsx';

const STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
const PRIORITY_RANK = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const label = (s) => ADMIN_STATUS_LABEL[s] || String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const field = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm';
const btn = 'h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-50';
const primaryBtn = 'h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-50';

function Metric({ label: l, value, hint }) {
  return (
    <div className="rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-3">
      <div className="text-body-sm text-light-outline">{l}</div>
      <div className="font-headline text-title-lg tabular-nums">{value}</div>
      {hint && <div className="text-[11px] text-light-outline">{hint}</div>}
    </div>
  );
}

function TagEditor({ tags, allTags, disabled, onSave }) {
  const [draft, setDraft] = useState('');
  const add = (raw) => {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || tags.includes(t)) { setDraft(''); return; }
    onSave([...tags, t]); setDraft('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Tag className="w-4 h-4 text-light-outline" />
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-light-surface-container px-2 py-0.5 text-[12px]">
          {t}<button type="button" disabled={disabled} onClick={() => onSave(tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`}><X className="w-3 h-3" /></button>
        </span>
      ))}
      <input
        list="support-tag-list" value={draft} disabled={disabled} onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(draft); } }}
        onBlur={() => draft && add(draft)} placeholder="Add tag…" className="h-7 w-28 px-2 rounded-md border border-light-outline-variant bg-light-surface text-[12px]"
      />
      <datalist id="support-tag-list">{allTags.map((t) => <option key={t} value={t} />)}</datalist>
    </div>
  );
}

function MacroManager({ macros, reload }) {
  const [editing, setEditing] = useState(null); // { id?, title, body }
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try {
      if (editing.id) await apiRequest(`/workspace/admin/support-macros/${editing.id}`, { method: 'PUT', body: editing });
      else await apiRequest('/workspace/admin/support-macros', { method: 'POST', body: editing });
      setEditing(null); reload();
    } catch (ex) { setErr(ex.message); }
  };
  const remove = async (m) => {
    if (!await confirmAction(`Delete the saved reply “${m.title}”?`)) return;
    await apiRequest(`/workspace/admin/support-macros/${m.id}`, { method: 'DELETE' }).catch((ex) => setErr(ex.message));
    reload();
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body-sm text-light-outline">Use <code>{'{{name}}'}</code>, <code>{'{{ticket}}'}</code> and <code>{'{{company}}'}</code> as placeholders.</p>
      <div className="divide-y divide-light-outline-variant rounded-md border border-light-outline-variant">
        {macros.map((m) => (
          <div key={m.id} className="flex items-start justify-between gap-3 p-3">
            <div className="min-w-0">
              <div className="font-title text-title-sm">{m.title}</div>
              <div className="text-body-sm text-light-outline line-clamp-2 whitespace-pre-wrap">{m.body}</div>
            </div>
            <div className="flex gap-1 shrink-0">
              <button type="button" onClick={() => setEditing(m)} className="p-1.5" aria-label={`Edit ${m.title}`}><Pencil className="w-4 h-4" /></button>
              <button type="button" onClick={() => remove(m)} className="p-1.5 text-light-error" aria-label={`Delete ${m.title}`}><Trash2 className="w-4 h-4" /></button>
            </div>
          </div>
        ))}
        {!macros.length && <div className="p-3 text-body-sm text-light-outline">No saved replies yet.</div>}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2 rounded-md border border-light-primary p-3">
          <input value={editing.title} maxLength={80} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Title, e.g. Need screenshot" className={field} />
          <textarea rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} placeholder="Reply text…" className="p-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          {err && <div className="text-body-sm text-light-error">{err}</div>}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={!editing.title.trim() || !editing.body.trim()} className={primaryBtn}><Save className="w-4 h-4" /> Save reply</button>
            <button type="button" onClick={() => setEditing(null)} className={btn}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setEditing({ title: '', body: '' })} className={`${btn} self-start`}><Plus className="w-4 h-4" /> New saved reply</button>
      )}
    </div>
  );
}

export function AdminSupportDesk() {
  const [data, setData] = useState({ tickets: [], stats: {}, metrics: {}, tags: [] });
  const [filter, setFilter] = useState('ACTIVE');
  const [tagFilter, setTagFilter] = useState('');
  const [sort, setSort] = useState('PRIORITY');
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(null);
  const [history, setHistory] = useState([]);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]);
  const [err, setErr] = useState('');
  const composeRef = useRef(null);
  const threadEnd = useRef(null);
  const [contacts, setContacts] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [agents, setAgents] = useState([]);
  const [me, setMe] = useState(null);
  const [macros, setMacros] = useState([]);
  const [panel, setPanel] = useState('');

  const load = () => apiRequest('/workspace/admin/support-tickets').then(setData).catch(loadError);
  const loadMacros = () => apiRequest('/workspace/admin/support-macros').then((d) => setMacros(d.macros || [])).catch(() => {});
  useEffect(() => {
    load();
    loadMacros();
    apiRequest('/workspace/admin/support-contacts').then((d) => setContacts(d.contacts)).catch(() => {});
    apiRequest('/workspace/admin/support-agents').then((d) => setAgents(d.agents || [])).catch(() => {});
    apiRequest('/auth/me').then((d) => setMe(d.user || null)).catch(() => {});
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);

  const tickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data.tickets || []).filter((t) => {
      const done = DONE.includes(t.status);
      if (filter === 'ACTIVE' && done) return false;
      if (filter === 'UNREAD' && !t.unread_by_admin) return false;
      if (filter === 'MINE' && (done || Number(t.assigned_user_id) !== Number(me?.id))) return false;
      if (filter === 'UNASSIGNED' && (done || t.assigned_user_id || t.assigned_to)) return false;
      if (filter === 'BREACHED' && t.sla?.state !== 'BREACHED') return false;
      if (filter === 'AT_RISK' && t.sla?.state !== 'AT_RISK') return false;
      if (STATUSES.includes(filter) && t.status !== filter) return false;
      if (tagFilter && !(t.tags || []).includes(tagFilter)) return false;
      if (!q) return true;
      return [t.ticket_number, t.subject, t.client_name, t.client_gstin, t.branch_name, t.branch_code, t.requester_email, t.requester_name, ...(t.tags || [])].some((v) => String(v || '').toLowerCase().includes(q));
    });
    const due = (t) => (t.sla?.minutesLeft ?? Number.MAX_SAFE_INTEGER);
    const last = (t) => new Date(t.last_message_at || t.created_at).getTime();
    const sorters = {
      PRIORITY: (a, b) => (b.unread_by_admin - a.unread_by_admin) || (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) || (due(a) - due(b)),
      SLA: (a, b) => due(a) - due(b),
      RECENT: (a, b) => last(b) - last(a),
      OLDEST: (a, b) => new Date(a.created_at) - new Date(b.created_at),
    };
    return [...list].sort(sorters[sort] || sorters.PRIORITY);
  }, [data, filter, tagFilter, sort, search, me]);
  const active = (data.tickets || []).find((t) => t.id === activeId) || null;

  useEffect(() => { threadEnd.current?.scrollIntoView({ block: 'end' }); }, [activeId, active?.messages?.length]);

  const open = (t) => {
    setActiveId(t.id); setReply(''); setInternal(false); setFiles([]); setErr(''); setHistory([]);
    apiRequest(`/workspace/admin/support-tickets/${t.id}`).then((d) => setHistory(d.history || [])).catch(() => {});
    if (t.unread_by_admin) {
      apiRequest(`/workspace/admin/support-tickets/${t.id}/read`, { method: 'POST' }).catch(() => {});
      setData((d) => ({ ...d, tickets: d.tickets.map((x) => (x.id === t.id ? { ...x, unread_by_admin: 0 } : x)) }));
    }
  };

  const update = async (body) => {
    if (!active) return;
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
  const m = data.metrics || {};
  const wa = String(active?.contact_phone || active?.requester_phone || '').replace(/[^\d]/g, '');
  const queues = [
    ['Unread', s.unread, 'UNREAD'], ['SLA breached', s.breached, 'BREACHED'], ['At risk', s.atRisk, 'AT_RISK'], ['Unassigned', s.unassigned, 'UNASSIGNED'],
    ['Mine', s.mine, 'MINE'], ['Open', s.open, 'OPEN'], ['In progress', s.inProgress, 'IN_PROGRESS'], ['Waiting on customer', s.waiting, 'WAITING_ON_CUSTOMER'],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
        {queues.map(([l, v, f]) => (
          <button key={f} type="button" onClick={() => setFilter(f)} className={`text-left rounded-lg border p-3 bg-light-surface-container-lowest ${filter === f ? 'border-light-primary ring-1 ring-light-primary' : 'border-light-outline-variant'}`}>
            <div className="text-body-sm text-light-outline truncate">{l}</div>
            <div className={`font-headline text-title-lg tabular-nums ${(f === 'BREACHED' && v) ? 'text-light-error' : (f === 'AT_RISK' && v) ? 'text-amber-700' : ''}`}>{v || 0}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <Metric label="Tickets (30 days)" value={m.created ?? 0} />
        <Metric label="Avg first response" value={fmtMinutes(m.avgFirstResponseMin)} />
        <Metric label="Avg resolution time" value={fmtMinutes(m.avgResolutionMin)} />
        <Metric label="First reply within SLA" value={m.firstResponseSlaPct == null ? '—' : `${m.firstResponseSlaPct}%`} />
        <Metric label="Customer satisfaction" value={m.csat == null ? '—' : `${m.csat} / 5`} hint={m.rated ? `${m.rated} rating${m.rated === 1 ? '' : 's'}` : 'No ratings yet'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
          <div className="flex flex-col gap-2 p-3 border-b border-light-outline-variant">
            <div className="flex gap-2">
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ticket, client, GSTIN, email, tag…" className={`${field} flex-1 min-w-0`} />
              <button type="button" onClick={load} className="p-2" aria-label="Refresh"><RefreshCw className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={filter} onChange={(e) => setFilter(e.target.value)} className={field} aria-label="Queue">
                <option value="ACTIVE">All active</option><option value="UNREAD">Unread</option><option value="MINE">Assigned to me</option>
                <option value="UNASSIGNED">Unassigned</option><option value="BREACHED">SLA breached</option><option value="AT_RISK">SLA at risk</option>
                {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                <option value="ALL">Everything</option>
              </select>
              <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className={field} aria-label="Tag">
                <option value="">Any tag</option>
                {(data.tags || []).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={sort} onChange={(e) => setSort(e.target.value)} className={field} aria-label="Sort">
                <option value="PRIORITY">Priority</option><option value="SLA">SLA due</option><option value="RECENT">Last activity</option><option value="OLDEST">Oldest first</option>
              </select>
            </div>
          </div>
          <div className="divide-y divide-light-outline-variant max-h-[680px] overflow-y-auto">
            {tickets.length === 0 && <div className="p-8 text-center text-body-sm text-light-outline">No tickets in this view.</div>}
            {tickets.map((t) => (
              <button key={t.id} type="button" onClick={() => open(t)} className={`w-full text-left p-3.5 hover:bg-light-surface-container ${activeId === t.id ? 'bg-light-surface-container' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {t.unread_by_admin ? <span className="w-2 h-2 rounded-full bg-light-error shrink-0" title="Unread" /> : null}
                    <span className="font-mono text-mono-sm text-light-primary shrink-0">{t.ticket_number}</span>
                    <span className="font-title text-title-sm truncate">{t.subject}</span>
                  </div>
                  {(t.priority === 'URGENT' || t.priority === 'HIGH') && <Badge variant="error">{t.priority}</Badge>}
                </div>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="text-body-sm text-light-outline truncate">{t.client_name}{t.branch_name ? ` · ${t.branch_name}` : ''} · {t.category}</span>
                  <span className="text-[11px] text-light-outline shrink-0">{timeOf(t.last_message_at || t.created_at)}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Badge variant={ticketStatusVariant(t.status)}>{label(t.status)}</Badge>
                  <SlaBadge sla={t.sla} compact />
                  {t.assigned_to ? <span className="text-[11px] text-light-outline">→ {t.assigned_to}</span> : !DONE.includes(t.status) && <span className="text-[11px] text-amber-700">Unassigned</span>}
                  {(t.tags || []).map((x) => <span key={x} className="rounded-full bg-light-surface-container px-1.5 text-[10px]">{x}</span>)}
                </div>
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
                  <SlaBadge sla={active.sla} />
                </div>
                <div className="text-body-sm text-light-outline">
                  {active.client_name}{active.client_gstin ? ` (${active.client_gstin})` : ''}{active.branch_name ? ` · ${active.branch_name} branch${active.branch_city ? `, ${active.branch_city}` : ''}${active.branch_gstin ? ` (${active.branch_gstin})` : ''}` : ''} · {active.requester_name} &lt;{active.requester_email}&gt;
                  {active.context?.plan ? ` · ${active.context.plan} (${active.context.planStatus})` : ''}
                  {active.context?.page ? ` · from ${active.context.page}` : ''}
                  {active.context?.relatedTicket ? ` · follow-up to ${active.context.relatedTicket}` : ''}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-body-sm">
                  <span>Prefers: <b>{label(active.preferred_channel)}</b></span>
                  {(active.contact_phone || active.requester_phone) && (
                    <>
                      <a href={`tel:${active.contact_phone || active.requester_phone}`} className="inline-flex items-center gap-1 rounded border border-light-outline-variant px-2 py-0.5"><Phone className="w-3.5 h-3.5" /> {active.contact_phone || active.requester_phone}</a>
                      {wa && <a href={`https://wa.me/${wa.length === 10 ? `91${wa}` : wa}?text=${encodeURIComponent(`Hi ${active.requester_name || ''}, this is TechX Support about ticket ${active.ticket_number}.`)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded border border-green-300 text-green-700 px-2 py-0.5"><MessageCircle className="w-3.5 h-3.5" /> WhatsApp</a>}
                    </>
                  )}
                  {active.reopened_count > 0 && <span className="text-amber-700">· Reopened {active.reopened_count}×</span>}
                  {active.rating && <span>· Rated {active.rating}/5{active.rating_comment ? `: “${active.rating_comment}”` : ''}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <select value={active.status} disabled={busy} onChange={(e) => update({ status: e.target.value })} className={field} aria-label="Status">
                    {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                  </select>
                  <select value={active.priority} disabled={busy} onChange={(e) => update({ priority: e.target.value })} className={field} aria-label="Priority">
                    {PRIORITIES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
                  </select>
                  <select value={active.assigned_user_id || ''} disabled={busy} onChange={(e) => update({ assignedUserId: e.target.value || null })} className={`${field} max-w-[180px]`} aria-label="Assignee">
                    <option value="">{active.assigned_to && !active.assigned_user_id ? `${active.assigned_to} (legacy)` : 'Unassigned'}</option>
                    {agents.map((a) => <option key={a.id} value={a.id}>{a.full_name || a.email}</option>)}
                  </select>
                  {me && Number(active.assigned_user_id) !== Number(me.id) && (
                    <button type="button" disabled={busy} onClick={() => update({ assignedUserId: me.id })} className={btn}><UserCheck className="w-4 h-4" /> Assign to me</button>
                  )}
                </div>
                <TagEditor key={active.id} tags={active.tags || []} allTags={data.tags || []} disabled={busy} onSave={(tags) => update({ tags })} />
                {history.length > 0 && (
                  <details className="text-body-sm">
                    <summary className="cursor-pointer text-light-outline">{history.length} other ticket{history.length === 1 ? '' : 's'} from this client</summary>
                    <div className="mt-1 flex flex-col gap-1">
                      {history.map((h) => (
                        <button key={h.id} type="button" onClick={() => { const t = (data.tickets || []).find((x) => x.id === h.id); if (t) open(t); }} className="text-left hover:underline">
                          <span className="font-mono text-light-primary">{h.ticket_number}</span> {h.subject} <span className="text-light-outline">· {label(h.status)}</span>
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>

              <div className="p-4 flex flex-col gap-3 max-h-[460px] overflow-y-auto">
                {(active.messages || []).map((msg, i) => msg.role === 'SYSTEM' ? (
                  <div key={i} className={`text-center text-[12px] ${msg.internal ? 'text-amber-800' : 'text-light-outline'}`}>
                    {msg.internal && <Lock className="inline w-3 h-3 mr-1" />}{msg.text} · {timeOf(msg.at)}
                  </div>
                ) : (
                  <div key={i} className={`flex ${msg.role === 'ADMIN' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-xl px-3.5 py-2.5 ${msg.internal ? 'bg-amber-50 border border-amber-200' : msg.role === 'ADMIN' ? 'bg-light-primary text-light-on-primary' : 'bg-light-surface-container'}`}>
                      <div className="text-[11px] font-label mb-0.5 opacity-80">{msg.internal ? <span className="inline-flex items-center gap-1 text-amber-800"><Lock className="w-3 h-3" /> Internal note · {msg.sender}</span> : msg.sender}</div>
                      {msg.text && <div className="whitespace-pre-wrap text-body-sm">{msg.text}</div>}
                      <AttachmentList items={msg.attachments} dark={msg.role === 'ADMIN' && !msg.internal} urlFor={(a) => `/workspace/admin/support-attachments/${a.id}`} />
                      <div className="text-[10px] opacity-70 mt-1 text-right">{timeOf(msg.at)}</div>
                    </div>
                  </div>
                ))}
                <div ref={threadEnd} />
              </div>

              <div ref={composeRef} className="border-t border-light-outline-variant p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-md bg-light-surface-container p-0.5 text-label-md font-label">
                    <button type="button" onClick={() => setInternal(false)} className={`px-3 py-1 rounded ${!internal ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}>Reply</button>
                    <button type="button" onClick={() => setInternal(true)} className={`px-3 py-1 rounded inline-flex items-center gap-1 ${internal ? 'bg-amber-100 text-amber-900 shadow-sm' : ''}`}><Lock className="w-3 h-3" /> Internal note</button>
                  </div>
                  {macros.length > 0 && (
                    <select value="" onChange={(e) => { const mc = macros.find((x) => String(x.id) === e.target.value); if (mc) setReply((r) => (r ? `${r}\n\n` : '') + fillMacro(mc.body, active)); }} className={`${field} h-8`} aria-label="Insert saved reply">
                      <option value="">Insert saved reply…</option>
                      {macros.map((mc) => <option key={mc.id} value={mc.id}>{mc.title}</option>)}
                    </select>
                  )}
                </div>
                <textarea rows={4} value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (reply.trim() || files.length)) update({ reply, internal }); }} placeholder={internal ? 'Internal note (the customer will not see this)…' : 'Reply to the customer… (Ctrl/⌘+Enter to send)'} className={`p-3 rounded-md border text-body-sm ${internal ? 'border-amber-300 bg-amber-50' : 'border-light-outline-variant bg-light-surface'}`} />
                <FilePicker files={files} setFiles={setFiles} onError={setErr} pasteTarget={composeRef} />
                {err && <div className="rounded-md bg-light-error-container px-3 py-2 text-body-sm text-light-on-error-container">{err}</div>}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!internal && <button type="button" disabled={busy || (!reply.trim() && !files.length)} onClick={() => update({ reply, status: 'IN_PROGRESS' })} className={btn}>Send & keep in progress</button>}
                  {!internal && <button type="button" disabled={busy || (!reply.trim() && !files.length)} onClick={() => update({ reply, status: 'RESOLVED' })} className={btn}>Send & resolve</button>}
                  <button type="button" disabled={busy || (!reply.trim() && !files.length)} onClick={() => update({ reply, internal })} className={primaryBtn}><Send className="w-4 h-4" /> {internal ? 'Add note' : 'Send reply'}</button>
                </div>
                {!internal && <div className="text-[11px] text-light-outline text-right">“Send reply” sets the ticket to Waiting on customer and emails them.</div>}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl">
        <button type="button" onClick={() => setPanel(panel === 'MACROS' ? '' : 'MACROS')} className="w-full flex items-center justify-between p-4 font-title text-title-md">
          Saved replies ({macros.length}) {panel === 'MACROS' ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </button>
        {panel === 'MACROS' && <div className="px-4 pb-4"><MacroManager macros={macros} reload={loadMacros} /></div>}
      </div>

      {contacts && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl">
          <button type="button" onClick={() => setPanel(panel === 'CONTACTS' ? '' : 'CONTACTS')} className="w-full flex items-center justify-between p-4 font-title text-title-md">
            Support contact channels shown to clients {panel === 'CONTACTS' ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
          </button>
          {panel === 'CONTACTS' && (
            <div className="px-4 pb-4 flex flex-col gap-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1 text-body-sm">Phone<input value={contacts.phone || ''} onChange={(e) => setContacts({ ...contacts, phone: e.target.value })} placeholder="+91 98xxxxxxx" className={field} /></label>
                <label className="flex flex-col gap-1 text-body-sm">WhatsApp number (with country code)<input value={contacts.whatsapp || ''} onChange={(e) => setContacts({ ...contacts, whatsapp: e.target.value })} placeholder="9198xxxxxxxx" className={field} /></label>
                <label className="flex flex-col gap-1 text-body-sm">Support hours<input value={contacts.hours || ''} onChange={(e) => setContacts({ ...contacts, hours: e.target.value })} className={field} /></label>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" onClick={saveContacts} className={primaryBtn}><Save className="w-4 h-4" /> Save channels</button>
                <span className="text-body-sm text-light-outline">Support email (new-ticket alerts go here) comes from Platform Settings ({contacts.email}). {savedMsg}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
