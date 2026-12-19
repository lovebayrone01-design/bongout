import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { LockScreen } from './components/auth/LockScreen';
import { LoginScreen } from './components/auth/LoginScreen';
import { AppShell } from './components/layout/AppShell';
import { OfflineIndicator } from './components/pwa/OfflineIndicator';
import { SplashScreen } from './components/splash/SplashScreen';
import { AuthProvider, useAuth } from './context/AuthContext';
import { useInactivityLock } from './hooks/useInactivityLock';
import { initSyncEngine } from './lib/sync-engine';
import type { AppRoute } from './types/app';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const ExpensesPage = lazy(() =>
  import('./pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage })),
);
const StocksPage = lazy(() =>
  import('./pages/StocksPage').then((m) => ({ default: m.StocksPage })),
);
const SuppliersPurchasesPage = lazy(() =>
  import('./pages/SuppliersPurchasesPage').then((m) => ({ default: m.SuppliersPurchasesPage })),
);
const RecipesPage = lazy(() =>
  import('./pages/RecipesPage').then((m) => ({ default: m.RecipesPage })),
);
const OrdersPage = lazy(() =>
  import('./pages/OrdersPage').then((m) => ({ default: m.OrdersPage })),
);
const CashRegisterPage = lazy(() =>
  import('./pages/CashRegisterPage').then((m) => ({ default: m.CashRegisterPage })),
);
const EmployeesPage = lazy(() =>
  import('./pages/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const ProfitabilityPage = lazy(() =>
  import('./pages/ProfitabilityPage').then((m) => ({ default: m.ProfitabilityPage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const BackupPage = lazy(() =>
  import('./pages/BackupPage').then((m) => ({ default: m.BackupPage })),
);
const UsersPage = lazy(() =>
  import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })),
);
const RolesPage = lazy(() =>
  import('./pages/RolesPage').then((m) => ({ default: m.RolesPage })),
);
const SecurityAuditPage = lazy(() =>
  import('./pages/SecurityAuditPage').then((m) => ({ default: m.SecurityAuditPage })),
);
const ModulesOverviewPage = lazy(() =>
  import('./pages/ModulesOverviewPage').then((m) => ({ default: m.ModulesOverviewPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const PageLoader: React.FC = () => (
  <div className="flex min-h-[260px] items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#C9A24B]/30 border-t-[#C9A24B]" />
  </div>
);

function RestaurantRougeApp() {
  const { user, config, checkInitialSession, hasPermission, lockSession } = useAuth();
  const [splashFinished, setSplashFinished] = useState(false);
  const [currentRoute, setCurrentRoute] = useState<AppRoute>('dashboard');

  useEffect(() => {
    initSyncEngine();
  }, []);

  // Auto-lock after configured inactivity period
  useInactivityLock(
    Boolean(user && !user.isLocked && splashFinished),
    config.inactivityLockMinutes,
    () => {
      void lockSession();
    },
  );

  const handleSplashComplete = useCallback(() => {
    setSplashFinished(true);
  }, []);

  if (!splashFinished) {
    return (
      <SplashScreen
        onComplete={handleSplashComplete}
        onPreloadTasks={checkInitialSession}
      />
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen />
        <OfflineIndicator />
      </>
    );
  }

  const canViewReports = ['finance.view', 'expenses.view', 'orders.view', 'stock.view', 'cash.view'].some((p) =>
    hasPermission(p),
  );

  const renderPage = () => {
    switch (currentRoute) {
      case 'expenses':
        return hasPermission('expenses.view') ? (
          <ExpensesPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'stocks':
        return hasPermission('stock.view') ? (
          <StocksPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'suppliers':
        return hasPermission('suppliers.view') ? (
          <SuppliersPurchasesPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'recipes':
        return hasPermission('recipes.view') ? (
          <RecipesPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'orders':
        return hasPermission('orders.view') ? (
          <OrdersPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'cash':
        return hasPermission('cash.view') ? (
          <CashRegisterPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'employees':
        return hasPermission('employees.view') ? (
          <EmployeesPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'analytics':
        return hasPermission('finance.view') ? (
          <ProfitabilityPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'reports':
        return canViewReports ? (
          <ReportsPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'backups':
        return hasPermission('backup.export') ? (
          <BackupPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'users':
        return hasPermission('users.manage') ? (
          <UsersPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'roles':
        return hasPermission('roles.manage') ? (
          <RolesPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'security':
        return hasPermission('audit.view') ? (
          <SecurityAuditPage />
        ) : (
          <DashboardPage onNavigate={setCurrentRoute} />
        );
      case 'modules':
        return <ModulesOverviewPage />;
      case 'settings':
        return <SettingsPage />;
      case 'dashboard':
      default:
        return <DashboardPage onNavigate={setCurrentRoute} />;
    }
  };

  return (
    <>
      <AppShell currentRoute={currentRoute} onNavigate={setCurrentRoute}>
        <Suspense fallback={<PageLoader />}>{renderPage()}</Suspense>
      </AppShell>
      <LockScreen />
      <OfflineIndicator />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <RestaurantRougeApp />
    </AuthProvider>
  );
}
