import React, { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  History,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { exportReportPDF, exportToExcelCSV } from '../lib/exports';
import { formatDateTimeLome, formatXOF, todayIsoLome } from '../lib/format';
import type { GeneratedReportResponse } from '../types/app';

const REPORT_TYPES = [
  { id: 'journalier', label: 'Journalier', perms: ['finance.view', 'orders.view'] },
  { id: 'hebdomadaire', label: 'Hebdomadaire', perms: ['finance.view'] },
  { id: 'mensuel', label: 'Mensuel', perms: ['finance.view'] },
  { id: 'annuel', label: 'Annuel', perms: ['finance.view'] },
  { id: 'depenses', label: 'Dépenses', perms: ['expenses.view', 'finance.view'] },
  { id: 'revenus', label: 'Revenus & Encaissements', perms: ['finance.view', 'payments.view'] },
  { id: 'ventes', label: 'Ventes & Commandes', perms: ['orders.view', 'finance.view'] },
  { id: 'benefices', label: 'Bénéfices & Marges', perms: ['finance.view'] },
  { id: 'achats', label: 'Achats', perms: ['purchases.view', 'finance.view'] },
  { id: 'fournisseurs', label: 'Fournisseurs', perms: ['suppliers.view', 'finance.view'] },
  { id: 'stocks', label: 'Stocks & Alertes', perms: ['stock.view'] },
  { id: 'caisse', label: 'Caisse', perms: ['cash.view', 'finance.view'] },
  { id: 'employes', label: 'Personnel', perms: ['employees.view'] },
] as const;

interface HistoryEntry {
  id: string;
  actorLabel: string;
  detailsJson: Record<string, unknown> | null;
  createdAt: string;
}

export const ReportsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const allowedReports = REPORT_TYPES.filter((r) => r.perms.some((p) => hasPermission(p)));

  const [reportType, setReportType] = useState<string>(allowedReports[0]?.id ?? 'depenses');
  const [from, setFrom] = useState(() => `${todayIsoLome().slice(0, 7)}-01`);
  const [to, setTo] = useState(() => todayIsoLome());
  const [category, setCategory] = useState('');
  const [userId, setUserId] = useState('');
  const [operationType, setOperationType] = useState('');
  const [users, setUsers] = useState<Array<{ id: string; fullName: string; roleCode: string }>>([]);

  const [report, setReport] = useState<GeneratedReportResponse | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'preview' | 'history'>('preview');

  const loadMeta = useCallback(async () => {
    try {
      const [uRes, hRes] = await Promise.all([
        apiFetch<{ users: Array<{ id: string; fullName: string; roleCode: string }> }>('/api/reports/users'),
        apiFetch<{ history: HistoryEntry[] }>('/api/reports/history'),
      ]);
      setUsers(uRes.users);
      setHistory(hRes.history);
    } catch {
      // Optional metadata
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const generateReport = useCallback(async () => {
    if (!allowedReports.some((r) => r.id === reportType)) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: reportType, from, to });
      if (category.trim()) qs.set('category', category.trim());
      if (userId) qs.set('userId', userId);
      if (operationType.trim()) qs.set('operationType', operationType.trim());
      const res = await apiFetch<GeneratedReportResponse>(`/api/reports/generate?${qs.toString()}`);
      setReport(res);
      setTab('preview');
      void loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de générer le rapport.');
    } finally {
      setLoading(false);
    }
  }, [allowedReports, reportType, from, to, category, userId, operationType, loadMeta]);

  const handleExportCsv = () => {
    if (!report) return;
    exportToExcelCSV(
      `rapport-${report.type}-${report.to}.csv`,
      report.columns,
      report.rows,
    );
  };

  const handleExportPdf = () => {
    if (!report) return;
    exportReportPDF(report);
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end print:hidden">
        <div>
          <p className="text-xs text-[#E2C275]">Pilotage & Exports Officiels · FCFA</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Centre de rapports professionnels
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Exports PDF, Excel CSV et impression sécurisés. Les données médicales IMC ne sont jamais incluses.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab(tab === 'preview' ? 'history' : 'preview')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs font-medium text-[#E4E4E7] hover:bg-white/8"
          >
            <History className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>{tab === 'preview' ? 'Historique' : 'Aperçu rapport'}</span>
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={handleExportCsv}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs font-medium text-[#E4E4E7] hover:bg-white/8 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={handleExportPdf}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs font-medium text-[#E4E4E7] hover:bg-white/8 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={() => window.print()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs font-medium text-[#E4E4E7] hover:bg-white/8 disabled:opacity-40"
          >
            <Printer className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>Imprimer</span>
          </button>
        </div>
      </div>

      {/* Filters Panel */}
      <section className="rounded-xl border border-white/10 bg-[#0E0E12] p-4 sm:p-5 print:hidden">
        <div className="mb-4 flex flex-wrap gap-2">
          {allowedReports.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setReportType(r.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                reportType === r.id
                  ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                  : 'border-white/10 bg-[#070709] text-white/65 hover:text-white'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="text-[11px] text-white/60">
            <span>Date début</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-white/60">
            <span>Date fin</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-white/60">
            <span>Catégorie (filtre)</span>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Ex. Boissons, Électricité"
              className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
            />
          </label>
          <label className="text-[11px] text-white/60">
            <span>Utilisateur</span>
            <select
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
            >
              <option value="">Tous</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.fullName}</option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-white/60">
            <span>Type d’opération</span>
            <input
              type="text"
              value={operationType}
              onChange={(e) => setOperationType(e.target.value)}
              placeholder="MANUEL, ESPECES, SUR_PLACE..."
              className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-xs text-white"
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={loading}
              onClick={() => void generateReport()}
              className="flex min-h-[36px] w-full items-center justify-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a91924] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Générer</span>
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {tab === 'history' ? (
        <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0E0E12]">
          <div className="border-b border-white/10 px-5 py-3">
            <h2 className="font-serif text-base text-[#E2C275]">Historique des générations de rapports</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
                <tr>
                  <th className="px-4 py-3">Date & Heure</th>
                  <th className="px-4 py-3">Auteur</th>
                  <th className="px-4 py-3">Rapport</th>
                  <th className="px-4 py-3">Période</th>
                  <th className="px-4 py-3 text-right">Lignes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-white/50">
                      Aucun rapport généré pour le moment.
                    </td>
                  </tr>
                ) : (
                  history.map((h) => {
                    const d = h.detailsJson ?? {};
                    return (
                      <tr key={h.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-white/75">{formatDateTimeLome(h.createdAt)}</td>
                        <td className="px-4 py-3 text-white">{h.actorLabel}</td>
                        <td className="px-4 py-3 text-[#E2C275]">{String(d['title'] ?? d['reportType'] ?? 'Rapport')}</td>
                        <td className="px-4 py-3 font-mono text-white/70">
                          {String(d['from'] ?? '—')} → {String(d['to'] ?? '—')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-white/80">
                          {String(d['rowCount'] ?? 0)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : !report ? (
        <div className="rounded-xl border border-dashed border-white/15 bg-[#0E0E12] py-16 text-center text-sm text-white/55">
          Sélectionnez un type de rapport et cliquez sur « Générer » pour consulter les données réelles.
        </div>
      ) : (
        <section className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h2 className="font-serif text-xl text-[#E2C275]">{report.title}</h2>
                <p className="text-xs text-white/60">
                  Période : {report.from} → {report.to} · Généré par {report.generatedBy} le{' '}
                  {formatDateTimeLome(report.generatedAt)}
                </p>
              </div>
              <span className="font-mono text-xs text-white/50">{report.rows.length} ligne(s)</span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {report.summary.map((s) => (
                <div key={s.label} className="rounded-lg border border-white/8 bg-[#070709] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-white/50">{s.label}</p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-white">
                    {s.isMoney ? formatXOF(Number(s.value)) : String(s.value)}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0E0E12]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
                  <tr>
                    {report.columns.map((col) => (
                      <th key={col} className="whitespace-nowrap px-4 py-3">{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {report.rows.length === 0 ? (
                    <tr>
                      <td colSpan={report.columns.length} className="px-4 py-10 text-center text-white/50">
                        Aucune opération enregistrée sur cette période.
                      </td>
                    </tr>
                  ) : (
                    report.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-white/[0.02]">
                        {row.map((cell, cIdx) => {
                          const isNum = typeof cell === 'number';
                          return (
                            <td
                              key={cIdx}
                              className={`whitespace-nowrap px-4 py-2.5 ${
                                isNum ? 'font-mono tabular-nums text-white/90' : 'text-white/75'
                              }`}
                            >
                              {isNum ? cell.toLocaleString('fr-FR') : String(cell ?? '—')}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
