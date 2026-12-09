import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Maximize2, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { AiChat } from './AiChat.jsx';

/** Floating TechX AI button on every app page; opens the assistant in a side panel (full screen on phones). */
export function AiChatLauncher() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [credits, setCredits] = useState(null);
  const loadCredits = () => apiRequest('/ai/usage').then((u) => setCredits(u.creditsRemaining)).catch(() => {});

  useEffect(() => {
    if (open) loadCredits();
  }, [open]);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setOpen(false), [location.pathname]);

  if (location.pathname.startsWith('/ai-tools')) return null;

  return (
    <div className="no-print">
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open TechX AI assistant"
          className="fixed z-40 right-4 bottom-20 lg:bottom-6 lg:right-6 h-14 pl-4 pr-5 rounded-full bg-gradient-to-r from-light-primary to-[#7C3AED] text-white shadow-floating inline-flex items-center gap-2 font-label text-label-lg hover:scale-[1.03] transition-transform"
        >
          <Sparkles className="w-5 h-5" />
          <span>Ask AI</span>
        </button>
      )}

      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30 lg:bg-transparent lg:pointer-events-none" onClick={() => setOpen(false)} />
          <div
            role="dialog"
            aria-label="TechX AI assistant"
            className="fixed z-50 inset-0 lg:inset-auto lg:right-6 lg:bottom-6 lg:w-[420px] lg:h-[min(640px,calc(100vh-48px))] bg-light-surface-container-lowest lg:border border-light-outline-variant lg:rounded-2xl shadow-floating flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-r from-light-primary to-[#7C3AED] text-white">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-title text-title-sm leading-tight">TechX AI Assistant</div>
                  <div className="text-[11px] text-white/80 leading-tight">
                    {credits === null ? 'Questions free · 1 credit per confirmed action' : `${credits} credits left · questions free`}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Link to="/ai-tools" className="p-2 rounded-md hover:bg-white/15" aria-label="Open full page" title="Open full page">
                  <Maximize2 className="w-4 h-4" />
                </Link>
                <button type="button" onClick={() => setOpen(false)} className="p-2 rounded-md hover:bg-white/15" aria-label="Close assistant">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0">
              <AiChat compact onCreditsChange={loadCredits} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
