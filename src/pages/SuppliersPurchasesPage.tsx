import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
  CreditCard,
  Edit3,
  FileText,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';
import { exportPurchaseInvoicePDF } from '../lib/exports';
import {
  PAYMENT_METHOD_LABELS,
  formatDateTimeLome,
  formatXOF,
} from '../lib/format';
import type {
  ProductItem,
  PurchaseRecord,
  SupplierItem,
} from '../types/app';

function todayLome(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lome' }).format(new Date());
}

const PURCHASE_STATUS_LABELS: Record<string, string> = {
  COMMANDE: 'Commandé',
  PARTIEL: 'Réception partielle',
  RECU: 'Reçu intégralement',
  ANNULE: 'Annulé',
};

const PAY_STATUS_LABELS: Record<string, string> = {
  IMPAYE: 'Impayé',
  PARTIEL: 'Paiement partiel',
  PAYE: 'Soldé',
};

export const SuppliersPurchasesPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManageSuppliers = hasPermission('suppliers.manage');
  const canViewPurchases = hasPermission('purchases.view');
  const canManagePurchases = hasPermission('purchases.manage');

  const [tab, setTab] = useState<'suppliers' | 'purchases'>('suppliers');
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [totalDebt, setTotalDebt] = useState(0);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Supplier Modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [editingSup, setEditingSup] = useState<SupplierItem | null>(null);
  const [supForm, setSupForm] = useState({
    name: '',
    contactName: '',
    phone: '',
    email: '',
    address: '',
    productsSupplied: '',
    paymentTerms: '',
  });
  const [savingSup, setSavingSup] = useState(false);

  // Purchase Order Modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<Array<{ productId: string; quantity: string; unitCostXof: string }>>([]);
  const [savingPo, setSavingPo] = useState(false);

  // Receive Modal (idempotent)
  const [recPurchase, setRecPurchase] = useState<PurchaseRecord | null>(null);
  const [recKey, setRecKey] = useState('');
  const [recNotes, setRecNotes] = useState('');
  const [recQuantities, setRecQuantities] = useState<Record<string, string>>({});
  const [savingRec, setSavingRec] = useState(false);

  // Payment Modal
  const [payPurchase, setPayPurchase] = useState<PurchaseRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'ESPECES' | 'MOBILE_MONEY' | 'VIREMENT' | 'AUTRES'>('ESPECES');
  const [payDate, setPayDate] = useState(todayLome());
  const [payNotes, setPayNotes] = useState('');
  const [savingPay, setSavingPay] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [supRes, purRes, prodRes] = await Promise.all([
        apiFetch<{ suppliers: SupplierItem[]; totalDebtXof: number }>('/api/suppliers'),
        canViewPurchases
          ? apiFetch<{ purchases: PurchaseRecord[] }>('/api/purchases')
          : Promise.resolve({ purchases: [] }),
        hasPermission('stock.view') || hasPermission('products.view')
          ? apiFetch<{ products: ProductItem[] }>('/api/products')
          : Promise.resolve({ products: [] }),
      ]);
      setSuppliers(supRes.suppliers);
      setTotalDebt(supRes.totalDebtXof);
      setPurchases(purRes.purchases);
      setProducts(prodRes.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement.');
    } finally {
      setLoading(false);
    }
  }, [canViewPurchases, hasPermission]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openNewSupplier = () => {
    setEditingSup(null);
    setSupForm({
      name: '',
      contactName: '',
      phone: '',
      email: '',
      address: '',
      productsSupplied: '',
      paymentTerms: '',
    });
    setSupModalOpen(true);
  };

  const openEditSupplier = (s: SupplierItem) => {
    setEditingSup(s);
    setSupForm({
      name: s.name,
      contactName: s.contactName ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      address: s.address ?? '',
      productsSupplied: s.productsSupplied ?? '',
      paymentTerms: s.paymentTerms ?? '',
    });
    setSupModalOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSup(true);
    setError(null);
    try {
      if (editingSup) {
        await apiFetch(`/api/suppliers/${editingSup.id}`, {
          method: 'PUT',
          body: JSON.stringify(supForm),
        });
        setNotice('Fournisseur mis à jour.');
      } else {
        await apiFetch('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify(supForm),
        });
        setNotice('Fournisseur ajouté.');
      }
      setSupModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setSavingSup(false);
    }
  };

  const openNewPurchase = () => {
    const firstProd = products[0];
    setPoSupplierId(suppliers[0]?.id ?? '');
    setPoNotes('');
    setPoLines(
      firstProd
        ? [
            {
              productId: firstProd.id,
              quantity: '1',
              unitCostXof: String(Math.round(Number(firstProd.unitCostXof))),
            },
          ]
        : [],
    );
    setPoModalOpen(true);
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = poLines
      .filter((l) => l.productId && Number(l.quantity) > 0)
      .map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        unitCostXof: Number(l.unitCostXof || 0),
      }));
    if (!poSupplierId || validLines.length === 0) {
      setError('Sélectionnez un fournisseur et au moins un produit valide.');
      return;
    }
    setSavingPo(true);
    setError(null);
    try {
      await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: poSupplierId,
          notes: poNotes.trim() || undefined,
          items: validLines,
        }),
      });
      setPoModalOpen(false);
      setTab('purchases');
      setNotice('Commande fournisseur créée. Réceptionnez les marchandises pour mettre à jour le stock.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création commande impossible.');
    } finally {
      setSavingPo(false);
    }
  };

  const openReceiveModal = (p: PurchaseRecord) => {
    const defaults: Record<string, string> = {};
    for (const item of p.items) {
      const rem = Math.max(0, Number(item.quantity) - Number(item.receivedQuantity));
      defaults[item.id] = rem > 0 ? String(rem) : '0';
    }
    setRecPurchase(p);
    setRecQuantities(defaults);
    setRecNotes('');
    setRecKey(crypto.randomUUID());
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recPurchase) return;
    const items = recPurchase.items
      .map((it) => ({
        purchaseItemId: it.id,
        receiveQuantity: Number(recQuantities[it.id] || 0),
      }))
      .filter((x) => x.receiveQuantity > 0);
    if (items.length === 0) {
      setError('Saisissez au moins une quantité reçue supérieure à 0.');
      return;
    }
    setSavingRec(true);
    setError(null);
    try {
      const res = await apiFetch<{ receptionRef?: string; duplicate?: boolean }>(
        `/api/purchases/${recPurchase.id}/receive`,
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: recKey,
            notes: recNotes.trim() || undefined,
            items,
          }),
        },
      );
      setRecPurchase(null);
      setNotice(
        res.duplicate
          ? 'Cette réception était déjà comptabilisée (aucun doublon).'
          : `Réception enregistrée (${res.receptionRef ?? ''}) et stock mis à jour automatiquement.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Réception impossible.');
    } finally {
      setSavingRec(false);
    }
  };

  const openPayModal = (p: PurchaseRecord) => {
    setPayPurchase(p);
    setPayAmount(String(Math.round(p.debtXof)));
    setPayMethod('ESPECES');
    setPayDate(todayLome());
    setPayNotes('');
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payPurchase) return;
    setSavingPay(true);
    setError(null);
    try {
      await apiFetch(`/api/purchases/${payPurchase.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amountXof: Number(payAmount),
          method: payMethod,
          paymentDate: payDate,
          notes: payNotes.trim() || undefined,
        }),
      });
      setPayPurchase(null);
      setNotice('Paiement fournisseur enregistré (hors double-compte COGS).');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paiement refusé.');
    } finally {
      setSavingPay(false);
    }
  };

  const poTotalPreview = poLines.reduce(
    (s, l) => s + Number(l.quantity || 0) * Number(l.unitCostXof || 0),
    0,
  );

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs text-[#E2C275]">Achats, Réceptions & Dettes</p>
          <h1 className="font-display mt-1 text-2xl font-semibold text-white sm:text-3xl">
            Fournisseurs & Achats
          </h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Réceptions idempotentes (jamais comptabilisées deux fois) et suivi des dettes restantes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManagePurchases && suppliers.length > 0 && products.length > 0 && (
            <button
              type="button"
              onClick={openNewPurchase}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-4 py-2 text-xs font-medium text-[#E2C275] hover:bg-[#C9A24B]/20"
            >
              <Plus className="h-4 w-4" />
              <span>Commande d’achat</span>
            </button>
          )}
          {canManageSuppliers && (
            <button
              type="button"
              onClick={openNewSupplier}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC2626]"
            >
              <Plus className="h-4 w-4" />
              <span>Nouveau fournisseur</span>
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

      {/* Total Debt Summary */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-[#C9A24B]/30 bg-[#12100C] p-5 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs text-[#A1A1AA]">Total des dettes fournisseurs en cours</p>
          <p className="font-mono font-tabular mt-1 text-2xl font-semibold text-white">
            {formatXOF(totalDebt)}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-[#A1A1AA]">
          <span>{suppliers.length} fournisseurs actifs</span>
          <span>·</span>
          <span>{purchases.length} commandes</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-white/10 bg-[#0E0E12] p-1">
          <button
            type="button"
            onClick={() => setTab('suppliers')}
            className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
              tab === 'suppliers' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            Fournisseurs ({suppliers.length})
          </button>
          {canViewPurchases && (
            <button
              type="button"
              onClick={() => setTab('purchases')}
              className={`min-h-[36px] rounded-md px-4 text-xs font-medium transition-colors ${
                tab === 'purchases' ? 'bg-[#C81E2B] text-white' : 'text-[#A1A1AA] hover:text-white'
              }`}
            >
              Achats & Réceptions ({purchases.length})
            </button>
          )}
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

      {tab === 'suppliers' ? (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {loading ? (
            <div className="col-span-full py-12 text-center text-xs text-[#71717A]">
              Chargement des fournisseurs...
            </div>
          ) : suppliers.length === 0 ? (
            <div className="col-span-full rounded-xl border border-white/8 bg-[#0E0E12] py-12 text-center text-sm text-[#A1A1AA]">
              Aucun fournisseur enregistré.
            </div>
          ) : (
            suppliers.map((s) => (
              <article
                key={s.id}
                className="flex flex-col justify-between rounded-xl border border-white/8 bg-[#0E0E12] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-white">{s.name}</h3>
                    {canManageSuppliers && (
                      <button
                        type="button"
                        onClick={() => openEditSupplier(s)}
                        className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/8 hover:text-[#E2C275]"
                        title="Modifier"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#A1A1AA]">
                    {s.phone || 'Téléphone non renseigné'}
                    {s.address ? ` · ${s.address}` : ''}
                  </p>
                  {s.productsSupplied && (
                    <p className="mt-2 text-xs text-[#D4D4D8]">
                      Produits : {s.productsSupplied}
                    </p>
                  )}
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/8 pt-4 text-xs">
                  <div>
                    <dt className="text-[#71717A]">Total achats</dt>
                    <dd className="font-mono font-tabular mt-0.5 text-[#F5F5F7]">
                      {formatXOF(s.totalPurchasedXof)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Payé</dt>
                    <dd className="font-mono font-tabular mt-0.5 text-[#86EFAC]">
                      {formatXOF(s.totalPaidXof)}
                    </dd>
                  </div>
                  <div className="col-span-2 flex items-center justify-between border-t border-white/6 pt-2">
                    <dt className="text-[#A1A1AA]">Dette restante</dt>
                    <dd
                      className={`font-mono font-tabular font-semibold ${
                        s.debtXof > 0 ? 'text-[#FCA5A5]' : 'text-[#86EFAC]'
                      }`}
                    >
                      {formatXOF(s.debtXof)}
                    </dd>
                  </div>
                </dl>
              </article>
            ))
          )}
        </section>
      ) : (
        <section className="space-y-4">
          {purchases.length === 0 ? (
            <div className="rounded-xl border border-white/8 bg-[#0E0E12] py-12 text-center text-sm text-[#A1A1AA]">
              Aucune commande fournisseur enregistrée.
            </div>
          ) : (
            purchases.map((p) => (
              <article key={p.id} className="rounded-xl border border-white/8 bg-[#0E0E12] p-5">
                <div className="flex flex-col justify-between gap-3 border-b border-white/8 pb-4 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-tabular text-sm font-semibold text-[#E2C275]">
                        {p.reference}
                      </span>
                      <span className="text-xs text-[#A1A1AA]">
                        · {PURCHASE_STATUS_LABELS[p.status] ?? p.status}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          p.paymentStatus === 'PAYE'
                            ? 'text-[#86EFAC]'
                            : p.paymentStatus === 'PARTIEL'
                              ? 'text-[#E2C275]'
                              : 'text-[#FCA5A5]'
                        }`}
                      >
                        · {PAY_STATUS_LABELS[p.paymentStatus] ?? p.paymentStatus}
                      </span>
                    </div>
                    <p className="mt-1 text-base font-medium text-white">{p.supplierName}</p>
                    <p className="font-mono font-tabular text-[11px] text-[#71717A]">
                      {formatDateTimeLome(p.purchasedAt)} · Par {p.authorName}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportPurchaseInvoicePDF(p)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.03] px-3 text-xs text-[#E4E4E7] hover:bg-white/8"
                    >
                      <FileText className="h-3.5 w-3.5 text-[#E2C275]" />
                      <span>Facture PDF</span>
                    </button>
                    {canManagePurchases && p.status !== 'RECU' && p.status !== 'ANNULE' && (
                      <button
                        type="button"
                        onClick={() => openReceiveModal(p)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-3 text-xs font-medium text-[#E2C275] hover:bg-[#C9A24B]/20"
                      >
                        <CheckSquare className="h-3.5 w-3.5" />
                        <span>Réceptionner</span>
                      </button>
                    )}
                    {canManagePurchases && p.debtXof > 0 && (
                      <button
                        type="button"
                        onClick={() => openPayModal(p)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#C81E2B] px-3 text-xs font-semibold text-white hover:bg-[#DC2626]"
                      >
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>Payer</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-xs">
                    <thead>
                      <tr className="text-[#71717A]">
                        <th className="py-1.5 font-medium">Produit</th>
                        <th className="py-1.5 text-right font-medium">Commandé</th>
                        <th className="py-1.5 text-right font-medium">Reçu</th>
                        <th className="py-1.5 text-right font-medium">P.U.</th>
                        <th className="py-1.5 text-right font-medium">Sous-total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {p.items.map((it) => (
                        <tr key={it.id}>
                          <td className="py-2 text-[#F5F5F7]">{it.productName}</td>
                          <td className="py-2 text-right font-mono font-tabular text-[#D4D4D8]">
                            {Number(it.quantity)} {it.unit}
                          </td>
                          <td className="py-2 text-right font-mono font-tabular text-[#E2C275]">
                            {Number(it.receivedQuantity)} {it.unit}
                          </td>
                          <td className="py-2 text-right font-mono font-tabular text-[#A1A1AA]">
                            {formatXOF(Number(it.unitCostXof))}
                          </td>
                          <td className="py-2 text-right font-mono font-tabular text-white">
                            {formatXOF(Number(it.subtotalXof))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-3 flex flex-wrap justify-end gap-6 border-t border-white/6 pt-3 text-xs">
                  <span className="text-[#A1A1AA]">
                    Total : <strong className="font-mono font-tabular text-white">{formatXOF(Number(p.totalAmountXof))}</strong>
                  </span>
                  <span className="text-[#A1A1AA]">
                    Payé : <strong className="font-mono font-tabular text-[#86EFAC]">{formatXOF(Number(p.amountPaidXof))}</strong>
                  </span>
                  <span className="text-[#A1A1AA]">
                    Dette :{' '}
                    <strong className={`font-mono font-tabular ${p.debtXof > 0 ? 'text-[#FCA5A5]' : 'text-[#86EFAC]'}`}>
                      {formatXOF(p.debtXof)}
                    </strong>
                  </span>
                </div>
              </article>
            ))
          )}
        </section>
      )}

      {/* Supplier Modal */}
      {supModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                {editingSup ? 'Modifier le fournisseur' : 'Nouveau fournisseur'}
              </h2>
              <button type="button" onClick={() => setSupModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSupplier} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Nom / Raison sociale *</label>
                <input
                  type="text"
                  required
                  value={supForm.name}
                  onChange={(e) => setSupForm((s) => ({ ...s, name: e.target.value }))}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Téléphone</label>
                  <input
                    type="text"
                    value={supForm.phone}
                    onChange={(e) => setSupForm((s) => ({ ...s, phone: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Contact</label>
                  <input
                    type="text"
                    value={supForm.contactName}
                    onChange={(e) => setSupForm((s) => ({ ...s, contactName: e.target.value }))}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Adresse</label>
                <input
                  type="text"
                  value={supForm.address}
                  onChange={(e) => setSupForm((s) => ({ ...s, address: e.target.value }))}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Produits fournis</label>
                <input
                  type="text"
                  value={supForm.productsSupplied}
                  onChange={(e) => setSupForm((s) => ({ ...s, productsSupplied: e.target.value }))}
                  placeholder="Ex. Viandes fraîches, volailles, boissons..."
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button type="button" onClick={() => setSupModalOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={savingSup} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {savingSup ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Purchase Order Modal */}
      {poModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3">
              <h2 className="font-display text-xl font-semibold text-white">
                Nouvelle commande fournisseur
              </h2>
              <button type="button" onClick={() => setPoModalOpen(false)} className="text-[#A1A1AA]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePurchase} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Fournisseur *</label>
                <select
                  required
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#D4D4D8]">Produits commandés</label>
                  <button
                    type="button"
                    onClick={() => {
                      const p = products[0];
                      if (!p) return;
                      setPoLines((prev) => [
                        ...prev,
                        { productId: p.id, quantity: '1', unitCostXof: String(Math.round(Number(p.unitCostXof))) },
                      ]);
                    }}
                    className="text-xs font-medium text-[#E2C275] hover:text-white"
                  >
                    + Ajouter une ligne
                  </button>
                </div>
                {poLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-2">
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const prod = products.find((p) => p.id === e.target.value);
                        setPoLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  productId: e.target.value,
                                  unitCostXof: prod ? String(Math.round(Number(prod.unitCostXof))) : l.unitCostXof,
                                }
                              : l,
                          ),
                        );
                      }}
                      className="col-span-5 min-h-[40px] rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="Qté"
                      value={line.quantity}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)),
                        )
                      }
                      className="col-span-3 min-h-[40px] rounded-lg border border-white/12 bg-[#070709] px-2 font-mono font-tabular text-xs text-white"
                    />
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="P.U."
                      value={line.unitCostXof}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, unitCostXof: e.target.value } : l)),
                        )
                      }
                      className="col-span-3 min-h-[40px] rounded-lg border border-white/12 bg-[#070709] px-2 font-mono font-tabular text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-[#FCA5A5]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg border border-[#C9A24B]/30 bg-[#12100C] px-4 py-3 text-sm">
                <span className="text-[#A1A1AA]">Total commande</span>
                <span className="font-mono font-tabular font-semibold text-[#E2C275]">
                  {formatXOF(poTotalPreview)}
                </span>
              </div>

              <input
                type="text"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Notes ou délais de livraison..."
                className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-sm text-white"
              />

              <div className="flex justify-end gap-2 border-t border-white/8 pt-4">
                <button type="button" onClick={() => setPoModalOpen(false)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={savingPo} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {savingPo ? 'Création...' : 'Créer la commande'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receive Modal */}
      {recPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <h2 className="font-display text-xl font-semibold text-white">
              Réceptionner — {recPurchase.reference}
            </h2>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Saisissez les quantités effectivement livrées (partielles ou totales). Les stocks seront incrémentés sans doublon.
            </p>
            <form onSubmit={handleConfirmReceive} className="mt-4 space-y-3">
              {recPurchase.items.map((it) => {
                const remaining = Math.max(0, Number(it.quantity) - Number(it.receivedQuantity));
                return (
                  <div key={it.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-[#070709] p-3">
                    <div>
                      <p className="text-sm font-medium text-white">{it.productName}</p>
                      <p className="font-mono font-tabular text-[11px] text-[#71717A]">
                        Reste à recevoir : {remaining} {it.unit}
                      </p>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={remaining}
                      step="0.001"
                      value={recQuantities[it.id] ?? '0'}
                      onChange={(e) =>
                        setRecQuantities((prev) => ({ ...prev, [it.id]: e.target.value }))
                      }
                      className="min-h-[38px] w-24 rounded-lg border border-white/12 bg-[#0E0E12] px-2 text-right font-mono font-tabular text-sm text-white"
                    />
                  </div>
                );
              })}
              <input
                type="text"
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
                placeholder="Observations de livraison (bon de livraison, qualité...)"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
              />
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setRecPurchase(null)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={savingRec} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {savingRec ? 'Réception...' : 'Valider la réception'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {payPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0E0E12] p-6">
            <h2 className="font-display text-xl font-semibold text-white">
              Régler {payPurchase.reference}
            </h2>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Dette restante :{' '}
              <span className="font-mono font-tabular text-[#FCA5A5]">
                {formatXOF(payPurchase.debtXof)}
              </span>
            </p>
            <form onSubmit={handleConfirmPayment} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Montant versé (FCFA) *</label>
                <input
                  type="number"
                  min="1"
                  max={Math.ceil(payPurchase.debtXof)}
                  step="1"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 font-mono font-tabular text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Mode</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
                    className="min-h-[42px] w-full rounded-lg border border-white/12 bg-[#070709] px-2 text-xs text-white"
                  >
                    {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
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
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Référence virement / note..."
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#070709] px-3 text-xs text-white"
              />
              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setPayPurchase(null)} className="min-h-[40px] rounded-lg border border-white/12 px-4 text-xs text-[#D4D4D8]">
                  Annuler
                </button>
                <button type="submit" disabled={savingPay} className="min-h-[40px] rounded-lg bg-[#C81E2B] px-5 text-xs font-semibold text-white hover:bg-[#DC2626] disabled:opacity-50">
                  {savingPay ? 'Validation...' : 'Enregistrer le paiement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
