import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Building2,
  CheckCircle2,
  Cpu,
  Eye,
  IndianRupee,
  LifeBuoy,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { DEFAULT_PLANS, PlansEditor } from '../components/admin/PlansEditor.jsx';
import { SalesAnalytics } from '../components/admin/SalesAnalytics.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';

const TABS = [
  { id: 'SALES', label: 'Sales Analytics', icon: TrendingUp, subtitle: 'What TechX has sold — revenue, renewals, churn and conversion. Client business data is on the other tabs.' },
  { id: 'OVERVIEW', label: 'Overview & Health', icon: Activity },
  { id: 'CLIENTS', label: 'Clients, Purchases & Revenue', icon: IndianRupee },
  { id: 'CONFIG', label: 'Plan, Packages & Domain', icon: Building2 },
  { id: 'AI_OPS', label: 'AI Usage & Limits', icon: Cpu },
  { id: 'SUPPORT', label: 'Support & Audit Logs', icon: LifeBuoy },
];

const DEFAULT_TOPUP_PACKS = [
  { code: 'TOPUP_50', name: '50 AI Scan Credits', credits: 50, priceInr: 99, badge: 'Starter Pack', featured: false, enabled: true },
  { code: 'TOPUP_150', name: '150 AI Scan Credits', credits: 150, priceInr: 249, badge: 'Best Value', featured: true, enabled: true },
  { code: 'TOPUP_500', name: '500 AI Scan Credits', credits: 500, priceInr: 699, badge: 'High Volume', featured: false, enabled: true },
];

const DEFAULT_PROMO_CODES = [
  {
    code: 'SAVE200',
    title: 'Limited-Time Offer · Flat ₹200 Off',
    discountInr: 200,
    enabled: true,
    showOnLanding: true,
    expiresAt: null,
    maxUses: null,
  },
];

export function AdminConsolePage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const [tab, setTab] = useState('SALES');
  const [refreshKey, setRefreshKey] = useState(0);
  const [overview, setOverview] = useState(null);
  const [config, setConfig] = useState(null);
  const [aiTelemetry, setAiTelemetry] = useState({ scans: [], summary: {}, dailyUsage: [], clientUsage: [] });
  const [supportAudit, setSupportAudit] = useState({ tickets: [], auditLogs: [] });
  const [clientSearch, setClientSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedClient, setSelectedClient] = useState(null); // Drill-down detail
  const [configSaved, setConfigSaved] = useState('');
  const [configError, setConfigError] = useState('');
  const [ticketReply, setTicketReply] = useState({});
  const [error, setError] = useState('');

  const loadAll = async () => {
    try {
      const [ov, cfg, ai, sa] = await Promise.all([
        apiRequest('/workspace/admin/overview'),
        apiRequest('/workspace/admin/config'),
        apiRequest('/workspace/admin/ai-telemetry'),
        apiRequest('/workspace/admin/support-audit'),
      ]);
      setOverview(ov);
      setConfig(cfg.config || {});
      setAiTelemetry({
        scans: ai.scans || [],
        summary: ai.summary || {},
        dailyUsage: ai.dailyUsage || [],
        clientUsage: ai.clientUsage || [],
      });
      setSupportAudit(sa);
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const openClientDetail = async (companyId) => {
    const detail = await apiRequest(`/workspace/admin/tenants/${companyId}`);
    setSelectedClient(detail);
  };

  const grantCredits = async (companyId, addCredits) => {
    await apiRequest(`/workspace/admin/tenants/${companyId}/grant-credits`, {
      method: 'POST',
      body: { addCredits },
    });
    await loadAll();
    if (selectedClient?.company?.id === companyId) openClientDetail(companyId);
  };

  const updateSubscription = async (companyId, payload) => {
    await apiRequest(`/workspace/admin/tenants/${companyId}/subscription`, {
      method: 'PATCH',
      body: payload,
    });
    await loadAll();
    if (selectedClient?.company?.id === companyId) openClientDetail(companyId);
  };

  const saveConfig = async (e) => {
    e.preventDefault();
    setConfigError('');
    setConfigSaved('');
    try {
      const packs = Array.isArray(config?.topup_packs) && config.topup_packs.length
        ? config.topup_packs
        : DEFAULT_TOPUP_PACKS;
      const promos = Array.isArray(config?.promo_codes)
        ? config.promo_codes
        : DEFAULT_PROMO_CODES;
      const res = await apiRequest('/workspace/admin/config', {
        method: 'PUT',
        body: { ...config, topup_packs: packs, promo_codes: promos, plans: Array.isArray(config?.plans) && config.plans.length ? config.plans : DEFAULT_PLANS },
      });
      setConfig(res.config);
      setConfigSaved('Commercial plan, promo codes, AI top-up packs & domain configuration saved.');
      setTimeout(() => setConfigSaved(''), 3500);
    } catch (err) {
      setConfigError(err.message || 'Could not save configuration.');
    }
  };

  const currentPacks = Array.isArray(config?.topup_packs) && config.topup_packs.length
    ? config.topup_packs
    : DEFAULT_TOPUP_PACKS;

  const setPacks = (nextPacks) => setConfig((prev) => ({ ...(prev || {}), topup_packs: nextPacks }));

  const updatePack = (index, patch) => {
    setPacks(currentPacks.map((pack, i) => (i === index ? { ...pack, ...patch } : pack)));
  };

  const addPack = () => {
    const nextCredits = 100;
    const suffix = currentPacks.length + 1;
    setPacks([
      ...currentPacks,
      {
        code: `TOPUP_CUSTOM_${suffix}`,
        name: `${nextCredits} AI Scan Credits`,
        credits: nextCredits,
        priceInr: 199,
        badge: 'Custom Pack',
        featured: false,
        enabled: true,
      },
    ]);
  };

  const removePack = (index) => {
    if (currentPacks.length <= 1) return;
    setPacks(currentPacks.filter((_, i) => i !== index));
  };

  const resetPacks = () => setPacks(DEFAULT_TOPUP_PACKS.map((p) => ({ ...p })));

  const currentPromos = Array.isArray(config?.promo_codes)
    ? config.promo_codes
    : DEFAULT_PROMO_CODES;

  const setPromos = (nextPromos) => setConfig((prev) => ({ ...(prev || {}), promo_codes: nextPromos }));

  const updatePromo = (index, patch) => {
    setPromos(currentPromos.map((promo, i) => (i === index ? { ...promo, ...patch } : promo)));
  };

  const addPromo = () => {
    const suffix = currentPromos.length + 1;
    setPromos([
      ...currentPromos,
      {
        code: `OFFER${suffix}`,
        title: 'Limited-Time Offer · Flat ₹200 Off',
        discountInr: 200,
        enabled: true,
        showOnLanding: false,
        expiresAt: null,
        maxUses: null,
        usedCount: 0,
      },
    ]);
  };

  const removePromo = (index) => {
    setPromos(currentPromos.filter((_, i) => i !== index));
  };

  const resetPromos = () => setPromos(DEFAULT_PROMO_CODES.map((p) => ({ ...p })));

  const resolveTicket = async (id, status) => {
    await apiRequest(`/workspace/admin/tickets/${id}`, {
      method: 'PATCH',
      body: { status, reply: ticketReply[id] || '' },
    });
    setTicketReply((p) => ({ ...p, [id]: '' }));
    loadAll();
  };

  if (error) {
    return (
      <div className="min-h-screen bg-light-surface flex items-center justify-center p-6">
        <div className="max-w-md bg-light-error-container text-light-on-error-container rounded-lg p-6 text-center">
          <div className="font-title text-title-md mb-2">Admin Access Required</div>
          <p className="text-body-sm mb-4">{error}</p>
          <button type="button" onClick={() => navigate('/admin/login')} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
            Go to Operator Sign In
          </button>
        </div>
      </div>
    );
  }

  if (!overview) {
    return <div className="min-h-screen bg-light-surface flex items-center justify-center text-light-on-surface-variant">Loading TechX Platform Ops...</div>;
  }

  const s = overview.stats || {};
  const tenants = (overview.tenants || []).filter((t) => {
    const matchStatus = statusFilter === 'ALL' || t.sub_status === statusFilter;
    const q = clientSearch.trim().toLowerCase();
    const matchQuery =
      !q ||
      t.legal_name.toLowerCase().includes(q) ||
      (t.gstin || '').toLowerCase().includes(q) ||
      (t.owner_email || '').toLowerCase().includes(q);
    return matchStatus && matchQuery;
  });

  const aiSource = (overview.purchaseBySource || []).find((x) => x.entry_source === 'AI_SCAN') || { bill_count: 0, total_amount: 0 };
  const manualSource = (overview.purchaseBySource || []).find((x) => x.entry_source === 'MANUAL') || { bill_count: 0, total_amount: 0 };
  const totalPurchaseVal = Number(aiSource.total_amount || 0) + Number(manualSource.total_amount || 0);
  const aiPct = totalPurchaseVal > 0 ? Math.round((Number(aiSource.total_amount || 0) / totalPurchaseVal) * 100) : 0;

  const featuredPlan = (config?.plans || []).find((p) => p.popular && p.enabled !== false) || (config?.plans || [])[0];
  const liveCheckoutTotal = Number(featuredPlan?.priceInr ?? config?.annual_base_price ?? 1999) * (1 + Number(config?.gst_rate || 18) / 100);

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-light-surface text-light-on-surface">
      {/* Dark Internal Operator Sidebar (Stitch TechX Platform Ops) */}
      <aside className="w-full lg:w-64 shrink-0 bg-dark-surface text-dark-on-surface p-4 flex flex-col justify-between gap-6">
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-2.5 px-2">
            <div className="w-8 h-8 rounded-md bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-label text-label-lg text-dark-on-surface truncate">TechX Platform Ops</div>
              <div className="font-label text-label-sm text-dark-primary truncate">Internal Super Admin</div>
            </div>
          </div>

          <nav className="flex flex-col gap-1">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md font-label text-label-md text-left transition-colors ${
                    active
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-dark-on-surface-variant hover:bg-dark-surface-container'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col gap-3">
          <div className="p-3 rounded-lg bg-dark-surface-container border border-dark-outline-variant text-[12px]">
            <div className="font-label text-dark-on-surface">Isolated Operator App</div>
            <div className="text-dark-on-surface-variant mt-0.5">Signed in as {user?.email}</div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full h-9 px-3 rounded-md border border-dark-outline-variant text-dark-on-surface-variant hover:bg-dark-surface-container font-label text-label-md inline-flex items-center justify-center gap-2"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              logout();
              navigate('/admin/login');
            }}
            className="w-full h-9 px-3 rounded-md border border-dark-outline-variant text-dark-on-surface-variant hover:bg-dark-surface-container font-label text-label-md inline-flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </aside>

      {/* Main Operator Workspace */}
      <main className="flex-1 p-5 lg:p-8 max-w-7xl w-full mx-auto flex flex-col gap-6">
        {/* Top Operator Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
          <div>
            <h1 className="font-headline text-headline-lg text-light-on-surface">
              {TABS.find((t) => t.id === tab)?.label}
            </h1>
            <p className="text-body-sm text-light-on-surface-variant">
              {TABS.find((t) => t.id === tab)?.subtitle || 'Real-time multi-tenant telemetry across all Indian SME workspaces, purchases, GST sales, and AI scans.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setSelectedClient(null);
                setRefreshKey((k) => k + 1);
                await loadAll();
                setConfig((prev) => {
                  if (!prev) return prev;
                  const packs = Array.isArray(prev.topup_packs) ? prev.topup_packs.map((p) => ({ ...p, featured: false })) : prev.topup_packs;
                  const promos = Array.isArray(prev.promo_codes) ? prev.promo_codes.map((p) => ({ ...p, showOnLanding: false })) : prev.promo_codes;
                  return { ...prev, topup_packs: packs, promo_codes: promos };
                });
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-sm"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
            <Badge dot variant="success">Live MySQL</Badge>
            <Badge variant="primary">{s.total_tenants} Client(s)</Badge>
          </div>
        </div>

        {tab === 'SALES' && <SalesAnalytics refreshKey={refreshKey} />}

        {/* TAB 1: OVERVIEW & HEALTH */}
        {tab === 'OVERVIEW' && (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Active Client Subscriptions</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1">{s.active_subscriptions}</div>
                <div className="text-body-sm text-light-outline mt-1">{s.total_users} registered users · {s.expired_subscriptions} expired</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Annualized Platform Revenue</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1 text-light-primary">{formatINR(s.arr_inr)}</div>
                <div className="text-body-sm text-success mt-1 tabular-nums">GST collected: {formatINR(s.gst_collected_inr)} ({s.total_paid_orders || 0} orders)</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Client Purchases Volume</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1">{formatINR(s.total_client_purchases_inr)}</div>
                <div className="text-body-sm text-light-on-surface-variant mt-1">{s.total_purchase_bills} bills · ITC {formatINR(s.total_client_itc_inr)}</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Client Sales & AI Scans</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1">{formatINR(s.total_client_sales_inr)}</div>
                <div className="text-body-sm text-light-on-surface-variant mt-1">{s.total_invoices_issued} invoices · {s.total_ai_pages_scanned} AI pages</div>
              </div>
            </div>

            {/* System Health + Purchase Source Analytics */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3">
                <h2 className="font-title text-title-md">System Health & Operations</h2>
                {[
                  { label: 'Core Billing & GST API', status: 'Online', variant: 'success' },
                  { label: 'MySQL Multi-Tenant Pool', status: 'Connected', variant: 'success' },
                  { label: 'AI Purchase OCR Pipeline', status: `${s.failed_ai_scans} rejected scans`, variant: s.failed_ai_scans > 0 ? 'warning' : 'success' },
                  { label: 'Open Support Tickets', status: `${s.open_tickets} open`, variant: s.open_tickets > 0 ? 'warning' : 'success' },
                ].map((h) => (
                  <div key={h.label} className="flex items-center justify-between py-2 border-b border-light-outline-variant last:border-0 text-body-sm">
                    <span>{h.label}</span>
                    <Badge dot variant={h.variant}>{h.status}</Badge>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-title text-title-md">Client Purchases Analytics (AI Scan vs Manual)</h2>
                    <p className="text-body-sm text-light-on-surface-variant">Distribution of approved purchase bills across all client workspaces</p>
                  </div>
                  <ShoppingBag className="w-5 h-5 text-light-primary" />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 rounded-lg bg-light-surface border border-light-outline-variant">
                    <div className="font-label text-label-sm text-light-primary uppercase">AI Bill Scanner</div>
                    <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(aiSource.total_amount)}</div>
                    <div className="text-body-sm text-light-on-surface-variant">{aiSource.bill_count} bills ({aiPct}% of spend)</div>
                  </div>
                  <div className="p-4 rounded-lg bg-light-surface border border-light-outline-variant">
                    <div className="font-label text-label-sm text-light-on-surface-variant uppercase">Manual Purchase Entry</div>
                    <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(manualSource.total_amount)}</div>
                    <div className="text-body-sm text-light-on-surface-variant">{manualSource.bill_count} bills ({100 - aiPct}% of spend)</div>
                  </div>
                </div>

                <div className="w-full h-3 rounded-full bg-light-surface-container overflow-hidden flex">
                  <div className="bg-light-primary h-full" style={{ width: `${aiPct}%` }} />
                  <div className="bg-light-secondary h-full" style={{ width: `${100 - aiPct}%` }} />
                </div>
              </div>
            </div>

            {/* Platform-wide Recent Client Purchases */}
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-light-outline-variant flex items-center justify-between">
                <div>
                  <h2 className="font-title text-title-md">Recent Client Purchase Bills (Cross-Tenant)</h2>
                  <p className="text-body-sm text-light-on-surface-variant">Live purchase activity & GST Input Tax Credit across client workspaces</p>
                </div>
                <button type="button" onClick={() => setTab('CLIENTS')} className="font-label text-label-md text-light-primary hover:underline">
                  Inspect Clients →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-container border-b border-light-outline-variant">
                      <th className="px-4 py-3 font-label text-label-md">Client Business</th>
                      <th className="px-4 py-3 font-label text-label-md">Bill # / Vendor Inv</th>
                      <th className="px-4 py-3 font-label text-label-md">Vendor</th>
                      <th className="px-4 py-3 font-label text-label-md">Date</th>
                      <th className="px-4 py-3 font-label text-label-md text-right">ITC GST</th>
                      <th className="px-4 py-3 font-label text-label-md text-right">Grand Total</th>
                      <th className="px-4 py-3 font-label text-label-md">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {(overview.recentPurchases || []).length === 0 ? (
                      <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-outline">No client purchase bills recorded yet.</td></tr>
                    ) : (
                      (overview.recentPurchases || []).map((pb) => (
                        <tr key={pb.id} className="hover:bg-light-surface-container-low">
                          <td className="px-4 py-3 font-medium">
                            <button type="button" onClick={() => openClientDetail(pb.company_id)} className="text-light-primary hover:underline text-left">
                              {pb.client_name}
                            </button>
                          </td>
                          <td className="px-4 py-3 font-mono text-mono-sm">{pb.bill_number} · {pb.vendor_invoice_no}</td>
                          <td className="px-4 py-3 text-body-sm">{pb.vendor_name}</td>
                          <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(pb.bill_date)}</td>
                          <td className="px-4 py-3 text-right tabular-nums text-success">
                            {formatINR(Number(pb.cgst_total) + Number(pb.sgst_total) + Number(pb.igst_total))}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(pb.grand_total)}</td>
                          <td className="px-4 py-3">
                            <Badge variant={pb.entry_source === 'AI_SCAN' ? 'primary' : 'neutral'}>{pb.entry_source}</Badge>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CLIENTS, PURCHASES & REVENUE ANALYTICS */}
        {tab === 'CLIENTS' && (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Subscription Revenue (ARR)</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1 text-light-primary">{formatINR(s.arr_inr)}</div>
                <div className="text-body-sm text-light-outline mt-1">Across {s.active_subscriptions} active plan(s)</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Total Client Purchases</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1">{formatINR(s.total_client_purchases_inr)}</div>
                <div className="text-body-sm text-light-outline mt-1">{s.total_purchase_bills} approved bills</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Total Client Sales</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1">{formatINR(s.total_client_sales_inr)}</div>
                <div className="text-body-sm text-light-outline mt-1">{s.total_invoices_issued} finalized invoices</div>
              </div>
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                <div className="font-label text-label-md text-light-on-surface-variant">Platform Input Tax Credit</div>
                <div className="font-headline text-headline-lg tabular-nums mt-1 text-success">{formatINR(s.total_client_itc_inr)}</div>
                <div className="text-body-sm text-light-outline mt-1">From client purchase bills</div>
              </div>
            </div>

            {/* Client Workspaces Table */}
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="p-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px]">
                  <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Search clients by business name, owner email, or GSTIN..."
                    className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                  />
                </div>
                <div className="flex rounded-md bg-light-surface-container p-1">
                  {['ALL', 'ACTIVE', 'EXPIRED'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-3 py-1 rounded-sm font-label text-label-sm ${statusFilter === st ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-container border-b border-light-outline-variant">
                      <th className="px-4 py-3 font-label text-label-md">Client & GSTIN</th>
                      <th className="px-4 py-3 font-label text-label-md">Plan & Status</th>
                      <th className="px-4 py-3 font-label text-label-md text-right">Client Sales</th>
                      <th className="px-4 py-3 font-label text-label-md text-right">Client Purchases</th>
                      <th className="px-4 py-3 font-label text-label-md">AI Credits</th>
                      <th className="px-4 py-3 font-label text-label-md text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {tenants.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-body-sm text-light-outline">No client workspaces registered yet.</td></tr>
                    ) : (
                      tenants.map((t) => (
                        <tr key={t.id} className="hover:bg-light-surface-container-low">
                          <td className="px-4 py-3.5">
                            <div className="font-medium">{t.legal_name}</div>
                            <div className="font-mono text-mono-sm text-light-outline">{t.gstin || 'No GSTIN'} · {t.owner_email}</div>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="text-body-sm font-medium">{t.plan_name || 'None'}</div>
                            <Badge dot variant={statusVariant(t.sub_status)}>{t.sub_status || 'NONE'}</Badge>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="font-medium">{formatINR(t.sales_total)}</div>
                            <div className="text-[12px] text-light-outline">{t.invoice_count} invoices</div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="font-medium">{formatINR(t.purchases_total)}</div>
                            <div className="text-[12px] text-light-outline">{t.purchase_count} bills · ITC {formatINR(t.purchases_itc)}</div>
                          </td>
                          <td className="px-4 py-3.5 text-body-sm tabular-nums">
                            {t.ai_credits_used || 0} / {t.ai_credits_total || 0}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => openClientDetail(t.id)}
                              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm hover:bg-light-primary hover:text-light-on-primary"
                            >
                              <Eye className="w-3.5 h-3.5" /> Inspect
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Razorpay Paid Orders (Live Checkout Ledger) */}
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
                Razorpay Checkout Orders ({(overview.paidOrders || []).length})
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container border-b border-light-outline-variant">
                    <th className="px-4 py-3 font-label text-label-md">Razorpay Payment ID</th>
                    <th className="px-4 py-3 font-label text-label-md">Buyer</th>
                    <th className="px-4 py-3 font-label text-label-md text-right">Base + GST</th>
                    <th className="px-4 py-3 font-label text-label-md text-right">Total Paid</th>
                    <th className="px-4 py-3 font-label text-label-md">Account Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {(overview.paidOrders || []).length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-body-sm text-light-outline">No Razorpay checkout payments recorded yet.</td></tr>
                  ) : (
                    (overview.paidOrders || []).map((po) => (
                      <tr key={po.id}>
                        <td className="px-4 py-3 font-mono text-mono-sm">{po.razorpay_payment_id}</td>
                        <td className="px-4 py-3 text-body-sm">{po.buyer_email || po.buyer_phone || po.buyer_name || '—'}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-body-sm">{formatINR(po.amount_inr)} + {formatINR(po.gst_inr)}</td>
                        <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(po.total_inr)}</td>
                        <td className="px-4 py-3"><Badge variant={po.status === 'ACTIVATED' ? 'success' : 'warning'}>{po.status}</Badge></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>
            </div>

            {/* Platform Subscription Settlement History */}
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
                Platform Subscription Payments & Razorpay Settlements
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container border-b border-light-outline-variant">
                    <th className="px-4 py-3 font-label text-label-md">Payment Ref</th>
                    <th className="px-4 py-3 font-label text-label-md">Client / Owner</th>
                    <th className="px-4 py-3 font-label text-label-md">Plan</th>
                    <th className="px-4 py-3 font-label text-label-md text-right">Base Amount</th>
                    <th className="px-4 py-3 font-label text-label-md">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {(overview.subscriptionPayments || []).length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-body-sm text-light-outline">No subscription payments settled yet.</td></tr>
                  ) : (
                    (overview.subscriptionPayments || []).map((sp) => (
                      <tr key={sp.id}>
                        <td className="px-4 py-3 font-mono text-mono-sm">{sp.razorpay_payment_id || sp.razorpay_order_id || `sub_${sp.id}`}</td>
                        <td className="px-4 py-3">{sp.client_name || sp.full_name} ({sp.email})</td>
                        <td className="px-4 py-3 text-body-sm">{sp.plan_name}</td>
                        <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(sp.amount_inr)}</td>
                        <td className="px-4 py-3"><Badge variant={statusVariant(sp.status)}>{sp.status}</Badge></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PLAN & DOMAIN CONFIG */}
        {tab === 'CONFIG' && config && (
          <form onSubmit={saveConfig} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-light-outline-variant pb-4">
              <div>
                <h2 className="font-title text-title-lg">Commercial Plan & Tax Settings</h2>
                <p className="text-body-sm text-light-on-surface-variant">Synced dynamically to MySQL `platform_config`.</p>
              </div>
              <div className="px-4 py-2 rounded-lg bg-light-primary-container text-light-on-primary-container">
                <div className="text-[11px] font-label uppercase">{featuredPlan ? `${featuredPlan.name} plan total` : 'Live Checkout Total'}</div>
                <div className="font-headline text-headline-md tabular-nums">{formatINR(liveCheckoutTotal)}</div>
              </div>
            </div>

            {configError && (
              <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">
                {configError}
              </div>
            )}

            {configSaved && (
              <div className="p-3 rounded-md bg-success-container text-on-success-container text-body-sm flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" /> {configSaved}
              </div>
            )}

            <PlansEditor plans={config.plans} gstRate={config.gst_rate || 18} onChange={(plans) => setConfig({ ...config, plans })} />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">GST Rate (%)</span>
                <input type="number" value={config.gst_rate || 18} onChange={(e) => setConfig({ ...config, gst_rate: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Default AI Credits (manual grants)</span>
                <input type="number" value={config.default_ai_pages || 100} onChange={(e) => setConfig({ ...config, default_ai_pages: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Annual Invoice Limit</span>
                <input type="number" value={config.annual_invoice_limit || 10000} onChange={(e) => setConfig({ ...config, annual_invoice_limit: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Expired Grace Period (Days)</span>
                <input type="number" value={config.grace_period_days || 15} onChange={(e) => setConfig({ ...config, grace_period_days: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Primary Application Domain</span>
                <input type="text" value={config.primary_domain || ''} onChange={(e) => setConfig({ ...config, primary_domain: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Public Marketing & Checkout URL</span>
                <input type="text" value={config.public_url || ''} onChange={(e) => setConfig({ ...config, public_url: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Support & Billing Email</span>
                <input type="email" value={config.support_email || ''} onChange={(e) => setConfig({ ...config, support_email: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
              </label>
            </div>

            <div className="flex flex-col gap-2.5 pt-2 border-t border-light-outline-variant text-body-sm">
              <label className="flex items-center gap-2.5">
                <input type="checkbox" checked={Boolean(config.require_auto_renew_consent)} onChange={(e) => setConfig({ ...config, require_auto_renew_consent: e.target.checked })} />
                <span>Require explicit customer consent for auto-renewal mandate</span>
              </label>
              <label className="flex items-center gap-2.5">
                <input type="checkbox" checked={Boolean(config.retain_readonly_after_expiry)} onChange={(e) => setConfig({ ...config, retain_readonly_after_expiry: e.target.checked })} />
                <span>Retain read-only data & report exports after plan expiry</span>
              </label>
              <label className="flex items-center gap-2.5">
                <input type="checkbox" checked={Boolean(config.send_renewal_reminders)} onChange={(e) => setConfig({ ...config, send_renewal_reminders: e.target.checked })} />
                <span>Send automated renewal reminders at 30d, 7d, and 1d</span>
              </label>
            </div>

            <div className="flex flex-col gap-3 pt-4 border-t border-light-outline-variant">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-title text-title-md flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-light-primary" /> AI Credit Top-Up Packs
                  </h3>
                  <p className="text-body-sm text-light-on-surface-variant">
                    Customize the AI bill-scanner top-up packs, credits, ₹ pricing, and badges shown on client Billing pages.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetPacks}
                    className="h-8 px-3 rounded-md border border-light-outline-variant text-label-sm hover:bg-light-surface-container-low"
                  >
                    Reset Defaults
                  </button>
                  <button
                    type="button"
                    onClick={addPack}
                    className="h-8 px-3 rounded-md bg-light-primary-container text-light-on-primary-container font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Top-Up Pack
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                {currentPacks.map((pack, idx) => {
                  const gstPct = Number(config.gst_rate ?? 18);
                  const totalWithGst = Number(pack.priceInr || 0) * (1 + gstPct / 100);
                  const perCredit = Number(pack.credits) > 0 ? Number(pack.priceInr || 0) / Number(pack.credits) : 0;
                  return (
                    <div
                      key={`${pack.code || 'pack'}-${idx}`}
                      className="rounded-lg border border-light-outline-variant bg-light-surface p-3.5 flex flex-col gap-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-on-surface-variant">Pack Code</span>
                          <input
                            type="text"
                            value={pack.code || ''}
                            onChange={(e) => updatePack(idx, { code: e.target.value.toUpperCase() })}
                            placeholder="TOPUP_150"
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-[12px]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 lg:col-span-2">
                          <span className="font-label text-label-sm text-light-on-surface-variant">Display Name</span>
                          <input
                            type="text"
                            value={pack.name || ''}
                            onChange={(e) => updatePack(idx, { name: e.target.value })}
                            placeholder="150 AI Scan Credits"
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-on-surface-variant">AI Credits</span>
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            value={pack.credits ?? ''}
                            onChange={(e) => updatePack(idx, { credits: e.target.value === '' ? '' : Number(e.target.value) })}
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums text-[13px]"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-on-surface-variant">Base Price (₹)</span>
                          <input
                            type="number"
                            min={1}
                            step="0.01"
                            value={pack.priceInr ?? ''}
                            onChange={(e) => updatePack(idx, { priceInr: e.target.value === '' ? '' : Number(e.target.value) })}
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums text-[13px]"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-light-outline-variant/60">
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="flex items-center gap-2">
                            <span className="font-label text-label-sm text-light-on-surface-variant">Badge:</span>
                            <input
                              type="text"
                              value={pack.badge || ''}
                              onChange={(e) => updatePack(idx, { badge: e.target.value })}
                              placeholder="Best Value"
                              className="h-7 w-36 px-2 rounded border border-light-outline-variant bg-light-surface-container-lowest text-[12px]"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(pack.featured)}
                              onChange={(e) => updatePack(idx, { featured: e.target.checked })}
                            />
                            <span>Highlight (Featured)</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={pack.enabled !== false}
                              onChange={(e) => updatePack(idx, { enabled: e.target.checked })}
                            />
                            <span>Active</span>
                          </label>
                        </div>

                        <div className="flex items-center gap-3 text-[12px] text-light-on-surface-variant tabular-nums">
                          <span>₹{perCredit.toFixed(2)}/credit</span>
                          <span>Total w/ {gstPct}% GST: <strong className="text-light-on-surface">{formatINR(totalWithGst)}</strong></span>
                          <button
                            type="button"
                            disabled={currentPacks.length <= 1}
                            onClick={() => removePack(idx)}
                            title={currentPacks.length <= 1 ? 'At least one pack required' : 'Remove pack'}
                            className="h-7 px-2 rounded border border-light-outline-variant text-red-700 hover:bg-red-50 disabled:opacity-40 inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Promo Codes & Limited-Time Offers Editor */}
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-title text-title-sm flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-light-primary" />
                    Promo Codes & Limited-Time Offers
                  </h2>
                  <p className="text-[12.5px] text-light-on-surface-variant mt-0.5">
                    Create flat ₹ discount codes for annual signups & renewals. Mark one code &ldquo;Show on Landing&rdquo; to display a limited-time offer banner on the homepage.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetPromos}
                    className="h-8 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container-low inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Reset Default
                  </button>
                  <button
                    type="button"
                    onClick={addPromo}
                    className="h-8 px-3 rounded-md bg-light-primary text-light-on-primary text-label-md inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Promo Code
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {currentPromos.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-light-outline-variant p-4 text-center text-[13px] text-light-on-surface-variant">
                    No active promo codes configured. Click &ldquo;Add Promo Code&rdquo; to launch a limited-time offer.
                  </div>
                ) : (
                  currentPromos.map((promo, idx) => {
                    const basePrice = Number(config?.annual_base_price || 1999);
                    const gstPct = Number(config?.gst_rate ?? 18);
                    const disc = Math.min(Number(promo.discountInr || 0), Math.max(0, basePrice - 1));
                    const discountedBase = Math.max(1, Number((basePrice - disc).toFixed(2)));
                    const finalTotal = Number((discountedBase * (1 + gstPct / 100)).toFixed(2));
                    return (
                      <div
                        key={`promo-row-${idx}`}
                        className="rounded-lg border border-light-outline-variant p-3.5 bg-light-surface-container-low/40 flex flex-col gap-3"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                          <label className="flex flex-col gap-1">
                            <span className="font-label text-label-sm text-light-on-surface-variant">Promo Code</span>
                            <input
                              type="text"
                              value={promo.code || ''}
                              onChange={(e) => updatePromo(idx, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })}
                              placeholder="SAVE200"
                              className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-[12.5px] font-bold uppercase"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="font-label text-label-sm text-light-on-surface-variant">Flat Off (₹)</span>
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              step="1"
                              value={promo.discountInr ?? ''}
                              onChange={(e) => updatePromo(idx, { discountInr: e.target.value === '' ? '' : Number(e.target.value) })}
                              className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums text-[13px]"
                            />
                          </label>
                          <label className="flex flex-col gap-1 md:col-span-2">
                            <span className="font-label text-label-sm text-light-on-surface-variant">Offer Banner Label</span>
                            <input
                              type="text"
                              value={promo.title || ''}
                              onChange={(e) => updatePromo(idx, { title: e.target.value })}
                              placeholder="Limited-Time Offer · Flat ₹200 Off"
                              className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
                            />
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1 min-w-0">
                              <span className="font-label text-label-sm text-light-on-surface-variant">Expires On</span>
                              <input
                                type="date"
                                value={promo.expiresAt ? String(promo.expiresAt).slice(0, 10) : ''}
                                onChange={(e) => updatePromo(idx, { expiresAt: e.target.value || null })}
                                className="h-9 w-full min-w-[10.5rem] px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-[13px]"
                              />
                            </label>
                            <label className="flex flex-col gap-1 min-w-0">
                              <span className="font-label text-label-sm text-light-on-surface-variant">Max Uses</span>
                              <input
                                type="number"
                                min={1}
                                placeholder="Unlimited"
                                value={promo.maxUses ?? ''}
                                onChange={(e) => updatePromo(idx, { maxUses: e.target.value === '' ? null : Number(e.target.value) })}
                                className="h-9 w-full px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums text-[13px]"
                              />
                            </label>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-light-outline-variant/60">
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={promo.enabled !== false}
                                onChange={(e) => updatePromo(idx, { enabled: e.target.checked })}
                              />
                              <span>Enabled</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 text-[12.5px] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(promo.showOnLanding)}
                                onChange={(e) => updatePromo(idx, { showOnLanding: e.target.checked })}
                              />
                              <span>Show on Landing Banner</span>
                            </label>
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-light-surface-container text-[11.5px] font-medium tabular-nums">
                              Used: {promo.usedCount || 0}{promo.maxUses ? ` / ${promo.maxUses}` : ''}
                            </span>
                          </div>

                          <div className="flex items-center gap-3 text-[12px] text-light-on-surface-variant tabular-nums">
                            <span>Base after discount: <strong>{formatINR(discountedBase)}</strong></span>
                            <span>Final w/ {gstPct}% GST: <strong className="text-light-on-surface">{formatINR(finalTotal)}</strong></span>
                            <button
                              type="button"
                              onClick={() => removePromo(idx)}
                              className="h-7 px-2 rounded border border-light-outline-variant text-red-700 hover:bg-red-50 inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button type="submit" className="h-10 px-6 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">
                Save Configuration
              </button>
            </div>
          </form>
        )}

        {/* TAB 4: AI USAGE & LIMITS */}
        {tab === 'AI_OPS' && (() => {
          const aiSum = aiTelemetry.summary || {};
          const daily = aiTelemetry.dailyUsage || [];
          const byClient = aiTelemetry.clientUsage || [];
          const aiScans = aiTelemetry.scans || [];
          const maxDaily = Math.max(1, ...daily.map((d) => Number(d.total_requests || 0)));

          return (
            <div className="flex flex-col gap-6">
              {/* Top AI Usage Summary KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                  <div className="font-label text-label-md text-light-on-surface-variant">AI Requests Today</div>
                  <div className="font-headline text-headline-lg tabular-nums mt-1 text-light-primary">{Number(aiSum.today_requests || 0).toLocaleString('en-IN')}</div>
                  <div className="text-body-sm text-light-outline mt-1">{aiSum.active_clients_today || 0} active client(s) today</div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                  <div className="font-label text-label-md text-light-on-surface-variant">Total AI Requests (All Time)</div>
                  <div className="font-headline text-headline-lg tabular-nums mt-1">{Number(aiSum.total_requests || 0).toLocaleString('en-IN')}</div>
                  <div className="text-body-sm text-light-outline mt-1">{Number(aiSum.last_7d_requests || 0).toLocaleString('en-IN')} in last 7 days</div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                  <div className="font-label text-label-md text-light-on-surface-variant">Scans / AI chat (database · AI) / actions</div>
                  <div className="font-headline text-headline-lg tabular-nums mt-1">{Number(aiSum.bill_scan_requests || 0)} / {Number(aiSum.chat_messages || 0)}</div>
                  <div className="text-label-sm text-light-on-surface-variant">{Number(aiSum.chat_from_database || 0)} from database · {Number(aiSum.chat_messages || 0) - Number(aiSum.chat_from_database || 0)} by AI · {Number(aiSum.chat_actions || 0)} confirmed actions</div>
                  <div className="text-body-sm text-light-outline mt-1">Bill OCR scans / Assistant queries</div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5">
                  <div className="font-label text-label-md text-light-on-surface-variant">AI Tokens & Credits Used</div>
                  <div className="font-headline text-headline-lg tabular-nums mt-1">{Number(aiSum.total_tokens || 0).toLocaleString('en-IN')}</div>
                  <div className="text-label-sm text-light-on-surface-variant">Est. AI cost: ₹{Number(aiSum.est_cost_inr_30d || 0).toLocaleString('en-IN')} last 30 days · ₹{Number(aiSum.est_cost_inr || 0).toLocaleString('en-IN')} all time</div>
                  <div className="text-body-sm text-light-outline mt-1">{Number(aiSum.total_credits_used || 0)} scan credits consumed</div>
                </div>
              </div>

              {/* Per-Day AI Request Volume */}
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-light-outline-variant flex items-center justify-between">
                  <div>
                    <h2 className="font-title text-title-md">Daily AI Requests (Per Day Total — Last 30 Days)</h2>
                    <p className="text-body-sm text-light-on-surface-variant">Total AI calls across Bill Scanner and Business Assistant grouped by day.</p>
                  </div>
                  <TrendingUp className="w-5 h-5 text-light-primary" />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-light-surface-container border-b border-light-outline-variant">
                        <th className="px-4 py-3 font-label text-label-md">Date</th>
                        <th className="px-4 py-3 font-label text-label-md">Total Requests</th>
                        <th className="px-4 py-3 font-label text-label-md w-48">Volume</th>
                        <th className="px-4 py-3 font-label text-label-md">Bill Scans</th>
                        <th className="px-4 py-3 font-label text-label-md">AI chat</th>
                        <th className="px-4 py-3 font-label text-label-md">Active Clients</th>
                        <th className="px-4 py-3 font-label text-label-md">Tokens</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant">
                      {daily.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-outline">No AI requests recorded yet.</td></tr>
                      ) : (
                        daily.map((d) => {
                          const w = Math.max(6, Math.round((Number(d.total_requests || 0) / maxDaily) * 100));
                          return (
                            <tr key={d.day}>
                              <td className="px-4 py-3 font-mono text-mono-sm font-medium">{d.day}</td>
                              <td className="px-4 py-3 font-semibold tabular-nums">{Number(d.total_requests || 0).toLocaleString('en-IN')}</td>
                              <td className="px-4 py-3">
                                <div className="w-full h-2.5 rounded-full bg-light-surface-container overflow-hidden">
                                  <div className="h-full bg-light-primary rounded-full" style={{ width: `${w}%` }} />
                                </div>
                              </td>
                              <td className="px-4 py-3 tabular-nums">{Number(d.bill_scans || 0)}</td>
                              <td className="px-4 py-3 tabular-nums">{Number(d.chat_messages || 0) + Number(d.assistant_requests || 0)}</td>
                              <td className="px-4 py-3 tabular-nums">{Number(d.active_clients || 0)}</td>
                              <td className="px-4 py-3 tabular-nums text-body-sm">{Number(d.total_tokens || 0).toLocaleString('en-IN')}<div className="text-label-sm text-light-outline">≈ ₹{Number(d.est_cost_inr || 0).toLocaleString('en-IN')}</div></td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Per-Client AI Usage & Allowance Overrides */}
              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-light-outline-variant flex items-center justify-between">
                  <div>
                    <h2 className="font-title text-title-md">AI Requests by Client & Credit Allowance</h2>
                    <p className="text-body-sm text-light-on-surface-variant">See which client used how many AI requests (today & total) and grant bonus scan pages.</p>
                  </div>
                  <Sparkles className="w-5 h-5 text-light-primary" />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-light-surface-container border-b border-light-outline-variant">
                        <th className="px-4 py-3 font-label text-label-md">Client Workspace</th>
                        <th className="px-4 py-3 font-label text-label-md">Today</th>
                        <th className="px-4 py-3 font-label text-label-md">Total Requests</th>
                        <th className="px-4 py-3 font-label text-label-md">Scans / Chat (DB·AI) / Actions</th>
                        <th className="px-4 py-3 font-label text-label-md">Tokens</th>
                        <th className="px-4 py-3 font-label text-label-md">Credits Used</th>
                        <th className="px-4 py-3 font-label text-label-md">Last Used</th>
                        <th className="px-4 py-3 font-label text-label-md text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant">
                      {byClient.length === 0 ? (
                        <tr><td colSpan={8} className="px-4 py-8 text-center text-body-sm text-light-outline">No client workspaces yet.</td></tr>
                      ) : (
                        byClient.map((t) => {
                          const tot = Number(t.ai_credits_total || 0);
                          const used = Number(t.ai_credits_used || 0);
                          const pct = tot > 0 ? Math.min(100, Math.round((used / tot) * 100)) : 0;
                          return (
                            <tr key={t.company_id}>
                              <td className="px-4 py-3.5">
                                <div className="font-medium">{t.legal_name}</div>
                                <div className="text-[12px] text-light-outline">{t.owner_email} · {t.gstin || 'No GSTIN'}</div>
                              </td>
                              <td className="px-4 py-3.5 font-semibold tabular-nums text-light-primary">{Number(t.today_requests || 0)}</td>
                              <td className="px-4 py-3.5 font-semibold tabular-nums">{Number(t.total_requests || 0)}</td>
                              <td className="px-4 py-3.5 tabular-nums text-body-sm">{Number(t.bill_scans || 0)} / {Number(t.chat_messages || 0)} <span className="text-light-outline">({Number(t.chat_from_database || 0)}·{Number(t.chat_messages || 0) - Number(t.chat_from_database || 0)})</span> / {Number(t.chat_actions || 0)}</td>
                              <td className="px-4 py-3.5 tabular-nums text-body-sm">{Number(t.total_tokens || 0).toLocaleString('en-IN')}<div className="text-label-sm text-light-outline">≈ ₹{Number(t.est_cost_inr || 0).toLocaleString('en-IN')}</div></td>
                              <td className="px-4 py-3.5">
                                <div className="tabular-nums text-body-sm font-medium">{used} / {tot}</div>
                                <Badge variant={pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'success'}>{pct}%</Badge>
                              </td>
                              <td className="px-4 py-3.5 text-body-sm">{t.last_request_at ? formatDate(t.last_request_at) : '—'}</td>
                              <td className="px-4 py-3.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => grantCredits(t.company_id, 25)}
                                  className="inline-flex items-center gap-1 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm hover:bg-light-primary hover:text-light-on-primary"
                                >
                                  <Plus className="w-3.5 h-3.5" /> +25 Pages
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
                  Recent Platform AI Bill Scans
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-container border-b border-light-outline-variant">
                      <th className="px-4 py-3 font-label text-label-md">Client</th>
                      <th className="px-4 py-3 font-label text-label-md">Document</th>
                      <th className="px-4 py-3 font-label text-label-md">Pages / Credits</th>
                      <th className="px-4 py-3 font-label text-label-md">Status</th>
                      <th className="px-4 py-3 font-label text-label-md">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {aiScans.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-8 text-center text-body-sm text-light-outline">No AI bill scans processed yet.</td></tr>
                    ) : (
                      aiScans.map((sc) => (
                        <tr key={sc.id}>
                          <td className="px-4 py-3 font-medium">{sc.client_name}</td>
                          <td className="px-4 py-3 font-mono text-mono-sm">{sc.file_name}</td>
                          <td className="px-4 py-3 tabular-nums">{sc.page_count} pg ({sc.credits_used} cr)</td>
                          <td className="px-4 py-3"><Badge variant={statusVariant(sc.status)}>{sc.status}</Badge></td>
                          <td className="px-4 py-3 text-body-sm">{formatDate(sc.created_at)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB 5: SUPPORT & AUDIT LOGS */}
        {tab === 'SUPPORT' && (
          <div className="flex flex-col gap-6">
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
                Active Tenant Support Tickets
              </div>
              <div className="divide-y divide-light-outline-variant">
                {(supportAudit.tickets || []).length === 0 ? (
                  <div className="p-8 text-center text-body-sm text-light-outline">No support tickets submitted yet.</div>
                ) : (
                  (supportAudit.tickets || []).map((t) => (
                    <div key={t.id} className="p-5 flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-mono-sm text-light-primary mr-2">TKT-{t.id}</span>
                          <span className="font-title text-title-md">{t.subject}</span>
                          <div className="text-body-sm text-light-outline">{t.client_name} · {t.requester_email} · {t.category}</div>
                        </div>
                        <Badge variant={statusVariant(t.status)}>{t.status}</Badge>
                      </div>
                      {t.status !== 'RESOLVED' && (
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="text"
                            value={ticketReply[t.id] || ''}
                            onChange={(e) => setTicketReply((p) => ({ ...p, [t.id]: e.target.value }))}
                            placeholder="Write operator reply..."
                            className="flex-1 min-w-[200px] h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                          />
                          <button type="button" onClick={() => resolveTicket(t.id, 'RESOLVED')} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
                            Reply & Resolve
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
                Immutable Operator & Workspace Audit Trail
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-container border-b border-light-outline-variant">
                    <th className="px-4 py-3 font-label text-label-md">Date</th>
                    <th className="px-4 py-3 font-label text-label-md">Operator / Actor</th>
                    <th className="px-4 py-3 font-label text-label-md">Action</th>
                    <th className="px-4 py-3 font-label text-label-md">Client Scope</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {(supportAudit.auditLogs || []).length === 0 ? (
                    <tr><td colSpan={4} className="px-4 py-8 text-center text-body-sm text-light-outline">No audit log events recorded yet.</td></tr>
                  ) : (
                    (supportAudit.auditLogs || []).map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(a.created_at)}</td>
                        <td className="px-4 py-3 font-medium">{a.actor_name}</td>
                        <td className="px-4 py-3 font-mono text-mono-sm">{a.action}</td>
                        <td className="px-4 py-3 text-body-sm">{a.client_name || a.entity_type}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Client Drill-Down Modal (Purchases, Sales, AI Usage, Subscription Actions) */}
      {selectedClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-light-inverse-surface/50">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 flex flex-col gap-5 shadow-floating">
            <div className="flex items-start justify-between border-b border-light-outline-variant pb-4">
              <div>
                <h2 className="font-headline text-headline-md">{selectedClient.company.legal_name}</h2>
                <div className="font-mono text-mono-sm text-light-outline">
                  GSTIN: {selectedClient.company.gstin || 'Unregistered'} · {selectedClient.company.owner_name} ({selectedClient.company.owner_email})
                </div>
              </div>
              <button type="button" onClick={() => setSelectedClient(null)} className="p-2 rounded-md hover:bg-light-surface-container">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Client Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-light-surface border border-light-outline-variant">
              <div className="text-body-sm">
                <strong>Plan:</strong> {selectedClient.subscription?.plan_name || 'None'} ·{' '}
                <Badge variant={statusVariant(selectedClient.subscription?.status)}>{selectedClient.subscription?.status || 'NONE'}</Badge> ·{' '}
                <strong>AI Credits:</strong> {selectedClient.subscription?.ai_credits_used || 0} / {selectedClient.subscription?.ai_credits_total || 0}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => grantCredits(selectedClient.company.id, 25)} className="h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm">
                  +25 AI Credits
                </button>
                <button type="button" onClick={() => updateSubscription(selectedClient.company.id, { extendDays: 365 })} className="h-8 px-3 rounded-md border border-light-outline-variant font-label text-label-sm">
                  Extend +1 Yr
                </button>
              </div>
            </div>

            {/* Client Purchases Table */}
            <div>
              <h3 className="font-title text-title-md mb-2 flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-light-primary" /> Client Purchase Bills ({selectedClient.purchases.length})
              </h3>
              <div className="border border-light-outline-variant rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr className="bg-light-surface-container border-b border-light-outline-variant">
                      <th className="px-3 py-2 font-label">Bill #</th>
                      <th className="px-3 py-2 font-label">Vendor</th>
                      <th className="px-3 py-2 font-label">Date</th>
                      <th className="px-3 py-2 font-label text-right">ITC GST</th>
                      <th className="px-3 py-2 font-label text-right">Total</th>
                      <th className="px-3 py-2 font-label">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {selectedClient.purchases.length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-4 text-center text-light-outline">No purchase bills yet.</td></tr>
                    ) : (
                      selectedClient.purchases.map((p) => (
                        <tr key={p.id}>
                          <td className="px-3 py-2 font-mono">{p.bill_number}</td>
                          <td className="px-3 py-2">{p.vendor_name}</td>
                          <td className="px-3 py-2">{formatDate(p.bill_date)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-success">{formatINR(Number(p.cgst_total) + Number(p.sgst_total) + Number(p.igst_total))}</td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">{formatINR(p.grand_total)}</td>
                          <td className="px-3 py-2"><Badge variant={p.entry_source === 'AI_SCAN' ? 'primary' : 'neutral'}>{p.entry_source}</Badge></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Client Sales Invoices Table */}
            <div>
              <h3 className="font-title text-title-md mb-2 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-success" /> Client Sales Invoices ({selectedClient.invoices.length})
              </h3>
              <div className="border border-light-outline-variant rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr className="bg-light-surface-container border-b border-light-outline-variant">
                      <th className="px-3 py-2 font-label">Invoice #</th>
                      <th className="px-3 py-2 font-label">Customer</th>
                      <th className="px-3 py-2 font-label">Date</th>
                      <th className="px-3 py-2 font-label text-right">Total</th>
                      <th className="px-3 py-2 font-label">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {selectedClient.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-3 py-2 font-mono">{inv.invoice_number}</td>
                        <td className="px-3 py-2">{inv.party_name}</td>
                        <td className="px-3 py-2">{formatDate(inv.invoice_date)}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">{formatINR(inv.grand_total)}</td>
                        <td className="px-3 py-2"><Badge variant={statusVariant(inv.payment_status)}>{inv.payment_status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
