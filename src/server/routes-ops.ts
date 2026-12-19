import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  cashMovements,
  cashSessions,
  employeePayments,
  employees,
  expenseCategories,
  expenses,
  orderItems,
  orders,
  payments,
  products,
  recipeIngredients,
  recipes,
  stockMovements,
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
  roundMoney,
  roundQty,
  todayDateLome,
  toNum,
} from './phase2-helpers.ts';

export const opsRouter = Router();

// ============================================================
// 5. SALES & ORDERS (linked to Recipes, Stock, Payments & Cash)
// ============================================================

opsRouter.get(
  '/orders',
  requireAuth,
  requirePermission('orders.view'),
  async (req, res) => {
    try {
      const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'].toUpperCase() : '';
      const validStatuses = ['EN_ATTENTE', 'EN_PREPARATION', 'PRETE', 'SERVIE', 'ANNULEE'];

      const orderRows = await db
        .select({
          id: orders.id,
          orderNumber: orders.orderNumber,
          orderType: orders.orderType,
          tableLabel: orders.tableLabel,
          customerName: orders.customerName,
          status: orders.status,
          paymentMethod: orders.paymentMethod,
          subtotalXof: orders.subtotalXof,
          discountXof: orders.discountXof,
          totalXof: orders.totalXof,
          cogsEstimatedXof: orders.cogsEstimatedXof,
          stockDeducted: orders.stockDeducted,
          cancelledReason: orders.cancelledReason,
          notes: orders.notes,
          authorName: users.fullName,
          openedAt: orders.openedAt,
          closedAt: orders.closedAt,
        })
        .from(orders)
        .innerJoin(users, eq(orders.createdBy, users.id))
        .where(
          statusFilter && validStatuses.includes(statusFilter)
            ? eq(orders.status, statusFilter)
            : undefined,
        )
        .orderBy(desc(orders.openedAt))
        .limit(150);

      const orderIds = orderRows.map((o) => o.id);
      const items = orderIds.length
        ? await db
            .select()
            .from(orderItems)
            .where(inArray(orderItems.orderId, orderIds))
        : [];
      const itemsByOrder = new Map<string, typeof items>();
      for (const it of items) {
        const list = itemsByOrder.get(it.orderId) ?? [];
        list.push(it);
        itemsByOrder.set(it.orderId, list);
      }

      const payRows = orderIds.length
        ? await db.select().from(payments).where(inArray(payments.orderId, orderIds))
        : [];
      const paysByOrder = new Map<string, typeof payRows>();
      for (const p of payRows) {
        const list = paysByOrder.get(p.orderId) ?? [];
        list.push(p);
        paysByOrder.set(p.orderId, list);
      }

      res.json({
        orders: orderRows.map((o) => {
          const orderPays = paysByOrder.get(o.id) ?? [];
          const paidXof = orderPays
            .filter((p) => p.status === 'CONFIRME')
            .reduce((s, p) => s + toNum(p.amountXof), 0);
          return {
            ...o,
            paidXof,
            items: itemsByOrder.get(o.id) ?? [],
            payments: orderPays,
          };
        }),
      });
    } catch (error) {
      console.error('List orders error:', error);
      res.status(500).json({ error: 'Impossible de charger les commandes.' });
    }
  },
);

const createOrderSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  orderType: z.enum(['SUR_PLACE', 'EMPORTER', 'LIVRAISON']),
  tableLabel: z.string().trim().max(40).optional(),
  customerName: z.string().trim().max(120).optional(),
  discountXof: z.number().min(0).max(100_000_000).optional(),
  paymentMethod: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']),
  recordPaymentNow: z.boolean().optional(),
  allowNegativeStock: z.boolean().optional(),
  notes: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        recipeId: z.string().uuid().optional(),
        productId: z.string().uuid().optional(),
        quantity: z.number().positive().max(500),
        extraPortions: z.number().min(0).max(200).optional(),
        notes: z.string().trim().max(200).optional(),
      }),
    )
    .min(1)
    .max(100),
});

opsRouter.post(
  '/orders',
  requireAuth,
  requirePermission('orders.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Commande invalide. Vérifiez les articles et quantités.' });
        return;
      }

      const canOverrideStock = req.auth!.permissions.includes('stock.override');
      const discount = parsed.data.discountXof ?? 0;
      const canAuthorizeDiscount =
        req.auth!.permissions.includes('finance.manage') ||
        req.auth!.permissions.includes('orders.cancel') ||
        req.auth!.roleCode === 'ADMINISTRATEUR' ||
        req.auth!.roleCode === 'GERANT';

      if (discount > 0 && !canAuthorizeDiscount) {
        res.status(403).json({
          error: 'Seul un gérant ou administrateur peut appliquer une réduction.',
        });
        return;
      }

      if (parsed.data.recordPaymentNow && !req.auth!.permissions.includes('payments.manage')) {
        res.status(403).json({
          error: 'La permission payments.manage est requise pour encaisser immédiatement une commande.',
        });
        return;
      }

      const txRes = await db.transaction(async (tx) => {
        // Idempotency guard
        const dup = await tx
          .select({ id: orders.id, orderNumber: orders.orderNumber })
          .from(orders)
          .where(eq(orders.idempotencyKey, parsed.data.idempotencyKey))
          .limit(1);
        if (dup[0]) {
          return { duplicate: true as const, order: dup[0] };
        }

        // Gather open cash session if recording payment now
        const [openSession] = parsed.data.recordPaymentNow
          ? await tx
              .select()
              .from(cashSessions)
              .where(eq(cashSessions.status, 'OUVERTE'))
              .orderBy(desc(cashSessions.openedAt))
              .limit(1)
          : [];

        const orderNumber = generateRef('CMD');
        let subtotal = 0;
        let totalCogs = 0;

        // Plan stock deductions first so any shortage aborts atomically
        const deductionPlan: Array<{
          productId: string;
          productName: string;
          unit: string;
          qty: number;
          unitCost: number;
        }> = [];
        const linePlans: Array<{
          recipeId: string | null;
          productId: string | null;
          itemName: string;
          quantity: number;
          extraPortions: number;
          unitPrice: number;
          unitCost: number;
          lineSubtotal: number;
          notes: string | null;
        }> = [];

        for (const item of parsed.data.items) {
          const totalPortions = item.quantity + (item.extraPortions ?? 0);
          if (item.recipeId) {
            const [recipe] = await tx
              .select()
              .from(recipes)
              .where(eq(recipes.id, item.recipeId))
              .limit(1);
            if (!recipe || recipe.isArchived) {
              return { error: 'Plat/recette introuvable ou archivé.', status: 404 as const };
            }
            const unitPrice = toNum(recipe.salePriceXof);
            const unitCost = toNum(recipe.costPerPortionXof);
            const lineSubtotal = unitPrice * totalPortions;
            subtotal += lineSubtotal;
            totalCogs += unitCost * totalPortions;

            const yieldQty = Math.max(0.01, toNum(recipe.yieldQuantity) || 1);
            const ings = await tx
              .select({
                productId: recipeIngredients.productId,
                quantity: recipeIngredients.quantity,
                productName: products.name,
                unit: products.unit,
                unitCostXof: products.unitCostXof,
              })
              .from(recipeIngredients)
              .innerJoin(products, eq(recipeIngredients.productId, products.id))
              .where(eq(recipeIngredients.recipeId, recipe.id));

            for (const ing of ings) {
              const needed = (toNum(ing.quantity) / yieldQty) * totalPortions;
              if (needed > 0) {
                deductionPlan.push({
                  productId: ing.productId,
                  productName: ing.productName,
                  unit: ing.unit,
                  qty: needed,
                  unitCost: toNum(ing.unitCostXof),
                });
              }
            }

            linePlans.push({
              recipeId: recipe.id,
              productId: null,
              itemName: recipe.name,
              quantity: item.quantity,
              extraPortions: item.extraPortions ?? 0,
              unitPrice,
              unitCost,
              lineSubtotal,
              notes: item.notes || null,
            });
          } else if (item.productId) {
            const [prod] = await tx
              .select()
              .from(products)
              .where(eq(products.id, item.productId))
              .limit(1);
            if (!prod) {
              return { error: 'Produit introuvable.', status: 404 as const };
            }
            const unitPrice = toNum(prod.salePriceXof) || toNum(prod.unitCostXof);
            const unitCost = toNum(prod.unitCostXof);
            const lineSubtotal = unitPrice * totalPortions;
            subtotal += lineSubtotal;
            totalCogs += unitCost * totalPortions;

            deductionPlan.push({
              productId: prod.id,
              productName: prod.name,
              unit: prod.unit,
              qty: totalPortions,
              unitCost,
            });

            linePlans.push({
              recipeId: null,
              productId: prod.id,
              itemName: prod.name,
              quantity: item.quantity,
              extraPortions: item.extraPortions ?? 0,
              unitPrice,
              unitCost,
              lineSubtotal,
              notes: item.notes || null,
            });
          } else {
            return { error: 'Chaque ligne doit référencer une recette ou un produit.', status: 400 as const };
          }
        }

        // Aggregate deductions per product & verify stock levels
        const neededByProduct = new Map<string, { name: string; unit: string; qty: number; unitCost: number }>();
        for (const d of deductionPlan) {
          const prev = neededByProduct.get(d.productId);
          if (prev) {
            prev.qty += d.qty;
          } else {
            neededByProduct.set(d.productId, { name: d.productName, unit: d.unit, qty: d.qty, unitCost: d.unitCost });
          }
        }

        const sortedProductIds = Array.from(neededByProduct.keys()).sort();
        for (const productId of sortedProductIds) {
          const reqDed = neededByProduct.get(productId)!;
          const [prod] = await tx.select().from(products).where(eq(products.id, productId)).for('update').limit(1);
          if (!prod) continue;
          const avail = toNum(prod.currentStock);
          if (avail - reqDed.qty < -0.0001 && !(parsed.data.allowNegativeStock && canOverrideStock)) {
            return {
              error: `Stock insuffisant pour "${reqDed.name}" (${avail} ${reqDed.unit} dispo, ${reqDed.qty.toFixed(2)} ${reqDed.unit} requis).`,
              status: 409 as const,
            };
          }
        }

        const total = Math.max(0, subtotal - discount);

        const [order] = await tx
          .insert(orders)
          .values({
            orderNumber,
            idempotencyKey: parsed.data.idempotencyKey,
            orderType: parsed.data.orderType,
            tableLabel: parsed.data.tableLabel || null,
            customerName: parsed.data.customerName || null,
            status: parsed.data.recordPaymentNow ? 'SERVIE' : 'EN_ATTENTE',
            paymentMethod: parsed.data.paymentMethod,
            subtotalXof: roundMoney(subtotal),
            discountXof: roundMoney(discount),
            totalXof: roundMoney(total),
            cogsEstimatedXof: roundMoney(totalCogs),
            stockDeducted: neededByProduct.size > 0,
            discountAuthorizedBy: discount > 0 ? req.auth!.userId : null,
            notes: parsed.data.notes || null,
            createdBy: req.auth!.userId,
            openedAt: new Date(),
            closedAt: parsed.data.recordPaymentNow ? new Date() : null,
          })
          .returning();

        if (!order) throw new Error('Création commande échouée.');

        for (const lp of linePlans) {
          await tx.insert(orderItems).values({
            orderId: order.id,
            recipeId: lp.recipeId,
            productId: lp.productId,
            itemName: lp.itemName,
            quantity: roundQty(lp.quantity),
            extraPortions: roundQty(lp.extraPortions),
            unitPriceXof: roundMoney(lp.unitPrice),
            unitCostXof: roundMoney(lp.unitCost),
            subtotalXof: roundMoney(lp.lineSubtotal),
            notes: lp.notes,
          });
        }

        // Execute atomic stock deductions
        for (const [productId, reqDed] of neededByProduct.entries()) {
          const [prod] = await tx.select().from(products).where(eq(products.id, productId)).limit(1);
          if (!prod) continue;
          const before = toNum(prod.currentStock);
          const after = before - reqDed.qty;

          await tx
            .update(products)
            .set({ currentStock: roundQty(after), updatedAt: new Date() })
            .where(eq(products.id, productId));

          await tx.insert(stockMovements).values({
            movementRef: generateRef('MVT'),
            productId,
            movementType: 'VENTE',
            quantity: roundQty(-reqDed.qty),
            stockBefore: roundQty(before),
            stockAfter: roundQty(after),
            unitCostXof: roundMoney(reqDed.unitCost),
            referenceType: 'COMMANDE',
            referenceId: orderNumber,
            reason: `Déduction automatique vente ${orderNumber}`,
            overrideAuthorizedBy: after < 0 ? req.auth!.userId : null,
            createdBy: req.auth!.userId,
          });
        }

        // Record payment immediately if requested
        if (parsed.data.recordPaymentNow && total > 0) {
          await tx.insert(payments).values({
            orderId: order.id,
            cashSessionId: openSession?.id ?? null,
            method: parsed.data.paymentMethod,
            amountXof: roundMoney(total),
            reference: generateRef('PAI'),
            status: 'CONFIRME',
            paidAt: new Date(),
            createdBy: req.auth!.userId,
          });

          if (openSession) {
            if (parsed.data.paymentMethod === 'ESPECES') {
              await tx
                .update(cashSessions)
                .set({
                  cashSalesXof: roundMoney(toNum(openSession.cashSalesXof) + total),
                })
                .where(eq(cashSessions.id, openSession.id));
            } else {
              await tx
                .update(cashSessions)
                .set({
                  electronicSalesXof: roundMoney(toNum(openSession.electronicSalesXof) + total),
                })
                .where(eq(cashSessions.id, openSession.id));
            }
          }
        }

        return { status: 201 as const, order, total };
      });

      if ('duplicate' in txRes) {
        res.status(200).json({ order: txRes.order, duplicate: true });
        return;
      }
      if ('error' in txRes) {
        res.status(txRes.status).json({ error: txRes.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'ORDER_CREATED',
        entityType: 'order',
        entityId: txRes.order.id,
        severity: 'INFO',
        details: {
          orderNumber: txRes.order.orderNumber,
          totalXof: txRes.total,
          paymentMethod: parsed.data.paymentMethod,
          paid: Boolean(parsed.data.recordPaymentNow),
        },
        req,
      });

      res.status(201).json({ order: txRes.order });
    } catch (error) {
      console.error('Create order error:', error);
      res.status(500).json({ error: 'Impossible de créer la commande.' });
    }
  },
);

opsRouter.patch(
  '/orders/:id/status',
  requireAuth,
  requirePermission('orders.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const nextStatus = z
        .enum(['EN_ATTENTE', 'EN_PREPARATION', 'PRETE', 'SERVIE'])
        .safeParse(req.body?.status);
      if (!nextStatus.success) {
        res.status(400).json({ error: 'Statut invalide.' });
        return;
      }

      const [existing] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Commande introuvable.' });
        return;
      }
      if (existing.status === 'ANNULEE') {
        res.status(409).json({ error: 'Une commande annulée ne peut pas être réactivée.' });
        return;
      }

      await db
        .update(orders)
        .set({
          status: nextStatus.data,
          closedAt: nextStatus.data === 'SERVIE' ? new Date() : existing.closedAt,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, id));

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'ORDER_STATUS_UPDATED',
        entityType: 'order',
        entityId: id,
        severity: 'INFO',
        details: { orderNumber: existing.orderNumber, status: nextStatus.data },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Order status error:', error);
      res.status(500).json({ error: 'Impossible de mettre à jour le statut.' });
    }
  },
);

opsRouter.post(
  '/orders/:id/pay',
  requireAuth,
  requirePermission('payments.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const methodParsed = z
        .enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES'])
        .safeParse(req.body?.method);
      if (!methodParsed.success) {
        res.status(400).json({ error: 'Mode de paiement invalide.' });
        return;
      }

      const txRes = await db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update').limit(1);
        if (!order || order.status === 'ANNULEE') {
          return { error: 'Commande introuvable ou annulée.', status: 404 as const };
        }
        const existingPays = await tx
          .select()
          .from(payments)
          .where(and(eq(payments.orderId, id), eq(payments.status, 'CONFIRME')));
        const paidSoFar = existingPays.reduce((s, p) => s + toNum(p.amountXof), 0);
        const remaining = toNum(order.totalXof) - paidSoFar;
        if (remaining <= 0.01) {
          return { error: 'Cette commande est déjà intégralement réglée.', status: 409 as const };
        }

        const [openSession] = await tx
          .select()
          .from(cashSessions)
          .where(eq(cashSessions.status, 'OUVERTE'))
          .orderBy(desc(cashSessions.openedAt))
          .limit(1);

        const payRef = generateRef('PAI');
        await tx.insert(payments).values({
          orderId: order.id,
          cashSessionId: openSession?.id ?? null,
          method: methodParsed.data,
          amountXof: roundMoney(remaining),
          reference: payRef,
          status: 'CONFIRME',
          paidAt: new Date(),
          createdBy: req.auth!.userId,
        });

        await tx
          .update(orders)
          .set({ paymentMethod: methodParsed.data, updatedAt: new Date() })
          .where(eq(orders.id, id));

        if (openSession) {
          if (methodParsed.data === 'ESPECES') {
            await tx
              .update(cashSessions)
              .set({ cashSalesXof: roundMoney(toNum(openSession.cashSalesXof) + remaining) })
              .where(eq(cashSessions.id, openSession.id));
          } else {
            await tx
              .update(cashSessions)
              .set({
                electronicSalesXof: roundMoney(toNum(openSession.electronicSalesXof) + remaining),
              })
              .where(eq(cashSessions.id, openSession.id));
          }
        }

        return { status: 201 as const, reference: payRef, amountXof: remaining, orderNumber: order.orderNumber };
      });

      if ('error' in txRes) {
        res.status(txRes.status).json({ error: txRes.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'ORDER_PAID',
        entityType: 'order',
        entityId: id,
        severity: 'INFO',
        details: txRes,
        req,
      });

      res.status(201).json(txRes);
    } catch (error) {
      console.error('Pay order error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le paiement.' });
    }
  },
);

// Authorized cancellation with automatic stock restoration & refund mark
opsRouter.post(
  '/orders/:id/cancel',
  requireAuth,
  requirePermission('orders.cancel'),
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
          : '';
      if (!reason) {
        res.status(400).json({ error: 'Un motif d’annulation est obligatoire.' });
        return;
      }

      const txRes = await db.transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, id)).for('update').limit(1);
        if (!order) return { error: 'Commande introuvable.', status: 404 as const };
        if (order.status === 'ANNULEE') {
          return { error: 'Commande déjà annulée.', status: 409 as const };
        }

        // Restore deducted stock movements via traceable RETOUR movements
        const saleMovements = await tx
          .select()
          .from(stockMovements)
          .where(
            and(
              eq(stockMovements.referenceType, 'COMMANDE'),
              eq(stockMovements.referenceId, order.orderNumber),
              eq(stockMovements.movementType, 'VENTE'),
            ),
          );

        for (const m of saleMovements) {
          const returnQty = Math.abs(toNum(m.quantity));
          if (returnQty <= 0) continue;
          const [prod] = await tx.select().from(products).where(eq(products.id, m.productId)).limit(1);
          if (!prod) continue;
          const before = toNum(prod.currentStock);
          const after = before + returnQty;
          await tx
            .update(products)
            .set({ currentStock: roundQty(after), updatedAt: new Date() })
            .where(eq(products.id, prod.id));

          await tx.insert(stockMovements).values({
            movementRef: generateRef('MVT'),
            productId: prod.id,
            movementType: 'RETOUR',
            quantity: roundQty(returnQty),
            stockBefore: roundQty(before),
            stockAfter: roundQty(after),
            unitCostXof: m.unitCostXof,
            referenceType: 'ANNULATION_COMMANDE',
            referenceId: order.orderNumber,
            reason: `Annulation ${order.orderNumber} : ${reason}`,
            createdBy: req.auth!.userId,
          });
        }

        // Mark payments refunded and adjust open cash session totals if applicable
        const confirmedPays = await tx
          .select()
          .from(payments)
          .where(and(eq(payments.orderId, id), eq(payments.status, 'CONFIRME')));

        for (const p of confirmedPays) {
          await tx.update(payments).set({ status: 'REMBOURSE' }).where(eq(payments.id, p.id));
          if (p.cashSessionId) {
            const [sess] = await tx
              .select()
              .from(cashSessions)
              .where(eq(cashSessions.id, p.cashSessionId))
              .limit(1);
            if (sess && sess.status === 'OUVERTE') {
              const amt = toNum(p.amountXof);
              if (p.method === 'ESPECES') {
                await tx
                  .update(cashSessions)
                  .set({ cashSalesXof: roundMoney(Math.max(0, toNum(sess.cashSalesXof) - amt)) })
                  .where(eq(cashSessions.id, sess.id));
              } else {
                await tx
                  .update(cashSessions)
                  .set({
                    electronicSalesXof: roundMoney(
                      Math.max(0, toNum(sess.electronicSalesXof) - amt),
                    ),
                  })
                  .where(eq(cashSessions.id, sess.id));
              }
            }
          }
        }

        await tx
          .update(orders)
          .set({
            status: 'ANNULEE',
            cancelledReason: reason,
            cancelledBy: req.auth!.userId,
            closedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(orders.id, id));

        return { ok: true as const, orderNumber: order.orderNumber };
      });

      if ('error' in txRes) {
        res.status(txRes.status ?? 400).json({ error: txRes.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'ORDER_CANCELLED',
        entityType: 'order',
        entityId: id,
        severity: 'CRITICAL',
        details: { orderNumber: txRes.orderNumber, reason },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Cancel order error:', error);
      res.status(500).json({ error: 'Impossible d’annuler la commande.' });
    }
  },
);

// ============================================================
// 6. CASH REGISTER SESSIONS (physical cash vs electronic split)
// ============================================================

opsRouter.get(
  '/cash/sessions',
  requireAuth,
  requirePermission('cash.view'),
  async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: cashSessions.id,
          sessionRef: cashSessions.sessionRef,
          userId: cashSessions.userId,
          openedByName: users.fullName,
          openedAt: cashSessions.openedAt,
          closedAt: cashSessions.closedAt,
          openingFloatXof: cashSessions.openingFloatXof,
          cashSalesXof: cashSessions.cashSalesXof,
          electronicSalesXof: cashSessions.electronicSalesXof,
          manualEntriesXof: cashSessions.manualEntriesXof,
          manualExitsXof: cashSessions.manualExitsXof,
          expectedClosingXof: cashSessions.expectedClosingXof,
          actualClosingXof: cashSessions.actualClosingXof,
          discrepancyXof: cashSessions.discrepancyXof,
          discrepancyJustification: cashSessions.discrepancyJustification,
          status: cashSessions.status,
          notes: cashSessions.notes,
        })
        .from(cashSessions)
        .innerJoin(users, eq(cashSessions.userId, users.id))
        .orderBy(desc(cashSessions.openedAt))
        .limit(50);

      const ids = rows.map((r) => r.id);
      const movs = ids.length
        ? await db
            .select({
              id: cashMovements.id,
              cashSessionId: cashMovements.cashSessionId,
              movementType: cashMovements.movementType,
              amountXof: cashMovements.amountXof,
              reason: cashMovements.reason,
              authorName: users.fullName,
              createdAt: cashMovements.createdAt,
            })
            .from(cashMovements)
            .innerJoin(users, eq(cashMovements.createdBy, users.id))
            .where(inArray(cashMovements.cashSessionId, ids))
            .orderBy(desc(cashMovements.createdAt))
        : [];

      const movsBySession = new Map<string, typeof movs>();
      for (const m of movs) {
        const list = movsBySession.get(m.cashSessionId) ?? [];
        list.push(m);
        movsBySession.set(m.cashSessionId, list);
      }

      const enriched = rows.map((r) => {
        const theoreticalPhysicalCash =
          toNum(r.openingFloatXof) +
          toNum(r.cashSalesXof) +
          toNum(r.manualEntriesXof) -
          toNum(r.manualExitsXof);
        return {
          ...r,
          theoreticalPhysicalCashXof: theoreticalPhysicalCash,
          movements: movsBySession.get(r.id) ?? [],
        };
      });

      const activeSession = enriched.find((s) => s.status === 'OUVERTE') ?? null;

      res.json({ activeSession, sessions: enriched });
    } catch (error) {
      console.error('List cash sessions error:', error);
      res.status(500).json({ error: 'Impossible de charger les sessions de caisse.' });
    }
  },
);

opsRouter.post(
  '/cash/open',
  requireAuth,
  requirePermission('cash.manage'),
  async (req: AuthRequest, res) => {
    try {
      const openingFloat = Number(req.body?.openingFloatXof ?? 0);
      if (!Number.isFinite(openingFloat) || openingFloat < 0 || openingFloat > 500_000_000) {
        res.status(400).json({ error: 'Solde initial invalide.' });
        return;
      }

      const ref = generateRef('CAI');
      const created = await db.transaction(async (tx) => {
        // Advisory transaction lock prevents two simultaneous cash register openings
        await tx.execute(sql`SELECT pg_advisory_xact_lock(727401)`);
        const existing = await tx
          .select({ id: cashSessions.id })
          .from(cashSessions)
          .where(eq(cashSessions.status, 'OUVERTE'))
          .limit(1);
        if (existing[0]) {
          return null;
        }
        const [row] = await tx
          .insert(cashSessions)
          .values({
            sessionRef: ref,
            userId: req.auth!.userId,
            openedAt: new Date(),
            openingFloatXof: roundMoney(openingFloat),
            cashSalesXof: '0.00',
            electronicSalesXof: '0.00',
            manualEntriesXof: '0.00',
            manualExitsXof: '0.00',
            status: 'OUVERTE',
            notes: typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 300) : null,
          })
          .returning();
        return row;
      });

      if (!created) {
        res.status(409).json({ error: 'Une session de caisse est déjà ouverte.' });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'CASH_SESSION_OPENED',
        entityType: 'cash_session',
        entityId: created?.id ?? null,
        severity: 'INFO',
        details: { sessionRef: ref, openingFloatXof: openingFloat },
        req,
      });

      res.status(201).json({ session: created });
    } catch (error) {
      console.error('Open cash session error:', error);
      res.status(500).json({ error: 'Impossible d’ouvrir la caisse.' });
    }
  },
);

const cashMoveSchema = z.object({
  movementType: z.enum(['ENTREE', 'SORTIE']),
  amountXof: z.number().positive().max(100_000_000),
  reason: z.string().trim().min(3).max(240),
});

opsRouter.post(
  '/cash/sessions/:id/movements',
  requireAuth,
  requirePermission('cash.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = cashMoveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Mouvement invalide (montant et motif requis).' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const [sess] = await tx.select().from(cashSessions).where(eq(cashSessions.id, id)).for('update').limit(1);
        if (!sess || sess.status !== 'OUVERTE') {
          return { error: 'Session de caisse introuvable ou déjà clôturée.', status: 409 as const };
        }

        await tx.insert(cashMovements).values({
          cashSessionId: sess.id,
          movementType: parsed.data.movementType,
          amountXof: roundMoney(parsed.data.amountXof),
          reason: parsed.data.reason,
          createdBy: req.auth!.userId,
        });

        if (parsed.data.movementType === 'ENTREE') {
          await tx
            .update(cashSessions)
            .set({
              manualEntriesXof: roundMoney(toNum(sess.manualEntriesXof) + parsed.data.amountXof),
            })
            .where(eq(cashSessions.id, sess.id));
        } else {
          await tx
            .update(cashSessions)
            .set({
              manualExitsXof: roundMoney(toNum(sess.manualExitsXof) + parsed.data.amountXof),
            })
            .where(eq(cashSessions.id, sess.id));
        }

        return { ok: true as const, sessionRef: sess.sessionRef };
      });

      if ('error' in result) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: `CASH_${parsed.data.movementType}`,
        entityType: 'cash_session',
        entityId: id,
        severity: 'INFO',
        details: {
          sessionRef: result.sessionRef,
          amountXof: parsed.data.amountXof,
          reason: parsed.data.reason,
        },
        req,
      });

      res.status(201).json({ ok: true });
    } catch (error) {
      console.error('Cash movement error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer le mouvement de caisse.' });
    }
  },
);

const closeCashSchema = z.object({
  actualClosingXof: z.number().min(0).max(500_000_000),
  discrepancyJustification: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
});

opsRouter.post(
  '/cash/sessions/:id/close',
  requireAuth,
  requirePermission('cash.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = closeCashSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Solde réel invalide.' });
        return;
      }

      const closeOutcome = await db.transaction(async (tx) => {
        const [sess] = await tx.select().from(cashSessions).where(eq(cashSessions.id, id)).for('update').limit(1);
        if (!sess || sess.status !== 'OUVERTE') {
          return { error: 'Cette session de caisse est déjà clôturée.', status: 409 as const };
        }

        // Physical cash only! Electronic payments stay strictly separated.
        const expected =
          toNum(sess.openingFloatXof) +
          toNum(sess.cashSalesXof) +
          toNum(sess.manualEntriesXof) -
          toNum(sess.manualExitsXof);
        const actual = parsed.data.actualClosingXof;
        const discrepancy = actual - expected;

        if (Math.abs(discrepancy) >= 1 && !parsed.data.discrepancyJustification) {
          return {
            error: `Un écart de ${Math.round(discrepancy)} FCFA est détecté. Veuillez fournir une justification avant la clôture.`,
            status: 400 as const,
          };
        }

        await tx
          .update(cashSessions)
          .set({
            closedAt: new Date(),
            closedBy: req.auth!.userId,
            expectedClosingXof: roundMoney(expected),
            actualClosingXof: roundMoney(actual),
            discrepancyXof: roundMoney(discrepancy),
            discrepancyJustification: parsed.data.discrepancyJustification || null,
            status: 'CLOTUREE',
            notes: parsed.data.notes || sess.notes,
          })
          .where(eq(cashSessions.id, id));

        return {
          status: 200 as const,
          sessionRef: sess.sessionRef,
          expected,
          actual,
          discrepancy,
          electronicSalesXof: toNum(sess.electronicSalesXof),
        };
      });

      if ('error' in closeOutcome) {
        res.status(closeOutcome.status).json({ error: closeOutcome.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'CASH_SESSION_CLOSED',
        entityType: 'cash_session',
        entityId: id,
        severity: Math.abs(closeOutcome.discrepancy) >= 1 ? 'CRITICAL' : 'INFO',
        details: {
          sessionRef: closeOutcome.sessionRef,
          expectedPhysicalCashXof: closeOutcome.expected,
          actualClosingXof: closeOutcome.actual,
          discrepancyXof: closeOutcome.discrepancy,
          electronicSalesXof: closeOutcome.electronicSalesXof,
          justification: parsed.data.discrepancyJustification ?? null,
        },
        req,
      });

      res.json({
        ok: true,
        expectedClosingXof: closeOutcome.expected,
        actualClosingXof: closeOutcome.actual,
        discrepancyXof: closeOutcome.discrepancy,
        electronicSalesXof: closeOutcome.electronicSalesXof,
      });
    } catch (error) {
      console.error('Close cash session error:', error);
      res.status(500).json({ error: 'Impossible de clôturer la caisse.' });
    }
  },
);

// ============================================================
// 7. EMPLOYEES & CONFIDENTIAL PAYROLL (advances & salaries)
// ============================================================

opsRouter.get(
  '/employees',
  requireAuth,
  requirePermission('employees.view'),
  async (req: AuthRequest, res) => {
    try {
      const canViewSalaries = req.auth!.permissions.includes('salaries.view');

      const rows = await db
        .select({
          id: employees.id,
          userId: employees.userId,
          employeeCode: employees.employeeCode,
          fullName: employees.fullName,
          phone: employees.phone,
          position: employees.position,
          department: employees.department,
          hireDate: employees.hireDate,
          baseSalaryXof: employees.baseSalaryXof,
          status: employees.status,
          emergencyContact: employees.emergencyContact,
          notes: employees.notes,
          userEmail: users.email,
          userIsActive: users.isActive,
        })
        .from(employees)
        .leftJoin(users, eq(employees.userId, users.id))
        .orderBy(employees.fullName);

      // Strictly mask salaries if caller lacks salaries.view
      const safeEmployees = rows.map((e) => ({
        ...e,
        baseSalaryXof: canViewSalaries ? toNum(e.baseSalaryXof) : null,
      }));

      const paymentRows = canViewSalaries
        ? await db
            .select({
              id: employeePayments.id,
              employeeId: employeePayments.employeeId,
              employeeName: employees.fullName,
              reference: employeePayments.reference,
              paymentType: employeePayments.paymentType,
              amountXof: employeePayments.amountXof,
              paymentMethod: employeePayments.paymentMethod,
              periodLabel: employeePayments.periodLabel,
              paymentDate: employeePayments.paymentDate,
              notes: employeePayments.notes,
              authorName: users.fullName,
              createdAt: employeePayments.createdAt,
            })
            .from(employeePayments)
            .innerJoin(employees, eq(employeePayments.employeeId, employees.id))
            .innerJoin(users, eq(employeePayments.createdBy, users.id))
            .orderBy(desc(employeePayments.paymentDate), desc(employeePayments.createdAt))
            .limit(150)
        : [];

      res.json({
        employees: safeEmployees,
        canViewSalaries,
        payments: paymentRows,
      });
    } catch (error) {
      console.error('List employees error:', error);
      res.status(500).json({ error: 'Impossible de charger les employés.' });
    }
  },
);

const employeeSchema = z.object({
  fullName: z.string().trim().min(2).max(140),
  phone: z.string().trim().max(40).optional(),
  position: z.string().trim().min(2).max(80),
  department: z.string().trim().max(80).optional(),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  baseSalaryXof: z.number().min(0).max(50_000_000).optional(),
  status: z.enum(['ACTIF', 'CONGE', 'INACTIF']).optional(),
  userId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(400).optional(),
});

opsRouter.post(
  '/employees',
  requireAuth,
  requirePermission('employees.manage'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = employeeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations employé invalides.' });
        return;
      }

      if (parsed.data.userId) {
        const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, parsed.data.userId)).limit(1);
        if (!u) {
          res.status(400).json({ error: 'Compte utilisateur associé introuvable.' });
          return;
        }
      }

      const canManageSalaries = req.auth!.permissions.includes('salaries.manage');
      const canViewSalaries = req.auth!.permissions.includes('salaries.view');
      const code = generateRef('EMP');
      const [created] = await db
        .insert(employees)
        .values({
          employeeCode: code,
          fullName: parsed.data.fullName,
          phone: parsed.data.phone || null,
          position: parsed.data.position,
          department: parsed.data.department || 'OPÉRATIONS',
          hireDate: parsed.data.hireDate || todayDateLome(),
          baseSalaryXof: canManageSalaries ? roundMoney(parsed.data.baseSalaryXof ?? 0) : '0.00',
          status: parsed.data.status ?? 'ACTIF',
          userId: parsed.data.userId ?? null,
          notes: parsed.data.notes || null,
        })
        .returning();

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EMPLOYEE_CREATED',
        entityType: 'employee',
        entityId: created?.id ?? null,
        severity: 'INFO',
        details: { employeeCode: code, fullName: parsed.data.fullName, position: parsed.data.position },
        req,
      });

      res.status(201).json({
        employee: created ? { ...created, baseSalaryXof: canViewSalaries ? toNum(created.baseSalaryXof) : null } : null,
      });
    } catch (error) {
      console.error('Create employee error:', error);
      res.status(500).json({ error: 'Impossible de créer cette fiche employé.' });
    }
  },
);

opsRouter.put(
  '/employees/:id',
  requireAuth,
  requirePermission('employees.manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(id).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = employeeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Informations employé invalides.' });
        return;
      }

      const [existing] = await db.select().from(employees).where(eq(employees.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Employé introuvable.' });
        return;
      }

      if (parsed.data.userId) {
        const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, parsed.data.userId)).limit(1);
        if (!u) {
          res.status(400).json({ error: 'Compte utilisateur associé introuvable.' });
          return;
        }
      }

      const canManageSalaries = req.auth!.permissions.includes('salaries.manage');
      await db
        .update(employees)
        .set({
          fullName: parsed.data.fullName,
          phone: parsed.data.phone || null,
          position: parsed.data.position,
          department: parsed.data.department || existing.department,
          hireDate: parsed.data.hireDate || existing.hireDate,
          baseSalaryXof: canManageSalaries && parsed.data.baseSalaryXof !== undefined
            ? roundMoney(parsed.data.baseSalaryXof)
            : existing.baseSalaryXof,
          status: parsed.data.status ?? existing.status,
          userId: parsed.data.userId !== undefined ? parsed.data.userId : existing.userId,
          notes: parsed.data.notes || null,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, id));

      // Optionally disable linked user account if employee marked INACTIF
      if (parsed.data.status === 'INACTIF' && existing.userId) {
        await db.update(users).set({ isActive: false, updatedAt: new Date() }).where(eq(users.id, existing.userId));
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'employee',
        entityId: id,
        severity: 'INFO',
        details: { fullName: parsed.data.fullName, status: parsed.data.status },
        req,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Update employee error:', error);
      res.status(500).json({ error: 'Impossible de mettre à jour cet employé.' });
    }
  },
);

const empPaymentSchema = z.object({
  paymentType: z.enum(['AVANCE', 'SALAIRE', 'PRIME']),
  amountXof: z.number().positive().max(50_000_000),
  paymentMethod: z.enum(['ESPECES', 'MOBILE_MONEY', 'VIREMENT', 'AUTRES']),
  periodLabel: z.string().trim().min(2).max(60),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(300).optional(),
});

// Automatically creates linked expense entry in category 'Salaires' so financial KPIs stay in sync!
opsRouter.post(
  '/employees/:id/payments',
  requireAuth,
  requirePermission('salaries.manage'),
  async (req: AuthRequest, res) => {
    try {
      const employeeId = String(req.params['id'] ?? '');
      if (!z.string().uuid().safeParse(employeeId).success) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      const parsed = empPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Données de paiement invalides.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const [emp] = await tx.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
        if (!emp) return { error: 'Employé introuvable.', status: 404 as const };

        const [salaryCat] = await tx
          .select()
          .from(expenseCategories)
          .where(eq(expenseCategories.name, 'Salaires'))
          .limit(1);
        const [fallbackCat] = await tx.select().from(expenseCategories).limit(1);
        const categoryId = salaryCat?.id ?? fallbackCat?.id;
        if (!categoryId) throw new Error('Catégorie Salaires introuvable.');

        const payRef = generateRef('SAL');
        const label =
          parsed.data.paymentType === 'AVANCE'
            ? `Avance sur salaire — ${emp.fullName} (${parsed.data.periodLabel})`
            : parsed.data.paymentType === 'PRIME'
              ? `Prime — ${emp.fullName} (${parsed.data.periodLabel})`
              : `Salaire — ${emp.fullName} (${parsed.data.periodLabel})`;

        const [expRow] = await tx
          .insert(expenses)
          .values({
            reference: generateRef('DEP'),
            categoryId,
            beneficiary: emp.fullName,
            label,
            description: parsed.data.notes || `Opération rh ${payRef}`,
            amountXof: roundMoney(parsed.data.amountXof),
            paymentMethod: parsed.data.paymentMethod,
            expenseDate: parsed.data.paymentDate,
            expenseTime: new Date(),
            status: 'VALIDEE',
            sourceType: parsed.data.paymentType === 'AVANCE' ? 'AVANCE' : 'SALAIRE',
            sourceId: emp.id,
            createdBy: req.auth!.userId,
            updatedBy: req.auth!.userId,
          })
          .returning({ id: expenses.id });

        const [payRow] = await tx
          .insert(employeePayments)
          .values({
            employeeId: emp.id,
            expenseId: expRow?.id ?? null,
            reference: payRef,
            paymentType: parsed.data.paymentType,
            amountXof: roundMoney(parsed.data.amountXof),
            paymentMethod: parsed.data.paymentMethod,
            periodLabel: parsed.data.periodLabel,
            paymentDate: parsed.data.paymentDate,
            notes: parsed.data.notes || null,
            createdBy: req.auth!.userId,
          })
          .returning();

        return { status: 201 as const, payment: payRow, employeeName: emp.fullName, payRef };
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
        action: 'EMPLOYEE_PAYMENT_RECORDED',
        entityType: 'employee',
        entityId: employeeId,
        severity: 'WARNING',
        details: {
          reference: result.payRef,
          employee: result.employeeName,
          type: parsed.data.paymentType,
          amountXof: parsed.data.amountXof,
        },
        req,
      });

      res.status(201).json({ payment: result.payment });
    } catch (error) {
      console.error('Employee payment error:', error);
      res.status(500).json({ error: 'Impossible d’enregistrer ce paiement.' });
    }
  },
);

// Helper list of user accounts for linking employees (admin only or employees.manage)
opsRouter.get(
  '/employees/linkable-users',
  requireAuth,
  requirePermission('employees.manage'),
  async (_req, res) => {
    try {
      const list = await db
        .select({ id: users.id, fullName: users.fullName, email: users.email })
        .from(users)
        .orderBy(users.fullName);
      res.json({ users: list });
    } catch (error) {
      console.error('Linkable users error:', error);
      res.status(500).json({ error: 'Impossible de charger les comptes.' });
    }
  },
);
