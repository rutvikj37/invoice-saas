import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Maximize2, Mic, Sparkles, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { apiRequest } from '../../api/client.js';
import { AiChat, useVoice } from './AiChat.jsx';

/** Floating TechX AI button on every app page; opens the assistant in a side panel (full screen on phones). */
export function AiChatLauncher() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [credits, setCredits] = useState(null);
  const { company } = useAuth();
  const [heard, setHeard] = useState('');
  const [autoAsk, setAutoAsk] = useState(null);
  const [cancel, setCancel] = useState(false);
  const voice = useVoice({
    onInterim: setHeard,
    onFinal: (t) => {
      setHeard('');
      setAutoAsk({ id: Date.now(), text: t });
      setOpen(true);
    },
  });
  // Long press (~0.4 s) on Ask AI = talk; release to send; slide away to cancel. A tap just opens the chat.
  const press = useRef({ timer: null, voice: false, x: 0, y: 0 });
  const onDown = (e) => {
    if (!voice.supported) return;
    press.current = { x: e.clientX, y: e.clientY, voice: false, timer: setTimeout(() => {
      press.current.voice = true;
      navigator.vibrate?.(30);
      voice.setHold(true);
      voice.start();
    }, 400) };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!press.current.voice) return;
    setCancel(Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 80);
  };
  const onUp = () => {
    clearTimeout(press.current.timer);
    if (!press.current.voice) return; // short tap → onClick opens the chat
    voice.setHold(false);
    if (cancel) { voice.cancel(); setHeard(''); } else voice.stop();
    setCancel(false);
  };
  const onClick = () => {
    if (press.current.voice) { press.current.voice = false; return; }
    setOpen(true);
  };

  const loadCredits = () => apiRequest('/ai/usage').then((u) => setCredits(u.creditsRemaining)).catch(() => {});

  useEffect(() => {
    if (open) loadCredits();
  }, [open]);
  useEffect(() => {
    window.addEventListener('techx:credits-refresh', loadCredits);
    return () => window.removeEventListener('techx:credits-refresh', loadCredits);
  }, []);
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
        <>
        {(voice.listening || voice.transcribing || voice.error) && (
          <div className="fixed z-40 right-4 lg:right-6 bottom-36 lg:bottom-24 max-w-[80vw] w-72 rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-floating px-4 py-3">
            <div className={`text-label-sm font-semibold ${voice.error ? 'text-light-error' : cancel ? 'text-light-outline' : 'text-light-error'}`}>
              {voice.error || (voice.transcribing ? 'Understanding…' : cancel ? 'Release to cancel' : 'Listening… speak in any language, release to send')}
            </div>
            {heard && <div className="mt-1 text-body-sm">{heard}</div>}
            {voice.listening && <div className="mt-1 text-[11px] text-light-outline">Slide away to cancel</div>}
          </div>
        )}
        <button
          type="button"
          onClick={onClick}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onContextMenu={(e) => e.preventDefault()}
          style={{ touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
          title="Tap to open. Press and hold to speak."
          aria-label="Open TechX AI assistant (press and hold to speak)"
          className="fixed z-40 right-4 bottom-20 lg:bottom-6 lg:right-6 h-14 pl-4 pr-5 rounded-full bg-gradient-to-r from-light-primary to-[#7C3AED] text-white shadow-floating inline-flex items-center gap-2 font-label text-label-lg hover:scale-[1.03] transition-transform"
        >
          {voice.listening ? <Mic className="w-5 h-5 animate-pulse" /> : <Sparkles className="w-5 h-5" />}
          <span>{voice.listening ? 'Listening…' : 'Ask AI'}</span>
        </button>
        </>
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
                    {credits === null ? 'TechX AI' : `${credits} AI credits left`}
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
              <AiChat compact onCreditsChange={loadCredits} autoAsk={autoAsk} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
