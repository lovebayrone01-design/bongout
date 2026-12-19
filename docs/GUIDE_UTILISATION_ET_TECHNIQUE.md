# RESTAURANT ROUGE — Guide d’Utilisation & Documentation Technique (Phase 3)

## 1. Présentation générale
**RESTAURANT ROUGE** est une application web progressive (PWA) complète de gestion d’entreprise pour restaurant, conçue en français avec devise **FCFA (XOF)** et fuseau horaire **Africa/Lome**.

### Modules opérationnels
1. **Authentification & RBAC** : 5 rôles système (`ADMINISTRATEUR`, `GERANT`, `CAISSIER`, `MAGASINIER`, `COMPTABLE`) et 35 permissions granulaires vérifiées côté serveur.
2. **Tableau de bord** : indicateurs consolidés filtrés selon les permissions du rôle (aucune donnée médicale IMC exposée).
3. **Ventes & Commandes** : prise de commande, statuts de cuisine, déduction de stock, encaissements, reçus PDF 80 mm et mise en file hors ligne.
4. **Caisse** : ouverture, mouvements manuels, séparation espèces / paiements électroniques, clôture avec écart justifié et export PDF.
5. **Mes Recettes** : trois onglets distincts :
   - **Recettes** : fiches techniques culinaires, calcul automatique du coût matière et de la marge.
   - **Dépenses** : graphiques Recharts interactifs des dépenses.
   - **Suivi IMC (Confidentiel)** : réservé exclusivement aux détenteurs de `imc.view` / `imc.manage`, totalement indépendant des données financières, avec chiffrement **AES-256-GCM** des notes personnelles.
6. **Stocks & Fournisseurs/Achats** : mouvements tracés, alertes ruptures/péremptions, réceptions idempotentes, dettes fournisseurs.
7. **Finances & Dépenses** : 12 catégories actives, justificatifs sécurisés, graphiques Recharts (courbe, barres, secteurs, comparaison A/B, revenus vs dépenses), export PDF/Excel.
8. **Analyse de Rentabilité** : distinction stricte entre ventes (CA), encaissements confirmés, coût matières consommé (COGS), dépenses opérationnelles et bénéfice net, avec classements dynamiques des plats.
9. **Centre de Rapports Professionnels** : 13 types de rapports filtrables (dates, catégorie, utilisateur, type d’opération), aperçu tableau, exports PDF/Excel CSV, impression et historique d’audit.
10. **Sauvegardes & Restauration** : export JSON complet avec empreinte **SHA-256** (mots de passe/jetons exclus, notes IMC conservées chiffrées), instantané d’intégrité, export IndexedDB local, vérification préalable (`dryRun`) et restauration transactionnelle.

---

## 2. Architecture technique
- **Frontend** : React 19, TypeScript, Tailwind CSS v4, Recharts 3, Dexie.js v2 (IndexedDB), `vite-plugin-pwa`, `jsPDF` / `jspdf-autotable`. Chargement paresseux (`React.lazy` + `Suspense`) par module pour des performances optimales sur téléphone et tablette.
- **Backend** : Node.js / Express (`tsx server.ts`), PostgreSQL (Cloud SQL), Drizzle ORM (28 tables), validation Zod, authentification double (sessions opaques hachées SHA-256 + Firebase Auth).
- **Règle comptable anti double-comptage** : les écritures d’origine `ACHAT_RECEPTION` sont exclues des charges opérationnelles lors du calcul du bénéfice net (`CA - COGS consommé - Dépenses opérationnelles`). Les règlements fournisseurs sont suivis séparément.

---

## 3. Mode Hors Ligne & Synchronisation Multi-Appareils
- Chaque appareil reçoit un identifiant non secret persistant (`deviceId`) envoyé dans l’en-tête HTTP `X-Device-Id` et journalisé dans `audit_logs.details_json`.
- **Lecture hors ligne** : cache IndexedDB (`cachedExpenses`, `cachedProducts`, `cachedRecipes`, `cachedOrders`) mis à jour à chaque consultation réussie.
- **Écriture hors ligne** : les nouvelles dépenses, commandes et mouvements de stock (hors inventaire physique) sont ajoutés à la file locale `syncQueue` avec un `clientId` unique (idempotence).
- **Détection de reconnexion** : synchronisation automatique dès le retour du réseau et toutes les 45 secondes via `POST /api/sync/push`.
- **Conflits & doublons** : les doublons sont ignorés proprement (`SYNCHRONISE` idempotent) ; les conflits de stock insuffisant remontent en statut `CONFLIT` sans jamais écraser silencieusement le serveur.
- **Indicateur persistant** : affiche `EN LIGNE`, `HORS LIGNE`, `SYNCHRONISATION`, `CONFLIT` ou `ERREUR SYNC` ainsi que le compteur d’opérations et un tiroir de gestion.

---

## 4. Sécurité & Variables d’Environnement
Configurer les secrets côté serveur dans l’environnement (jamais dans le code source ni dans le navigateur) :
- `DATA_ENCRYPTION_KEY` (recommandé, ≥ 16 caractères aléatoires) : clé maître utilisée pour dériver la clé AES-256-GCM des notes confidentielles IMC. Sans cette variable, une clé éphémère en mémoire est générée à chaque démarrage du serveur.
- `SESSION_PEPPER` (recommandé) : sel serveur ajouté au hachage SHA-256 des jetons de session.
- `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` : amorçage sécurisé du compte administrateur initial.

### Bonnes pratiques appliquées
- Aucun jeton de session personnalisé n’est stocké dans `localStorage` ou `sessionStorage` (conservation en mémoire JavaScript uniquement).
- Exports CSV neutralisés contre l’injection de formules Excel (`=`, `+`, `-`, `@`).
- Journal d’audit en ajout seul (aucune route HTTP `DELETE` / `PUT` sur `audit_logs`).
- Aucune donnée de santé (poids, taille, IMC, notes) n’est inscrite dans le journal d’audit ni dans les rapports financiers.
- Téléversements validés par type MIME (JPEG, PNG, WebP, PDF) et taille maximale (1 Mo).
