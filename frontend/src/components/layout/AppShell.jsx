import React, { useEffect, useRef, useState } from 'react';
import { BranchSwitcher } from './BranchSwitcher.jsx';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  FileText,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Plus,
  ReceiptIndianRupee,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { apiRequest } from '../../api/client.js';
import { formatINR } from '../../utils/format.js';
import { AiChatLauncher } from '../ai/AiChatLauncher.jsx';

export function AppShell({ children }) {
  const { user, company, companies, subscription, logout, can, switchCompany, role } = useAuth();
  const [companyMenuOpen, setCompanyMenuOpen] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(true);
  const [gstOpen, setGstOpen] = useState(true);
  const [accountsOpen, setAccountsOpen] = useState(true);
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(true);
  const [purchasesOpen, setPurchasesOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const searchInputRef = useRef(null);
  const [notifications, setNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const notifRef = useRef(null);
  // Close the notifications popup on an outside click / tap, Escape, or when the page scrolls.
  useEffect(() => {
    if (!notifOpen) return undefined;
    const onDown = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setNotifOpen(false);
    const onScroll = (e) => {
      if (!notifRef.current?.contains(e.target)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [notifOpen]);
  // The shell re-mounts on every page, so keep the sidebar where the user scrolled it.
  const restoreSidebarScroll = (el) => {
    if (el && !el.dataset.restored) {
      el.dataset.restored = '1';
      el.scrollTop = Number(sessionStorage.getItem('techx_sidebar_scroll') || 0);
    }
  };

  const creditsTotal = Number(subscription?.ai_credits_total || 0);
  const isSubExpired = !subscription || subscription.status !== 'ACTIVE' || (subscription.expires_at && new Date(subscription.expires_at) < new Date());
  const creditsLeft = !isSubExpired && subscription
    ? Math.max(0, creditsTotal - Number(subscription.ai_credits_used || 0))
    : 0;

  useEffect(() => {
    setMobileOpen(false);
    setSearchResults(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!company) return undefined;
    const fetchNotifications = () => {
      apiRequest('/workspace/notifications')
        .then((d) => setNotifications(d.notifications || []))
        .catch(() => {});
    };
    fetchNotifications();
    const timer = setInterval(fetchNotifications, 12000);
    window.addEventListener('focus', fetchNotifications);
    window.addEventListener('techx:notifications-refresh', fetchNotifications);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', fetchNotifications);
      window.removeEventListener('techx:notifications-refresh', fetchNotifications);
    };
  }, [company, location.pathname]);

  useEffect(() => {
    if (!searchQuery.trim() || !company) {
      setSearchResults(null);
      return;
    }
    const t = setTimeout(() => {
      apiRequest(`/workspace/search?q=${encodeURIComponent(searchQuery.trim())}`)
        .then(setSearchResults)
        .catch(() => {});
    }, 220);
    return () => clearTimeout(t);
  }, [searchQuery, company]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        setSearchQuery('');
        setSearchResults(null);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  // The popup lists what is new; read notifications stay reachable under "Show earlier".
  const visibleNotifications = showEarlier ? notifications : notifications.filter((n) => !n.is_read);

  const markAllRead = async () => {
    await apiRequest('/workspace/notifications/all/read', { method: 'POST' }).catch(() => {});
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
  };

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-3 px-3 py-2 rounded-md font-label text-label-lg transition-colors duration-150 ${
      isActive
        ? 'bg-light-primary-container text-light-on-primary-container'
        : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface'
    }`;

  const subLinkClass = ({ isActive }) =>
    `py-1.5 px-2.5 rounded-sm text-body-sm transition-colors ${
      isActive
        ? 'bg-light-primary-container/70 text-light-primary font-medium'
        : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface'
    }`;

  // Reports sub-links share /reports; match on ?view / ?tab / ?report.
  const reportsActive = (view, key) => {
    if (location.pathname !== '/reports') return false;
    const q = new URLSearchParams(location.search);
    const v = (q.get('view') || 'business').toLowerCase();
    if (v !== view) return false;
    if (view === 'gst') return (q.get('tab') || 'GSTR1').toUpperCase() === key;
    if (key) return q.get('report') === key;
    return q.get('report') !== 'profit-loss';
  };

  const salesDocActive = (listPath, docTypes = []) => {
    if (location.pathname.startsWith(listPath)) return true;
    const docType = new URLSearchParams(location.search).get('docType');
    if (location.pathname === '/sales/new') {
      if (!docType) return listPath === '/sales/invoices';
      return docTypes.includes(docType);
    }
    if (/^\/sales\/[^/]+(\/edit)?$/.test(location.pathname) && !['/sales/recurring', '/sales/new'].includes(location.pathname)) {
      if (docType) return docTypes.includes(docType);
      // Detail/edit URLs omit docType — keep Invoices highlighted as the default sales parent.
      return listPath === '/sales/invoices';
    }
    return false;
  };

  const SidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-4 border-b border-light-outline-variant flex items-center justify-between gap-2 shrink-0">
        <Link to="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-light-primary text-light-on-primary shrink-0">
            <ReceiptIndianRupee className="w-3.5 h-3.5" />
          </span>
          {!collapsed && (
            <span className="font-headline font-semibold text-[14px] tracking-tight text-light-on-surface whitespace-nowrap">
              TechX Invoice AI
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="hidden lg:inline-flex p-1.5 rounded-md text-light-on-surface-variant hover:bg-light-surface-container"
          aria-label="Toggle sidebar"
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav
        ref={restoreSidebarScroll}
        onScroll={(e) => sessionStorage.setItem('techx_sidebar_scroll', String(e.currentTarget.scrollTop))}
        className="flex-1 p-3 flex flex-col gap-1 overflow-y-auto"
      >
        <NavLink to="/dashboard" className={navLinkClass}>
          <LayoutDashboard className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Dashboard</span>}
        </NavLink>

        {/* Sales Group */}
        <div className="flex flex-col">
          <button
            type="button"
            onClick={() => setSalesOpen((o) => !o)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface font-label text-label-lg"
          >
            <span className="flex items-center gap-3">
              <FileText className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Sales</span>}
            </span>
            {!collapsed && (salesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
          </button>
          {!collapsed && salesOpen && (
            <div className="pl-9 pr-2 py-1 flex flex-col gap-0.5">
              <NavLink to="/sales/invoices" className={() => subLinkClass({ isActive: salesDocActive('/sales/invoices', ['TAX_INVOICE', 'B2C_RETAIL', 'EXPORT', 'BILL_OF_SUPPLY']) })}>Invoices</NavLink>
              <NavLink to="/sales/receipts" className={() => subLinkClass({ isActive: salesDocActive('/sales/receipts', ['SALES_RECEIPT']) })}>Sales Receipts</NavLink>
              <NavLink to="/sales/quotations" className={() => subLinkClass({ isActive: salesDocActive('/sales/quotations', ['QUOTATION']) })}>Estimates</NavLink>
              <NavLink to="/sales/proforma" className={() => subLinkClass({ isActive: salesDocActive('/sales/proforma', ['PROFORMA']) })}>Proforma Invoices</NavLink>
              <NavLink to="/sales/orders" className={() => subLinkClass({ isActive: salesDocActive('/sales/orders', ['SALES_ORDER']) })}>Sales Orders</NavLink>
              <NavLink to="/sales/challans" className={() => subLinkClass({ isActive: salesDocActive('/sales/challans', ['DELIVERY_CHALLAN']) })}>Delivery Challans</NavLink>
              <NavLink to="/sales/credit-notes" className={() => subLinkClass({ isActive: salesDocActive('/sales/credit-notes', ['CREDIT_NOTE', 'DEBIT_NOTE']) })}>Credit & Debit Notes</NavLink>
              <NavLink to="/sales/recurring" className={subLinkClass}>Recurring Invoices</NavLink>
            </div>
          )}
        </div>

        {/* Purchases Group */}
        <div className="flex flex-col">
          <button
            type="button"
            onClick={() => setPurchasesOpen((o) => !o)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface font-label text-label-lg"
          >
            <span className="flex items-center gap-3">
              <ShoppingBag className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Purchases</span>}
            </span>
            {!collapsed && (purchasesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
          </button>
          {!collapsed && purchasesOpen && (
            <div className="pl-9 pr-2 py-1 flex flex-col gap-0.5">
              <NavLink to="/purchases/orders" className={subLinkClass}>Purchase Orders</NavLink>
              <NavLink to="/purchases/bills" className={subLinkClass}>Purchase Bills</NavLink>
              <NavLink to="/purchases/returns" className={subLinkClass}>Purchase Returns</NavLink>
              {can('purchases.write') && <NavLink to="/purchases/manual" className={subLinkClass}>Manual Entry (0 cr)</NavLink>}
            </div>
          )}
        </div>

        <NavLink to="/parties" className={navLinkClass}>
          <Users className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Parties</span>}
        </NavLink>

        <div className="flex flex-col">
          <button
            type="button"
            onClick={() => setItemsOpen((o) => !o)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface font-label text-label-lg"
          >
            <span className="flex items-center gap-3">
              <Package className="w-4 h-4 shrink-0" />
              {!collapsed && <span>Items</span>}
            </span>
            {!collapsed && (itemsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
          </button>
          {!collapsed && itemsOpen && (
            <div className="pl-9 pr-2 py-1 flex flex-col gap-0.5">
              <NavLink to="/items" end className={subLinkClass}>Products & Stock</NavLink>
              <NavLink to="/services" className={subLinkClass}>Services</NavLink>
              <NavLink to="/items/adjustments" className={subLinkClass}>Stock Adjustments</NavLink>
              <NavLink to="/items/transfers" className={subLinkClass}>Stock Transfers</NavLink>
              <NavLink to="/items/masters" className={subLinkClass}>Groups, Categories & Units</NavLink>
            </div>
          )}
        </div>

        <NavLink to="/payments" className={navLinkClass}>
          <IndianRupee className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Payments</span>}
        </NavLink>

        <NavLink to="/expenses" className={navLinkClass}>
          <Wallet className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Expenses</span>}
        </NavLink>

        {can('reports.view') && (
          <div className="flex flex-col">
            <button
              type="button"
              onClick={() => setGstOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface font-label text-label-lg"
            >
              <span className="flex items-center gap-3">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {!collapsed && <span>GST Returns</span>}
              </span>
              {!collapsed && (gstOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
            </button>
            {!collapsed && gstOpen && (
              <div className="pl-9 pr-2 py-1 flex flex-col gap-0.5">
                {[['GSTR1', 'GSTR-1 (sales)'], ['GSTR3B', 'GSTR-3B (summary)'], ['GSTR2B', 'GSTR-2B (ITC match)'], ['HSN', 'HSN summary']].map(([tab, label]) => (
                  <NavLink key={tab} to={`/reports?view=gst&tab=${tab}`} className={() => subLinkClass({ isActive: reportsActive('gst', tab) })}>{label}</NavLink>
                ))}
              </div>
            )}
          </div>
        )}

        {can('reports.view') && (
          <div className="flex flex-col">
            <button
              type="button"
              onClick={() => setAccountsOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface font-label text-label-lg"
            >
              <span className="flex items-center gap-3">
                <BarChart3 className="w-4 h-4 shrink-0" />
                {!collapsed && <span>Accounts & Reports</span>}
              </span>
              {!collapsed && (accountsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />)}
            </button>
            {!collapsed && accountsOpen && (
              <div className="pl-9 pr-2 py-1 flex flex-col gap-0.5">
                <NavLink to="/accounts/balance-sheet" className={subLinkClass}>Balance Sheet</NavLink>
                <NavLink to="/accounts/trial-balance" className={subLinkClass}>Trial Balance</NavLink>
                <NavLink to="/reports?view=business&report=profit-loss" className={() => subLinkClass({ isActive: reportsActive('business', 'profit-loss') })}>Trading P&L</NavLink>
                <NavLink to="/accounts" end className={subLinkClass}>Cash, Bank & Opening</NavLink>
                <NavLink to="/accounts/reconcile" className={subLinkClass}>Bank Reconciliation</NavLink>
                <NavLink to="/reports?view=business" className={() => subLinkClass({ isActive: reportsActive('business', null) })}>All Reports</NavLink>
              </div>
            )}
          </div>
        )}

        {can('purchases.write') && (
          <NavLink to="/purchases/scanner" className={navLinkClass}>
            <ScanLine className="w-4 h-4 shrink-0" />
            {!collapsed && (
              <span className="flex-1 flex items-center justify-between">
                <span>AI Bill Scanner</span>
                <span className="px-1.5 py-0.5 rounded-full bg-light-primary-container text-light-primary font-label text-label-sm">
                  {creditsLeft} cr
                </span>
              </span>
            )}
          </NavLink>
        )}

        <NavLink to="/ai-tools" className={navLinkClass}>
          <Sparkles className="w-4 h-4 shrink-0" />
          {!collapsed && <span>AI Assistant</span>}
        </NavLink>

        {can('billing.manage') && (
          <NavLink to="/billing" className={navLinkClass}>
            <CreditCard className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Subscription</span>}
          </NavLink>
        )}

        <NavLink to="/settings" className={navLinkClass}>
          <Settings className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Settings</span>}
        </NavLink>

        <NavLink to="/support" className={navLinkClass}>
          <HelpCircle className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Help & Audit</span>}
        </NavLink>

        <NavLink to="/tutorials" className={navLinkClass}>
          <PlayCircle className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Tutorials</span>}
        </NavLink>

        {user?.role === 'SUPER_ADMIN' && (
          <NavLink to="/admin" className={navLinkClass}>
            <ShieldCheck className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Platform Admin</span>}
          </NavLink>
        )}
      </nav>

      <div className="p-3 border-t border-light-outline-variant flex items-center justify-between gap-2">
        {!collapsed && (
          <div className="min-w-0">
            <div className="text-label-md text-light-on-surface truncate">{user?.full_name}</div>
            <div className="text-body-sm text-light-outline truncate">{user?.email}</div>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login');
          }}
          title="Sign out"
          className="p-2 rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-error"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-light-surface text-light-on-surface">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-light-surface-container-lowest border-r border-light-outline-variant sticky top-0 h-screen self-start transition-all duration-150 no-print ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        <SidebarContent />
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-light-inverse-surface/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-60 max-w-[85vw] bg-light-surface-container-lowest border-r border-light-outline-variant h-full z-10">
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky 56px Top Navigation Bar */}
        <header className="sticky top-0 z-30 h-14 bg-light-surface-container-lowest border-b border-light-outline-variant px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-md border border-light-outline-variant text-light-on-surface"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => setCompanyMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={companyMenuOpen}
                className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-light-surface border border-light-outline-variant hover:bg-light-surface-container"
              >
                <span className="w-2 h-2 rounded-full bg-success" />
                <span className="font-label text-label-md text-light-on-surface truncate max-w-[200px]">
                  {company?.legal_name || 'Setup Workspace'}
                </span>
                {company?.gstin && (
                  <span className="hidden xl:inline font-mono text-mono-sm text-light-outline">· {company.gstin}</span>
                )}
                {role && role !== 'OWNER' && (
                  <span className="hidden md:inline px-1.5 py-0.5 rounded bg-light-surface-container text-label-sm text-light-on-surface-variant">{role}</span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-light-outline" />
              </button>
              {companyMenuOpen && (
                <div role="menu" className="absolute left-0 top-11 w-72 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-floating p-2 z-50">
                  <div className="px-2 py-1 font-label text-label-sm text-light-outline uppercase">Your companies</div>
                  {(companies || []).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      role="menuitem"
                      onClick={async () => {
                        setCompanyMenuOpen(false);
                        if (c.id !== company?.id) {
                          await switchCompany(c.id);
                          navigate('/dashboard');
                        }
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-md text-body-sm hover:bg-light-surface-container ${c.id === company?.id ? 'bg-light-primary-container/60' : ''}`}
                    >
                      <div className="font-medium truncate">{c.legal_name}</div>
                      <div className="text-label-sm text-light-on-surface-variant">{c.role}{c.gstin ? ` · ${c.gstin}` : ''}</div>
                    </button>
                  ))}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCompanyMenuOpen(false);
                      navigate('/onboarding?new=1');
                    }}
                    className="w-full mt-1 inline-flex items-center gap-2 px-2.5 py-2 rounded-md text-body-sm text-light-primary hover:bg-light-surface-container"
                  >
                    <Plus className="w-4 h-4" /> Add another company
                  </button>
                </div>
              )}
            </div>
            <BranchSwitcher company={company} />
          </div>

          {/* Global Search */}
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search invoices, GSTIN, customers, HSN..."
              className="w-full h-9 pl-9 pr-14 rounded-md bg-light-surface border border-light-outline-variant text-body-sm text-light-on-surface placeholder:text-light-outline focus:outline-none focus:border-light-primary focus:ring-1 focus:ring-light-primary"
            />
            {!searchQuery && (
              <kbd className="hidden xl:inline-flex items-center whitespace-nowrap px-1.5 py-0.5 text-[10px] font-mono text-light-outline bg-light-surface-container border border-light-outline-variant rounded absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
                Ctrl K
              </kbd>
            )}
            {searchResults && (
              <div className="absolute left-0 right-0 top-11 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-floating p-3 z-50 max-h-96 overflow-y-auto">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-label text-label-sm text-light-outline uppercase">Search Results</span>
                  <button type="button" onClick={() => setSearchQuery('')} className="text-light-outline hover:text-light-on-surface">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {!searchResults.invoices.length &&
                !searchResults.parties.length &&
                !searchResults.items.length &&
                !searchResults.bills.length ? (
                  <p className="text-body-sm text-light-on-surface-variant py-2">No matching records found.</p>
                ) : (
                  <div className="flex flex-col gap-2 text-body-sm">
                    {searchResults.invoices.map((inv) => (
                      <button
                        key={`inv-${inv.id}`}
                        type="button"
                        onClick={() => navigate(`/sales/${inv.id}`)}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-md hover:bg-light-surface-container text-left"
                      >
                        <span>
                          <span className="font-mono text-mono-sm text-light-primary">{inv.invoice_number}</span> · {inv.party_name}
                        </span>
                        <span className="tabular-nums font-medium">{formatINR(inv.grand_total)}</span>
                      </button>
                    ))}
                    {searchResults.parties.map((p) => (
                      <button
                        key={`p-${p.id}`}
                        type="button"
                        onClick={() => navigate('/parties')}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-md hover:bg-light-surface-container text-left"
                      >
                        <span>{p.name}</span>
                        <span className="font-mono text-mono-sm text-light-outline">{p.gstin || p.type}</span>
                      </button>
                    ))}
                    {searchResults.bills.map((b) => (
                      <button
                        key={`b-${b.id}`}
                        type="button"
                        onClick={() => navigate('/purchases/bills')}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-md hover:bg-light-surface-container text-left"
                      >
                        <span>
                          <span className="font-mono text-mono-sm">{b.bill_number}</span> · {b.vendor_name}
                        </span>
                        <span className="tabular-nums">{formatINR(b.grand_total)}</span>
                      </button>
                    ))}
                    {searchResults.items.map((it) => (
                      <button
                        key={`it-${it.id}`}
                        type="button"
                        onClick={() => navigate('/items')}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-md hover:bg-light-surface-container text-left"
                      >
                        <span>
                          {it.name} {it.hsn_sac ? <span className="font-mono text-mono-sm text-light-outline">· {it.hsn_sac}</span> : ''}
                        </span>
                        <span className="tabular-nums">{formatINR(it.sale_price)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Quick Actions (tighter on small phones so the bar never overflows) */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {subscription && (
              <Link
                to={can('billing.manage') ? '/billing' : '/purchases/scanner'}
                title={
                  isSubExpired
                    ? 'Annual plan expired — credits reset on annual renewal (1 image = 1 credit). Click to renew.'
                    : `AI Credits: ${creditsLeft} left of ${creditsTotal} (${creditsLeft} remaining for this plan year · 1 image = 1 credit)`
                }
                className={`inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-md border font-label text-label-md whitespace-nowrap transition-colors ${
                  isSubExpired || creditsLeft <= 0
                    ? 'border-light-error/40 bg-light-error-container/50 text-light-error hover:bg-light-error-container'
                    : creditsLeft <= 10
                    ? 'border-amber-400/50 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200 hover:opacity-90'
                    : 'border-light-primary/30 bg-light-primary-container/60 text-light-primary hover:bg-light-primary-container'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums font-semibold">{creditsLeft}</span>
                <span className="hidden md:inline text-label-sm opacity-90">/ {creditsTotal} AI Credits</span>
                <span className="hidden sm:inline md:hidden text-label-sm">AI cr</span>
              </Link>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <Link
              to="/sales/new"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">New Invoice</span>
            </Link>

            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setShowEarlier(false);
                  setNotifOpen((o) => !o);
                }}
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-light-primary text-light-on-primary text-[10px] font-semibold flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 top-11 w-80 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-floating p-3 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-light-outline-variant">
                    <span className="font-title text-title-md">Notifications</span>
                    {unreadCount > 0 && (
                      <button type="button" onClick={markAllRead} className="font-label text-label-sm text-light-primary hover:underline">
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-light-outline-variant">
                    {visibleNotifications.length === 0 ? (
                      <p className="py-4 text-body-sm text-light-on-surface-variant text-center">
                        {notifications.length ? "You're all caught up" : 'No notifications'}
                      </p>
                    ) : (
                      visibleNotifications.slice(0, showEarlier ? 30 : 8).map((n) => (
                        <div
                          key={n.id}
                          onClick={() => {
                            setNotifOpen(false);
                            if (!n.is_read) {
                              apiRequest(`/workspace/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
                              setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: 1 } : x)));
                            }
                            if (n.link_path) navigate(n.link_path);
                          }}
                          className={`py-2.5 cursor-pointer hover:bg-light-surface-container-low px-1.5 rounded ${
                            !n.is_read ? 'bg-light-primary-container/20' : ''
                          }`}
                        >
                          <div className="font-label text-label-md text-light-on-surface">{n.title}</div>
                          <div className="text-body-sm text-light-on-surface-variant">{n.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                  {notifications.length > visibleNotifications.length && (
                    <button
                      type="button"
                      onClick={() => setShowEarlier(true)}
                      className="w-full pt-2 mt-1 border-t border-light-outline-variant font-label text-label-sm text-light-primary hover:underline"
                    >
                      Show earlier
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Workspace */}
        <main className="flex-1 p-4 lg:p-6 pb-20 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {subscription && (subscription.status !== 'ACTIVE' || (subscription.expires_at && new Date(subscription.expires_at) < new Date())) && (
            <div className="mb-5 p-4 rounded-lg bg-warning-container text-on-warning-container border border-warning/30 flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="text-body-sm">
                <strong>Subscription Expired — Read-Only Mode Active.</strong> You can view and export your historical GST reports, or renew to create new invoices and purchases.
              </div>
              <Link to="/billing" className="h-8 px-3.5 rounded-md bg-light-primary text-light-on-primary inline-flex items-center font-label text-label-sm">
                Renew Annual Plan
              </Link>
            </div>
          )}
          {children}
        </main>

        {/* Mobile Bottom Bar */}
        <AiChatLauncher />
        <nav className="fixed bottom-0 inset-x-0 z-30 lg:hidden bg-light-surface-container-lowest border-t border-light-outline-variant h-14 px-2 flex items-center justify-around no-print">
          <Link to="/dashboard" className="flex flex-col items-center text-[11px] text-light-on-surface-variant">
            <LayoutDashboard className="w-4 h-4 mb-0.5" />
            <span>Home</span>
          </Link>
          <Link to="/sales/invoices" className="flex flex-col items-center text-[11px] text-light-on-surface-variant">
            <FileText className="w-4 h-4 mb-0.5" />
            <span>Invoices</span>
          </Link>
          <Link to="/sales/new" className="flex flex-col items-center text-[11px] text-light-primary font-medium">
            <Plus className="w-5 h-5 mb-0.5" />
            <span>Create</span>
          </Link>
          <Link to="/purchases/scanner" className="flex flex-col items-center text-[11px] text-light-on-surface-variant">
            <Sparkles className="w-4 h-4 mb-0.5" />
            <span>AI Scan</span>
          </Link>
          <Link to="/reports" className="flex flex-col items-center text-[11px] text-light-on-surface-variant">
            <Download className="w-4 h-4 mb-0.5" />
            <span>GST</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}
