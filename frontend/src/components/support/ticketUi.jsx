import React from 'react';
import { AlarmClock, CheckCircle2, PauseCircle, XCircle } from 'lucide-react';

export const DONE = ['RESOLVED', 'CLOSED'];
export const ADMIN_STATUS_LABEL = { OPEN: 'Open', IN_PROGRESS: 'In progress', WAITING_ON_CUSTOMER: 'Waiting on customer', RESOLVED: 'Resolved', CLOSED: 'Closed' };
export const CLIENT_STATUS_LABEL = { ...ADMIN_STATUS_LABEL, WAITING_ON_CUSTOMER: 'Awaiting your reply' };

export function ticketStatusVariant(status) {
  return { OPEN: 'primary', IN_PROGRESS: 'warning', WAITING_ON_CUSTOMER: 'info', RESOLVED: 'success', CLOSED: 'neutral' }[status] || 'neutral';
}

export const timeOf = (at) => (at ? new Date(at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** 95 → "1h 35m", 3000 → "2d 2h". */
export function fmtMinutes(min) {
  if (min === null || min === undefined) return '—';
  const m = Math.abs(Math.round(min));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
  return `${Math.floor(m / 1440)}d${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)}h` : ''}`;
}

const SLA_STYLE = {
  BREACHED: 'bg-red-50 text-red-700 border-red-200',
  AT_RISK: 'bg-amber-50 text-amber-800 border-amber-200',
  OK: 'bg-slate-50 text-slate-600 border-slate-200',
  MET: 'bg-green-50 text-green-700 border-green-200',
  MISSED: 'bg-red-50 text-red-700 border-red-200',
};

/** Compact SLA chip for the agent desk. */
export function SlaBadge({ sla, compact = false }) {
  if (!sla) return null;
  const what = sla.target === 'FIRST_RESPONSE' ? 'reply' : 'resolve';
  let Icon = AlarmClock;
  let text;
  if (sla.target === 'DONE') { Icon = sla.state === 'MET' ? CheckCircle2 : XCircle; text = sla.state === 'MET' ? 'SLA met' : 'SLA missed'; }
  else if (sla.target === 'PAUSED') { Icon = PauseCircle; text = 'SLA paused'; }
  else if (sla.minutesLeft === null) text = 'No SLA';
  else if (sla.state === 'BREACHED') text = `${compact ? '' : `${what} `}overdue ${fmtMinutes(sla.minutesLeft)}`;
  else text = `${what} in ${fmtMinutes(sla.minutesLeft)}`;
  const style = sla.target === 'PAUSED' ? SLA_STYLE.OK : SLA_STYLE[sla.state] || SLA_STYLE.OK;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-label whitespace-nowrap ${style}`} title="Service-level target">
      <Icon className="w-3 h-3" /> {text}
    </span>
  );
}

/** Fill {{name}}, {{ticket}}, {{company}} in a saved reply. */
export function fillMacro(body, ticket) {
  const first = String(ticket?.requester_name || '').trim().split(/\s+/)[0] || 'there';
  return String(body || '')
    .replace(/\{\{\s*name\s*\}\}/gi, first)
    .replace(/\{\{\s*ticket\s*\}\}/gi, ticket?.ticket_number || 'your ticket')
    .replace(/\{\{\s*company\s*\}\}/gi, ticket?.client_name || 'your business');
}
