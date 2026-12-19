import { eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  appSettings,
  expenseCategories,
  permissions,
  rolePermissions,
  roles,
} from '../db/schema.ts';

export const ROLE_DEFINITIONS = [
  {
    code: 'ADMINISTRATEUR',
    name: 'Administrateur',
    description: 'Contrôle complet du système, sécurité, utilisateurs, finances et données sensibles IMC.',
    isSystem: true,
  },
  {
    code: 'GERANT',
    name: 'Gérant',
    description: 'Gestion opérationnelle globale : équipe, produits, commandes, stocks et suivi courant.',
    isSystem: true,
  },
  {
    code: 'CAISSIER',
    name: 'Caissier',
    description: 'Ventes, prise de commandes, encaissements et gestion des sessions de caisse.',
    isSystem: true,
  },
  {
    code: 'MAGASINIER',
    name: 'Magasinier',
    description: 'Stocks, mouvements d’inventaire, fiches techniques, fournisseurs et achats.',
    isSystem: true,
  },
  {
    code: 'COMPTABLE',
    name: 'Comptable',
    description: 'Finances, dépenses, contrôle de caisse et rapports financiers consolidés.',
    isSystem: true,
  },
] as const;

export const PERMISSION_DEFINITIONS = [
  { code: 'dashboard.view', module: 'Tableau de bord', label: 'Consulter le tableau de bord', description: 'Accès à la vue d’accueil selon le rôle.', isSensitive: false },
  { code: 'users.manage', module: 'Administration', label: 'Gérer les utilisateurs', description: 'Créer, modifier, désactiver et débloquer des comptes.', isSensitive: true },
  { code: 'roles.manage', module: 'Administration', label: 'Gérer les rôles et permissions', description: 'Configurer la matrice des autorisations.', isSensitive: true },
  { code: 'settings.manage', module: 'Administration', label: 'Gérer les paramètres', description: 'Configurer la devise, le fuseau horaire et la sécurité.', isSensitive: true },
  { code: 'audit.view', module: 'Sécurité', label: 'Consulter le journal d’audit', description: 'Voir l’historique des connexions et actions sensibles.', isSensitive: true },
  { code: 'backup.export', module: 'Sécurité', label: 'Exporter les sauvegardes', description: 'Télécharger les instantanés de configuration.', isSensitive: true },
  { code: 'employees.view', module: 'Personnel', label: 'Consulter les employés', description: 'Accès aux fiches du personnel.', isSensitive: false },
  { code: 'employees.manage', module: 'Personnel', label: 'Gérer les employés', description: 'Ajouter et mettre à jour le personnel.', isSensitive: true },
  { code: 'imc.view', module: 'Données IMC', label: 'Consulter les données IMC', description: 'Accès strictement confidentiel aux relevés IMC.', isSensitive: true },
  { code: 'imc.manage', module: 'Données IMC', label: 'Gérer les données IMC', description: 'Enregistrer et modifier les relevés IMC confidentiels.', isSensitive: true },
  { code: 'products.view', module: 'Catalogue', label: 'Consulter les produits', description: 'Voir la carte et les références produits.', isSensitive: false },
  { code: 'products.manage', module: 'Catalogue', label: 'Gérer les produits', description: 'Créer et modifier produits et tarifs.', isSensitive: false },
  { code: 'recipes.view', module: 'Catalogue', label: 'Consulter les recettes', description: 'Accès aux fiches techniques cuisine.', isSensitive: false },
  { code: 'recipes.manage', module: 'Catalogue', label: 'Gérer les recettes', description: 'Modifier les ingrédients et rendements.', isSensitive: false },
  { code: 'stock.view', module: 'Stocks', label: 'Consulter les stocks', description: 'Voir les niveaux de stock et seuils d’alerte.', isSensitive: false },
  { code: 'stock.manage', module: 'Stocks', label: 'Gérer les stocks', description: 'Enregistrer entrées, sorties et inventaires.', isSensitive: false },
  { code: 'suppliers.view', module: 'Achats', label: 'Consulter les fournisseurs', description: 'Accès au répertoire fournisseurs.', isSensitive: false },
  { code: 'suppliers.manage', module: 'Achats', label: 'Gérer les fournisseurs', description: 'Ajouter et modifier les fournisseurs.', isSensitive: false },
  { code: 'purchases.view', module: 'Achats', label: 'Consulter les achats', description: 'Voir les commandes fournisseurs.', isSensitive: false },
  { code: 'purchases.manage', module: 'Achats', label: 'Gérer les achats', description: 'Créer et réceptionner les achats.', isSensitive: false },
  { code: 'orders.view', module: 'Ventes & Caisse', label: 'Consulter les commandes', description: 'Voir les commandes clients.', isSensitive: false },
  { code: 'orders.manage', module: 'Ventes & Caisse', label: 'Gérer les commandes', description: 'Créer, modifier et clôturer les commandes.', isSensitive: false },
  { code: 'payments.view', module: 'Ventes & Caisse', label: 'Consulter les paiements', description: 'Voir les encaissements.', isSensitive: false },
  { code: 'payments.manage', module: 'Ventes & Caisse', label: 'Enregistrer les paiements', description: 'Encaisser et régulariser les ventes.', isSensitive: false },
  { code: 'cash.view', module: 'Ventes & Caisse', label: 'Consulter la caisse', description: 'Voir les sessions et mouvements de caisse.', isSensitive: false },
  { code: 'cash.manage', module: 'Ventes & Caisse', label: 'Gérer la caisse', description: 'Ouvrir, alimenter et clôturer une caisse.', isSensitive: false },
  { code: 'expenses.view', module: 'Finances', label: 'Consulter les dépenses', description: 'Accès aux charges et justificatifs.', isSensitive: true },
  { code: 'expenses.manage', module: 'Finances', label: 'Gérer les dépenses', description: 'Saisir et valider les dépenses.', isSensitive: true },
  { code: 'finance.view', module: 'Finances', label: 'Consulter les finances', description: 'Accès au chiffre d’affaires, bénéfices et rapports.', isSensitive: true },
  { code: 'finance.manage', module: 'Finances', label: 'Administrer les finances', description: 'Validation comptable et clôtures.', isSensitive: true },
  { code: 'salaries.view', module: 'Personnel', label: 'Consulter les salaires', description: 'Accès confidentiel aux salaires et avances du personnel.', isSensitive: true },
  { code: 'salaries.manage', module: 'Personnel', label: 'Gérer salaires et avances', description: 'Enregistrer les avances et paiements de salaire.', isSensitive: true },
  { code: 'orders.cancel', module: 'Ventes & Caisse', label: 'Annuler une commande', description: 'Autorisation d’annuler une commande et restaurer le stock.', isSensitive: true },
  { code: 'stock.override', module: 'Stocks', label: 'Autoriser stock négatif', description: 'Procédure exceptionnelle permettant une sortie au-delà du stock.', isSensitive: true },
  { code: 'sync.manage', module: 'Hors ligne', label: 'Gérer la synchronisation', description: 'Contrôler la file de synchronisation locale.', isSensitive: false },
] as const;

const ROLE_PERMISSION_MAP: Record<string, string[]> = {
  ADMINISTRATEUR: PERMISSION_DEFINITIONS.map((p) => p.code),
  GERANT: [
    'dashboard.view',
    'employees.view',
    'products.view',
    'products.manage',
    'recipes.view',
    'recipes.manage',
    'stock.view',
    'stock.manage',
    'suppliers.view',
    'purchases.view',
    'purchases.manage',
    'orders.view',
    'orders.manage',
    'orders.cancel',
    'payments.view',
    'cash.view',
    'expenses.view',
    'finance.view',
    'sync.manage',
  ],
  CAISSIER: [
    'dashboard.view',
    'products.view',
    'recipes.view',
    'orders.view',
    'orders.manage',
    'payments.view',
    'payments.manage',
    'cash.view',
    'cash.manage',
    'sync.manage',
  ],
  MAGASINIER: [
    'dashboard.view',
    'products.view',
    'products.manage',
    'recipes.view',
    'stock.view',
    'stock.manage',
    'suppliers.view',
    'suppliers.manage',
    'purchases.view',
    'purchases.manage',
    'sync.manage',
  ],
  COMPTABLE: [
    'dashboard.view',
    'employees.view',
    'salaries.view',
    'salaries.manage',
    'suppliers.view',
    'purchases.view',
    'payments.view',
    'cash.view',
    'expenses.view',
    'expenses.manage',
    'finance.view',
    'finance.manage',
    'audit.view',
  ],
};

const DEFAULT_SETTINGS = [
  { key: 'restaurant_name', value: 'RESTAURANT ROUGE', description: 'Nom officiel affiché dans le logiciel' },
  { key: 'restaurant_location', value: 'Agoenyive, après l’échangeur en face de la station YATT & CO', description: 'Adresse de l’établissement' },
  { key: 'restaurant_phone', value: '91962061', description: 'Numéro de contact principal' },
  { key: 'currency_code', value: 'XOF', description: 'Code ISO de la devise' },
  { key: 'currency_symbol', value: 'FCFA', description: 'Libellé de la devise' },
  { key: 'timezone', value: 'Africa/Lome', description: 'Fuseau horaire de référence' },
  { key: 'inactivity_lock_minutes', value: '15', description: 'Délai de verrouillage automatique (minutes)' },
  { key: 'max_failed_login_attempts', value: '5', description: 'Nombre maximal de tentatives avant verrouillage' },
  { key: 'lockout_duration_minutes', value: '15', description: 'Durée de verrouillage après échecs répétés (minutes)' },
];

const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Nourriture', description: 'Achats alimentaires et ingrédients de cuisine' },
  { name: 'Boissons', description: 'Achats boissons, eaux, jus et spiritueux' },
  { name: 'Électricité', description: 'Factures et recharges électriques' },
  { name: 'Eau', description: 'Factures d’eau et assainissement' },
  { name: 'Loyer', description: 'Charges locatives mensuelles' },
  { name: 'Salaires', description: 'Salaires, avances et primes du personnel' },
  { name: 'Transport', description: 'Livraisons, carburant et courses' },
  { name: 'Entretien', description: 'Hygiène, ménage et consommables' },
  { name: 'Réparations', description: 'Maintenance équipements et installations' },
  { name: 'Gaz', description: 'Recharge bouteilles de gaz de cuisine' },
  { name: 'Internet', description: 'Abonnements internet et télécommunications' },
  { name: 'Autres', description: 'Autres charges opérationnelles' },
];

let bootstrapPromise: Promise<void> | null = null;

export async function ensureRbacSeeded(): Promise<void> {
  if (!bootstrapPromise) {
    bootstrapPromise = runRbacSeed().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  await bootstrapPromise;
}

async function runRbacSeed(): Promise<void> {
  const existingRoles = await db.select().from(roles);
  const existingRoleCodes = new Set(existingRoles.map((r) => r.code));

  for (const roleDef of ROLE_DEFINITIONS) {
    if (!existingRoleCodes.has(roleDef.code)) {
      await db.insert(roles).values(roleDef).onConflictDoNothing({ target: roles.code });
    }
  }

  const existingPermissions = await db.select().from(permissions);
  const existingPermCodes = new Set(existingPermissions.map((p) => p.code));
  const newPermCodes: string[] = [];

  for (const permDef of PERMISSION_DEFINITIONS) {
    if (!existingPermCodes.has(permDef.code)) {
      await db.insert(permissions).values(permDef).onConflictDoNothing({ target: permissions.code });
      newPermCodes.push(permDef.code);
    }
  }

  const allRoles = await db.select().from(roles);
  const allPerms = await db.select().from(permissions);
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  const existingLinks = await db.select({ roleId: rolePermissions.roleId }).from(rolePermissions);
  const rolesWithLinks = new Set(existingLinks.map((l) => l.roleId));

  for (const role of allRoles) {
    const desiredCodes = ROLE_PERMISSION_MAP[role.code] ?? [];
    if (!rolesWithLinks.has(role.id)) {
      const values = desiredCodes
        .map((code) => permByCode.get(code))
        .filter((id): id is number => typeof id === 'number')
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (values.length > 0) {
        await db.insert(rolePermissions).values(values).onConflictDoNothing();
      }
    } else if (newPermCodes.length > 0) {
      // Grant newly introduced Phase 2 permissions to matching default roles
      const values = newPermCodes
        .filter((code) => desiredCodes.includes(code))
        .map((code) => permByCode.get(code))
        .filter((id): id is number => typeof id === 'number')
        .map((permissionId) => ({ roleId: role.id, permissionId }));
      if (values.length > 0) {
        await db.insert(rolePermissions).values(values).onConflictDoNothing();
      }
    }
  }

  // Guarantee ADMINISTRATEUR retains all critical permissions including new ones
  const adminRole = allRoles.find((r) => r.code === 'ADMINISTRATEUR');
  if (adminRole) {
    const criticalCodes = [
      'users.manage',
      'roles.manage',
      'audit.view',
      'dashboard.view',
      'salaries.view',
      'salaries.manage',
      'orders.cancel',
      'stock.override',
    ];
    const criticalPerms = await db
      .select({ id: permissions.id })
      .from(permissions)
      .where(inArray(permissions.code, criticalCodes));
    for (const cp of criticalPerms) {
      await db
        .insert(rolePermissions)
        .values({ roleId: adminRole.id, permissionId: cp.id })
        .onConflictDoNothing();
    }
  }

  for (const setting of DEFAULT_SETTINGS) {
    await db
      .insert(appSettings)
      .values(setting)
      .onConflictDoNothing({ target: appSettings.key });
  }

  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    await db
      .insert(expenseCategories)
      .values(cat)
      .onConflictDoNothing({ target: expenseCategories.name });
  }
}

export async function getSettingNumber(key: string, fallback: number): Promise<number> {
  try {
    const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
    const parsed = rows[0] ? Number(rows[0].value) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  } catch {
    return fallback;
  }
}
