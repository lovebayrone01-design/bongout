import React, { useCallback, useEffect, useState } from 'react';
import {
  Banknote,
  Edit3,
  Lock,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { PAYMENT_METHOD_LABELS, formatXOF } from '../lib/format';
import type { EmployeeItem, EmployeePaymentItem } from '../types/app';

function todayLome(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lome' }).format(new Date());
}

const STATUS_LABELS: Record<string, string> = {
  ACTIF: 'Actif',
  CONGE: 'En congé',
  INACTIF: 'Inactif',
};

const PAY_TYPE_LABELS: Record<string, string> = {
  SALAIRE: 'Salaire',
  AVANCE: 'Avance',
  PRIME: 'Prime',
};

export const EmployeesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('employees.manage');
  const canManageSalaries = hasPermission('salaries.manage');

  const [tab, setTab] = useState<'staff' | 'payments'>('staff');
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [payments, setPayments] = useState<EmployeePaymentItem[]>([]);
  const [canViewSalaries, setCanViewSalaries] = useState(false);
  const [linkableUsers, setLinkableUsers] = useState<Array<{ id: string; fullName: string; email: string }>>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Employee modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeItem | null>(null);
  const [savingEmp, setSavingEmp] = useState(false);
  const [empForm, setEmpForm] = useState({
    fullName: '',
    phone: '',
    position: '',
    department: 'OPÉRATIONS',
    hireDate: todayLome(),
    baseSalaryXof: '0',
    status: 'ACTIF' as 'ACTIF' | 'CONGE' | 'INACTIF',
    userId: '',
    notes: '',
  });

  // Payment modal
  const [payTarget, setPayTarget] = useState<EmployeeItem | null>(null);
  const [payType, setPayType] = useState<'SALAIRE' | 'AVANCE' | 'PRIME'>('SALAIRE');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'ESPECES' | 'MOBILE_MONEY' | 'VIREMENT' | 'AUTRES'>('ESPECES');
  const [periodLabel, setPeriodLabel] = useState(() => todayLome().slice(0, 7));
  const [payDate, setPayDate] = useState(todayLome());
  const [payNotes, setPayNotes] = useState('');
  const [savingPay, setSavingPay] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        employees: EmployeeItem[];
        canViewSalaries: boolean;
        payments: EmployeePaymentItem[];
      }>('/api/employees');
      setEmployees(res.employees);
      setCanViewSalaries(res.canViewSalaries);
      setPayments(res.payments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement du personnel.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    if (canManage) {
      apiFetch<{ users: Array<{ id: string; fullName: string; email: string }> }>(
        '/api/employees/linkable-users',
      )
        .then((r) => setLinkableUsers(r.users))
        .catch(() => setLinkableUsers([]));
    }
  }, [loadAll, canManage]);

  const openNew = () => {
    setEditing(null);
    setEmpForm({
      fullName: '',
      phone: '',
      position: '',
      department: 'SALLE',
      hireDate: todayLome(),
      baseSalaryXof: '0',
      status: 'ACTIF',
      userId: '',
      notes: '',
    });
    setEmpModalOpen(true);
  };

  const openEdit = (e: EmployeeItem) => {
    setEditing(e);
    setEmpForm({
      fullName: e.fullName,
      phone: e.phone ?? '',
      position: e.position,
      department: e.department,
      hireDate: e.hireDate ?? todayLome(),
      baseSalaryXof: e.baseSalaryXof !== null ? String(Math.round(e.baseSalaryXof)) : '0',
      status: (e.status as typeof empForm.status) || 'ACTIF',
      userId: e.userId ?? '',
      notes: e.notes ?? '',
    });
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEmp(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        fullName: empForm.fullName.trim(),
        phone: empForm.phone.trim() || undefined,
        position: empForm.position.trim(),
        department: empForm.department.trim() || 'OPÉRATIONS',
        hireDate: empForm.hireDate,
        status: empForm.status,
        userId: empForm.userId || null,
        notes: empForm.notes.trim() || undefined,
      };
      if (canManageSalaries) {
        payload.baseSalaryXof = Number(empForm.baseSalaryXof || 0);
      }

      if (editing) {
        await apiFetch(`/api/employees/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice(
          empForm.status === 'INACTIF' && empForm.userId
            ? 'Employé passé inactif et compte utilisateur associé désactivé.'
            : 'Fiche employé mise à jour.',
        );
      } else {
        await apiFetch('/api/employees', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Employé ajouté.');
      }
      setEmpModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSavingEmp(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setSavingPay(true);
    setError(null);
    try {
      await apiFetch(`/api/employees/${payTarget.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          paymentType: payType,
          amountXof: Number(payAmount),
          paymentMethod: payMethod,
          periodLabel: periodLabel.trim(),
          paymentDate: payDate,
          notes: payNotes.trim() || undefined,
        }),
      });
      setPayTarget(null);
      setNotice('Paiement enregistré et répercuté automatiquement dans les dépenses (Salaires).');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paiement refusé.');
    } finally {
      setSavingPay(false);
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Ressources humaines & Paie confidentielle</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Employés & Salaires
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Les avances, primes et salaires sont strictement protégés et reliés au module Finances.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="Actualiser"
            className="inline-flex min-h-[40px] w-10 items-center justify-center rounded-lg border border-white/12 bg-white/[0.03] text-[#E2C275]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 text-xs font-semibold text-white hover:bg-[#DC2626]"
            >
              <Plus className="h-4 w-4" />
              <span>Nouvel employé</span>
            </button>
          )}
        </div>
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

      {/* Tabs */}
      <div className="inline-flex rounded-lg border border-white/10 bg-[#0E0E12] p-1">
        <button
          type="button"
          onClick={() => setTab('staff')}
          className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
            tab === 'staff' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
          }`}
        >
          Personnel ({employees.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('payments')}
          className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
            tab === 'payments' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
          }`}
        >
          Salaires & Avances ({canViewSalaries ? payments.length : 'Protégé'})
        </button>
      </div>

      {tab === 'staff' ? (
        <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                  <th className="px-4 py-3 font-medium">Employé</th>
                  <th className="px-4 py-3 font-medium">Poste / Service</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Compte lié</th>
                  <th className="px-4 py-3 text-right font-medium">Salaire base</th>
                  <th className="px-4 py-3 font-medium">Statut</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-xs text-[#71717A]">
                      Chargement du personnel...
                    </td>
                  </tr>
                ) : employees.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-sm text-[#A1A1AA]">
                      Aucun employé enregistré.
                    </td>
                  </tr>
                ) : (
                  employees.map((e) => (
                    <tr key={e.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <p className="font-medium text-white">{e.fullName}</p>
                        <p className="font-mono font-tabular text-[11px] text-[#71717A]">
                          {e.employeeCode}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#D4D4D8]">
                        {e.position} · <span className="text-[#71717A]">{e.department}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#A1A1AA]">{e.phone || '—'}</td>
                      <td className="px-4 py-3 text-xs text-[#A1A1AA]">{e.userEmail || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-white">
                        {canViewSalaries && e.baseSalaryXof !== null ? (
                          formatXOF(e.baseSalaryXof)
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#71717A]">
                            <Lock className="h-3 w-3" /> Masqué
                          </span>
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 text-xs font-medium ${
                          e.status === 'ACTIF'
                            ? 'text-[#86EFAC]'
                            : e.status === 'CONGE'
                              ? 'text-[#E2C275]'
                              : 'text-[#FCA5A5]'
                        }`}
                      >
                        {STATUS_LABELS[e.status] ?? e.status}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canManageSalaries && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayTarget(e);
                                setPayType('SALAIRE');
                                setPayAmount(e.baseSalaryXof ? String(Math.round(e.baseSalaryXof)) : '');
                                setPayMethod('ESPECES');
                                setPeriodLabel(todayLome().slice(0, 7));
                                setPayDate(todayLome());
                                setPayNotes('');
                              }}
                              title="Verser salaire / avance / prime"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#E2C275] hover:bg-white/8"
                            >
                              <Banknote className="h-4 w-4" />
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEdit(e)}
                              title="Modifier"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#D4D4D8] hover:bg-white/8"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : !canViewSalaries ? (
        <div className="flex items-center gap-3 rounded-xl border border-white/8 bg-[#0E0E12] p-6 text-sm text-[#A1A1AA]">
          <Lock className="h-5 w-5 shrink-0 text-[#C9A24B]" />
          <span>L’historique des salaires et avances est réservé aux profils disposant de la permission dédiée.</span>
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                  <th className="px-4 py-3 font-medium">Réf / Date</th>
                  <th className="px-4 py-3 font-medium">Employé</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Période</th>
                  <th className="px-4 py-3 font-medium">Mode</th>
                  <th className="px-4 py-3 text-right font-medium">Montant</th>
                  <th className="px-4 py-3 font-medium">Auteur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-xs text-[#71717A]">
                      Aucun versement enregistré.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <p className="font-mono font-tabular text-xs text-[#E2C275]">{p.reference}</p>
                        <p className="font-mono font-tabular text-[11px] text-[#71717A]">{p.paymentDate}</p>
                      </td>
                      <td className="px-4 py-3 font-medium text-white">{p.employeeName}</td>
                      <td className="px-4 py-3 text-xs text-[#D4D4D8]">
                        {PAY_TYPE_LABELS[p.paymentType] ?? p.paymentType}
                      </td>
                      <td className="px-4 py-3 font-mono font-tabular text-xs text-[#A1A1AA]">
                        {p.periodLabel}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#A1A1AA]">
                        {PAYMENT_METHOD_LABELS[p.paymentMethod] ?? p.paymentMethod}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular font-semibold text-white">
                        {formatXOF(Number(p.amountXof))}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#A1A1AA]">{p.authorName}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Employee Modal */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                {editing ? 'Modifier la fiche employé' : 'Nouvel employé'}
              </h2>
              <button type="button" onClick={() => setEmpModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEmployee} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Nom complet *</label>
                <input
                  type="text"
                  required
                  value={empForm.fullName}
                  onChange={(e) => setEmpForm((f) => ({ ...f, fullName: e.target.value }))}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Poste *</label>
                  <input
                    type="text"
                    required
                    value={empForm.position}
                    onChange={(e) => setEmpForm((f) => ({ ...f, position: e.target.value }))}
                    placeholder="Chef cuisinier, Serveur..."
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Service</label>
                  <input
                    type="text"
                    value={empForm.department}
                    onChange={(e) => setEmpForm((f) => ({ ...f, department: e.target.value }))}
                    placeholder="CUISINE, SALLE, BAR..."
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Téléphone</label>
                  <input
                    type="text"
                    value={empForm.phone}
                    onChange={(e) => setEmpForm((f) => ({ ...f, phone: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Statut</label>
                  <select
                    value={empForm.status}
                    onChange={(e) => setEmpForm((f) => ({ ...f, status: e.target.value as typeof f.status }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    <option value="ACTIF">Actif</option>
                    <option value="CONGE">En congé</option>
                    <option value="INACTIF">Inactif (désactive le compte lié)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Compte applicatif lié</label>
                  <select
                    value={empForm.userId}
                    onChange={(e) => setEmpForm((f) => ({ ...f, userId: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    <option value="">Aucun compte</option>
                    {linkableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({u.email})
                      </option>
                    ))}
                  </select>
                </div>
                {canManageSalaries && (
                  <div>
                    <label className="mb-1 block text-xs text-[#D4D4D8]">Salaire de base (FCFA)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={empForm.baseSalaryXof}
                      onChange={(e) => setEmpForm((f) => ({ ...f, baseSalaryXof: e.target.value }))}
                      className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button type="button" onClick={() => setEmpModalOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={savingEmp} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {savingEmp ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Salary / Advance / Prime Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <form onSubmit={handleRecordPayment} className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Paiement — {payTarget.fullName}
            </h2>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Crée automatiquement une dépense rattachée à la catégorie « Salaires ».
            </p>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Type</label>
                  <select
                    value={payType}
                    onChange={(e) => setPayType(e.target.value as typeof payType)}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    <option value="SALAIRE">Salaire</option>
                    <option value="AVANCE">Avance</option>
                    <option value="PRIME">Prime</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Montant (FCFA) *</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Période</label>
                  <input
                    type="text"
                    required
                    value={periodLabel}
                    onChange={(e) => setPeriodLabel(e.target.value)}
                    placeholder="2026-12"
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Date</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  />
                </div>
              </div>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
              >
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Note / référence (optionnel)"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPayTarget(null)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                Annuler
              </button>
              <button type="submit" disabled={savingPay} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                {savingPay ? 'Validation...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
