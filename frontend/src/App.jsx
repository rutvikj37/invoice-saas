import React, { Suspense, lazy, useEffect } from 'react';
import { needsOnboarding } from './utils/onboarding.js';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import { FeedbackHost } from "./components/ui/feedback.jsx";

// After a deploy, tabs that were already open still point at the old page files,
// which no longer exist. Reload once to pick up the new version instead of failing.
const RELOAD_KEY = 'techx_chunk_reload';
const lazyNamed = (loader, exportName) =>
  lazy(() =>
    loader()
      .then((m) => {
        sessionStorage.removeItem(RELOAD_KEY);
        return { default: m[exportName] };
      })
      .catch((err) => {
        if (!sessionStorage.getItem(RELOAD_KEY)) {
          sessionStorage.setItem(RELOAD_KEY, '1');
          window.location.reload();
          return new Promise(() => {});
        }
        throw err;
      })
  );

const LandingPage = lazyNamed(() => import('./pages/LandingPage.jsx'), 'LandingPage');
const PricingCheckoutPage = lazyNamed(() => import('./pages/PricingCheckoutPage.jsx'), 'PricingCheckoutPage');
const ThankYouPage = lazyNamed(() => import('./pages/ThankYouPage.jsx'), 'ThankYouPage');
const ActivateAccountPage = lazyNamed(() => import('./pages/ActivateAccountPage.jsx'), 'ActivateAccountPage');
const LoginPage = lazyNamed(() => import('./pages/LoginPage.jsx'), 'LoginPage');
const OnboardingPage = lazyNamed(() => import('./pages/OnboardingPage.jsx'), 'OnboardingPage');
const DashboardPage = lazyNamed(() => import('./pages/DashboardPage.jsx'), 'DashboardPage');
const SalesListPage = lazyNamed(() => import('./pages/SalesListPage.jsx'), 'SalesListPage');
const CreateInvoicePage = lazyNamed(() => import('./pages/CreateInvoicePage.jsx'), 'CreateInvoicePage');
const InvoiceDetailPage = lazyNamed(() => import('./pages/InvoiceDetailPage.jsx'), 'InvoiceDetailPage');
const RecurringInvoicesPage = lazyNamed(() => import('./pages/RecurringInvoicesPage.jsx'), 'RecurringInvoicesPage');
const PurchaseBillsPage = lazyNamed(() => import('./pages/PurchaseBillsPage.jsx'), 'PurchaseBillsPage');
const ManualPurchasePage = lazyNamed(() => import('./pages/PurchaseBillsPage.jsx'), 'ManualPurchasePage');
const PurchaseScannerPage = lazyNamed(() => import('./pages/PurchaseScannerPage.jsx'), 'PurchaseScannerPage');
const PartiesPage = lazyNamed(() => import('./pages/PartiesPage.jsx'), 'PartiesPage');
const ItemsPage = lazyNamed(() => import('./pages/ItemsPage.jsx'), 'ItemsPage');
const PaymentsPage = lazyNamed(() => import('./pages/PaymentsPage.jsx'), 'PaymentsPage');
const ExpensesPage = lazyNamed(() => import('./pages/ExpensesPage.jsx'), 'ExpensesPage');
const ReportsPage = lazyNamed(() => import('./pages/ReportsPage.jsx'), 'ReportsPage');
const AiToolsPage = lazyNamed(() => import('./pages/AiToolsPage.jsx'), 'AiToolsPage');
const BillingPage = lazyNamed(() => import('./pages/BillingPage.jsx'), 'BillingPage');
const SettingsPage = lazyNamed(() => import('./pages/SettingsPage.jsx'), 'SettingsPage');
const MigrateTallyPage = lazyNamed(() => import('./pages/MigrateTallyPage.jsx'), 'MigrateTallyPage');
const TutorialsPage = lazyNamed(() => import('./pages/TutorialsPage.jsx'), 'TutorialsPage');
const SupportAuditPage = lazyNamed(() => import('./pages/SupportAuditPage.jsx'), 'SupportAuditPage');
const AdminConsolePage = lazyNamed(() => import('./pages/AdminConsolePage.jsx'), 'AdminConsolePage');
const SuperAdminLoginPage = lazyNamed(() => import('./pages/SuperAdminLoginPage.jsx'), 'SuperAdminLoginPage');
const PublicPreviewPage = lazyNamed(() => import('./pages/PublicPreviewPage.jsx'), 'PublicPreviewPage');
const LegalPage = lazyNamed(() => import('./pages/LegalPage.jsx'), 'LegalPage');
const PurchaseOrdersPage = lazyNamed(() => import('./pages/PurchaseOrdersPage.jsx'), 'PurchaseOrdersPage');
const PurchaseReturnsPage = lazyNamed(() => import('./pages/PurchaseReturnsPage.jsx'), 'PurchaseReturnsPage');
const ItemMastersPage = lazyNamed(() => import('./pages/ItemMastersPage.jsx'), 'ItemMastersPage');
const StockAdjustmentsPage = lazyNamed(() => import('./pages/StockAdjustmentsPage.jsx'), 'StockAdjustmentsPage');
const StockTransfersPage = lazyNamed(() => import('./pages/StockTransfersPage.jsx'), 'StockTransfersPage');
const CustomFieldsPage = lazyNamed(() => import('./pages/CustomFieldsPage.jsx'), 'CustomFieldsPage');
const AccountsPage = lazyNamed(() => import('./pages/AccountsPage.jsx'), 'AccountsPage');
const BalanceSheetPage = lazyNamed(() => import('./pages/BalanceSheetPage.jsx'), 'BalanceSheetPage');
const BankReconciliationPage = lazyNamed(() => import('./pages/BankReconciliationPage.jsx'), 'BankReconciliationPage');
const TrialBalancePage = lazyNamed(() => import('./pages/TrialBalancePage.jsx'), 'TrialBalancePage');
const PurchaseOrderEditorPage = lazyNamed(() => import('./pages/PurchaseOrdersPage.jsx'), 'PurchaseOrderEditorPage');
const PurchaseOrderDetailPage = lazyNamed(() => import('./pages/PurchaseOrdersPage.jsx'), 'PurchaseOrderDetailPage');

function PageFallback() {
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-body-sm text-light-on-surface-variant">
      Loading page...
    </div>
  );
}

function ProtectedApp({ children }) {
  const { user, company, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-light-on-surface-variant">Loading TechX Invoice AI...</div>;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'SUPER_ADMIN' && !company) return <Navigate to="/admin" replace />;
  if (!company) return <Navigate to="/onboarding" replace />;
  // First open after payment: business basics must be filled before the app opens.
  if (needsOnboarding(company) && user.role !== 'SUPER_ADMIN') return <Navigate to="/onboarding" replace />;
  return <AppShell>{children}</AppShell>;
}

function ProtectedAdmin({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user || user.role !== 'SUPER_ADMIN') return <Navigate to="/admin/login" replace />;
  return children;
}

function ProtectedAuthOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return children;
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
    if (!hash) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }, [pathname, hash]);
  return null;
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
        <ScrollToTop />
        <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/pricing" element={<PricingCheckoutPage />} />
          <Route path="/checkout" element={<PricingCheckoutPage />} />
          <Route path="/thank-you" element={<ThankYouPage />} />
          <Route path="/activate" element={<ActivateAccountPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/admin/login" element={<SuperAdminLoginPage />} />
          <Route path="/preview/:token" element={<PublicPreviewPage />} />
          <Route path="/privacy" element={<LegalPage type="privacy" />} />
          <Route path="/terms" element={<LegalPage type="terms" />} />
          <Route path="/refund" element={<LegalPage type="refund" />} />
          <Route
            path="/onboarding"
            element={
              <ProtectedAuthOnly>
                <OnboardingPage />
              </ProtectedAuthOnly>
            }
          />

          <Route path="/dashboard" element={<ProtectedApp><DashboardPage /></ProtectedApp>} />
          <Route path="/sales/invoices" element={<ProtectedApp><SalesListPage mode="SALES" /></ProtectedApp>} />
          <Route path="/sales/quotations" element={<ProtectedApp><SalesListPage mode="QUOTATION" /></ProtectedApp>} />
          <Route path="/sales/credit-notes" element={<ProtectedApp><SalesListPage mode="NOTES" /></ProtectedApp>} />
          <Route path="/sales/receipts" element={<ProtectedApp><SalesListPage mode="RECEIPT" /></ProtectedApp>} />
          <Route path="/sales/proforma" element={<ProtectedApp><SalesListPage mode="PROFORMA" /></ProtectedApp>} />
          <Route path="/sales/orders" element={<ProtectedApp><SalesListPage mode="ORDER" /></ProtectedApp>} />
          <Route path="/sales/challans" element={<ProtectedApp><SalesListPage mode="CHALLAN" /></ProtectedApp>} />
          <Route path="/sales/recurring" element={<ProtectedApp><RecurringInvoicesPage /></ProtectedApp>} />
          <Route path="/sales/new" element={<ProtectedApp><CreateInvoicePage /></ProtectedApp>} />
          <Route path="/sales/:id/edit" element={<ProtectedApp><CreateInvoicePage /></ProtectedApp>} />
          <Route path="/sales/:id" element={<ProtectedApp><InvoiceDetailPage /></ProtectedApp>} />

          <Route path="/purchases/bills" element={<ProtectedApp><PurchaseBillsPage /></ProtectedApp>} />
          <Route path="/purchases/returns" element={<ProtectedApp><PurchaseReturnsPage /></ProtectedApp>} />
          <Route path="/items/masters" element={<ProtectedApp><ItemMastersPage /></ProtectedApp>} />
          <Route path="/items/adjustments" element={<ProtectedApp><StockAdjustmentsPage /></ProtectedApp>} />
          <Route path="/items/transfers" element={<ProtectedApp><StockTransfersPage /></ProtectedApp>} />
          <Route path="/settings/custom-fields" element={<ProtectedApp><CustomFieldsPage /></ProtectedApp>} />
          <Route path="/accounts" element={<ProtectedApp><AccountsPage /></ProtectedApp>} />
          <Route path="/accounts/balance-sheet" element={<ProtectedApp><BalanceSheetPage /></ProtectedApp>} />
          <Route path="/accounts/reconcile" element={<ProtectedApp><BankReconciliationPage /></ProtectedApp>} />
          <Route path="/accounts/trial-balance" element={<ProtectedApp><TrialBalancePage /></ProtectedApp>} />
          <Route path="/purchases/manual" element={<ProtectedApp><ManualPurchasePage /></ProtectedApp>} />
          <Route path="/purchases/scanner" element={<ProtectedApp><PurchaseScannerPage /></ProtectedApp>} />
          <Route path="/purchases/orders" element={<ProtectedApp><PurchaseOrdersPage /></ProtectedApp>} />
          <Route path="/purchases/orders/new" element={<ProtectedApp><PurchaseOrderEditorPage /></ProtectedApp>} />
          <Route path="/purchases/orders/:id/edit" element={<ProtectedApp><PurchaseOrderEditorPage /></ProtectedApp>} />
          <Route path="/purchases/orders/:id" element={<ProtectedApp><PurchaseOrderDetailPage /></ProtectedApp>} />

          <Route path="/parties" element={<ProtectedApp><PartiesPage /></ProtectedApp>} />
          <Route path="/items" element={<ProtectedApp><ItemsPage mode="GOODS" /></ProtectedApp>} />
          <Route path="/services" element={<ProtectedApp><ItemsPage mode="SERVICE" /></ProtectedApp>} />
          <Route path="/payments" element={<ProtectedApp><PaymentsPage /></ProtectedApp>} />
          <Route path="/expenses" element={<ProtectedApp><ExpensesPage /></ProtectedApp>} />
          <Route path="/reports" element={<ProtectedApp><ReportsPage /></ProtectedApp>} />
          <Route path="/ai-tools" element={<ProtectedApp><AiToolsPage /></ProtectedApp>} />
          <Route path="/billing" element={<ProtectedApp><BillingPage /></ProtectedApp>} />
          <Route path="/settings" element={<ProtectedApp><SettingsPage /></ProtectedApp>} />
          <Route path="/settings/migrate-tally" element={<ProtectedApp><MigrateTallyPage /></ProtectedApp>} />
          <Route path="/tutorials" element={<ProtectedApp><TutorialsPage /></ProtectedApp>} />
          <Route path="/support" element={<ProtectedApp><SupportAuditPage /></ProtectedApp>} />
          <Route path="/admin" element={<ProtectedAdmin><AdminConsolePage /></ProtectedAdmin>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        <FeedbackHost />
      </BrowserRouter>
    </AuthProvider>
  </ThemeProvider>
  );
}
