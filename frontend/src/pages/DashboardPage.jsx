import React, { useEffect, useState } from 'react';
import { loadError, EmptyState, PageSkeleton } from '../components/ui/feedback.jsx';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  FileText,
  RefreshCw,
  FilePlus2,
  IndianRupee,
  Package,
  ScanLine,
  ShoppingBag,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { SetupChecklist } from '../components/dashboard/SetupChecklist.jsx';
import { BranchBreakdown } from '../components/dashboard/BranchBreakdown.jsx';
import { BranchFilter, branchParam, useReportBranch } from '../components/reports/BranchFilter.jsx';

export function DashboardPage() {
  const { company, subscription } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const [failed, setFailed] = useState(false);
  const { branchId, setBranchId, branches, access } = useReportBranch();
  const bq = branchParam(branchId);

  const load = () => {
    setLoading(data === null);
    setFailed(false);
    apiRequest(`/reports/dashboard?${bq}`)
      .then(setData)
      .catch((e) => {
        setFailed(true);
        loadError(e);
      })
      .finally(() => setLoading(false));
  };
  useEffect(load, [bq]);

  if (loading) return <PageSkeleton />;
  if (failed && !data) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title="Couldn't load your dashboard"
        description="Check your internet connection and try again."
        action={<button type="button" onClick={load} className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"><RefreshCw className="w-4 h-4" /> Try again</button>}
      />
    );
  }

  const kpis = data?.kpis || {};
  const isSubExpired = !subscription || subscription.status !== 'ACTIVE' || (subscription.expires_at && new Date(subscription.expires_at) < new Date());
  const creditsLeft = !isSubExpired && subscription
    ? Math.max(0, (subscription.ai_credits_total || 0) - (subscription.ai_credits_used || 0))
    : 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            {company?.legal_name || 'Business Dashboard'}
          </h1>
          <p className="text-body-md text-light-on-surface-variant">
            {company?.financial_year || 'FY 2025-26'} · {company?.state_name} ({company?.state_code})
            {data?.scope && branches.length > 1 ? ` · ${data.scope.label}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2.5">
          <BranchFilter value={branchId} onChange={setBranchId} branches={branches} access={access} label="Showing" />
          <Link
            to="/purchases/scanner"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md"
          >
            <ScanLine className="w-4 h-4 text-light-primary" />
            <span>AI Scan Bill ({creditsLeft} cr)</span>
          </Link>
          <Link
            to="/sales/new"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>Create GST Invoice</span>
          </Link>
        </div>
      </div>

      <SetupChecklist company={company} hasInvoices={Boolean((data?.recentInvoices || []).length || kpis.finalizedInvoiceCount)} />

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Link to="/sales/invoices" className="group bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3 hover:border-light-primary hover:shadow-sm transition">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Total Sales (Finalized)</span>
            <span className="w-8 h-8 rounded-md bg-light-primary-container text-light-primary inline-flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </span>
          </header>
          <div>
            <div className="font-headline text-headline-lg tabular-nums">{formatINR(kpis.totalSales)}</div>
            <div className="text-body-sm text-light-on-surface-variant mt-0.5">
              {kpis.finalizedInvoiceCount || 0} finalized · {kpis.draftCount || 0} drafts
            </div>
          </div>
        </Link>

        <Link to={Number(kpis.overdueReceivables) > 0 ? '/sales/invoices?payment=OVERDUE' : '/sales/invoices?payment=UNPAID'} className="group bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3 hover:border-light-primary hover:shadow-sm transition">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Total Receivables</span>
            <span className="w-8 h-8 rounded-md bg-warning-container text-warning inline-flex items-center justify-center">
              <IndianRupee className="w-4 h-4" />
            </span>
          </header>
          <div>
            <div className="font-headline text-headline-lg tabular-nums">{formatINR(kpis.totalReceivables)}</div>
            <div className="text-body-sm text-light-error mt-0.5 tabular-nums">
              Overdue: {formatINR(kpis.overdueReceivables)} <ChevronRight className="inline w-3 h-3 opacity-0 group-hover:opacity-100" />
            </div>
          </div>
        </Link>

        <Link to="/purchases/bills" className="group bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3 hover:border-light-primary hover:shadow-sm transition">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Purchases & Payables</span>
            <span className="w-8 h-8 rounded-md bg-light-surface-container text-light-secondary inline-flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </span>
          </header>
          <div>
            <div className="font-headline text-headline-lg tabular-nums">{formatINR(kpis.totalPurchases)}</div>
            <div className="text-body-sm text-light-on-surface-variant mt-0.5 tabular-nums">
              Payable due: {formatINR(kpis.totalPayables)}
            </div>
          </div>
        </Link>

        <Link to="/reports?view=gst" className="group bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3 hover:border-light-primary hover:shadow-sm transition">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Net GST Liability</span>
            <span className="w-8 h-8 rounded-md bg-success-container text-success inline-flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </span>
          </header>
          <div>
            <div className="font-headline text-headline-lg tabular-nums">{formatINR(kpis.netGstPayable)}</div>
            <div className="text-body-sm text-success mt-0.5 tabular-nums">
              ITC Available: {formatINR(kpis.inputTaxCredit)}
            </div>
          </div>
        </Link>
      </div>

      <TrendChart rows={data?.monthlyTrend || []} />

      {data?.branchBreakdown && (
        <BranchBreakdown breakdown={data.branchBreakdown} onPick={(id) => setBranchId(String(id))} />
      )}

      {/* Main Content Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Recent Sales Documents */}
        <div className="xl:col-span-8 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-light-outline-variant flex items-center justify-between">
            <div>
              <h2 className="font-title text-title-lg">Recent Sales Documents</h2>
              <p className="text-body-sm text-light-on-surface-variant">Latest tax invoices, quotations, and credit notes</p>
            </div>
            <Link to="/sales/invoices" className="font-label text-label-md text-light-primary hover:underline inline-flex items-center gap-1">
              <span>View all</span>
              <ArrowUpRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container border-b border-light-outline-variant">
                  <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Document #</th>
                  <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Customer</th>
                  <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Date</th>
                  <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Amount</th>
                  <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {(data?.recentInvoices || []).length === 0 && (
                  <tr><td colSpan={5}>
                    <EmptyState icon={FileText} title="No sales documents yet" description="Create your first GST invoice — it takes under a minute." action={<Link to="/sales/new" className="inline-flex h-9 px-4 items-center rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Create invoice</Link>} />
                  </td></tr>
                )}
                {(data?.recentInvoices || []).map((inv) => (
                  <tr key={inv.id} className="hover:bg-light-surface-container-low">
                    <td className="px-4 py-3 font-mono text-mono-sm">
                      <Link to={`/sales/${inv.id}`} className="text-light-primary hover:underline">
                        {inv.invoice_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-body-md font-medium">{inv.party_name}</div>
                      {inv.party_gstin && <div className="font-mono text-mono-sm text-light-outline">{inv.party_gstin}</div>}
                    </td>
                    <td className="px-4 py-3 text-body-sm text-light-on-surface-variant tabular-nums">
                      {formatDate(inv.invoice_date)}
                    </td>
                    <td className="px-4 py-3 text-body-md font-medium text-right tabular-nums">
                      {formatINR(inv.grand_total)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        dot
                        variant={statusVariant(inv.status === 'DRAFT' ? 'DRAFT' : inv.payment_status)}
                      >
                        {inv.status === 'DRAFT' ? 'Draft' : inv.payment_status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Side Action Cards */}
        <div className="xl:col-span-4 flex flex-col gap-4">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <h3 className="font-title text-title-md">Quick Workflows</h3>
            <div className="grid grid-cols-1 gap-2.5">
              <Link to="/sales/new" className="p-3 rounded-md border border-light-outline-variant hover:border-light-primary flex items-center justify-between">
                <span className="font-label text-label-md">Create B2B Tax Invoice</span>
                <ArrowUpRight className="w-4 h-4 text-light-primary" />
              </Link>
              <Link to="/purchases/manual" className="p-3 rounded-md border border-light-outline-variant hover:border-light-primary flex items-center justify-between">
                <span className="font-label text-label-md">Manual Purchase Entry (0 credits)</span>
                <ArrowUpRight className="w-4 h-4 text-light-primary" />
              </Link>
              <Link to="/reports" className="p-3 rounded-md border border-light-outline-variant hover:border-light-primary flex items-center justify-between">
                <span className="font-label text-label-md">Prepare GSTR-1 & Export CSV</span>
                <ArrowUpRight className="w-4 h-4 text-light-primary" />
              </Link>
              <Link to="/ai-tools" className="p-3 rounded-md border border-light-outline-variant hover:border-light-primary flex items-center justify-between">
                <span className="font-label text-label-md">Ask AI Business Assistant</span>
                <Sparkles className="w-4 h-4 text-light-primary" />
              </Link>
            </div>
          </div>

          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="font-title text-title-md">Inventory & Scan Alerts</h3>
              <Package className="w-4 h-4 text-light-outline" />
            </div>
            {(data?.pendingScans || []).length > 0 && (
              <Link to="/purchases/scanner" className="p-3 rounded-md bg-warning-container/60 text-on-warning-container text-body-sm flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{data.pendingScans.length} scanned purchase bill(s) awaiting human review</span>
              </Link>
            )}
            {(data?.lowStockItems || []).length === 0 ? (
              <p className="text-body-sm text-light-on-surface-variant">All inventory items are above minimum stock levels.</p>
            ) : (
              data.lowStockItems.map((it) => (
                <div key={it.id} className="flex items-center justify-between text-body-sm py-1.5 border-b border-light-outline-variant last:border-0">
                  <span>{it.name}</span>
                  <span className="font-mono text-mono-sm text-light-error">{it.stock_qty} {it.unit}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const compactINR = (n) => {
  const v = Math.abs(Number(n) || 0);
  if (v >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (v >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `₹${(n / 1e3).toFixed(0)}K`;
  return `₹${Math.round(n || 0)}`;
};

/** Six-month sales vs purchases bar chart (plain SVG-free CSS bars, no chart library). */
function TrendChart({ rows }) {
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.flatMap((r) => [r.sales, r.purchases]));
  const hasData = rows.some((r) => r.sales || r.purchases);
  return (
    <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-title text-title-lg">Sales vs purchases</h2>
          <p className="text-body-sm text-light-on-surface-variant">Last 6 months</p>
        </div>
        <div className="flex items-center gap-4 text-label-md text-light-on-surface-variant">
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-light-primary" /> Sales</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-light-outline" /> Purchases</span>
        </div>
      </div>
      {!hasData ? (
        <p className="text-body-sm text-light-on-surface-variant py-6 text-center">Your monthly trend will appear here once you finalize invoices or approve bills.</p>
      ) : (
        <div className="grid grid-cols-6 gap-2 sm:gap-4 items-end h-44" role="img" aria-label="Monthly sales and purchases for the last six months">
          {rows.map((r) => {
            const [y, m] = r.month.split('-');
            return (
              <div key={r.month} className="flex flex-col items-center gap-1.5 h-full justify-end">
                <div className="flex items-end gap-1 w-full justify-center flex-1">
                  <div className="w-1/3 max-w-[22px] rounded-t bg-light-primary transition-all" style={{ height: `${(r.sales / max) * 100}%`, minHeight: r.sales ? 3 : 0 }} title={`Sales ${formatINR(r.sales)}`} />
                  <div className="w-1/3 max-w-[22px] rounded-t bg-light-outline transition-all" style={{ height: `${(r.purchases / max) * 100}%`, minHeight: r.purchases ? 3 : 0 }} title={`Purchases ${formatINR(r.purchases)}`} />
                </div>
                <div className="text-label-sm text-light-on-surface-variant">{MONTH[Number(m) - 1]}{m === '01' ? ` ${y.slice(2)}` : ''}</div>
                <div className="hidden sm:block text-label-sm tabular-nums text-light-on-surface">{compactINR(r.sales)}</div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
