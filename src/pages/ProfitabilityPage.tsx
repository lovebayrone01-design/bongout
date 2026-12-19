import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatXOF } from '../lib/format';
import type { ProfitabilityResponse } from '../types/app';

export const ProfitabilityPage: React.FC = () => {
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'year' | 'all'>('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [category, setCategory] = useState('');
  const [rankingTab, setRankingTab] = useState<'best' | 'most' | 'least' | 'catalog'>('best');
  const [data, setData] = useState<ProfitabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ period });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (category) qs.set('category', category);
      const res = await apiFetch<ProfitabilityResponse>(`/api/analytics/profitability?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger la rentabilité.');
    } finally {
      setLoading(false);
    }
  }, [period, from, to, category]);

  useEffect(() => {
    void load();
  }, [load]);

  const tooltipStyle = {
    backgroundColor: '#121216',
    border: '1px solid rgba(201,162,75,0.35)',
    borderRadius: '8px',
    color: '#F5F5F7',
    fontSize: '12px',
  };

  const activeRows =
    rankingTab === 'best'
      ? (data?.bestSelling ?? [])
      : rankingTab === 'most'
        ? (data?.mostProfitable ?? [])
        : (data?.leastProfitable ?? []);

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Performance financière & Marges · FCFA</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Analyse de rentabilité
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Distinction stricte entre ventes réalisées, encaissements reçus, coût matières (COGS) et bénéfice net.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['day', 'week', 'month', 'year', 'all'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setPeriod(p);
                setFrom('');
                setTo('');
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                period === p
                  ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                  : 'border-white/10 bg-[#0E0E12] text-white/65 hover:text-white'
              }`}
            >
              {p === 'day' ? 'Jour' : p === 'week' ? 'Semaine' : p === 'month' ? 'Mois' : p === 'year' ? 'Année' : 'Tout'}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-white/10 bg-[#0E0E12] p-2 text-[#E2C275]"
            aria-label="Actualiser"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#0E0E12] p-4 sm:grid-cols-3">
        <label className="text-[11px] text-white/60">
          <span>Du</span>
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
          />
        </label>
        <label className="text-[11px] text-white/60">
          <span>Au</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
          />
        </label>
        <label className="text-[11px] text-white/60">
          <span>Catégorie d’articles</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
          >
            <option value="">Toutes les catégories</option>
            {(data?.categories ?? []).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      {data && (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-4">
            <p className="text-[10px] uppercase tracking-wider text-white/50">Ventes (CA réalisé)</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-white">
              {formatXOF(data.summary.revenueXof)}
            </p>
            <p className="mt-0.5 text-[11px] text-white/50">{data.summary.ordersCount} commande(s)</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-4">
            <p className="text-[10px] uppercase tracking-wider text-white/50">Encaissements confirmés</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-300">
              {formatXOF(data.summary.collectedPaymentsXof)}
            </p>
            <p className="mt-0.5 text-[11px] text-white/50">
              Reste à encaisser : {formatXOF(data.summary.receivablesXof)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-4">
            <p className="text-[10px] uppercase tracking-wider text-white/50">COGS + Dépenses op.</p>
            <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#FF8A92]">
              {formatXOF(data.summary.cogsConsumedXof + data.summary.operatingExpensesXof)}
            </p>
            <p className="mt-0.5 text-[11px] text-white/50">
              COGS : {formatXOF(data.summary.cogsConsumedXof)} · Charges : {formatXOF(data.summary.operatingExpensesXof)}
            </p>
          </div>
          <div className="rounded-xl border border-[#C9A24B]/35 bg-[#12100B] p-4">
            <p className="text-[10px] uppercase tracking-wider text-[#E2C275]">Bénéfice net estimé</p>
            <p
              className={`mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold tabular-nums ${
                data.summary.netProfitXof >= 0 ? 'text-emerald-300' : 'text-[#FF8A92]'
              }`}
            >
              {data.summary.netProfitXof >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
              {formatXOF(data.summary.netProfitXof)}
            </p>
            <p className="mt-0.5 text-[11px] text-white/60">
              Marge brute : {data.summary.grossMarginPercent}% · Nette : {data.summary.netMarginPercent}%
            </p>
          </div>
        </section>
      )}

      {/* Evolution Bar Chart */}
      <section className="rounded-xl border border-white/10 bg-[#0E0E12] p-4 sm:p-5">
        <h2 className="mb-3 font-serif text-lg text-[#E2C275]">Évolution ventes, COGS et dépenses d’exploitation</h2>
        <div className="h-72 w-full min-w-0">
          {!data || data.evolution.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-white/50">
              Aucune vente ou dépense enregistrée sur cette période.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.evolution}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
                <XAxis dataKey="label" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
                <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} width={70} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown) => formatXOF(Number(v ?? 0))} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="revenue" name="Ventes" fill="#C9A24B" radius={[4, 4, 0, 0]} />
                <Bar dataKey="cogs" name="Coût matières (COGS)" fill="#E05A64" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name="Dépenses op." fill="#C81E2B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Dynamic Rankings */}
      <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0E0E12]">
        <div className="flex flex-wrap gap-2 border-b border-white/10 px-4 py-3">
          {([
            { id: 'best', label: 'Les plus vendus' },
            { id: 'most', label: 'Les plus rentables' },
            { id: 'least', label: 'Les moins rentables' },
            { id: 'catalog', label: 'Marges fiches recettes' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setRankingTab(t.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                rankingTab === t.id
                  ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                  : 'border-white/10 bg-[#070709] text-white/65 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          {rankingTab === 'catalog' ? (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
                <tr>
                  <th className="px-4 py-3">Plat / Recette</th>
                  <th className="px-4 py-3 text-right">Coût / portion</th>
                  <th className="px-4 py-3 text-right">Prix de vente</th>
                  <th className="px-4 py-3 text-right">Marge brute</th>
                  <th className="px-4 py-3 text-right">% Marge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(data?.recipeMargins ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-white/50">
                      Aucune fiche recette enregistrée.
                    </td>
                  </tr>
                ) : (
                  (data?.recipeMargins ?? []).map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-medium text-white">{r.name}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white/75">
                        {formatXOF(r.costPerPortionXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white">
                        {formatXOF(r.salePriceXof)}
                      </td>
                      <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${r.profitMarginXof >= 0 ? 'text-emerald-300' : 'text-[#FF8A92]'}`}>
                        {formatXOF(r.profitMarginXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#E2C275]">
                        {r.marginPercent.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
                <tr>
                  <th className="px-4 py-3">Article</th>
                  <th className="px-4 py-3">Catégorie</th>
                  <th className="px-4 py-3 text-right">Qté vendue</th>
                  <th className="px-4 py-3 text-right">CA généré</th>
                  <th className="px-4 py-3 text-right">Coût estimé</th>
                  <th className="px-4 py-3 text-right">Marge</th>
                  <th className="px-4 py-3 text-right">% Marge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {activeRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-white/50">
                      Aucune vente d’article enregistrée sur cette période.
                    </td>
                  </tr>
                ) : (
                  activeRows.map((row) => (
                    <tr key={row.key} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-medium text-white">{row.name}</td>
                      <td className="px-4 py-3 text-white/60">{row.category}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white/85">{row.quantitySold}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white">{formatXOF(row.revenueXof)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white/70">{formatXOF(row.costXof)}</td>
                      <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${row.marginXof >= 0 ? 'text-emerald-300' : 'text-[#FF8A92]'}`}>
                        {formatXOF(row.marginXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#E2C275]">
                        {row.marginPercent.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
};
