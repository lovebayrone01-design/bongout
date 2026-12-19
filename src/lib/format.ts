export const BRAND_LOGO_URL =
  '/assets/aistudio/Image_ChatGPT_19_d_c._2026__12_29_05_98a6a42d.png';

export const LOGIN_BACKGROUND_URL =
  '/assets/aistudio/Image_ChatGPT_18_d_c._2026__07_47_53_97e18c3c.webp';

export function formatXOF(amount: number): string {
  const formatted = new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
  return `${formatted} FCFA`;
}

export function formatDateTimeLome(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Lome',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDateLome(isoString: string | null | undefined): string {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Lome',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateLome(isoString: string | null | undefined): string {
  return formatShortDateLome(isoString);
}

export function todayIsoLome(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const ACTION_LABELS: Record<string, string> = {
  LOGIN_SUCCESS: 'Connexion réussie',
  LOGIN_FAILED: 'Tentative de connexion échouée',
  LOGIN_LOCKED: 'Compte verrouillé (échecs répétés)',
  LOGIN_RATE_LIMITED: 'Limite de tentatives atteinte',
  LOGOUT: 'Déconnexion',
  SESSION_LOCKED: 'Session verrouillée',
  SESSION_UNLOCKED: 'Session déverrouillée',
  SESSION_UNLOCK_FAILED: 'Échec de déverrouillage',
  SESSION_REVOKED: 'Session révoquée',
  ADMIN_BOOTSTRAP_CLAIMED: 'Initialisation du compte administrateur',
  USER_CREATED: 'Création d’utilisateur',
  USER_UPDATED: 'Modification d’utilisateur',
  USER_UNLOCKED: 'Déblocage de compte',
  ROLE_PERMISSIONS_UPDATED: 'Mise à jour des permissions',
  PASSWORD_RESET_REQUESTED: 'Demande de réinitialisation',
  PASSWORD_RESET_TOKEN_ISSUED: 'Émission de jeton de réinitialisation',
  PASSWORD_RESET_COMPLETED: 'Mot de passe réinitialisé',
  PASSWORD_CHANGED: 'Mot de passe modifié',
  ACCESS_DENIED: 'Accès refusé',
  BACKUP_EXPORTED: 'Export de sauvegarde',
  SETTINGS_UPDATED: 'Paramètres mis à jour',
  EXPENSE_CREATED: 'Dépense enregistrée',
  EXPENSE_UPDATED: 'Dépense modifiée',
  EXPENSE_VOIDED: 'Dépense annulée',
  PRODUCT_CREATED: 'Produit ajouté au stock',
  PRODUCT_UPDATED: 'Produit mis à jour',
  STOCK_ENTREE: 'Entrée en stock',
  STOCK_SORTIE: 'Sortie de stock',
  STOCK_INVENTAIRE: 'Inventaire physique',
  STOCK_PERTE: 'Perte enregistrée',
  STOCK_AJUSTEMENT: 'Ajustement de stock',
  SUPPLIER_CREATED: 'Fournisseur ajouté',
  SUPPLIER_UPDATED: 'Fournisseur modifié',
  PURCHASE_CREATED: 'Commande fournisseur créée',
  PURCHASE_RECEIVED: 'Marchandises réceptionnées',
  SUPPLIER_PAYMENT_RECORDED: 'Paiement fournisseur enregistré',
  RECIPE_CREATED: 'Recette créée',
  RECIPE_UPDATED: 'Recette modifiée',
  RECIPE_ARCHIVED: 'Recette archivée',
  RECIPE_RESTORED: 'Recette restaurée',
  ORDER_CREATED: 'Commande enregistrée',
  ORDER_STATUS_UPDATED: 'Statut commande modifié',
  ORDER_PAID: 'Paiement commande encaissé',
  ORDER_CANCELLED: 'Commande annulée (stock restauré)',
  CASH_SESSION_OPENED: 'Ouverture de caisse',
  CASH_SESSION_CLOSED: 'Clôture de caisse',
  CASH_ENTREE: 'Entrée de caisse',
  CASH_SORTIE: 'Sortie de caisse',
  EMPLOYEE_CREATED: 'Employé ajouté',
  EMPLOYEE_UPDATED: 'Employé mis à jour',
  EMPLOYEE_PAYMENT_RECORDED: 'Paiement / avance employé',
  IMC_RECORD_CREATED: 'Mesure IMC enregistrée (confidentiel)',
  IMC_RECORD_UPDATED: 'Mesure IMC modifiée (confidentiel)',
  IMC_RECORD_DELETED: 'Mesure IMC supprimée (confidentiel)',
  REPORT_GENERATED: 'Rapport généré',
  OFFLINE_SYNC_PUSH: 'Synchronisation hors ligne effectuée',
  SYNC_CONFLICT_RESOLVED: 'Conflit de synchronisation résolu',
  BACKUP_SNAPSHOT_VERIFIED: 'Instantané de sauvegarde vérifié',
  BACKUP_DRY_RUN: 'Contrôle d’intégrité de sauvegarde',
  BACKUP_RESTORED: 'Restauration de sauvegarde',
};

export function translateAuditAction(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  ESPECES: 'Espèces',
  MOBILE_MONEY: 'Mobile Money',
  VIREMENT: 'Virement',
  AUTRES: 'Autres',
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  EN_ATTENTE: 'En attente',
  EN_PREPARATION: 'En préparation',
  PRETE: 'Prête',
  SERVIE: 'Servie',
  ANNULEE: 'Annulée',
};

export const PRODUCT_CATEGORIES = [
  'Viandes',
  'Poissons',
  'Légumes',
  'Fruits',
  'Féculents',
  'Épices',
  'Huiles',
  'Boissons',
  'Produits laitiers',
  'Produits d’entretien',
  'Autres',
] as const;
