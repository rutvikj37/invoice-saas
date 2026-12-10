import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Camera, CheckCircle2, Download, Loader2, Mic, MicOff, Send, Share2, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { buildWhatsAppMessage, buildWhatsAppUrl } from '../../utils/whatsapp.js';
import { apiRequest, getToken, openBlob } from '../../api/client.js';
import { formatINR } from '../../utils/format.js';

const STORE = 'techx_ai_chat';
const INTRO = {
  role: 'assistant',
  intro: true,
  text: 'Namaste! Tell me what you need in plain words — English, Hindi or Gujarati. I can make invoice drafts and quotations, record payments and expenses, add customers and items, correct stock, and answer questions about sales, dues, profit and GST. I always show you a card first — nothing is saved until you tap Confirm.',
};
const QUICK = [
  'Who owes me money for more than 30 days?',
  'How much profit this year?',
  'How much GST do I have to pay?',
  'Send payment reminders to overdue customers',
  'Make a quotation for …',
  'Received ₹10,000 by UPI from …',
  'Add rent expense ₹15,000 paid by bank',
];

function loadChat() {
  try {
    const m = JSON.parse(sessionStorage.getItem(STORE) || 'null');
    return Array.isArray(m) && m.length ? m : [INTRO];
  } catch {
    return [INTRO];
  }
}

// Remember what happened to each card so it survives the panel reopening.
const CARD_KEY = 'techx_ai_cards';
const readCards = () => {
  try { return JSON.parse(sessionStorage.getItem(CARD_KEY) || '{}'); } catch { return {}; }
};
const saveCard = (id, v) => {
  try { sessionStorage.setItem(CARD_KEY, JSON.stringify({ ...readCards(), [id]: v })); } catch { /* ignore */ }
};
// Low-risk entries are saved straight away with an Undo button instead of asking first.
const AUTO_SAVE = new Set(['EXPENSE', 'PAYMENT']);
const UNDO_SECONDS = 120;

/** Tells the header, the chat panel and the AI page to re-read the credit balance. */
export const creditsChanged = () => window.dispatchEvent(new Event('techx:credits-refresh'));

export function ActionCard({ action, onDone }) {
  const remembered = readCards()[action.id];
  const [state, setState] = useState(remembered?.state || (action.status === 'PENDING' ? 'PENDING' : action.status));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState(remembered?.link || null);
  const [undoUntil, setUndoUntil] = useState(remembered?.undoUntil || 0);
  const [now, setNow] = useState(Date.now());
  const p = action.preview || {};
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest(`/ai/agent/actions/${action.id}/confirm`, { method: 'POST' });
      const until = r.undoable ? Date.now() + UNDO_SECONDS * 1000 : 0;
      setState('DONE');
      setLink(r.link);
      setUndoUntil(until);
      saveCard(action.id, { state: 'DONE', link: r.link, undoUntil: until });
      onDone?.(r.creditsRemaining);
      creditsChanged();
    } catch (e) {
      setError(e.message);
      if (/already|expired/i.test(e.message)) setState('CLOSED');
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest(`/ai/agent/actions/${action.id}/undo`, { method: 'POST' });
      setState('UNDONE');
      saveCard(action.id, { state: 'UNDONE' });
      onDone?.(r.creditsRemaining);
      creditsChanged();
    } catch (e) {
      setError(e.message);
      setUndoUntil(0);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (state === 'PENDING' && !remembered && AUTO_SAVE.has(action.actionType)) confirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!undoUntil || undoUntil < Date.now()) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [undoUntil]);
  const undoLeft = Math.max(0, Math.ceil((undoUntil - now) / 1000));
  const cancel = async () => {
    setBusy(true);
    await apiRequest(`/ai/agent/actions/${action.id}/cancel`, { method: 'POST' }).catch(() => {});
    setState('CANCELLED');
    setBusy(false);
  };
  return (
    <div className={`w-full mt-2 rounded-lg border bg-light-surface-container-lowest ${state === 'DONE' ? 'border-success/50' : state === 'CANCELLED' || state === 'UNDONE' ? 'border-light-outline-variant opacity-60' : 'border-light-primary/50'}`}>
      <div className="px-3.5 py-2.5 border-b border-light-outline-variant flex items-center justify-between gap-2">
        <span className="font-title text-title-sm">{p.title}</span>
        {state === 'DONE' && <span className="inline-flex items-center gap-1 text-label-sm text-success"><CheckCircle2 className="w-4 h-4" /> Saved</span>}
        {state === 'CANCELLED' && <span className="text-label-sm text-light-outline">Cancelled</span>}
        {state === 'UNDONE' && <span className="text-label-sm text-light-outline">Undone</span>}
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
        {state === 'PENDING' && !(busy && AUTO_SAVE.has(action.actionType)) && (
          <>
            <button type="button" disabled={busy} onClick={confirm} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md disabled:opacity-60">
              {busy ? 'Saving…' : 'Confirm'}
            </button>
            <button type="button" disabled={busy} onClick={cancel} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md">
              Cancel
            </button>
          </>
        )}
        {state === 'PENDING' && busy && AUTO_SAVE.has(action.actionType) && <span className="text-label-sm text-light-on-surface-variant">Saving…</span>}
        {state === 'DONE' && undoLeft > 0 && (
          <button type="button" disabled={busy} onClick={undo} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md disabled:opacity-60">
            {busy ? 'Undoing…' : `Undo (${undoLeft}s)`}
          </button>
        )}
        {state === 'DONE' && action.actionType === 'INVOICE' && link && <ShareButtons link={link} />}
        {state === 'DONE' && link && (
          <Link to={link} className="h-9 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-md inline-flex items-center gap-1.5">
            Open <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
}



/** After an AI-made invoice is saved: finalize + WhatsApp, or download the PDF. */
function ShareButtons({ link }) {
  const { company } = useAuth();
  const id = link.split('/').pop();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [finalized, setFinalized] = useState(false);
  const finalizeIfDraft = async () => {
    const d = await apiRequest(`/sales/${id}`);
    if (d.invoice.status === 'DRAFT') {
      await apiRequest(`/sales/${id}/finalize`, { method: 'POST' });
      setFinalized(true);
      return (await apiRequest(`/sales/${id}`)).invoice;
    }
    return d.invoice;
  };
  const whatsapp = async () => {
    const win = window.open('', '_blank'); // open now so the browser does not block it
    setBusy('wa');
    setErr('');
    try {
      const inv = await finalizeIfDraft();
      const message = buildWhatsAppMessage({ template: company?.whatsapp_invoice_template, mode: 'INVOICE', invoice: inv, company: company || {}, shareUrl: `${window.location.origin}/preview/${inv.public_token}` });
      const url = buildWhatsAppUrl({ phone: inv.party_phone, message });
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (e) {
      win?.close();
      setErr(e.message);
    } finally {
      setBusy('');
    }
  };
  const pdf = async () => {
    setBusy('pdf');
    setErr('');
    try {
      const inv = await finalizeIfDraft();
      await openBlob(`/sales/${id}/pdf?download=1`, `${inv.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <button type="button" disabled={Boolean(busy)} onClick={whatsapp} className="h-9 px-3 rounded-md bg-[#16A34A] text-white font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-60">
        <Share2 className="w-3.5 h-3.5" /> {busy === 'wa' ? 'Opening…' : finalized ? 'Share on WhatsApp' : 'Finalize & WhatsApp'}
      </button>
      <button type="button" disabled={Boolean(busy)} onClick={pdf} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md inline-flex items-center gap-1.5 disabled:opacity-60">
        <Download className="w-3.5 h-3.5" /> {busy === 'pdf' ? 'Preparing…' : 'PDF'}
      </button>
      {err && <div className="w-full text-label-sm text-light-error">{err}</div>}
    </>
  );
}

/** One WhatsApp reminder per overdue customer; each Send opens WhatsApp with the message ready. */
export function RemindersCard({ reminders }) {
  const { company } = useAuth();
  const [sent, setSent] = useState({});
  if (!reminders?.length) return null;
  const origin = window.location.origin;
  const message = (c) =>
    [
      `Hello ${c.name},`,
      `This is a gentle payment reminder from *${company?.legal_name || 'us'}*.`,
      `Pending amount: *${formatINR(c.total)}*`,
      ...c.invoices.slice(0, 6).map((i) => `• ${i.number} (due ${i.due}): ${formatINR(i.balance)}${i.token ? ` — ${origin}/preview/${i.token}` : ''}`),
      company?.upi_id ? `Pay by UPI: ${company.upi_id}` : '',
      'Please ignore if already paid. Thank you!',
    ].filter(Boolean).join('\n');
  return (
    <div className="w-full mt-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest divide-y divide-light-outline-variant">
      {reminders.map((c) => (
        <div key={c.partyId} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-medium text-body-sm truncate">{c.name}</div>
            <div className="text-[12px] text-light-outline">
              {formatINR(c.total)} · {c.invoices.length} invoice{c.invoices.length > 1 ? 's' : ''} · up to {c.maxDays} days{c.phone ? '' : ' · no phone saved'}
            </div>
          </div>
          <a
            href={buildWhatsAppUrl({ phone: c.phone, message: message(c) })}
            target="_blank"
            rel="noreferrer"
            onClick={() => setSent((x) => ({ ...x, [c.partyId]: true }))}
            className={`shrink-0 h-8 px-3 rounded-md font-label text-label-sm inline-flex items-center gap-1.5 ${sent[c.partyId] ? 'border border-light-outline-variant text-light-on-surface-variant' : 'bg-[#16A34A] text-white'}`}
          >
            <Share2 className="w-3.5 h-3.5" /> {sent[c.partyId] ? 'Opened' : 'Send'}
          </a>
        </div>
      ))}
    </div>
  );
}

/**
 * Voice: records in the browser and the server turns it into text. The language
 * (Gujarati, Hindi, English or a mix) is detected automatically — nothing to set.
 * Hold = keeps recording until release. Quick tap = stops by itself after ~1.5 s of quiet.
 */
export function useVoice({ onInterim, onFinal }) {
  const supported = typeof window !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState('');
  const r = useRef({});
  const holdRef = useRef(false);

  const cleanup = () => {
    const x = r.current;
    cancelAnimationFrame(x.raf);
    clearTimeout(x.maxTimer);
    x.stream?.getTracks().forEach((t) => t.stop());
    x.ctx?.close().catch(() => {});
    r.current = {};
  };

  const send = async (blob) => {
    if (blob.size < 2000) { setError('Didn\u2019t hear anything. Hold the mic and speak.'); return; }
    setTranscribing(true);
    onInterim('');
    try {
      const fd = new FormData();
      fd.append('audio', blob, 'voice.webm');
      const res = await fetch('/api/ai/transcribe', { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` }, body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Voice did not work. Please try again.');
      if (j.creditsUsed) creditsChanged();
      if (j.text) onFinal(j.text);
      else setError('Didn\u2019t catch that. Please try again.');
    } catch (e) {
      setError(e.message);
    } finally {
      setTranscribing(false);
    }
  };

  const start = async () => {
    if (!supported || listening || transcribing) return;
    setError('');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError('Allow microphone access in your browser to use voice.');
      return;
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      const cancelled = r.current.cancelled;
      const type = rec.mimeType || 'audio/webm';
      cleanup();
      setListening(false);
      if (!cancelled) send(new Blob(chunks, { type }));
    };
    // Silence detection for quick taps.
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let spoke = false;
    let quietSince = Date.now();
    const startedAt = Date.now();
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      const now = Date.now();
      if (peak > 12) { spoke = true; quietSince = now; }
      if (!holdRef.current && rec.state === 'recording') {
        if ((spoke && now - quietSince > 1500) || (!spoke && now - startedAt > 6000)) { rec.stop(); return; }
      }
      r.current.raf = requestAnimationFrame(tick);
    };
    r.current = { rec, stream, ctx, raf: requestAnimationFrame(tick), maxTimer: setTimeout(() => rec.state === 'recording' && rec.stop(), 60000) };
    rec.start();
    setListening(true);
    onInterim('');
  };
  const stop = () => { if (r.current.rec?.state === 'recording') r.current.rec.stop(); };
  const cancel = () => {
    if (r.current.rec?.state === 'recording') { r.current.cancelled = true; r.current.rec.stop(); }
    onInterim('');
  };
  const setHold = (v) => { holdRef.current = v; };
  return { supported, listening, transcribing, error, start, stop, cancel, setHold };
}

/**
 * Mic like WhatsApp / Google: press and hold to talk, release to send, slide
 * away to cancel. A quick tap also works: it listens until you pause.
 */
function MicButton({ voice }) {
  const downAt = useRef(0);
  const startPt = useRef(null);
  const [held, setHeld] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  voice.held = held;
  voice.cancelling = cancelling;
  const onDown = (e) => {
    e.preventDefault();
    if (voice.listening) { voice.stop(); return; } // tap while listening = send now
    e.currentTarget.setPointerCapture?.(e.pointerId);
    downAt.current = Date.now();
    startPt.current = { x: e.clientX, y: e.clientY };
    setCancelling(false);
    navigator.vibrate?.(20);
    voice.setHold(true);
    voice.start();
  };
  const onMove = (e) => {
    if (!startPt.current) return;
    if (!held && Date.now() - downAt.current > 300) { setHeld(true); voice.setHold(true); }
    const far = Math.hypot(e.clientX - startPt.current.x, e.clientY - startPt.current.y) > 80;
    if (far !== cancelling) setCancelling(far);
  };
  const onUp = () => {
    if (!startPt.current) return;
    const wasHold = Date.now() - downAt.current > 300;
    startPt.current = null;
    setHeld(false);
    voice.setHold(false);
    if (cancelling) { setCancelling(false); voice.cancel(); return; }
    if (wasHold) voice.stop(); // released after holding: send what was said
    // quick tap: keep listening; it sends by itself after a pause
  };
  return (
    <button
      type="button"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={voice.listening ? 'Stop and send' : 'Hold to talk, or tap and speak'}
      title="Hold to talk, release to send. Or tap once and speak."
      style={{ touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      className={`relative h-11 w-11 shrink-0 rounded-full inline-flex items-center justify-center transition-all ${voice.listening ? (cancelling ? 'bg-light-outline text-white' : 'bg-light-error text-white scale-125') : 'border border-light-outline-variant text-light-primary hover:bg-light-surface-container'}`}
    >
      {voice.listening && !cancelling && <span className="absolute inset-0 rounded-full bg-light-error/40 animate-ping" />}
      <Mic className="relative w-4 h-4" />
    </button>
  );
}

/** The chat itself. Shared by the AI Assistant page and the floating chat button (same conversation). */
export function AiChat({ compact = false, onCreditsChange, autoAsk = null }) {
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState(loadChat);
  const [asking, setAsking] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify(messages.slice(-40)));
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, asking]);

  const lastCredits = useRef(null);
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
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply, actions: res.actions || [], records: res.records || [], reminders: res.reminders || null }]);
      if (lastCredits.current != null && res.creditsRemaining != null && res.creditsRemaining !== lastCredits.current) creditsChanged();
      if (res.creditsRemaining != null) lastCredits.current = res.creditsRemaining;
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', text: err.message, error: true }]);
    } finally {
      setAsking(false);
    }
  };
  const clear = () => setMessages([INTRO]);
  // Text spoken on the floating button (long press) is sent once the chat opens.
  const askedRef = useRef(null);
  useEffect(() => {
    if (autoAsk?.text && askedRef.current !== autoAsk.id) {
      askedRef.current = autoAsk.id;
      ask(autoAsk.text);
    }
  }, [autoAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  const voice = useVoice({ onInterim: (t) => setPrompt(t), onFinal: (t) => ask(t) });

  // Morning summary: once a day, the first time the chat opens.
  useEffect(() => {
    const key = 'techx_ai_summary_day';
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (localStorage.getItem(key) === today) return;
    apiRequest('/ai/agent/summary')
      .then((r) => {
        if (!r?.summary) return;
        localStorage.setItem(key, today);
        setMessages((prev) => [...prev, { role: 'assistant', text: `Good morning! Here is your day:\n${r.summary}`, intro: true }]);
      })
      .catch(() => {});
  }, []);

  // Bill photo: hand it to the AI bill scanner, which reads it into a purchase bill for review.
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const uploadBill = async (files) => {
    const list = Array.from(files || []).slice(0, 5);
    if (!list.length) return;
    setUploading(true);
    setMessages((prev) => [...prev, { role: 'user', text: `📎 ${list.map((f) => f.name).join(', ')}` }]);
    try {
      const fd = new FormData();
      list.forEach((f) => fd.append('files', f));
      const res = await fetch('/api/purchases/scans/upload', { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` }, body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
      setMessages((prev) => [...prev, {
        role: 'assistant',
        text: `Got it. The AI bill scanner is reading ${list.length > 1 ? 'these bills' : 'this bill'} now. Open the scanner to check the details and save it as a purchase bill.`,
        records: [{ id: 'scan', title: 'AI Bill Scanner', subtitle: 'Review and save', link: '/purchases/scanner' }],
        intro: true,
      }]);
    } catch (e) {
      setMessages((prev) => [...prev, { role: 'assistant', text: e.message, error: true }]);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className={`flex flex-col min-h-0 ${compact ? 'h-full' : ''}`}>
      {(!compact || messages.length <= 1) && (
        <div className={`border-b border-light-outline-variant flex gap-2 overflow-x-auto ${compact ? 'p-2.5' : 'p-3 sm:p-4 sm:flex-wrap'}`}>
          {QUICK.map((qp) => (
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
      )}

      <div className={`flex flex-col gap-4 overflow-y-auto ${compact ? 'flex-1 min-h-0 p-3' : 'p-4 sm:p-5 h-[56vh] min-h-[360px]'}`}>
        {messages.map((m, i) => (
          <div key={i} className={`flex flex-col gap-1 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[92%] rounded-xl px-3.5 py-2.5 ${
                m.role === 'user'
                  ? 'bg-light-primary text-light-on-primary'
                  : m.error
                    ? 'bg-light-error-container text-light-on-error-container'
                    : 'bg-light-surface border border-light-outline-variant'
              }`}
            >
              {m.role === 'assistant' && !m.error && !compact && (
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-light-primary-container text-light-primary font-label text-label-sm mb-1.5">
                  <Sparkles className="w-3 h-3" /> TechX AI
                </div>
              )}
              <p className="text-body-md whitespace-pre-line">{m.text}</p>
            </div>
            {m.records?.length > 0 && (
              <div className="w-full max-w-[92%] flex flex-col gap-1.5">
                {m.records.map((r) => (
                  <Link
                    key={`${r.id}-${r.title}`}
                    to={r.link}
                    className="px-3 py-2 rounded-md bg-light-surface-container-lowest border border-light-outline-variant hover:border-light-primary flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-body-sm truncate">{r.title}</div>
                      {r.subtitle && <div className="text-[12px] text-light-outline truncate">{r.subtitle}</div>}
                    </div>
                    <div className="flex items-center gap-1.5 font-medium tabular-nums text-body-sm text-light-primary shrink-0">
                      {(r.amountLabel || r.amount !== undefined) && <span>{r.amountLabel || formatINR(r.amount)}</span>}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </div>
                  </Link>
                ))}
              </div>
            )}
            {m.reminders?.length > 0 && (
              <div className="w-full max-w-[92%]">
                <RemindersCard reminders={m.reminders} />
              </div>
            )}
            {m.actions?.length > 0 && (
              <div className="w-full max-w-[92%] flex flex-col">
                {m.actions.map((a) => <ActionCard key={a.id} action={a} onDone={onCreditsChange} />)}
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
        className={`border-t border-light-outline-variant flex gap-2 ${compact ? 'p-2.5' : 'p-3 sm:p-4'}`}
      >
        <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => uploadBill(e.target.files)} />
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
          aria-label="Attach a bill photo"
          title="Attach a purchase bill photo or PDF"
          className="h-11 w-11 shrink-0 rounded-md border border-light-outline-variant text-light-primary hover:bg-light-surface-container inline-flex items-center justify-center disabled:opacity-60"
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
        </button>
        {voice.supported && <MicButton voice={voice} />}
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={voice.listening ? 'Listening… speak in any language' : voice.transcribing ? 'Understanding…' : 'Type, or hold the mic and speak'}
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
          {!compact && <span className="hidden sm:inline">Send</span>}
        </button>
      </form>
      {(voice.listening || voice.transcribing || voice.error) && (
        <div className={`px-3 pb-2 -mt-1 text-label-sm ${voice.error ? 'text-light-error' : 'text-light-on-surface-variant'}`}>
          {voice.error || (voice.transcribing ? 'Understanding what you said…' : voice.held ? (voice.cancelling ? 'Release to cancel' : 'Listening… release to send · slide away to cancel') : 'Listening… speak now. It is sent to the AI as soon as you stop.')}
        </div>
      )}
      {messages.length > 1 && (
        <button type="button" onClick={clear} className="self-center mb-2 text-label-sm text-light-outline hover:text-light-on-surface">
          Start a new chat
        </button>
      )}
    </div>
  );
}
