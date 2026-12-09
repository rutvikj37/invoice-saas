import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Printer } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatINR } from '../utils/format.js';

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function Side({ title, groups, total }) {
  const shown = groups.filter((g) => g.lines.length);
  return (
    <div className="flex flex-col border border-light-outline-variant rounded-lg overflow-hidden bg-light-surface-container-lowest">
      <div className="px-4 py-2.5 bg-light-surface-container font-title text-title-sm">{title}</div>
      <div className="flex-1 divide-y divide-light-outline-variant">
        {shown.map((g) => {
          const sub = g.lines.reduce((t, l) => t + Number(l.amount || 0), 0);
          const isDiff = g.lines.some((l) => l.difference);
          return (
            <div key={g.group} className={`px-4 py-2.5 ${isDiff ? 'bg-warning/10' : ''}`}>
              <div className="flex justify-between gap-3 font-semibold text-body-sm">
                <span>{g.group}</span>
                <span className="tabular-nums">{formatINR(sub)}</span>
              </div>
              {(g.lines.length > 1 || g.lines[0].name !== g.group) && (
                <div className="mt-1 flex flex-col gap-0.5">
                  {g.lines.map((l) => (
                    <div key={l.name} className="flex justify-between gap-3 text-body-sm text-light-on-surface-variant pl-3">
                      <span>{l.name}</span>
                      <span className={`tabular-nums ${Number(l.amount) < 0 ? 'text-light-error' : ''}`}>{formatINR(l.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="px-4 py-3 border-t-2 border-light-on-surface flex justify-between font-title text-title-sm">
        <span>Total</span>
        <span className="tabular-nums">{formatINR(total)}</span>
      </div>
    </div>
  );
}

export function BalanceSheetPage() {
  const { company } = useAuth();
  const [asOf, setAsOf] = useState(today());
  const [bs, setBs] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setBs(null);
    setError('');
    apiRequest(`/accounts/reports/balance-sheet?asOf=${asOf}`).then(setBs).catch((e) => setError(e.message));
  }, [asOf]);

  const fyEnd = bs ? `${Number(bs.fy.slice(3, 7)) + 1}-03-31` : null;
  const p = bs?.profit;

  return (
    <div className="flex flex-col gap-5">
      <div className="no-print">
        <Link to="/accounts" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
          <ArrowLeft className="w-4 h-4" /> Accounts
        </Link>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Balance Sheet</h1>
          <p className="text-body-md text-light-on-surface-variant">{company?.legal_name} · as on {asOf}{bs ? ` · ${bs.fy}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" aria-label="As on date" />
          {fyEnd && fyEnd !== asOf && (
            <button type="button" onClick={() => setAsOf(fyEnd > today() ? today() : fyEnd)} className="h-9 px-3 rounded-md border border-light-outline-variant text-label-md">
              {fyEnd > today() ? 'Today' : `31 Mar ${fyEnd.slice(0, 4)}`}
            </button>
          )}
          <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md">
            <Printer className="w-4 h-4" /> Print
          </button>
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
      {!bs && !error && <div className="py-12 text-center text-light-on-surface-variant">Preparing balance sheet…</div>}

      {bs && (
        <>
          {Math.abs(bs.difference) >= 0.01 && (
            <div className="p-3 rounded-lg bg-warning/10 border border-warning/30 text-body-sm flex items-start gap-2 no-print">
              <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
              <span>
                There is a difference of <strong>{formatINR(Math.abs(bs.difference))}</strong> because some opening balances are missing (capital, bank, loans, assets or party balances).{' '}
                <Link to="/accounts?tab=OPENING" className="text-light-primary underline">Enter opening balances</Link>
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Side title="Liabilities & Capital" groups={bs.liabilities} total={bs.totalLiabilities} />
            <Side title="Assets" groups={bs.assets} total={bs.totalAssets} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-light-outline-variant rounded-lg bg-light-surface-container-lowest">
              <div className="px-4 py-2.5 bg-light-surface-container font-title text-title-sm flex justify-between">
                <span>Trading and Profit & Loss</span>
                <span className="text-label-md text-light-on-surface-variant">{bs.fy.replace('FY ', '')} to {asOf}</span>
              </div>
              <div className="px-4 py-3 flex flex-col gap-1 text-body-sm">
                {[
                  ['Net sales', p.netSales],
                  ['Opening stock', p.openingStock],
                  ['Add: net purchases', p.netPurchases],
                  ['Less: closing stock', -p.closingStock],
                  ['Cost of goods sold', p.cogs, true],
                  ['Gross profit', p.grossProfit, true],
                  ['Less: expenses', -p.expenses],
                  [p.netProfit >= 0 ? 'Net profit' : 'Net loss', p.netProfit, true],
                ].map(([label, v, bold]) => (
                  <div key={label} className={`flex justify-between gap-3 ${bold ? 'font-semibold border-t border-light-outline-variant pt-1' : 'text-light-on-surface-variant'}`}>
                    <span>{label}</span>
                    <span className={`tabular-nums ${v < 0 && bold ? 'text-light-error' : ''}`}>{formatINR(v)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="border border-light-outline-variant rounded-lg bg-light-surface-container-lowest">
              <div className="px-4 py-2.5 bg-light-surface-container font-title text-title-sm">GST position (all periods to date)</div>
              <div className="px-4 py-3 flex flex-col gap-1 text-body-sm">
                {[
                  ['Output GST on sales', bs.gst.output],
                  ['Less: input credit (purchases & expenses)', -bs.gst.input],
                  ['Less: GST paid to government', -bs.gst.paid],
                  [bs.gst.net >= 0 ? 'GST payable' : 'Input credit carried forward', Math.abs(bs.gst.net), true],
                ].map(([label, v, bold]) => (
                  <div key={label} className={`flex justify-between gap-3 ${bold ? 'font-semibold border-t border-light-outline-variant pt-1' : 'text-light-on-surface-variant'}`}>
                    <span>{label}</span>
                    <span className="tabular-nums">{formatINR(v)}</span>
                  </div>
                ))}
                <p className="text-label-sm text-light-on-surface-variant mt-2">
                  Record each GST challan under Accounts → Add entry → “GST / tax paid to government”, so the payable here matches the portal.
                </p>
              </div>
            </div>
          </div>
          <p className="text-label-sm text-light-on-surface-variant">
            Closing stock is valued at each item’s purchase price. Customer advances appear under creditors and vendor advances under debtors. TDS deducted by customers stays in their balance until settled.
          </p>
        </>
      )}
    </div>
  );
}
