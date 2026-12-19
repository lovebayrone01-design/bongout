import React, { useEffect, useState } from 'react';
import { Database, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { getLocalOfflineStats } from '../lib/db-local';
import type { ImcRecordItem, ModuleReadinessItem } from '../types/app';

export const ModulesOverviewPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const [modules, setModules] = useState<ModuleReadinessItem[]>([]);
  const [imcRecords, setImcRecords] = useState<ImcRecordItem[] | null>(null);
  const [imcDenied, setImcDenied] = useState(false);
  const [offlinePending, setOfflinePending] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReadiness = async () => {
    setLoading(true);
    setError(null);
    try {
      const [modRes, localStats] = await Promise.all([
        apiFetch<{ modules: ModuleReadinessItem[] }>('/api/modules/readiness'),
        getLocalOfflineStats(),
      ]);
      setModules(modRes.modules);
      setOfflinePending(localStats.pendingQueueCount);

      if (hasPermission('imc.view')) {
        try {
          const imcRes = await apiFetch<{ records: ImcRecordItem[] }>('/api/imc');
          setImcRecords(imcRes.records);
          setImcDenied(false);
        } catch {
          setImcRecords(null);
          setImcDenied(true);
        }
      } else {
        setImcRecords(null);
        setImcDenied(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement de la structure.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReadiness();
  }, []);

  return (
    <div className="animate-rr-fade space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold text-white">
            Modules & Base de données
          </h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Structure PostgreSQL opérationnelle et prête pour le développement de la Phase 2.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadReadiness()}
          className="inline-flex min-h-[40px] items-center gap-2 self-start rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] hover:bg-white/8 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Database Modules Grid */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {loading
          ? [0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-white/8 bg-[#0E0E12]" />
            ))
          : modules.map((mod) => (
              <article
                key={mod.key}
                className="flex flex-col justify-between rounded-xl border border-white/8 bg-[#0E0E12] p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">{mod.label}</h2>
                    <p className="mt-0.5 font-mono text-[11px] text-[#71717A]">{mod.key}</p>
                  </div>
                  {mod.sensitive ? (
                    <Lock className="h-4 w-4 shrink-0 text-[#C9A24B]" />
                  ) : (
                    <Database className="h-4 w-4 shrink-0 text-[#71717A]" />
                  )}
                </div>

                <div className="mt-5 flex items-baseline justify-between border-t border-white/6 pt-3 text-xs">
                  {mod.allowed ? (
                    <>
                      <span className="text-[#A1A1AA]">Enregistrements</span>
                      <span className="font-mono font-tabular text-base font-semibold text-white">
                        {mod.count ?? 0}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#E2C275]">Accès restreint par le serveur</span>
                  )}
                </div>
              </article>
            ))}
      </section>

      {/* Strictly Protected IMC Confidentiality Panel */}
      <section className="rounded-xl border border-[#C9A24B]/25 bg-[#0F0E0B] p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#C9A24B]" />
            <div>
              <h2 className="text-base font-semibold text-white">Registre IMC confidentiel</h2>
              <p className="text-xs text-[#A1A1AA]">
                Protection renforcée · inaccessible aux employés non autorisés.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-[#E2C275]">
            File locale hors ligne : {offlinePending}
          </span>
        </div>

        <div className="mt-5">
          {imcDenied ? (
            <p className="text-sm text-[#A1A1AA]">
              Votre rôle actuel ne dispose pas de la permission <code className="font-mono text-xs text-[#E2C275]">imc.view</code>. L’accès aux données est bloqué côté serveur.
            </p>
          ) : imcRecords && imcRecords.length > 0 ? (
            <p className="text-sm text-white">{imcRecords.length} relevé(s) IMC accessible(s).</p>
          ) : (
            <p className="text-sm text-[#A1A1AA]">
              Accès autorisé · aucun relevé IMC enregistré pour le moment. La table <code className="font-mono text-xs text-[#D4D4D8]">imc_records</code> est prête et isolée.
            </p>
          )}
        </div>
      </section>
    </div>
  );
};
