import React from 'react';
import { Plus, Star, Trash2 } from 'lucide-react';
import { formatINR } from '../../utils/format.js';
import { NumberInput } from '../common/NumberInput.jsx';

export const DEFAULT_PLANS = [
  { code: 'PLAN_6M', name: '6 Months', months: 6, days: 182, priceInr: 2499, aiCredits: 100, enabled: true, popular: true },
  { code: 'PLAN_12M', name: 'Yearly', months: 12, days: 365, priceInr: 3999, aiCredits: 100, enabled: true, popular: false },
];

const cell = 'h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface tabular-nums w-full';

/** Super-admin editor for subscription plans (price before GST, duration, AI credits). */
export function PlansEditor({ plans, gstRate = 18, onChange }) {
  const list = Array.isArray(plans) && plans.length ? plans : DEFAULT_PLANS;
  const monthly = list.find((p) => Number(p.months) === 1)?.priceInr;
  const update = (idx, patch) => onChange(list.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  const setPopular = (idx) => onChange(list.map((p, i) => ({ ...p, popular: i === idx })));

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="font-title text-title-md">Subscription plans</h3>
        <p className="text-body-sm text-light-on-surface-variant">
          Shown on the landing page, checkout and renewal. Prices are before GST ({gstRate}%). The starred plan is highlighted as “Most popular”.
        </p>
      </div>
      <div className="overflow-x-auto border border-light-outline-variant rounded-lg">
        <table className="w-full text-left border-collapse text-body-sm">
          <thead className="bg-light-surface-container">
            <tr>
              {['', 'Name', 'Months', 'Days', 'Price (₹)', 'AI credits', 'Branches', 'Customer pays', 'On', ''].map((h, i) => (
                <th key={i} className="px-2.5 py-2 font-label text-label-md text-light-on-surface-variant whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {list.map((p, idx) => {
              const price = Number(p.priceInr || 0);
              const total = price * (1 + Number(gstRate || 0) / 100);
              const save = monthly && p.months > 1 ? Math.round((1 - price / (monthly * p.months)) * 100) : 0;
              return (
                <tr key={idx}>
                  <td className="px-2.5 py-2">
                    <button type="button" onClick={() => setPopular(idx)} aria-label={`Mark ${p.name} as most popular`} title="Most popular" className={p.popular ? 'text-amber-500' : 'text-light-outline hover:text-amber-500'}>
                      <Star className="w-4 h-4" fill={p.popular ? 'currentColor' : 'none'} />
                    </button>
                  </td>
                  <td className="px-2.5 py-2 min-w-[130px]"><input aria-label="Plan name" value={p.name} onChange={(e) => update(idx, { name: e.target.value })} className={cell} /></td>
                  <td className="px-2.5 py-2 w-20">
                    <NumberInput aria-label="Months" min="1" max="60" value={p.months}
                      onChange={(e) => { const m = Number(e.target.value); update(idx, { months: m, days: m === 12 ? 365 : Math.round(m * 30.4) }); }} className={cell} />
                  </td>
                  <td className="px-2.5 py-2 w-24"><NumberInput aria-label="Days" min="1" value={p.days} onChange={(e) => update(idx, { days: Number(e.target.value) })} className={cell} /></td>
                  <td className="px-2.5 py-2 w-28"><NumberInput aria-label="Price before GST" min="1" value={p.priceInr} onChange={(e) => update(idx, { priceInr: Number(e.target.value) })} className={cell} /></td>
                  <td className="px-2.5 py-2 w-24"><NumberInput aria-label="AI credits" min="0" value={p.aiCredits} onChange={(e) => update(idx, { aiCredits: Number(e.target.value) })} className={cell} /></td>
                  <td className="px-2.5 py-2 w-24"><NumberInput aria-label="Branches allowed (0 = unlimited)" title="Branches allowed, head office included. 0 = unlimited." min="0" value={p.maxBranches ?? 0} onChange={(e) => update(idx, { maxBranches: Number(e.target.value) })} className={cell} /></td>
                  <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">
                    {formatINR(total)}
                    <div className="text-label-sm text-light-on-surface-variant">{formatINR(price / Math.max(1, p.months))}/mo{save > 0 ? ` · save ${save}%` : ''}</div>
                  </td>
                  <td className="px-2.5 py-2"><input aria-label="Enabled" type="checkbox" checked={p.enabled !== false} onChange={(e) => update(idx, { enabled: e.target.checked })} /></td>
                  <td className="px-2.5 py-2">
                    <button type="button" aria-label={`Remove ${p.name}`} disabled={list.length === 1} onClick={() => onChange(list.filter((_, i) => i !== idx))} className="p-1.5 rounded text-light-error disabled:opacity-30">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={() => onChange([...list, { code: `PLAN_${Date.now().toString(36).toUpperCase()}`, name: '3 Months', months: 3, days: 91, priceInr: 1499, aiCredits: 25, enabled: true, popular: false }])}
        className="self-start inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-light-outline-variant text-label-md"
      >
        <Plus className="w-3.5 h-3.5" /> Add plan
      </button>
    </div>
  );
}
