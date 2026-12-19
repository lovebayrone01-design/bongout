import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Lock,
  Package,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Truck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import {
  formatDateTimeLome,
  formatXOF,
  translateAuditAction,
} from '../lib/format';
import type { AppRoute, DashboardSummary } from '../types/app';

interface DashboardPageProps {
  onNavigate: (route: AppRoute) => void;
}

const PERIOD_OPTIONS = [
  { key: 'today', label: 'Aujourd’hui' },
  { key: 'week', label: 'Semaine' },
  { key: 'month', label: 'Mois' },
  { key: 'year', label: 'Année' },
  { key: 'all', label: 'Tout' },
] as const;

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { user, config, hasPermission } = useAuth();
  const [period, setPeriod] = useState<string>('month');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<DashboardSummary>(
        `/api/dashboard/summary?period=${encodeURIComponent(period)}`,
      );
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement du tableau de bord.');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const canViewFinance = summary?.canViewFinance ?? hasPermission('finance.view');
  const fin = summary?.finance;

  return (
    <div className="animate-rr-fade space-y-8">
      {/* Header Welcome */}
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">
            {config.restaurantName} · {config.timezone}
          </p>
          <h1 className="font-display mt-1.5 text-balance text-3xl font-semibold tracking-tight text-white">
            Bonjour, {user?.fullName}
          </h1>
          <p className="mt-1.5 text-sm text-[#A1A1AA]">
            Rôle actif : {user?.roleName} · Devise {config.currencySymbol} ({config.currencyCode})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-white/10 bg-[#0E0E12] p-1">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriod(opt.key)}
                className={`min-h-[34px] rounded-md px-3 text-xs font-medium transition-colors ${
                  period === opt.key
                    ? 'bg-[#C81E2B] text-white'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void loadSummary()}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] transition-colors hover:bg-white/8"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Actualiser</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]"
        >
          {error}
        </div>
      )}

      {/* Primary Financial Slots */}
      <section aria-labelledby="finance-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 id="finance-heading" className="text-sm font-semibold text-white">
            Synthèse financière & rentabilité réelle
          </h2>
          <span className="text-xs text-[#71717A]">
            Bénéfice = CA − COGS consommé − Charges d’exploitation (hors règlements fournisseurs)
          </span>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-32 animate-pulse rounded-xl border border-white/8 bg-[#0E0E12]"
              />
            ))}
          </div>
        ) : !canViewFinance ? (
          <div className="flex flex-col items-start gap-2 rounded-xl border border-white/8 bg-[#0E0E12] p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#C9A24B]" />
              <div>
                <p className="text-sm font-medium text-white">Données financières protégées</p>
                <p className="mt-0.5 text-xs text-[#A1A1AA]">
                  Le chiffre d’affaires, les dépenses et le bénéfice sont réservés aux rôles autorisés.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              title="Chiffre d’affaires"
              icon={Wallet}
              value={formatXOF(fin?.revenueXof ?? 0)}
              subtitle={`Encaissé : ${formatXOF(fin?.collectedPaymentsXof ?? 0)}`}
            />
            <MetricCard
              title="Dépenses d’exploitation"
              icon={Receipt}
              value={formatXOF(fin?.expensesXof ?? 0)}
              subtitle={`COGS ingrédients : ${formatXOF(fin?.cogsConsumedXof ?? 0)}`}
            />
            <MetricCard
              title="Bénéfice net estimé"
              icon={TrendingUp}
              value={formatXOF(fin?.netProfitXof ?? fin?.profitXof ?? 0)}
              subtitle={`Marge brute : ${formatXOF(fin?.grossProfitXof ?? 0)}`}
              highlight
            />
            <MetricCard
              title="Créances / Dettes fourn."
              icon={Truck}
              value={formatXOF(summary?.supplierDebtXof ?? 0)}
              subtitle={`Créances clients : ${formatXOF(fin?.receivablesXof ?? 0)}`}
            />
          </div>
        )}
      </section>

      {/* Operational Slots */}
      <section aria-labelledby="ops-heading">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="ops-heading" className="text-sm font-semibold text-white">
            Exploitation, Caisse & Stocks
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            title="Commandes"
            icon={ShoppingBag}
            value={
              loading
                ? '…'
                : summary?.canViewOrders
                  ? String(summary.ordersCount ?? 0)
                  : 'Restreint'
            }
            subtitle={
              summary?.canViewOrders
                ? `${summary.salesCount ?? 0} servies sur la période`
                : 'Accès non accordé à ce rôle'
            }
          />
          <MetricCard
            title="Valeur du stock"
            icon={Package}
            value={
              loading
                ? '…'
                : summary?.canViewStock
                  ? formatXOF(summary.stockValueXof ?? 0)
                  : `${summary?.productsCount ?? 0} réf.`
            }
            subtitle={`${summary?.productsCount ?? 0} produits actifs`}
          />
          <MetricCard
            title="Alertes stock"
            icon={AlertTriangle}
            value={
              loading
                ? '…'
                : summary?.canViewStock
                  ? String(summary.lowStockAlertsCount ?? 0)
                  : 'Restreint'
            }
            subtitle={
              summary?.canViewStock
                ? `${summary.expiredProductsCount ?? 0} produit(s) expiré(s)`
                : 'Accès non accordé à ce rôle'
            }
          />
          <MetricCard
            title="Caisse en cours"
            icon={Wallet}
            value={
              loading
                ? '…'
                : !summary?.canViewCash
                  ? 'Restreint'
                  : summary.openCashSession
                    ? formatXOF(summary.openCashSession.theoreticalPhysicalCashXof)
                    : 'Fermée'
            }
            subtitle={
              summary?.openCashSession
                ? `Électronique : ${formatXOF(summary.openCashSession.electronicSalesXof)}`
                : 'Aucune session ouverte'
            }
          />
        </div>
      </section>

      {/* Recent Activities + Quick Phase 2 Shortcuts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6 lg:col-span-8">
          <div className="mb-5 flex items-center justify-between gap-4 border-b border-white/8 pb-4">
            <div className="flex items-center gap-2.5">
              <Clock className="h-4 w-4 text-[#C9A24B]" />
              <h2 className="text-sm font-semibold text-white">Activités récentes</h2>
            </div>
            {hasPermission('audit.view') && (
              <button
                type="button"
                onClick={() => onNavigate('security')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E2C275] hover:text-white"
              >
                <span>Voir tout</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {loading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-white/5" />
              ))}
            </div>
          ) : !summary?.recentActivities || summary.recentActivities.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#D4D4D8]">Aucune activité enregistrée pour l’instant.</p>
              <p className="mt-1 text-xs text-[#71717A]">
                Les connexions, actions sensibles et opérations métier apparaîtront ici.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/6">
              {summary.recentActivities.map((activity) => (
                <div
                  key={activity.id}
                  className="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#F5F5F7]">
                      {translateAuditAction(activity.action)}
                    </p>
                    <p className="truncate text-xs text-[#A1A1AA]">
                      {activity.actorLabel} · {activity.entityType}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-xs">
                    <span
                      className={
                        activity.severity === 'CRITICAL'
                          ? 'text-[#FCA5A5]'
                          : activity.severity === 'WARNING'
                            ? 'text-[#E2C275]'
                            : 'text-[#A1A1AA]'
                      }
                    >
                      {activity.severity === 'CRITICAL'
                        ? 'Critique'
                        : activity.severity === 'WARNING'
                          ? 'Attention'
                          : 'Information'}
                    </span>
                    <span className="font-mono font-tabular text-[#71717A]">
                      {formatDateTimeLome(activity.createdAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Operational Shortcuts */}
        <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6 lg:col-span-4">
          <h2 className="mb-4 border-b border-white/8 pb-4 text-sm font-semibold text-white">
            Accès rapide
          </h2>
          <div className="space-y-2.5">
            {hasPermission('orders.view') && (
              <ShortcutRow
                title="Ventes & Commandes"
                description="Prendre une commande et éditer le ticket"
                onClick={() => onNavigate('orders')}
              />
            )}
            {hasPermission('cash.view') && (
              <ShortcutRow
                title="Caisse"
                description="Ouvrir, contrôler espèces et clôturer"
                onClick={() => onNavigate('cash')}
              />
            )}
            {hasPermission('stock.view') && (
              <ShortcutRow
                title="Gestion des stocks"
                description="Alertes, inventaires et mouvements tracés"
                onClick={() => onNavigate('stocks')}
              />
            )}
            {hasPermission('expenses.view') && (
              <ShortcutRow
                title="Finances & Dépenses"
                description="Charges, justificatifs et exports PDF/Excel"
                onClick={() => onNavigate('expenses')}
              />
            )}
            {hasPermission('suppliers.view') && (
              <ShortcutRow
                title="Fournisseurs & Achats"
                description="Commandes, réceptions et suivi des dettes"
                onClick={() => onNavigate('suppliers')}
              />
            )}
            {hasPermission('recipes.view') && (
              <ShortcutRow
                title="Recettes culinaires"
                description="Fiches techniques et calcul de marges"
                onClick={() => onNavigate('recipes')}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

interface MetricCardProps {
  title: string;
  value: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
  highlight?: boolean;
}

const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  highlight = false,
}) => (
  <article
    className={`rounded-xl border p-5 transition-colors ${
      highlight
        ? 'border-[#C9A24B]/30 bg-[#12100C]'
        : 'border-white/8 bg-[#0E0E12]'
    }`}
  >
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-xs font-medium text-[#A1A1AA]">{title}</h3>
      <Icon className={`h-4 w-4 shrink-0 ${highlight ? 'text-[#E2C275]' : 'text-[#71717A]'}`} />
    </div>
    <p className="font-mono font-tabular mt-3 text-2xl font-semibold tracking-tight text-white">
      {value}
    </p>
    <p className="mt-1.5 text-xs text-[#71717A]">{subtitle}</p>
  </article>
);

const ShortcutRow: React.FC<{
  title: string;
  description: string;
  onClick: () => void;
}> = ({ title, description, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="group flex w-full items-center justify-between gap-3 rounded-lg border border-white/6 bg-white/[0.02] px-4 py-3 text-left transition-colors hover:border-[#C9A24B]/35 hover:bg-white/[0.05]"
  >
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-white">{title}</p>
      <p className="truncate text-xs text-[#A1A1AA]">{description}</p>
    </div>
    <ArrowRight className="h-4 w-4 shrink-0 text-[#71717A] transition-transform group-hover:translate-x-0.5 group-hover:text-[#E2C275]" />
  </button>
);
