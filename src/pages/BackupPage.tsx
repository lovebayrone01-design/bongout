import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportLocalDatabaseSnapshot } from '../lib/db-local';
import { exportJSONFile } from '../lib/exports';
import { formatDateTimeLome, todayIsoLome } from '../lib/format';

interface BackupHistoryItem {
  id: string;
  actorLabel: string;
  action: string;
  severity: string;
  detailsJson: Record<string, unknown> | null;
  createdAt: string;
}

export const BackupPage: React.FC = () => {
  const [history, setHistory] = useState<BackupHistoryItem[]>([]);
  const [lastSnapshot, setLastSnapshot] = useState<Record<string, unknown> | null>(null);
  const [persistentEncryption, setPersistentEncryption] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [pendingRestore, setPendingRestore] = useState<{
    checksum: string;
    snapshot: Record<string, unknown>;
    verified: boolean;
    counts?: Record<string, number>;
  } | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<{
        history: BackupHistoryItem[];
        lastSnapshot: Record<string, unknown> | null;
        persistentEncryption: boolean;
      }>('/api/backups/history');
      setHistory(res.history);
      setLastSnapshot(res.lastSnapshot);
      setPersistentEncryption(res.persistentEncryption);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger l’historique des sauvegardes.');
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleFullExport = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await apiFetch<Record<string, unknown>>('/api/backups/export');
      exportJSONFile(`restaurant-rouge-sauvegarde-complete-${todayIsoLome()}.json`, data);
      setNotice('Sauvegarde complète exportée avec empreinte SHA-256 (notes IMC maintenues chiffrées).');
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoSnapshot = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ timestamp: string; checksum: string }>('/api/backups/auto-snapshot', {
        method: 'POST',
      });
      setNotice(`Instantané vérifié côté serveur (${res.checksum.slice(0, 16)}…).`);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer l’instantané.');
    } finally {
      setBusy(false);
    }
  };

  const handleLocalExport = async () => {
    setBusy(true);
    try {
      const localSnap = await exportLocalDatabaseSnapshot();
      exportJSONFile(`restaurant-rouge-cache-local-${todayIsoLome()}.json`, localSnap);
      setNotice('Base locale IndexedDB exportée sur cet appareil.');
    } catch {
      setError('Impossible d’exporter le cache local.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { checksum?: string; snapshot?: Record<string, unknown> };
      if (!parsed.checksum || !parsed.snapshot) {
        throw new Error('Structure de sauvegarde invalide (checksum ou snapshot manquant).');
      }
      setPendingRestore({ checksum: parsed.checksum, snapshot: parsed.snapshot, verified: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fichier JSON invalide.');
    }
  };

  const handleRestoreAction = async (dryRun: boolean) => {
    if (!pendingRestore) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        message: string;
        counts?: Record<string, number>;
      }>('/api/backups/restore', {
        method: 'POST',
        body: JSON.stringify({
          dryRun,
          checksum: pendingRestore.checksum,
          snapshot: pendingRestore.snapshot,
        }),
      });
      if (dryRun) {
        setPendingRestore((prev) => (prev ? { ...prev, verified: true, counts: res.counts } : null));
      } else {
        setPendingRestore(null);
      }
      setNotice(res.message);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec du contrôle ou de la restauration.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Continuité d’activité & Intégrité SHA-256</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Sauvegardes & Restauration
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Exports chiffrés sans mots de passe ni jetons de session. Les notes IMC restent chiffrées dans chaque archive.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHistory()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs text-[#E2C275]"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Actualiser</span>
        </button>
      </div>

      {!persistentEncryption && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Recommandation sécurité : configurez la variable serveur <strong>DATA_ENCRYPTION_KEY</strong> afin de garantir
          le déchiffrement durable des notes IMC après chaque redémarrage ou restauration.
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#0E0E12] p-5">
          <div>
            <Database className="mb-3 h-6 w-6 text-[#E2C275]" />
            <h2 className="font-serif text-lg text-white">Export complet serveur</h2>
            <p className="mt-1 text-xs text-white/60">
              Télécharge toutes les données opérationnelles et paramètres au format JSON signé par empreinte SHA-256.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleFullExport()}
            className="mt-5 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#C81E2B] text-xs font-semibold text-white hover:bg-[#a91924] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Télécharger l’archive JSON
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#0E0E12] p-5">
          <div>
            <ShieldCheck className="mb-3 h-6 w-6 text-[#E2C275]" />
            <h2 className="font-serif text-lg text-white">Instantané d’intégrité</h2>
            <p className="mt-1 text-xs text-white/60">
              Calcule et mémorise une empreinte de contrôle SHA-256 de la base PostgreSQL dans le journal d’audit.
            </p>
            {lastSnapshot && (
              <p className="mt-3 rounded-lg bg-[#070709] px-3 py-2 font-mono text-[11px] text-[#E2C275]">
                Dernier : {formatDateTimeLome(String(lastSnapshot['timestamp'] ?? ''))}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAutoSnapshot()}
            className="mt-5 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-[#C9A24B]/50 bg-[#C9A24B]/12 text-xs font-semibold text-[#E2C275] hover:bg-[#C9A24B]/20 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            Vérifier & Horodater
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-white/10 bg-[#0E0E12] p-5">
          <div>
            <HardDrive className="mb-3 h-6 w-6 text-[#E2C275]" />
            <h2 className="font-serif text-lg text-white">Sauvegarde locale (Hors ligne)</h2>
            <p className="mt-1 text-xs text-white/60">
              Exporte le cache IndexedDB et la file de synchronisation locale de cet appareil.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLocalExport()}
            className="mt-5 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/[0.04] text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            Exporter le cache local
          </button>
        </div>
      </div>

      {/* Restore with Dry-run Verification */}
      <section className="rounded-xl border border-white/10 bg-[#0E0E12] p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-serif text-lg text-[#E2C275]">Vérification & Restauration sécurisée</h2>
            <p className="text-xs text-white/60">
              Importez une archive JSON officielle. Le contrôle d’intégrité SHA-256 (simulation) est obligatoire avant toute restauration transactionnelle.
            </p>
          </div>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-white/15 bg-[#070709] px-4 text-xs font-medium text-white hover:bg-white/5">
            <Upload className="h-4 w-4 text-[#E2C275]" />
            <span>Choisir une archive JSON</span>
            <input type="file" accept="application/json" onChange={(e) => void handleFileSelect(e)} className="hidden" />
          </label>
        </div>

        {pendingRestore && (
          <div className="mt-4 space-y-3 rounded-lg border border-[#C9A24B]/30 bg-[#12100B] p-4 text-xs">
            <p className="font-mono text-white/80">
              Empreinte SHA-256 : <span className="text-[#E2C275]">{pendingRestore.checksum.slice(0, 32)}…</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRestoreAction(true)}
                className="rounded-lg border border-[#C9A24B]/60 bg-[#C9A24B]/15 px-4 py-2 font-semibold text-[#E2C275] hover:bg-[#C9A24B]/25 disabled:opacity-50"
              >
                1. Vérifier l’intégrité (Simulation)
              </button>
              <button
                type="button"
                disabled={busy || !pendingRestore.verified}
                onClick={() => void handleRestoreAction(false)}
                className="rounded-lg bg-[#C81E2B] px-4 py-2 font-semibold text-white hover:bg-[#a91924] disabled:opacity-40"
              >
                2. Restaurer sans écraser les comptes
              </button>
            </div>
          </div>
        )}
      </section>

      {/* History */}
      <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0E0E12]">
        <div className="border-b border-white/10 px-5 py-3">
          <h2 className="font-serif text-base text-[#E2C275]">Journal des sauvegardes & restaurations</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
              <tr>
                <th className="px-4 py-3">Date & Heure</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Auteur</th>
                <th className="px-4 py-3">Détails / Empreinte</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-white/50">
                    Aucune sauvegarde enregistrée pour le moment.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-white/75">{formatDateTimeLome(h.createdAt)}</td>
                    <td className="px-4 py-3 font-semibold text-[#E2C275]">{h.action}</td>
                    <td className="px-4 py-3 text-white">{h.actorLabel}</td>
                    <td className="px-4 py-3 font-mono text-white/60">
                      {String(h.detailsJson?.['checksum'] ?? '').slice(0, 20) || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
