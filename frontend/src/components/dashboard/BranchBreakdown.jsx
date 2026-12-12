import React from 'react';
import { Link } from 'react-router-dom';
import { GitBranch } from 'lucide-react';
import { formatINR, formatNumberIN } from '../../utils/format.js';

/**
 * Consolidated view on the dashboard: every branch side by side for this
 * financial year so far. Clicking a branch narrows the dashboard to it.
 */
export function BranchBreakdown({ breakdown, onPick }) {
  const rows = breakdown?.rows || [];
  if (rows.length < 2) return null;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.sales)));
  const t = breakdown.totals;
  return (
    <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
      <header className="px-5 py-3.5 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-title text-title-md inline-flex items-center gap-2"><GitBranch className="w-4 h-4 text-light-primary" /> Branches this financial year</h2>
          <p className="text-body-sm text-light-on-surface-variant">Excluding GST, from {breakdown.from}. Receivables are outstanding today. Click a branch to see only its figures.</p>
        </div>
        <Link to="/reports?view=branches" className="font-label text-label-md text-light-primary hover:underline">Full comparison →</Link>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-body-sm">
          <thead>
            <tr className="bg-light-surface-container text-light-on-surface-variant">
              <th className="px-4 py-2 font-label text-label-md">Branch</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Sales</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Collected</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Receivables</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Purchases</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Expenses</th>
              <th className="px-4 py-2 font-label text-label-md text-right">Profit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant">
            {rows.map((r) => (
              <tr key={r.branchId} className="hover:bg-light-surface-container-low">
                <td className="px-4 py-2 min-w-[170px]">
                  <button type="button" onClick={() => onPick?.(r.branchId)} className="text-left w-full">
                    <span className="font-medium hover:underline">{r.branch}</span> <span className="font-mono text-mono-sm text-light-outline">{r.code}</span>
                    <span className="block mt-1 h-1.5 rounded-full bg-light-surface-container overflow-hidden" aria-hidden="true">
                      <span className="block h-full bg-light-primary" style={{ width: `${Math.max(0, (r.sales / max) * 100)}%` }} />
                    </span>
                  </button>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatINR(r.sales)} <span className="text-light-outline text-label-sm">{formatNumberIN(r.salesShare)}%</span></td>
                <td className="px-4 py-2 text-right tabular-nums">{formatINR(r.collections)}</td>
                <td className={`px-4 py-2 text-right tabular-nums ${r.overdue > 0 ? 'text-warning' : ''}`}>{formatINR(r.receivables)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatINR(r.purchases)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{formatINR(r.expenses)}</td>
                <td className={`px-4 py-2 text-right tabular-nums font-semibold ${r.profit < 0 ? 'text-light-error' : ''}`}>{formatINR(r.profit)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-light-outline font-semibold bg-light-surface-container-low">
              <td className="px-4 py-2">Total</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.sales)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.collections)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.receivables)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.purchases)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.expenses)}</td>
              <td className="px-4 py-2 text-right tabular-nums">{formatINR(t.profit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
