import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function Modal({ open, title, onClose, children, footer = null, width = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center p-4 no-print" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-black/40" onClick={onClose} />
      <div className={`relative w-full ${width} max-h-[90vh] flex flex-col bg-light-surface-container-lowest border border-light-outline-variant rounded-xl shadow-floating`}>
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-light-outline-variant">
          <h2 className="font-title text-title-lg">{title}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-light-surface-container" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-light-outline-variant flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabled = false }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-2 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span className="flex flex-col">
        <span className="text-body-md">{label}</span>
        {description && <span className="text-body-sm text-light-on-surface-variant">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 w-10 h-6 rounded-full transition-colors ${checked ? 'bg-light-primary' : 'bg-light-outline-variant'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </button>
    </label>
  );
}
