import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  RefreshCw,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  dismissLocalSyncOperation,
  flushSyncQueue,
  listLocalSyncOperations,
  retryFailedLocalOperations,
  useSyncStatus,
} from '../../lib/sync-engine';
import type { LocalSyncOperation } from '../../lib/db-local';
import { formatDateTimeLome } from '../../lib/format';

export const OfflineIndicator: React.FC = () => {
  const sync = useSyncStatus();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [ops, setOps] = useState<LocalSyncOperation[]>([]);

  const loadOps = async () => {
    setOps(await listLocalSyncOperations());
  };

  useEffect(() => {
    if (drawerOpen) {
      void loadOps();
    }
  }, [drawerOpen, sync.pendingCount, sync.conflictCount, sync.failedCount, sync.state]);

  const badgeMeta = (() => {
    switch (sync.state) {
      case 'HORS_LIGNE':
        return {
          label: 'HORS LIGNE',
          icon: CloudOff,
          className: 'border-[#C9A24B]/50 bg-[#1B150A]/95 text-[#E2C275]',
        };
      case 'SYNCHRONISATION':
        return {
          label: 'SYNCHRONISATION',
          icon: RefreshCw,
          className: 'border-sky-500/40 bg-[#0A1622]/95 text-sky-300',
          spin: true,
        };
      case 'CONFLIT':
        return {
          label: 'CONFLIT',
          icon: AlertTriangle,
          className: 'border-[#C81E2B]/60 bg-[#240B0E]/95 text-[#FF8A92]',
        };
      case 'ERREUR':
        return {
          label: 'ERREUR SYNC',
          icon: AlertTriangle,
          className: 'border-amber-500/50 bg-[#1F1507]/95 text-amber-300',
        };
      case 'EN_LIGNE':
      default:
        return {
          label: 'EN LIGNE',
          icon: Wifi,
          className: 'border-emerald-500/30 bg-[#0B1712]/90 text-emerald-300',
        };
    }
  })();

  const Icon = badgeMeta.icon;
  const totalAttention = sync.pendingCount + sync.conflictCount + sync.failedCount;

  // Hide completely only when online & zero queue items? User explicitly asked for a visible indicator!
  return (
    <>
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        className={`fixed bottom-20 right-3 z-40 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold tracking-wider uppercase shadow-lg backdrop-blur-md transition-opacity hover:opacity-100 md:bottom-4 md:right-4 ${badgeMeta.className}`}
        aria-label="Statut de synchronisation"
      >
        <Icon className={`h-3.5 w-3.5 shrink-0 ${badgeMeta.spin ? 'animate-spin' : ''}`} />
        <span className="hidden sm:inline">{badgeMeta.label}</span>
        {totalAttention > 0 && (
          <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
            {totalAttention}
          </span>
        )}
      </button>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-end bg-black/60 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="flex max-h-[85vh] w-full flex-col rounded-t-xl border border-white/10 bg-[#0E0E12] text-[#F5F5F7] shadow-2xl sm:max-w-lg sm:rounded-xl">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div>
                <h2 className="font-serif text-lg text-[#E2C275]">Synchronisation & Hors Ligne</h2>
                <p className="text-xs text-white/60">
                  Appareil : <span className="font-mono text-white/80">{sync.deviceId}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg border border-white/10 p-1.5 text-white/70 hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 border-b border-white/10 bg-[#070709] px-5 py-3 text-center">
              <div>
                <p className="font-mono text-lg font-semibold tabular-nums text-[#E2C275]">{sync.pendingCount}</p>
                <p className="text-[10px] uppercase tracking-wider text-white/55">En attente</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold tabular-nums text-[#FF8A92]">{sync.conflictCount}</p>
                <p className="text-[10px] uppercase tracking-wider text-white/55">Conflits</p>
              </div>
              <div>
                <p className="font-mono text-lg font-semibold tabular-nums text-amber-300">{sync.failedCount}</p>
                <p className="text-[10px] uppercase tracking-wider text-white/55">Erreurs</p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-white/60">
                <span>
                  Dernière synchro :{' '}
                  <strong className="text-white/85">
                    {sync.lastSyncedAt ? formatDateTimeLome(sync.lastSyncedAt) : 'Aucune opération récente'}
                  </strong>
                </span>
                <div className="flex gap-2">
                  {sync.failedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void retryFailedLocalOperations().then(loadOps)}
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                    >
                      Réessayer échecs
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!sync.isOnline || sync.state === 'SYNCHRONISATION'}
                    onClick={() => void flushSyncQueue().then(loadOps)}
                    className="flex items-center gap-1.5 rounded-lg bg-[#C81E2B] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#a91924] disabled:opacity-40"
                  >
                    <RefreshCw className={`h-3 w-3 ${sync.state === 'SYNCHRONISATION' ? 'animate-spin' : ''}`} />
                    Synchroniser
                  </button>
                </div>
              </div>

              {sync.lastError && (
                <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {sync.lastError}
                </div>
              )}

              {ops.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-white/10 py-10 text-center text-white/50">
                  <CheckCircle2 className="mb-2 h-6 w-6 text-emerald-400/70" />
                  <p className="text-xs">Aucune opération locale dans la file.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {ops.map((op) => (
                    <div
                      key={op.id ?? op.clientId}
                      className="rounded-lg border border-white/10 bg-[#141419] p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">{op.label}</p>
                          <p className="mt-0.5 text-[11px] text-white/50">
                            {op.entityType} · {formatDateTimeLome(op.createdAt)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              op.status === 'SYNCHRONISE'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : op.status === 'CONFLIT'
                                  ? 'bg-[#C81E2B]/20 text-[#FF8A92]'
                                  : op.status === 'ECHEC'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-sky-500/15 text-sky-300'
                            }`}
                          >
                            {op.status}
                          </span>
                          {op.id !== undefined && op.status !== 'SYNCHRONISE' && (
                            <button
                              type="button"
                              title="Retirer de la file locale"
                              onClick={() => void dismissLocalSyncOperation(op.id!).then(loadOps)}
                              className="rounded p-1 text-white/40 hover:bg-white/5 hover:text-[#FF8A92]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {op.lastError && (
                        <p className="mt-2 rounded bg-black/40 px-2 py-1 text-[11px] text-amber-200/90">
                          {op.lastError}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
