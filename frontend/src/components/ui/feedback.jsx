import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

// App-wide toasts and confirm dialogs. Call toast.error(...) / await confirmAction(...)
// from anywhere; <FeedbackHost /> (mounted once in App) renders them.

let listeners = [];
let state = { toasts: [], confirm: null };
let seq = 0;
const emit = () => listeners.forEach((l) => l(state));
const set = (patch) => {
  state = { ...state, ...patch };
  emit();
};

function push(message, type = 'info', ms) {
  const text = String(message || '').trim();
  if (!text) return;
  // Same message already on screen: don't stack duplicates.
  if (state.toasts.some((t) => t.text === text)) return;
  const id = ++seq;
  set({ toasts: [...state.toasts, { id, text, type }].slice(-4) });
  setTimeout(() => dismiss(id), ms ?? (type === 'error' ? 6000 : 3500));
}
function dismiss(id) {
  set({ toasts: state.toasts.filter((t) => t.id !== id) });
}

export const toast = (msg) => push(msg, 'info');
toast.info = (msg) => push(msg, 'info');
toast.success = (msg) => push(msg, 'success');
toast.warning = (msg) => push(msg, 'warning');
toast.error = (msg) => push(msg, 'error');

/** Catch handler for data loads: shows the server message instead of failing silently. */
export const loadError = (err) => push(err?.message || 'Could not load data. Check your connection and try again.', 'error');

/**
 * Promise-based replacement for window.confirm.
 * confirmAction('Delete X?', { title, confirmLabel, danger })
 */
export function confirmAction(message, opts = {}) {
  return new Promise((resolve) => {
    if (state.confirm) state.confirm.resolve(false);
    set({
      confirm: {
        message,
        title: opts.title || (opts.danger === false ? 'Please confirm' : 'Are you sure?'),
        confirmLabel: opts.confirmLabel || guessLabel(message),
        danger: opts.danger !== false,
        resolve,
      },
    });
  });
}

function guessLabel(message = '') {
  const m = String(message).trim().match(/^(Permanently delete|Delete|Remove|Cancel|Reverse|Undo|Clear|Start)\b/i);
  if (!m) return 'Confirm';
  const word = m[1].toLowerCase() === 'permanently delete' ? 'Delete' : m[1];
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
}

const TOAST_STYLE = {
  info: { cls: 'border-light-outline-variant', icon: Info, iconCls: 'text-light-primary' },
  success: { cls: 'border-success/40', icon: CheckCircle2, iconCls: 'text-success' },
  warning: { cls: 'border-warning/40', icon: AlertTriangle, iconCls: 'text-warning' },
  error: { cls: 'border-light-error/40', icon: XCircle, iconCls: 'text-light-error' },
};

export function FeedbackHost() {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.push(setS);
    return () => {
      listeners = listeners.filter((l) => l !== setS);
    };
  }, []);

  return (
    <>
      <div className="fixed z-[200] bottom-4 left-1/2 -translate-x-1/2 sm:left-auto sm:right-4 sm:translate-x-0 flex flex-col gap-2 w-[calc(100%-2rem)] sm:w-96 no-print" aria-live="polite">
        {s.toasts.map((t) => {
          const st = TOAST_STYLE[t.type] || TOAST_STYLE.info;
          const Icon = st.icon;
          return (
            <div key={t.id} role={t.type === 'error' ? 'alert' : 'status'} className={`animate-fade-up flex items-start gap-3 px-4 py-3 rounded-lg border bg-light-surface-container-lowest shadow-floating text-body-sm text-light-on-surface ${st.cls}`}>
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${st.iconCls}`} />
              <span className="flex-1 whitespace-pre-line">{t.text}</span>
              <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="p-0.5 rounded hover:bg-light-surface-container">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      {s.confirm && <ConfirmDialog c={s.confirm} />}
    </>
  );
}

function ConfirmDialog({ c }) {
  const okRef = useRef(null);
  const close = (v) => {
    set({ confirm: null });
    c.resolve(v);
  };
  useEffect(() => {
    const prev = document.activeElement;
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') close(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c]);
  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center p-4 no-print" role="alertdialog" aria-modal="true" aria-label={c.title}>
      <div className="fixed inset-0 bg-black/40" onClick={() => close(false)} />
      <div className="relative w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-xl shadow-floating p-5 flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className={`w-9 h-9 shrink-0 rounded-full inline-flex items-center justify-center ${c.danger ? 'bg-light-error-container text-light-error' : 'bg-light-primary-container text-light-primary'}`}>
            <AlertTriangle className="w-4 h-4" />
          </span>
          <div className="flex flex-col gap-1">
            <h2 className="font-title text-title-md">{c.title}</h2>
            <p className="text-body-sm text-light-on-surface-variant whitespace-pre-line">{c.message}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => close(false)} className="h-9 px-4 rounded-md border border-light-outline-variant hover:bg-light-surface-container font-label text-label-md">
            Go back
          </button>
          <button
            ref={okRef}
            type="button"
            onClick={() => close(true)}
            className={`h-9 px-4 rounded-md font-label text-label-md text-white ${c.danger ? 'bg-light-error hover:opacity-90' : 'bg-light-primary hover:opacity-90'}`}
          >
            {c.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-md bg-light-surface-container ${className}`} />;
}

export function PageSkeleton({ rows = 6 }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-10" />)}
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 px-6 py-10">
      {Icon && (
        <span className="w-11 h-11 rounded-full bg-light-surface-container text-light-on-surface-variant inline-flex items-center justify-center mb-1">
          <Icon className="w-5 h-5" />
        </span>
      )}
      <h3 className="font-title text-title-md text-light-on-surface">{title}</h3>
      {description && <p className="text-body-sm text-light-on-surface-variant max-w-sm">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
