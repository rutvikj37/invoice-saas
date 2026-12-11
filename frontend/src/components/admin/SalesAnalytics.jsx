import React, { useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, IndianRupee, Repeat, Sparkles, Tag, TrendingDown, TrendingUp, UserPlus, Users } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { Badge } from '../ui/Badge.jsx';
import { formatDate, formatINR } from '../../utils/format.js';

const SERIES = [
  { key: 'newRevenue', label: 'New sales', fill: 'fill-light-primary', swatch: 'bg-light-primary' },
  { key: 'renewalRevenue', label: 'Renewals', fill: 'fill-light-tertiary', swatch: 'bg-light-tertiary' },
  { key: 'topupRevenue', label: 'AI top-ups', fill: 'fill-amber-500', swatch: 'bg-amber-500' },
];

const KIND_BADGE = {
  NEW: { label: 'New sale', variant: 'primary' },
  RENEWAL: { label: 'Renewal', variant: 'success' },
  TOPUP: { label: 'AI top-up', variant: 'warning' },
};

const card = 'bg-light-surface-container-lowest border border-light-outline-variant rounded-xl';

function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }) + (m === 1 ? ` ${String(y).slice(2)}` : '');
}

function compactINR(v) {
  const n = Number(v || 0);
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (n >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
}

function Kpi({ icon: Icon, label, value, sub, tone }) {
  return (
    <div className={`${card} p-5`}>
      <div className="flex items-center justify-between gap-2">
        <div className="font-label text-label-md text-light-on-surface-variant">{label}</div>
        {Icon && <Icon className="w-4 h-4 text-light-outline shrink-0" />}
      </div>
      <div className={`font-headline text-headline-lg tabular-nums mt-1 ${tone || ''}`}>{value}</div>
      {sub && <div className="text-body-sm text-light-on-surface-variant mt-1">{sub}</div>}
    </div>
  );
}

function RevenueChart({ series }) {
  const [hover, setHover] = useState(null);
  const W = 1000;
  const H = 260;
  const padL = 48;
  const padB = 24;
  const padT = 8;
  const max = Math.max(1, ...series.map((m) => m.total));
  const step = (W - padL) / series.length;
  const barW = Math.min(36, step * 0.62);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => max * f);
  const h = hover != null ? series[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Monthly revenue by source">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="stroke-light-outline-variant" strokeDasharray={t ? '3 3' : undefined} />
            <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="fill-light-on-surface-variant" fontSize="11">{compactINR(t)}</text>
          </g>
        ))}
        {series.map((m, i) => {
          const x = padL + i * step + (step - barW) / 2;
          let acc = 0;
          return (
            <g key={m.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={padL + i * step} y={padT} width={step} height={H - padT - padB} className={hover === i ? 'fill-light-surface-container' : 'fill-transparent'} />
              {SERIES.map((s) => {
                const v = m[s.key];
                if (!v) return null;
                const top = y(acc + v);
                const bottom = y(acc);
                acc += v;
                return <rect key={s.key} x={x} y={top} width={barW} height={Math.max(1, bottom - top)} className={s.fill} />;
              })}
              <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="fill-light-on-surface-variant" fontSize="11">{monthLabel(m.month)}</text>
            </g>
          );
        })}
      </svg>
      {h && (
        <div className="absolute top-2 right-2 bg-light-surface border border-light-outline-variant rounded-lg shadow-sm p-3 text-body-sm min-w-[180px] pointer-events-none">
          <div className="font-label text-label-md mb-1">{monthLabel(h.month)} {h.month.slice(0, 4)}</div>
          {SERIES.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-3 tabular-nums">
              <span className="flex items-center gap-1.5"><span className={`w-2 h-2 rounded-sm ${s.swatch}`} />{s.label}</span>
              <span>{formatINR(h[s.key])}</span>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-light-outline-variant mt-1 pt-1 font-label tabular-nums">
            <span>Total</span><span>{formatINR(h.total)}</span>
          </div>
          <div className="text-light-on-surface-variant mt-1">{h.newCustomers} new · {h.renewals} renewed · {h.signups} sign-ups</div>
        </div>
      )}
    </div>
  );
}

function FunnelBars({ series }) {
  const max = Math.max(1, ...series.map((m) => Math.max(m.signups, m.newCustomers)));
  return (
    <div className="flex items-end gap-1.5 h-36">
      {series.map((m) => (
        <div key={m.month} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${m.month}: ${m.signups} sign-ups, ${m.newCustomers} paid`}>
          <div className="w-full flex items-end justify-center gap-0.5 h-28">
            <div className="w-1/2 max-w-[12px] rounded-t bg-light-outline-variant" style={{ height: `${(m.signups / max) * 100}%` }} />
            <div className="w-1/2 max-w-[12px] rounded-t bg-light-primary" style={{ height: `${(m.newCustomers / max) * 100}%` }} />
          </div>
          <div className="text-[10px] text-light-on-surface-variant truncate">{monthLabel(m.month)}</div>
        </div>
      ))}
    </div>
  );
}

function Table({ head, rows, empty }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-body-sm">
        <thead>
          <tr className="text-left text-light-on-surface-variant border-b border-light-outline-variant">
            {head.map((hd, i) => (
              <th key={hd} className={`py-2 font-label text-label-md ${i > 0 ? 'text-right' : ''}`}>{hd}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={head.length} className="py-6 text-center text-light-on-surface-variant">{empty}</td></tr>
          ) : rows}
        </tbody>
      </table>
    </div>
  );
}

const SYNC_KIND = { PLAN_PURCHASE: 'New sale', PLAN_RENEWAL: 'Renewal', AI_CREDIT_TOPUP: 'AI top-up' };
const SYNC_STATUS = {
  SYNCED: { label: 'Invoiced', variant: 'success' },
  PENDING: { label: 'Retrying', variant: 'warning' },
  NEEDS_REVIEW: { label: 'Needs review', variant: 'error' },
};

/** Paid purchases pushed to TechX's own billing software (techx_invoice) as tax invoices. */
function TechxInvoiceSync({ refreshKey }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    apiRequest('/workspace/admin/techx-invoice-sync')
      .then((d) => alive && (setData(d), setError('')))
      .catch((err) => alive && setError(err.message || 'Could not load TechX invoice status.'));
    return () => { alive = false; };
  }, [refreshKey, reload]);

  const retry = async (id) => {
    setBusy(id);
    try {
      await apiRequest(`/workspace/admin/techx-invoice-sync/${id}/retry`, { method: 'POST' });
    } catch (err) {
      setError(err.message || 'Retry failed.');
    } finally {
      setBusy(null);
      setReload((n) => n + 1);
    }
  };

  if (!data) return error ? <div className="text-body-sm text-light-error">{error}</div> : null;
  const rows = [...data.open, ...data.recent];
  return (
    <div className={`${card} p-5 flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-title text-title-md">TechX tax invoices</h2>
        <div className="flex gap-2 text-body-sm">
          <Badge variant="success">{data.counts.synced} invoiced</Badge>
          {data.counts.pending > 0 && <Badge variant="warning">{data.counts.pending} retrying</Badge>}
          {data.counts.needsReview > 0 && <Badge variant="error">{data.counts.needsReview} need review</Badge>}
        </div>
      </div>
      <p className="text-body-sm text-light-on-surface-variant">
        Every paid plan, renewal and AI top-up is invoiced automatically in TechX billing
        {data.targetUrl ? <> (<span className="font-mono">{data.targetUrl}</span>)</> : null}. Failed ones retry by themselves; use Retry after fixing the cause.
      </p>
      {!data.configured && (
        <div className="p-3 rounded-lg bg-warning-container text-on-warning-container text-body-sm flex gap-2 items-start">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          Not connected: set TECHX_INVOICE_URL and TECHX_INVOICE_SECRET in the server .env. Purchases are queued and will be invoiced once it is set.
        </div>
      )}
      {error && <div className="text-body-sm text-light-error">{error}</div>}
      <Table
        head={['Customer', 'Type', 'Amount paid', 'TechX invoice', 'Date']}
        empty="No paid purchases yet."
        rows={rows.map((r) => {
          const st = SYNC_STATUS[r.status] || SYNC_STATUS.PENDING;
          return (
            <tr key={r.id} className="border-b border-light-outline-variant last:border-0 align-top">
              <td className="py-2">
                <div className="truncate max-w-[240px]">{r.buyer_label || '—'}</div>
                <div className="text-light-on-surface-variant text-[12px] font-mono">{r.razorpay_payment_id}</div>
              </td>
              <td className="py-2 text-right">{SYNC_KIND[r.purchase_kind] || r.purchase_kind}</td>
              <td className="py-2 text-right tabular-nums">{formatINR(r.amount_inr)}</td>
              <td className="py-2 text-right">
                {r.status === 'SYNCED' ? (
                  <span className="font-mono">{r.remote_invoice_no}</span>
                ) : (
                  <div className="flex flex-col items-end gap-1">
                    <div className="flex items-center gap-2">
                      <Badge variant={st.variant}>{st.label}</Badge>
                      <button
                        type="button"
                        onClick={() => retry(r.id)}
                        disabled={busy === r.id}
                        className="px-2.5 py-1 rounded-lg border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container disabled:opacity-50"
                      >
                        {busy === r.id ? 'Retrying…' : 'Retry'}
                      </button>
                    </div>
                    {r.last_error && <div className="text-[12px] text-light-error max-w-[320px] text-right">{r.last_error}</div>}
                    <div className="text-[12px] text-light-on-surface-variant">{r.attempts} attempt{r.attempts === 1 ? '' : 's'}</div>
                  </div>
                )}
              </td>
              <td className="py-2 text-right whitespace-nowrap">{formatDate(r.synced_at || r.created_at)}</td>
            </tr>
          );
        })}
      />
    </div>
  );
}

export function SalesAnalytics({ refreshKey }) {
  const [months, setMonths] = useState(12);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    apiRequest(`/workspace/admin/sales-analytics?months=${months}`)
      .then((d) => alive && setData(d))
      .catch((err) => alive && setError(err.message || 'Could not load sales analytics.'));
    return () => { alive = false; };
  }, [months, refreshKey]);

  if (error) return <div className="p-4 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>;
  if (!data) return <div className="p-6 text-light-on-surface-variant">Loading sales analytics…</div>;

  const k = data.kpis;
  const periodTotal = data.series.reduce((acc, m) => acc + m.total, 0);
  const mom = k.momChangePct;
  const fyLabel = `FY ${new Date(k.fyStart).getUTCFullYear()}-${String(new Date(k.fyStart).getUTCFullYear() + 1).slice(2)}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Kpi
          icon={IndianRupee}
          label="Revenue this month"
          value={formatINR(k.thisMonthRevenue)}
          tone="text-light-primary"
          sub={
            <span className="inline-flex items-center gap-1">
              {mom == null ? 'First sales this month' : (
                <>
                  {mom >= 0 ? <TrendingUp className="w-3.5 h-3.5 text-success" /> : <TrendingDown className="w-3.5 h-3.5 text-light-error" />}
                  <span className={mom >= 0 ? 'text-success' : 'text-light-error'}>{mom >= 0 ? '+' : ''}{mom}%</span>
                  <span>vs last month ({formatINR(k.lastMonthRevenue)})</span>
                </>
              )}
            </span>
          }
        />
        <Kpi icon={Repeat} label="ARR / MRR" value={formatINR(k.arr)} sub={`MRR ${formatINR(k.mrr)} · ARPA ${formatINR(k.arpa)}`} />
        <Kpi icon={Users} label="Paying customers" value={k.activePaying} sub={`${k.activeTrials} on trial · ${k.churned12m} churned (12 mo)`} />
        <Kpi icon={TrendingUp} label={`${fyLabel} revenue`} value={formatINR(k.fyRevenue)} sub={`Lifetime ${formatINR(k.lifetimeRevenue)} · GST ${formatINR(k.lifetimeGst)}`} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Kpi icon={CalendarClock} label="Renewals due (30 days)" value={k.renewalsDue30Count} sub={`${formatINR(k.renewalsDue30Value)} up for renewal`} />
        <Kpi icon={Repeat} label="Renewal rate (12 mo)" value={k.renewalRatePct == null ? '—' : `${k.renewalRatePct}%`} sub="Paid terms that ended and were renewed" />
        <Kpi icon={UserPlus} label="Sign-up → paid" value={k.signupToPaidPct == null ? '—' : `${k.signupToPaidPct}%`} sub={`${k.payingCustomersEver} paid of ${k.totalSignups} sign-ups`} />
        <Kpi
          icon={AlertTriangle}
          label="Paid, not activated"
          value={k.pendingActivations}
          tone={k.pendingActivations ? 'text-warning' : ''}
          sub={k.pendingActivations ? `${formatINR(k.pendingActivationValue)} — follow up so they start using it` : 'Every buyer has activated'}
        />
      </div>

      <div className={`${card} p-5 flex flex-col gap-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-title text-title-md">Revenue by month</h2>
            <p className="text-body-sm text-light-on-surface-variant">
              {formatINR(periodTotal)} in the last {data.months} months · net of GST, Razorpay-confirmed only
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden md:flex items-center gap-3 text-body-sm">
              {SERIES.map((s) => (
                <span key={s.key} className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-sm ${s.swatch}`} />{s.label}</span>
              ))}
            </div>
            <div className="inline-flex rounded-md border border-light-outline-variant overflow-hidden">
              {[6, 12, 24].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMonths(m)}
                  className={`h-8 px-3 font-label text-label-sm ${months === m ? 'bg-light-primary text-light-on-primary' : 'hover:bg-light-surface-container'}`}
                >
                  {m}M
                </button>
              ))}
            </div>
          </div>
        </div>
        <RevenueChart series={data.series} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className={`lg:col-span-5 ${card} p-5 flex flex-col gap-3`}>
          <div>
            <h2 className="font-title text-title-md">Sign-ups vs new paying customers</h2>
            <p className="text-body-sm text-light-on-surface-variant flex items-center gap-3">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-light-outline-variant" />Sign-ups</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-light-primary" />Paid</span>
            </p>
          </div>
          <FunnelBars series={data.series} />
        </div>

        <div className={`lg:col-span-7 ${card} p-5 flex flex-col gap-3`}>
          <h2 className="font-title text-title-md">Sales by plan</h2>
          <Table
            head={['Plan', 'Sold', 'Renewals', 'Revenue', 'Share']}
            empty="No plan sales yet."
            rows={data.byPlan.map((p) => {
              const planTotal = data.byPlan.reduce((acc, x) => acc + x.revenue, 0) || 1;
              const share = Math.round((p.revenue / planTotal) * 100);
              return (
                <tr key={p.plan} className="border-b border-light-outline-variant last:border-0">
                  <td className="py-2">{p.plan}</td>
                  <td className="py-2 text-right tabular-nums">{p.count}</td>
                  <td className="py-2 text-right tabular-nums">{p.renewals}</td>
                  <td className="py-2 text-right tabular-nums">{formatINR(p.revenue)}</td>
                  <td className="py-2 text-right">
                    <div className="inline-flex items-center gap-2 justify-end w-full">
                      <div className="w-16 h-1.5 rounded-full bg-light-surface-container overflow-hidden">
                        <div className="h-full bg-light-primary" style={{ width: `${share}%` }} />
                      </div>
                      <span className="tabular-nums w-9 text-right">{share}%</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className={`${card} p-5 flex flex-col gap-3`}>
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md">Upcoming renewals (90 days)</h2>
            <CalendarClock className="w-4 h-4 text-light-outline" />
          </div>
          <Table
            head={['Customer', 'Plan', 'Value', 'Expires']}
            empty="No paid subscriptions expire in the next 90 days."
            rows={data.upcomingRenewals.map((r) => (
              <tr key={r.subscriptionId} className="border-b border-light-outline-variant last:border-0">
                <td className="py-2">
                  <div className="truncate max-w-[200px]">{r.customer}</div>
                  <div className="text-light-on-surface-variant text-[12px] truncate max-w-[200px]">{r.email}</div>
                </td>
                <td className="py-2 text-right">{r.plan}</td>
                <td className="py-2 text-right tabular-nums">{formatINR(r.amount)}</td>
                <td className="py-2 text-right">
                  <Badge variant={r.daysLeft <= 7 ? 'error' : r.daysLeft <= 30 ? 'warning' : 'neutral'}>
                    {r.daysLeft <= 0 ? 'Today' : `${r.daysLeft}d`} · {formatDate(r.expiresAt)}
                  </Badge>
                </td>
              </tr>
            ))}
          />
        </div>

        <div className={`${card} p-5 flex flex-col gap-3`}>
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md">Churned customers (12 months)</h2>
            <TrendingDown className="w-4 h-4 text-light-outline" />
          </div>
          <Table
            head={['Customer', 'Plan', 'Value lost', 'Expired']}
            empty="No paid customer has lapsed without renewing."
            rows={data.churned.map((c, i) => (
              <tr key={`${c.email}-${i}`} className="border-b border-light-outline-variant last:border-0">
                <td className="py-2">
                  <div className="truncate max-w-[200px]">{c.customer}</div>
                  <div className="text-light-on-surface-variant text-[12px] truncate max-w-[200px]">{c.email}</div>
                </td>
                <td className="py-2 text-right">{c.plan}</td>
                <td className="py-2 text-right tabular-nums">{formatINR(c.amount)}</td>
                <td className="py-2 text-right">{formatDate(c.expiredAt)}</td>
              </tr>
            ))}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className={`${card} p-5 flex flex-col gap-3`}>
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md">Promo code performance</h2>
            <Tag className="w-4 h-4 text-light-outline" />
          </div>
          <Table
            head={['Code', 'Uses', 'Discount given', 'Revenue']}
            empty="No sales used a promo code yet."
            rows={data.byPromo.map((p) => (
              <tr key={p.code} className="border-b border-light-outline-variant last:border-0">
                <td className="py-2 font-mono">{p.code}</td>
                <td className="py-2 text-right tabular-nums">{p.count}</td>
                <td className="py-2 text-right tabular-nums text-light-error">−{formatINR(p.discount)}</td>
                <td className="py-2 text-right tabular-nums">{formatINR(p.revenue)}</td>
              </tr>
            ))}
          />
        </div>

        <div className={`${card} p-5 flex flex-col gap-3`}>
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md">AI credit top-up sales</h2>
            <Sparkles className="w-4 h-4 text-light-outline" />
          </div>
          <Table
            head={['Pack', 'Sold', 'Credits', 'Revenue']}
            empty="No AI top-ups sold yet."
            rows={data.byTopup.map((t) => (
              <tr key={t.pack} className="border-b border-light-outline-variant last:border-0">
                <td className="py-2">{t.pack}</td>
                <td className="py-2 text-right tabular-nums">{t.count}</td>
                <td className="py-2 text-right tabular-nums">{t.credits}</td>
                <td className="py-2 text-right tabular-nums">{formatINR(t.revenue)}</td>
              </tr>
            ))}
          />
        </div>
      </div>

      <TechxInvoiceSync refreshKey={refreshKey} />

      <div className={`${card} p-5 flex flex-col gap-3`}>
        <h2 className="font-title text-title-md">Recent sales</h2>
        <Table
          head={['Customer', 'Type', 'Item', 'Amount', 'Date']}
          empty="No sales recorded yet."
          rows={data.recentSales.map((e, i) => {
            const kb = KIND_BADGE[e.kind];
            return (
              <tr key={`${e.at}-${i}`} className="border-b border-light-outline-variant last:border-0">
                <td className="py-2">
                  <div className="truncate max-w-[240px]">{e.customer || '—'}</div>
                  <div className="text-light-on-surface-variant text-[12px] truncate max-w-[240px]">{e.email}</div>
                </td>
                <td className="py-2 text-right">
                  <Badge variant={kb.variant}>{kb.label}</Badge>
                  {e.pendingActivation && <Badge variant="warning" className="ml-1">Not activated</Badge>}
                </td>
                <td className="py-2 text-right">
                  {e.item}
                  {e.promo && <span className="ml-1 text-light-on-surface-variant font-mono text-[12px]">({e.promo})</span>}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {formatINR(e.amount)}
                  <div className="text-light-on-surface-variant text-[12px]">+ GST {formatINR(e.gst)}</div>
                </td>
                <td className="py-2 text-right whitespace-nowrap">{formatDate(e.at)}</td>
              </tr>
            );
          })}
        />
      </div>
    </div>
  );
}
