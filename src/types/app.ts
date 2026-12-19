export interface AuthUser {
  userId: string;
  email: string;
  username: string | null;
  fullName: string;
  roleId: number;
  roleCode: 'ADMINISTRATEUR' | 'GERANT' | 'CAISSIER' | 'MAGASINIER' | 'COMPTABLE' | string;
  roleName: string;
  permissions: string[];
  mustChangePassword: boolean;
  authProvider: 'password' | 'firebase';
  sessionId?: string;
  isLocked: boolean;
}

export interface AppRuntimeConfig {
  currencyCode: string;
  currencySymbol: string;
  timezone: string;
  inactivityLockMinutes: number;
  restaurantName: string;
  restaurantLocation: string;
  restaurantPhone: string;
}

export interface RoleRecord {
  id: number;
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissionIds: number[];
}

export interface PermissionRecord {
  id: number;
  code: string;
  module: string;
  label: string;
  description: string;
  isSensitive: boolean;
}

export interface ManagedUser {
  id: string;
  username: string | null;
  email: string;
  fullName: string;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  hasPassword: boolean;
  hasFirebase: boolean;
  roleId: number;
  roleCode: string;
  roleName: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL' | string;
  ipAddress: string | null;
  userAgent: string | null;
  detailsJson: Record<string, unknown> | null;
  createdAt: string;
}

export interface ActiveSession {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  roleCode: string;
  ipAddress: string | null;
  userAgent: string | null;
  isLocked: boolean;
  lastActivityAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface DashboardSummary {
  period?: string;
  finance: {
    revenueXof: number;
    collectedPaymentsXof?: number;
    expensesXof: number;
    cogsConsumedXof?: number;
    grossProfitXof?: number;
    netProfitXof?: number;
    profitXof: number;
    supplierPaymentsXof?: number;
    receivablesXof?: number;
    hasData: boolean;
  } | null;
  canViewFinance: boolean;
  canViewStock: boolean;
  canViewOrders: boolean;
  canViewAudit: boolean;
  canViewCash?: boolean;
  canViewSuppliers?: boolean;
  canViewImc: boolean;
  ordersCount: number | null;
  salesCount?: number | null;
  productsCount: number;
  stockValueXof?: number | null;
  lowStockAlertsCount: number | null;
  expiredProductsCount?: number | null;
  supplierDebtXof?: number | null;
  openCashSession?: {
    sessionRef: string | null;
    theoreticalPhysicalCashXof: number;
    electronicSalesXof: number;
    openedAt: string;
  } | null;
  pendingSyncCount: number;
  imcRecordsCount: number | null;
  recentActivities: Array<{
    id: string;
    actorLabel: string;
    action: string;
    entityType: string;
    severity: string;
    createdAt: string;
  }>;
}

export interface ExpenseCategoryItem {
  id: number;
  name: string;
  description: string | null;
}

export interface ExpenseRecord {
  id: string;
  reference: string;
  categoryId: number;
  categoryName: string;
  supplierId: string | null;
  supplierName: string | null;
  beneficiary: string | null;
  label: string;
  description: string | null;
  amountXof: string;
  paymentMethod: string;
  expenseDate: string;
  expenseTime: string;
  receiptFilename: string | null;
  hasReceipt: boolean;
  status: string;
  sourceType: string;
  authorName: string;
  createdAt: string;
}

export interface ProductItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  photoData: string | null;
  supplierId: string | null;
  supplierName: string | null;
  entryDate: string | null;
  expiryDate: string | null;
  unitCostXof: string;
  salePriceXof: string;
  currentStock: string;
  minStockAlert: string;
  isSellable: boolean;
  isIngredient: boolean;
  stockValueXof: number;
  isOut: boolean;
  isLow: boolean;
  isExpired: boolean;
  isExpiringSoon: boolean;
}

export interface StockMovementItem {
  id: string;
  movementRef: string | null;
  productId: string;
  productName: string;
  unit: string;
  movementType: string;
  quantity: string;
  stockBefore: string | null;
  stockAfter: string | null;
  unitCostXof: string;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  authorName: string;
  createdAt: string;
}

export interface SupplierItem {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  productsSupplied: string | null;
  paymentTerms: string | null;
  totalPurchasedXof: number;
  totalPaidXof: number;
  debtXof: number;
  purchaseCount: number;
}

export interface PurchaseRecord {
  id: string;
  reference: string;
  supplierId: string;
  supplierName: string;
  status: string;
  paymentStatus: string;
  totalAmountXof: string;
  amountPaidXof: string;
  debtXof: number;
  purchasedAt: string;
  receivedDate: string | null;
  notes: string | null;
  authorName: string;
  items: Array<{
    id: string;
    productId: string;
    productName: string;
    unit: string;
    quantity: string;
    receivedQuantity: string;
    unitCostXof: string;
    subtotalXof: string;
  }>;
}

export interface RecipeItem {
  id: string;
  name: string;
  description: string | null;
  photoData: string | null;
  yieldQuantity: string;
  instructions: string | null;
  estimatedCostXof: string;
  costPerPortionXof: string;
  salePriceXof: string;
  profitMarginXof: string;
  marginPercent: string;
  isArchived: boolean;
  ingredients: Array<{
    id: string;
    productId: string;
    productName: string;
    currentStock: string;
    unitCostXof: string;
    quantity: string;
    unit: string;
    lineCostXof: number;
  }>;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  orderType: string;
  tableLabel: string | null;
  customerName: string | null;
  status: string;
  paymentMethod: string | null;
  subtotalXof: string;
  discountXof: string;
  totalXof: string;
  cogsEstimatedXof: string;
  stockDeducted: boolean;
  cancelledReason: string | null;
  authorName: string;
  openedAt: string;
  paidXof: number;
  items: Array<{
    id: string;
    itemName: string | null;
    quantity: string;
    extraPortions: string;
    unitPriceXof: string;
    subtotalXof: string;
  }>;
}

export interface CashSessionRecord {
  id: string;
  sessionRef: string | null;
  openedByName: string;
  openedAt: string;
  closedAt: string | null;
  openingFloatXof: string;
  cashSalesXof: string;
  electronicSalesXof: string;
  manualEntriesXof: string;
  manualExitsXof: string;
  expectedClosingXof: string | null;
  actualClosingXof: string | null;
  discrepancyXof: string | null;
  discrepancyJustification: string | null;
  theoreticalPhysicalCashXof: number;
  status: string;
  movements: Array<{
    id: string;
    movementType: string;
    amountXof: string;
    reason: string;
    authorName: string;
    createdAt: string;
  }>;
}

export interface EmployeeItem {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  phone: string | null;
  position: string;
  department: string;
  hireDate: string | null;
  baseSalaryXof: number | null;
  status: string;
  userEmail: string | null;
  notes: string | null;
}

export interface EmployeePaymentItem {
  id: string;
  employeeId: string;
  employeeName: string;
  reference: string;
  paymentType: string;
  amountXof: string;
  paymentMethod: string;
  periodLabel: string;
  paymentDate: string;
  authorName: string;
}

export interface ModuleReadinessItem {
  key: string;
  label: string;
  count: number | null;
  allowed: boolean;
  sensitive: boolean;
}

export interface SettingItem {
  key: string;
  value: string;
  description: string | null;
  updatedAt: string;
}

export interface ImcRecordItem {
  id: string;
  employeeId: string;
  employeeName: string;
  recordedDate: string;
  weightKg: string;
  heightCm: string;
  heightM?: string;
  bmiValue: string;
  classification: string;
  confidentialNotes?: string | null;
  createdAt: string;
}

export interface ExpenseAnalyticsResponse {
  period: string;
  from: string;
  to: string;
  granularity: string;
  canViewRevenue: boolean;
  totals: {
    expensesXof: number;
    revenueXof: number;
    netXof: number;
    expenseCount: number;
  };
  categories: Array<{ id: number; name: string }>;
  series: Array<{ label: string; expenses: number; revenue: number; net: number }>;
  byCategory: Array<{ categoryId: number; name: string; amount: number; count: number; percent: number }>;
  comparison: {
    periodA: { from: string; to: string; expenses: number; revenue: number; count: number };
    periodB: { from: string; to: string; expenses: number; revenue: number; count: number };
    expenseDeltaXof: number;
    expenseDeltaPercent: number | null;
  } | null;
}

export interface ProfitabilityResponse {
  period: string;
  from: string;
  to: string;
  summary: {
    revenueXof: number;
    collectedPaymentsXof: number;
    receivablesXof: number;
    cogsConsumedXof: number;
    operatingExpensesXof: number;
    supplierSettlementsXof: number;
    grossProfitXof: number;
    netProfitXof: number;
    grossMarginPercent: number;
    netMarginPercent: number;
    ordersCount: number;
  };
  categories: string[];
  evolution: Array<{ label: string; revenue: number; cogs: number; expenses: number; net: number }>;
  bestSelling: Array<{
    key: string;
    name: string;
    kind: string;
    category: string;
    quantitySold: number;
    revenueXof: number;
    costXof: number;
    marginXof: number;
    marginPercent: number;
  }>;
  mostProfitable: Array<{
    key: string;
    name: string;
    kind: string;
    category: string;
    quantitySold: number;
    revenueXof: number;
    costXof: number;
    marginXof: number;
    marginPercent: number;
  }>;
  leastProfitable: Array<{
    key: string;
    name: string;
    kind: string;
    category: string;
    quantitySold: number;
    revenueXof: number;
    costXof: number;
    marginXof: number;
    marginPercent: number;
  }>;
  recipeMargins: Array<{
    id: string;
    name: string;
    costPerPortionXof: number;
    salePriceXof: number;
    profitMarginXof: number;
    marginPercent: number;
  }>;
}

export interface GeneratedReportResponse {
  type: string;
  title: string;
  from: string;
  to: string;
  generatedAt: string;
  generatedBy: string;
  currency: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  summary: Array<{ label: string; value: string | number; isMoney?: boolean }>;
}

export type AppRoute =
  | 'dashboard'
  | 'expenses'
  | 'stocks'
  | 'suppliers'
  | 'recipes'
  | 'orders'
  | 'cash'
  | 'employees'
  | 'analytics'
  | 'reports'
  | 'backups'
  | 'users'
  | 'roles'
  | 'security'
  | 'modules'
  | 'settings';
