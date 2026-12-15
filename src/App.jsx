// src/App.jsx
import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { useStore } from './context/StoreContext';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { Sidebar } from './components/Sidebar';
import { DashboardHeader } from './components/DashboardHeader';
import { BackgroundWaves } from './components/BackgroundWaves';

// Admin Pages
import { Login } from './pages/Login';
import { StoreTypeSelection } from './pages/StoreTypeSelection';
import { Dashboard } from './pages/Dashboard';
import { Sales } from './pages/Sales';
import { Inventory } from './pages/Inventory';
import { Debts } from './pages/Debts';
import { Reports } from './pages/Reports';
import { Orders } from './pages/Orders';
import { Employees } from './pages/Employees';
import { ActivityHistory } from './pages/ActivityHistory';
import { Rentals } from './pages/Rentals';
import { Installments } from './pages/Installments';
import { Expenses } from './pages/Expenses';

// Storefront Pages
import { HomePage } from './pages/HomePage';
import { OrdersPage } from './pages/OrdersPage';
import { WishlistPage } from './pages/WishlistPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { SellerDashboard } from './pages/SellerDashboard';
import { SalesPage } from './pages/SalesPage';
import { InventoryPage } from './pages/InventoryPage';
import { StaffPage } from './pages/StaffPage';
import { DebtorsPage } from './pages/DebtorsPage';
import { ReportsPage } from './pages/ReportsPage';
import { ActivityHistoryPage } from './pages/ActivityHistoryPage';
import { RentalsPage } from './pages/RentalsPage';
import { InstallmentsPage } from './pages/InstallmentsPage';

// Storefront Components
import { Header } from './components/Header';
import { CartDrawer } from './components/CartDrawer';
import { CheckoutModal } from './components/CheckoutModal';
import { ToastContainer } from './components/Toast';
import { ProductModal } from './components/ProductModal';

// ─── Admin Dashboard Layout ───────────────────────────────────────────────────
const VALID_DASHBOARD_TABS = new Set([
  'dashboard', 'sales', 'inventory', 'debtors', 'rentals',
  'installments', 'reports', 'orders', 'staff', 'history', 'expenses'
]);

function DashboardLayout() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const {
    selectedStoreId,
    currentStore,
    storesHydrated,
    isEmployee,
    isRentalAllowed,
    isDebtsAllowed,
    isInstallmentAllowed
  } = useStore();
  const tabStorageKey = user?.id ? `savatchi_active_tab_${user.id}` : 'savatchi_active_tab';

  const urlTabRaw = searchParams.get('tab');
  const resolvedInitialTab = (() => {
    if (urlTabRaw && VALID_DASHBOARD_TABS.has(urlTabRaw)) return urlTabRaw;
    try {
      const lsTab = localStorage.getItem(tabStorageKey);
      if (lsTab && VALID_DASHBOARD_TABS.has(lsTab)) return lsTab;
      const ssTab = sessionStorage.getItem('savatchi_active_tab');
      if (ssTab && VALID_DASHBOARD_TABS.has(ssTab)) return ssTab;
    } catch (e) {}
    return 'dashboard';
  })();

  const [activeTab, setActiveTabState] = useState(resolvedInitialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();

  const setActiveTab = React.useCallback((nextTab) => {
    const cleanTab = VALID_DASHBOARD_TABS.has(nextTab) ? nextTab : 'dashboard';
    setActiveTabState(cleanTab);
    try {
      sessionStorage.setItem('savatchi_active_tab', cleanTab);
      localStorage.setItem(tabStorageKey, cleanTab);
    } catch (e) {}
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (cleanTab === 'dashboard') {
        next.delete('tab');
      } else {
        next.set('tab', cleanTab);
      }
      return next;
    });
  }, [setSearchParams, tabStorageKey]);

  // Brauzer Orqaga/Oldinga (Back/Forward) tugmalari bilan URL dagi tab ni sinxronlash
  const didInitUrlSyncRef = React.useRef(false);
  React.useEffect(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab && VALID_DASHBOARD_TABS.has(urlTab)) {
      didInitUrlSyncRef.current = true;
      if (urlTab !== activeTab) {
        setActiveTabState(urlTab);
        try {
          sessionStorage.setItem('savatchi_active_tab', urlTab);
          localStorage.setItem(tabStorageKey, urlTab);
        } catch (e) {}
      }
    } else if (!urlTab && activeTab !== 'dashboard') {
      // Agar foydalanuvchi URL dan ?tab= ni Back orqali yopgan bo'lsa dashboard ga qaytish
      if (didInitUrlSyncRef.current) {
        setActiveTabState('dashboard');
        try {
          sessionStorage.setItem('savatchi_active_tab', 'dashboard');
          localStorage.setItem(tabStorageKey, 'dashboard');
        } catch (e) {}
      } else {
        didInitUrlSyncRef.current = true;
        if (resolvedInitialTab !== 'dashboard') {
          setSearchParams({ tab: resolvedInitialTab }, { replace: true });
        }
      }
    } else {
      didInitUrlSyncRef.current = true;
    }
  }, [searchParams, tabStorageKey]);

  // Faqat do'kon turi to'liq yuklangandan keyin ruxsat tekshiriladi (PWA/F5 da erta 'food' fallback resetini oldini oladi)
  React.useEffect(() => {
    if (!storesHydrated || !selectedStoreId || currentStore?.isInitialEmpty) return;
    if (isEmployee && ['reports', 'staff', 'history'].includes(activeTab)) {
      setActiveTab('dashboard');
    }
    if (activeTab === 'rentals' && !isRentalAllowed) {
      setActiveTab('dashboard');
    }
    if (activeTab === 'debtors' && !isDebtsAllowed) {
      setActiveTab('dashboard');
    }
    if (activeTab === 'installments' && !isInstallmentAllowed) {
      setActiveTab('dashboard');
    }
  }, [storesHydrated, selectedStoreId, currentStore?.isInitialEmpty, isEmployee, activeTab, isRentalAllowed, isDebtsAllowed, isInstallmentAllowed, setActiveTab]);

  return (
    <div className="flex h-screen max-sm:h-[100dvh] bg-[#F3F6FD] text-slate-800 font-sans relative overflow-hidden">
      <BackgroundWaves />
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isOpen={mobileMenuOpen}
        setIsOpen={setMobileMenuOpen}
      />
      <div className="flex-1 flex flex-col min-w-0 h-screen max-sm:h-[100dvh] overflow-hidden relative z-10">
        <div className="sv-sticky-header sticky top-0 z-30 bg-[#F3F6FD]/90 backdrop-blur-md border-b border-slate-200/60 shadow-xs">
          <DashboardHeader
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onSelectStoreTypeClick={() => navigate('/select-store')}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          />
        </div>
        <main className="sv-compact-main flex-1 px-3 sm:px-6 lg:px-8 max-sm:px-2.5 py-5 max-sm:py-2.5 overflow-y-auto overflow-x-hidden min-h-0 min-w-0 max-w-full scroll-smooth">
          {activeTab === 'dashboard' && <Dashboard setActiveTab={setActiveTab} />}
          {activeTab === 'sales' && <Sales />}
          {activeTab === 'inventory' && <Inventory />}
          {activeTab === 'debtors' && (isDebtsAllowed ? <Debts /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'rentals' && (isRentalAllowed ? <Rentals setActiveTab={setActiveTab} /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'installments' && (isInstallmentAllowed ? <Installments setActiveTab={setActiveTab} /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'reports' && (!isEmployee ? <Reports /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'orders' && <Orders />}
          {activeTab === 'staff' && (!isEmployee ? <Employees /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'history' && (!isEmployee ? <ActivityHistory /> : <Dashboard setActiveTab={setActiveTab} />)}
          {activeTab === 'expenses' && <Expenses />}
        </main>
      </div>
    </div>
  );
}

// ─── Storefront Layout ────────────────────────────────────────────────────────
function StoreFrontLayout() {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const { isEmployee, isRentalAllowed, isDebtsAllowed, isInstallmentAllowed } = useStore();

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-gray-100 transition-colors duration-300">
      <Header
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        onSelectCategory={setSelectedCategory}
      />
      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              searchQuery={searchQuery}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
            />
          }
        />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/wishlist" element={<WishlistPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route
          path="/seller"
          element={
            <ProtectedRoute requireStore={true}>
              <SellerDashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/sales"
          element={
            <ProtectedRoute requireStore={true}>
              <SalesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/inventory"
          element={
            <ProtectedRoute requireStore={true}>
              <InventoryPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/staff"
          element={
            <ProtectedRoute requireStore={true}>
              {!isEmployee ? <StaffPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/debtors"
          element={
            <ProtectedRoute requireStore={true}>
              {isDebtsAllowed ? <DebtorsPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/rentals"
          element={
            <ProtectedRoute requireStore={true}>
              {isRentalAllowed ? <RentalsPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/installments"
          element={
            <ProtectedRoute requireStore={true}>
              {isInstallmentAllowed ? <InstallmentsPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/reports"
          element={
            <ProtectedRoute requireStore={true}>
              {!isEmployee ? <ReportsPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route
          path="/seller/history"
          element={
            <ProtectedRoute requireStore={true}>
              {!isEmployee ? <ActivityHistoryPage /> : <Navigate to="/store/seller" replace />}
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/store/" replace />} />
      </Routes>
      {/* Global Overlays */}
      <CartDrawer />
      <CheckoutModal />
      <ProductModal />
      <ToastContainer />
    </div>
  );
}

// ─── Root App ─────────────────────────────────────────────────────────────────
export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Storefront: public, no auth required */}
        <Route path="/store/*" element={<StoreFrontLayout />} />

        {/* Admin: Login */}
        <Route path="/login" element={<LoginPageWrapper />} />

        {/* Admin: Store Type Selection */}
        <Route
          path="/select-store"
          element={
            <ProtectedRoute requireStore={false}>
              <StoreSelectionWrapper />
            </ProtectedRoute>
          }
        />

        {/* Admin: Main Dashboard */}
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute requireStore={true}>
              <DashboardLayout />
            </ProtectedRoute>
          }
        />

        {/* Catch-all */}
        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}

function LoginPageWrapper() {
  const { isAuthenticated, loading } = useAuth();
  const { selectedStoreId, storesHydrated } = useStore();
  const navigate = useNavigate();

  if (loading || (isAuthenticated && !selectedStoreId && storesHydrated === false)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F6FD]">
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (isAuthenticated) {
    if (!selectedStoreId) return <Navigate to="/select-store" replace />;
    return <Navigate to="/dashboard" replace />;
  }

  return <Login onLoginSuccess={() => navigate('/select-store')} />;
}

function StoreSelectionWrapper() {
  const navigate = useNavigate();
  return <StoreTypeSelection onSelectComplete={() => navigate('/dashboard')} />;
}

function RootRedirect() {
  const { isAuthenticated, loading } = useAuth();
  const { selectedStoreId, storesHydrated } = useStore();

  if (loading || (isAuthenticated && !selectedStoreId && storesHydrated === false)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F6FD]">
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (!selectedStoreId) return <Navigate to="/select-store" replace />;
  return <Navigate to="/dashboard" replace />;
}

export default App;



