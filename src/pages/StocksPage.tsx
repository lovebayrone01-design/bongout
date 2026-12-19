import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Edit3,
  Package,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiFetch } from '../lib/api';
import { cacheRecords, localDb, readCachedRecords } from '../lib/db-local';
import { enqueueOfflineOperation } from '../lib/sync-engine';
import { fileToSafeBase64 } from '../lib/exports';
import {
  PRODUCT_CATEGORIES,
  formatDateTimeLome,
  formatXOF,
} from '../lib/format';
import type {
  ProductItem,
  StockMovementItem,
  SupplierItem,
} from '../types/app';

function todayLome(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lome' }).format(new Date());
}

const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  ENTREE: 'Entrée',
  SORTIE: 'Sortie',
  INVENTAIRE: 'Inventaire physique',
  PERTE: 'Perte / Casse',
  AJUSTEMENT: 'Ajustement',
  VENTE: 'Déduction vente',
  RETOUR: 'Retour annulation',
};

interface ProductSummary {
  totalProducts: number;
  stockValueXof: number;
  lowStockCount: number;
  outOfStockCount: number;
  expiredCount: number;
  expiringSoonCount: number;
}

export const StocksPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('stock.manage');
  const canOverride = hasPermission('stock.override');

  const [tab, setTab] = useState<'products' | 'movements'>('products');
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [summary, setSummary] = useState<ProductSummary>({
    totalProducts: 0,
    stockValueXof: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    expiredCount: 0,
    expiringSoonCount: 0,
  });
  const [movements, setMovements] = useState<StockMovementItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [alertOnly, setAlertOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [prodError, setProdError] = useState<string | null>(null);
  const [savingProd, setSavingProd] = useState(false);
  const [prodForm, setProdForm] = useState({
    name: '',
    category: PRODUCT_CATEGORIES[0] as string,
    unit: 'kg',
    unitCostXof: '',
    salePriceXof: '0',
    initialStock: '0',
    minStockAlert: '5',
    supplierId: '',
    entryDate: todayLome(),
    expiryDate: '',
    isSellable: false,
    isIngredient: true,
    photoData: undefined as string | null | undefined,
  });

  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [savingMove, setSavingMove] = useState(false);
  const [moveForm, setMoveForm] = useState({
    productId: '',
    movementType: 'ENTREE' as 'ENTREE' | 'SORTIE' | 'INVENTAIRE' | 'PERTE' | 'AJUSTEMENT',
    quantity: '',
    unitCostXof: '',
    reason: '',
    notes: '',
    allowNegativeOverride: false,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, mRes] = await Promise.all([
        apiFetch<{ products: ProductItem[]; summary: ProductSummary }>('/api/products'),
        hasPermission('stock.view')
          ? apiFetch<{ movements: StockMovementItem[] }>('/api/stock-movements')
          : Promise.resolve({ movements: [] }),
      ]);
      setProducts(pRes.products);
      setSummary(pRes.summary);
      setMovements(mRes.movements);
      void cacheRecords(localDb.cachedProducts, pRes.products);
    } catch (err) {
      const cached = await readCachedRecords<ProductItem>(localDb.cachedProducts);
      if (cached.length > 0) {
        setProducts(cached);
        setNotice('Mode hors ligne : affichage des produits mémorisés localement.');
      } else {
        setError(err instanceof Error ? err.message : 'Erreur de chargement du stock.');
      }
    } finally {
      setLoading(false);
    }
  }, [hasPermission]);

  useEffect(() => {
    void loadAll();
    if (hasPermission('suppliers.view')) {
      apiFetch<{ suppliers: SupplierItem[] }>('/api/suppliers')
        .then((r) => setSuppliers(r.suppliers))
        .catch(() => setSuppliers([]));
    }
  }, [loadAll, hasPermission]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter && p.category !== catFilter) return false;
      if (alertOnly && !p.isOut && !p.isLow && !p.isExpired && !p.isExpiringSoon) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !(p.supplierName ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, search, catFilter, alertOnly]);

  const openNewProduct = () => {
    setEditingProduct(null);
    setProdError(null);
    setProdForm({
      name: '',
      category: PRODUCT_CATEGORIES[0],
      unit: 'kg',
      unitCostXof: '',
      salePriceXof: '0',
      initialStock: '0',
      minStockAlert: '5',
      supplierId: '',
      entryDate: todayLome(),
      expiryDate: '',
      isSellable: false,
      isIngredient: true,
      photoData: null,
    });
    setProductModalOpen(true);
  };

  const openEditProduct = (p: ProductItem) => {
    setEditingProduct(p);
    setProdError(null);
    setProdForm({
      name: p.name,
      category: p.category,
      unit: p.unit,
      unitCostXof: String(Math.round(Number(p.unitCostXof))),
      salePriceXof: String(Math.round(Number(p.salePriceXof))),
      initialStock: String(Number(p.currentStock)),
      minStockAlert: String(Number(p.minStockAlert)),
      supplierId: p.supplierId ?? '',
      entryDate: p.entryDate ?? todayLome(),
      expiryDate: p.expiryDate ?? '',
      isSellable: p.isSellable,
      isIngredient: p.isIngredient,
      photoData: undefined,
    });
    setProductModalOpen(true);
  };

  const openMovementModal = (product?: ProductItem) => {
    setMoveError(null);
    setMoveForm({
      productId: product?.id ?? (products[0]?.id ?? ''),
      movementType: 'ENTREE',
      quantity: '',
      unitCostXof: product ? String(Math.round(Number(product.unitCostXof))) : '',
      reason: '',
      notes: '',
      allowNegativeOverride: false,
    });
    setMoveModalOpen(true);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProdError('Sélectionnez une image (JPEG, PNG ou WebP).');
      return;
    }
    try {
      const { dataUrl } = await fileToSafeBase64(file);
      setProdForm((p) => ({ ...p, photoData: dataUrl }));
    } catch (err) {
      setProdError(err instanceof Error ? err.message : 'Image invalide.');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdError(null);
    setSavingProd(true);
    try {
      const payload: Record<string, unknown> = {
        name: prodForm.name.trim(),
        category: prodForm.category,
        unit: prodForm.unit.trim(),
        unitCostXof: Number(prodForm.unitCostXof || 0),
        salePriceXof: Number(prodForm.salePriceXof || 0),
        minStockAlert: Number(prodForm.minStockAlert || 0),
        supplierId: prodForm.supplierId || null,
        entryDate: prodForm.entryDate || null,
        expiryDate: prodForm.expiryDate || null,
        isSellable: prodForm.isSellable,
        isIngredient: prodForm.isIngredient,
      };
      if (prodForm.photoData !== undefined) {
        payload.photoData = prodForm.photoData;
      }

      if (editingProduct) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setNotice('Produit mis à jour (coûts des recettes recalculés automatiquement si le prix a changé).');
      } else {
        payload.initialStock = Number(prodForm.initialStock || 0);
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Produit ajouté au catalogue et initialisé en stock.');
      }

      setProductModalOpen(false);
      await loadAll();
    } catch (err) {
      setProdError(err instanceof Error ? err.message : 'Échec de sauvegarde.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setMoveError(null);
    setSavingMove(true);
    try {
      const payload: Record<string, unknown> = {
        productId: moveForm.productId,
        movementType: moveForm.movementType,
        quantity: Number(moveForm.quantity),
        reason: moveForm.reason.trim(),
        notes: moveForm.notes.trim() || undefined,
        allowNegativeOverride: moveForm.allowNegativeOverride,
      };
      if (moveForm.movementType === 'ENTREE' && moveForm.unitCostXof !== '') {
        payload.unitCostXof = Number(moveForm.unitCostXof);
      }

      await apiFetch('/api/stock-movements', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setNotice('Mouvement de stock enregistré avec référence unique.');
      setMoveModalOpen(false);
      await loadAll();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.isOffline &&
        moveForm.movementType !== 'INVENTAIRE'
      ) {
        const prodName = products.find((p) => p.id === moveForm.productId)?.name ?? 'Article';
        await enqueueOfflineOperation({
          entityType: 'stock_movement',
          label: `${moveForm.movementType} ${prodName} (${moveForm.quantity})`,
          payload: {
            productId: moveForm.productId,
            movementType: moveForm.movementType,
            quantity: Number(moveForm.quantity),
            reason: moveForm.reason.trim(),
            notes: moveForm.notes.trim() || null,
          },
        });
        setMoveModalOpen(false);
        setNotice('Hors ligne : mouvement de stock enregistré localement en attente de synchronisation.');
      } else {
        setMoveError(err instanceof Error ? err.message : 'Mouvement refusé.');
      }
    } finally {
      setSavingMove(false);
    }
  };

  const selectedMoveProduct = products.find((p) => p.id === moveForm.productId);

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Approvisionnement & Inventaire</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Gestion des stocks
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Aucune modification silencieuse : toute variation passe par un mouvement tracé et horodaté.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && products.length > 0 && (
            <button
              type="button"
              onClick={() => openMovementModal()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-4 py-2 text-xs font-medium text-[#E2C275] hover:bg-[#C9A24B]/20"
            >
              <ArrowLeftRight className="h-4 w-4" />
              <span>Mouvement / Inventaire</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={openNewProduct}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
            >
              <Plus className="h-4 w-4" />
              <span>Nouveau produit</span>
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

      {/* KPI Cards */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#C9A24B]/30 bg-[#12100C] p-4">
          <p className="text-[11px] text-[#A1A1AA]">Valeur du stock</p>
          <p className="font-mono font-tabular mt-1.5 text-xl font-semibold text-white">
            {formatXOF(summary.stockValueXof)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#71717A]">{summary.totalProducts} produits actifs</p>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0E0E12] p-4">
          <p className="text-[11px] text-[#A1A1AA]">Stocks faibles</p>
          <p className="font-mono font-tabular mt-1.5 text-xl font-semibold text-[#E2C275]">
            {summary.lowStockCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#71717A]">Sous le seuil minimal</p>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0E0E12] p-4">
          <p className="text-[11px] text-[#A1A1AA]">Ruptures</p>
          <p className="font-mono font-tabular mt-1.5 text-xl font-semibold text-[#FCA5A5]">
            {summary.outOfStockCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#71717A]">Quantité ≤ 0</p>
        </div>
        <div className="rounded-xl border border-white/8 bg-[#0E0E12] p-4">
          <p className="text-[11px] text-[#A1A1AA]">Expirés / Bientôt</p>
          <p className="font-mono font-tabular mt-1.5 text-xl font-semibold text-white">
            {summary.expiredCount}{' '}
            <span className="text-sm font-normal text-[#71717A]">/ {summary.expiringSoonCount}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[#71717A]">Échéance sous 7 jours</p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-white/10 bg-[#0E0E12] p-1">
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
              tab === 'products' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            Produits ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
              tab === 'movements' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            Mouvements ({movements.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-[#D4D4D8] hover:bg-white/8"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {tab === 'products' ? (
        <>
          <div className="flex flex-col gap-3 rounded-xl border border-white/8 bg-[#0E0E12] p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un produit, SKU ou fournisseur..."
                className="min-h-[40px] w-full rounded-lg border border-white/10 bg-[#070709] pl-9 pr-3 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="min-h-[40px] rounded-lg border border-white/10 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
            >
              <option value="">Toutes catégories</option>
              {PRODUCT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#D4D4D8]">
              <input
                type="checkbox"
                checked={alertOnly}
                onChange={(e) => setAlertOnly(e.target.checked)}
                className="h-4 w-4 accent-[#C81E2B]"
              />
              <span>Alertes uniquement</span>
            </label>
          </div>

          <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                    <th className="px-4 py-3 font-medium">Produit</th>
                    <th className="px-4 py-3 font-medium">Catégorie</th>
                    <th className="px-4 py-3 text-right font-medium">Stock dispo</th>
                    <th className="px-4 py-3 text-right font-medium">Prix d’achat</th>
                    <th className="px-4 py-3 text-right font-medium">Valeur</th>
                    <th className="px-4 py-3 font-medium">Péremption</th>
                    <th className="px-4 py-3 font-medium">État</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/6">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-xs text-[#71717A]">
                        Chargement du stock...
                      </td>
                    </tr>
                  ) : filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-sm text-[#A1A1AA]">
                        Aucun produit trouvé.
                      </td>
                    </tr>
                  ) : (
                    filteredProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {p.photoData ? (
                              <img
                                src={p.photoData}
                                alt={p.name}
                                className="h-9 w-9 shrink-0 rounded-lg border border-white/10 object-cover"
                              />
                            ) : (
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/[0.03] text-[#71717A]">
                                <Package className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-medium text-white">{p.name}</p>
                              <p className="font-mono font-tabular text-[11px] text-[#71717A]">
                                {p.sku}
                                {p.supplierName ? ` · ${p.supplierName}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#D4D4D8]">{p.category}</td>
                        <td className="px-4 py-3 text-right font-mono font-tabular">
                          <span className={p.isOut ? 'text-[#FCA5A5]' : p.isLow ? 'text-[#E2C275]' : 'text-white'}>
                            {Number(p.currentStock)} {p.unit}
                          </span>
                          <p className="text-[10px] text-[#71717A]">
                            Seuil : {Number(p.minStockAlert)}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-[#D4D4D8]">
                          {formatXOF(Number(p.unitCostXof))}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-tabular text-xs font-medium text-white">
                          {formatXOF(p.stockValueXof)}
                        </td>
                        <td className="px-4 py-3 font-mono font-tabular text-xs text-[#A1A1AA]">
                          {p.expiryDate || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {p.isExpired ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#FCA5A5]">
                              <AlertTriangle className="h-3.5 w-3.5" /> Expiré
                            </span>
                          ) : p.isOut ? (
                            <span className="font-medium text-[#FCA5A5]">Rupture</span>
                          ) : p.isLow ? (
                            <span className="font-medium text-[#E2C275]">Stock faible</span>
                          ) : p.isExpiringSoon ? (
                            <span className="font-medium text-[#E2C275]">Expire bientôt</span>
                          ) : (
                            <span className="text-[#86EFAC]">Normal</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canManage && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openMovementModal(p)}
                                title="Enregistrer un mouvement"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#E2C275] hover:bg-white/8"
                              >
                                <ArrowLeftRight className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditProduct(p)}
                                title="Modifier la fiche produit"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#D4D4D8] hover:bg-white/8"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        <section className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/8 text-xs text-[#A1A1AA]">
                  <th className="px-4 py-3 font-medium">Réf / Date</th>
                  <th className="px-4 py-3 font-medium">Produit</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 text-right font-medium">Variation</th>
                  <th className="px-4 py-3 text-right font-medium">Avant → Après</th>
                  <th className="px-4 py-3 font-medium">Motif</th>
                  <th className="px-4 py-3 font-medium">Auteur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {movements.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-sm text-[#A1A1AA]">
                      Aucun mouvement enregistré pour le moment.
                    </td>
                  </tr>
                ) : (
                  movements.map((m) => {
                    const delta = Number(m.quantity);
                    return (
                      <tr key={m.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3">
                          <p className="font-mono font-tabular text-xs text-[#E2C275]">
                            {m.movementRef || '—'}
                          </p>
                          <p className="font-mono font-tabular text-[11px] text-[#71717A]">
                            {formatDateTimeLome(m.createdAt)}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-medium text-white">{m.productName}</td>
                        <td className="px-4 py-3 text-xs text-[#D4D4D8]">
                          {MOVEMENT_TYPE_LABELS[m.movementType] ?? m.movementType}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-tabular font-semibold ${
                            delta >= 0 ? 'text-[#86EFAC]' : 'text-[#FCA5A5]'
                          }`}
                        >
                          {delta > 0 ? `+${delta}` : delta} {m.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-[#A1A1AA]">
                          {m.stockBefore !== null ? Number(m.stockBefore) : '—'} →{' '}
                          {m.stockAfter !== null ? Number(m.stockAfter) : '—'}
                        </td>
                        <td className="max-w-[240px] truncate px-4 py-3 text-xs text-[#D4D4D8]">
                          {m.reason || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#A1A1AA]">{m.authorName}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Product Modal */}
      {productModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                {editingProduct ? 'Modifier le produit' : 'Nouveau produit en stock'}
              </h2>
              <button type="button" onClick={() => setProductModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {prodError && (
              <div className="mb-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-3 py-2 text-xs text-[#FCA5A5]">
                {prodError}
              </div>
            )}
            <form onSubmit={handleSaveProduct} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Nom du produit *</label>
                  <input
                    type="text"
                    required
                    value={prodForm.name}
                    onChange={(e) => setProdForm((p) => ({ ...p, name: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Catégorie *</label>
                  <select
                    value={prodForm.category}
                    onChange={(e) => setProdForm((p) => ({ ...p, category: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Unité *</label>
                  <input
                    type="text"
                    required
                    placeholder="kg, L, bouteille..."
                    value={prodForm.unit}
                    onChange={(e) => setProdForm((p) => ({ ...p, unit: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Prix d’achat (FCFA)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={prodForm.unitCostXof}
                    onChange={(e) => setProdForm((p) => ({ ...p, unitCostXof: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Seuil minimal</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={prodForm.minStockAlert}
                    onChange={(e) => setProdForm((p) => ({ ...p, minStockAlert: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {editingProduct ? (
                  <div className="rounded-lg border border-white/10 bg-[#070709] px-3 py-2">
                    <p className="text-[11px] text-[#71717A]">Stock actuel (non modifiable ici)</p>
                    <p className="font-mono font-tabular text-sm font-semibold text-[#E2C275]">
                      {Number(editingProduct.currentStock)} {editingProduct.unit}
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-xs text-[#D4D4D8]">Quantité initiale</label>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={prodForm.initialStock}
                      onChange={(e) => setProdForm((p) => ({ ...p, initialStock: e.target.value }))}
                      className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Fournisseur</label>
                  <select
                    value={prodForm.supplierId}
                    onChange={(e) => setProdForm((p) => ({ ...p, supplierId: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    <option value="">Non défini</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Date d’entrée</label>
                  <input
                    type="date"
                    value={prodForm.entryDate}
                    onChange={(e) => setProdForm((p) => ({ ...p, entryDate: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Date de péremption</label>
                  <input
                    type="date"
                    value={prodForm.expiryDate}
                    onChange={(e) => setProdForm((p) => ({ ...p, expiryDate: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2 text-xs text-[#D4D4D8]">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prodForm.isIngredient}
                      onChange={(e) => setProdForm((p) => ({ ...p, isIngredient: e.target.checked }))}
                      className="h-4 w-4 accent-[#C81E2B]"
                    />
                    <span>Utilisé comme ingrédient (recettes)</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={prodForm.isSellable}
                      onChange={(e) => setProdForm((p) => ({ ...p, isSellable: e.target.checked }))}
                      className="h-4 w-4 accent-[#C81E2B]"
                    />
                    <span>Vendable directement (boissons, etc.)</span>
                  </label>
                </div>
                {prodForm.isSellable && (
                  <div>
                    <label className="mb-1 block text-xs text-[#D4D4D8]">Prix de vente (FCFA)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={prodForm.salePriceXof}
                      onChange={(e) => setProdForm((p) => ({ ...p, salePriceXof: e.target.value }))}
                      className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Photographie (facultative)</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handlePhotoUpload(e)}
                  className="block w-full text-xs text-[#A1A1AA] file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingProd}
                  className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50"
                >
                  {savingProd ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Movement Modal */}
      {moveModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                Mouvement de stock / Inventaire
              </h2>
              <button type="button" onClick={() => setMoveModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {moveError && (
              <div className="mb-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-3 py-2 text-xs text-[#FCA5A5]">
                {moveError}
              </div>
            )}
            <form onSubmit={handleSaveMovement} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Produit *</label>
                <select
                  required
                  value={moveForm.productId}
                  onChange={(e) => setMoveForm((p) => ({ ...p, productId: e.target.value }))}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({Number(p.currentStock)} {p.unit})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Type d’opération *</label>
                  <select
                    value={moveForm.movementType}
                    onChange={(e) =>
                      setMoveForm((p) => ({
                        ...p,
                        movementType: e.target.value as typeof p.movementType,
                      }))
                    }
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    <option value="ENTREE">Entrée en stock</option>
                    <option value="SORTIE">Sortie de stock</option>
                    <option value="INVENTAIRE">Inventaire (nouveau solde exact)</option>
                    <option value="PERTE">Perte / Avarie</option>
                    <option value="AJUSTEMENT">Ajustement positif</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">
                    {moveForm.movementType === 'INVENTAIRE'
                      ? `Quantité comptée (${selectedMoveProduct?.unit ?? ''}) *`
                      : `Quantité (${selectedMoveProduct?.unit ?? ''}) *`}
                  </label>
                  <input
                    type="number"
                    min={moveForm.movementType === 'INVENTAIRE' ? '0' : '0.001'}
                    step="0.001"
                    required
                    value={moveForm.quantity}
                    onChange={(e) => setMoveForm((p) => ({ ...p, quantity: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>
              {moveForm.movementType === 'ENTREE' && (
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">
                    Prix unitaire d’achat (FCFA — met à jour le coût des recettes)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={moveForm.unitCostXof}
                    onChange={(e) => setMoveForm((p) => ({ ...p, unitCostXof: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Motif obligatoire *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={moveForm.reason}
                  onChange={(e) => setMoveForm((p) => ({ ...p, reason: e.target.value }))}
                  placeholder="Ex. Livraison marché, Casse cuisine, Inventaire fin de semaine..."
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              {canOverride && (moveForm.movementType === 'SORTIE' || moveForm.movementType === 'PERTE') && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#E2C275]">
                  <input
                    type="checkbox"
                    checked={moveForm.allowNegativeOverride}
                    onChange={(e) =>
                      setMoveForm((p) => ({ ...p, allowNegativeOverride: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#C81E2B]"
                  />
                  <span>Autoriser exceptionnellement un stock négatif (tracé dans l’audit)</span>
                </label>
              )}
              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button
                  type="button"
                  onClick={() => setMoveModalOpen(false)}
                  className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingMove}
                  className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50"
                >
                  {savingMove ? 'Validation...' : 'Valider le mouvement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
