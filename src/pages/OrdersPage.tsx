import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiFetch } from '../lib/api';
import { cacheRecords, localDb, readCachedRecords } from '../lib/db-local';
import { enqueueOfflineOperation } from '../lib/sync-engine';
import { exportOrderReceiptPDF } from '../lib/exports';
import {
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  formatDateTimeLome,
  formatXOF,
} from '../lib/format';
import type { OrderRecord, ProductItem, RecipeItem } from '../types/app';

const STATUS_FLOW: Array<'EN_ATTENTE' | 'EN_PREPARATION' | 'PRETE' | 'SERVIE'> = [
  'EN_ATTENTE',
  'EN_PREPARATION',
  'PRETE',
  'SERVIE',
];

const ORDER_TYPE_LABELS: Record<string, string> = {
  SUR_PLACE: 'Sur place',
  EMPORTER: 'À emporter',
  LIVRAISON: 'Livraison',
};

interface OrderLineDraft {
  source: 'recipe' | 'product';
  id: string;
  quantity: string;
  extraPortions: string;
}

export const OrdersPage: React.FC = () => {
  const { user, hasPermission } = useAuth();
  const canManage = hasPermission('orders.manage');
  const canPay = hasPermission('payments.manage');
  const canCancel = hasPermission('orders.cancel');
  const canOverrideStock = hasPermission('stock.override');
  const canDiscount =
    hasPermission('finance.manage') ||
    hasPermission('orders.cancel') ||
    user?.roleCode === 'ADMINISTRATEUR' ||
    user?.roleCode === 'GERANT';

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [recipes, setRecipes] = useState<RecipeItem[]>([]);
  const [sellables, setSellables] = useState<ProductItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [orderType, setOrderType] = useState<'SUR_PLACE' | 'EMPORTER' | 'LIVRAISON'>('SUR_PLACE');
  const [tableLabel, setTableLabel] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'ESPECES' | 'MOBILE_MONEY' | 'VIREMENT' | 'AUTRES'>('ESPECES');
  const [recordPaymentNow, setRecordPaymentNow] = useState(true);
  const [discountXof, setDiscountXof] = useState('0');
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [lines, setLines] = useState<OrderLineDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Pay modal
  const [payTarget, setPayTarget] = useState<OrderRecord | null>(null);
  const [payMethod, setPayMethod] = useState<'ESPECES' | 'MOBILE_MONEY' | 'VIREMENT' | 'AUTRES'>('ESPECES');
  const [paying, setPaying] = useState(false);

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<OrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const [ordRes, recRes, prodRes] = await Promise.all([
        apiFetch<{ orders: OrderRecord[] }>(`/api/orders${qs}`),
        hasPermission('recipes.view') || canManage
          ? apiFetch<{ recipes: RecipeItem[] }>('/api/recipes?archived=false')
          : Promise.resolve({ recipes: [] }),
        hasPermission('stock.view') || hasPermission('products.view')
          ? apiFetch<{ products: ProductItem[] }>('/api/products')
          : Promise.resolve({ products: [] }),
      ]);
      setOrders(ordRes.orders);
      setRecipes(recRes.recipes);
      setSellables(prodRes.products.filter((p) => p.isSellable));
      if (!statusFilter) {
        void cacheRecords(localDb.cachedOrders, ordRes.orders);
      }
      if (recRes.recipes.length > 0) void cacheRecords(localDb.cachedRecipes, recRes.recipes);
      if (prodRes.products.length > 0) void cacheRecords(localDb.cachedProducts, prodRes.products);
    } catch (err) {
      const [cachedOrders, cachedRecs, cachedProds] = await Promise.all([
        readCachedRecords<OrderRecord>(localDb.cachedOrders),
        readCachedRecords<RecipeItem>(localDb.cachedRecipes),
        readCachedRecords<ProductItem>(localDb.cachedProducts),
      ]);
      if (cachedOrders.length > 0 || cachedRecs.length > 0) {
        setOrders(cachedOrders);
        setRecipes(cachedRecs);
        setSellables(cachedProds.filter((p) => p.isSellable));
        setNotice('Mode hors ligne : affichage des données locales.');
      } else {
        setError(err instanceof Error ? err.message : 'Erreur de chargement des commandes.');
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter, hasPermission, canManage]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const recipeMap = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const productMap = useMemo(() => new Map(sellables.map((p) => [p.id, p])), [sellables]);

  const orderPreview = useMemo(() => {
    const subtotal = lines.reduce((sum, l) => {
      const qty = (Number(l.quantity) || 0) + (Number(l.extraPortions) || 0);
      if (l.source === 'recipe') {
        const r = recipeMap.get(l.id);
        return sum + (r ? Number(r.salePriceXof) : 0) * qty;
      }
      const p = productMap.get(l.id);
      return sum + (p ? Number(p.salePriceXof) || Number(p.unitCostXof) : 0) * qty;
    }, 0);
    const disc = canDiscount ? Math.max(0, Number(discountXof) || 0) : 0;
    return { subtotal, discount: disc, total: Math.max(0, subtotal - disc) };
  }, [lines, recipeMap, productMap, discountXof, canDiscount]);

  const openNewOrder = () => {
    setFormError(null);
    setIdempotencyKey(crypto.randomUUID());
    setOrderType('SUR_PLACE');
    setTableLabel('');
    setCustomerName('');
    setPaymentMethod('ESPECES');
    setRecordPaymentNow(true);
    setDiscountXof('0');
    setAllowNegativeStock(false);
    if (recipes[0]) {
      setLines([{ source: 'recipe', id: recipes[0].id, quantity: '1', extraPortions: '0' }]);
    } else if (sellables[0]) {
      setLines([{ source: 'product', id: sellables[0].id, quantity: '1', extraPortions: '0' }]);
    } else {
      setLines([]);
    }
    setModalOpen(true);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const items = lines
      .filter((l) => l.id && Number(l.quantity) > 0)
      .map((l) => ({
        recipeId: l.source === 'recipe' ? l.id : undefined,
        productId: l.source === 'product' ? l.id : undefined,
        quantity: Number(l.quantity),
        extraPortions: Number(l.extraPortions || 0),
      }));
    if (items.length === 0) {
      setFormError('Ajoutez au moins un plat ou produit.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ order: { orderNumber: string }; duplicate?: boolean }>(
        '/api/orders',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey,
            orderType,
            tableLabel: tableLabel.trim() || undefined,
            customerName: customerName.trim() || undefined,
            paymentMethod,
            recordPaymentNow,
            discountXof: canDiscount ? Number(discountXof || 0) : 0,
            allowNegativeStock,
            items,
          }),
        },
      );
      setModalOpen(false);
      setNotice(
        res.duplicate
          ? 'Commande déjà enregistrée (doublon évité).'
          : `Commande ${res.order.orderNumber} enregistrée — ingrédients déduits du stock.`,
      );
      await loadAll();
    } catch (err) {
      if (err instanceof ApiError && err.isOffline) {
        await enqueueOfflineOperation({
          clientId: idempotencyKey || undefined,
          entityType: 'order',
          label: `Commande hors ligne (${items.length} ligne${items.length > 1 ? 's' : ''})`,
          payload: {
            orderType,
            tableLabel: tableLabel.trim() || null,
            customerName: customerName.trim() || null,
            paymentMethod,
            discountXof: canDiscount ? Number(discountXof || 0) : 0,
            payNow: recordPaymentNow,
            items,
          },
        });
        setModalOpen(false);
        setNotice('Hors ligne : commande mise en file d’attente et synchronisée dès le retour du réseau.');
      } else {
        setFormError(err instanceof Error ? err.message : 'Création refusée.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (orderId: string, status: string) => {
    try {
      await apiFetch(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Changement de statut impossible.');
    }
  };

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPaying(true);
    setError(null);
    try {
      await apiFetch(`/api/orders/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ method: payMethod }),
      });
      setPayTarget(null);
      setNotice('Paiement encaissé et ventilé dans la session de caisse ouverte.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Encaissement impossible.');
    } finally {
      setPaying(false);
    }
  };

  const handleConfirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    setError(null);
    try {
      await apiFetch(`/api/orders/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancelTarget(null);
      setCancelReason('');
      setNotice('Commande annulée : stocks restaurés (RETOUR) et paiement marqué remboursé.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Annulation impossible.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Service, Encaissement & Tickets</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Ventes & Commandes
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Déduction automatique des ingrédients selon les recettes et protection contre le stock négatif.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/12 bg-white/[0.03] px-3.5 text-xs text-[#E4E4E7] hover:bg-white/8 print:hidden"
          >
            <Printer className="h-3.5 w-3.5 text-[#E2C275]" />
            <span>Imprimer</span>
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
              onClick={openNewOrder}
              disabled={recipes.length === 0 && sellables.length === 0}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              <span>Nouvelle commande</span>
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

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: '', label: 'Toutes' },
          { key: 'EN_ATTENTE', label: 'En attente' },
          { key: 'EN_PREPARATION', label: 'En préparation' },
          { key: 'PRETE', label: 'Prêtes' },
          { key: 'SERVIE', label: 'Servies' },
          { key: 'ANNULEE', label: 'Annulées' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setStatusFilter(t.key)}
            className={`min-h-[36px] rounded-lg border px-3.5 text-xs font-medium transition-colors ${
              statusFilter === t.key
                ? 'border-[#C81E2B] bg-[#C81E2B] text-white'
                : 'border-white/10 bg-[#0E0E12] text-[#A1A1AA] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Orders List */}
      <section className="space-y-4">
        {loading ? (
          <div className="py-12 text-center text-xs text-[#71717A]">Chargement des commandes...</div>
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-white/8 bg-[#0E0E12] py-14 text-center text-sm text-[#A1A1AA]">
            Aucune commande trouvée.
          </div>
        ) : (
          orders.map((o) => {
            const total = Number(o.totalXof);
            const isPaid = o.paidXof >= total - 0.01 && total > 0;
            const remaining = Math.max(0, total - o.paidXof);
            const flowIdx = STATUS_FLOW.indexOf(o.status as typeof STATUS_FLOW[number]);
            const nextStatus = flowIdx >= 0 && flowIdx < STATUS_FLOW.length - 1 ? STATUS_FLOW[flowIdx + 1] : null;

            return (
              <article
                key={o.id}
                className={`rounded-xl border bg-[#0E0E12] p-5 ${
                  o.status === 'ANNULEE' ? 'border-white/5 opacity-75' : 'border-white/8'
                }`}
              >
                <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-4 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-tabular text-sm font-semibold text-[#E2C275]">
                        {o.orderNumber}
                      </span>
                      <span className="text-[#A1A1AA]">
                        · {ORDER_TYPE_LABELS[o.orderType] ?? o.orderType}
                        {o.tableLabel ? ` (Table ${o.tableLabel})` : ''}
                      </span>
                      <span
                        className={`font-medium ${
                          o.status === 'ANNULEE'
                            ? 'text-[#FCA5A5]'
                            : o.status === 'SERVIE'
                              ? 'text-[#86EFAC]'
                              : 'text-[#E2C275]'
                        }`}
                      >
                        · {ORDER_STATUS_LABELS[o.status] ?? o.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#A1A1AA]">
                      {formatDateTimeLome(o.openedAt)} · {o.authorName}
                      {o.customerName ? ` · Client : ${o.customerName}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportOrderReceiptPDF(o)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.03] px-3 text-xs text-[#E4E4E7] hover:bg-white/8"
                    >
                      <FileText className="h-3.5 w-3.5 text-[#E2C275]" />
                      <span>Ticket PDF</span>
                    </button>
                    {canManage && nextStatus && o.status !== 'ANNULEE' && (
                      <button
                        type="button"
                        onClick={() => void handleStatusChange(o.id, nextStatus)}
                        className="inline-flex min-h-[34px] items-center rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-3 text-xs font-medium text-[#E2C275] hover:bg-[#C9A24B]/20"
                      >
                        Passer à : {ORDER_STATUS_LABELS[nextStatus]}
                      </button>
                    )}
                    {canPay && o.status !== 'ANNULEE' && !isPaid && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayTarget(o);
                          setPayMethod((o.paymentMethod as typeof payMethod) || 'ESPECES');
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#C81E2B] px-3 text-xs font-semibold text-white hover:bg-[#DC2626]"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>Encaisser {formatXOF(remaining)}</span>
                      </button>
                    )}
                    {canCancel && o.status !== 'ANNULEE' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(o);
                          setCancelReason('');
                        }}
                        title="Annuler la commande"
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-[#FCA5A5] hover:bg-[#C81E2B]/15"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <ul className="mt-3 divide-y divide-white/5 text-xs">
                  {o.items.map((it) => {
                    const qty = Number(it.quantity) + Number(it.extraPortions ?? 0);
                    return (
                      <li key={it.id} className="flex items-center justify-between py-2">
                        <span className="text-[#F5F5F7]">
                          <strong className="font-mono font-tabular text-[#E2C275]">{qty}×</strong>{' '}
                          {it.itemName}
                          {Number(it.extraPortions) > 0 && (
                            <span className="text-[#71717A]"> (dont +{Number(it.extraPortions)} portion)</span>
                          )}
                        </span>
                        <span className="font-mono font-tabular text-[#D4D4D8]">
                          {formatXOF(Number(it.subtotalXof))}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/6 pt-3 text-xs">
                  <span className="text-[#A1A1AA]">
                    {o.status === 'ANNULEE'
                      ? `Annulée : ${o.cancelledReason || '—'}`
                      : isPaid
                        ? `Payé (${PAYMENT_METHOD_LABELS[o.paymentMethod ?? ''] ?? o.paymentMethod ?? '—'})`
                        : `Non soldé · Créance : ${formatXOF(remaining)}`}
                  </span>
                  <div className="flex items-center gap-4">
                    {Number(o.discountXof) > 0 && (
                      <span className="text-[#A1A1AA]">
                        Remise : -{formatXOF(Number(o.discountXof))}
                      </span>
                    )}
                    <span className="font-mono font-tabular text-base font-semibold text-white">
                      {formatXOF(total)}
                    </span>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* New Order Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">Nouvelle commande</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            {formError && (
              <div className="mb-4 rounded-lg border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-3 py-2 text-xs text-[#FCA5A5]">
                {formError}
              </div>
            )}
            <form onSubmit={handleCreateOrder} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Type</label>
                  <select
                    value={orderType}
                    onChange={(e) => setOrderType(e.target.value as typeof orderType)}
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    <option value="SUR_PLACE">Sur place</option>
                    <option value="EMPORTER">À emporter</option>
                    <option value="LIVRAISON">Livraison</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Table</label>
                  <input
                    type="text"
                    value={tableLabel}
                    onChange={(e) => setTableLabel(e.target.value)}
                    placeholder="Ex. T4"
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Client</label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nom (optionnel)"
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#D4D4D8]">Articles commandés</label>
                  <div className="flex gap-3">
                    {recipes.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setLines((p) => [
                            ...p,
                            { source: 'recipe', id: recipes[0]!.id, quantity: '1', extraPortions: '0' },
                          ])
                        }
                        className="text-xs font-medium text-[#E2C275]"
                      >
                        + Plat (recette)
                      </button>
                    )}
                    {sellables.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setLines((p) => [
                            ...p,
                            { source: 'product', id: sellables[0]!.id, quantity: '1', extraPortions: '0' },
                          ])
                        }
                        className="text-xs font-medium text-[#D4D4D8]"
                      >
                        + Boisson / Produit
                      </button>
                    )}
                  </div>
                </div>
                {lines.map((l, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-2">
                    <select
                      value={l.id}
                      onChange={(e) =>
                        setLines((p) =>
                          p.map((x, i) => (i === idx ? { ...x, id: e.target.value } : x)),
                        )
                      }
                      className="col-span-6 min-h-[38px] rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                    >
                      {l.source === 'recipe'
                        ? recipes.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} ({formatXOF(Number(r.salePriceXof))})
                            </option>
                          ))
                        : sellables.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({formatXOF(Number(s.salePriceXof) || Number(s.unitCostXof))})
                            </option>
                          ))}
                    </select>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      title="Quantité"
                      value={l.quantity}
                      onChange={(e) =>
                        setLines((p) =>
                          p.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)),
                        )
                      }
                      className="col-span-2 min-h-[38px] rounded-lg border border-white/12 bg-[#070709] px-2 font-mono font-tabular text-xs text-white"
                    />
                    <input
                      type="number"
                      min="0"
                      step="1"
                      title="Portions supplémentaires"
                      placeholder="+Port."
                      value={l.extraPortions}
                      onChange={(e) =>
                        setLines((p) =>
                          p.map((x, i) => (i === idx ? { ...x, extraPortions: e.target.value } : x)),
                        )
                      }
                      className="col-span-3 min-h-[38px] rounded-lg border border-white/12 bg-[#070709] px-2 font-mono font-tabular text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-[#FCA5A5]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Mode de paiement</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                {canDiscount && (
                  <div>
                    <label className="mb-1 block text-xs text-[#D4D4D8]">Réduction autorisée (FCFA)</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={discountXof}
                      onChange={(e) => setDiscountXof(e.target.value)}
                      className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-xs text-white"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[#D4D4D8]">
                  <input
                    type="checkbox"
                    checked={recordPaymentNow}
                    onChange={(e) => setRecordPaymentNow(e.target.checked)}
                    className="h-4 w-4 accent-[#C81E2B]"
                  />
                  <span>Encaisser immédiatement (marquer servie et alimenter la caisse)</span>
                </label>
                {canOverrideStock && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[#E2C275]">
                    <input
                      type="checkbox"
                      checked={allowNegativeStock}
                      onChange={(e) => setAllowNegativeStock(e.target.checked)}
                      className="h-4 w-4 accent-[#C81E2B]"
                    />
                    <span>Autoriser exceptionnellement le stock négatif</span>
                  </label>
                )}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[#C9A24B]/30 bg-[#12100C] px-4 py-3">
                <span className="text-xs text-[#A1A1AA]">Net à payer</span>
                <span className="font-mono font-tabular text-lg font-semibold text-[#E2C275]">
                  {formatXOF(orderPreview.total)}
                </span>
              </div>

              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button type="button" onClick={() => setModalOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={saving} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {saving ? 'Validation...' : 'Valider la commande'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmPay} className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Encaisser {payTarget.orderNumber}
            </h2>
            <p className="mt-1 font-mono font-tabular text-sm text-[#E2C275]">
              Reste à payer : {formatXOF(Math.max(0, Number(payTarget.totalXof) - payTarget.paidXof))}
            </p>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
              className="mt-4 min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
            >
              {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPayTarget(null)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                Annuler
              </button>
              <button type="submit" disabled={paying} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                {paying ? 'Encaissement...' : 'Confirmer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmCancel} className="w-full max-w-md rounded-2xl border border-[#C81E2B]/40 bg-[#0E0E12] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Annuler {cancelTarget.orderNumber} ?
            </h2>
            <p className="mt-2 text-xs text-[#A1A1AA]">
              Les ingrédients déduits seront automatiquement restaurés via un mouvement RETOUR et les paiements associés seront marqués remboursés.
            </p>
            <input
              type="text"
              required
              minLength={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Motif obligatoire d’annulation..."
              className="mt-4 min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setCancelTarget(null)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                Fermer
              </button>
              <button type="submit" disabled={cancelling} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                {cancelling ? 'Annulation...' : 'Confirmer l’annulation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
