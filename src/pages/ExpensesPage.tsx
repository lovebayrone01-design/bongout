import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiFetch } from '../lib/api';
import { cacheRecords, localDb, readCachedRecords } from '../lib/db-local';
import { enqueueOfflineOperation } from '../lib/sync-engine';
import { ExpensesChartsPanel } from '../components/charts/ExpensesChartsPanel';
import {
  exportExpensesPDF,
  exportToExcelCSV,
  fileToSafeBase64,
} from '../lib/exports';
import {
  PAYMENT_METHOD_LABELS,
  formatDateTimeLome,
  formatXOF,
} from '../lib/format';
import type {
  ExpenseCategoryItem,
  ExpenseRecord,
  SupplierItem,
} from '../types/app';

function todayLome(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lome' }).format(new Date());
}

const EXPENSE_TARGET_CATEGORIES = [
  'Nourriture',
  'Boissons',
  'Électricité',
  'Eau',
  'Loyer',
  'Salaires',
  'Transport',
  'Entretien',
  'Réparations',
  'Gaz',
  'Internet',
  'Autres',
];

interface ExpenseTotals {
  daily: number;
  weekly: number;
  monthly: number;
  annual: number;
  supplierPaymentsMonthly: number;
}

interface ExpenseFormState {
  id: string | null;
  label: string;
  categoryId: string;
  amountXof: string;
  expenseDate: string;
  paymentMethod: 'ESPECES' | 'MOBILE_MONEY' | 'VIREMENT' | 'AUTRES';
  supplierId: string;
  beneficiary: string;
  description: string;
  receiptData: string | null | undefined;
  receiptFilename: string | null;
}

export const ExpensesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('expenses.manage');

  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [totals, setTotals] = useState<ExpenseTotals>({
    daily: 0,
    weekly: 0,
    monthly: 0,
    annual: 0,
    supplierPaymentsMonthly: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [includeSupplierSettlements, setIncludeSupplierSettlements] = useState(true);
  const [showCharts, setShowCharts] = useState(true);
  const [chartRefresh, setChartRefresh] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<ExpenseFormState>({
    id: null,
    label: '',
    categoryId: '',
    amountXof: '',
    expenseDate: todayLome(),
    paymentMethod: 'ESPECES',
    supplierId: '',
    beneficiary: '',
    description: '',
    receiptData: undefined,
    receiptFilename: null,
  });

  const [detailExpense, setDetailExpense] = useState<ExpenseRecord | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{
    data: string;
    filename: string | null;
  } | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);

  const [voidTarget, setVoidTarget] = useState<ExpenseRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  const loadMetadata = useCallback(async () => {
    try {
      const catRes = await apiFetch<{ categories: ExpenseCategoryItem[] }>(
        '/api/expenses/categories',
      );
      setCategories(catRes.categories);
    } catch {
      // Handled by main fetch error banner
    }
    if (hasPermission('suppliers.view')) {
      try {
        const supRes = await apiFetch<{ suppliers: SupplierItem[] }>('/api/suppliers');
        setSuppliers(supRes.suppliers);
      } catch {
        setSuppliers([]);
      }
    }
  }, [hasPermission]);

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (categoryFilter) params.set('categoryId', categoryFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const qs = params.toString();
      const res = await apiFetch<{ expenses: ExpenseRecord[]; totals: ExpenseTotals }>(
        `/api/expenses${qs ? `?${qs}` : ''}`,
      );
      setExpenses(res.expenses);
      setTotals(res.totals);
      if (!search.trim() && !categoryFilter && !fromDate && !toDate) {
        void cacheRecords(localDb.cachedExpenses, res.expenses);
      }
    } catch (err) {
      const cached = await readCachedRecords<ExpenseRecord>(localDb.cachedExpenses);
      if (cached.length > 0) {
        setExpenses(cached);
        setNotice('Mode hors ligne : affichage des dépenses mémorisées localement.');
      } else {
        setError(err instanceof Error ? err.message : 'Erreur de chargement des dépenses.');
      }
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, fromDate, toDate]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadExpenses();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadExpenses]);

  const sortedCategories = useMemo(() => {
    const priority = new Map(EXPENSE_TARGET_CATEGORIES.map((name, i) => [name, i]));
    return [...categories].sort((a, b) => {
      const pa = priority.get(a.name) ?? 99;
      const pb = priority.get(b.name) ?? 99;
      return pa !== pb ? pa - pb : a.name.localeCompare(b.name, 'fr');
    });
  }, [categories]);

  const displayedExpenses = useMemo(() => {
    if (includeSupplierSettlements) return expenses;
    return expenses.filter((e) => e.sourceType !== 'ACHAT_RECEPTION');
  }, [expenses, includeSupplierSettlements]);

  const filteredTotal = useMemo(
    () =>
      displayedExpenses
        .filter((e) => e.status === 'VALIDEE')
        .reduce((sum, e) => sum + Number(e.amountXof), 0),
    [displayedExpenses],
  );

  const openCreateModal = () => {
    setFormError(null);
    setForm({
      id: null,
      label: '',
      categoryId: sortedCategories[0] ? String(sortedCategories[0].id) : '',
      amountXof: '',
      expenseDate: todayLome(),
      paymentMethod: 'ESPECES',
      supplierId: '',
      beneficiary: '',
      description: '',
      receiptData: null,
      receiptFilename: null,
    });
    setFormOpen(true);
  };

  const openEditModal = (exp: ExpenseRecord) => {
    setFormError(null);
    setForm({
      id: exp.id,
      label: exp.label,
      categoryId: String(exp.categoryId),
      amountXof: String(Math.round(Number(exp.amountXof))),
      expenseDate: exp.expenseDate,
      paymentMethod: (exp.paymentMethod as ExpenseFormState['paymentMethod']) || 'ESPECES',
      supplierId: exp.supplierId ?? '',
      beneficiary: exp.beneficiary ?? '',
      description: exp.description ?? '',
      receiptData: undefined,
      receiptFilename: exp.receiptFilename,
    });
    setFormOpen(true);
  };

  const handleReceiptChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFormError(null);
    try {
      const { dataUrl, filename } = await fileToSafeBase64(file);
      setForm((prev) => ({
        ...prev,
        receiptData: dataUrl,
        receiptFilename: filename,
      }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Justificatif invalide.');
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const amount = Number(form.amountXof);
    if (!form.label.trim() || !Number.isFinite(amount) || amount <= 0 || !form.categoryId) {
      setFormError('Veuillez renseigner le nom, la catégorie et un montant valide en FCFA.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        label: form.label.trim(),
        categoryId: Number(form.categoryId),
        amountXof: amount,
        expenseDate: form.expenseDate,
        paymentMethod: form.paymentMethod,
        supplierId: form.supplierId || null,
        beneficiary: form.beneficiary.trim() || undefined,
        description: form.description.trim() || undefined,
      };
      if (form.receiptData !== undefined) {
        payload.receiptData = form.receiptData;
        payload.receiptFilename = form.receiptFilename;
      }

      if (form.id) {
        await apiFetch(`/api/expenses/${form.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Dépense mise à jour avec traçabilité dans le journal d’audit.');
      } else {
        await apiFetch('/api/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Dépense enregistrée avec succès.');
      }

      setFormOpen(false);
      setChartRefresh((n) => n + 1);
      await loadExpenses();
    } catch (err) {
      if (!form.id && err instanceof ApiError && err.isOffline) {
        await enqueueOfflineOperation({
          entityType: 'expense',
          label: `Dépense hors ligne : ${form.label.trim()} (${Number(form.amountXof).toLocaleString('fr-FR')} FCFA)`,
          payload: {
            label: form.label.trim(),
            categoryId: Number(form.categoryId),
            amountXof: Number(form.amountXof),
            expenseDate: form.expenseDate,
            paymentMethod: form.paymentMethod,
            beneficiary: form.beneficiary.trim() || null,
            description: form.description.trim() || null,
          },
        });
        setFormOpen(false);
        setNotice('Hors ligne : dépense mise en file d’attente et synchronisée dès le retour du réseau.');
      } else {
        setFormError(err instanceof Error ? err.message : 'Échec de l’enregistrement.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewDetail = async (exp: ExpenseRecord) => {
    setDetailExpense(exp);
    setReceiptPreview(null);
    if (!exp.hasReceipt) return;
    setLoadingReceipt(true);
    try {
      const res = await apiFetch<{ receiptData: string; receiptFilename: string | null }>(
        `/api/expenses/${exp.id}/receipt`,
      );
      setReceiptPreview({ data: res.receiptData, filename: res.receiptFilename });
    } catch {
      setReceiptPreview(null);
    } finally {
      setLoadingReceipt(false);
    }
  };

  const handleConfirmVoid = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!voidTarget) return;
    setVoiding(true);
    setError(null);
    try {
      await apiFetch(`/api/expenses/${voidTarget.id}`, {
        method: 'DELETE',
        body: JSON.stringify({
          reason: voidReason.trim() || 'Annulation autorisée depuis le module Finances',
        }),
      });
      setVoidTarget(null);
      setVoidReason('');
      setNotice('Dépense annulée (conservée dans l’historique comptable).');
      await loadExpenses();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d’annuler cette dépense.');
    } finally {
      setVoiding(false);
    }
  };

  const handleExportPDF = () => {
    const subtitle =
      fromDate || toDate
        ? `Période : ${fromDate || 'début'} à ${toDate || 'aujourd’hui'}`
        : `Exporté le ${formatDateTimeLome(new Date().toISOString())}`;
    exportExpensesPDF(
      'Journal des dépenses',
      subtitle,
      displayedExpenses.map((e) => ({
        reference: e.reference,
        expenseDate: e.expenseDate,
        label: e.label,
        categoryName: e.categoryName,
        beneficiary: e.beneficiary ?? e.supplierName,
        paymentMethod: PAYMENT_METHOD_LABELS[e.paymentMethod] ?? e.paymentMethod,
        amountXof: e.amountXof,
        authorName: e.authorName,
      })),
      filteredTotal,
    );
  };

  const handleExportCSV = () => {
    exportToExcelCSV(
      `restaurant-rouge-depenses-${todayLome()}.csv`,
      [
        'Référence',
        'Date',
        'Dépense',
        'Catégorie',
        'Fournisseur / Bénéficiaire',
        'Mode de paiement',
        'Montant (FCFA)',
        'Origine',
        'Auteur',
        'Description',
      ],
      displayedExpenses.map((e) => [
        e.reference,
        e.expenseDate,
        e.label,
        e.categoryName,
        e.beneficiary ?? e.supplierName ?? '',
        PAYMENT_METHOD_LABELS[e.paymentMethod] ?? e.paymentMethod,
        Math.round(Number(e.amountXof)),
        e.sourceType,
        e.authorName,
        e.description ?? '',
      ]),
    );
  };

  return (
    <div className="animate-rr-fade space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Finances & Trésorerie · FCFA (XOF)</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Gestion des dépenses
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Charges d’exploitation suivies séparément des règlements fournisseurs (pas de double-compte COGS).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={displayedExpenses.length === 0}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] transition-colors hover:bg-white/8 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCharts((v) => !v)}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
              showCharts
                ? 'border-[#C9A24B]/60 bg-[#C9A24B]/12 text-[#E2C275]'
                : 'border-white/12 bg-white/[0.03] text-[#E4E4E7] hover:bg-white/8'
            }`}
          >
            <span>{showCharts ? 'Masquer graphiques' : 'Afficher graphiques'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            disabled={displayedExpenses.length === 0}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] transition-colors hover:bg-white/8 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>PDF</span>
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#DC2626]"
            >
              <Plus className="h-4 w-4" />
              <span>Ajouter une dépense</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[#C9A24B]/35 bg-[#C9A24B]/10 px-4 py-3 text-xs text-[#E2C275]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Fermer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]"
        >
          {error}
        </div>
      )}

      {showCharts && <ExpensesChartsPanel refreshSignal={chartRefresh} />}

      {/* Period Totals */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <TotalCard label="Aujourd’hui" value={formatXOF(totals.daily)} sub="Exploitation" />
        <TotalCard label="Cette semaine" value={formatXOF(totals.weekly)} sub="Exploitation" />
        <TotalCard label="Ce mois" value={formatXOF(totals.monthly)} sub="Exploitation" highlight />
        <TotalCard label="Cette année" value={formatXOF(totals.annual)} sub="Exploitation" />
        <TotalCard
          label="Règlements fourn."
          value={formatXOF(totals.supplierPaymentsMonthly)}
          sub="Ce mois (hors résultat)"
        />
      </section>

      {/* Filters */}
      <section className="grid grid-cols-1 gap-3 rounded-xl border border-white/8 bg-[#0E0E12] p-4 sm:grid-cols-2 lg:grid-cols-12">
        <div className="relative lg:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher libellé, référence, bénéficiaire..."
            className="min-h-[40px] w-full rounded-lg border border-white/10 bg-[#070709] pl-9 pr-3 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B]/60 focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-h-[40px] rounded-lg border border-white/10 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B]/60 focus:outline-none lg:col-span-2"
        >
          <option value="">Toutes catégories</option>
          {sortedCategories.map((cat) => (
            <option key={cat.id} value={String(cat.id)}>
              {cat.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          aria-label="Date de début"
          className="min-h-[40px] rounded-lg border border-white/10 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B]/60 focus:outline-none lg:col-span-2"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          aria-label="Date de fin"
          className="min-h-[40px] rounded-lg border border-white/10 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B]/60 focus:outline-none lg:col-span-2"
        />
        <div className="flex items-center gap-2 lg:col-span-2">
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCategoryFilter('');
              setFromDate('');
              setToDate('');
            }}
            className="min-h-[40px] flex-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs font-medium text-[#D4D4D8] hover:bg-white/8"
          >
            Réinitialiser
          </button>
          <button
            type="button"
            onClick={() => void loadExpenses()}
            aria-label="Actualiser"
            className="inline-flex min-h-[40px] w-10 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-[#E2C275] hover:bg-white/8"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/6 pt-3 text-xs text-[#A1A1AA] sm:col-span-2 lg:col-span-12">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={includeSupplierSettlements}
              onChange={(e) => setIncludeSupplierSettlements(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#070709] accent-[#C81E2B]"
            />
            <span>Afficher aussi les règlements fournisseurs (suivi de trésorerie)</span>
          </label>
          <span className="font-mono font-tabular text-[#E2C275]">
            Total filtré : {formatXOF(filteredTotal)} ({displayedExpenses.length} ligne{displayedExpenses.length > 1 ? 's' : ''})
          </span>
        </div>
      </section>

      {/* Table */}
      <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                <th className="px-4 py-3 font-medium">Réf / Date</th>
                <th className="px-4 py-3 font-medium">Dépense</th>
                <th className="px-4 py-3 font-medium">Catégorie</th>
                <th className="px-4 py-3 font-medium">Bénéficiaire</th>
                <th className="px-4 py-3 font-medium">Paiement</th>
                <th className="px-4 py-3 text-right font-medium">Montant</th>
                <th className="px-4 py-3 font-medium">Auteur</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-xs text-[#71717A]">
                    Chargement des dépenses...
                  </td>
                </tr>
              ) : displayedExpenses.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center">
                    <p className="text-sm text-[#D4D4D8]">Aucune dépense trouvée.</p>
                    <p className="mt-1 text-xs text-[#71717A]">
                      Enregistrez une charge ou modifiez les filtres de période.
                    </p>
                  </td>
                </tr>
              ) : (
                displayedExpenses.map((exp) => (
                  <tr key={exp.id} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5 align-top">
                      <p className="font-mono font-tabular text-xs font-medium text-[#E2C275]">
                        {exp.reference}
                      </p>
                      <p className="font-mono font-tabular mt-0.5 text-[11px] text-[#71717A]">
                        {exp.expenseDate}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 align-top">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-white">{exp.label}</span>
                        {exp.hasReceipt && (
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-[#C9A24B]" />
                        )}
                      </div>
                      {exp.sourceType !== 'MANUEL' && (
                        <p className="mt-0.5 text-[11px] text-[#A1A1AA]">
                          {exp.sourceType === 'ACHAT_RECEPTION'
                            ? 'Règlement fournisseur (hors double-compte résultat)'
                            : exp.sourceType === 'AVANCE'
                              ? 'Lié à une avance employé'
                              : 'Lié à un versement salaire'}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs text-[#D4D4D8]">
                      {exp.categoryName}
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs text-[#A1A1AA]">
                      {exp.beneficiary || exp.supplierName || '—'}
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs text-[#A1A1AA]">
                      {PAYMENT_METHOD_LABELS[exp.paymentMethod] ?? exp.paymentMethod}
                    </td>
                    <td className="px-4 py-3.5 text-right align-top font-mono font-tabular font-semibold text-white">
                      {formatXOF(Number(exp.amountXof))}
                    </td>
                    <td className="px-4 py-3.5 align-top text-xs text-[#A1A1AA]">
                      {exp.authorName}
                    </td>
                    <td className="px-4 py-3.5 text-right align-top">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void handleViewDetail(exp)}
                          title="Consulter les détails"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-white/8 hover:text-white"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {canManage && exp.sourceType === 'MANUEL' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(exp)}
                              title="Modifier"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#E2C275] hover:bg-white/8"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(exp);
                                setVoidReason('');
                              }}
                              title="Annuler la dépense"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#FCA5A5] hover:bg-[#C81E2B]/15"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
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

      {/* Create / Edit Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-5 flex items-center justify-between border-b border-white/8 pb-4">
              <h2 className="font-display text-xl font-semibold text-white">
                {form.id ? 'Modifier la dépense' : 'Nouvelle dépense'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1 text-[#A1A1AA] hover:bg-white/8 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-3 py-2 text-xs text-[#FCA5A5]">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                  Nom de la dépense *
                </label>
                <input
                  type="text"
                  required
                  value={form.label}
                  onChange={(e) => setForm((p) => ({ ...p, label: e.target.value }))}
                  placeholder="Ex. Recharge gaz cuisine, Facture électricité..."
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Catégorie *
                  </label>
                  <select
                    required
                    value={form.categoryId}
                    onChange={(e) => setForm((p) => ({ ...p, categoryId: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    <option value="">Sélectionner...</option>
                    {sortedCategories.map((cat) => (
                      <option key={cat.id} value={String(cat.id)}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Montant (FCFA) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    value={form.amountXof}
                    onChange={(e) => setForm((p) => ({ ...p, amountXof: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={form.expenseDate}
                    onChange={(e) => setForm((p) => ({ ...p, expenseDate: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Mode de paiement *
                  </label>
                  <select
                    value={form.paymentMethod}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        paymentMethod: e.target.value as ExpenseFormState['paymentMethod'],
                      }))
                    }
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Fournisseur (optionnel)
                  </label>
                  <select
                    value={form.supplierId}
                    onChange={(e) => setForm((p) => ({ ...p, supplierId: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    <option value="">Aucun fournisseur lié</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                    Bénéficiaire
                  </label>
                  <input
                    type="text"
                    value={form.beneficiary}
                    onChange={(e) => setForm((p) => ({ ...p, beneficiary: e.target.value }))}
                    placeholder="Nom du prestataire ou personne"
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Précisions utiles pour le contrôle comptable..."
                  className="w-full rounded-lg border border-white/12 bg-[#070709] px-3 py-2 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#D4D4D8]">
                  Justificatif photo ou PDF (max 1 Mo)
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) => void handleReceiptChange(e)}
                  className="block w-full text-xs text-[#A1A1AA] file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white hover:file:bg-white/15"
                />
                {form.receiptFilename && (
                  <p className="mt-1.5 text-[11px] text-[#E2C275]">
                    Pièce jointe : {form.receiptFilename}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2.5 border-t border-white/8 pt-4">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[42px] rounded-lg border border-white/12 px-4 text-sm text-[#D4D4D8] hover:bg-white/8"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[42px] rounded-lg bg-[#C81E2B] px-5 text-sm font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50"
                >
                  {submitting ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail & Receipt Modal */}
      {detailExpense && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <div>
                <p className="font-mono font-tabular text-xs text-[#E2C275]">
                  {detailExpense.reference}
                </p>
                <h2 className="font-display text-lg font-semibold text-white">
                  {detailExpense.label}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailExpense(null)}
                className="rounded-lg p-1 text-[#A1A1AA] hover:bg-white/8"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-[#71717A]">Montant</dt>
                <dd className="font-mono font-tabular mt-0.5 text-base font-semibold text-white">
                  {formatXOF(Number(detailExpense.amountXof))}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717A]">Catégorie</dt>
                <dd className="mt-0.5 text-[#F5F5F7]">{detailExpense.categoryName}</dd>
              </div>
              <div>
                <dt className="text-[#71717A]">Date & enregistrement</dt>
                <dd className="font-mono font-tabular mt-0.5 text-[#D4D4D8]">
                  {formatDateTimeLome(detailExpense.expenseTime || detailExpense.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717A]">Paiement</dt>
                <dd className="mt-0.5 text-[#D4D4D8]">
                  {PAYMENT_METHOD_LABELS[detailExpense.paymentMethod] ?? detailExpense.paymentMethod}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717A]">Bénéficiaire / Fournisseur</dt>
                <dd className="mt-0.5 text-[#D4D4D8]">
                  {detailExpense.beneficiary || detailExpense.supplierName || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717A]">Auteur</dt>
                <dd className="mt-0.5 text-[#D4D4D8]">{detailExpense.authorName}</dd>
              </div>
            </dl>
            {detailExpense.description && (
              <div className="mt-4 rounded-lg border border-white/8 bg-[#070709] p-3 text-xs text-[#D4D4D8]">
                {detailExpense.description}
              </div>
            )}
            <div className="mt-4 border-t border-white/8 pt-4">
              <p className="mb-2 text-xs font-medium text-[#A1A1AA]">Justificatif</p>
              {loadingReceipt ? (
                <p className="text-xs text-[#71717A]">Chargement du justificatif...</p>
              ) : receiptPreview ? (
                (() => {
                  const raw = receiptPreview.data.trim();
                  const isSafePdf = raw.startsWith('data:application/pdf;base64,');
                  const isSafeImg =
                    raw.startsWith('data:image/jpeg;base64,') ||
                    raw.startsWith('data:image/jpg;base64,') ||
                    raw.startsWith('data:image/png;base64,') ||
                    raw.startsWith('data:image/webp;base64,') ||
                    raw.startsWith('https://');
                  if (isSafePdf) {
                    return (
                      <a
                        href={raw}
                        download={receiptPreview.filename ?? 'justificatif.pdf'}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-4 py-2 text-xs font-medium text-[#E2C275]"
                      >
                        <Download className="h-4 w-4" />
                        <span>Télécharger {receiptPreview.filename ?? 'le PDF'}</span>
                      </a>
                    );
                  }
                  if (isSafeImg) {
                    return (
                      <img
                        src={raw}
                        alt={receiptPreview.filename ?? 'Justificatif'}
                        className="max-h-72 w-full rounded-lg border border-white/10 object-contain"
                      />
                    );
                  }
                  return <p className="text-xs text-[#F87171]">Format de justificatif non pris en charge.</p>;
                })()
              ) : (
                <p className="text-xs text-[#71717A]">Aucun justificatif joint.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Void Confirmation Modal */}
      {voidTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmVoid}
            className="w-full max-w-md rounded-2xl border border-[#C81E2B]/40 bg-[#0E0E12] p-6"
          >
            <h2 className="font-display text-lg font-semibold text-white">
              Annuler cette dépense ?
            </h2>
            <p className="mt-2 text-xs text-[#A1A1AA]">
              La dépense <span className="text-white">{voidTarget.label}</span> (
              <span className="font-mono font-tabular text-[#E2C275]">
                {formatXOF(Number(voidTarget.amountXof))}
              </span>
              ) sera retirée des totaux mais conservée dans le journal d’audit.
            </p>
            <label className="mt-4 block text-xs font-medium text-[#D4D4D8]">
              Motif d’annulation *
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Ex. Saisie en double, montant erroné..."
              className="mt-1.5 min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C81E2B] focus:outline-none"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]"
              >
                Fermer
              </button>
              <button
                type="submit"
                disabled={voiding}
                className="min-h-[40px] rounded-lg bg-[#C81E2B] px-4 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50"
              >
                {voiding ? 'Annulation...' : 'Confirmer l’annulation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const TotalCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}> = ({ label, value, sub, highlight = false }) => (
  <article
    className={`rounded-xl border p-4 ${
      highlight ? 'border-[#C9A24B]/35 bg-[#12100C]' : 'border-white/8 bg-[#0E0E12]'
    }`}
  >
    <p className="text-[11px] font-medium text-[#A1A1AA]">{label}</p>
    <p className="font-mono font-tabular mt-1.5 text-lg font-semibold text-white">{value}</p>
    <p className="mt-0.5 text-[11px] text-[#71717A]">{sub}</p>
  </article>
);
