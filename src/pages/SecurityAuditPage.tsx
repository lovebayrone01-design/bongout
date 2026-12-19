import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Shield, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { formatDateTimeLome, translateAuditAction } from '../lib/format';
import type { ActiveSession, AuditLogEntry } from '../types/app';

export const SecurityAuditPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSecurityData = async (severity = severityFilter) => {
    setLoading(true);
    setError(null);
    try {
      const query = severity !== 'ALL' ? `?severity=${severity}` : '';
      const [logsRes, sessionsRes] = await Promise.all([
        apiFetch<{ logs: AuditLogEntry[] }>(`/api/audit-logs${query}`),
        apiFetch<{ currentSessionId: string | null; sessions: ActiveSession[] }>('/api/sessions'),
      ]);
      setLogs(logsRes.logs);
      setSessions(sessionsRes.sessions);
      setCurrentSessionId(sessionsRes.currentSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement du journal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSecurityData();
  }, []);

  const handleFilterChange = (next: string) => {
    setSeverityFilter(next);
    void loadSecurityData(next);
  };

  const handleRevokeSession = async (sessionId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/sessions/${sessionId}`, { method: 'DELETE' });
      setNotice('Session révoquée avec succès.');
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de révoquer la session.');
    }
  };

  const handleExportBackup = async () => {
    setError(null);
    setNotice(null);
    try {
      const snapshot = await apiFetch<Record<string, unknown>>('/api/backups/export');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `restaurant-rouge-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Sauvegarde de configuration exportée.');
      await loadSecurityData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export impossible.');
    }
  };

  return (
    <div className="animate-rr-fade space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold text-white">Sécurité & Audit</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Historique des connexions, journal des opérations sensibles, sessions actives et sauvegardes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void loadSecurityData()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] hover:bg-white/8"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
          {hasPermission('backup.export') && (
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DF2937]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exporter sauvegarde</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {/* Active Sessions */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-[#C9A24B]" />
          <h2 className="text-sm font-semibold text-white">Sessions actives ({sessions.length})</h2>
        </div>

        <div className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/8 text-xs font-medium text-[#A1A1AA]">
                  <th className="px-5 py-3">Utilisateur</th>
                  <th className="px-5 py-3">Adresse IP</th>
                  <th className="px-5 py-3">Dernière activité</th>
                  <th className="px-5 py-3">État</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-xs text-[#71717A]">
                      Aucune session par mot de passe active en base.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-white">
                          {s.fullName}{' '}
                          {s.id === currentSessionId && (
                            <span className="text-xs font-normal text-[#E2C275]">· Actuelle</span>
                          )}
                        </p>
                        <p className="text-xs text-[#A1A1AA]">{s.email} · {s.roleCode}</p>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-[#A1A1AA]">
                        {s.ipAddress ?? '—'}
                      </td>
                      <td className="px-5 py-3.5 font-mono font-tabular text-xs text-[#A1A1AA]">
                        {formatDateTimeLome(s.lastActivityAt)}
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        {s.isLocked ? (
                          <span className="text-[#E2C275]">Verrouillée</span>
                        ) : (
                          <span className="text-emerald-300">Active</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1.5 text-xs text-[#FCA5A5] hover:bg-[#C81E2B]/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Révoquer</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Audit Journal */}
      <section className="space-y-3">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2 className="text-sm font-semibold text-white">Journal d’audit et connexions</h2>
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0E0E12] p-1">
            {[
              { id: 'ALL', label: 'Tout' },
              { id: 'INFO', label: 'Info' },
              { id: 'WARNING', label: 'Attention' },
              { id: 'CRITICAL', label: 'Critique' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleFilterChange(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  severityFilter === tab.id
                    ? 'bg-white/12 text-white'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/8 text-xs font-medium text-[#A1A1AA]">
                  <th className="px-5 py-3">Date (Africa/Lome)</th>
                  <th className="px-5 py-3">Événement</th>
                  <th className="px-5 py-3">Acteur</th>
                  <th className="px-5 py-3">Niveau</th>
                  <th className="px-5 py-3">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-xs text-[#71717A]">
                      Chargement du journal...
                    </td>
                  </tr>
                ) : logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-xs text-[#71717A]">
                      Aucun événement enregistré pour ce filtre.
                    </td>
                  </tr>
                ) : (
                  logs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3.5 font-mono font-tabular text-xs text-[#A1A1AA]">
                        {formatDateTimeLome(entry.createdAt)}
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-sm font-medium text-white">
                          {translateAuditAction(entry.action)}
                        </p>
                        <p className="text-xs text-[#71717A]">{entry.entityType}</p>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-[#D4D4D8]">{entry.actorLabel}</td>
                      <td className="px-5 py-3.5 text-xs font-medium">
                        <span
                          className={
                            entry.severity === 'CRITICAL'
                              ? 'text-[#FCA5A5]'
                              : entry.severity === 'WARNING'
                                ? 'text-[#E2C275]'
                                : 'text-[#A1A1AA]'
                          }
                        >
                          {entry.severity === 'CRITICAL'
                            ? 'Critique'
                            : entry.severity === 'WARNING'
                              ? 'Attention'
                              : 'Information'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-[#71717A]">
                        {entry.ipAddress ?? '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
