import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Lock, Pencil, Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatDateLome, todayIsoLome } from '../../lib/format';
import type { ImcRecordItem } from '../../types/app';

interface ImcEmployeeOption {
  id: string;
  employeeCode: string;
  fullName: string;
  position: string;
  status: string;
}

interface ImcTrackerPanelProps {
  canManage: boolean;
}

function getBmiCategoryColor(bmi: number): string {
  if (bmi < 18.5) return 'text-sky-300';
  if (bmi < 25) return 'text-emerald-300';
  if (bmi < 30) return 'text-[#E2C275]';
  return 'text-[#FF8A92]';
}

function classifyBmiClient(bmi: number): string {
  if (bmi < 18.5) return 'Insuffisance pondérale';
  if (bmi < 25) return 'Corpulence normale';
  if (bmi < 30) return 'Surpoids';
  if (bmi < 35) return 'Obésité modérée (Classe I)';
  if (bmi < 40) return 'Obésité sévère (Classe II)';
  return 'Obésité morbide (Classe III)';
}

export const ImcTrackerPanel: React.FC<ImcTrackerPanelProps> = ({ canManage }) => {
  const [employees, setEmployees] = useState<ImcEmployeeOption[]>([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [records, setRecords] = useState<ImcRecordItem[]>([]);
  const [persistentEncryption, setPersistentEncryption] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ImcRecordItem | null>(null);

  const [formEmpId, setFormEmpId] = useState('');
  const [formDate, setFormDate] = useState(todayIsoLome());
  const [formWeight, setFormWeight] = useState('');
  const [formHeightM, setFormHeightM] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = selectedEmployeeId ? `?employeeId=${encodeURIComponent(selectedEmployeeId)}` : '';
      const [empRes, recRes] = await Promise.all([
        apiFetch<{ employees: ImcEmployeeOption[] }>('/api/imc/employees'),
        apiFetch<{ records: ImcRecordItem[]; persistentEncryption: boolean }>(`/api/imc${qs}`),
      ]);
      setEmployees(empRes.employees);
      setRecords(recRes.records);
      setPersistentEncryption(recRes.persistentEncryption);
      if (!formEmpId && empRes.employees[0]) {
        setFormEmpId(empRes.employees[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accès refusé ou erreur lors du chargement IMC.');
    } finally {
      setLoading(false);
    }
  }, [selectedEmployeeId, formEmpId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const previewBmi = useMemo(() => {
    const w = Number(formWeight);
    const h = Number(formHeightM);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 20 || h < 0.8) return null;
    const bmi = w / (h * h);
    return { value: bmi.toFixed(2), label: classifyBmiClient(bmi), num: bmi };
  }, [formWeight, formHeightM]);

  const chartSeries = useMemo(() => {
    return [...records]
      .sort((a, b) => a.recordedDate.localeCompare(b.recordedDate))
      .map((r) => ({
        date: r.recordedDate,
        weight: Number(r.weightKg),
        bmi: Number(r.bmiValue),
        employeeName: r.employeeName,
      }));
  }, [records]);

  const openCreate = () => {
    setEditing(null);
    setFormEmpId(selectedEmployeeId || employees[0]?.id || '');
    setFormDate(todayIsoLome());
    setFormWeight('');
    setFormHeightM('');
    setFormNotes('');
    setModalOpen(true);
  };

  const openEdit = (rec: ImcRecordItem) => {
    setEditing(rec);
    setFormEmpId(rec.employeeId);
    setFormDate(rec.recordedDate);
    setFormWeight(String(Number(rec.weightKg)));
    setFormHeightM(rec.heightM ?? (Number(rec.heightCm) / 100).toFixed(2));
    setFormNotes(rec.confidentialNotes ?? '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        employeeId: formEmpId,
        recordedDate: formDate,
        weightKg: Number(formWeight),
        heightM: Number(formHeightM),
        confidentialNotes: formNotes.trim() || null,
      };
      if (editing) {
        await apiFetch(`/api/imc/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiFetch('/api/imc', { method: 'POST', body: JSON.stringify(payload) });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’enregistrement IMC.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/api/imc/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible.');
    }
  };

  const tooltipStyle = {
    backgroundColor: '#121216',
    border: '1px solid rgba(201,162,75,0.35)',
    borderRadius: '8px',
    color: '#F5F5F7',
    fontSize: '12px',
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-xl border border-[#C9A24B]/30 bg-[#12100B] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#E2C275]" />
          <div>
            <h3 className="font-serif text-base text-[#E2C275]">Espace strictement confidentiel — Suivi IMC</h3>
            <p className="mt-0.5 text-xs text-white/65">
              Indépendant des données financières. Jamais inclus dans les rapports financiers ni dans le tableau de bord.
              Notes personnelles chiffrées en AES-256-GCM.
            </p>
          </div>
        </div>
        {canManage && (
          <button
            type="button"
            disabled={employees.length === 0}
            onClick={openCreate}
            className="flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#C81E2B] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#a91924] disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            Nouvelle mesure
          </button>
        )}
      </div>

      {!persistentEncryption && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            La variable serveur <strong>DATA_ENCRYPTION_KEY</strong> n’est pas encore définie. Les notes confidentielles
            sont chiffrées avec une clé temporaire en mémoire qui changera au redémarrage du serveur.
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/10 px-3.5 py-2.5 text-xs text-[#FF8A92]">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-xs text-white/70">
          <span>Filtrer par personne :</span>
          <select
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            className="rounded-lg border border-white/10 bg-[#0E0E12] px-3 py-1.5 text-xs text-white focus:border-[#C9A24B] focus:outline-none"
          >
            <option value="">Toutes les fiches autorisées</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.position})
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2 text-[11px] text-white/60">
          <span className="rounded bg-white/5 px-2 py-1 text-sky-300">&lt; 18,5 Insuffisance</span>
          <span className="rounded bg-white/5 px-2 py-1 text-emerald-300">18,5 – 24,9 Normal</span>
          <span className="rounded bg-white/5 px-2 py-1 text-[#E2C275]">25 – 29,9 Surpoids</span>
          <span className="rounded bg-white/5 px-2 py-1 text-[#FF8A92]">≥ 30 Obésité</span>
        </div>
      </div>

      {/* Evolution Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-4">
          <h4 className="mb-3 font-serif text-sm text-[#E2C275]">Évolution du poids (kg)</h4>
          <div className="h-56 w-full min-w-0">
            {chartSeries.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-white/45">
                Aucune mesure enregistrée
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
                  <XAxis dataKey="date" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
                  <YAxis domain={['auto', 'auto']} tick={{ fill: '#A1A1AA', fontSize: 11 }} width={46} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown) => `${Number(v ?? 0)} kg`} />
                  <Line type="monotone" dataKey="weight" name="Poids (kg)" stroke="#C9A24B" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0E0E12] p-4">
          <h4 className="mb-3 font-serif text-sm text-[#E2C275]">Évolution de l’IMC (kg/m²)</h4>
          <div className="h-56 w-full min-w-0">
            {chartSeries.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-white/10 text-xs text-white/45">
                Aucune mesure enregistrée
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.07)" />
                  <XAxis dataKey="date" tick={{ fill: '#A1A1AA', fontSize: 11 }} />
                  <YAxis domain={['auto', 'auto']} tick={{ fill: '#A1A1AA', fontSize: 11 }} width={46} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}`} />
                  <Line type="monotone" dataKey="bmi" name="IMC" stroke="#C81E2B" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* History Table */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0E0E12]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-[#070709] text-[10px] uppercase tracking-wider text-white/55">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Personne</th>
                <th className="px-4 py-3 text-right">Poids</th>
                <th className="px-4 py-3 text-right">Taille</th>
                <th className="px-4 py-3 text-right">IMC</th>
                <th className="px-4 py-3">Interprétation OMS</th>
                <th className="px-4 py-3">Notes chiffrées</th>
                {canManage && <th className="px-4 py-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loading ? (
                <tr>
                  <td colSpan={canManage ? 8 : 7} className="px-4 py-8 text-center text-white/50">
                    Chargement confidentiel...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 8 : 7} className="px-4 py-8 text-center text-white/50">
                    {employees.length === 0
                      ? 'Ajoutez d’abord une fiche employé dans l’onglet Personnel pour enregistrer un suivi IMC.'
                      : 'Aucune mesure IMC enregistrée.'}
                  </td>
                </tr>
              ) : (
                records.map((rec) => {
                  const bmi = Number(rec.bmiValue);
                  return (
                    <tr key={rec.id} className="hover:bg-white/[0.02]">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-white/80">
                        {formatDateLome(rec.recordedDate)}
                      </td>
                      <td className="px-4 py-3 font-medium text-white">{rec.employeeName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white/85">
                        {Number(rec.weightKg).toFixed(1)} kg
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-white/85">
                        {rec.heightM ?? (Number(rec.heightCm) / 100).toFixed(2)} m
                      </td>
                      <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${getBmiCategoryColor(bmi)}`}>
                        {bmi.toFixed(2)}
                      </td>
                      <td className="px-4 py-3 text-white/80">{rec.classification}</td>
                      <td className="max-w-xs truncate px-4 py-3 text-white/60">
                        {rec.confidentialNotes ?? '—'}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(rec)}
                              className="rounded border border-white/10 p-1.5 text-white/70 hover:bg-white/5 hover:text-white"
                              title="Modifier"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(rec.id)}
                              className="rounded border border-white/10 p-1.5 text-white/70 hover:bg-[#C81E2B]/15 hover:text-[#FF8A92]"
                              title="Supprimer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md space-y-4 rounded-xl border border-white/10 bg-[#0E0E12] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-serif text-lg text-[#E2C275]">
                {editing ? 'Modifier la mesure IMC' : 'Nouvelle mesure IMC'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-white/10 p-1 text-white/60 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block text-xs text-white/70">
              <span>Personne concernée</span>
              <select
                required
                value={formEmpId}
                onChange={(e) => setFormEmpId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-3 py-2 text-sm text-white"
              >
                <option value="">Sélectionner...</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.fullName}</option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block text-xs text-white/70">
                <span>Date</span>
                <input
                  required
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-white/70">
                <span>Poids (kg)</span>
                <input
                  required
                  type="number"
                  step="0.1"
                  min="20"
                  max="350"
                  value={formWeight}
                  onChange={(e) => setFormWeight(e.target.value)}
                  placeholder="72.5"
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 font-mono text-sm text-white"
                />
              </label>
              <label className="block text-xs text-white/70">
                <span>Taille (mètres)</span>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.80"
                  max="2.60"
                  value={formHeightM}
                  onChange={(e) => setFormHeightM(e.target.value)}
                  placeholder="1.75"
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-2.5 py-2 font-mono text-sm text-white"
                />
              </label>
            </div>

            {previewBmi && (
              <div className="flex items-center justify-between rounded-lg border border-[#C9A24B]/30 bg-[#12100B] px-3.5 py-2.5 text-xs">
                <span className="text-white/70">IMC calculé automatiquement :</span>
                <span className={`font-mono text-sm font-semibold ${getBmiCategoryColor(previewBmi.num)}`}>
                  {previewBmi.value} — {previewBmi.label}
                </span>
              </div>
            )}

            <label className="block text-xs text-white/70">
              <span>Notes confidentielles (chiffrées AES-256-GCM)</span>
              <textarea
                rows={3}
                maxLength={1000}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Observations privées facultatives..."
                className="mt-1 w-full rounded-lg border border-white/10 bg-[#070709] px-3 py-2 text-sm text-white"
              />
            </label>

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-white/10 px-4 py-2 text-xs text-white/75 hover:bg-white/5"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-medium text-white hover:bg-[#a91924] disabled:opacity-50"
              >
                {saving ? 'Enregistrement...' : editing ? 'Mettre à jour' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
