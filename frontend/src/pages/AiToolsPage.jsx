import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client.js';
import { AiChat } from '../components/ai/AiChat.jsx';

export function AiToolsPage() {
  const [usage, setUsage] = useState(null);
  const loadUsage = () => apiRequest('/ai/usage').then(setUsage).catch(() => {});
  useEffect(() => {
    loadUsage();
    window.addEventListener('techx:credits-refresh', loadUsage);
    return () => window.removeEventListener('techx:credits-refresh', loadUsage);
  }, []);

  const pct = usage && usage.creditsTotal ? Math.min(100, Math.round((usage.creditsUsed / usage.creditsTotal) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-lg">TechX AI Assistant</h1>
        <p className="text-body-md text-light-on-surface-variant">
          Ask questions about your business or tell it what to do — in English, Hindi or Gujarati.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl flex flex-col overflow-hidden">
          <AiChat onCreditsChange={loadUsage} />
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
              <strong>1 scanned bill page = 1 credit. 1 confirmed AI action = 1 credit.</strong> Most assistant questions use no credits; very long or complex conversations may use 1. Manual entry & GST invoicing always use 0 credits. Unused credits expire with your plan.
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
