import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  expenseCategories,
  expenses,
  products,
  purchaseItems,
  purchaseReceptions,
  purchases,
  recipeIngredients,
  recipes,
  stockMovements,
  supplierPayments,
  suppliers,
  users,
} from '../db/schema.ts';
import { recordAuditLog } from './audit.ts';
import {
  type AuthRequest,
  requireAuth,
  requirePermission,
  requireUnlocked,
} from './auth-middleware.ts';
import {
  generateRef,
  recalculateRecipeFinancials,
  recalculateRecipesUsingProduct,
  roundMoney,
  roundQty,
  sanitizeMediaData,
  todayDateLome,
  toNum,
} from './phase2-helpers.ts';

export const suppliersRecipesRouter = Router();

// ============================================================
// 3. SUPPLIERS & PURCHASES
// ============================================================

suppliersRecipesRouter.get(
  '/suppliers',
  requireAuth,
  requirePermission('suppliers.view'),
  async (_req, res) => {
    try {
      const supRows = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.isActive, true))
        .orderBy(suppliers.name);

      const purchaseAgg = await db
        .select({
          supplierId: purchases.supplierId,
          totalPurchased: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.status} != 'ANNULE' THEN ${purchases.totalAmountXof} ELSE 0 END), 0)`,
          totalPaid: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.status} != 'ANNULE' THEN ${purchases.amountPaidXof} ELSE 0 END), 0)`,
          purchaseCount: sql<number>`COUNT(CASE WHEN ${purchases.status} != 'ANNULE' THEN 1 END)::int`,
        })
        .from(purchases)
        .groupBy(purchases.supplierId);

      const aggMap = new Map(purchaseAgg.map((a) => [a.supplierId, a]));

      const enriched = supRows.map((s) => {
        const a = aggMap.get(s.id);
        const totalPurchasedXof = toNum(a?.totalPurchased);
        const totalPaidXof = toNum(a?.totalPaid);
        const debtXof = Math.max(0, totalPurchasedXof - totalPaidXof);
        return {
          ...s,
          totalPurchasedXof,
          totalPaidXof,
          debtXof,
          purchaseCount: a?.purchaseCount ?? 0,
        };
      });

      const totalDebtXof = enriched.reduce((sum, s) => sum + s.debtXof, 0);

      res.json({ suppliers: enriched, totalDebtXof });
    } catch (error) {
      console.error('List suppliers error:', error);
      res.status(500).json({ error: 'Impossible de charger les fournisseurs.' });
    }
  },
);

const supplierSchema = z.object({
  name: z.string().trim().min(2).max(140),
  contactName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  address: z.string().trim().max(240).optional(),
  taxId: z.string().trim().max(80).optional(),
  paymentTerms: z.string().trim().max(120).optional(),
  productsSupplied: z.string().trim().max(400).optional(),
});

suppliersRecipesRouter.post(
  '/suppliers',
  requireAuth,
  requirePermission('suppliers.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = supplierSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations fournisseur invalides.' });
        return;
      }

      const [created] = await db
        .insert(suppliers)
        .values({
          name: parsed.data.name,
          contactName: parsed.data.contactName || null,
          phone: parsed.data.phone || null,
          email: parsed.data.email || null,
          address: parsed.data.address || null,
          taxId: parsed.data.taxId || null,
          paymentTerms: parsed.data.paymentTerms || null,
          productsSupplied: parsed.data.productsSupplied || null,
          isActive: true,
        })
        .returning();

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'SUPPLIER_CREATED',
        entityType: 'supplier',
        entityId: created?.id ?? null,
        severity: 'INFO',
        details: { name: parsed.data.name },
        req,
      });

      res.status(201).json({ supplier: created });
    } catch (error) {
      console.error('Create supplier error:', error);
      res.status(500).json({ error: 'Impossible de créer ce fournisseur.' });
    }
  },
);

suppliersRecipesRouter.put(
  '/suppliers/:id',
  requireAuth,
  requirePermission('suppliers.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = supplierSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations fournisseur invalides.' });
        return;
      }

      await db
        .update(suppliers)
        .set({
          name: parsed.data.name,
          contactName: parsed.data.contactName || null,
          phone: parsed.data.phone || null,
          email: parsed.data.email || null,
          address: parsed.data.address || null,
          taxId: parsed.data.taxId || null,
          paymentTerms: parsed.data.paymentTerms || null,
          productsSupplied: parsed.data.productsSupplied || null,
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, id));

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'SUPPLIER_UPDATED',
        entityType: 'supplier',
        entityId: id,
        severity: 'INFO',
        details: { name: parsed.data.name },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update supplier error:', error);
      res.status(500).json({ error: 'Impossible de modifier ce fournisseur.' });
    }
  },
);

suppliersRecipesRouter.get(
  '/purchases',
  requireAuth,
  requirePermission('purchases.view'),
  async (_req, res) => {
    try {
      const pRows = await db
        .select({
          id: purchases.id,
          reference: purchases.reference,
          supplierId: purchases.supplierId,
          supplierName: suppliers.name,
          status: purchases.status,
          paymentStatus: purchases.paymentStatus,
          totalAmountXof: purchases.totalAmountXof,
          amountPaidXof: purchases.amountPaidXof,
          purchasedAt: purchases.purchasedAt,
          receivedDate: purchases.receivedDate,
          notes: purchases.notes,
          authorName: users.fullName,
        })
        .from(purchases)
        .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
        .innerJoin(users, eq(purchases.createdBy, users.id))
        .orderBy(desc(purchases.purchasedAt))
        .limit(150);

      const pIds = pRows.map((p) => p.id);
      const items = pIds.length
        ? await db
            .select({
              id: purchaseItems.id,
              purchaseId: purchaseItems.purchaseId,
              productId: purchaseItems.productId,
              productName: products.name,
              unit: products.unit,
              quantity: purchaseItems.quantity,
              receivedQuantity: purchaseItems.receivedQuantity,
              unitCostXof: purchaseItems.unitCostXof,
              subtotalXof: purchaseItems.subtotalXof,
            })
            .from(purchaseItems)
            .innerJoin(products, eq(purchaseItems.productId, products.id))
            .where(inArray(purchaseItems.purchaseId, pIds))
        : [];

      const itemsByPurchase = new Map<string, typeof items>();
      for (const it of items) {
        const list = itemsByPurchase.get(it.purchaseId) ?? [];
        list.push(it);
        itemsByPurchase.set(it.purchaseId, list);
      }

      const receptions = pIds.length
        ? await db
            .select()
            .from(purchaseReceptions)
            .where(inArray(purchaseReceptions.purchaseId, pIds))
            .orderBy(desc(purchaseReceptions.receivedAt))
        : [];

      const recByPurchase = new Map<string, typeof receptions>();
      for (const r of receptions) {
        const list = recByPurchase.get(r.purchaseId) ?? [];
        list.push(r);
        recByPurchase.set(r.purchaseId, list);
      }

      const paymentRows = pIds.length
        ? await db
            .select()
            .from(supplierPayments)
            .where(inArray(supplierPayments.purchaseId, pIds))
            .orderBy(desc(supplierPayments.createdAt))
        : [];

      const payByPurchase = new Map<string, typeof paymentRows>();
      for (const pay of paymentRows) {
        if (!pay.purchaseId) continue;
        const list = payByPurchase.get(pay.purchaseId) ?? [];
        list.push(pay);
        payByPurchase.set(pay.purchaseId, list);
      }

      res.json({
        purchases: pRows.map((p) => ({
          ...p,
          debtXof: Math.max(0, toNum(p.totalAmountXof) - toNum(p.amountPaidXof)),
          items: itemsByPurchase.get(p.id) ?? [],
          receptions: recByPurchase.get(p.id) ?? [],
          payments: payByPurchase.get(p.id) ?? [],
        })),
      });
    } catch (error) {
      console.error('List purchases error:', error);
      res.status(500).json({ error: 'Impossible de charger les achats.' });
    }
  },
);

const createPurchaseSchema = z.object({
  supplierId: z.string().uuid(),
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().positive().max(1_000_000),
        unitCostXof: z.number().min(0).max(100_000_000),
      }),
    )
    .min(1)
    .max(200),
});

suppliersRecipesRouter.post(
  '/purchases',
  requireAuth,
  requirePermission('purchases.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createPurchaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Commande fournisseur invalide (ajoutez au moins un produit).' });
        return;
      }

      const [sup] = await db
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, parsed.data.supplierId))
        .limit(1);
      if (!sup) {
        res.status(404).json({ error: 'Fournisseur introuvable.' });
        return;
      }

      const uniqueProductIds = Array.from(new Set(parsed.data.items.map((it) => it.productId)));
      const foundProducts = await db
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, uniqueProductIds));
      if (foundProducts.length !== uniqueProductIds.length) {
        res.status(400).json({ error: 'Un ou plusieurs produits référencés sont introuvables.' });
        return;
      }

      const totalAmount = parsed.data.items.reduce(
        (sum, it) => sum + it.quantity * it.unitCostXof,
        0,
      );
      const ref = generateRef('ACH');

      const created = await db.transaction(async (tx) => {
        const [purchase] = await tx
          .insert(purchases)
          .values({
            reference: ref,
            supplierId: sup.id,
            status: 'COMMANDE',
            paymentStatus: 'IMPAYE',
            totalAmountXof: roundMoney(totalAmount),
            amountPaidXof: '0.00',
            purchasedAt: new Date(),
            notes: parsed.data.notes || null,
            createdBy: req.auth!.userId,
          })
          .returning();

        if (!purchase) throw new Error('Création achat échouée.');

        for (const it of parsed.data.items) {
          await tx.insert(purchaseItems).values({
            purchaseId: purchase.id,
            productId: it.productId,
            quantity: roundQty(it.quantity),
            receivedQuantity: '0.000',
            unitCostXof: roundMoney(it.unitCostXof),
            subtotalXof: roundMoney(it.quantity * it.unitCostXof),
          });
        }

        return purchase;
      });

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'PURCHASE_CREATED',
        entityType: 'purchase',
        entityId: created.id,
        severity: 'INFO',
        details: { reference: ref, supplier: sup.name, totalAmountXof: totalAmount },
        req,
      });

      res.status(201).json({ purchase: created });
    } catch (error) {
      console.error('Create purchase error:', error);
      res.status(500).json({ error: 'Impossible de créer la commande fournisseur.' });
    }
  },
);

const receivePurchaseSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  notes: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        purchaseItemId: z.string().uuid(),
        receiveQuantity: z.number().positive().max(1_000_000),
      }),
    )
    .min(1)
    .max(200),
});

// Idempotent partial/full reception — NEVER double-counted!
suppliersRecipesRouter.post(
  '/purchases/:id/receive',
  requireAuth,
  requirePermission('purchases.manage'),
  async (req: AuthRequest, res) => {
    try {
      const purchaseId = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(purchaseId).success) {
        res.status(400).json({ error: 'Identifiant d’achat invalide.' });
        return;
      }

      const parsed = receivePurchaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Quantités de réception invalides.' });
        return;
      }

      const affectedProductIds: string[] = [];

      const txResult = await db.transaction(async (tx) => {
        // Idempotency check
        const existingRec = await tx
          .select({ id: purchaseReceptions.id, receptionRef: purchaseReceptions.receptionRef })
          .from(purchaseReceptions)
          .where(eq(purchaseReceptions.idempotencyKey, parsed.data.idempotencyKey))
          .limit(1);
        if (existingRec[0]) {
          return { duplicate: true as const, receptionRef: existingRec[0].receptionRef };
        }

        const [purchase] = await tx
          .select()
          .from(purchases)
          .where(eq(purchases.id, purchaseId))
          .for('update')
          .limit(1);
        if (!purchase) {
          return { error: 'Commande fournisseur introuvable.', status: 404 as const };
        }
        if (purchase.status === 'ANNULE' || purchase.status === 'RECU') {
          return {
            error: 'Cette commande est déjà intégralement réceptionnée ou annulée.',
            status: 409 as const,
          };
        }

        const allItems = await tx
          .select()
          .from(purchaseItems)
          .where(eq(purchaseItems.purchaseId, purchaseId));
        const itemMap = new Map(allItems.map((i) => [i.id, i]));

        // Aggregate duplicate purchaseItemIds to prevent over-receiving past ordered quantity
        const aggregatedItems = new Map<string, number>();
        for (const reqItem of parsed.data.items) {
          aggregatedItems.set(
            reqItem.purchaseItemId,
            (aggregatedItems.get(reqItem.purchaseItemId) ?? 0) + reqItem.receiveQuantity,
          );
        }

        const summaryItems: Array<{ productId: string; received: number }> = [];
        const receptionRef = generateRef('REC');

        for (const [purchaseItemId, receiveQuantity] of aggregatedItems.entries()) {
          const dbItem = itemMap.get(purchaseItemId);
          if (!dbItem) {
            return { error: 'Ligne d’achat introuvable.', status: 400 as const };
          }
          const ordered = toNum(dbItem.quantity);
          const alreadyRec = toNum(dbItem.receivedQuantity);
          const remaining = ordered - alreadyRec;

          if (receiveQuantity > remaining + 0.0001) {
            return {
              error: `Quantité supérieure au reste à recevoir (${remaining}).`,
              status: 409 as const,
            };
          }

          const newReceived = alreadyRec + receiveQuantity;
          await tx
            .update(purchaseItems)
            .set({ receivedQuantity: roundQty(newReceived) })
            .where(eq(purchaseItems.id, dbItem.id));

          // Update product stock and last cost with row lock
          const [prod] = await tx
            .select()
            .from(products)
            .where(eq(products.id, dbItem.productId))
            .for('update')
            .limit(1);
          if (!prod) continue;

          const before = toNum(prod.currentStock);
          const after = before + receiveQuantity;
          const unitCost = toNum(dbItem.unitCostXof);

          await tx
            .update(products)
            .set({
              currentStock: roundQty(after),
              unitCostXof: roundMoney(unitCost),
              supplierId: purchase.supplierId,
              entryDate: todayDateLome(),
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id));

          await tx.insert(stockMovements).values({
            movementRef: generateRef('MVT'),
            productId: prod.id,
            movementType: 'ENTREE',
            quantity: roundQty(receiveQuantity),
            stockBefore: roundQty(before),
            stockAfter: roundQty(after),
            unitCostXof: roundMoney(unitCost),
            referenceType: 'RECEPTION_ACHAT',
            referenceId: `${purchase.reference} / ${receptionRef}`,
            reason: `Réception commande fournisseur ${purchase.reference}`,
            notes: parsed.data.notes || null,
            createdBy: req.auth!.userId,
          });

          affectedProductIds.push(prod.id);
          summaryItems.push({ productId: prod.id, received: receiveQuantity });
        }

        // Re-check all lines to set status PARTIEL or RECU
        const refreshed = await tx
          .select()
          .from(purchaseItems)
          .where(eq(purchaseItems.purchaseId, purchaseId));
        const allComplete = refreshed.every(
          (r) => toNum(r.receivedQuantity) >= toNum(r.quantity) - 0.0001,
        );

        await tx
          .update(purchases)
          .set({
            status: allComplete ? 'RECU' : 'PARTIEL',
            receivedDate: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(purchases.id, purchaseId));

        await tx.insert(purchaseReceptions).values({
          purchaseId,
          receptionRef,
          idempotencyKey: parsed.data.idempotencyKey,
          itemsSummaryJson: summaryItems,
          notes: parsed.data.notes || null,
          receivedBy: req.auth!.userId,
        });

        return {
          status: 201 as const,
          receptionRef,
          newStatus: allComplete ? 'RECU' : 'PARTIEL',
          purchaseRef: purchase.reference,
        };
      });

      if ('duplicate' in txResult) {
        res.status(200).json({
          message: 'Réception déjà comptabilisée (idempotence garantie).',
          receptionRef: txResult.receptionRef,
          duplicate: true,
        });
        return;
      }

      if ('error' in txResult) {
        res.status(txResult.status).json({ error: txResult.error });
        return;
      }

      for (const pid of Array.from(new Set(affectedProductIds))) {
        await recalculateRecipesUsingProduct(pid);
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'PURCHASE_RECEIVED',
        entityType: 'purchase',
        entityId: purchaseId,
        severity: 'INFO',
        details: {
          purchaseRef: txResult.purchaseRef,
          receptionRef: txResult.receptionRef,
          newStatus: txResult.newStatus,
        },
        req,
      });

      res.status(201).json(txResult);
    } catch (error) {
      console.error('Receive purchase error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer la réception.' });
    }
  },
);

const supplierPaymentSchema = z.object({
  amountXof: z.number().positive().max(1_000_000_000),
  method: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(400).optional(),
});

// Records supplier payment linked to expenses with sourceType='ACHAT_RECEPTION' (prevents double counting with COGS!)
suppliersRecipesRouter.post(
  '/purchases/:id/payments',
  requireAuth,
  requirePermission('purchases.manage'),
  async (req: AuthRequest, res) => {
    try {
      const purchaseId = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(purchaseId).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = supplierPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Données de paiement invalides.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const [purchase] = await tx
          .select()
          .from(purchases)
          .where(eq(purchases.id, purchaseId))
          .for('update')
          .limit(1);
        if (!purchase) {
          return { error: 'Commande introuvable.', status: 404 as const };
        }
        const [sup] = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, purchase.supplierId))
          .limit(1);

        const total = toNum(purchase.totalAmountXof);
        const alreadyPaid = toNum(purchase.amountPaidXof);
        const remaining = Math.max(0, total - alreadyPaid);

        if (parsed.data.amountXof > remaining + 0.01) {
          return {
            error: `Montant supérieur à la dette restante (${Math.round(remaining)} FCFA).`,
            status: 409 as const,
          };
        }

        const newPaid = alreadyPaid + parsed.data.amountXof;
        const payStatus = newPaid >= total - 0.01 ? 'PAYE' : 'PARTIEL';

        // Find Nourriture or Autres category for treasury tracking (marked ACHAT_RECEPTION to avoid profit double-count!)
        const [cat] = await tx
          .select()
          .from(expenseCategories)
          .where(eq(expenseCategories.name, 'Nourriture'))
          .limit(1);
        const [fallbackCat] = await tx.select().from(expenseCategories).limit(1);
        const categoryId = cat?.id ?? fallbackCat?.id;
        if (!categoryId) {
          throw new Error('Aucune catégorie de dépense disponible.');
        }

        const payRef = generateRef('PAF');
        const [expRow] = await tx
          .insert(expenses)
          .values({
            reference: generateRef('DEP'),
            categoryId,
            supplierId: purchase.supplierId,
            beneficiary: sup?.name ?? 'Fournisseur',
            label: `Règlement fournisseur ${purchase.reference}`,
            description: `Paiement rattaché à l’achat ${purchase.reference} (hors double-compte COGS).`,
            amountXof: roundMoney(parsed.data.amountXof),
            paymentMethod: parsed.data.method,
            expenseDate: parsed.data.paymentDate,
            expenseTime: new Date(),
            status: 'VALIDEE',
            sourceType: 'ACHAT_RECEPTION',
            sourceId: purchase.id,
            notes: parsed.data.notes || null,
            createdBy: req.auth!.userId,
            updatedBy: req.auth!.userId,
          })
          .returning({ id: expenses.id });

        await tx.insert(supplierPayments).values({
          supplierId: purchase.supplierId,
          purchaseId: purchase.id,
          expenseId: expRow?.id ?? null,
          reference: payRef,
          amountXof: roundMoney(parsed.data.amountXof),
          method: parsed.data.method,
          paymentDate: parsed.data.paymentDate,
          notes: parsed.data.notes || null,
          createdBy: req.auth!.userId,
        });

        await tx
          .update(purchases)
          .set({
            amountPaidXof: roundMoney(newPaid),
            paymentStatus: payStatus,
            updatedAt: new Date(),
          })
          .where(eq(purchases.id, purchase.id));

        return {
          status: 201 as const,
          reference: payRef,
          paymentStatus: payStatus,
          purchaseRef: purchase.reference,
        };
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'SUPPLIER_PAYMENT_RECORDED',
        entityType: 'purchase',
        entityId: purchaseId,
        severity: 'INFO',
        details: {
          reference: result.reference,
          purchaseRef: result.purchaseRef,
          amountXof: parsed.data.amountXof,
          paymentStatus: result.paymentStatus,
        },
        req,
      });

      res.status(201).json(result);
    } catch (error) {
      console.error('Supplier payment error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le paiement fournisseur.' });
    }
  },
);

// ============================================================
// 4. RECIPES & PROFITABILITY CALCULATOR
// ============================================================

suppliersRecipesRouter.get(
  '/recipes',
  requireAuth,
  requireUnlocked,
  async (req: AuthRequest, res) => {
    try {
      const canView =
        req.auth!.permissions.includes('recipes.view') ||
        req.auth!.permissions.includes('orders.manage');
      if (!canView) {
        res.status(403).json({ error: 'Accès refusé aux recettes.' });
        return;
      }

      const includeArchived = req.query['archived'] === 'true';
      const recRows = await db
        .select()
        .from(recipes)
        .where(includeArchived ? undefined : eq(recipes.isArchived, false))
        .orderBy(recipes.name);

      const ids = recRows.map((r) => r.id);
      const ingRows = ids.length
        ? await db
            .select({
              id: recipeIngredients.id,
              recipeId: recipeIngredients.recipeId,
              productId: recipeIngredients.productId,
              productName: products.name,
              currentStock: products.currentStock,
              unitCostXof: products.unitCostXof,
              quantity: recipeIngredients.quantity,
              unit: recipeIngredients.unit,
            })
            .from(recipeIngredients)
            .innerJoin(products, eq(recipeIngredients.productId, products.id))
            .where(inArray(recipeIngredients.recipeId, ids))
        : [];

      const byRecipe = new Map<string, typeof ingRows>();
      for (const ing of ingRows) {
        const list = byRecipe.get(ing.recipeId) ?? [];
        list.push(ing);
        byRecipe.set(ing.recipeId, list);
      }

      res.json({
        recipes: recRows.map((r) => {
          const list = (byRecipe.get(r.id) ?? []).map((i) => ({
            ...i,
            lineCostXof: toNum(i.quantity) * toNum(i.unitCostXof),
          }));
          return {
            ...r,
            ingredients: list,
          };
        }),
      });
    } catch (error) {
      console.error('List recipes error:', error);
      res.status(500).json({ error: 'Impossible de charger les recettes.' });
    }
  },
);

const recipeSchema = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(600).optional(),
  photoData: z.string().nullable().optional(),
  yieldQuantity: z.number().positive().max(10000),
  salePriceXof: z.number().min(0).max(100_000_000),
  instructions: z.string().trim().max(2000).optional(),
  ingredients: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().positive().max(100_000),
        unit: z.string().trim().min(1).max(30),
      }),
    )
    .min(1)
    .max(200),
});

suppliersRecipesRouter.post(
  '/recipes',
  requireAuth,
  requirePermission('recipes.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = recipeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Fiche recette invalide (ajoutez au moins un ingrédient).' });
        return;
      }

      let safePhoto: string | null = null;
      try {
        safePhoto = sanitizeMediaData(parsed.data.photoData);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Image invalide.' });
        return;
      }

      const uniqueIngIds = Array.from(new Set(parsed.data.ingredients.map((i) => i.productId)));
      const foundIngs = await db
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, uniqueIngIds));
      if (foundIngs.length !== uniqueIngIds.length) {
        res.status(400).json({ error: 'Un ou plusieurs ingrédients sélectionnés sont introuvables.' });
        return;
      }

      const createdId = await db.transaction(async (tx) => {
        const [rec] = await tx
          .insert(recipes)
          .values({
            name: parsed.data.name,
            description: parsed.data.description || null,
            photoData: safePhoto,
            yieldQuantity: roundQty(parsed.data.yieldQuantity),
            salePriceXof: roundMoney(parsed.data.salePriceXof),
            instructions: parsed.data.instructions || null,
            isActive: true,
            isArchived: false,
            updatedBy: req.auth!.userId,
          })
          .returning({ id: recipes.id });

        if (!rec) throw new Error('Création recette échouée.');

        for (const ing of parsed.data.ingredients) {
          await tx
            .insert(recipeIngredients)
            .values({
              recipeId: rec.id,
              productId: ing.productId,
              quantity: roundQty(ing.quantity),
              unit: ing.unit,
            })
            .onConflictDoNothing();
        }

        await recalculateRecipeFinancials(rec.id, tx);
        return rec.id;
      });

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'RECIPE_CREATED',
        entityType: 'recipe',
        entityId: createdId,
        severity: 'INFO',
        details: { name: parsed.data.name, salePriceXof: parsed.data.salePriceXof },
        req,
      });

      res.status(201).json({ id: createdId });
    } catch (error) {
      console.error('Create recipe error:', error);
      res.status(500).json({ error: 'Impossible de créer la recette.' });
    }
  },
);

suppliersRecipesRouter.put(
  '/recipes/:id',
  requireAuth,
  requirePermission('recipes.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = recipeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Fiche recette invalide.' });
        return;
      }

      const [existing] = await db.select().from(recipes).where(eq(recipes.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Recette introuvable.' });
        return;
      }

      const uniqueIngIds = Array.from(new Set(parsed.data.ingredients.map((i) => i.productId)));
      const foundIngs = await db
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, uniqueIngIds));
      if (foundIngs.length !== uniqueIngIds.length) {
        res.status(400).json({ error: 'Un ou plusieurs ingrédients sélectionnés sont introuvables.' });
        return;
      }

      let safePhoto = existing.photoData;
      if (parsed.data.photoData !== undefined) {
        try {
          safePhoto = sanitizeMediaData(parsed.data.photoData);
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Image invalide.' });
          return;
        }
      }

      await db.transaction(async (tx) => {
        await tx
          .update(recipes)
          .set({
            name: parsed.data.name,
            description: parsed.data.description || null,
            photoData: safePhoto,
            yieldQuantity: roundQty(parsed.data.yieldQuantity),
            salePriceXof: roundMoney(parsed.data.salePriceXof),
            instructions: parsed.data.instructions || null,
            updatedBy: req.auth!.userId,
            updatedAt: new Date(),
          })
          .where(eq(recipes.id, id));

        await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id));
        for (const ing of parsed.data.ingredients) {
          await tx
            .insert(recipeIngredients)
            .values({
              recipeId: id,
              productId: ing.productId,
              quantity: roundQty(ing.quantity),
              unit: ing.unit,
            })
            .onConflictDoNothing();
        }

        await recalculateRecipeFinancials(id, tx);
      });

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'RECIPE_UPDATED',
        entityType: 'recipe',
        entityId: id,
        severity: 'INFO',
        details: { name: parsed.data.name },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update recipe error:', error);
      res.status(500).json({ error: 'Impossible de modifier la recette.' });
    }
  },
);

suppliersRecipesRouter.post(
  '/recipes/:id/duplicate',
  requireAuth,
  requirePermission('recipes.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }

      const [orig] = await db.select().from(recipes).where(eq(recipes.id, id)).limit(1);
      if (!orig) {
        res.status(404).json({ error: 'Recette introuvable.' });
        return;
      }
      const origIngs = await db
        .select()
        .from(recipeIngredients)
        .where(eq(recipeIngredients.recipeId, id));

      const copyId = await db.transaction(async (tx) => {
        const [copy] = await tx
          .insert(recipes)
          .values({
            name: `${orig.name} (Copie)`,
            description: orig.description,
            photoData: orig.photoData,
            yieldQuantity: orig.yieldQuantity,
            salePriceXof: orig.salePriceXof,
            instructions: orig.instructions,
            isActive: true,
            isArchived: false,
            updatedBy: req.auth!.userId,
          })
          .returning({ id: recipes.id });

        if (!copy) throw new Error('Duplication échouée.');

        for (const ing of origIngs) {
          await tx.insert(recipeIngredients).values({
            recipeId: copy.id,
            productId: ing.productId,
            quantity: ing.quantity,
            unit: ing.unit,
          });
        }
        await recalculateRecipeFinancials(copy.id, tx);
        return copy.id;
      });

      res.status(201).json({ id: copyId });
    } catch (error) {
      console.error('Duplicate recipe error:', error);
      res.status(500).json({ error: 'Impossible de dupliquer la recette.' });
    }
  },
);

suppliersRecipesRouter.patch(
  '/recipes/:id/archive',
  requireAuth,
  requirePermission('recipes.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const archived = Boolean(req.body?.isArchived ?? true);
      const [updated] = await db
        .update(recipes)
        .set({ isArchived: archived, isActive: !archived, updatedAt: new Date() })
        .where(eq(recipes.id, id))
        .returning({ id: recipes.id });
      if (!updated) {
        res.status(404).json({ error: 'Recette introuvable.' });
        return;
      }
      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: archived ? 'RECIPE_ARCHIVED' : 'RECIPE_RESTORED',
        entityType: 'recipe',
        entityId: id,
        severity: 'INFO',
        req,
      });
      res.json({ ok: true });
    } catch (error) {
      console.error('Archive recipe error:', error);
      res.status(500).json({ error: 'Impossible de mettre à jour le statut.' });
    }
  },
);
