import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Send, Sparkles } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatINR } from '../utils/format.js';

export function AiToolsPage() {
  const [usage, setUsage] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      badge: 'TechX AI',
      text: 'Ask me about overdue customer balances, total sales & GST liability, highest vendor purchases, or top-selling products.',
      records: [],
    },
  ]);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    apiRequest('/ai/usage').then(setUsage).catch(() => {});
  }, []);

  const ask = async (q) => {
    const text = (q ?? prompt).trim();
    if (!text) return;
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setPrompt('');
    setAsking(true);
    try {
      const res = await apiRequest('/ai/assistant', {
        method: 'POST',
        body: { prompt: text },
      });
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', badge: res.badge, text: res.summary, records: res.records || [] },
      ]);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', text: err.message, records: [] }]);
    } finally {
      setAsking(false);
    }
  };

  const quickPrompts = [
    'Which customers have overdue payments?',
    'How much did I sell this month?',
    'Highest purchases this month?',
    'Top-selling products',
    'Expenses this month',
    'Low stock items',
    'Net GST & Profit summary',
  ];

  const pct = usage && usage.creditsTotal ? Math.min(100, Math.round((usage.creditsUsed / usage.creditsTotal) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-lg">AI Tools & Business Assistant</h1>
        <p className="text-body-md text-light-on-surface-variant">
          Query your verified accounting ledger and monitor annual AI scan credit usage.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* AI Business Assistant */}
        <div className="xl:col-span-8 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl flex flex-col overflow-hidden">
          <div className="p-4 border-b border-light-outline-variant flex flex-wrap gap-2">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => ask(qp)}
                className="px-3 py-1.5 rounded-full bg-light-surface-container hover:bg-light-primary-container hover:text-light-primary text-label-md transition-colors"
              >
                {qp}
              </button>
            ))}
          </div>

          <div className="p-5 flex flex-col gap-4 max-h-[460px] overflow-y-auto">
            {messages.map((m, i) => (
              <div key={i} className={`flex flex-col gap-2 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[85%] rounded-xl p-4 ${
                    m.role === 'user'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'bg-light-surface border border-light-outline-variant'
                  }`}
                >
                  {m.badge && (
                    <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-light-primary-container text-light-primary font-label text-label-sm mb-2">
                      <Sparkles className="w-3 h-3" /> {m.badge}
                    </div>
                  )}
                  <p className="text-body-md">{m.text}</p>
                  {m.records?.length > 0 && (
                    <div className="mt-3 flex flex-col gap-2">
                      {m.records.map((r) => (
                        <Link
                          key={`${r.id}-${r.title}`}
                          to={r.link}
                          className="p-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant hover:border-light-primary flex items-center justify-between gap-3"
                        >
                          <div>
                            <div className="font-medium text-body-sm">{r.title}</div>
                            <div className="text-[12px] text-light-outline">{r.subtitle}</div>
                          </div>
                          <div className="flex items-center gap-2 font-medium tabular-nums text-body-sm text-light-primary">
                            <span>{r.amountLabel || formatINR(r.amount)}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
            className="p-4 border-t border-light-outline-variant flex gap-2.5"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask about receivables, GST totals, vendors, or products..."
              className="flex-1 h-10 px-3.5 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
            />
            <button
              type="submit"
              disabled={asking}
              className="h-10 px-4 rounded-md bg-light-primary text-light-on-primary inline-flex items-center gap-1.5 font-label text-label-md"
            >
              <Send className="w-4 h-4" />
              <span>{asking ? 'Querying...' : 'Ask Assistant'}</span>
            </button>
          </form>
        </div>

        {/* AI Usage Management Dashboard */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3">
            <div className="font-title text-title-md">AI Scan Credits Usage</div>
            <div className="text-body-sm text-light-on-surface-variant">{usage?.planName || 'Annual Plan'}</div>
            <div className="flex items-baseline justify-between">
              <span className="font-headline text-headline-lg tabular-nums">{usage?.creditsRemaining ?? 0}</span>
              <span className="text-body-sm text-light-outline">
                {usage?.isExpired ? 'Expired · renew to unlock +100 yearly credits' : `of ${usage?.creditsTotal ?? 0} remaining`}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-light-surface-container overflow-hidden">
              <div className="h-full bg-light-primary rounded-full" style={{ width: `${pct}%` }} />
            </div>
            <div className="text-body-sm text-light-on-surface-variant">
              <strong>1 image = 1 credit.</strong> Credits are granted yearly with your annual plan (unused credits expire at year-end). Manual entry & GST invoicing always use 0 credits.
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
