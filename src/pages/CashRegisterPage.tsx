import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileText,
  Lock,
  RefreshCw,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { exportCashClosingPDF } from '../lib/exports';
import { formatDateTimeLome, formatXOF } from '../lib/format';
import type { CashSessionRecord } from '../types/app';

export const CashRegisterPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('cash.manage');

  const [activeSession, setActiveSession] = useState<CashSessionRecord | null>(null);
  const [sessions, setSessions] = useState<CashSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Open session state
  const [openingFloat, setOpeningFloat] = useState('0');
  const [openingNotes, setOpeningNotes] = useState('');
  const [opening, setOpening] = useState(false);

  // Movement modal
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveType, setMoveType] = useState<'ENTREE' | 'SORTIE'>('ENTREE');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [savingMove, setSavingMove] = useState(false);

  // Close modal
  const [closeOpen, setCloseOpen] = useState(false);
  const [actualCash, setActualCash] = useState('');
  const [justification, setJustification] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [closing, setClosing] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        activeSession: CashSessionRecord | null;
        sessions: CashSessionRecord[];
      }>('/api/cash/sessions');
      setActiveSession(res.activeSession);
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement de la caisse.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleOpenSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpening(true);
    setError(null);
    try {
      await apiFetch('/api/cash/open', {
        method: 'POST',
        body: JSON.stringify({
          openingFloatXof: Number(openingFloat || 0),
          notes: openingNotes.trim() || undefined,
        }),
      });
      setOpeningFloat('0');
      setOpeningNotes('');
      setNotice('Session de caisse ouverte.');
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’ouvrir la caisse.');
    } finally {
      setOpening(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setSavingMove(true);
    setError(null);
    try {
      await apiFetch(`/api/cash/sessions/${activeSession.id}/movements`, {
        method: 'POST',
        body: JSON.stringify({
          movementType: moveType,
          amountXof: Number(moveAmount),
          reason: moveReason.trim(),
        }),
      });
      setMoveOpen(false);
      setMoveAmount('');
      setMoveReason('');
      setNotice(`${moveType === 'ENTREE' ? 'Entrée' : 'Sortie'} manuelle enregistrée.`);
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mouvement refusé.');
    } finally {
      setSavingMove(false);
    }
  };

  const handleCloseSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setClosing(true);
    setError(null);
    try {
      await apiFetch(`/api/cash/sessions/${activeSession.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          actualClosingXof: Number(actualCash || 0),
          discrepancyJustification: justification.trim() || undefined,
          notes: closeNotes.trim() || undefined,
        }),
      });
      setCloseOpen(false);
      setJustification('');
      setCloseNotes('');
      setNotice('Caisse clôturée avec calcul d’écart et journalisation.');
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clôture refusée.');
    } finally {
      setClosing(false);
    }
  };

  const expectedAtClose = activeSession?.theoreticalPhysicalCashXof ?? 0;
  const discrepancyPreview = (Number(actualCash) || 0) - expectedAtClose;

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Contrôle espèces & paiements électroniques</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Gestion de la caisse
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Le solde théorique physique suit uniquement les espèces ; Mobile Money et virements sont suivis séparément.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSessions()}
          className="inline-flex min-h-[40px] items-center gap-2 self-start rounded-lg border border-white/12 bg-white/[0.03] px-4 text-xs text-[#D4D4D8] hover:bg-white/8 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[#C9A24B]/35 bg-[#C9A24B]/10 px-4 py-3 text-xs text-[#E2C275]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Active Session or Open Form */}
      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-white/8 bg-[#0E0E12]" />
      ) : activeSession ? (
        <section className="rounded-2xl border border-[#C9A24B]/35 bg-[#12100C] p-6">
          <div className="flex flex-col justify-between gap-4 border-b border-white/10 pb-4 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#86EFAC]">
                <Unlock className="h-4 w-4" />
                <span>Session ouverte · {activeSession.sessionRef}</span>
              </div>
              <p className="mt-1 text-sm text-[#D4D4D8]">
                Ouverte par {activeSession.openedByName} le {formatDateTimeLome(activeSession.openedAt)}
              </p>
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMoveType('ENTREE');
                    setMoveOpen(true);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-white hover:bg-white/10"
                >
                  <ArrowDownLeft className="h-3.5 w-3.5 text-[#86EFAC]" />
                  <span>Entrée</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoveType('SORTIE');
                    setMoveOpen(true);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-white hover:bg-white/10"
                >
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#FCA5A5]" />
                  <span>Sortie</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActualCash(String(Math.round(activeSession.theoreticalPhysicalCashXof)));
                    setJustification('');
                    setCloseOpen(true);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#C81E2B] px-4 text-xs font-semibold text-white hover:bg-[#DC2626]"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>Clôturer la caisse</span>
                </button>
              </div>
            )}
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4">
              <p className="text-[11px] text-[#A1A1AA]">Solde initial (espèces)</p>
              <p className="font-mono font-tabular mt-1 text-lg font-semibold text-white">
                {formatXOF(Number(activeSession.openingFloatXof))}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4">
              <p className="text-[11px] text-[#A1A1AA]">Ventes espèces</p>
              <p className="font-mono font-tabular mt-1 text-lg font-semibold text-[#86EFAC]">
                {formatXOF(Number(activeSession.cashSalesXof))}
              </p>
            </div>
            <div className="rounded-xl border border-[#C9A24B]/40 bg-[#070709] p-4">
              <p className="text-[11px] text-[#E2C275]">Solde théorique physique</p>
              <p className="font-mono font-tabular mt-1 text-xl font-semibold text-white">
                {formatXOF(activeSession.theoreticalPhysicalCashXof)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#71717A]">
                Initial + espèces + entrées − sorties
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4">
              <p className="text-[11px] text-[#A1A1AA]">Entrées manuelles</p>
              <p className="font-mono font-tabular mt-1 text-base font-semibold text-[#86EFAC]">
                +{formatXOF(Number(activeSession.manualEntriesXof))}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4">
              <p className="text-[11px] text-[#A1A1AA]">Sorties manuelles</p>
              <p className="font-mono font-tabular mt-1 text-base font-semibold text-[#FCA5A5]">
                −{formatXOF(Number(activeSession.manualExitsXof))}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070709] p-4">
              <p className="text-[11px] text-[#A1A1AA]">Paiements électroniques (séparés)</p>
              <p className="font-mono font-tabular mt-1 text-base font-semibold text-[#D4D4D8]">
                {formatXOF(Number(activeSession.electronicSalesXof))}
              </p>
              <p className="mt-0.5 text-[10px] text-[#71717A]">Mobile Money, virement…</p>
            </div>
          </div>

          {activeSession.movements.length > 0 && (
            <div className="mt-5 border-t border-white/8 pt-4">
              <h3 className="mb-2 text-xs font-medium text-[#A1A1AA]">Mouvements de cette session</h3>
              <ul className="divide-y divide-white/6 text-xs">
                {activeSession.movements.map((m) => (
                  <li key={m.id} className="flex items-center justify-between py-2">
                    <div>
                      <span className={m.movementType === 'ENTREE' ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'}>
                        {m.movementType === 'ENTREE' ? 'Entrée' : 'Sortie'}
                      </span>{' '}
                      <span className="text-white">— {m.reason}</span>
                      <span className="ml-2 text-[#71717A]">({m.authorName})</span>
                    </div>
                    <span className="font-mono font-tabular font-semibold text-white">
                      {formatXOF(Number(m.amountXof))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6">
          <h2 className="font-display text-lg font-semibold text-white">Aucune session ouverte</h2>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Ouvrez une caisse avec votre fond de caisse initial pour suivre automatiquement les encaissements du service.
          </p>
          {canManage && (
            <form onSubmit={handleOpenSession} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Fond de caisse initial (FCFA)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Note d’ouverture</label>
                <input
                  type="text"
                  value={openingNotes}
                  onChange={(e) => setOpeningNotes(e.target.value)}
                  placeholder="Ex. Service du midi..."
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={opening}
                  className="min-h-[42px] w-full rounded-lg bg-[#C81E2B] px-5 text-sm font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50"
                >
                  {opening ? 'Ouverture...' : 'Ouvrir la caisse'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* History */}
      <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
        <div className="border-b border-white/8 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-white">Historique des sessions de caisse</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                <th className="px-4 py-3 font-medium">Réf / Responsable</th>
                <th className="px-4 py-3 font-medium">Ouverture / Clôture</th>
                <th className="px-4 py-3 text-right font-medium">Espèces théor.</th>
                <th className="px-4 py-3 text-right font-medium">Réel compté</th>
                <th className="px-4 py-3 text-right font-medium">Écart</th>
                <th className="px-4 py-3 text-right font-medium">Électronique</th>
                <th className="px-4 py-3 text-right font-medium">Rapport</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-[#71717A]">
                    Aucune session enregistrée.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => {
                  const disc = s.discrepancyXof !== null ? Number(s.discrepancyXof) : null;
                  return (
                    <tr key={s.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <p className="font-mono font-tabular text-xs font-medium text-[#E2C275]">
                          {s.sessionRef || '—'}
                        </p>
                        <p className="text-xs text-[#D4D4D8]">{s.openedByName}</p>
                      </td>
                      <td className="px-4 py-3 font-mono font-tabular text-[11px] text-[#A1A1AA]">
                        <p>{formatDateTimeLome(s.openedAt)}</p>
                        <p>{s.closedAt ? formatDateTimeLome(s.closedAt) : 'En cours'}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-white">
                        {formatXOF(s.theoreticalPhysicalCashXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-[#D4D4D8]">
                        {s.actualClosingXof !== null ? formatXOF(Number(s.actualClosingXof)) : '—'}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-tabular text-xs font-semibold ${
                          disc === null
                            ? 'text-[#71717A]'
                            : Math.abs(disc) < 1
                              ? 'text-[#86EFAC]'
                              : 'text-[#FCA5A5]'
                        }`}
                      >
                        {disc !== null ? formatXOF(disc) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-[#A1A1AA]">
                        {formatXOF(Number(s.electronicSalesXof))}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => exportCashClosingPDF(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1.5 text-xs text-[#E2C275] hover:bg-white/8"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>PDF</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Manual Movement Modal */}
      {moveOpen && activeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <form onSubmit={handleAddMovement} className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              {moveType === 'ENTREE' ? 'Entrée manuelle de caisse' : 'Sortie manuelle de caisse'}
            </h2>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Montant (FCFA) *</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={moveAmount}
                  onChange={(e) => setMoveAmount(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Motif obligatoire *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={moveReason}
                  onChange={(e) => setMoveReason(e.target.value)}
                  placeholder="Ex. Apport monnaie, Achat glace urgent..."
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setMoveOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                Annuler
              </button>
              <button type="submit" disabled={savingMove} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                {savingMove ? 'Validation...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Close Cash Modal */}
      {closeOpen && activeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <form onSubmit={handleCloseSession} className="w-full max-w-md rounded-2xl border border-[#C9A24B]/40 bg-[#0E0E12] p-6">
            <h2 className="font-display text-xl font-semibold text-white">
              Clôturer {activeSession.sessionRef}
            </h2>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Solde théorique physique :{' '}
              <span className="font-mono font-tabular font-semibold text-[#E2C275]">
                {formatXOF(expectedAtClose)}
              </span>
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">
                  Solde réel compté (espèces en caisse, FCFA) *
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                />
              </div>
              <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#070709] px-3 py-2 text-xs">
                <span className="text-[#A1A1AA]">Écart constaté</span>
                <span
                  className={`font-mono font-tabular font-semibold ${
                    Math.abs(discrepancyPreview) < 1 ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {formatXOF(discrepancyPreview)}
                </span>
              </div>
              {Math.abs(discrepancyPreview) >= 1 && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#FCA5A5]">
                    Justification obligatoire de l’écart *
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    placeholder="Expliquez la cause de l’écart constaté..."
                    className="w-full rounded-lg border border-[#C81E2B]/50 bg-[#070709] px-3 py-2 text-xs text-white"
                  />
                </div>
              )}
              <input
                type="text"
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="Observations de clôture (optionnel)"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setCloseOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                Annuler
              </button>
              <button type="submit" disabled={closing} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                {closing ? 'Clôture...' : 'Confirmer la clôture'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
