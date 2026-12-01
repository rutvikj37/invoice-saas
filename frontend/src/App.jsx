import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import { LandingPage } from './pages/LandingPage.jsx';
import { PricingCheckoutPage } from './pages/PricingCheckoutPage.jsx';
import { ActivateAccountPage } from './pages/ActivateAccountPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OnboardingPage } from './pages/OnboardingPage.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { SalesListPage } from './pages/SalesListPage.jsx';
import { CreateInvoicePage } from './pages/CreateInvoicePage.jsx';
import { InvoiceDetailPage } from './pages/InvoiceDetailPage.jsx';
import { RecurringInvoicesPage } from './pages/RecurringInvoicesPage.jsx';
import { ManualPurchasePage, PurchaseBillsPage } from './pages/PurchaseBillsPage.jsx';
import { PurchaseScannerPage } from './pages/PurchaseScannerPage.jsx';
import { PartiesPage } from './pages/PartiesPage.jsx';
import { ItemsPage } from './pages/ItemsPage.jsx';
import { PaymentsPage } from './pages/PaymentsPage.jsx';
import { ExpensesPage } from './pages/ExpensesPage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';
import { AiToolsPage } from './pages/AiToolsPage.jsx';
import { BillingPage } from './pages/BillingPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { SupportAuditPage } from './pages/SupportAuditPage.jsx';
import { AdminConsolePage } from './pages/AdminConsolePage.jsx';
import { SuperAdminLoginPage } from './pages/SuperAdminLoginPage.jsx';
import { PublicPreviewPage } from './pages/PublicPreviewPage.jsx';
import { LegalPage } from './pages/LegalPage.jsx';
import { PurchaseOrdersPage, PurchaseOrderEditorPage, PurchaseOrderDetailPage } from './pages/PurchaseOrdersPage.jsx';

function ProtectedApp({ children }) {
  const { user, company, loading } = useAuth();
  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-light-on-surface-variant">Loading TechX Invoice AI...</div>;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'SUPER_ADMIN' && !company) return <Navigate to="/admin" replace />;
  if (!company) return <Navigate to="/onboarding" replace />;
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
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/pricing" element={<PricingCheckoutPage />} />
          <Route path="/checkout" element={<PricingCheckoutPage />} />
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
          <Route path="/sales/challans" element={<ProtectedApp><SalesListPage mode="CHALLAN" /></ProtectedApp>} />
          <Route path="/sales/recurring" element={<ProtectedApp><RecurringInvoicesPage /></ProtectedApp>} />
          <Route path="/sales/new" element={<ProtectedApp><CreateInvoicePage /></ProtectedApp>} />
          <Route path="/sales/:id/edit" element={<ProtectedApp><CreateInvoicePage /></ProtectedApp>} />
          <Route path="/sales/:id" element={<ProtectedApp><InvoiceDetailPage /></ProtectedApp>} />

          <Route path="/purchases/bills" element={<ProtectedApp><PurchaseBillsPage /></ProtectedApp>} />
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
          <Route path="/support" element={<ProtectedApp><SupportAuditPage /></ProtectedApp>} />
          <Route path="/admin" element={<ProtectedAdmin><AdminConsolePage /></ProtectedAdmin>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </ThemeProvider>
  );
}
