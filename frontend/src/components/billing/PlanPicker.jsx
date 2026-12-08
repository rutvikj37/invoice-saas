import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { formatINR } from '../../utils/format.js';

/** Selectable subscription plan cards (1 / 6 / 12 months …). */
export function PlanPicker({ plans = [], value, onChange, compact = false }) {
  if (!plans.length) return null;
  return (
    <div role="radiogroup" aria-label="Choose a plan" className={`grid gap-3 ${plans.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
      {plans.map((p) => {
        const active = p.code === value;
        return (
          <button
            key={p.code}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(p.code)}
            className={`relative text-left rounded-lg border-2 p-3.5 transition-colors ${active ? 'border-light-primary bg-light-primary-container/40' : 'border-light-outline-variant hover:border-light-outline'}`}
          >
            {p.badge && (
              <span className={`absolute -top-2.5 left-3 px-2 py-0.5 rounded-full text-[10.5px] font-bold uppercase tracking-wide ${p.popular ? 'bg-amber-400 text-slate-900' : 'bg-emerald-600 text-white'}`}>
                {p.badge}
              </span>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="font-title text-title-md">{p.name}</span>
              {active && <CheckCircle2 className="w-4 h-4 text-light-primary" />}
            </div>
            <div className="font-headline text-headline-sm tabular-nums mt-1">{formatINR(p.priceInr).replace(/\.00$/, '')}</div>
            <div className="text-body-sm text-light-on-surface-variant">
              {p.durationLabel} + {p.gstPct}% GST
              {!compact && p.months > 1 ? ` · ${formatINR(p.perMonthInr).replace(/\.00$/, '')}/month` : ''}
            </div>
            {!compact && <div className="text-label-sm text-light-on-surface-variant mt-1">{p.aiCredits} AI scan credits</div>}
          </button>
        );
      })}
    </div>
  );
}
