import React, { useMemo, useState } from 'react';
import {
  BadgeDollarSign,
  BarChart3,
  ChefHat,
  Database,
  FileBarChart2,
  HardDriveDownload,
  LayoutDashboard,
  Lock,
  LogOut,
  MoreHorizontal,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Truck,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BRAND_LOGO_URL } from '../../lib/format';
import type { AppRoute } from '../../types/app';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

interface NavItem {
  id: AppRoute;
  label: string;
  shortLabel: string;
  group: 'ops' | 'admin';
  icon: React.FC<{ className?: string }>;
  requiredPermission?: string;
  anyPermissions?: string[];
}

const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Tableau de bord', shortLabel: 'Accueil', group: 'ops', icon: LayoutDashboard },
  { id: 'orders', label: 'Ventes & Commandes', shortLabel: 'Ventes', group: 'ops', icon: ShoppingBag, requiredPermission: 'orders.view' },
  { id: 'cash', label: 'Caisse', shortLabel: 'Caisse', group: 'ops', icon: Wallet, requiredPermission: 'cash.view' },
  { id: 'recipes', label: 'Mes Recettes', shortLabel: 'Recettes', group: 'ops', icon: ChefHat, requiredPermission: 'recipes.view' },
  { id: 'stocks', label: 'Stocks', shortLabel: 'Stocks', group: 'ops', icon: Package, requiredPermission: 'stock.view' },
  { id: 'suppliers', label: 'Fournisseurs & Achats', shortLabel: 'Achats', group: 'ops', icon: Truck, requiredPermission: 'suppliers.view' },
  { id: 'expenses', label: 'Finances & Dépenses', shortLabel: 'Dépenses', group: 'ops', icon: Receipt, requiredPermission: 'expenses.view' },
  { id: 'analytics', label: 'Rentabilité', shortLabel: 'Marges', group: 'ops', icon: BarChart3, requiredPermission: 'finance.view' },
  { id: 'reports', label: 'Centre de rapports', shortLabel: 'Rapports', group: 'ops', icon: FileBarChart2, anyPermissions: ['finance.view', 'expenses.view', 'orders.view', 'stock.view', 'cash.view'] },
  { id: 'employees', label: 'Employés & Salaires', shortLabel: 'Équipe', group: 'ops', icon: BadgeDollarSign, requiredPermission: 'employees.view' },
  { id: 'users', label: 'Utilisateurs', shortLabel: 'Comptes', group: 'admin', icon: Users, requiredPermission: 'users.manage' },
  { id: 'roles', label: 'Rôles & Permissions', shortLabel: 'Rôles', group: 'admin', icon: UserCog, requiredPermission: 'roles.manage' },
  { id: 'security', label: 'Sécurité & Audit', shortLabel: 'Audit', group: 'admin', icon: ShieldCheck, requiredPermission: 'audit.view' },
  { id: 'backups', label: 'Sauvegardes', shortLabel: 'Backup', group: 'admin', icon: HardDriveDownload, requiredPermission: 'backup.export' },
  { id: 'modules', label: 'Modules & Base', shortLabel: 'Modules', group: 'admin', icon: Database },
  { id: 'settings', label: 'Paramètres', shortLabel: 'Réglages', group: 'admin', icon: Settings },
];

interface AppShellProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ currentRoute, onNavigate, children }) => {
  const { user, hasPermission, lockSession, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNavItems = useMemo(
    () =>
      ALL_NAV_ITEMS.filter((item) => {
        if (item.requiredPermission && !hasPermission(item.requiredPermission)) return false;
        if (item.anyPermissions && !item.anyPermissions.some((p) => hasPermission(p))) return false;
        return true;
      }),
    [hasPermission],
  );

  const opsItems = useMemo(() => visibleNavItems.filter((i) => i.group === 'ops'), [visibleNavItems]);
  const adminItems = useMemo(() => visibleNavItems.filter((i) => i.group === 'admin'), [visibleNavItems]);

  const activeItem =
    visibleNavItems.find((i) => i.id === currentRoute) ?? visibleNavItems[0];

  const primaryMobileItems = visibleNavItems.slice(0, 4);
  const hasMoreMobile = visibleNavItems.length > 4;

  const handleMobileSelect = (id: AppRoute) => {
    onNavigate(id);
    setMobileMenuOpen(false);
  };

  const renderDesktopGroup = (title: string, items: NavItem[]) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1">
        <p className="hidden px-3 pb-1 text-[10px] font-medium uppercase tracking-wider text-[#71717A] lg:block">
          {title}
        </p>
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = currentRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              title={item.label}
              className={`group flex min-h-[42px] w-full items-center justify-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors lg:justify-start ${
                isActive
                  ? 'bg-[#C81E2B]/14 text-white'
                  : 'text-[#A1A1AA] hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-[#E2C275]' : 'text-[#71717A] group-hover:text-[#D4D4D8]'
                }`}
              />
              <span className="hidden truncate whitespace-nowrap lg:inline">{item.label}</span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#070709] text-[#F5F5F7]">
      {/* Desktop Sidebar (>= lg) & Tablet Icon Rail (md to lg) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden border-r border-white/8 bg-[#0B0B0F] md:flex md:w-[76px] md:flex-col lg:w-[264px]">
        {/* Brand Block */}
        <div className="flex h-20 items-center justify-center border-b border-white/8 px-3 lg:justify-start lg:gap-3 lg:px-5">
          <img
            src={BRAND_LOGO_URL}
            alt="RESTAURANT ROUGE"
            referrerPolicy="no-referrer"
            className="h-11 w-11 shrink-0 object-contain"
          />
          <div className="hidden min-w-0 lg:block">
            <p className="font-display truncate text-base font-semibold tracking-wide text-white">
              RESTAURANT ROUGE
            </p>
            <p className="truncate text-[11px] text-[#E2C275]">
              FCFA (XOF) · Africa/Lome
            </p>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4 lg:px-3.5" aria-label="Navigation principale">
          {renderDesktopGroup('Opérations', opsItems)}
          {renderDesktopGroup('Administration', adminItems)}
        </nav>

        {/* Bottom User Controls */}
        <div className="border-t border-white/8 p-3 lg:p-4">
          <div className="mb-3 hidden lg:block">
            <p className="truncate text-sm font-medium text-white">{user?.fullName}</p>
            <p className="truncate text-xs text-[#E2C275]">{user?.roleName}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => void lockSession()}
              title="Verrouiller la session"
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs font-medium text-[#D4D4D8] transition-colors hover:bg-white/8 hover:text-white lg:justify-start"
            >
              <Lock className="h-3.5 w-3.5 shrink-0 text-[#C9A24B]" />
              <span className="hidden lg:inline">Verrouiller</span>
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              title="Se déconnecter"
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-[#A1A1AA] transition-colors hover:bg-[#C81E2B]/15 hover:text-[#FCA5A5] lg:justify-start"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden lg:inline">Déconnexion</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col md:pl-[76px] lg:pl-[264px]">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-white/8 bg-[#070709]/90 px-4 backdrop-blur-md md:h-16 md:px-6 lg:px-8 print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={BRAND_LOGO_URL}
              alt="RESTAURANT ROUGE"
              referrerPolicy="no-referrer"
              className="h-8 w-8 shrink-0 object-contain md:hidden"
            />
            <span className="truncate whitespace-nowrap text-sm font-semibold text-white md:text-base">
              {activeItem?.label ?? 'Tableau de bord'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => void lockSession()}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#E2C275] transition-colors hover:bg-white/10 md:hidden"
              aria-label="Verrouiller la session"
            >
              <Lock className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#A1A1AA] transition-colors hover:text-[#FCA5A5] md:hidden"
              aria-label="Déconnexion"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 pb-24 pt-6 md:px-6 md:pb-10 lg:px-8 lg:pt-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Thumb Navigation (< md) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex h-16 items-center justify-around border-t border-white/10 bg-[#0B0B0F]/95 px-2 backdrop-blur-md md:hidden print:hidden"
        aria-label="Navigation mobile"
      >
        {primaryMobileItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleMobileSelect(item.id)}
              className={`flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                isActive ? 'text-[#E2C275]' : 'text-[#A1A1AA]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="max-w-[64px] truncate">{item.shortLabel}</span>
            </button>
          );
        })}
        {hasMoreMobile && (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex min-h-[44px] min-w-[52px] flex-col items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              mobileMenuOpen || !primaryMobileItems.some((i) => i.id === currentRoute)
                ? 'text-[#E2C275]'
                : 'text-[#A1A1AA]'
            }`}
          >
            <MoreHorizontal className="h-4 w-4 shrink-0" />
            <span>Plus</span>
          </button>
        )}
      </nav>

      {/* Mobile Full Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/75 backdrop-blur-sm md:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[82vh] w-full overflow-y-auto rounded-t-2xl border-t border-white/12 bg-[#0E0E12] p-5">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <div>
                <p className="font-display text-lg font-semibold text-white">{user?.fullName}</p>
                <p className="text-xs text-[#E2C275]">{user?.roleName}</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/8"
                aria-label="Fermer le menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleMobileSelect(item.id)}
                    className={`flex min-h-[48px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium ${
                      isActive
                        ? 'border-[#C9A24B]/40 bg-[#C81E2B]/14 text-white'
                        : 'border-white/8 bg-[#070709] text-[#D4D4D8]'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#E2C275]' : 'text-[#A1A1AA]'}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
