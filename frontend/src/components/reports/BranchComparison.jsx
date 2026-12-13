import React, { useEffect, useState } from 'react';
import { Download, GitBranch, Printer } from 'lucide-react';
import { apiRequest, downloadText } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { formatDateSlash, formatMoney, formatNumberIN } from '../../utils/format.js';
import { PRESETS, presetRange } from './BusinessReports.jsx';

/** Columns of the comparison: [key, label, kind]. */
const COLUMNS = [
  ['invoices', 'Invoices', 'number'],
  ['sales', 'Net sales', 'money'],
  ['salesShare', 'Share', 'percent'],
  ['collections', 'Collections', 'money'],
  ['receivables', 'Receivables', 'money'],
  ['overdue', 'Overdue', 'money'],
  ['purchases', 'Net purchases', 'money'],
  ['payables', 'Payables', 'money'],
  ['expenses', 'Expenses', 'money'],
  ['profit', 'Profit', 'money'],
  ['margin', 'Margin', 'percent'],
];

function cell(kind, v) {
  if (v === null || v === undefined) return '';
  if (kind === 'money') return formatMoney(v);
  if (kind === 'percent') return `${formatNumberIN(v)}%`;
  return Number(v).toLocaleString('en-IN');
}

/** Branches side by side for a period (Reports → Branches). */
export function BranchComparison() {
  const { company } = useAuth();
  const [preset, setPreset] = useState('THIS_FY');
  const [range, setRange] = useState(presetRange('THIS_FY'));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError('');
    // branchId=all: the comparison always covers every branch the user can see.
    apiRequest(`/reports/branches/compare?branchId=all&from=${range[0]}&to=${range[1]}`)
      .then(setData)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [range]);

  const exportCsv = async () => {
    const csv = await apiRequest(`/reports/branches/compare?branchId=all&from=${range[0]}&to=${range[1]}&format=csv`, { rawText: true });
    downloadText(csv, `branch-comparison-${range[0]}-to-${range[1]}.csv`);
  };

  const rows = data?.rows || [];
  const maxSales = Math.max(1, ...rows.map((r) => Math.abs(r.sales)));
  const best = rows.length > 1 ? [...rows].sort((a, b) => b.profit - a.profit)[0] : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-end justify-between gap-3 no-print">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Period</span>
            <select
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value);
                if (e.target.value !== 'CUSTOM') setRange(presetRange(e.target.value));
              }}
              className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
            >
              {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">From</span>
            <input type="date" value={range[0]} onChange={(e) => { setPreset('CUSTOM'); setRange([e.target.value, range[1]]); }} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">To</span>
            <input type="date" value={range[1]} onChange={(e) => { setPreset('CUSTOM'); setRange([range[0], e.target.value]); }} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          </label>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md"><Download className="w-4 h-4" /> CSV</button>
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md"><Printer className="w-4 h-4" /> Print / PDF</button>
        </div>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-light-outline-variant">
          <h2 className="font-title text-title-lg inline-flex items-center gap-2"><GitBranch className="w-5 h-5" /> Branch comparison</h2>
          <p className="text-body-sm text-light-on-surface-variant">
            {company?.legal_name} · {formatDateSlash(range[0])} – {formatDateSlash(range[1])} · Amounts exclude GST. Receivables and payables are what is outstanding today.
            {best && best.profit > 0 ? ` Most profitable: ${best.branch}.` : ''}
          </p>
        </div>
        {error ? (
          <p className="p-5 text-body-sm text-light-error" role="alert">{error}</p>
        ) : !data ? (
          <p className="p-5 text-body-sm text-light-on-surface-variant">Loading…</p>
        ) : (
          <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full text-left border-collapse text-body-sm">
              <thead>
                <tr className="bg-light-surface-container">
                  <th className="px-4 py-2.5 font-label text-label-md text-light-on-surface-variant">Branch</th>
                  {COLUMNS.map(([k, l]) => (
                    <th key={k} className="px-4 py-2.5 font-label text-label-md text-light-on-surface-variant text-right whitespace-nowrap">{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {rows.map((r) => (
                  <tr key={r.branchId}>
                    <td className="px-4 py-2 min-w-[180px]">
                      <div className="font-medium">{r.branch} <span className="font-mono text-mono-sm text-light-outline">{r.code}</span>{!r.active && <span className="ml-1 text-label-sm text-light-outline">(off)</span>}</div>
                      <div className="font-mono text-mono-sm text-light-outline">{r.gstin || 'No GSTIN'}</div>
                      <div className="mt-1 h-1.5 rounded-full bg-light-surface-container overflow-hidden" aria-hidden="true">
                        <div className="h-full bg-light-primary" style={{ width: `${Math.max(0, (r.sales / maxSales) * 100)}%` }} />
                      </div>
                    </td>
                    {COLUMNS.map(([k, , kind]) => (
                      <td key={k} className={`px-4 py-2 text-right tabular-nums whitespace-nowrap ${kind === 'money' && r[k] < 0 ? 'text-light-error' : ''} ${k === 'profit' ? 'font-semibold' : ''} ${k === 'overdue' && r[k] > 0 ? 'text-warning' : ''}`}>
                        {cell(kind, r[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 && (
                <tfoot>
                  <tr className="border-t-2 border-light-outline font-semibold bg-light-surface-container-low">
                    <td className="px-4 py-2.5">Total</td>
                    {COLUMNS.map(([k, , kind]) => (
                      <td key={k} className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">{k === 'salesShare' ? '100%' : cell(kind, data.totals[k])}</td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
