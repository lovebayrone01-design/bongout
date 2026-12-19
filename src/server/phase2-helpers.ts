import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { products, recipeIngredients, recipes } from '../db/schema.ts';

export function generateRef(prefix: string): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function todayDateLome(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

/**
 * Accepts only safe data URIs for images/PDF or HTTPS URLs (blocks javascript:, svg+xml XSS).
 */
export function sanitizeMediaData(input: string | null | undefined, maxBytes = 1_500_000): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxBytes) {
    throw new Error('Fichier justificatif trop volumineux (max ~1 Mo).');
  }
  const allowedPrefixes = [
    'data:image/jpeg;base64,',
    'data:image/jpg;base64,',
    'data:image/png;base64,',
    'data:image/webp;base64,',
    'data:application/pdf;base64,',
  ];
  if (allowedPrefixes.some((p) => trimmed.startsWith(p))) {
    return trimmed;
  }
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  throw new Error('Format de fichier non autorisé (JPEG, PNG, WebP ou PDF uniquement).');
}

export function toNum(val: string | number | null | undefined): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function roundMoney(val: number): string {
  return (Math.round(val * 100) / 100).toFixed(2);
}

export function roundQty(val: number): string {
  return (Math.round(val * 1000) / 1000).toFixed(3);
}

export async function recalculateRecipeFinancials(
  recipeId: string,
  executor: Pick<typeof db, 'select' | 'update'> = db,
): Promise<void> {
  const [recipe] = await executor.select().from(recipes).where(eq(recipes.id, recipeId)).limit(1);
  if (!recipe) return;

  const ings = await executor
    .select({
      quantity: recipeIngredients.quantity,
      unitCostXof: products.unitCostXof,
    })
    .from(recipeIngredients)
    .innerJoin(products, eq(recipeIngredients.productId, products.id))
    .where(eq(recipeIngredients.recipeId, recipeId));

  const totalCost = ings.reduce((sum, i) => sum + toNum(i.quantity) * toNum(i.unitCostXof), 0);
  const yieldQty = Math.max(0.01, toNum(recipe.yieldQuantity) || 1);
  const costPerPortion = totalCost / yieldQty;
  const salePrice = toNum(recipe.salePriceXof);
  const margin = salePrice - costPerPortion;
  const marginPct = salePrice > 0 ? (margin / salePrice) * 100 : 0;

  await executor
    .update(recipes)
    .set({
      estimatedCostXof: roundMoney(totalCost),
      costPerPortionXof: roundMoney(costPerPortion),
      profitMarginXof: roundMoney(margin),
      marginPercent: roundMoney(marginPct),
      updatedAt: new Date(),
    })
    .where(eq(recipes.id, recipeId));
}

export async function recalculateRecipesUsingProduct(productId: string): Promise<void> {
  const rows = await db
    .select({ recipeId: recipeIngredients.recipeId })
    .from(recipeIngredients)
    .where(eq(recipeIngredients.productId, productId));
  const uniqueIds = Array.from(new Set(rows.map((r) => r.recipeId)));
  for (const rid of uniqueIds) {
    await recalculateRecipeFinancials(rid);
  }
}

export function getPeriodStartDate(period: string): Date | null {
  const now = new Date();
  const todayStr = todayDateLome();
  const [y, m, d] = todayStr.split('-').map(Number);
  const utcToday = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1, 0, 0, 0));

  switch (period) {
    case 'day':
    case 'today':
      return utcToday;
    case 'week': {
      const dayOfWeek = utcToday.getUTCDay() || 7;
      utcToday.setUTCDate(utcToday.getUTCDate() - (dayOfWeek - 1));
      return utcToday;
    }
    case 'month':
      return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, 1, 0, 0, 0));
    case 'year':
      return new Date(Date.UTC(y ?? 2026, 0, 1, 0, 0, 0));
    case 'all':
      return null;
    default:
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
}
