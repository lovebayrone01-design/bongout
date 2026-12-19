import { Router } from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  expenseCategories,
  expenses,
  products,
  stockMovements,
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
  recalculateRecipesUsingProduct,
  roundMoney,
  roundQty,
  sanitizeMediaData,
  todayDateLome,
  toNum,
} from './phase2-helpers.ts';

export const financeStockRouter = Router();

// ============================================================
// 1. FINANCES & EXPENSES
// ============================================================

financeStockRouter.get(
  '/expenses/categories',
  requireAuth,
  requireUnlocked,
  async (_req, res) => {
    try {
      const cats = await db
        .select()
        .from(expenseCategories)
        .where(eq(expenseCategories.isActive, true))
        .orderBy(expenseCategories.id);
      res.json({ categories: cats });
    } catch (error) {
      console.error('Expense categories error:', error);
      res.status(500).json({ error: 'Impossible de charger les catégories de dépenses.' });
    }
  },
);

financeStockRouter.get(
  '/expenses',
  requireAuth,
  requirePermission('expenses.view'),
  async (req, res) => {
    try {
      const search = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
      const categoryId = req.query['categoryId'] ? Number(req.query['categoryId']) : null;
      const fromDate = typeof req.query['from'] === 'string' ? req.query['from'].trim() : '';
      const toDate = typeof req.query['to'] === 'string' ? req.query['to'].trim() : '';

      const conditions = [eq(expenses.isDeleted, false)];
      if (categoryId && Number.isInteger(categoryId)) {
        conditions.push(eq(expenses.categoryId, categoryId));
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
        conditions.push(gte(expenses.expenseDate, fromDate));
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        conditions.push(lte(expenses.expenseDate, toDate));
      }
      if (search) {
        const pattern = `%${search}%`;
        conditions.push(
          or(
            ilike(expenses.label, pattern),
            ilike(expenses.reference, pattern),
            ilike(sql`COALESCE(${expenses.beneficiary}, '')`, pattern),
            ilike(sql`COALESCE(${expenses.description}, '')`, pattern),
          )!,
        );
      }

      const rows = await db
        .select({
          id: expenses.id,
          reference: expenses.reference,
          categoryId: expenses.categoryId,
          categoryName: expenseCategories.name,
          supplierId: expenses.supplierId,
          supplierName: suppliers.name,
          beneficiary: expenses.beneficiary,
          label: expenses.label,
          description: expenses.description,
          amountXof: expenses.amountXof,
          paymentMethod: expenses.paymentMethod,
          expenseDate: expenses.expenseDate,
          expenseTime: expenses.expenseTime,
          receiptFilename: expenses.receiptFilename,
          hasReceipt: sql<boolean>`${expenses.receiptData} IS NOT NULL`,
          status: expenses.status,
          sourceType: expenses.sourceType,
          notes: expenses.notes,
          authorName: users.fullName,
          createdAt: expenses.createdAt,
          updatedAt: expenses.updatedAt,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.id))
        .leftJoin(suppliers, eq(expenses.supplierId, suppliers.id))
        .innerJoin(users, eq(expenses.createdBy, users.id))
        .where(and(...conditions))
        .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
        .limit(300);

      // Compute exact daily, weekly, monthly, annual totals (Africa/Lome)
      const today = todayDateLome();
      const [y, m, d] = today.split('-').map(Number);
      const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
      const dow = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() - (dow - 1));
      const weekStart = dt.toISOString().slice(0, 10);
      const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
      const yearStart = `${y}-01-01`;

      const [agg] = await db
        .select({
          daily: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.expenseDate} = ${today} AND ${expenses.sourceType} != 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
          weekly: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.expenseDate} >= ${weekStart} AND ${expenses.sourceType} != 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
          monthly: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.expenseDate} >= ${monthStart} AND ${expenses.sourceType} != 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
          annual: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.expenseDate} >= ${yearStart} AND ${expenses.sourceType} != 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
          supplierPaymentsMonthly: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.expenseDate} >= ${monthStart} AND ${expenses.sourceType} = 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
        })
        .from(expenses)
        .where(and(eq(expenses.isDeleted, false), eq(expenses.status, 'VALIDEE')));

      res.json({
        expenses: rows,
        totals: {
          daily: toNum(agg?.daily),
          weekly: toNum(agg?.weekly),
          monthly: toNum(agg?.monthly),
          annual: toNum(agg?.annual),
          supplierPaymentsMonthly: toNum(agg?.supplierPaymentsMonthly),
        },
      });
    } catch (error) {
      console.error('List expenses error:', error);
      res.status(500).json({ error: 'Impossible de charger les dépenses.' });
    }
  },
);

financeStockRouter.get(
  '/expenses/:id/receipt',
  requireAuth,
  requirePermission('expenses.view'),
  async (req, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const [row] = await db
        .select({
          receiptData: expenses.receiptData,
          receiptFilename: expenses.receiptFilename,
        })
        .from(expenses)
        .where(eq(expenses.id, id))
        .limit(1);
      if (!row?.receiptData) {
        res.status(404).json({ error: 'Aucun justificatif attaché.' });
        return;
      }
      res.json(row);
    } catch (error) {
      console.error('Receipt error:', error);
      res.status(500).json({ error: 'Impossible de lire le justificatif.' });
    }
  },
);

const expenseSchema = z.object({
  label: z.string().trim().min(2).max(160),
  categoryId: z.number().int().positive(),
  amountXof: z.number().positive().max(1_000_000_000),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']),
  supplierId: z.string().uuid().nullable().optional(),
  beneficiary: z.string().trim().max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  receiptData: z.string().nullable().optional(),
  receiptFilename: z.string().max(160).nullable().optional(),
});

financeStockRouter.post(
  '/expenses',
  requireAuth,
  requirePermission('expenses.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = expenseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Données de dépense invalides. Vérifiez tous les champs.' });
        return;
      }

      let safeReceipt: string | null = null;
      try {
        safeReceipt = sanitizeMediaData(parsed.data.receiptData);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Justificatif invalide.' });
        return;
      }

      const [cat] = await db
        .select()
        .from(expenseCategories)
        .where(eq(expenseCategories.id, parsed.data.categoryId))
        .limit(1);
      if (!cat) {
        res.status(400).json({ error: 'Catégorie de dépense introuvable.' });
        return;
      }

      if (parsed.data.supplierId) {
        const [sup] = await db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.id, parsed.data.supplierId))
          .limit(1);
        if (!sup) {
          res.status(400).json({ error: 'Fournisseur sélectionné introuvable.' });
          return;
        }
      }

      const ref = generateRef('DEP');
      const [created] = await db
        .insert(expenses)
        .values({
          reference: ref,
          categoryId: parsed.data.categoryId,
          supplierId: parsed.data.supplierId ?? null,
          beneficiary: parsed.data.beneficiary || null,
          label: parsed.data.label,
          description: parsed.data.description || null,
          amountXof: roundMoney(parsed.data.amountXof),
          paymentMethod: parsed.data.paymentMethod,
          expenseDate: parsed.data.expenseDate,
          expenseTime: new Date(),
          receiptData: safeReceipt,
          receiptFilename: safeReceipt ? (parsed.data.receiptFilename ?? 'justificatif') : null,
          status: 'VALIDEE',
          sourceType: 'MANUEL',
          createdBy: req.auth!.userId,
          updatedBy: req.auth!.userId,
        })
        .returning({ id: expenses.id, reference: expenses.reference });

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EXPENSE_CREATED',
        entityType: 'expense',
        entityId: created?.id ?? null,
        severity: 'INFO',
        details: {
          reference: ref,
          label: parsed.data.label,
          amountXof: parsed.data.amountXof,
          category: cat.name,
        },
        req,
      });

      res.status(201).json({ expense: created });
    } catch (error) {
      console.error('Create expense error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer cette dépense.' });
    }
  },
);

financeStockRouter.put(
  '/expenses/:id',
  requireAuth,
  requirePermission('expenses.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = expenseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Données de modification invalides.' });
        return;
      }

      const [existing] = await db.select().from(expenses).where(eq(expenses.id, id)).limit(1);
      if (!existing || existing.isDeleted) {
        res.status(404).json({ error: 'Dépense introuvable.' });
        return;
      }

      const [cat] = await db
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(eq(expenseCategories.id, parsed.data.categoryId))
        .limit(1);
      if (!cat) {
        res.status(400).json({ error: 'Catégorie de dépense introuvable.' });
        return;
      }

      if (parsed.data.supplierId) {
        const [sup] = await db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.id, parsed.data.supplierId))
          .limit(1);
        if (!sup) {
          res.status(400).json({ error: 'Fournisseur sélectionné introuvable.' });
          return;
        }
      }

      let safeReceipt = existing.receiptData;
      let safeFilename = existing.receiptFilename;
      if (parsed.data.receiptData !== undefined) {
        try {
          safeReceipt = sanitizeMediaData(parsed.data.receiptData);
          safeFilename = safeReceipt ? (parsed.data.receiptFilename ?? 'justificatif') : null;
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Justificatif invalide.' });
          return;
        }
      }

      await db
        .update(expenses)
        .set({
          label: parsed.data.label,
          categoryId: parsed.data.categoryId,
          supplierId: parsed.data.supplierId ?? null,
          beneficiary: parsed.data.beneficiary || null,
          description: parsed.data.description || null,
          amountXof: roundMoney(parsed.data.amountXof),
          paymentMethod: parsed.data.paymentMethod,
          expenseDate: parsed.data.expenseDate,
          receiptData: safeReceipt,
          receiptFilename: safeFilename,
          updatedBy: req.auth!.userId,
          updatedAt: new Date(),
        })
        .where(eq(expenses.id, id));

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EXPENSE_UPDATED',
        entityType: 'expense',
        entityId: id,
        severity: 'WARNING',
        details: {
          reference: existing.reference,
          oldAmount: toNum(existing.amountXof),
          newAmount: parsed.data.amountXof,
        },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update expense error:', error);
      res.status(500).json({ error: 'Impossible de modifier la dépense.' });
    }
  },
);

financeStockRouter.delete(
  '/expenses/:id',
  requireAuth,
  requirePermission('expenses.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim().length >= 3
          ? req.body.reason.trim().slice(0, 300)
          : 'Suppression autorisée depuis le journal des dépenses';

      const [existing] = await db.select().from(expenses).where(eq(expenses.id, id)).limit(1);
      if (!existing || existing.isDeleted) {
        res.status(404).json({ error: 'Dépense introuvable.' });
        return;
      }

      // Soft delete to preserve accounting audit trail
      await db
        .update(expenses)
        .set({
          isDeleted: true,
          status: 'ANNULEE',
          deletedReason: reason,
          updatedBy: req.auth!.userId,
          updatedAt: new Date(),
        })
        .where(eq(expenses.id, id));

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EXPENSE_VOIDED',
        entityType: 'expense',
        entityId: id,
        severity: 'CRITICAL',
        details: {
          reference: existing.reference,
          amountXof: toNum(existing.amountXof),
          reason,
        },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Void expense error:', error);
      res.status(500).json({ error: 'Impossible d’annuler cette dépense.' });
    }
  },
);

// ============================================================
// 2. STOCKS & PRODUCTS
// ============================================================

financeStockRouter.get(
  '/products',
  requireAuth,
  requireUnlocked,
  async (req: AuthRequest, res) => {
    try {
      const canView =
        req.auth!.permissions.includes('products.view') ||
        req.auth!.permissions.includes('stock.view');
      if (!canView) {
        res.status(403).json({ error: 'Accès refusé aux produits.' });
        return;
      }

      const rows = await db
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          category: products.category,
          unit: products.unit,
          photoData: products.photoData,
          supplierId: products.supplierId,
          supplierName: suppliers.name,
          entryDate: products.entryDate,
          expiryDate: products.expiryDate,
          unitCostXof: products.unitCostXof,
          salePriceXof: products.salePriceXof,
          currentStock: products.currentStock,
          minStockAlert: products.minStockAlert,
          isSellable: products.isSellable,
          isIngredient: products.isIngredient,
          isActive: products.isActive,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .leftJoin(suppliers, eq(products.supplierId, suppliers.id))
        .where(eq(products.isActive, true))
        .orderBy(products.category, products.name);

      const today = todayDateLome();
      let stockValueXof = 0;
      let lowStockCount = 0;
      let outOfStockCount = 0;
      let expiredCount = 0;
      let expiringSoonCount = 0;

      const soonDate = new Date();
      soonDate.setDate(soonDate.getDate() + 7);
      const soonStr = soonDate.toISOString().slice(0, 10);

      const enriched = rows.map((p) => {
        const qty = toNum(p.currentStock);
        const minQty = toNum(p.minStockAlert);
        const cost = toNum(p.unitCostXof);
        const value = Math.max(0, qty) * cost;
        stockValueXof += value;

        const isOut = qty <= 0;
        const isLow = qty > 0 && minQty > 0 && qty <= minQty;
        const isExpired = Boolean(p.expiryDate && p.expiryDate < today);
        const isExpiringSoon = Boolean(
          p.expiryDate && p.expiryDate >= today && p.expiryDate <= soonStr,
        );

        if (isOut) outOfStockCount += 1;
        else if (isLow) lowStockCount += 1;
        if (isExpired) expiredCount += 1;
        else if (isExpiringSoon) expiringSoonCount += 1;

        return {
          ...p,
          stockValueXof: value,
          isOut,
          isLow,
          isExpired,
          isExpiringSoon,
        };
      });

      res.json({
        products: enriched,
        summary: {
          totalProducts: enriched.length,
          stockValueXof,
          lowStockCount,
          outOfStockCount,
          expiredCount,
          expiringSoonCount,
        },
      });
    } catch (error) {
      console.error('List products error:', error);
      res.status(500).json({ error: 'Impossible de charger les produits.' });
    }
  },
);

const createProductSchema = z.object({
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(60),
  unit: z.string().trim().min(1).max(30),
  unitCostXof: z.number().min(0).max(100_000_000),
  salePriceXof: z.number().min(0).max(100_000_000).optional(),
  initialStock: z.number().min(0).max(1_000_000).optional(),
  minStockAlert: z.number().min(0).max(1_000_000),
  supplierId: z.string().uuid().nullable().optional(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  photoData: z.string().nullable().optional(),
  isSellable: z.boolean().optional(),
  isIngredient: z.boolean().optional(),
});

financeStockRouter.post(
  '/products',
  requireAuth,
  requirePermission('stock.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createProductSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations produit invalides.' });
        return;
      }

      let safePhoto: string | null = null;
      try {
        safePhoto = sanitizeMediaData(parsed.data.photoData);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Image invalide.' });
        return;
      }

      if (parsed.data.supplierId) {
        const [sup] = await db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.id, parsed.data.supplierId))
          .limit(1);
        if (!sup) {
          res.status(400).json({ error: 'Fournisseur sélectionné introuvable.' });
          return;
        }
      }

      const initialQty = parsed.data.initialStock ?? 0;
      const sku = generateRef('PRD');

      const created = await db.transaction(async (tx) => {
        const [prod] = await tx
          .insert(products)
          .values({
            sku,
            name: parsed.data.name,
            category: parsed.data.category,
            unit: parsed.data.unit,
            photoData: safePhoto,
            supplierId: parsed.data.supplierId ?? null,
            entryDate: parsed.data.entryDate || todayDateLome(),
            expiryDate: parsed.data.expiryDate || null,
            unitCostXof: roundMoney(parsed.data.unitCostXof),
            salePriceXof: roundMoney(parsed.data.salePriceXof ?? 0),
            currentStock: roundQty(initialQty),
            minStockAlert: roundQty(parsed.data.minStockAlert),
            isSellable: parsed.data.isSellable ?? false,
            isIngredient: parsed.data.isIngredient ?? true,
            isActive: true,
          })
          .returning();

        if (prod && initialQty > 0) {
          await tx.insert(stockMovements).values({
            movementRef: generateRef('MVT'),
            productId: prod.id,
            movementType: 'ENTREE',
            quantity: roundQty(initialQty),
            stockBefore: roundQty(0),
            stockAfter: roundQty(initialQty),
            unitCostXof: roundMoney(parsed.data.unitCostXof),
            referenceType: 'INITIALISATION',
            referenceId: prod.sku,
            reason: 'Stock initial à la création du produit',
            createdBy: req.auth!.userId,
          });
        }
        return prod;
      });

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: created?.id ?? null,
        severity: 'INFO',
        details: { name: parsed.data.name, sku, initialQty },
        req,
      });

      res.status(201).json({ product: created });
    } catch (error) {
      console.error('Create product error:', error);
      res.status(500).json({ error: 'Impossible de créer ce produit.' });
    }
  },
);

const updateProductSchema = z.object({
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(60),
  unit: z.string().trim().min(1).max(30),
  unitCostXof: z.number().min(0).max(100_000_000),
  salePriceXof: z.number().min(0).max(100_000_000).optional(),
  minStockAlert: z.number().min(0).max(1_000_000),
  supplierId: z.string().uuid().nullable().optional(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  photoData: z.string().nullable().optional(),
  isSellable: z.boolean().optional(),
  isIngredient: z.boolean().optional(),
});

// NOTE: Intentionally forbids silently modifying currentStock here — MUST use /stock-movements!
financeStockRouter.put(
  '/products/:id',
  requireAuth,
  requirePermission('stock.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant produit invalide.' });
        return;
      }
      const parsed = updateProductSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations produit invalides.' });
        return;
      }

      const [existing] = await db.select().from(products).where(eq(products.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Produit introuvable.' });
        return;
      }

      if (parsed.data.supplierId) {
        const [sup] = await db
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.id, parsed.data.supplierId))
          .limit(1);
        if (!sup) {
          res.status(400).json({ error: 'Fournisseur sélectionné introuvable.' });
          return;
        }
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

      const priceChanged = toNum(existing.unitCostXof) !== parsed.data.unitCostXof;

      await db
        .update(products)
        .set({
          name: parsed.data.name,
          category: parsed.data.category,
          unit: parsed.data.unit,
          photoData: safePhoto,
          supplierId: parsed.data.supplierId ?? null,
          entryDate: parsed.data.entryDate || existing.entryDate,
          expiryDate: parsed.data.expiryDate || null,
          unitCostXof: roundMoney(parsed.data.unitCostXof),
          salePriceXof: roundMoney(parsed.data.salePriceXof ?? toNum(existing.salePriceXof)),
          minStockAlert: roundQty(parsed.data.minStockAlert),
          isSellable: parsed.data.isSellable ?? existing.isSellable,
          isIngredient: parsed.data.isIngredient ?? existing.isIngredient,
          updatedAt: new Date(),
        })
        .where(eq(products.id, id));

      if (priceChanged) {
        await recalculateRecipesUsingProduct(id);
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: id,
        severity: 'INFO',
        details: { name: parsed.data.name, priceChanged, newUnitCost: parsed.data.unitCostXof },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update product error:', error);
      res.status(500).json({ error: 'Impossible de modifier ce produit.' });
    }
  },
);

financeStockRouter.get(
  '/stock-movements',
  requireAuth,
  requirePermission('stock.view'),
  async (req, res) => {
    try {
      const productId = typeof req.query['productId'] === 'string' ? req.query['productId'] : '';
      const rows = await db
        .select({
          id: stockMovements.id,
          movementRef: stockMovements.movementRef,
          productId: stockMovements.productId,
          productName: products.name,
          unit: products.unit,
          movementType: stockMovements.movementType,
          quantity: stockMovements.quantity,
          stockBefore: stockMovements.stockBefore,
          stockAfter: stockMovements.stockAfter,
          unitCostXof: stockMovements.unitCostXof,
          referenceType: stockMovements.referenceType,
          referenceId: stockMovements.referenceId,
          reason: stockMovements.reason,
          notes: stockMovements.notes,
          authorName: users.fullName,
          createdAt: stockMovements.createdAt,
        })
        .from(stockMovements)
        .innerJoin(products, eq(stockMovements.productId, products.id))
        .innerJoin(users, eq(stockMovements.createdBy, users.id))
        .where(
          productId && z.string().uuid().safeParse(productId).success
            ? eq(stockMovements.productId, productId)
            : undefined,
        )
        .orderBy(desc(stockMovements.createdAt))
        .limit(200);

      res.json({ movements: rows });
    } catch (error) {
      console.error('List stock movements error:', error);
      res.status(500).json({ error: 'Impossible de charger les mouvements de stock.' });
    }
  },
);

const movementSchema = z.object({
  productId: z.string().uuid(),
  movementType: z.enum(['ENTREE', 'SORTIE', 'INVENTAIRE', 'PERTE', 'AJUSTEMENT']),
  quantity: z.number().min(0).max(1_000_000),
  unitCostXof: z.number().min(0).max(100_000_000).optional(),
  reason: z.string().trim().min(3).max(240),
  notes: z.string().trim().max(500).optional(),
  allowNegativeOverride: z.boolean().optional(),
});

financeStockRouter.post(
  '/stock-movements',
  requireAuth,
  requirePermission('stock.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = movementSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Données du mouvement invalides (motif obligatoire).' });
        return;
      }

      if (parsed.data.movementType !== 'INVENTAIRE' && parsed.data.quantity <= 0) {
        res.status(400).json({ error: 'La quantité doit être supérieure à 0.' });
        return;
      }

      const canOverride = req.auth!.permissions.includes('stock.override');

      const result = await db.transaction(async (tx) => {
        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, parsed.data.productId))
          .for('update')
          .limit(1);

        if (!prod) {
          return { error: 'Produit introuvable.', status: 404 as const };
        }

        const before = toNum(prod.currentStock);
        let delta = 0;
        let after = before;

        if (parsed.data.movementType === 'ENTREE' || parsed.data.movementType === 'AJUSTEMENT') {
          delta = parsed.data.quantity;
          after = before + delta;
        } else if (parsed.data.movementType === 'SORTIE' || parsed.data.movementType === 'PERTE') {
          delta = -parsed.data.quantity;
          after = before + delta;
        } else if (parsed.data.movementType === 'INVENTAIRE') {
          // Physical count sets absolute quantity and records difference
          after = parsed.data.quantity;
          delta = after - before;
        }

        if (after < 0 && !(parsed.data.allowNegativeOverride && canOverride)) {
          return {
            error: `Stock insuffisant (${before} ${prod.unit} disponible). Une autorisation explicite est requise pour passer en négatif.`,
            status: 409 as const,
          };
        }

        const costToUse = parsed.data.unitCostXof ?? toNum(prod.unitCostXof);
        const ref = generateRef('MVT');

        await tx
          .update(products)
          .set({
            currentStock: roundQty(after),
            unitCostXof:
              parsed.data.movementType === 'ENTREE' && parsed.data.unitCostXof !== undefined
                ? roundMoney(parsed.data.unitCostXof)
                : prod.unitCostXof,
            entryDate:
              parsed.data.movementType === 'ENTREE' ? todayDateLome() : prod.entryDate,
            updatedAt: new Date(),
          })
          .where(eq(products.id, prod.id));

        const [movement] = await tx
          .insert(stockMovements)
          .values({
            movementRef: ref,
            productId: prod.id,
            movementType: parsed.data.movementType,
            quantity: roundQty(delta),
            stockBefore: roundQty(before),
            stockAfter: roundQty(after),
            unitCostXof: roundMoney(costToUse),
            referenceType: parsed.data.movementType,
            referenceId: ref,
            reason: parsed.data.reason,
            notes: parsed.data.notes || null,
            overrideAuthorizedBy: after < 0 ? req.auth!.userId : null,
            createdBy: req.auth!.userId,
          })
          .returning();

        return {
          status: 201 as const,
          movement,
          productName: prod.name,
          ref,
          before,
          after,
          priceUpdated:
            parsed.data.movementType === 'ENTREE' &&
            parsed.data.unitCostXof !== undefined &&
            parsed.data.unitCostXof !== toNum(prod.unitCostXof),
        };
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      if (result.priceUpdated) {
        await recalculateRecipesUsingProduct(parsed.data.productId);
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: `STOCK_${parsed.data.movementType}`,
        entityType: 'product',
        entityId: parsed.data.productId,
        severity: parsed.data.movementType === 'PERTE' || result.after < 0 ? 'WARNING' : 'INFO',
        details: {
          reference: result.ref,
          product: result.productName,
          before: result.before,
          after: result.after,
          reason: parsed.data.reason,
        },
        req,
      });

      res.status(201).json({ movement: result.movement });
    } catch (error) {
      console.error('Create stock movement error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le mouvement de stock.' });
    }
  },
);
