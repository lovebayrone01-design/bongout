import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Copy,
  Edit3,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { fileToSafeBase64 } from '../lib/exports';
import { formatXOF } from '../lib/format';
import type { ProductItem, RecipeItem } from '../types/app';
import { ExpensesChartsPanel } from '../components/charts/ExpensesChartsPanel';
import { ImcTrackerPanel } from '../components/imc/ImcTrackerPanel';
import { cacheRecords, localDb, readCachedRecords } from '../lib/db-local';

interface IngredientDraft {
  productId: string;
  quantity: string;
  unit: string;
}

export const RecipesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('recipes.manage');
  const canViewExpenses = hasPermission('expenses.view') || hasPermission('finance.view');
  const canViewImc = hasPermission('imc.view');
  const canManageImc = hasPermission('imc.manage');

  const [activeTab, setActiveTab] = useState<'recipes' | 'expenses' | 'imc'>('recipes');
  const [recipes, setRecipes] = useState<RecipeItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [showArchived, setShowArchived] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RecipeItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    description: '',
    yieldQuantity: '1',
    salePriceXof: '',
    instructions: '',
    photoData: undefined as string | null | undefined,
  });
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [recRes, prodRes] = await Promise.all([
        apiFetch<{ recipes: RecipeItem[] }>(`/api/recipes?archived=${showArchived ? 'true' : 'false'}`),
        hasPermission('stock.view') || hasPermission('products.view')
          ? apiFetch<{ products: ProductItem[] }>('/api/products')
          : Promise.resolve({ products: [] }),
      ]);
      setRecipes(recRes.recipes);
      setProducts(prodRes.products);
      void cacheRecords(localDb.cachedRecipes, recRes.recipes);
      if (prodRes.products.length > 0) {
        void cacheRecords(localDb.cachedProducts, prodRes.products);
      }
    } catch (err) {
      const cachedRecs = await readCachedRecords<RecipeItem>(localDb.cachedRecipes);
      const cachedProds = await readCachedRecords<ProductItem>(localDb.cachedProducts);
      if (cachedRecs.length > 0) {
        setRecipes(cachedRecs);
        setProducts(cachedProds);
        setNotice('Mode hors ligne : affichage des recettes enregistrées localement.');
      } else {
        setError(err instanceof Error ? err.message : 'Erreur de chargement des recettes.');
      }
    } finally {
      setLoading(false);
    }
  }, [showArchived, hasPermission]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // Live profitability preview inside modal
  const liveCalc = useMemo(() => {
    const totalCost = ingredients.reduce((sum, line) => {
      const p = productMap.get(line.productId);
      const unitCost = p ? Number(p.unitCostXof) : 0;
      const qty = Number(line.quantity) || 0;
      return sum + unitCost * qty;
    }, 0);
    const yieldQty = Math.max(0.01, Number(form.yieldQuantity) || 1);
    const costPerPortion = totalCost / yieldQty;
    const salePrice = Number(form.salePriceXof) || 0;
    const margin = salePrice - costPerPortion;
    const marginPct = salePrice > 0 ? (margin / salePrice) * 100 : 0;
    return { totalCost, costPerPortion, salePrice, margin, marginPct };
  }, [ingredients, productMap, form.yieldQuantity, form.salePriceXof]);

  const openNew = () => {
    setEditing(null);
    setFormError(null);
    const firstProd = products[0];
    setForm({
      name: '',
      description: '',
      yieldQuantity: '1',
      salePriceXof: '',
      instructions: '',
      photoData: null,
    });
    setIngredients(
      firstProd ? [{ productId: firstProd.id, quantity: '0.25', unit: firstProd.unit }] : [],
    );
    setModalOpen(true);
  };

  const openEdit = (r: RecipeItem) => {
    setEditing(r);
    setFormError(null);
    setForm({
      name: r.name,
      description: r.description ?? '',
      yieldQuantity: String(Number(r.yieldQuantity)),
      salePriceXof: String(Math.round(Number(r.salePriceXof))),
      instructions: r.instructions ?? '',
      photoData: undefined,
    });
    setIngredients(
      r.ingredients.map((i) => ({
        productId: i.productId,
        quantity: String(Number(i.quantity)),
        unit: i.unit,
      })),
    );
    setModalOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const { dataUrl } = await fileToSafeBase64(file);
      setForm((f) => ({ ...f, photoData: dataUrl }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Image invalide.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const validIngs = ingredients
      .filter((i) => i.productId && Number(i.quantity) > 0)
      .map((i) => ({
        productId: i.productId,
        quantity: Number(i.quantity),
        unit: i.unit.trim() || 'unité',
      }));
    if (validIngs.length === 0) {
      setFormError('Ajoutez au moins un ingrédient valide issu du stock.');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        yieldQuantity: Number(form.yieldQuantity || 1),
        salePriceXof: Number(form.salePriceXof || 0),
        instructions: form.instructions.trim() || undefined,
        ingredients: validIngs,
      };
      if (form.photoData !== undefined) {
        payload.photoData = form.photoData;
      }

      if (editing) {
        await apiFetch(`/api/recipes/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Recette mise à jour et rentabilité recalculée.');
      } else {
        await apiFetch('/api/recipes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Recette créée avec calcul automatique du coût matière.');
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (r: RecipeItem) => {
    try {
      await apiFetch(`/api/recipes/${r.id}/duplicate`, { method: 'POST' });
      setNotice(`Recette « ${r.name} » dupliquée.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Duplication impossible.');
    }
  };

  const handleToggleArchive = async (r: RecipeItem) => {
    try {
      await apiFetch(`/api/recipes/${r.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ isArchived: !r.isArchived }),
      });
      setNotice(r.isArchived ? 'Recette restaurée.' : 'Recette archivée.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Fiches techniques & Rentabilité</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Mes recettes culinaires
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Coûts automatiquement recalculés dès que le prix d’achat d’un ingrédient change en stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'recipes' && (
            <>
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`min-h-[40px] rounded-lg border px-3.5 text-xs font-medium transition-colors ${
                  showArchived
                    ? 'border-[#C9A24B]/50 bg-[#C9A24B]/12 text-[#E2C275]'
                    : 'border-white/12 bg-white/[0.03] text-[#D4D4D8] hover:bg-white/8'
                }`}
              >
                {showArchived ? 'Afficher actives uniquement' : 'Inclure les archivées'}
              </button>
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
                  disabled={products.length === 0}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" />
                  <span>Nouvelle recette</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Segmented Section Tabs (Phase 3: Dépenses & Suivi IMC strictly separated) */}
      <div className="flex flex-wrap gap-2 border-b border-white/8 pb-3" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'recipes'}
          onClick={() => setActiveTab('recipes')}
          className={`min-h-[38px] rounded-lg border px-4 text-xs font-semibold transition ${
            activeTab === 'recipes'
              ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
              : 'border-white/10 bg-[#0E0E12] text-white/65 hover:text-white'
          }`}
        >
          Recettes
        </button>
        {canViewExpenses && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'expenses'}
            onClick={() => setActiveTab('expenses')}
            className={`min-h-[38px] rounded-lg border px-4 text-xs font-semibold transition ${
              activeTab === 'expenses'
                ? 'border-[#C81E2B] bg-[#C81E2B]/20 text-white'
                : 'border-white/10 bg-[#0E0E12] text-white/65 hover:text-white'
            }`}
          >
            Dépenses
          </button>
        )}
        {canViewImc && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'imc'}
            onClick={() => setActiveTab('imc')}
            className={`min-h-[38px] rounded-lg border px-4 text-xs font-semibold transition ${
              activeTab === 'imc'
                ? 'border-[#C9A24B] bg-[#C9A24B]/15 text-[#E2C275]'
                : 'border-white/10 bg-[#0E0E12] text-white/65 hover:text-white'
            }`}
          >
            Suivi IMC (Confidentiel)
          </button>
        )}
      </div>

      {activeTab === 'expenses' && canViewExpenses && (
        <ExpensesChartsPanel title="Dépenses — Suivi graphique (Mes Recettes)" />
      )}

      {activeTab === 'imc' && canViewImc && (
        <ImcTrackerPanel canManage={canManageImc} />
      )}

      {activeTab === 'recipes' && (
        <>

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

      {products.length === 0 && !loading && (
        <div className="rounded-xl border border-[#C9A24B]/30 bg-[#12100C] p-4 text-xs text-[#E2C275]">
          Ajoutez d’abord des ingrédients dans le module Stocks afin de créer des fiches recettes liées à l’inventaire.
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-64 animate-pulse rounded-xl border border-white/8 bg-[#0E0E12]" />
          ))}
        </div>
      ) : recipes.length === 0 ? (
        <div className="rounded-xl border border-white/8 bg-[#0E0E12] py-16 text-center text-sm text-[#A1A1AA]">
          Aucune recette enregistrée.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {recipes.map((r) => {
            const marginPct = Number(r.marginPercent);
            const margin = Number(r.profitMarginXof);
            return (
              <article
                key={r.id}
                className={`flex flex-col overflow-hidden rounded-xl border bg-[#0E0E12] ${
                  r.isArchived ? 'border-white/5 opacity-70' : 'border-white/8'
                }`}
              >
                {r.photoData ? (
                  <img
                    src={r.photoData}
                    alt={r.name}
                    className="h-40 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-28 items-center justify-center bg-[#09090C] text-[#71717A]">
                    <UtensilsCrossed className="h-8 w-8 opacity-40" />
                  </div>
                )}

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-lg font-semibold text-white">{r.name}</h3>
                        <p className="text-[11px] text-[#71717A]">
                          {Number(r.yieldQuantity)} portion{Number(r.yieldQuantity) > 1 ? 's' : ''} ·{' '}
                          {r.ingredients.length} ingrédient{r.ingredients.length > 1 ? 's' : ''}
                          {r.isArchived ? ' · Archivée' : ''}
                        </p>
                      </div>
                    </div>
                    {r.description && (
                      <p className="mt-2 line-clamp-2 text-xs text-[#A1A1AA]">{r.description}</p>
                    )}

                    <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/8 pt-3 text-xs">
                      <div>
                        <dt className="text-[#71717A]">Coût / portion</dt>
                        <dd className="font-mono font-tabular mt-0.5 text-[#D4D4D8]">
                          {formatXOF(Number(r.costPerPortionXof))}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A]">Prix de vente</dt>
                        <dd className="font-mono font-tabular mt-0.5 font-semibold text-white">
                          {formatXOF(Number(r.salePriceXof))}
                        </dd>
                      </div>
                      <div className="col-span-2 flex items-center justify-between border-t border-white/6 pt-2">
                        <dt className="text-[#A1A1AA]">Marge brute</dt>
                        <dd
                          className={`font-mono font-tabular font-semibold ${
                            margin >= 0 ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                          }`}
                        >
                          {formatXOF(margin)} ({marginPct.toFixed(1)}%)
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {canManage && (
                    <div className="mt-4 flex items-center justify-end gap-1.5 border-t border-white/8 pt-3">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        title="Modifier"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#E2C275] hover:bg-white/8"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDuplicate(r)}
                        title="Dupliquer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#D4D4D8] hover:bg-white/8"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleArchive(r)}
                        title={r.isArchived ? 'Restaurer' : 'Archiver'}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-white/8"
                      >
                        {r.isArchived ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Create / Edit Recipe Modal with Live Profitability Calculator */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                {editing ? 'Modifier la recette' : 'Nouvelle fiche recette'}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {formError && (
              <div className="mb-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-3 py-2 text-xs text-[#FCA5A5]">
                {formError}
              </div>
            )}
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Nom du plat *</label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Ex. Poulet braisé spécial Chez Le Boss"
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Nombre de portions produites *</label>
                  <input
                    type="number"
                    min="0.1"
                    step="0.1"
                    required
                    value={form.yieldQuantity}
                    onChange={(e) => setForm((f) => ({ ...f, yieldQuantity: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Prix de vente / portion (FCFA) *</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={form.salePriceXof}
                    onChange={(e) => setForm((f) => ({ ...f, salePriceXof: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Description</label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
                />
              </div>

              {/* Ingredients Builder */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#D4D4D8]">Ingrédients (liés aux stocks)</label>
                  <button
                    type="button"
                    onClick={() => {
                      const p = products[0];
                      if (!p) return;
                      setIngredients((prev) => [
                        ...prev,
                        { productId: p.id, quantity: '0.1', unit: p.unit },
                      ]);
                    }}
                    className="text-xs font-medium text-[#E2C275] hover:text-white"
                  >
                    + Ajouter un ingrédient
                  </button>
                </div>
                {ingredients.map((line, idx) => {
                  const p = productMap.get(line.productId);
                  const lineCost = (p ? Number(p.unitCostXof) : 0) * (Number(line.quantity) || 0);
                  return (
                    <div key={idx} className="grid grid-cols-12 items-center gap-2">
                      <select
                        value={line.productId}
                        onChange={(e) => {
                          const selected = productMap.get(e.target.value);
                          setIngredients((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    productId: e.target.value,
                                    unit: selected?.unit ?? l.unit,
                                  }
                                : l,
                            ),
                          );
                        }}
                        className="col-span-5 min-h-[38px] rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                      >
                        {products.map((prod) => (
                          <option key={prod.id} value={prod.id}>
                            {prod.name} ({formatXOF(Number(prod.unitCostXof))}/{prod.unit})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min="0.001"
                        step="0.001"
                        value={line.quantity}
                        onChange={(e) =>
                          setIngredients((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)),
                          )
                        }
                        className="col-span-2 min-h-[38px] rounded-lg border border-white/12 bg-[#070709] px-2 font-mono font-tabular text-xs text-white"
                      />
                      <span className="col-span-1 text-[11px] text-[#A1A1AA]">{line.unit}</span>
                      <span className="col-span-3 text-right font-mono font-tabular text-xs text-[#E2C275]">
                        {formatXOF(lineCost)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setIngredients((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-1 flex justify-center text-[#FCA5A5]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Live Profitability Panel */}
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#C9A24B]/30 bg-[#12100C] p-4 sm:grid-cols-4">
                <div>
                  <p className="text-[10px] text-[#A1A1AA]">Coût total recette</p>
                  <p className="font-mono font-tabular text-sm font-semibold text-white">
                    {formatXOF(liveCalc.totalCost)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#A1A1AA]">Coût / portion</p>
                  <p className="font-mono font-tabular text-sm font-semibold text-[#E2C275]">
                    {formatXOF(liveCalc.costPerPortion)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#A1A1AA]">Marge brute / portion</p>
                  <p
                    className={`font-mono font-tabular text-sm font-semibold ${
                      liveCalc.margin >= 0 ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                    }`}
                  >
                    {formatXOF(liveCalc.margin)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-[#A1A1AA]">Taux de marge</p>
                  <p
                    className={`font-mono font-tabular text-sm font-semibold ${
                      liveCalc.marginPct >= 30
                        ? 'text-[#86EFAC]'
                        : liveCalc.marginPct >= 0
                          ? 'text-[#E2C275]'
                          : 'text-[#FCA5A5]'
                    }`}
                  >
                    {liveCalc.marginPct.toFixed(1)}%
                  </p>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Instructions de préparation</label>
                <textarea
                  rows={2}
                  value={form.instructions}
                  onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                  className="w-full rounded-lg border border-white/12 bg-[#070709] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Photographie du plat</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="block w-full text-xs text-[#A1A1AA] file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={saving} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {saving ? 'Enregistrement...' : 'Enregistrer la recette'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
