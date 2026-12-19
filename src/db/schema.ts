import { relations } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ============================================================
// 1. RBAC: Roles, Permissions & Role-Permissions
// ============================================================

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // ADMINISTRATEUR, GERANT, CAISSIER, MAGASINIER, COMPTABLE
  name: text('name').notNull(),
  description: text('description').notNull(),
  isSystem: boolean('is_system').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const permissions = pgTable(
  'permissions',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    module: text('module').notNull(),
    label: text('label').notNull(),
    description: text('description').notNull(),
    isSensitive: boolean('is_sensitive').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_permissions_module').on(table.module)],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: serial('id').primaryKey(),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: integer('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_role_permission').on(table.roleId, table.permissionId),
    index('idx_role_permissions_role').on(table.roleId),
  ],
);

// ============================================================
// 2. Users, Sessions & Password Reset Tokens
// ============================================================

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    firebaseUid: text('firebase_uid').unique(),
    username: text('username').unique(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash'),
    fullName: text('full_name').notNull(),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_role').on(table.roleId),
    index('idx_users_active').on(table.isActive),
  ],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    isLocked: boolean('is_locked').notNull().default(false),
    isRevoked: boolean('is_revoked').notNull().default(false),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_user_sessions_user').on(table.userId),
    index('idx_user_sessions_expires').on(table.expiresAt),
  ],
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_password_reset_user').on(table.userId)],
);

// ============================================================
// 3. Employees, Employee Payments & Confidential IMC Records
// ============================================================

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .unique()
      .references(() => users.id, { onDelete: 'set null' }),
    employeeCode: text('employee_code').notNull().unique(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    position: text('position').notNull(),
    department: text('department').notNull().default('OPÉRATIONS'),
    hireDate: date('hire_date'),
    baseSalaryXof: numeric('base_salary_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    status: text('status').notNull().default('ACTIF'), // ACTIF, CONGE, INACTIF
    emergencyContact: text('emergency_contact'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_employees_status').on(table.status)],
);

export const imcRecords = pgTable(
  'imc_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    recordedDate: date('recorded_date').notNull(),
    weightKg: numeric('weight_kg', { precision: 6, scale: 2 }).notNull(),
    heightCm: numeric('height_cm', { precision: 6, scale: 2 }).notNull(),
    bmiValue: numeric('bmi_value', { precision: 5, scale: 2 }).notNull(),
    classification: text('classification').notNull(),
    confidentialNotes: text('confidential_notes'),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_imc_records_employee').on(table.employeeId),
    index('idx_imc_records_date').on(table.recordedDate),
  ],
);

// ============================================================
// 4. Suppliers (defined before products for FK reference)
// ============================================================

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    taxId: text('tax_id'),
    paymentTerms: text('payment_terms'),
    productsSupplied: text('products_supplied'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_suppliers_active').on(table.isActive)],
);

// ============================================================
// 5. Products, Stocks & Recipes
// ============================================================

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sku: text('sku').notNull().unique(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    unit: text('unit').notNull().default('unité'),
    photoData: text('photo_data'),
    supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    entryDate: date('entry_date'),
    expiryDate: date('expiry_date'),
    unitCostXof: numeric('unit_cost_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    salePriceXof: numeric('sale_price_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    currentStock: numeric('current_stock', { precision: 14, scale: 3 }).notNull().default('0'),
    minStockAlert: numeric('min_stock_alert', { precision: 14, scale: 3 }).notNull().default('0'),
    isSellable: boolean('is_sellable').notNull().default(false),
    isIngredient: boolean('is_ingredient').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_products_category').on(table.category),
    index('idx_products_active').on(table.isActive),
    index('idx_products_expiry').on(table.expiryDate),
  ],
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    movementRef: text('movement_ref').unique(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    movementType: text('movement_type').notNull(), // ENTREE, SORTIE, INVENTAIRE, AJUSTEMENT, PERTE, VENTE, RETOUR
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    stockBefore: numeric('stock_before', { precision: 14, scale: 3 }),
    stockAfter: numeric('stock_after', { precision: 14, scale: 3 }),
    unitCostXof: numeric('unit_cost_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    reason: text('reason'),
    notes: text('notes'),
    overrideAuthorizedBy: uuid('override_authorized_by').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_stock_movements_product').on(table.productId),
    index('idx_stock_movements_created').on(table.createdAt),
  ],
);

export const recipes = pgTable(
  'recipes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    photoData: text('photo_data'),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    yieldQuantity: numeric('yield_quantity', { precision: 10, scale: 2 }).notNull().default('1'),
    instructions: text('instructions'),
    estimatedCostXof: numeric('estimated_cost_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    costPerPortionXof: numeric('cost_per_portion_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    salePriceXof: numeric('sale_price_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    profitMarginXof: numeric('profit_margin_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    marginPercent: numeric('margin_percent', { precision: 8, scale: 2 }).notNull().default('0'),
    isActive: boolean('is_active').notNull().default(true),
    isArchived: boolean('is_archived').notNull().default(false),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_recipes_product').on(table.productId)],
);

export const recipeIngredients = pgTable(
  'recipe_ingredients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    unit: text('unit').notNull(),
  },
  (table) => [
    uniqueIndex('uq_recipe_ingredient').on(table.recipeId, table.productId),
    index('idx_recipe_ingredients_recipe').on(table.recipeId),
  ],
);

// ============================================================
// 6. Purchases, Receptions & Expenses
// ============================================================

export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reference: text('reference').notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('COMMANDE'), // BROUILLON, COMMANDE, PARTIEL, RECU, ANNULE
    paymentStatus: text('payment_status').notNull().default('IMPAYE'), // IMPAYE, PARTIEL, PAYE
    totalAmountXof: numeric('total_amount_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    amountPaidXof: numeric('amount_paid_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    purchasedAt: timestamp('purchased_at', { withTimezone: true }).defaultNow().notNull(),
    receivedDate: timestamp('received_date', { withTimezone: true }),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_purchases_supplier').on(table.supplierId),
    index('idx_purchases_status').on(table.status),
  ],
);

export const purchaseItems = pgTable(
  'purchase_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseId: uuid('purchase_id')
      .notNull()
      .references(() => purchases.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    receivedQuantity: numeric('received_quantity', { precision: 14, scale: 3 }).notNull().default('0'),
    unitCostXof: numeric('unit_cost_xof', { precision: 14, scale: 2 }).notNull(),
    subtotalXof: numeric('subtotal_xof', { precision: 14, scale: 2 }).notNull(),
  },
  (table) => [index('idx_purchase_items_purchase').on(table.purchaseId)],
);

export const purchaseReceptions = pgTable(
  'purchase_receptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseId: uuid('purchase_id')
      .notNull()
      .references(() => purchases.id, { onDelete: 'cascade' }),
    receptionRef: text('reception_ref').notNull().unique(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    itemsSummaryJson: jsonb('items_summary_json').notNull(),
    notes: text('notes'),
    receivedBy: uuid('received_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_purchase_receptions_purchase').on(table.purchaseId)],
);

export const expenseCategories = pgTable('expense_categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    reference: text('reference').notNull().unique(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => expenseCategories.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    beneficiary: text('beneficiary'),
    label: text('label').notNull(),
    description: text('description'),
    amountXof: numeric('amount_xof', { precision: 14, scale: 2 }).notNull(),
    paymentMethod: text('payment_method').notNull().default('ESPECES'),
    expenseDate: date('expense_date').notNull(),
    expenseTime: timestamp('expense_time', { withTimezone: true }).defaultNow().notNull(),
    receiptData: text('receipt_data'),
    receiptFilename: text('receipt_filename'),
    status: text('status').notNull().default('VALIDEE'), // BROUILLON, VALIDEE, ANNULEE
    sourceType: text('source_type').notNull().default('MANUEL'), // MANUEL, SALAIRE, AVANCE, ACHAT_RECEPTION
    sourceId: text('source_id'),
    notes: text('notes'),
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedReason: text('deleted_reason'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_expenses_category').on(table.categoryId),
    index('idx_expenses_date').on(table.expenseDate),
    index('idx_expenses_source').on(table.sourceType),
  ],
);

export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    purchaseId: uuid('purchase_id').references(() => purchases.id, { onDelete: 'set null' }),
    expenseId: uuid('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
    reference: text('reference').notNull().unique(),
    amountXof: numeric('amount_xof', { precision: 14, scale: 2 }).notNull(),
    method: text('method').notNull().default('ESPECES'), // ESPECES, MOBILE_MONEY, VIREMENT, AUTRES
    paymentDate: date('payment_date').notNull(),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_supplier_payments_supplier').on(table.supplierId),
    index('idx_supplier_payments_purchase').on(table.purchaseId),
  ],
);

export const employeePayments = pgTable(
  'employee_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'restrict' }),
    expenseId: uuid('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
    reference: text('reference').notNull().unique(),
    paymentType: text('payment_type').notNull(), // AVANCE, SALAIRE, PRIME
    amountXof: numeric('amount_xof', { precision: 14, scale: 2 }).notNull(),
    paymentMethod: text('payment_method').notNull().default('ESPECES'),
    periodLabel: text('period_label').notNull(),
    paymentDate: date('payment_date').notNull(),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_employee_payments_emp').on(table.employeeId),
    index('idx_employee_payments_date').on(table.paymentDate),
  ],
);

// ============================================================
// 7. Orders, Payments & Cash Management
// ============================================================

export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sessionRef: text('session_ref').unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    openingFloatXof: numeric('opening_float_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    cashSalesXof: numeric('cash_sales_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    electronicSalesXof: numeric('electronic_sales_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    manualEntriesXof: numeric('manual_entries_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    manualExitsXof: numeric('manual_exits_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    expectedClosingXof: numeric('expected_closing_xof', { precision: 14, scale: 2 }),
    actualClosingXof: numeric('actual_closing_xof', { precision: 14, scale: 2 }),
    discrepancyXof: numeric('discrepancy_xof', { precision: 14, scale: 2 }),
    discrepancyJustification: text('discrepancy_justification'),
    status: text('status').notNull().default('OUVERTE'), // OUVERTE, CLOTUREE
    notes: text('notes'),
  },
  (table) => [
    index('idx_cash_sessions_user').on(table.userId),
    index('idx_cash_sessions_status').on(table.status),
  ],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    idempotencyKey: text('idempotency_key').unique(),
    orderType: text('order_type').notNull().default('SUR_PLACE'), // SUR_PLACE, EMPORTER, LIVRAISON
    tableLabel: text('table_label'),
    customerName: text('customer_name'),
    status: text('status').notNull().default('EN_ATTENTE'), // EN_ATTENTE, EN_PREPARATION, PRETE, SERVIE, ANNULEE
    paymentMethod: text('payment_method').default('ESPECES'), // ESPECES, MOBILE_MONEY, VIREMENT, AUTRES
    subtotalXof: numeric('subtotal_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    discountXof: numeric('discount_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    taxXof: numeric('tax_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    totalXof: numeric('total_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    cogsEstimatedXof: numeric('cogs_estimated_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    stockDeducted: boolean('stock_deducted').notNull().default(false),
    cancelledReason: text('cancelled_reason'),
    cancelledBy: uuid('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    discountAuthorizedBy: uuid('discount_authorized_by').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    openedAt: timestamp('opened_at', { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_orders_status').on(table.status),
    index('idx_orders_opened').on(table.openedAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'restrict' }),
    recipeId: uuid('recipe_id').references(() => recipes.id, { onDelete: 'restrict' }),
    itemName: text('item_name'),
    quantity: numeric('quantity', { precision: 10, scale: 2 }).notNull(),
    extraPortions: numeric('extra_portions', { precision: 10, scale: 2 }).notNull().default('0'),
    unitPriceXof: numeric('unit_price_xof', { precision: 14, scale: 2 }).notNull(),
    unitCostXof: numeric('unit_cost_xof', { precision: 14, scale: 2 }).notNull().default('0'),
    subtotalXof: numeric('subtotal_xof', { precision: 14, scale: 2 }).notNull(),
    notes: text('notes'),
  },
  (table) => [index('idx_order_items_order').on(table.orderId)],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    cashSessionId: uuid('cash_session_id').references(() => cashSessions.id, { onDelete: 'set null' }),
    method: text('method').notNull(), // ESPECES, MOBILE_MONEY, VIREMENT, AUTRES
    amountXof: numeric('amount_xof', { precision: 14, scale: 2 }).notNull(),
    reference: text('reference'),
    status: text('status').notNull().default('CONFIRME'), // CONFIRME, REMBOURSE, ANNULE
    paidAt: timestamp('paid_at', { withTimezone: true }).defaultNow().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
  },
  (table) => [
    index('idx_payments_order').on(table.orderId),
    index('idx_payments_session').on(table.cashSessionId),
  ],
);

export const cashMovements = pgTable(
  'cash_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'cascade' }),
    movementType: text('movement_type').notNull(), // ENTREE, SORTIE, RETRAIT_BANQUE
    amountXof: numeric('amount_xof', { precision: 14, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_cash_movements_session').on(table.cashSessionId)],
);

// ============================================================
// 8. Audit Logs, Sync Queue & App Settings
// ============================================================

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    severity: text('severity').notNull().default('INFO'), // INFO, WARNING, CRITICAL
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    detailsJson: jsonb('details_json'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_user').on(table.userId),
    index('idx_audit_logs_action').on(table.action),
    index('idx_audit_logs_created').on(table.createdAt),
  ],
);

export const synchronizationQueue = pgTable(
  'synchronization_queue',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clientId: text('client_id').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    operation: text('operation').notNull(), // CREATE, UPDATE, DELETE
    payloadJson: jsonb('payload_json').notNull(),
    status: text('status').notNull().default('EN_ATTENTE'), // EN_ATTENTE, SYNCHRONISE, ECHEC
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_sync_queue_status').on(table.status),
    index('idx_sync_queue_created').on(table.createdAt),
  ],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  description: text('description'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================
// Relations
// ============================================================

export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
  rolePermissions: many(rolePermissions),
}));

export const permissionsRelations = relations(permissions, ({ many }) => ({
  rolePermissions: many(rolePermissions),
}));

export const rolePermissionsRelations = relations(rolePermissions, ({ one }) => ({
  role: one(roles, { fields: [rolePermissions.roleId], references: [roles.id] }),
  permission: one(permissions, { fields: [rolePermissions.permissionId], references: [permissions.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  sessions: many(userSessions),
  auditLogs: many(auditLogs),
  employeeProfile: one(employees, { fields: [users.id], references: [employees.userId] }),
}));

export const employeesRelations = relations(employees, ({ one, many }) => ({
  user: one(users, { fields: [employees.userId], references: [users.id] }),
  imcRecords: many(imcRecords),
  payments: many(employeePayments),
}));
