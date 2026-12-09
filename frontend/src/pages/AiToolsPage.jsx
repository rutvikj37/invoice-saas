import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Loader2, Send, Sparkles } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatINR } from '../utils/format.js';

function ActionCard({ action, onDone }) {
  const [state, setState] = useState(action.status === 'PENDING' ? 'PENDING' : action.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState(null);
  const p = action.preview || {};
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest(`/ai/agent/actions/${action.id}/confirm`, { method: 'POST' });
      setState('DONE');
      setLink(r.link);
      onDone?.(r.creditsRemaining);
    } catch (e) {
      setError(e.message);
      if (/already|expired/i.test(e.message)) setState('CLOSED');
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    await apiRequest(`/ai/agent/actions/${action.id}/cancel`, { method: 'POST' }).catch(() => {});
    setState('CANCELLED');
    setBusy(false);
  };
  return (
    <div className={`w-full mt-2 rounded-lg border bg-light-surface-container-lowest ${state === 'DONE' ? 'border-success/50' : state === 'CANCELLED' ? 'border-light-outline-variant opacity-60' : 'border-light-primary/50'}`}>
      <div className="px-3.5 py-2.5 border-b border-light-outline-variant flex items-center justify-between gap-2">
        <span className="font-title text-title-sm">{p.title}</span>
        {state === 'DONE' && <span className="inline-flex items-center gap-1 text-label-sm text-success"><CheckCircle2 className="w-4 h-4" /> Saved</span>}
        {state === 'CANCELLED' && <span className="text-label-sm text-light-outline">Cancelled</span>}
      </div>
      <div className="px-3.5 py-2 flex flex-col gap-1 text-body-sm">
        {(p.rows || []).map(([k, v], i) => (
          <div key={i} className="flex justify-between gap-3">
            <span className="text-light-on-surface-variant">{k}</span>
            <span className="text-right tabular-nums">{v}</span>
          </div>
        ))}
        {p.total !== undefined && (
          <div className="flex justify-between gap-3 border-t border-light-outline-variant pt-1 mt-1 font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{formatINR(p.total)}</span>
          </div>
        )}
        {p.note && <div className="text-label-sm text-light-on-surface-variant">{p.note}</div>}
        {error && <div className="text-label-sm text-light-error">{error}</div>}
      </div>
      <div className="px-3.5 pb-3 flex flex-wrap gap-2">
        {state === 'PENDING' && (
          <>
            <button type="button" disabled={busy} onClick={confirm} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md disabled:opacity-60">
              {busy ? 'Saving…' : 'Confirm (1 credit)'}
            </button>
            <button type="button" disabled={busy} onClick={cancel} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md">
              Cancel
            </button>
          </>
        )}
        {state === 'DONE' && link && (
          <Link to={link} className="h-9 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-md inline-flex items-center gap-1.5">
            Open <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
}

export function AiToolsPage() {
  const [usage, setUsage] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      intro: true,
      text: 'Namaste! Tell me what you need in plain words — English, Hindi or Gujarati. I can make invoice drafts and quotations, record payments and expenses, add customers and items, correct stock, and answer questions about sales, dues, profit and GST. I always show you a card first — nothing is saved until you tap Confirm.',
    },
  ]);
  const [asking, setAsking] = useState(false);
  const endRef = useRef(null);

  const loadUsage = () => apiRequest('/ai/usage').then(setUsage).catch(() => {});
  useEffect(() => {
    loadUsage();
  }, []);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, asking]);

  const ask = async (q) => {
    const text = (q ?? prompt).trim();
    if (!text || asking) return;
    const next = [...messages, { role: 'user', text }];
    setMessages(next);
    setPrompt('');
    setAsking(true);
    try {
      const history = next.filter((m) => !m.intro && !m.error).map((m) => ({ role: m.role, text: m.text }));
      const res = await apiRequest('/ai/agent/chat', { method: 'POST', body: { history } });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply, actions: res.actions || [] }]);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', text: err.message, error: true }]);
    } finally {
      setAsking(false);
    }
  };

  const quickPrompts = [
    'Who owes me money for more than 30 days?',
    'How much profit this year?',
    'How much GST do I have to pay?',
    'Make a quotation for …',
    'Received ₹10,000 by UPI from …',
    'Add rent expense ₹15,000 paid by bank',
  ];

  const pct = usage && usage.creditsTotal ? Math.min(100, Math.round((usage.creditsUsed / usage.creditsTotal) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-lg">TechX AI Assistant</h1>
        <p className="text-body-md text-light-on-surface-variant">
          Ask questions or tell it what to do. Questions are free; each confirmed action uses 1 AI credit.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl flex flex-col overflow-hidden">
          <div className="p-3 sm:p-4 border-b border-light-outline-variant flex gap-2 overflow-x-auto sm:flex-wrap">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => (qp.endsWith('…') ? setPrompt(qp.replace('…', '')) : ask(qp))}
                className="shrink-0 px-3 py-1.5 rounded-full bg-light-surface-container hover:bg-light-primary-container hover:text-light-primary text-label-md transition-colors"
              >
                {qp}
              </button>
            ))}
          </div>

          <div className="p-4 sm:p-5 flex flex-col gap-4 h-[56vh] min-h-[360px] overflow-y-auto">
            {messages.map((m, i) => (
              <div key={i} className={`flex flex-col gap-1 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 ${
                    m.role === 'user'
                      ? 'bg-light-primary text-light-on-primary'
                      : m.error
                        ? 'bg-light-error-container text-light-on-error-container'
                        : 'bg-light-surface border border-light-outline-variant'
                  }`}
                >
                  {m.role === 'assistant' && !m.error && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-light-primary-container text-light-primary font-label text-label-sm mb-1.5">
                      <Sparkles className="w-3 h-3" /> TechX AI
                    </div>
                  )}
                  <p className="text-body-md whitespace-pre-line">{m.text}</p>
                </div>
                {m.actions?.length > 0 && (
                  <div className="w-full max-w-[92%] sm:max-w-[85%] flex flex-col">
                    {m.actions.map((a) => <ActionCard key={a.id} action={a} onDone={() => loadUsage()} />)}
                  </div>
                )}
              </div>
            ))}
            {asking && (
              <div className="flex items-center gap-2 text-body-sm text-light-on-surface-variant">
                <Loader2 className="w-4 h-4 animate-spin" /> Thinking…
              </div>
            )}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
            className="p-3 sm:p-4 border-t border-light-outline-variant flex gap-2.5"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. Invoice for Sai Krupa: 10 switches at ₹120, 18% GST"
              aria-label="Message TechX AI"
              className="flex-1 min-w-0 h-11 px-3.5 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
            />
            <button
              type="submit"
              disabled={asking || !prompt.trim()}
              className="h-11 px-4 rounded-md bg-light-primary text-light-on-primary inline-flex items-center gap-1.5 font-label text-label-md disabled:opacity-60"
              aria-label="Send"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>

        {/* AI Usage Management Dashboard */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3">
            <div className="font-title text-title-md">AI Credits</div>
            <div className="text-body-sm text-light-on-surface-variant">{usage?.planName || 'Annual Plan'}</div>
            <div className="flex items-baseline justify-between">
              <span className="font-headline text-headline-lg tabular-nums">{usage?.creditsRemaining ?? 0}</span>
              <span className="text-body-sm text-light-outline">
                {usage?.isExpired ? 'Expired · renew to get 100 credits' : `of ${usage?.creditsTotal ?? 0} remaining`}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-light-surface-container overflow-hidden">
              <div className="h-full bg-light-primary rounded-full" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-body-sm text-light-on-surface-variant">
              <strong>1 scanned bill page = 1 credit. 1 confirmed AI action = 1 credit.</strong> Questions to the assistant, manual entry and GST invoicing use 0 credits. Unused credits expire with your plan.
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Link to="/purchases/scanner" className="h-9 rounded-md bg-light-primary-container text-light-primary font-label text-label-md inline-flex items-center justify-center">
                Open Bill Scanner
              </Link>
              <Link to="/billing" className="h-9 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-md inline-flex items-center justify-center">
                + Buy Credits
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
