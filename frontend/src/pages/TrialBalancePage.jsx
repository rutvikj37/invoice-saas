import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatINR } from '../utils/format.js';

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export function TrialBalancePage() {
  const { company } = useAuth();
  const [asOf, setAsOf] = useState(today());
  const [tb, setTb] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setTb(null);
    setError('');
    apiRequest(`/accounts/reports/trial-balance?asOf=${asOf}`).then(setTb).catch((e) => setError(e.message));
  }, [asOf]);

  const groups = [];
  for (const r of tb?.rows || []) {
    let g = groups.find((x) => x.name === r.group);
    if (!g) groups.push((g = { name: r.group, rows: [] }));
    g.rows.push(r);
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="no-print">
        <Link to="/accounts/balance-sheet" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
          <ArrowLeft className="w-4 h-4" /> Balance Sheet
        </Link>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Trial Balance</h1>
          <p className="text-body-md text-light-on-surface-variant">{company?.legal_name} · as on {asOf}{tb ? ` · ${tb.fy}` : ''}</p>
        </div>
        <div className="flex items-center gap-2 no-print">
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" aria-label="As on date" />
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md">
            <Printer className="w-4 h-4" /> Print
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
      {!tb && !error && <div className="py-12 text-center text-light-on-surface-variant">Preparing trial balance…</div>}

      {tb && (
        <div className="border border-light-outline-variant rounded-lg overflow-x-auto bg-light-surface-container-lowest">
          <table className="w-full text-body-sm min-w-[520px]">
            <thead className="bg-light-surface-container">
              <tr>
                <th className="text-left px-4 py-2.5 font-label text-label-md">Ledger</th>
                <th className="text-right px-4 py-2.5 font-label text-label-md w-40">Debit (₹)</th>
                <th className="text-right px-4 py-2.5 font-label text-label-md w-40">Credit (₹)</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <React.Fragment key={g.name}>
                  <tr className="border-t border-light-outline-variant">
                    <td colSpan={3} className="px-4 pt-3 pb-1 font-semibold">{g.name}</td>
                  </tr>
                  {g.rows.map((r, i) => (
                    <tr key={`${g.name}-${i}`}>
                      <td className="px-4 py-1 pl-8 text-light-on-surface-variant">{r.name}</td>
                      <td className="px-4 py-1 text-right tabular-nums">{r.debit ? formatINR(r.debit) : ''}</td>
                      <td className="px-4 py-1 text-right tabular-nums">{r.credit ? formatINR(r.credit) : ''}</td>
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-light-on-surface font-title text-title-sm">
                <td className="px-4 py-3">Total</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(tb.totalDebit)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatINR(tb.totalCredit)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="px-4 py-3 text-label-sm text-light-on-surface-variant border-t border-light-outline-variant">
            Figures are for {tb.fy} up to {asOf}. Closing stock ({formatINR(tb.closingStock)}) is not a ledger balance; it appears in the Trading account and Balance Sheet.
          </p>
        </div>
      )}
    </div>
  );
}
