-- =============================================================================
-- RESTAURANT ROUGE — PHASE 1
-- Référence des politiques Row Level Security (RLS) compatibles Supabase / PostgreSQL
-- NOTE : En exécution Node.js + Cloud SQL, l'autorisation granulaire RBAC est
-- appliquée strictement côté serveur dans Express avant chaque requête SQL.
-- Ce script sert de référence directe pour un déploiement Supabase PostgreSQL.
-- =============================================================================

-- Fonction utilitaire : vérifie si l'utilisateur authentifié détient une permission
CREATE OR REPLACE FUNCTION public.has_permission(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.role_permissions rp ON rp.role_id = u.role_id
    JOIN public.permissions p ON p.id = rp.permission_id
    WHERE (u.firebase_uid = auth.uid()::text OR u.id::text = auth.uid()::text)
      AND u.is_active = true
      AND p.code = p_code
  );
$$;

-- Activation RLS sur les tables critiques
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_ingredients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imc_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.synchronization_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Isolation stricte des données IMC (ADMINISTRATEUR / imc.view uniquement)
CREATE POLICY imc_select_restricted ON public.imc_records
  FOR SELECT USING (public.has_permission('imc.view'));

CREATE POLICY imc_insert_restricted ON public.imc_records
  FOR INSERT WITH CHECK (public.has_permission('imc.manage'));

CREATE POLICY imc_update_restricted ON public.imc_records
  FOR UPDATE USING (public.has_permission('imc.manage'));

CREATE POLICY imc_delete_restricted ON public.imc_records
  FOR DELETE USING (public.has_permission('imc.manage'));

-- Isolation stricte des données financières
CREATE POLICY expenses_select_finance ON public.expenses
  FOR SELECT USING (public.has_permission('expenses.view') OR public.has_permission('finance.view'));

CREATE POLICY expenses_write_finance ON public.expenses
  FOR ALL USING (public.has_permission('expenses.manage'));

-- Journal d'audit : lecture réservée, aucune suppression autorisée
CREATE POLICY audit_select_authorized ON public.audit_logs
  FOR SELECT USING (public.has_permission('audit.view'));

CREATE POLICY audit_insert_server ON public.audit_logs
  FOR INSERT WITH CHECK (true);

CREATE POLICY audit_no_delete ON public.audit_logs
  FOR DELETE USING (false);

-- Utilisateurs : profil personnel ou gestion administrateur
CREATE POLICY users_self_or_admin_select ON public.users
  FOR SELECT USING (
    firebase_uid = auth.uid()::text
    OR public.has_permission('users.manage')
  );

CREATE POLICY users_admin_write ON public.users
  FOR ALL USING (public.has_permission('users.manage'));

-- Phase 3 : Journal d'audit en ajout seul (interdire UPDATE)
CREATE POLICY audit_no_update ON public.audit_logs
  FOR UPDATE USING (false);

-- Phase 3 : File de synchronisation multi-appareils
CREATE POLICY sync_queue_select ON public.synchronization_queue
  FOR SELECT USING (public.has_permission('sync.manage'));

CREATE POLICY sync_queue_write ON public.synchronization_queue
  FOR ALL USING (public.has_permission('sync.manage'));

-- Phase 3 : Tables complémentaires Phase 2 (salaires, règlements fournisseurs, réceptions)
ALTER TABLE public.employee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_receptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY emp_payments_select ON public.employee_payments
  FOR SELECT USING (public.has_permission('salaries.view'));

CREATE POLICY emp_payments_write ON public.employee_payments
  FOR ALL USING (public.has_permission('salaries.manage'));

CREATE POLICY sup_payments_select ON public.supplier_payments
  FOR SELECT USING (public.has_permission('suppliers.view') OR public.has_permission('finance.view'));

CREATE POLICY sup_payments_write ON public.supplier_payments
  FOR ALL USING (public.has_permission('purchases.manage') OR public.has_permission('finance.manage'));

CREATE POLICY receptions_select ON public.purchase_receptions
  FOR SELECT USING (public.has_permission('purchases.view'));

CREATE POLICY receptions_write ON public.purchase_receptions
  FOR ALL USING (public.has_permission('purchases.manage'));

