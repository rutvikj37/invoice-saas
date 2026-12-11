import React, { useEffect, useRef, useState } from 'react';
import { FileText, Paperclip, X } from 'lucide-react';
import { apiBlob, openBlob } from '../../api/client.js';

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
export const ACCEPT = 'image/*,.pdf,.txt,.csv,.xls,.xlsx,.doc,.docx,.json,.xml';
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Picker + pasted screenshots. `files` is a File[] owned by the parent. */
export function FilePicker({ files, setFiles, onError, pasteTarget }) {
  const ref = useRef(null);
  const add = (list) => {
    const incoming = Array.from(list || []);
    const big = incoming.find((f) => f.size > MAX_BYTES);
    if (big) { onError?.(`${big.name} is larger than 10 MB.`); return; }
    const next = [...files, ...incoming].slice(0, MAX_FILES);
    if (files.length + incoming.length > MAX_FILES) onError?.(`You can attach up to ${MAX_FILES} files.`);
    setFiles(next);
  };
  useEffect(() => {
    const el = pasteTarget?.current;
    if (!el) return undefined;
    const onPaste = (e) => {
      const imgs = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
      if (!imgs.length) return;
      e.preventDefault();
      add(imgs.map((f, i) => new File([f], `screenshot-${Date.now()}-${i + 1}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })));
    };
    el.addEventListener('paste', onPaste);
    return () => el.removeEventListener('paste', onPaste);
  });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input ref={ref} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <button type="button" onClick={() => ref.current?.click()} disabled={files.length >= MAX_FILES} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-light-outline-variant text-body-sm disabled:opacity-50" title="Attach screenshots or files (or paste a screenshot)">
        <Paperclip className="w-4 h-4" /> Attach
      </button>
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-light-surface-container px-2 py-0.5 text-[11px] max-w-[200px]">
          <span className="truncate">{f.name}</span><span className="text-light-outline">{kb(f.size)}</span>
          <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><X className="w-3 h-3" /></button>
        </span>
      ))}
      {!files.length && <span className="text-[11px] text-light-outline">Tip: paste a screenshot with Ctrl/⌘+V</span>}
    </div>
  );
}

function ImageThumb({ url, name, onOpen }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let obj = null;
    let alive = true;
    apiBlob(url).then((b) => { if (alive) { obj = URL.createObjectURL(b); setSrc(obj); } }).catch(() => {});
    return () => { alive = false; if (obj) URL.revokeObjectURL(obj); };
  }, [url]);
  return (
    <button type="button" onClick={onOpen} className="block rounded-md overflow-hidden border border-black/10 bg-white" title={name}>
      {src ? <img src={src} alt={name} className="h-24 w-32 object-cover" /> : <div className="h-24 w-32 animate-pulse bg-black/5" />}
    </button>
  );
}

/** Attachments on a message. `urlFor(att)` returns the API path for the file. */
export function AttachmentList({ items = [], urlFor, dark }) {
  if (!items.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {items.map((a) => (String(a.mime).startsWith('image/') ? (
        <ImageThumb key={a.id} url={urlFor(a)} name={a.name} onOpen={() => openBlob(urlFor(a))} />
      ) : (
        <button key={a.id} type="button" onClick={() => openBlob(`${urlFor(a)}?download=1`, a.name)} className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] border ${dark ? 'border-white/40' : 'border-light-outline-variant bg-white'}`}>
          <FileText className="w-4 h-4 shrink-0" /><span className="truncate max-w-[160px]">{a.name}</span><span className="opacity-70">{kb(a.size)}</span>
        </button>
      )))}
    </div>
  );
}

export function toFormData(fields, files) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  for (const f of files) fd.append('files', f, f.name);
  return fd;
}
