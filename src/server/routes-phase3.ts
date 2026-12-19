import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appSettings,
  auditLogs,
  cashMovements,
  cashSessions,
  employeePayments,
  employees,
  expenseCategories,
  expenses,
  imcRecords,
  orderItems,
  orders,
  payments,
  permissions,
  products,
  purchaseItems,
  purchaseReceptions,
  purchases,
  recipeIngredients,
  recipes,
  rolePermissions,
  roles,
  stockMovements,
  supplierPayments,
  suppliers,
  synchronizationQueue,
  users,
} from '../db/schema.ts';
import { getDeviceId, recordAuditLog } from './audit.ts';
import {
  type AuthRequest,
  requireAuth,
  requirePermission,
  requireUnlocked,
} from './auth-middleware.ts';
import {
  computeIntegrityChecksum,
  decryptSensitiveText,
  encryptSensitiveText,
  isPersistentEncryptionConfigured,
  safeEqualStrings,
} from './crypto.ts';
import { generateRef, roundMoney, roundQty, todayDateLome, toNum } from './phase2-helpers.ts';

export const phase3Router = Router();

// ============================================================
// Shared helpers for Phase 3 analytics & dates
// ============================================================

function classifyBmi(bmi: number): string {
  if (bmi < 18.5) return 'Insuffisance pondérale';
  if (bmi < 25) return 'Corpulence normale';
  if (bmi < 30) return 'Surpoids';
  if (bmi < 35) return 'Obésité modérée (Classe I)';
  if (bmi < 40) return 'Obésité sévère (Classe II)';
  return 'Obésité morbide (Classe III)';
}

function isValidIsoDate(val: string | undefined): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function addDaysIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function toDateStrLome(d: Date | string): string {
  const dt = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return todayDateLome();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${day}`;
}

function getBucketKey(dateStr: string, granularity: string): string {
  if (granularity === 'annual' || granularity === 'year') {
    return dateStr.slice(0, 4);
  }
  if (granularity === 'monthly' || granularity === 'month') {
    return dateStr.slice(0, 7);
  }
  if (granularity === 'weekly' || granularity === 'week') {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
    const dow = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() - (dow - 1));
    return `Sem. ${dt.toISOString().slice(5, 10)}`;
  }
  return dateStr;
}

function getDefaultRange(period: string): { from: string; to: string; granularity: string } {
  const today = todayDateLome();
  switch (period) {
    case 'daily':
    case 'day':
      return { from: addDaysIso(today, -13), to: today, granularity: 'daily' };
    case 'weekly':
    case 'week':
      return { from: addDaysIso(today, -55), to: today, granularity: 'weekly' };
    case 'annual':
    case 'year':
      return { from: `${Number(today.slice(0, 4)) - 2}-01-01`, to: today, granularity: 'annual' };
    case 'monthly':
    case 'month':
    default:
      return { from: addDaysIso(today, -179), to: today, granularity: 'monthly' };
  }
}

function requireAnyPermission(codes: string[]) {
  return async (req: AuthRequest, res: import('express').Response, next: import('express').NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (req.auth.isLocked) {
      res.status(423).json({ error: 'Session verrouillée. Veuillez saisir votre mot de passe.' });
      return;
    }
    if (!codes.some((c) => req.auth!.permissions.includes(c))) {
      await recordAuditLog({
        userId: req.auth.userId,
        actorLabel: `${req.auth.fullName} (${req.auth.roleCode})`,
        action: 'ACCESS_DENIED',
        entityType: 'permission',
        entityId: codes.join('|'),
        severity: 'WARNING',
        details: { path: req.originalUrl, method: req.method },
        req,
      });
      res.status(403).json({ error: 'Accès refusé : autorisation insuffisante.' });
      return;
    }
    next();
  };
}

// ============================================================
// 1A. Analytics: Interactive Expense & Revenue Charts
// ============================================================

phase3Router.get(
  '/analytics/expenses',
  requireAuth,
  requireAnyPermission(['expenses.view', 'finance.view']),
  async (req: AuthRequest, res) => {
    try {
      const period = String(req.query['period'] ?? 'monthly');
      const defaults = getDefaultRange(period);
      const from = isValidIsoDate(String(req.query['from'] ?? '')) ? String(req.query['from']) : defaults.from;
      const to = isValidIsoDate(String(req.query['to'] ?? '')) ? String(req.query['to']) : defaults.to;
      const compareFromRaw = String(req.query['compareFrom'] ?? '');
      const compareToRaw = String(req.query['compareTo'] ?? '');
      const categoryIdRaw = String(req.query['categoryId'] ?? '');
      const categoryId = /^\d+$/.test(categoryIdRaw) ? Number(categoryIdRaw) : null;

      const canViewRevenue = req.auth!.permissions.includes('finance.view');

      const minDate = compareFromRaw && isValidIsoDate(compareFromRaw) && compareFromRaw < from ? compareFromRaw : from;
      const maxDate = compareToRaw && isValidIsoDate(compareToRaw) && compareToRaw > to ? compareToRaw : to;
      const minDateTs = new Date(`${minDate}T00:00:00.000Z`);
      const maxDateTs = new Date(`${maxDate}T23:59:59.999Z`);

      const [cats, allExpenses, allOrders] = await Promise.all([
        db
          .select({ id: expenseCategories.id, name: expenseCategories.name })
          .from(expenseCategories)
          .where(eq(expenseCategories.isActive, true))
          .orderBy(expenseCategories.name),
        db
          .select({
            id: expenses.id,
            categoryId: expenses.categoryId,
            categoryName: expenseCategories.name,
            amountXof: expenses.amountXof,
            expenseDate: expenses.expenseDate,
            sourceType: expenses.sourceType,
            status: expenses.status,
          })
          .from(expenses)
          .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.id))
          .where(
            and(
              eq(expenses.isDeleted, false),
              ne(expenses.status, 'ANNULEE'),
              ne(expenses.sourceType, 'ACHAT_RECEPTION'),
              gte(expenses.expenseDate, minDate),
              lte(expenses.expenseDate, maxDate),
            ),
          ),
        canViewRevenue
          ? db
              .select({
                id: orders.id,
                totalXof: orders.totalXof,
                openedAt: orders.openedAt,
                status: orders.status,
              })
              .from(orders)
              .where(
                and(
                  ne(orders.status, 'ANNULEE'),
                  gte(orders.openedAt, minDateTs),
                  lte(orders.openedAt, maxDateTs),
                ),
              )
          : Promise.resolve([]),
      ]);

      const filteredExpenses = allExpenses.filter((e) => {
        if (e.expenseDate < from || e.expenseDate > to) return false;
        if (categoryId !== null && e.categoryId !== categoryId) return false;
        return true;
      });

      const filteredOrders = allOrders.filter((o) => {
        const d = toDateStrLome(o.openedAt);
        return d >= from && d <= to;
      });

      // Build bucketed evolution series
      const bucketMap = new Map<string, { label: string; expenses: number; revenue: number }>();
      for (const e of filteredExpenses) {
        const key = getBucketKey(e.expenseDate, defaults.granularity);
        const cur = bucketMap.get(key) ?? { label: key, expenses: 0, revenue: 0 };
        cur.expenses += toNum(e.amountXof);
        bucketMap.set(key, cur);
      }
      for (const o of filteredOrders) {
        const d = toDateStrLome(o.openedAt);
        const key = getBucketKey(d, defaults.granularity);
        const cur = bucketMap.get(key) ?? { label: key, expenses: 0, revenue: 0 };
        cur.revenue += toNum(o.totalXof);
        bucketMap.set(key, cur);
      }

      const series = Array.from(bucketMap.values())
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((s) => ({
          label: s.label,
          expenses: Math.round(s.expenses),
          revenue: canViewRevenue ? Math.round(s.revenue) : 0,
          net: canViewRevenue ? Math.round(s.revenue - s.expenses) : 0,
        }));

      // Category breakdown
      const catTotals = new Map<number, { categoryId: number; name: string; amount: number; count: number }>();
      for (const e of filteredExpenses) {
        const cur = catTotals.get(e.categoryId) ?? {
          categoryId: e.categoryId,
          name: e.categoryName,
          amount: 0,
          count: 0,
        };
        cur.amount += toNum(e.amountXof);
        cur.count += 1;
        catTotals.set(e.categoryId, cur);
      }
      const totalExpensesXof = Math.round(filteredExpenses.reduce((s, e) => s + toNum(e.amountXof), 0));
      const totalRevenueXof = canViewRevenue
        ? Math.round(filteredOrders.reduce((s, o) => s + toNum(o.totalXof), 0))
        : 0;

      const byCategory = Array.from(catTotals.values())
        .sort((a, b) => b.amount - a.amount)
        .map((c) => ({
          ...c,
          amount: Math.round(c.amount),
          percent: totalExpensesXof > 0 ? Math.round((c.amount / totalExpensesXof) * 1000) / 10 : 0,
        }));

      // Optional Period B comparison
      let comparison: {
        periodA: { from: string; to: string; expenses: number; revenue: number; count: number };
        periodB: { from: string; to: string; expenses: number; revenue: number; count: number };
        expenseDeltaXof: number;
        expenseDeltaPercent: number | null;
      } | null = null;

      if (isValidIsoDate(compareFromRaw) && isValidIsoDate(compareToRaw)) {
        const compExpenses = allExpenses.filter((e) => {
          if (e.expenseDate < compareFromRaw || e.expenseDate > compareToRaw) return false;
          if (categoryId !== null && e.categoryId !== categoryId) return false;
          return true;
        });
        const compOrders = allOrders.filter((o) => {
          const d = toDateStrLome(o.openedAt);
          return d >= compareFromRaw && d <= compareToRaw;
        });
        const expB = Math.round(compExpenses.reduce((s, e) => s + toNum(e.amountXof), 0));
        const revB = canViewRevenue ? Math.round(compOrders.reduce((s, o) => s + toNum(o.totalXof), 0)) : 0;
        const delta = totalExpensesXof - expB;
        comparison = {
          periodA: { from, to, expenses: totalExpensesXof, revenue: totalRevenueXof, count: filteredExpenses.length },
          periodB: { from: compareFromRaw, to: compareToRaw, expenses: expB, revenue: revB, count: compExpenses.length },
          expenseDeltaXof: delta,
          expenseDeltaPercent: expB > 0 ? Math.round((delta / expB) * 1000) / 10 : null,
        };
      }

      res.json({
        period,
        from,
        to,
        granularity: defaults.granularity,
        canViewRevenue,
        totals: {
          expensesXof: totalExpensesXof,
          revenueXof: totalRevenueXof,
          netXof: totalRevenueXof - totalExpensesXof,
          expenseCount: filteredExpenses.length,
        },
        categories: cats,
        series,
        byCategory,
        comparison,
      });
    } catch (error) {
      console.error('Expense analytics error:', error);
      res.status(500).json({ error: 'Impossible de calculer les statistiques de dépenses.' });
    }
  },
);

// ============================================================
// 3. Profitability Analytics (STRICT: finance.view)
// ============================================================

phase3Router.get(
  '/analytics/profitability',
  requireAuth,
  requirePermission('finance.view'),
  async (req: AuthRequest, res) => {
    try {
      const period = String(req.query['period'] ?? 'month');
      const today = todayDateLome();
      const defaultFrom =
        period === 'day'
          ? today
          : period === 'week'
            ? addDaysIso(today, -6)
            : period === 'year'
              ? `${today.slice(0, 4)}-01-01`
              : period === 'all'
                ? '2020-01-01'
                : `${today.slice(0, 7)}-01`;

      const from = isValidIsoDate(String(req.query['from'] ?? '')) ? String(req.query['from']) : defaultFrom;
      const to = isValidIsoDate(String(req.query['to'] ?? '')) ? String(req.query['to']) : today;
      const itemCategory = String(req.query['category'] ?? '').trim();

      const fromTs = new Date(`${from}T00:00:00.000Z`);
      const toTs = new Date(`${to}T23:59:59.999Z`);

      const [allOrders, allPayments, allExpenses, allRecipes, allProducts] = await Promise.all([
        db
          .select()
          .from(orders)
          .where(and(ne(orders.status, 'ANNULEE'), gte(orders.openedAt, fromTs), lte(orders.openedAt, toTs))),
        db
          .select()
          .from(payments)
          .where(and(eq(payments.status, 'CONFIRME'), gte(payments.paidAt, fromTs), lte(payments.paidAt, toTs))),
        db
          .select({
            id: expenses.id,
            amountXof: expenses.amountXof,
            expenseDate: expenses.expenseDate,
            sourceType: expenses.sourceType,
            status: expenses.status,
            isDeleted: expenses.isDeleted,
          })
          .from(expenses)
          .where(
            and(
              eq(expenses.isDeleted, false),
              ne(expenses.status, 'ANNULEE'),
              gte(expenses.expenseDate, from),
              lte(expenses.expenseDate, to),
            ),
          ),
        db.select().from(recipes).where(eq(recipes.isArchived, false)),
        db.select({ id: products.id, name: products.name, category: products.category, unitCostXof: products.unitCostXof }).from(products),
      ]);

      const orderIds = allOrders.map((o) => o.id);
      const allOrderItems = orderIds.length
        ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
        : [];

      const productMap = new Map(allProducts.map((p) => [p.id, p]));
      const recipeMap = new Map(allRecipes.map((r) => [r.id, r]));

      const periodOrders = allOrders.filter((o) => {
        const d = toDateStrLome(o.openedAt);
        return d >= from && d <= to;
      });
      const periodOrderIds = new Set(periodOrders.map((o) => o.id));
      const orderDateMap = new Map(periodOrders.map((o) => [o.id, toDateStrLome(o.openedAt)]));

      const periodPayments = allPayments.filter((p) => {
        const d = toDateStrLome(p.paidAt);
        return d >= from && d <= to;
      });

      const operatingExpenses = allExpenses.filter(
        (e) => e.sourceType !== 'ACHAT_RECEPTION' && e.expenseDate >= from && e.expenseDate <= to,
      );
      const supplierSettlements = allExpenses.filter(
        (e) => e.sourceType === 'ACHAT_RECEPTION' && e.expenseDate >= from && e.expenseDate <= to,
      );

      const totalRevenueXof = Math.round(periodOrders.reduce((s, o) => s + toNum(o.totalXof), 0));
      const collectedPaymentsXof = Math.round(periodPayments.reduce((s, p) => s + toNum(p.amountXof), 0));
      const totalCogsXof = Math.round(periodOrders.reduce((s, o) => s + toNum(o.cogsEstimatedXof), 0));
      const totalOperatingExpensesXof = Math.round(operatingExpenses.reduce((s, e) => s + toNum(e.amountXof), 0));
      const totalSupplierSettlementsXof = Math.round(supplierSettlements.reduce((s, e) => s + toNum(e.amountXof), 0));
      const grossProfitXof = totalRevenueXof - totalCogsXof;
      const netProfitXof = grossProfitXof - totalOperatingExpensesXof;
      const grossMarginPercent = totalRevenueXof > 0 ? Math.round((grossProfitXof / totalRevenueXof) * 1000) / 10 : 0;
      const netMarginPercent = totalRevenueXof > 0 ? Math.round((netProfitXof / totalRevenueXof) * 1000) / 10 : 0;

      // Per-dish aggregation from real order_items
      const dishMap = new Map<
        string,
        {
          key: string;
          name: string;
          kind: 'Recette' | 'Produit';
          category: string;
          quantitySold: number;
          revenueXof: number;
          costXof: number;
          marginXof: number;
          marginPercent: number;
        }
      >();

      for (const item of allOrderItems) {
        if (!periodOrderIds.has(item.orderId)) continue;
        const prod = item.productId ? productMap.get(item.productId) : null;
        const rec = item.recipeId ? recipeMap.get(item.recipeId) : null;
        const category = rec ? 'Recettes / Plats' : (prod?.category ?? 'Autres');
        if (itemCategory && category !== itemCategory) continue;

        const key = item.recipeId ? `r:${item.recipeId}` : item.productId ? `p:${item.productId}` : `n:${item.itemName ?? 'Article'}`;
        const name = item.itemName ?? rec?.name ?? prod?.name ?? 'Article';
        const qty = toNum(item.quantity) + toNum(item.extraPortions);
        const rev = toNum(item.subtotalXof);
        const unitCost = toNum(item.unitCostXof) || (rec ? toNum(rec.costPerPortionXof) : toNum(prod?.unitCostXof));
        const cost = unitCost * qty;

        const cur = dishMap.get(key) ?? {
          key,
          name,
          kind: item.recipeId ? 'Recette' : 'Produit',
          category,
          quantitySold: 0,
          revenueXof: 0,
          costXof: 0,
          marginXof: 0,
          marginPercent: 0,
        };
        cur.quantitySold += qty;
        cur.revenueXof += rev;
        cur.costXof += cost;
        dishMap.set(key, cur);
      }

      const dishes = Array.from(dishMap.values()).map((d) => {
        const margin = d.revenueXof - d.costXof;
        return {
          ...d,
          quantitySold: Math.round(d.quantitySold * 100) / 100,
          revenueXof: Math.round(d.revenueXof),
          costXof: Math.round(d.costXof),
          marginXof: Math.round(margin),
          marginPercent: d.revenueXof > 0 ? Math.round((margin / d.revenueXof) * 1000) / 10 : 0,
        };
      });

      const bestSelling = [...dishes].sort((a, b) => b.quantitySold - a.quantitySold).slice(0, 10);
      const mostProfitable = [...dishes].sort((a, b) => b.marginXof - a.marginXof).slice(0, 10);
      const leastProfitable = [...dishes].sort((a, b) => a.marginXof - b.marginXof).slice(0, 10);

      // Theoretical recipe margins (from catalog even before sales occur)
      const recipeMargins = allRecipes
        .map((r) => ({
          id: r.id,
          name: r.name,
          costPerPortionXof: Math.round(toNum(r.costPerPortionXof)),
          salePriceXof: Math.round(toNum(r.salePriceXof)),
          profitMarginXof: Math.round(toNum(r.profitMarginXof)),
          marginPercent: Math.round(toNum(r.marginPercent) * 10) / 10,
        }))
        .sort((a, b) => b.profitMarginXof - a.profitMarginXof);

      // Evolution chart (sales vs costs vs operating expenses)
      const gran = period === 'year' ? 'monthly' : 'daily';
      const evoMap = new Map<string, { label: string; revenue: number; cogs: number; expenses: number; net: number }>();
      for (const o of periodOrders) {
        const d = orderDateMap.get(o.id) ?? toDateStrLome(o.openedAt);
        const key = getBucketKey(d, gran);
        const cur = evoMap.get(key) ?? { label: key, revenue: 0, cogs: 0, expenses: 0, net: 0 };
        cur.revenue += toNum(o.totalXof);
        cur.cogs += toNum(o.cogsEstimatedXof);
        evoMap.set(key, cur);
      }
      for (const e of operatingExpenses) {
        const key = getBucketKey(e.expenseDate, gran);
        const cur = evoMap.get(key) ?? { label: key, revenue: 0, cogs: 0, expenses: 0, net: 0 };
        cur.expenses += toNum(e.amountXof);
        evoMap.set(key, cur);
      }
      const evolution = Array.from(evoMap.values())
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((x) => ({
          label: x.label,
          revenue: Math.round(x.revenue),
          cogs: Math.round(x.cogs),
          expenses: Math.round(x.expenses),
          net: Math.round(x.revenue - x.cogs - x.expenses),
        }));

      const categories = Array.from(new Set(['Recettes / Plats', ...allProducts.map((p) => p.category)])).sort();

      res.json({
        period,
        from,
        to,
        summary: {
          revenueXof: totalRevenueXof,
          collectedPaymentsXof,
          receivablesXof: Math.max(0, totalRevenueXof - collectedPaymentsXof),
          cogsConsumedXof: totalCogsXof,
          operatingExpensesXof: totalOperatingExpensesXof,
          supplierSettlementsXof: totalSupplierSettlementsXof,
          grossProfitXof,
          netProfitXof,
          grossMarginPercent,
          netMarginPercent,
          ordersCount: periodOrders.length,
        },
        categories,
        evolution,
        bestSelling,
        mostProfitable,
        leastProfitable,
        recipeMargins,
      });
    } catch (error) {
      console.error('Profitability analytics error:', error);
      res.status(500).json({ error: 'Impossible de calculer l’analyse de rentabilité.' });
    }
  },
);

// ============================================================
// 1B. Confidential IMC Tracker (STRICT: imc.view / imc.manage)
//     NEVER included in financial reports or dashboard payloads!
// ============================================================

phase3Router.get('/imc/employees', requireAuth, requirePermission('imc.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        position: employees.position,
        status: employees.status,
      })
      .from(employees)
      .orderBy(employees.fullName);
    res.json({ employees: rows });
  } catch (error) {
    console.error('IMC employees fetch error:', error);
    res.status(500).json({ error: 'Impossible de charger la liste du personnel autorisé.' });
  }
});

phase3Router.get('/imc', requireAuth, requirePermission('imc.view'), async (req: AuthRequest, res) => {
  try {
    const employeeId = String(req.query['employeeId'] ?? '').trim();
    if (employeeId && !z.string().uuid().safeParse(employeeId).success) {
      res.status(400).json({ error: 'Identifiant employé invalide.' });
      return;
    }
    const rows = await db
      .select({
        id: imcRecords.id,
        employeeId: imcRecords.employeeId,
        employeeName: employees.fullName,
        recordedDate: imcRecords.recordedDate,
        weightKg: imcRecords.weightKg,
        heightCm: imcRecords.heightCm,
        bmiValue: imcRecords.bmiValue,
        classification: imcRecords.classification,
        confidentialNotes: imcRecords.confidentialNotes,
        createdAt: imcRecords.createdAt,
      })
      .from(imcRecords)
      .innerJoin(employees, eq(imcRecords.employeeId, employees.id))
      .where(employeeId ? eq(imcRecords.employeeId, employeeId) : undefined)
      .orderBy(desc(imcRecords.recordedDate), desc(imcRecords.createdAt))
      .limit(200);

    const records = rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      recordedDate: r.recordedDate,
      weightKg: r.weightKg,
      heightCm: r.heightCm,
      heightM: (toNum(r.heightCm) / 100).toFixed(2),
      bmiValue: r.bmiValue,
      classification: r.classification,
      confidentialNotes: decryptSensitiveText(r.confidentialNotes),
      createdAt: r.createdAt,
    }));

    res.json({
      records,
      persistentEncryption: isPersistentEncryptionConfigured(),
    });
  } catch (error) {
    console.error('IMC list error:', error);
    res.status(500).json({ error: 'Impossible de charger les relevés IMC confidentiels.' });
  }
});

const imcSchema = z.object({
  employeeId: z.string().uuid(),
  recordedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weightKg: z.coerce.number().min(20).max(350),
  heightM: z.coerce.number().min(0.8).max(2.6),
  confidentialNotes: z.string().max(1000).optional().nullable(),
});

phase3Router.post('/imc', requireAuth, requirePermission('imc.manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = imcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mesures invalides (poids en kg: 20–350, taille en mètres: 0,80–2,60).' });
      return;
    }

    const [emp] = await db.select({ id: employees.id }).from(employees).where(eq(employees.id, parsed.data.employeeId)).limit(1);
    if (!emp) {
      res.status(404).json({ error: 'Employé introuvable.' });
      return;
    }

    const heightCm = parsed.data.heightM * 100;
    const bmi = parsed.data.weightKg / (parsed.data.heightM * parsed.data.heightM);
    const classification = classifyBmi(bmi);
    const encryptedNotes = encryptSensitiveText(parsed.data.confidentialNotes);

    const [created] = await db
      .insert(imcRecords)
      .values({
        employeeId: parsed.data.employeeId,
        recordedDate: parsed.data.recordedDate,
        weightKg: parsed.data.weightKg.toFixed(2),
        heightCm: heightCm.toFixed(2),
        bmiValue: bmi.toFixed(2),
        classification,
        confidentialNotes: encryptedNotes,
        recordedBy: req.auth!.userId,
      })
      .returning();

    // Never log health measurements or notes in audit_logs!
    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'IMC_RECORD_CREATED',
      entityType: 'imc_record',
      entityId: created?.id ?? null,
      severity: 'INFO',
      details: { confidential: true },
      req,
    });

    res.status(201).json({
      record: {
        ...created,
        heightM: parsed.data.heightM.toFixed(2),
        confidentialNotes: decryptSensitiveText(created?.confidentialNotes),
      },
    });
  } catch (error) {
    console.error('IMC create error:', error);
    res.status(500).json({ error: 'Impossible d’enregistrer cette mesure IMC.' });
  }
});

phase3Router.put('/imc/:id', requireAuth, requirePermission('imc.manage'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(id).success) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const parsed = imcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mesures invalides.' });
      return;
    }

    const [existing] = await db.select({ id: imcRecords.id }).from(imcRecords).where(eq(imcRecords.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Mesure IMC introuvable.' });
      return;
    }

    const [emp] = await db.select({ id: employees.id }).from(employees).where(eq(employees.id, parsed.data.employeeId)).limit(1);
    if (!emp) {
      res.status(404).json({ error: 'Employé introuvable.' });
      return;
    }

    const heightCm = parsed.data.heightM * 100;
    const bmi = parsed.data.weightKg / (parsed.data.heightM * parsed.data.heightM);
    const classification = classifyBmi(bmi);
    const encryptedNotes = encryptSensitiveText(parsed.data.confidentialNotes);

    const [updated] = await db
      .update(imcRecords)
      .set({
        employeeId: parsed.data.employeeId,
        recordedDate: parsed.data.recordedDate,
        weightKg: parsed.data.weightKg.toFixed(2),
        heightCm: heightCm.toFixed(2),
        bmiValue: bmi.toFixed(2),
        classification,
        confidentialNotes: encryptedNotes,
      })
      .where(eq(imcRecords.id, id))
      .returning();

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'IMC_RECORD_UPDATED',
      entityType: 'imc_record',
      entityId: id,
      severity: 'WARNING',
      details: { confidential: true },
      req,
    });

    res.json({
      record: {
        ...updated,
        heightM: parsed.data.heightM.toFixed(2),
        confidentialNotes: decryptSensitiveText(updated?.confidentialNotes),
      },
    });
  } catch (error) {
    console.error('IMC update error:', error);
    res.status(500).json({ error: 'Impossible de modifier cette mesure IMC.' });
  }
});

phase3Router.delete('/imc/:id', requireAuth, requirePermission('imc.manage'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(id).success) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }

    const deleted = await db.delete(imcRecords).where(eq(imcRecords.id, id)).returning({ id: imcRecords.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Mesure IMC introuvable.' });
      return;
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'IMC_RECORD_DELETED',
      entityType: 'imc_record',
      entityId: id,
      severity: 'CRITICAL',
      details: { confidential: true },
      req,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('IMC delete error:', error);
    res.status(500).json({ error: 'Impossible de supprimer cette mesure IMC.' });
  }
});

// ============================================================
// 2. Professional Reports Center (NO IMC DATA EVER!)
// ============================================================

const REPORT_TITLES: Record<string, string> = {
  journalier: 'Rapport journalier global',
  hebdomadaire: 'Rapport hebdomadaire global',
  mensuel: 'Rapport mensuel global',
  annuel: 'Rapport annuel global',
  depenses: 'Rapport des dépenses',
  revenus: 'Rapport des revenus & encaissements',
  ventes: 'Rapport des ventes & commandes',
  benefices: 'Rapport des bénéfices & rentabilité',
  achats: 'Rapport des achats fournisseurs',
  fournisseurs: 'Rapport de situation fournisseurs',
  stocks: 'Rapport des stocks & alertes',
  caisse: 'Rapport des sessions de caisse',
  employes: 'Rapport du personnel',
};

phase3Router.get('/reports/users', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const perms = req.auth!.permissions;
    if (!perms.some((p) => ['finance.view', 'expenses.view', 'orders.view', 'stock.view', 'audit.view'].includes(p))) {
      res.status(403).json({ error: 'Accès refusé.' });
      return;
    }
    const canListAll = perms.some((p) => ['audit.view', 'finance.view', 'expenses.view'].includes(p));
    const rows = canListAll
      ? await db
          .select({ id: users.id, fullName: users.fullName, roleCode: roles.code })
          .from(users)
          .innerJoin(roles, eq(users.roleId, roles.id))
          .orderBy(users.fullName)
      : [{ id: req.auth!.userId, fullName: req.auth!.fullName, roleCode: req.auth!.roleCode }];
    res.json({ users: rows });
  } catch (error) {
    console.error('Report users error:', error);
    res.status(500).json({ error: 'Impossible de charger la liste des utilisateurs.' });
  }
});

phase3Router.get('/reports/history', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const perms = req.auth!.permissions;
    if (!perms.some((p) => ['finance.view', 'expenses.view', 'orders.view', 'stock.view', 'audit.view'].includes(p))) {
      res.status(403).json({ error: 'Accès refusé.' });
      return;
    }
    const canSeeAll = perms.includes('audit.view') || perms.includes('finance.view');
    const rows = await db
      .select({
        id: auditLogs.id,
        actorLabel: auditLogs.actorLabel,
        detailsJson: auditLogs.detailsJson,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(
        canSeeAll
          ? eq(auditLogs.action, 'REPORT_GENERATED')
          : and(eq(auditLogs.action, 'REPORT_GENERATED'), eq(auditLogs.userId, req.auth!.userId)),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);

    res.json({ history: rows });
  } catch (error) {
    console.error('Report history error:', error);
    res.status(500).json({ error: 'Impossible de charger l’historique des rapports.' });
  }
});

phase3Router.get('/reports/generate', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const type = String(req.query['type'] ?? 'mensuel');
    if (!(type in REPORT_TITLES)) {
      res.status(400).json({ error: 'Type de rapport inconnu.' });
      return;
    }
    const perms = req.auth!.permissions;

    // Enforce granular RBAC per report type
    const allowedMap: Record<string, string[]> = {
      journalier: ['finance.view', 'orders.view'],
      hebdomadaire: ['finance.view'],
      mensuel: ['finance.view'],
      annuel: ['finance.view'],
      depenses: ['expenses.view', 'finance.view'],
      revenus: ['finance.view', 'payments.view'],
      ventes: ['orders.view', 'finance.view'],
      benefices: ['finance.view'],
      achats: ['purchases.view', 'finance.view'],
      fournisseurs: ['suppliers.view', 'finance.view'],
      stocks: ['stock.view'],
      caisse: ['cash.view', 'finance.view'],
      employes: ['employees.view'],
    };
    const needed = allowedMap[type] ?? ['finance.view'];
    if (!needed.some((p) => perms.includes(p))) {
      res.status(403).json({ error: 'Accès refusé pour ce type de rapport.' });
      return;
    }

    const today = todayDateLome();
    const defaultFrom =
      type === 'journalier'
        ? today
        : type === 'hebdomadaire'
          ? addDaysIso(today, -6)
          : type === 'annuel'
            ? `${today.slice(0, 4)}-01-01`
            : `${today.slice(0, 7)}-01`;
    const from = isValidIsoDate(String(req.query['from'] ?? '')) ? String(req.query['from']) : defaultFrom;
    const to = isValidIsoDate(String(req.query['to'] ?? '')) ? String(req.query['to']) : today;
    if (from > to) {
      res.status(400).json({ error: 'La date de début doit être antérieure ou égale à la date de fin.' });
      return;
    }
    const categoryFilter = String(req.query['category'] ?? '').trim();
    const userIdFilter = String(req.query['userId'] ?? '').trim();
    const operationTypeFilter = String(req.query['operationType'] ?? '').trim();
    const hasValidUserFilter = z.string().uuid().safeParse(userIdFilter).success;

    let columns: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let summary: Array<{ label: string; value: string | number; isMoney?: boolean }> = [];

    const userRows = await db.select({ id: users.id, fullName: users.fullName }).from(users);
    const userName = (id: string | null | undefined) =>
      userRows.find((u) => u.id === id)?.fullName ?? 'Système';

    if (type === 'depenses') {
      const list = await db
        .select({
          reference: expenses.reference,
          expenseDate: expenses.expenseDate,
          label: expenses.label,
          categoryName: expenseCategories.name,
          beneficiary: expenses.beneficiary,
          paymentMethod: expenses.paymentMethod,
          amountXof: expenses.amountXof,
          sourceType: expenses.sourceType,
          createdBy: expenses.createdBy,
        })
        .from(expenses)
        .innerJoin(expenseCategories, eq(expenses.categoryId, expenseCategories.id))
        .where(and(eq(expenses.isDeleted, false), ne(expenses.status, 'ANNULEE')))
        .orderBy(desc(expenses.expenseDate));

      const filtered = list.filter((e) => {
        if (e.expenseDate < from || e.expenseDate > to) return false;
        if (categoryFilter && e.categoryName !== categoryFilter) return false;
        if (hasValidUserFilter && e.createdBy !== userIdFilter) return false;
        if (operationTypeFilter && e.sourceType !== operationTypeFilter) return false;
        return true;
      });
      const opTotal = filtered
        .filter((e) => e.sourceType !== 'ACHAT_RECEPTION')
        .reduce((s, e) => s + toNum(e.amountXof), 0);
      const allTotal = filtered.reduce((s, e) => s + toNum(e.amountXof), 0);

      columns = ['Référence', 'Date', 'Libellé', 'Catégorie', 'Origine', 'Paiement', 'Auteur', 'Montant (FCFA)'];
      rows = filtered.map((e) => [
        e.reference,
        e.expenseDate,
        e.label,
        e.categoryName,
        e.sourceType,
        e.paymentMethod,
        userName(e.createdBy),
        Math.round(toNum(e.amountXof)),
      ]);
      summary = [
        { label: 'Opérations', value: filtered.length },
        { label: 'Charges opérationnelles', value: Math.round(opTotal), isMoney: true },
        { label: 'Total brut (incl. règlements achats)', value: Math.round(allTotal), isMoney: true },
      ];
    } else if (type === 'revenus') {
      const list = await db
        .select()
        .from(payments)
        .where(eq(payments.status, 'CONFIRME'))
        .orderBy(desc(payments.paidAt));
      const filtered = list.filter((p) => {
        const d = toDateStrLome(p.paidAt);
        if (d < from || d > to) return false;
        if (hasValidUserFilter && p.createdBy !== userIdFilter) return false;
        if (operationTypeFilter && p.method !== operationTypeFilter) return false;
        return true;
      });
      const total = filtered.reduce((s, p) => s + toNum(p.amountXof), 0);
      const cash = filtered.filter((p) => p.method === 'ESPECES').reduce((s, p) => s + toNum(p.amountXof), 0);
      columns = ['Date', 'Référence', 'Mode', 'Auteur', 'Montant (FCFA)'];
      rows = filtered.map((p) => [
        toDateStrLome(p.paidAt),
        p.reference ?? '—',
        p.method,
        userName(p.createdBy),
        Math.round(toNum(p.amountXof)),
      ]);
      summary = [
        { label: 'Encaissements', value: filtered.length },
        { label: 'Total encaissé', value: Math.round(total), isMoney: true },
        { label: 'Dont espèces', value: Math.round(cash), isMoney: true },
        { label: 'Dont électronique', value: Math.round(total - cash), isMoney: true },
      ];
    } else if (type === 'ventes') {
      const list = await db
        .select()
        .from(orders)
        .where(ne(orders.status, 'ANNULEE'))
        .orderBy(desc(orders.openedAt));
      const filtered = list.filter((o) => {
        const d = toDateStrLome(o.openedAt);
        if (d < from || d > to) return false;
        if (hasValidUserFilter && o.createdBy !== userIdFilter) return false;
        if (operationTypeFilter && o.orderType !== operationTypeFilter) return false;
        return true;
      });
      const total = filtered.reduce((s, o) => s + toNum(o.totalXof), 0);
      const cogs = filtered.reduce((s, o) => s + toNum(o.cogsEstimatedXof), 0);
      columns = ['N° Commande', 'Date', 'Type', 'Table/Client', 'Statut', 'Auteur', 'COGS (FCFA)', 'Total (FCFA)'];
      rows = filtered.map((o) => [
        o.orderNumber,
        toDateStrLome(o.openedAt),
        o.orderType,
        o.tableLabel ?? o.customerName ?? '—',
        o.status,
        userName(o.createdBy),
        Math.round(toNum(o.cogsEstimatedXof)),
        Math.round(toNum(o.totalXof)),
      ]);
      summary = [
        { label: 'Commandes', value: filtered.length },
        { label: 'Chiffre d’affaires', value: Math.round(total), isMoney: true },
        { label: 'Coût matières (COGS)', value: Math.round(cogs), isMoney: true },
        { label: 'Marge brute', value: Math.round(total - cogs), isMoney: true },
      ];
    } else if (type === 'achats') {
      const list = await db
        .select({
          reference: purchases.reference,
          supplierName: suppliers.name,
          status: purchases.status,
          paymentStatus: purchases.paymentStatus,
          totalAmountXof: purchases.totalAmountXof,
          amountPaidXof: purchases.amountPaidXof,
          purchasedAt: purchases.purchasedAt,
          createdBy: purchases.createdBy,
        })
        .from(purchases)
        .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
        .orderBy(desc(purchases.purchasedAt));
      const filtered = list.filter((p) => {
        const d = toDateStrLome(p.purchasedAt);
        if (d < from || d > to) return false;
        if (hasValidUserFilter && p.createdBy !== userIdFilter) return false;
        if (operationTypeFilter && p.status !== operationTypeFilter) return false;
        return true;
      });
      const total = filtered.reduce((s, p) => s + toNum(p.totalAmountXof), 0);
      const paid = filtered.reduce((s, p) => s + toNum(p.amountPaidXof), 0);
      columns = ['Référence', 'Date', 'Fournisseur', 'Statut', 'Paiement', 'Total (FCFA)', 'Payé (FCFA)', 'Reste (FCFA)'];
      rows = filtered.map((p) => [
        p.reference,
        toDateStrLome(p.purchasedAt),
        p.supplierName,
        p.status,
        p.paymentStatus,
        Math.round(toNum(p.totalAmountXof)),
        Math.round(toNum(p.amountPaidXof)),
        Math.round(Math.max(0, toNum(p.totalAmountXof) - toNum(p.amountPaidXof))),
      ]);
      summary = [
        { label: 'Bons d’achat', value: filtered.length },
        { label: 'Total acheté', value: Math.round(total), isMoney: true },
        { label: 'Total réglé', value: Math.round(paid), isMoney: true },
        { label: 'Solde dû', value: Math.round(Math.max(0, total - paid)), isMoney: true },
      ];
    } else if (type === 'fournisseurs') {
      const [supList, purList] = await Promise.all([
        db.select().from(suppliers).where(eq(suppliers.isActive, true)).orderBy(suppliers.name),
        db.select().from(purchases).where(ne(purchases.status, 'ANNULE')),
      ]);
      let totalDebt = 0;
      columns = ['Fournisseur', 'Contact', 'Téléphone', 'Achats', 'Total acheté (FCFA)', 'Payé (FCFA)', 'Dette (FCFA)'];
      rows = supList.map((sup) => {
        const sp = purList.filter((p) => p.supplierId === sup.id);
        const tot = sp.reduce((s, p) => s + toNum(p.totalAmountXof), 0);
        const paid = sp.reduce((s, p) => s + toNum(p.amountPaidXof), 0);
        const debt = Math.max(0, tot - paid);
        totalDebt += debt;
        return [
          sup.name,
          sup.contactName ?? '—',
          sup.phone ?? '—',
          sp.length,
          Math.round(tot),
          Math.round(paid),
          Math.round(debt),
        ];
      });
      summary = [
        { label: 'Fournisseurs actifs', value: supList.length },
        { label: 'Dettes totales', value: Math.round(totalDebt), isMoney: true },
      ];
    } else if (type === 'stocks') {
      const list = await db
        .select()
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(products.category, products.name);
      const filtered = categoryFilter ? list.filter((p) => p.category === categoryFilter) : list;
      let val = 0;
      let lowCount = 0;
      let expiredCount = 0;
      columns = ['SKU', 'Produit', 'Catégorie', 'Stock', 'Unité', 'Seuil min.', 'Péremption', 'Valeur (FCFA)', 'État'];
      rows = filtered.map((p) => {
        const st = toNum(p.currentStock);
        const min = toNum(p.minStockAlert);
        const value = Math.max(0, st) * toNum(p.unitCostXof);
        val += value;
        const isExpired = Boolean(p.expiryDate && p.expiryDate < today);
        const isOut = st <= 0;
        const isLow = st > 0 && st <= min;
        if (isExpired) expiredCount += 1;
        if (isOut || isLow) lowCount += 1;
        const state = isExpired ? 'EXPIRÉ' : isOut ? 'RUPTURE' : isLow ? 'FAIBLE' : 'OK';
        return [
          p.sku,
          p.name,
          p.category,
          st,
          p.unit,
          min,
          p.expiryDate ?? '—',
          Math.round(value),
          state,
        ];
      });
      summary = [
        { label: 'Articles suivis', value: filtered.length },
        { label: 'Valeur totale stock', value: Math.round(val), isMoney: true },
        { label: 'Alertes faibles / rupture', value: lowCount },
        { label: 'Produits expirés', value: expiredCount },
      ];
    } else if (type === 'caisse') {
      const list = await db.select().from(cashSessions).orderBy(desc(cashSessions.openedAt));
      const filtered = list.filter((c) => {
        const d = toDateStrLome(c.openedAt);
        if (d < from || d > to) return false;
        if (hasValidUserFilter && c.userId !== userIdFilter) return false;
        return true;
      });
      columns = [
        'Référence',
        'Ouverture',
        'Responsable',
        'Statut',
        'Fond (FCFA)',
        'Ventes esp. (FCFA)',
        'Électronique (FCFA)',
        'Compté (FCFA)',
        'Écart (FCFA)',
      ];
      rows = filtered.map((c) => [
        c.sessionRef ?? '—',
        toDateStrLome(c.openedAt),
        userName(c.userId),
        c.status,
        Math.round(toNum(c.openingFloatXof)),
        Math.round(toNum(c.cashSalesXof)),
        Math.round(toNum(c.electronicSalesXof)),
        c.actualClosingXof !== null ? Math.round(toNum(c.actualClosingXof)) : '—',
        c.discrepancyXof !== null ? Math.round(toNum(c.discrepancyXof)) : '—',
      ]);
      const cashTotal = filtered.reduce((s, c) => s + toNum(c.cashSalesXof), 0);
      const elecTotal = filtered.reduce((s, c) => s + toNum(c.electronicSalesXof), 0);
      summary = [
        { label: 'Sessions', value: filtered.length },
        { label: 'Total ventes espèces', value: Math.round(cashTotal), isMoney: true },
        { label: 'Total électronique', value: Math.round(elecTotal), isMoney: true },
      ];
    } else if (type === 'employes') {
      // NEVER include IMC data here! Only include salaries when caller has salaries.view
      const canSeeSalaries = perms.includes('salaries.view');
      const list = await db.select().from(employees).orderBy(employees.fullName);
      columns = canSeeSalaries
        ? ['Matricule', 'Nom complet', 'Poste', 'Département', 'Date embauche', 'Statut', 'Salaire base (FCFA)']
        : ['Matricule', 'Nom complet', 'Poste', 'Département', 'Date embauche', 'Statut'];
      rows = list.map((e) =>
        canSeeSalaries
          ? [e.employeeCode, e.fullName, e.position, e.department, e.hireDate ?? '—', e.status, Math.round(toNum(e.baseSalaryXof))]
          : [e.employeeCode, e.fullName, e.position, e.department, e.hireDate ?? '—', e.status],
      );
      summary = [
        { label: 'Effectif total', value: list.length },
        { label: 'Actifs', value: list.filter((e) => e.status === 'ACTIF').length },
        ...(canSeeSalaries
          ? [{ label: 'Masse salariale base', value: Math.round(list.filter((e) => e.status === 'ACTIF').reduce((s, e) => s + toNum(e.baseSalaryXof), 0)), isMoney: true }]
          : []),
      ];
    } else {
      // Global consolidated reports: journalier, hebdomadaire, mensuel, annuel, benefices
      const [allOrders, allPayments, allExpenses] = await Promise.all([
        db.select().from(orders).where(ne(orders.status, 'ANNULEE')),
        db.select().from(payments).where(eq(payments.status, 'CONFIRME')),
        db
          .select({
            expenseDate: expenses.expenseDate,
            amountXof: expenses.amountXof,
            sourceType: expenses.sourceType,
          })
          .from(expenses)
          .where(and(eq(expenses.isDeleted, false), ne(expenses.status, 'ANNULEE'))),
      ]);

      const gran = type === 'annuel' ? 'monthly' : 'daily';
      const map = new Map<string, { label: string; revenue: number; collected: number; cogs: number; opExp: number }>();

      for (const o of allOrders) {
        const d = toDateStrLome(o.openedAt);
        if (d < from || d > to) continue;
        const key = getBucketKey(d, gran);
        const cur = map.get(key) ?? { label: key, revenue: 0, collected: 0, cogs: 0, opExp: 0 };
        cur.revenue += toNum(o.totalXof);
        cur.cogs += toNum(o.cogsEstimatedXof);
        map.set(key, cur);
      }
      for (const p of allPayments) {
        const d = toDateStrLome(p.paidAt);
        if (d < from || d > to) continue;
        const key = getBucketKey(d, gran);
        const cur = map.get(key) ?? { label: key, revenue: 0, collected: 0, cogs: 0, opExp: 0 };
        cur.collected += toNum(p.amountXof);
        map.set(key, cur);
      }
      for (const e of allExpenses) {
        if (e.sourceType === 'ACHAT_RECEPTION') continue;
        if (e.expenseDate < from || e.expenseDate > to) continue;
        const key = getBucketKey(e.expenseDate, gran);
        const cur = map.get(key) ?? { label: key, revenue: 0, collected: 0, cogs: 0, opExp: 0 };
        cur.opExp += toNum(e.amountXof);
        map.set(key, cur);
      }

      const sorted = Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
      const totRev = sorted.reduce((s, r) => s + r.revenue, 0);
      const totCol = sorted.reduce((s, r) => s + r.collected, 0);
      const totCogs = sorted.reduce((s, r) => s + r.cogs, 0);
      const totExp = sorted.reduce((s, r) => s + r.opExp, 0);
      const net = totRev - totCogs - totExp;

      columns = [
        'Période',
        'Ventes (FCFA)',
        'Encaissé (FCFA)',
        'COGS (FCFA)',
        'Dépenses op. (FCFA)',
        'Bénéfice brut (FCFA)',
        'Bénéfice net (FCFA)',
      ];
      rows = sorted.map((r) => [
        r.label,
        Math.round(r.revenue),
        Math.round(r.collected),
        Math.round(r.cogs),
        Math.round(r.opExp),
        Math.round(r.revenue - r.cogs),
        Math.round(r.revenue - r.cogs - r.opExp),
      ]);
      summary = [
        { label: 'Ventes totales', value: Math.round(totRev), isMoney: true },
        { label: 'Paiements encaissés', value: Math.round(totCol), isMoney: true },
        { label: 'COGS consommé', value: Math.round(totCogs), isMoney: true },
        { label: 'Dépenses opérationnelles', value: Math.round(totExp), isMoney: true },
        { label: 'Bénéfice net estimé', value: Math.round(net), isMoney: true },
      ];
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'REPORT_GENERATED',
      entityType: 'report',
      entityId: type,
      severity: 'INFO',
      details: {
        reportType: type,
        title: REPORT_TITLES[type],
        from,
        to,
        rowCount: rows.length,
        category: categoryFilter || null,
      },
      req,
    });

    res.json({
      type,
      title: REPORT_TITLES[type],
      from,
      to,
      generatedAt: new Date().toISOString(),
      generatedBy: req.auth!.fullName,
      currency: 'XOF',
      columns,
      rows,
      summary,
    });
  } catch (error) {
    console.error('Report generation error:', error);
    res.status(500).json({ error: 'Impossible de générer le rapport demandé.' });
  }
});

// ============================================================
// 4. Offline Sync Push & Conflict Resolution Engine
// ============================================================

const syncOpSchema = z.object({
  clientId: z.string().min(6).max(120),
  deviceId: z.string().max(80).optional(),
  entityType: z.enum(['expense', 'order', 'stock_movement']),
  operation: z.enum(['CREATE', 'UPDATE', 'DELETE']).default('CREATE'),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string().optional(),
});

const syncPushSchema = z.object({
  operations: z.array(syncOpSchema).min(1).max(100),
});

phase3Router.post('/sync/push', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const parsed = syncPushSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Lot de synchronisation invalide.' });
      return;
    }
    const headerDevice = getDeviceId(req);
    const results: Array<{
      clientId: string;
      status: 'SYNCHRONISE' | 'CONFLIT' | 'ECHEC';
      entityId?: string | null;
      message: string;
      duplicate?: boolean;
    }> = [];

    for (const op of parsed.data.operations) {
      try {
        // Idempotency check in synchronization_queue
        const [already] = await db
          .select()
          .from(synchronizationQueue)
          .where(eq(synchronizationQueue.clientId, op.clientId))
          .limit(1);

        if (already && already.status === 'SYNCHRONISE') {
          results.push({
            clientId: op.clientId,
            status: 'SYNCHRONISE',
            entityId: already.entityId,
            duplicate: true,
            message: 'Déjà synchronisé (doublon évité).',
          });
          continue;
        }

        const rawDevice = typeof op.deviceId === 'string' ? op.deviceId.trim() : '';
        const deviceTag = /^[a-zA-Z0-9._-]{6,80}$/.test(rawDevice)
          ? rawDevice
          : (headerDevice ?? 'unknown-device');

        const upsertQueueRecord = async (values: {
          entityId?: string | null;
          payloadJson: Record<string, unknown>;
          status: 'SYNCHRONISE' | 'CONFLIT' | 'ECHEC';
          lastError?: string | null;
          syncedAt?: Date | null;
        }) => {
          if (already) {
            await db
              .update(synchronizationQueue)
              .set({
                entityId: values.entityId ?? already.entityId,
                payloadJson: values.payloadJson,
                status: values.status,
                attempts: (already.attempts ?? 1) + 1,
                lastError: values.lastError ?? null,
                syncedAt: values.syncedAt ?? null,
              })
              .where(eq(synchronizationQueue.id, already.id));
          } else {
            await db.insert(synchronizationQueue).values({
              clientId: op.clientId,
              entityType: op.entityType,
              entityId: values.entityId ?? null,
              operation: op.operation,
              payloadJson: values.payloadJson,
              status: values.status,
              attempts: 1,
              lastError: values.lastError ?? null,
              createdBy: req.auth!.userId,
              syncedAt: values.syncedAt ?? null,
            });
          }
        };

        if (op.entityType === 'expense' && op.operation === 'CREATE') {
          if (!req.auth!.permissions.includes('expenses.manage')) {
            throw new Error('Permission expenses.manage requise pour synchroniser une dépense.');
          }
          const expSchema = z.object({
            label: z.string().trim().min(2).max(160),
            categoryId: z.coerce.number().int().positive(),
            amountXof: z.coerce.number().positive().max(1_000_000_000),
            paymentMethod: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']).default('ESPECES'),
            expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            beneficiary: z.string().trim().max(160).optional().nullable(),
            description: z.string().trim().max(1000).optional().nullable(),
          });
          const data = expSchema.safeParse(op.payload);
          if (!data.success) throw new Error('Données de dépense hors ligne invalides.');

          const [cat] = await db
            .select({ id: expenseCategories.id })
            .from(expenseCategories)
            .where(eq(expenseCategories.id, data.data.categoryId))
            .limit(1);
          if (!cat) throw new Error('Catégorie de dépense introuvable sur le serveur.');

          const [created] = await db
            .insert(expenses)
            .values({
              reference: generateRef('DEP'),
              categoryId: data.data.categoryId,
              label: data.data.label,
              amountXof: roundMoney(data.data.amountXof),
              paymentMethod: data.data.paymentMethod,
              expenseDate: data.data.expenseDate,
              beneficiary: data.data.beneficiary ?? null,
              description: data.data.description ?? null,
              status: 'VALIDEE',
              sourceType: 'MANUEL',
              sourceId: `sync:${op.clientId}`,
              createdBy: req.auth!.userId,
            })
            .returning({ id: expenses.id });

          await upsertQueueRecord({
            entityId: created?.id ?? null,
            payloadJson: { ...data.data, deviceId: deviceTag },
            status: 'SYNCHRONISE',
            syncedAt: new Date(),
          });

          results.push({
            clientId: op.clientId,
            status: 'SYNCHRONISE',
            entityId: created?.id ?? null,
            message: 'Dépense synchronisée.',
          });
        } else if (op.entityType === 'stock_movement' && op.operation === 'CREATE') {
          if (!req.auth!.permissions.includes('stock.manage')) {
            throw new Error('Permission stock.manage requise pour synchroniser un mouvement.');
          }
          const movSchema = z.object({
            productId: z.string().uuid(),
            movementType: z.enum(['ENTREE', 'SORTIE', 'PERTE', 'AJUSTEMENT']),
            quantity: z.coerce.number().positive().max(1_000_000),
            reason: z.string().trim().min(2).max(200),
            notes: z.string().trim().max(500).optional().nullable(),
          });
          const data = movSchema.safeParse(op.payload);
          if (!data.success) throw new Error('Mouvement de stock hors ligne invalide.');

          const isPositiveMove = data.data.movementType === 'ENTREE' || data.data.movementType === 'AJUSTEMENT';

          const outcome = await db.transaction(async (tx) => {
            const [prod] = await tx
              .select()
              .from(products)
              .where(eq(products.id, data.data.productId))
              .for('update')
              .limit(1);
            if (!prod) return { conflict: true, message: 'Produit introuvable sur le serveur.', serverStock: 0 };

            const before = toNum(prod.currentStock);
            const delta = isPositiveMove ? data.data.quantity : -data.data.quantity;
            const after = before + delta;

            if (after < 0) {
              return {
                conflict: true,
                message: `Stock insuffisant sur le serveur (${before} ${prod.unit} disponible, sortie demandée ${data.data.quantity}).`,
                serverStock: before,
              };
            }

            await tx
              .update(products)
              .set({ currentStock: roundQty(after), updatedAt: new Date() })
              .where(eq(products.id, prod.id));

            const [mov] = await tx
              .insert(stockMovements)
              .values({
                movementRef: generateRef('STK'),
                productId: prod.id,
                movementType: data.data.movementType,
                quantity: roundQty(delta),
                stockBefore: roundQty(before),
                stockAfter: roundQty(after),
                unitCostXof: prod.unitCostXof,
                referenceType: 'SYNC_OFFLINE',
                referenceId: op.clientId,
                reason: data.data.reason,
                notes: data.data.notes ?? `Sync appareil ${deviceTag}`,
                createdBy: req.auth!.userId,
              })
              .returning({ id: stockMovements.id });

            return { conflict: false, id: mov?.id ?? null };
          });

          if (outcome.conflict) {
            await upsertQueueRecord({
              entityId: data.data.productId,
              payloadJson: { ...data.data, deviceId: deviceTag, serverStock: outcome.serverStock },
              status: 'CONFLIT',
              lastError: outcome.message,
            });
            results.push({ clientId: op.clientId, status: 'CONFLIT', message: outcome.message ?? 'Conflit de stock.' });
          } else {
            await upsertQueueRecord({
              entityId: outcome.id ?? null,
              payloadJson: { ...data.data, deviceId: deviceTag },
              status: 'SYNCHRONISE',
              syncedAt: new Date(),
            });
            results.push({
              clientId: op.clientId,
              status: 'SYNCHRONISE',
              entityId: outcome.id ?? null,
              message: 'Mouvement de stock synchronisé.',
            });
          }
        } else if (op.entityType === 'order' && op.operation === 'CREATE') {
          if (!req.auth!.permissions.includes('orders.manage')) {
            throw new Error('Permission orders.manage requise pour synchroniser une commande.');
          }
          const ordSchema = z.object({
            orderType: z.enum(['SUR_PLACE', 'EMPORTER', 'LIVRAISON']).default('SUR_PLACE'),
            tableLabel: z.string().trim().max(40).optional().nullable(),
            customerName: z.string().trim().max(100).optional().nullable(),
            paymentMethod: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']).default('ESPECES'),
            discountXof: z.coerce.number().min(0).max(100_000_000).default(0),
            payNow: z.boolean().default(true),
            items: z
              .array(
                z.object({
                  productId: z.string().uuid().optional().nullable(),
                  recipeId: z.string().uuid().optional().nullable(),
                  quantity: z.coerce.number().positive().max(500),
                  extraPortions: z.coerce.number().min(0).max(200).default(0),
                }),
              )
              .min(1)
              .max(100),
          });
          const data = ordSchema.safeParse(op.payload);
          if (!data.success) throw new Error('Commande hors ligne invalide.');

          const canAuthorizeDiscount =
            req.auth!.permissions.includes('finance.manage') ||
            req.auth!.permissions.includes('orders.cancel') ||
            req.auth!.roleCode === 'ADMINISTRATEUR' ||
            req.auth!.roleCode === 'GERANT';

          if (data.data.discountXof > 0 && !canAuthorizeDiscount) {
            throw new Error('Permission insuffisante pour appliquer une réduction sur la commande.');
          }

          const canRecordPayment = req.auth!.permissions.includes('payments.manage');
          const shouldPayNow = data.data.payNow && canRecordPayment;

          // Check duplicate idempotencyKey directly on orders table
          const [existingOrd] = await db
            .select({ id: orders.id })
            .from(orders)
            .where(eq(orders.idempotencyKey, op.clientId))
            .limit(1);

          if (existingOrd) {
            results.push({
              clientId: op.clientId,
              status: 'SYNCHRONISE',
              entityId: existingOrd.id,
              duplicate: true,
              message: 'Commande déjà enregistrée (idempotente).',
            });
            continue;
          }

          const createdOrderId = await db.transaction(async (tx) => {
            let subtotal = 0;
            let totalCogs = 0;
            const prepared: Array<{
              productId: string | null;
              recipeId: string | null;
              itemName: string;
              quantity: number;
              extraPortions: number;
              unitPrice: number;
              unitCost: number;
              subtotal: number;
            }> = [];

            for (const item of data.data.items) {
              const totalQty = item.quantity + item.extraPortions;
              if (item.recipeId) {
                const [rec] = await tx.select().from(recipes).where(eq(recipes.id, item.recipeId)).limit(1);
                if (!rec) throw new Error('Recette introuvable pour commande hors ligne.');
                const price = toNum(rec.salePriceXof);
                const cost = toNum(rec.costPerPortionXof);
                subtotal += price * totalQty;
                totalCogs += cost * totalQty;
                prepared.push({
                  productId: null,
                  recipeId: rec.id,
                  itemName: rec.name,
                  quantity: item.quantity,
                  extraPortions: item.extraPortions,
                  unitPrice: price,
                  unitCost: cost,
                  subtotal: price * totalQty,
                });
              } else if (item.productId) {
                const [prod] = await tx.select().from(products).where(eq(products.id, item.productId)).limit(1);
                if (!prod) throw new Error('Produit introuvable pour commande hors ligne.');
                const price = toNum(prod.salePriceXof);
                const cost = toNum(prod.unitCostXof);
                subtotal += price * totalQty;
                totalCogs += cost * totalQty;
                prepared.push({
                  productId: prod.id,
                  recipeId: null,
                  itemName: prod.name,
                  quantity: item.quantity,
                  extraPortions: item.extraPortions,
                  unitPrice: price,
                  unitCost: cost,
                  subtotal: price * totalQty,
                });
              } else {
                throw new Error('Chaque ligne doit référencer une recette ou un produit.');
              }
            }

            const discount = Math.min(subtotal, data.data.discountXof);
            const total = Math.max(0, subtotal - discount);

            const [ord] = await tx
              .insert(orders)
              .values({
                orderNumber: generateRef('CMD'),
                idempotencyKey: op.clientId,
                orderType: data.data.orderType,
                tableLabel: data.data.tableLabel ?? null,
                customerName: data.data.customerName ?? null,
                status: shouldPayNow ? 'SERVIE' : 'EN_ATTENTE',
                paymentMethod: data.data.paymentMethod,
                subtotalXof: roundMoney(subtotal),
                discountXof: roundMoney(discount),
                totalXof: roundMoney(total),
                cogsEstimatedXof: roundMoney(totalCogs),
                stockDeducted: false,
                discountAuthorizedBy: discount > 0 ? req.auth!.userId : null,
                notes: `Synchronisé depuis mode hors ligne (${deviceTag})`,
                createdBy: req.auth!.userId,
                closedAt: shouldPayNow ? new Date() : null,
              })
              .returning({ id: orders.id });

            for (const p of prepared) {
              await tx.insert(orderItems).values({
                orderId: ord!.id,
                productId: p.productId,
                recipeId: p.recipeId,
                itemName: p.itemName,
                quantity: roundMoney(p.quantity),
                extraPortions: roundMoney(p.extraPortions),
                unitPriceXof: roundMoney(p.unitPrice),
                unitCostXof: roundMoney(p.unitCost),
                subtotalXof: roundMoney(p.subtotal),
              });
            }

            if (shouldPayNow && total > 0) {
              await tx.insert(payments).values({
                orderId: ord!.id,
                method: data.data.paymentMethod,
                amountXof: roundMoney(total),
                reference: generateRef('PAY'),
                status: 'CONFIRME',
                createdBy: req.auth!.userId,
              });
            }

            return ord!.id;
          });

          await upsertQueueRecord({
            entityId: createdOrderId,
            payloadJson: { ...data.data, deviceId: deviceTag },
            status: 'SYNCHRONISE',
            syncedAt: new Date(),
          });

          results.push({
            clientId: op.clientId,
            status: 'SYNCHRONISE',
            entityId: createdOrderId,
            message: shouldPayNow || !data.data.payNow
              ? 'Commande synchronisée.'
              : 'Commande synchronisée en attente de paiement (permission payments.manage requise).',
          });
        } else {
          throw new Error('Opération hors ligne non prise en charge.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erreur de synchronisation.';
        const [existingErr] = await db
          .select({ id: synchronizationQueue.id, attempts: synchronizationQueue.attempts })
          .from(synchronizationQueue)
          .where(eq(synchronizationQueue.clientId, op.clientId))
          .limit(1)
          .catch(() => []);
        if (existingErr) {
          await db
            .update(synchronizationQueue)
            .set({ status: 'ECHEC', attempts: (existingErr.attempts ?? 1) + 1, lastError: msg })
            .where(eq(synchronizationQueue.id, existingErr.id))
            .catch(() => {});
        } else {
          await db
            .insert(synchronizationQueue)
            .values({
              clientId: op.clientId,
              entityType: op.entityType,
              operation: op.operation,
              payloadJson: op.payload,
              status: 'ECHEC',
              attempts: 1,
              lastError: msg,
              createdBy: req.auth!.userId,
            })
            .catch(() => {});
        }
        results.push({ clientId: op.clientId, status: 'ECHEC', message: msg });
      }
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'OFFLINE_SYNC_PUSH',
      entityType: 'sync',
      severity: results.some((r) => r.status === 'CONFLIT' || r.status === 'ECHEC') ? 'WARNING' : 'INFO',
      details: {
        total: results.length,
        synced: results.filter((r) => r.status === 'SYNCHRONISE').length,
        conflicts: results.filter((r) => r.status === 'CONFLIT').length,
        failed: results.filter((r) => r.status === 'ECHEC').length,
      },
      req,
    });

    res.json({ results });
  } catch (error) {
    console.error('Sync push error:', error);
    res.status(500).json({ error: 'Erreur lors de la synchronisation hors ligne.' });
  }
});

phase3Router.get('/sync-queue', requireAuth, requirePermission('sync.manage'), async (_req, res) => {
  try {
    const items = await db
      .select()
      .from(synchronizationQueue)
      .where(ne(synchronizationQueue.status, 'ARCHIVE'))
      .orderBy(desc(synchronizationQueue.createdAt))
      .limit(100);
    res.json({ items });
  } catch (error) {
    console.error('Sync queue fetch error:', error);
    res.status(500).json({ error: 'Impossible de consulter la file de synchronisation.' });
  }
});

phase3Router.post('/sync-queue/:id/resolve', requireAuth, requirePermission('sync.manage'), async (req: AuthRequest, res) => {
  try {
    const id = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(id).success) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const actionSchema = z.object({ action: z.enum(['KEEP_SERVER', 'DISMISS', 'RETRY_FORCE']) });
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Action de résolution invalide.' });
      return;
    }

    const [entry] = await db.select().from(synchronizationQueue).where(eq(synchronizationQueue.id, id)).limit(1);
    if (!entry) {
      res.status(404).json({ error: 'Opération introuvable.' });
      return;
    }

    if (entry.status === 'SYNCHRONISE' || entry.status === 'ARCHIVE') {
      res.status(409).json({ error: 'Cette opération de synchronisation a déjà été traitée.' });
      return;
    }

    if (parsed.data.action === 'RETRY_FORCE' && entry.entityType === 'stock_movement') {
      if (!req.auth!.permissions.includes('stock.override')) {
        res.status(403).json({ error: 'La permission stock.override est requise pour forcer un stock négatif.' });
        return;
      }
      const forcePayloadSchema = z.object({
        productId: z.string().uuid(),
        quantity: z.coerce.number().positive().max(1_000_000),
        movementType: z.enum(['ENTREE', 'SORTIE', 'PERTE', 'AJUSTEMENT']).default('SORTIE'),
        reason: z.string().trim().min(2).max(200).default('Correction manuelle conflit sync'),
      });
      const payloadParsed = forcePayloadSchema.safeParse(entry.payloadJson);
      if (!payloadParsed.success) {
        res.status(400).json({ error: 'Données du mouvement en conflit invalides.' });
        return;
      }
      const { productId, quantity, movementType, reason } = payloadParsed.data;
      const isPositive = movementType === 'ENTREE' || movementType === 'AJUSTEMENT';

      const forceOutcome = await db.transaction(async (tx) => {
        const [lockedEntry] = await tx
          .select()
          .from(synchronizationQueue)
          .where(eq(synchronizationQueue.id, entry.id))
          .for('update')
          .limit(1);
        if (!lockedEntry || lockedEntry.status === 'SYNCHRONISE' || lockedEntry.status === 'ARCHIVE') {
          return { error: 'Opération déjà traitée.', status: 409 as const };
        }
        const [prod] = await tx.select().from(products).where(eq(products.id, productId)).for('update').limit(1);
        if (!prod) return { error: 'Produit introuvable.', status: 404 as const };
        const before = toNum(prod.currentStock);
        const delta = isPositive ? quantity : -quantity;
        const after = before + delta;
        await tx.update(products).set({ currentStock: roundQty(after), updatedAt: new Date() }).where(eq(products.id, prod.id));
        await tx.insert(stockMovements).values({
          movementRef: generateRef('STK'),
          productId: prod.id,
          movementType,
          quantity: roundQty(delta),
          stockBefore: roundQty(before),
          stockAfter: roundQty(after),
          unitCostXof: prod.unitCostXof,
          referenceType: 'SYNC_OVERRIDE',
          referenceId: entry.clientId,
          reason,
          overrideAuthorizedBy: req.auth!.userId,
          createdBy: req.auth!.userId,
        });
        await tx
          .update(synchronizationQueue)
          .set({ status: 'SYNCHRONISE', lastError: null, syncedAt: new Date() })
          .where(eq(synchronizationQueue.id, entry.id));
        return { ok: true as const };
      });
      if ('error' in forceOutcome) {
        res.status(forceOutcome.status ?? 409).json({ error: forceOutcome.error });
        return;
      }
    } else {
      await db
        .update(synchronizationQueue)
        .set({
          status: 'ARCHIVE',
          lastError: `Résolu (${parsed.data.action}) par ${req.auth!.fullName}`,
          syncedAt: new Date(),
        })
        .where(eq(synchronizationQueue.id, entry.id));
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'SYNC_CONFLICT_RESOLVED',
      entityType: 'sync',
      entityId: entry.id,
      severity: parsed.data.action === 'RETRY_FORCE' ? 'CRITICAL' : 'INFO',
      details: { resolution: parsed.data.action, clientId: entry.clientId },
      req,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Sync resolve error:', error);
    res.status(500).json({ error: 'Impossible de résoudre ce conflit.' });
  }
});

// ============================================================
// 6. Full Backup, Auto-Snapshot, Integrity Check & Restore
//    STRICTLY PROTECTED: backup.export (ADMIN)
// ============================================================

async function buildFullSnapshot() {
  const [
    allRoles,
    allPerms,
    allRolePerms,
    allSettings,
    allCategories,
    allUsersSafe,
    allEmployees,
    allImcEncrypted,
    allSuppliers,
    allProducts,
    allStockMovements,
    allRecipes,
    allRecipeIngredients,
    allPurchases,
    allPurchaseItems,
    allPurchaseReceptions,
    allExpenses,
    allSupplierPayments,
    allEmployeePayments,
    allCashSessions,
    allOrders,
    allOrderItems,
    allPayments,
    allCashMovements,
  ] = await Promise.all([
    db.select().from(roles),
    db.select().from(permissions),
    db.select().from(rolePermissions),
    db.select().from(appSettings),
    db.select().from(expenseCategories),
    // Never export password hashes or session token hashes
    db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        roleId: users.roleId,
        isActive: users.isActive,
        createdAt: users.createdAt,
      })
      .from(users),
    db.select().from(employees),
    // IMC confidential notes remain encrypted in the backup snapshot!
    db.select().from(imcRecords),
    db.select().from(suppliers),
    db.select().from(products),
    db.select().from(stockMovements),
    db.select().from(recipes),
    db.select().from(recipeIngredients),
    db.select().from(purchases),
    db.select().from(purchaseItems),
    db.select().from(purchaseReceptions),
    db.select().from(expenses),
    db.select().from(supplierPayments),
    db.select().from(employeePayments),
    db.select().from(cashSessions),
    db.select().from(orders),
    db.select().from(orderItems),
    db.select().from(payments),
    db.select().from(cashMovements),
  ]);

  const snapshot = {
    roles: allRoles,
    permissions: allPerms,
    rolePermissions: allRolePerms,
    appSettings: allSettings,
    expenseCategories: allCategories,
    users: allUsersSafe,
    employees: allEmployees,
    imcRecords: allImcEncrypted,
    suppliers: allSuppliers,
    products: allProducts,
    stockMovements: allStockMovements,
    recipes: allRecipes,
    recipeIngredients: allRecipeIngredients,
    purchases: allPurchases,
    purchaseItems: allPurchaseItems,
    purchaseReceptions: allPurchaseReceptions,
    expenses: allExpenses,
    supplierPayments: allSupplierPayments,
    employeePayments: allEmployeePayments,
    cashSessions: allCashSessions,
    orders: allOrders,
    orderItems: allOrderItems,
    payments: allPayments,
    cashMovements: allCashMovements,
  };

  const counts = Object.fromEntries(
    Object.entries(snapshot).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]),
  );

  const checksum = computeIntegrityChecksum(snapshot);
  return { snapshot, counts, checksum };
}

phase3Router.get('/backups/export', requireAuth, requirePermission('backup.export'), async (req: AuthRequest, res) => {
  try {
    const { snapshot, counts, checksum } = await buildFullSnapshot();
    const exportedAt = new Date().toISOString();

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'BACKUP_EXPORTED',
      entityType: 'backup',
      severity: 'CRITICAL',
      details: { checksum, totalRecords: Object.values(counts).reduce((a, b) => a + b, 0) },
      req,
    });

    res.json({
      formatVersion: '3.0',
      application: 'RESTAURANT ROUGE',
      currency: 'XOF',
      timezone: 'Africa/Lome',
      exportedAt,
      imcNotesEncrypted: true,
      checksum,
      counts,
      snapshot,
    });
  } catch (error) {
    console.error('Backup export error:', error);
    res.status(500).json({ error: 'Impossible d’exporter la sauvegarde complète.' });
  }
});

phase3Router.post('/backups/auto-snapshot', requireAuth, requirePermission('backup.export'), async (req: AuthRequest, res) => {
  try {
    const { counts, checksum } = await buildFullSnapshot();
    const timestamp = new Date().toISOString();
    const meta = JSON.stringify({ timestamp, checksum, totalRecords: Object.values(counts).reduce((a, b) => a + b, 0) });

    await db
      .insert(appSettings)
      .values({
        key: 'last_auto_snapshot',
        value: meta,
        description: 'Dernier instantané de sauvegarde et empreinte SHA-256',
        updatedBy: req.auth!.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: meta, updatedBy: req.auth!.userId, updatedAt: new Date() },
      });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'BACKUP_SNAPSHOT_VERIFIED',
      entityType: 'backup',
      severity: 'INFO',
      details: { checksum, totalRecords: Object.values(counts).reduce((a, b) => a + b, 0) },
      req,
    });

    res.json({ ok: true, timestamp, checksum, counts });
  } catch (error) {
    console.error('Auto snapshot error:', error);
    res.status(500).json({ error: 'Impossible de créer l’instantané de sauvegarde.' });
  }
});

phase3Router.get('/backups/history', requireAuth, requirePermission('backup.export'), async (_req, res) => {
  try {
    const [logs, lastSnap] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          actorLabel: auditLogs.actorLabel,
          action: auditLogs.action,
          severity: auditLogs.severity,
          detailsJson: auditLogs.detailsJson,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(inArray(auditLogs.action, ['BACKUP_EXPORTED', 'BACKUP_SNAPSHOT_VERIFIED', 'BACKUP_RESTORED', 'BACKUP_DRY_RUN']))
        .orderBy(desc(auditLogs.createdAt))
        .limit(40),
      db.select().from(appSettings).where(eq(appSettings.key, 'last_auto_snapshot')).limit(1),
    ]);

    let lastSnapshot: Record<string, unknown> | null = null;
    if (lastSnap[0]?.value) {
      try {
        lastSnapshot = JSON.parse(lastSnap[0].value) as Record<string, unknown>;
      } catch {
        lastSnapshot = null;
      }
    }

    res.json({ history: logs, lastSnapshot, persistentEncryption: isPersistentEncryptionConfigured() });
  } catch (error) {
    console.error('Backup history error:', error);
    res.status(500).json({ error: 'Impossible de charger l’historique des sauvegardes.' });
  }
});

const restoreSchema = z.object({
  dryRun: z.boolean().default(true),
  checksum: z.string().min(32).max(128),
  snapshot: z.record(z.string(), z.unknown()),
});

phase3Router.post('/backups/restore', requireAuth, requirePermission('backup.export'), async (req: AuthRequest, res) => {
  try {
    const parsed = restoreSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Fichier de sauvegarde invalide ou incomplet.' });
      return;
    }

    const computed = computeIntegrityChecksum(parsed.data.snapshot);
    const checksumValid = safeEqualStrings(computed, parsed.data.checksum);
    const summaryCounts = Object.fromEntries(
      Object.entries(parsed.data.snapshot).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]),
    );

    if (!checksumValid) {
      res.status(400).json({
        error: 'Contrôle d’intégrité SHA-256 échoué : le fichier de sauvegarde a été altéré ou tronqué.',
        checksumValid: false,
      });
      return;
    }

    if (parsed.data.dryRun) {
      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'BACKUP_DRY_RUN',
        entityType: 'backup',
        severity: 'INFO',
        details: { checksum: computed, checksumValid: true, tables: Object.keys(summaryCounts).length },
        req,
      });
      res.json({
        ok: true,
        dryRun: true,
        checksumValid: true,
        checksum: computed,
        counts: summaryCounts,
        message: 'Intégrité SHA-256 vérifiée. La sauvegarde est valide et prête à être restaurée.',
      });
      return;
    }

    // Safe additive/upsert transactional restore for core configuration & reference data (never wipes active user accounts or audit logs)
    const ALLOWED_RESTORE_SETTING_KEYS = new Set([
      'restaurant_name',
      'restaurant_location',
      'restaurant_phone',
      'currency_code',
      'currency_symbol',
      'timezone',
      'inactivity_lock_minutes',
      'max_failed_login_attempts',
      'lockout_duration_minutes',
    ]);
    const NUMERIC_SETTING_KEYS = new Set([
      'inactivity_lock_minutes',
      'max_failed_login_attempts',
      'lockout_duration_minutes',
    ]);
    const MAX_RESTORE_ROWS = 5000;
    const uuidSchema = z.string().uuid();
    const safeNonNeg = (val: unknown, fallback = 0, max = 1_000_000_000): number => {
      const n = toNum(val as number);
      if (!Number.isFinite(n) || n < 0 || n > max) return fallback;
      return n;
    };

    const snap = parsed.data.snapshot;
    let restoredCount = 0;

    await db.transaction(async (tx) => {
      if (Array.isArray(snap['appSettings'])) {
        for (const s of (snap['appSettings'] as Array<Record<string, unknown>>).slice(0, 100)) {
          if (typeof s['key'] === 'string' && typeof s['value'] === 'string') {
            const key = s['key'];
            const value = s['value'].slice(0, 255);
            if (!ALLOWED_RESTORE_SETTING_KEYS.has(key) || !value.trim()) continue;
            if (NUMERIC_SETTING_KEYS.has(key)) {
              const num = Number(value);
              if (!Number.isInteger(num) || num < 1 || num > 120) continue;
            }
            await tx
              .insert(appSettings)
              .values({
                key,
                value,
                description: typeof s['description'] === 'string' ? s['description'].slice(0, 255) : null,
                updatedBy: req.auth!.userId,
                updatedAt: new Date(),
              })
              .onConflictDoUpdate({
                target: appSettings.key,
                set: { value, updatedBy: req.auth!.userId, updatedAt: new Date() },
              });
            restoredCount += 1;
          }
        }
      }

      if (Array.isArray(snap['expenseCategories'])) {
        for (const c of (snap['expenseCategories'] as Array<Record<string, unknown>>).slice(0, 200)) {
          if (typeof c['name'] === 'string' && c['name'].trim().length >= 2) {
            await tx
              .insert(expenseCategories)
              .values({
                name: c['name'].trim().slice(0, 80),
                description: typeof c['description'] === 'string' ? c['description'].slice(0, 255) : null,
                isActive: c['isActive'] !== false,
              })
              .onConflictDoNothing({ target: expenseCategories.name });
            restoredCount += 1;
          }
        }
      }

      if (Array.isArray(snap['suppliers'])) {
        for (const sup of (snap['suppliers'] as Array<Record<string, unknown>>).slice(0, MAX_RESTORE_ROWS)) {
          if (typeof sup['id'] === 'string' && uuidSchema.safeParse(sup['id']).success && typeof sup['name'] === 'string' && sup['name'].trim().length >= 2) {
            await tx
              .insert(suppliers)
              .values({
                id: sup['id'],
                name: sup['name'].trim().slice(0, 140),
                contactName: typeof sup['contactName'] === 'string' ? sup['contactName'].slice(0, 120) : null,
                phone: typeof sup['phone'] === 'string' ? sup['phone'].slice(0, 40) : null,
                email: typeof sup['email'] === 'string' ? sup['email'].slice(0, 160) : null,
                address: typeof sup['address'] === 'string' ? sup['address'].slice(0, 240) : null,
                paymentTerms: typeof sup['paymentTerms'] === 'string' ? sup['paymentTerms'].slice(0, 120) : null,
                productsSupplied: typeof sup['productsSupplied'] === 'string' ? sup['productsSupplied'].slice(0, 400) : null,
                isActive: sup['isActive'] !== false,
              })
              .onConflictDoNothing({ target: suppliers.id });
            restoredCount += 1;
          }
        }
      }

      if (Array.isArray(snap['products'])) {
        for (const pr of (snap['products'] as Array<Record<string, unknown>>).slice(0, MAX_RESTORE_ROWS)) {
          if (
            typeof pr['id'] === 'string' &&
            uuidSchema.safeParse(pr['id']).success &&
            typeof pr['sku'] === 'string' &&
            typeof pr['name'] === 'string' &&
            pr['name'].trim().length >= 2
          ) {
            await tx
              .insert(products)
              .values({
                id: pr['id'],
                sku: pr['sku'].trim().slice(0, 60),
                name: pr['name'].trim().slice(0, 140),
                category: typeof pr['category'] === 'string' ? pr['category'].slice(0, 60) : 'Autres',
                unit: typeof pr['unit'] === 'string' ? pr['unit'].slice(0, 30) : 'unité',
                unitCostXof: roundMoney(safeNonNeg(pr['unitCostXof'], 0, 100_000_000)),
                salePriceXof: roundMoney(safeNonNeg(pr['salePriceXof'], 0, 100_000_000)),
                currentStock: roundQty(safeNonNeg(pr['currentStock'], 0, 1_000_000)),
                minStockAlert: roundQty(safeNonNeg(pr['minStockAlert'], 0, 1_000_000)),
                isSellable: Boolean(pr['isSellable']),
                isIngredient: pr['isIngredient'] !== false,
                isActive: pr['isActive'] !== false,
              })
              .onConflictDoNothing({ target: products.id });
            restoredCount += 1;
          }
        }
      }

      if (Array.isArray(snap['recipes'])) {
        for (const r of (snap['recipes'] as Array<Record<string, unknown>>).slice(0, MAX_RESTORE_ROWS)) {
          if (typeof r['id'] === 'string' && uuidSchema.safeParse(r['id']).success && typeof r['name'] === 'string' && r['name'].trim().length >= 2) {
            await tx
              .insert(recipes)
              .values({
                id: r['id'],
                name: r['name'].trim().slice(0, 140),
                description: typeof r['description'] === 'string' ? r['description'].slice(0, 600) : null,
                yieldQuantity: roundMoney(Math.max(0.01, safeNonNeg(r['yieldQuantity'], 1, 10_000))),
                instructions: typeof r['instructions'] === 'string' ? r['instructions'].slice(0, 2000) : null,
                estimatedCostXof: roundMoney(safeNonNeg(r['estimatedCostXof'], 0, 100_000_000)),
                costPerPortionXof: roundMoney(safeNonNeg(r['costPerPortionXof'], 0, 100_000_000)),
                salePriceXof: roundMoney(safeNonNeg(r['salePriceXof'], 0, 100_000_000)),
                profitMarginXof: roundMoney(toNum(r['profitMarginXof'] as number)),
                marginPercent: roundMoney(toNum(r['marginPercent'] as number)),
                isActive: r['isActive'] !== false,
                isArchived: Boolean(r['isArchived']),
              })
              .onConflictDoNothing({ target: recipes.id });
            restoredCount += 1;
          }
        }
      }
    });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'BACKUP_RESTORED',
      entityType: 'backup',
      severity: 'CRITICAL',
      details: { checksum: computed, restoredCount },
      req,
    });

    res.json({
      ok: true,
      dryRun: false,
      checksumValid: true,
      restoredCount,
      message: `Restauration transactionnelle réussie (${restoredCount} éléments vérifiés/restaurés sans écraser les comptes ni le journal d’audit).`,
    });
  } catch (error) {
    console.error('Backup restore error:', error);
    res.status(500).json({ error: 'Échec de la restauration transactionnelle.' });
  }
});

// Keep reference to prevent unused warning
void lte;
void gte;
void cashMovements;
void employeePayments;
void purchaseItems;
void purchaseReceptions;
void recipeIngredients;
void supplierPayments;
