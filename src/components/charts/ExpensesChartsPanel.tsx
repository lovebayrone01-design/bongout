import React, { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, GitCompareArrows, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatXOF } from '../../lib/format';
import type { ExpenseAnalyticsResponse } from '../../types/app';

const CHART_COLORS = [
  '#C81E2B',
  '#C9A24B',
  '#E05A64',
  '#9A7B35',
  '#4B9CD3',
  '#56B881',
  '#D9822B',
  '#A56CC1',
  '#8B95A5',
  '#E2C275',
  '#6E141C',
  '#3A7D6D',
];

interface ExpensesChartsPanelProps {
  refreshSignal?: number;
  title?: string;
}

export const ExpensesChartsPanel: React.FC<ExpensesChartsPanelProps> = ({
  refreshSignal = 0,
  title = 'Analyse graphique des dépenses',
}) => {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'annual'>('monthly');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareFrom, setCompareFrom] = useState('');
  const [compareTo, setCompareTo] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [chartType, setChartType] = useState<'area' | 'bar' | 'pie'>('area');
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set());
  const [data, setData] = useState<ExpenseAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ period });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (categoryId) qs.set('categoryId', categoryId);
      if (compareEnabled && compareFrom && compareTo) {
        qs.set('compareFrom', compareFrom);
        qs.set('compareTo', compareTo);
      }
      const res = await apiFetch<ExpenseAnalyticsResponse>(`/api/analytics/expenses?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger les graphiques.');
    } finally {
      setLoading(false);
    }
  }, [period, from, to, categoryId, compareEnabled, compareFrom, compareTo]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, refreshSignal]);

  useEffect(() => {
    const onSynced = () => void loadAnalytics();
    window.addEventListener('rr:data-synced', onSynced);
    return () => window.removeEventListener('rr:data-synced', onSynced);
  }, [loadAnalytics]);

  const toggleLegendSeries = (key: string) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const tooltipStyle = {
    backgroundColor: '#121216',
    border: '1px solid rgba(201,162,75,0.35)',
    borderRadius: '8px',
    color: '#F5F5F7',
    fontSize: '12px',
  };

  return (
    <section className="rounded-xl border border-white/10 bg-[#0E0E12] p-4 sm:p-5">
      <div className="flex flex-col gap-3 border-b border-white/10 pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="font-serif text-lg text-[#E2C275]">{title}</h3>
          <p className="text-xs text-white/55">
            Données réelles en FCFA (hors règlements d’achats réceptionnés pour éviter le double comptage).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['daily', 'weekly', 'monthly', 'annual'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setPeriod(p);
                setFrom('');
                setTo('');
              }}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                period === p
                  ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                  : 'border-white/10 bg-[#141419] text-white/70 hover:text-white'
              }`}
            >
              {p === 'daily' ? 'Jour' : p === 'weekly' ? 'Semaine' : p === 'monthly' ? 'Mois' : 'Année'}
            </button>
          ))}

          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="rounded-lg border border-white/10 bg-[#141419] p-1.5 text-white/70 hover:text-white"
            title="Actualiser"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-[11px] text-white/60">
          <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> Du</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#070709] px-2.5 py-1.5 text-xs text-white focus:border-[#C9A24B] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-white/60">
          <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> Au</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#070709] px-2.5 py-1.5 text-xs text-white focus:border-[#C9A24B] focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-white/60">
          <span>Catégorie</span>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#070709] px-2.5 py-1.5 text-xs text-white focus:border-[#C9A24B] focus:outline-none"
          >
            <option value="">Toutes les catégories</option>
            {(data?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1 text-[11px] text-white/60">
          <span>Type de graphique</span>
          <div className="grid grid-cols-3 gap-1">
            {([
              { id: 'area', label: 'Courbe' },
              { id: 'bar', label: 'Barres' },
              { id: 'pie', label: 'Secteurs' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setChartType(t.id)}
                className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                  chartType === t.id
                    ? 'border-[#C81E2B] bg-[#C81E2B]/20 text-white'
                    : 'border-white/10 bg-[#070709] text-white/60 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => setCompareEnabled((v) => !v)}
            className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              compareEnabled
                ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                : 'border-white/10 bg-[#070709] text-white/70 hover:text-white'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            Comparer périodes
          </button>
        </div>
      </div>

      {compareEnabled && (
        <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-[#C9A24B]/25 bg-[#12100B] p-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-[11px] text-[#E2C275]">
            <span>Période B — Du</span>
            <input
              type="date"
              value={compareFrom}
              onChange={(e) => setCompareFrom(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#070709] px-2.5 py-1.5 text-xs text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-[#E2C275]">
            <span>Période B — Au</span>
            <input
              type="date"
              value={compareTo}
              onChange={(e) => setCompareTo(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#070709] px-2.5 py-1.5 text-xs text-white"
            />
          </label>
          {data?.comparison && (
            <>
              <div className="flex flex-col justify-center">
                <span className="text-[10px] uppercase tracking-wider text-white/50">Période B (Dépenses)</span>
                <span className="font-mono text-sm font-semibold tabular-nums text-white">
                  {formatXOF(data.comparison.periodB.expenses)}
                </span>
              </div>
              <div className="flex flex-col justify-center">
                <span className="text-[10px] uppercase tracking-wider text-white/50">Écart (A − B)</span>
                <span
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    data.comparison.expenseDeltaXof > 0 ? 'text-[#FF8A92]' : 'text-emerald-300'
                  }`}
                >
                  {data.comparison.expenseDeltaXof >= 0 ? '+' : ''}
                  {formatXOF(data.comparison.expenseDeltaXof)}
                  {data.comparison.expenseDeltaPercent !== null
                    ? ` (${data.comparison.expenseDeltaPercent >= 0 ? '+' : ''}${data.comparison.expenseDeltaPercent}%)`
                    : ''}
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/10 px-3 py-2 text-xs text-[#FF8A92]">
          {error}
        </div>
      )}

      {/* Totals Strip */}
      {data && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-white/10 bg-[#070709] p-3">
            <p className="text-[10px] uppercase tracking-wider text-white/50">Dépenses période</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#FF8A92]">
              {formatXOF(data.totals.expensesXof)}
            </p>
          </div>
          {data.canViewRevenue && (
            <>
              <div className="rounded-lg border border-white/10 bg-[#070709] p-3">
                <p className="text-[10px] uppercase tracking-wider text-white/50">Revenus période</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-300">
                  {formatXOF(data.totals.revenueXof)}
                </p>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#070709] p-3">
                <p className="text-[10px] uppercase tracking-wider text-white/50">Solde Revenus − Dépenses</p>
                <p
                  className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                    data.totals.netXof >= 0 ? 'text-[#E2C275]' : 'text-[#FF8A92]'
                  }`}
                >
                  {formatXOF(data.totals.netXof)}
                </p>
              </div>
            </>
          )}
          <div className="rounded-lg border border-white/10 bg-[#070709] p-3">
            <p className="text-[10px] uppercase tracking-wider text-white/50">Opérations analysées</p>
            <p className="mt-1 font-mono text-base font-semibold tabular-nums text-white">
              {data.totals.expenseCount}
            </p>
          </div>
        </div>
      )}

      {/* Main Responsive Chart */}
      <div className="mt-5 h-72 w-full min-w-0 sm:h-80">
        {!data || (chartType === 'pie' ? data.byCategory.length === 0 : data.series.length === 0) ? (
          <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-white/10 text-center text-white/50">
            <p className="text-sm font-medium text-white/70">Aucune donnée réelle sur cette période</p>
            <p className="mt-1 text-xs">
              Enregistrez vos premières dépenses ou ventes pour alimenter automatiquement les graphiques.
            </p>
          </div>
        ) : chartType === 'area' ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="rrExpGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#C81E2B" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="#C81E2B" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="rrRevGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#C9A24B" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="#C9A24B" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
              <XAxis dataKey="label" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
              <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} width={70} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value: unknown) => formatXOF(Number(value ?? 0))}
              />
              <Legend
                onClick={(e) => typeof e.dataKey === 'string' && toggleLegendSeries(e.dataKey)}
                wrapperStyle={{ fontSize: '12px', cursor: 'pointer' }}
              />
              {!hiddenKeys.has('expenses') && (
                <Area
                  type="monotone"
                  dataKey="expenses"
                  name="Dépenses"
                  stroke="#C81E2B"
                  strokeWidth={2}
                  fill="url(#rrExpGrad)"
                />
              )}
              {data.canViewRevenue && !hiddenKeys.has('revenue') && (
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="Revenus"
                  stroke="#C9A24B"
                  strokeWidth={2}
                  fill="url(#rrRevGrad)"
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        ) : chartType === 'bar' ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
              <XAxis dataKey="label" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
              <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} width={70} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value: unknown) => formatXOF(Number(value ?? 0))}
              />
              <Legend
                onClick={(e) => typeof e.dataKey === 'string' && toggleLegendSeries(e.dataKey)}
                wrapperStyle={{ fontSize: '12px', cursor: 'pointer' }}
              />
              {!hiddenKeys.has('expenses') && (
                <Bar dataKey="expenses" name="Dépenses" fill="#C81E2B" radius={[4, 4, 0, 0]} />
              )}
              {data.canViewRevenue && !hiddenKeys.has('revenue') && (
                <Bar dataKey="revenue" name="Revenus" fill="#C9A24B" radius={[4, 4, 0, 0]} />
              )}
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data.byCategory}
                dataKey="amount"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={55}
                outerRadius={95}
                paddingAngle={2}
              >
                {data.byCategory.map((entry, idx) => (
                  <Cell key={entry.categoryId} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value: unknown) => formatXOF(Number(value ?? 0))}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
};
