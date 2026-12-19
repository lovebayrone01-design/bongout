import { Router } from 'express';
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appSettings,
  auditLogs,
  cashSessions,
  employees,
  expenseCategories,
  expenses,
  imcRecords,
  orders,
  passwordResetTokens,
  payments,
  permissions,
  products,
  purchases,
  recipes,
  rolePermissions,
  roles,
  stockMovements,
  suppliers,
  synchronizationQueue,
  userSessions,
  users,
} from '../db/schema.ts';
import { getClientIp, getUserAgent, recordAuditLog } from './audit.ts';
import {
  type AuthRequest,
  loadUserContextById,
  requireAuth,
  requirePermission,
  requireUnlocked,
} from './auth-middleware.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  safeEqualStrings,
  validatePasswordStrength,
  verifyPassword,
} from './crypto.ts';
import { ensureRbacSeeded, getSettingNumber } from './rbac-seed.ts';
import { getPeriodStartDate, todayDateLome, toNum } from './phase2-helpers.ts';
import { financeStockRouter } from './routes-finance-stock.ts';
import { suppliersRecipesRouter } from './routes-suppliers-recipes.ts';
import { opsRouter } from './routes-ops.ts';
import { phase3Router } from './routes-phase3.ts';

export const apiRouter = Router();

// Mount Phase 2 & Phase 3 operational modules
apiRouter.use(financeStockRouter);
apiRouter.use(suppliersRecipesRouter);
apiRouter.use(opsRouter);
apiRouter.use(phase3Router);

// Bounded in-memory IP rate limiter for authentication endpoints (complemented by DB lockout)
const MAX_RATE_LIMIT_ENTRIES = 5000;
const ipAttempts = new Map<string, { count: number; resetAt: number }>();
const sessionUnlockFailures = new Map<string, number>();

function pruneRateLimitMap(now: number): void {
  if (ipAttempts.size < MAX_RATE_LIMIT_ENTRIES) return;
  for (const [key, entry] of ipAttempts.entries()) {
    if (entry.resetAt <= now) {
      ipAttempts.delete(key);
    }
  }
  if (ipAttempts.size >= MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = ipAttempts.keys().next().value;
    if (oldestKey !== undefined) {
      ipAttempts.delete(oldestKey);
    }
  }
}

function checkIpRateLimit(key: string, limit = 25, windowMs = 15 * 60 * 1000): boolean {
  const now = Date.now();
  pruneRateLimitMap(now);
  const entry = ipAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    ipAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) {
    return false;
  }
  entry.count += 1;
  return true;
}

const SESSION_TTL_HOURS = 12;

// ============================================================
// Public / Auth Bootstrap Endpoints
// ============================================================

apiRouter.get('/auth/bootstrap-status', async (_req, res) => {
  try {
    await ensureRbacSeeded();
    const envAdminPasswordSet = Boolean((process.env['ADMIN_BOOTSTRAP_PASSWORD'] ?? '').trim());
    const userCountRows = await db.select({ count: sql<number>`count(*)::int` }).from(users);
    const totalUsers = userCountRows[0]?.count ?? 0;

    const settingRows = await db
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings);
    const settingsMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));

    res.json({
      requiresInitialAdminClaim: totalUsers === 0 && !envAdminPasswordSet,
      currencyCode: settingsMap['currency_code'] ?? 'XOF',
      currencySymbol: settingsMap['currency_symbol'] ?? 'FCFA',
      timezone: settingsMap['timezone'] ?? 'Africa/Lome',
      inactivityLockMinutes: Number(settingsMap['inactivity_lock_minutes'] ?? '15') || 15,
    });
  } catch (error) {
    console.error('Bootstrap status failed:', error);
    res.status(500).json({ error: 'Impossible de vérifier l’état d’initialisation.' });
  }
});

const claimAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, 'Identifiant invalide (lettres, chiffres, . _ -).'),
  email: z.string().trim().email().max(160),
  password: z.string().min(10).max(128),
});

apiRouter.post('/auth/claim-admin', async (req, res) => {
  try {
    await ensureRbacSeeded();
    const ip = getClientIp(req);
    if (!checkIpRateLimit(`claim:${ip}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.' });
      return;
    }
    const envAdminPasswordSet = Boolean((process.env['ADMIN_BOOTSTRAP_PASSWORD'] ?? '').trim());
    if (envAdminPasswordSet) {
      res.status(403).json({ error: 'L’initialisation initiale est déjà configurée côté serveur.' });
      return;
    }

    const parsed = claimAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Informations invalides. Vérifiez l’identifiant, l’email et le mot de passe.' });
      return;
    }

    const strengthError = validatePasswordStrength(parsed.data.password);
    if (strengthError) {
      res.status(400).json({ error: strengthError });
      return;
    }

    const createdUser = await db.transaction(async (tx) => {
      const existing = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
      if ((existing[0]?.count ?? 0) > 0) {
        return null;
      }

      const [adminRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, 'ADMINISTRATEUR'))
        .limit(1);
      if (!adminRole) {
        throw new Error('Rôle administrateur introuvable.');
      }

      const [inserted] = await tx
        .insert(users)
        .values({
          fullName: parsed.data.fullName,
          username: parsed.data.username.toLowerCase(),
          email: parsed.data.email.toLowerCase(),
          passwordHash: hashPassword(parsed.data.password),
          roleId: adminRole.id,
          isActive: true,
          lastLoginAt: new Date(),
        })
        .returning({ id: users.id, fullName: users.fullName, email: users.email });

      return inserted ?? null;
    });

    if (!createdUser) {
      res.status(409).json({ error: 'Un compte administrateur existe déjà. Veuillez vous connecter.' });
      return;
    }

    // Create first session
    const rawToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);
    await db.insert(userSessions).values({
      userId: createdUser.id,
      tokenHash: hashToken(rawToken),
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      expiresAt,
    });

    await recordAuditLog({
      userId: createdUser.id,
      actorLabel: `${createdUser.fullName} (ADMINISTRATEUR)`,
      action: 'ADMIN_BOOTSTRAP_CLAIMED',
      entityType: 'user',
      entityId: createdUser.id,
      severity: 'CRITICAL',
      req,
    });

    const ctx = await loadUserContextById(createdUser.id);
    res.status(201).json({
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
      user: ctx,
    });
  } catch (error) {
    console.error('Claim admin error:', error);
    res.status(500).json({ error: 'Erreur lors de la création du compte administrateur.' });
  }
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(160),
  password: z.string().min(1).max(128),
});

apiRouter.post('/auth/login', async (req, res) => {
  try {
    await ensureRbacSeeded();
    const ip = getClientIp(req);
    if (!checkIpRateLimit(ip)) {
      await recordAuditLog({
        actorLabel: 'IP limitée',
        action: 'LOGIN_RATE_LIMITED',
        entityType: 'auth',
        severity: 'WARNING',
        req,
      });
      res.status(429).json({ error: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.' });
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Veuillez renseigner votre identifiant et votre mot de passe.' });
      return;
    }

    const identifier = parsed.data.identifier.toLowerCase();
    const envAdminPassword = (process.env['ADMIN_BOOTSTRAP_PASSWORD'] ?? '').trim();
    const envAdminEmail = (process.env['ADMIN_BOOTSTRAP_EMAIL'] ?? 'admin@restaurantrouge.tg').trim().toLowerCase();

    // Optional server env override for initial admin password (constant-time check & honors isActive)
    if (
      envAdminPassword.length > 0 &&
      (identifier === envAdminEmail || identifier === 'admin') &&
      safeEqualStrings(parsed.data.password, envAdminPassword)
    ) {
      const [adminRole] = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, 'ADMINISTRATEUR')).limit(1);
      if (adminRole) {
        const existing = await db
          .select({ id: users.id, isActive: users.isActive })
          .from(users)
          .where(sql`LOWER(${users.email}) = ${envAdminEmail}`)
          .limit(1);
        if (existing[0] && !existing[0].isActive) {
          res.status(403).json({ error: 'Ce compte administrateur est désactivé.' });
          return;
        }
        let adminId = existing[0]?.id;
        if (!adminId) {
          const [created] = await db
            .insert(users)
            .values({
              email: envAdminEmail,
              username: 'admin',
              fullName: 'Administrateur Principal',
              roleId: adminRole.id,
              isActive: true,
              passwordHash: hashPassword(envAdminPassword),
              lastLoginAt: new Date(),
            })
            .returning({ id: users.id });
          adminId = created?.id;
        }
        if (adminId) {
          const rawToken = generateOpaqueToken(32);
          const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);
          await db.insert(userSessions).values({
            userId: adminId,
            tokenHash: hashToken(rawToken),
            ipAddress: ip,
            userAgent: getUserAgent(req),
            expiresAt,
          });
          await recordAuditLog({
            userId: adminId,
            actorLabel: `Administrateur Principal (ADMINISTRATEUR)`,
            action: 'LOGIN_SUCCESS',
            entityType: 'auth',
            severity: 'INFO',
            details: { method: 'env_admin' },
            req,
          });
          const ctx = await loadUserContextById(adminId);
          res.json({ token: rawToken, expiresAt: expiresAt.toISOString(), user: ctx });
          return;
        }
      }
    }

    const foundRows = await db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${identifier} OR LOWER(COALESCE(${users.username}, '')) = ${identifier}`)
      .limit(1);

    const user = foundRows[0];
    if (!user) {
      await recordAuditLog({
        actorLabel: identifier,
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        severity: 'WARNING',
        details: { reason: 'unknown_user' },
        req,
      });
      res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
      return;
    }

    if (!user.isActive) {
      await recordAuditLog({
        userId: user.id,
        actorLabel: user.fullName,
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        severity: 'WARNING',
        details: { reason: 'account_disabled' },
        req,
      });
      res.status(403).json({ error: 'Ce compte est désactivé. Contactez un administrateur.' });
      return;
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingMinutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000));
      res.status(423).json({
        error: `Compte temporairement verrouillé suite à plusieurs échecs. Réessayez dans ${remainingMinutes} min.`,
      });
      return;
    }

    const valid = verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      const maxAttempts = await getSettingNumber('max_failed_login_attempts', 5);
      const lockoutMinutes = await getSettingNumber('lockout_duration_minutes', 15);
      const nextAttempts = (user.lockedUntil && user.lockedUntil <= now ? 0 : user.failedLoginAttempts) + 1;
      const shouldLock = nextAttempts >= maxAttempts;
      const lockedUntil = shouldLock ? new Date(now.getTime() + lockoutMinutes * 60 * 1000) : null;

      await db
        .update(users)
        .set({
          failedLoginAttempts: nextAttempts,
          lockedUntil,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));

      await recordAuditLog({
        userId: user.id,
        actorLabel: user.fullName,
        action: shouldLock ? 'LOGIN_LOCKED' : 'LOGIN_FAILED',
        entityType: 'auth',
        severity: shouldLock ? 'CRITICAL' : 'WARNING',
        details: { attempts: nextAttempts, maxAttempts },
        req,
      });

      if (shouldLock) {
        res.status(423).json({
          error: `Trop de tentatives infructueuses. Compte verrouillé pendant ${lockoutMinutes} minutes.`,
        });
        return;
      }

      res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
      return;
    }

    // Success: reset failed attempts & create opaque hashed session
    await db
      .update(users)
      .set({
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: now,
        updatedAt: now,
      })
      .where(eq(users.id, user.id));

    const rawToken = generateOpaqueToken(32);
    const expiresAt = new Date(now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
    await db.insert(userSessions).values({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      ipAddress: ip,
      userAgent: getUserAgent(req),
      expiresAt,
    });

    const ctx = await loadUserContextById(user.id);
    await recordAuditLog({
      userId: user.id,
      actorLabel: `${user.fullName} (${ctx?.roleCode ?? 'INCONNU'})`,
      action: 'LOGIN_SUCCESS',
      entityType: 'auth',
      severity: 'INFO',
      details: { method: 'password' },
      req,
    });

    res.json({
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
      user: ctx,
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Erreur interne lors de la connexion.' });
  }
});

// Password Reset Request (never leaks if email exists)
const resetRequestSchema = z.object({
  email: z.string().trim().email().max(160),
});

apiRouter.post('/auth/password-reset/request', async (req, res) => {
  try {
    await ensureRbacSeeded();
    const ip = getClientIp(req);
    if (!checkIpRateLimit(ip, 10, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Trop de demandes. Réessayez plus tard.' });
      return;
    }

    const parsed = resetRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Adresse email invalide.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const [user] = await db
      .select({ id: users.id, fullName: users.fullName, isActive: users.isActive })
      .from(users)
      .where(sql`LOWER(${users.email}) = ${email}`)
      .limit(1);

    if (user && user.isActive) {
      const rawToken = generateOpaqueToken(24);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: hashToken(rawToken),
        expiresAt,
      });
      await recordAuditLog({
        userId: user.id,
        actorLabel: user.fullName,
        action: 'PASSWORD_RESET_REQUESTED',
        entityType: 'user',
        entityId: user.id,
        severity: 'WARNING',
        req,
      });
    }

    // Generic message so account existence cannot be enumerated
    res.json({
      message:
        'Si un compte actif correspond à cette adresse, une demande sécurisée a été enregistrée. L’administrateur peut vous transmettre le code de réinitialisation depuis la gestion des utilisateurs.',
    });
  } catch (error) {
    console.error('Password reset request error:', error);
    res.status(500).json({ error: 'Impossible de traiter la demande de réinitialisation.' });
  }
});

const resetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(200),
  newPassword: z.string().min(10).max(128),
});

apiRouter.post('/auth/password-reset/confirm', async (req, res) => {
  try {
    await ensureRbacSeeded();
    const ip = getClientIp(req);
    if (!checkIpRateLimit(`reset-confirm:${ip}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Trop de tentatives. Veuillez réessayer plus tard.' });
      return;
    }
    const parsed = resetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Jeton ou nouveau mot de passe invalide.' });
      return;
    }

    const strengthError = validatePasswordStrength(parsed.data.newPassword);
    if (strengthError) {
      res.status(400).json({ error: strengthError });
      return;
    }

    const tokenHash = hashToken(parsed.data.token);
    const now = new Date();
    const [resetRow] = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now),
        ),
      )
      .limit(1);

    if (!resetRow) {
      res.status(400).json({ error: 'Jeton de réinitialisation invalide ou expiré.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(eq(passwordResetTokens.id, resetRow.id));

      await tx
        .update(users)
        .set({
          passwordHash: hashPassword(parsed.data.newPassword),
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
          updatedAt: now,
        })
        .where(eq(users.id, resetRow.userId));

      // Revoke all previous sessions after password reset
      await tx
        .update(userSessions)
        .set({ isRevoked: true })
        .where(eq(userSessions.userId, resetRow.userId));
    });

    await recordAuditLog({
      userId: resetRow.userId,
      actorLabel: 'Réinitialisation sécurisée',
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'user',
      entityId: resetRow.userId,
      severity: 'WARNING',
      req,
    });

    res.json({ message: 'Votre mot de passe a été mis à jour. Vous pouvez maintenant vous connecter.' });
  } catch (error) {
    console.error('Password reset confirm error:', error);
    res.status(500).json({ error: 'Impossible de réinitialiser le mot de passe.' });
  }
});

// ============================================================
// Authenticated Session Routes
// ============================================================

apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const settingRows = await db
      .select({ key: appSettings.key, value: appSettings.value })
      .from(appSettings);
    const settingsMap = Object.fromEntries(settingRows.map((s) => [s.key, s.value]));

    res.json({
      user: req.auth,
      config: {
        currencyCode: settingsMap['currency_code'] ?? 'XOF',
        currencySymbol: settingsMap['currency_symbol'] ?? 'FCFA',
        timezone: settingsMap['timezone'] ?? 'Africa/Lome',
        inactivityLockMinutes: Number(settingsMap['inactivity_lock_minutes'] ?? '15') || 15,
        restaurantName: settingsMap['restaurant_name'] ?? 'RESTAURANT ROUGE',
        restaurantLocation: settingsMap['restaurant_location'] ?? '',
        restaurantPhone: settingsMap['restaurant_phone'] ?? '',
      },
    });
  } catch (error) {
    console.error('Auth me error:', error);
    res.status(500).json({ error: 'Impossible de charger la session utilisateur.' });
  }
});

apiRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.auth?.sessionId) {
      await db
        .update(userSessions)
        .set({ isRevoked: true })
        .where(eq(userSessions.id, req.auth.sessionId));
    }
    await recordAuditLog({
      userId: req.auth?.userId,
      actorLabel: `${req.auth?.fullName ?? 'Utilisateur'} (${req.auth?.roleCode ?? ''})`,
      action: 'LOGOUT',
      entityType: 'auth',
      severity: 'INFO',
      req,
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Erreur lors de la déconnexion.' });
  }
});

apiRouter.post('/auth/session/lock', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.auth?.sessionId) {
      await db
        .update(userSessions)
        .set({ isLocked: true })
        .where(eq(userSessions.id, req.auth.sessionId));
    }
    await recordAuditLog({
      userId: req.auth?.userId,
      actorLabel: `${req.auth?.fullName ?? ''} (${req.auth?.roleCode ?? ''})`,
      action: 'SESSION_LOCKED',
      entityType: 'session',
      entityId: req.auth?.sessionId ?? null,
      severity: 'INFO',
      req,
    });
    res.json({ locked: true });
  } catch (error) {
    console.error('Session lock error:', error);
    res.status(500).json({ error: 'Impossible de verrouiller la session.' });
  }
});

const unlockSchema = z.object({
  password: z.string().min(1).max(128),
});

apiRouter.post('/auth/session/unlock', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.auth?.authProvider === 'firebase') {
      res.json({ locked: false });
      return;
    }

    const ip = getClientIp(req);
    if (!checkIpRateLimit(`unlock:${ip}:${req.auth!.userId}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Trop de tentatives de déverrouillage. Veuillez vous reconnecter.' });
      return;
    }

    const parsed = unlockSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Veuillez saisir votre mot de passe.' });
      return;
    }

    const [user] = await db
      .select({ id: users.id, passwordHash: users.passwordHash, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, req.auth!.userId))
      .limit(1);

    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      const sessKey = req.auth?.sessionId ?? req.auth!.userId;
      const failCount = (sessionUnlockFailures.get(sessKey) ?? 0) + 1;
      sessionUnlockFailures.set(sessKey, failCount);

      if (failCount >= 5 && req.auth?.sessionId) {
        sessionUnlockFailures.delete(sessKey);
        await db
          .update(userSessions)
          .set({ isRevoked: true })
          .where(eq(userSessions.id, req.auth.sessionId));
        await recordAuditLog({
          userId: req.auth!.userId,
          actorLabel: req.auth!.fullName,
          action: 'SESSION_REVOKED_UNLOCK_BRUTEFORCE',
          entityType: 'session',
          entityId: req.auth.sessionId,
          severity: 'CRITICAL',
          req,
        });
        res.status(401).json({ error: 'Session révoquée après plusieurs échecs. Veuillez vous reconnecter.' });
        return;
      }

      await recordAuditLog({
        userId: req.auth!.userId,
        actorLabel: req.auth!.fullName,
        action: 'SESSION_UNLOCK_FAILED',
        entityType: 'session',
        severity: 'WARNING',
        details: { attempts: failCount },
        req,
      });
      res.status(401).json({ error: 'Mot de passe incorrect.' });
      return;
    }

    if (req.auth?.sessionId) {
      sessionUnlockFailures.delete(req.auth.sessionId);
      await db
        .update(userSessions)
        .set({ isLocked: false, lastActivityAt: new Date() })
        .where(eq(userSessions.id, req.auth.sessionId));
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: req.auth!.fullName,
      action: 'SESSION_UNLOCKED',
      entityType: 'session',
      entityId: req.auth?.sessionId ?? null,
      severity: 'INFO',
      req,
    });

    res.json({ locked: false });
  } catch (error) {
    console.error('Session unlock error:', error);
    res.status(500).json({ error: 'Erreur lors du déverrouillage.' });
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: z.string().min(10).max(128),
});

apiRouter.post('/auth/change-password', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Nouveau mot de passe invalide.' });
      return;
    }

    const strengthError = validatePasswordStrength(parsed.data.newPassword);
    if (strengthError) {
      res.status(400).json({ error: strengthError });
      return;
    }

    const [user] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, req.auth!.userId))
      .limit(1);

    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    // If user already has a password hash, verify currentPassword
    if (user.passwordHash) {
      if (!parsed.data.currentPassword || !verifyPassword(parsed.data.currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Le mot de passe actuel est incorrect.' });
        return;
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash: hashPassword(parsed.data.newPassword),
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));

      // Revoke all other active sessions after password change
      if (req.auth?.sessionId) {
        await tx
          .update(userSessions)
          .set({ isRevoked: true })
          .where(and(eq(userSessions.userId, user.id), ne(userSessions.id, req.auth.sessionId)));
      } else {
        await tx
          .update(userSessions)
          .set({ isRevoked: true })
          .where(eq(userSessions.userId, user.id));
      }
    });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: req.auth!.fullName,
      action: 'PASSWORD_CHANGED',
      entityType: 'user',
      entityId: user.id,
      severity: 'INFO',
      req,
    });

    res.json({ message: 'Mot de passe mis à jour avec succès.' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Impossible de modifier le mot de passe.' });
  }
});

// ============================================================
// Dashboard Summary (strictly omits financial totals without finance.view)
// ============================================================

apiRouter.get('/dashboard/summary', requireAuth, requirePermission('dashboard.view'), async (req: AuthRequest, res) => {
  try {
    const period = typeof req.query['period'] === 'string' ? req.query['period'] : 'month';
    const startDate = getPeriodStartDate(period);
    const startDateStr = startDate ? startDate.toISOString().slice(0, 10) : '1970-01-01';
    const todayStr = todayDateLome();

    const canViewFinance = req.auth!.permissions.includes('finance.view');
    const canViewAudit = req.auth!.permissions.includes('audit.view');
    const canViewOrders = req.auth!.permissions.includes('orders.view');
    const canViewStock = req.auth!.permissions.includes('stock.view');
    const canViewCash = req.auth!.permissions.includes('cash.view');
    const canViewSuppliers = req.auth!.permissions.includes('suppliers.view');
    const canViewImc = req.auth!.permissions.includes('imc.view');

    const [ordersAgg] = canViewOrders
      ? await db
          .select({
            count: sql<number>`COUNT(CASE WHEN ${orders.status} != 'ANNULEE' THEN 1 END)::int`,
            salesCount: sql<number>`COUNT(CASE WHEN ${orders.status} = 'SERVIE' THEN 1 END)::int`,
          })
          .from(orders)
          .where(startDate ? sql`${orders.openedAt} >= ${startDate.toISOString()}` : undefined)
      : [{ count: 0, salesCount: 0 }];

    const [productsAgg] = await db
      .select({
        totalProducts: sql<number>`COUNT(*)::int`,
        stockValue: sql<string>`COALESCE(SUM(GREATEST(0, ${products.currentStock}) * ${products.unitCostXof}), 0)`,
        lowStock: sql<number>`COUNT(CASE WHEN ${products.minStockAlert} > 0 AND ${products.currentStock} <= ${products.minStockAlert} THEN 1 END)::int`,
        expiredCount: sql<number>`COUNT(CASE WHEN ${products.expiryDate} IS NOT NULL AND ${products.expiryDate} < ${todayStr} THEN 1 END)::int`,
      })
      .from(products)
      .where(eq(products.isActive, true));

    const [pendingSyncCount] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(synchronizationQueue)
      .where(eq(synchronizationQueue.status, 'EN_ATTENTE'));

    let openCashSession: {
      sessionRef: string | null;
      theoreticalPhysicalCashXof: number;
      electronicSalesXof: number;
      openedAt: Date;
    } | null = null;

    if (canViewCash) {
      const [sess] = await db
        .select()
        .from(cashSessions)
        .where(eq(cashSessions.status, 'OUVERTE'))
        .orderBy(desc(cashSessions.openedAt))
        .limit(1);
      if (sess) {
        openCashSession = {
          sessionRef: sess.sessionRef,
          theoreticalPhysicalCashXof:
            toNum(sess.openingFloatXof) +
            toNum(sess.cashSalesXof) +
            toNum(sess.manualEntriesXof) -
            toNum(sess.manualExitsXof),
          electronicSalesXof: toNum(sess.electronicSalesXof),
          openedAt: sess.openedAt,
        };
      }
    }

    let supplierDebtXof: number | null = null;
    if (canViewSuppliers || canViewFinance) {
      const [debtRow] = await db
        .select({
          debt: sql<string>`COALESCE(SUM(CASE WHEN ${purchases.status} != 'ANNULE' THEN GREATEST(0, ${purchases.totalAmountXof} - ${purchases.amountPaidXof}) ELSE 0 END), 0)`,
        })
        .from(purchases);
      supplierDebtXof = toNum(debtRow?.debt);
    }

    let finance: {
      revenueXof: number;
      collectedPaymentsXof: number;
      expensesXof: number;
      cogsConsumedXof: number;
      grossProfitXof: number;
      netProfitXof: number;
      profitXof: number;
      supplierPaymentsXof: number;
      receivablesXof: number;
      hasData: boolean;
    } | null = null;

    if (canViewFinance) {
      const [ordFin] = await db
        .select({
          revenue: sql<string>`COALESCE(SUM(CASE WHEN ${orders.status} != 'ANNULEE' THEN ${orders.totalXof} ELSE 0 END), 0)`,
          cogs: sql<string>`COALESCE(SUM(CASE WHEN ${orders.status} != 'ANNULEE' THEN ${orders.cogsEstimatedXof} ELSE 0 END), 0)`,
        })
        .from(orders)
        .where(startDate ? sql`${orders.openedAt} >= ${startDate.toISOString()}` : undefined);

      const [payRow] = await db
        .select({ total: sql<string>`COALESCE(SUM(${payments.amountXof}), 0)` })
        .from(payments)
        .where(
          startDate
            ? and(eq(payments.status, 'CONFIRME'), sql`${payments.paidAt} >= ${startDate.toISOString()}`)
            : eq(payments.status, 'CONFIRME'),
        );

      const [expAgg] = await db
        .select({
          operating: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.sourceType} != 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
          supplierPayments: sql<string>`COALESCE(SUM(CASE WHEN ${expenses.sourceType} = 'ACHAT_RECEPTION' THEN ${expenses.amountXof} ELSE 0 END), 0)`,
        })
        .from(expenses)
        .where(
          and(
            eq(expenses.isDeleted, false),
            eq(expenses.status, 'VALIDEE'),
            sql`${expenses.expenseDate} >= ${startDateStr}`,
          ),
        );

      const revenueXof = toNum(ordFin?.revenue);
      const collectedPaymentsXof = toNum(payRow?.total);
      const cogsConsumedXof = toNum(ordFin?.cogs);
      const expensesXof = toNum(expAgg?.operating);
      const supplierPaymentsXof = toNum(expAgg?.supplierPayments);
      const grossProfitXof = revenueXof - cogsConsumedXof;
      const netProfitXof = grossProfitXof - expensesXof;
      const receivablesXof = Math.max(0, revenueXof - collectedPaymentsXof);

      finance = {
        revenueXof,
        collectedPaymentsXof,
        expensesXof,
        cogsConsumedXof,
        grossProfitXof,
        netProfitXof,
        profitXof: netProfitXof,
        supplierPaymentsXof,
        receivablesXof,
        hasData:
          revenueXof > 0 ||
          expensesXof > 0 ||
          collectedPaymentsXof > 0 ||
          supplierPaymentsXof > 0,
      };
    }

    const recentActivities = canViewAudit
      ? await db
          .select({
            id: auditLogs.id,
            actorLabel: auditLogs.actorLabel,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            severity: auditLogs.severity,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .orderBy(desc(auditLogs.createdAt))
          .limit(8)
      : await db
          .select({
            id: auditLogs.id,
            actorLabel: auditLogs.actorLabel,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            severity: auditLogs.severity,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .where(eq(auditLogs.userId, req.auth!.userId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(6);

    const [imcCount] = canViewImc
      ? await db.select({ count: sql<number>`count(*)::int` }).from(imcRecords)
      : [{ count: null }];

    res.json({
      period,
      finance,
      canViewFinance,
      canViewStock,
      canViewOrders,
      canViewAudit,
      canViewCash,
      canViewSuppliers,
      canViewImc,
      ordersCount: canViewOrders ? (ordersAgg?.count ?? 0) : null,
      salesCount: canViewOrders ? (ordersAgg?.salesCount ?? 0) : null,
      productsCount: productsAgg?.totalProducts ?? 0,
      stockValueXof: canViewStock ? toNum(productsAgg?.stockValue) : null,
      lowStockAlertsCount: canViewStock ? (productsAgg?.lowStock ?? 0) : null,
      expiredProductsCount: canViewStock ? (productsAgg?.expiredCount ?? 0) : null,
      supplierDebtXof,
      openCashSession,
      pendingSyncCount: pendingSyncCount?.count ?? 0,
      imcRecordsCount: canViewImc ? (imcCount?.count ?? 0) : null,
      recentActivities,
    });
  } catch (error) {
    console.error('Dashboard summary error:', error);
    res.status(500).json({ error: 'Impossible de charger les indicateurs du tableau de bord.' });
  }
});

// ============================================================
// Users Management (Administrateur / users.manage)
// ============================================================

apiRouter.get('/users', requireAuth, requirePermission('users.manage'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        failedLoginAttempts: users.failedLoginAttempts,
        lockedUntil: users.lockedUntil,
        lastLoginAt: users.lastLoginAt,
        hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
        hasFirebase: sql<boolean>`${users.firebaseUid} IS NOT NULL`,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
        createdAt: users.createdAt,
      })
      .from(users)
      .innerJoin(roles, eq(users.roleId, roles.id))
      .orderBy(desc(users.createdAt));

    res.json({ users: rows });
  } catch (error) {
    console.error('List users error:', error);
    res.status(500).json({ error: 'Impossible de récupérer la liste des utilisateurs.' });
  }
});

const createUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email().max(160),
  roleId: z.number().int().positive(),
  password: z.string().min(10).max(128),
  mustChangePassword: z.boolean().optional(),
});

apiRouter.post('/users', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Veuillez vérifier les champs de création du compte.' });
      return;
    }

    const strengthError = validatePasswordStrength(parsed.data.password);
    if (strengthError) {
      res.status(400).json({ error: strengthError });
      return;
    }

    const [roleExists] = await db.select().from(roles).where(eq(roles.id, parsed.data.roleId)).limit(1);
    if (!roleExists) {
      res.status(400).json({ error: 'Rôle sélectionné invalide.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const username = parsed.data.username.toLowerCase();

    const dup = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`LOWER(${users.email}) = ${email} OR LOWER(COALESCE(${users.username}, '')) = ${username}`)
      .limit(1);

    if (dup[0]) {
      res.status(409).json({ error: 'Un compte existe déjà avec cet identifiant ou cette adresse email.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        fullName: parsed.data.fullName,
        username,
        email,
        roleId: roleExists.id,
        passwordHash: hashPassword(parsed.data.password),
        mustChangePassword: parsed.data.mustChangePassword ?? true,
        isActive: true,
      })
      .returning({
        id: users.id,
        fullName: users.fullName,
        username: users.username,
        email: users.email,
        roleId: users.roleId,
        isActive: users.isActive,
        createdAt: users.createdAt,
      });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'USER_CREATED',
      entityType: 'user',
      entityId: created?.id ?? null,
      severity: 'INFO',
      details: { username, email, roleCode: roleExists.code },
      req,
    });

    res.status(201).json({ user: created });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Impossible de créer cet utilisateur.' });
  }
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  roleId: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
  unlockAccount: z.boolean().optional(),
});

apiRouter.patch('/users/:id', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const targetId = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(targetId).success) {
      res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
      return;
    }

    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres de mise à jour invalides.' });
      return;
    }

    if (targetId === req.auth!.userId && parsed.data.isActive === false) {
      res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte administrateur.' });
      return;
    }

    let roleChanged = false;
    if (parsed.data.roleId !== undefined) {
      const [targetRole] = await db.select().from(roles).where(eq(roles.id, parsed.data.roleId)).limit(1);
      if (!targetRole) {
        res.status(400).json({ error: 'Rôle sélectionné introuvable.' });
        return;
      }
      if (targetId === req.auth!.userId && req.auth!.roleCode === 'ADMINISTRATEUR' && targetRole.code !== 'ADMINISTRATEUR') {
        res.status(400).json({ error: 'Vous ne pouvez pas retirer votre propre rôle administrateur.' });
        return;
      }
      roleChanged = true;
    }

    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.fullName !== undefined) updates.fullName = parsed.data.fullName;
    if (parsed.data.roleId !== undefined) updates.roleId = parsed.data.roleId;
    if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;
    if (parsed.data.unlockAccount) {
      updates.failedLoginAttempts = 0;
      updates.lockedUntil = null;
    }

    const [updated] = await db.update(users).set(updates).where(eq(users.id, targetId)).returning({ id: users.id });
    if (!updated) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    if (parsed.data.isActive === false || roleChanged) {
      await db.update(userSessions).set({ isRevoked: true }).where(eq(userSessions.userId, targetId));
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: parsed.data.unlockAccount ? 'USER_UNLOCKED' : 'USER_UPDATED',
      entityType: 'user',
      entityId: targetId,
      severity: 'INFO',
      details: parsed.data,
      req,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour cet utilisateur.' });
  }
});

apiRouter.post('/users/:id/reset-token', requireAuth, requirePermission('users.manage'), async (req: AuthRequest, res) => {
  try {
    const targetId = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(targetId).success) {
      res.status(400).json({ error: 'Identifiant utilisateur invalide.' });
      return;
    }

    const [target] = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);

    if (!target) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }

    const rawToken = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await db.insert(passwordResetTokens).values({
      userId: target.id,
      tokenHash: hashToken(rawToken),
      createdByUserId: req.auth!.userId,
      expiresAt,
    });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'PASSWORD_RESET_TOKEN_ISSUED',
      entityType: 'user',
      entityId: target.id,
      severity: 'WARNING',
      req,
    });

    res.json({
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    console.error('Issue reset token error:', error);
    res.status(500).json({ error: 'Impossible de générer le jeton de réinitialisation.' });
  }
});

// ============================================================
// Roles & Granular Permissions Matrix
// ============================================================

apiRouter.get('/roles', requireAuth, requireUnlocked, async (_req, res) => {
  try {
    const allRoles = await db.select().from(roles).orderBy(roles.id);
    const allPerms = await db.select().from(permissions).orderBy(permissions.module, permissions.code);
    const allLinks = await db.select().from(rolePermissions);

    const permMapByRole = new Map<number, number[]>();
    for (const link of allLinks) {
      const list = permMapByRole.get(link.roleId) ?? [];
      list.push(link.permissionId);
      permMapByRole.set(link.roleId, list);
    }

    res.json({
      roles: allRoles.map((r) => ({
        ...r,
        permissionIds: permMapByRole.get(r.id) ?? [],
      })),
      permissions: allPerms,
    });
  } catch (error) {
    console.error('Get roles error:', error);
    res.status(500).json({ error: 'Impossible de récupérer les rôles et permissions.' });
  }
});

const updateRolePermissionsSchema = z.object({
  permissionIds: z.array(z.number().int().positive()),
});

apiRouter.put('/roles/:id/permissions', requireAuth, requirePermission('roles.manage'), async (req: AuthRequest, res) => {
  try {
    const roleId = Number(req.params['id']);
    if (!Number.isInteger(roleId) || roleId <= 0) {
      res.status(400).json({ error: 'Identifiant de rôle invalide.' });
      return;
    }

    const parsed = updateRolePermissionsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Liste de permissions invalide.' });
      return;
    }

    const [role] = await db.select().from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!role) {
      res.status(404).json({ error: 'Rôle introuvable.' });
      return;
    }

    // Verify every submitted permissionId actually exists
    const requestedIds = Array.from(new Set(parsed.data.permissionIds));
    if (requestedIds.length > 0) {
      const existingPerms = await db.select({ id: permissions.id }).from(permissions);
      const validSet = new Set(existingPerms.map((p) => p.id));
      if (requestedIds.some((pid) => !validSet.has(pid))) {
        res.status(400).json({ error: 'Une ou plusieurs permissions spécifiées sont invalides.' });
        return;
      }
    }

    // Prevent locking out ADMINISTRATEUR from core admin/security/backup capabilities
    let targetIds = requestedIds;
    if (role.code === 'ADMINISTRATEUR') {
      const requiredPerms = await db
        .select({ id: permissions.id })
        .from(permissions)
        .where(sql`${permissions.code} IN ('dashboard.view', 'users.manage', 'roles.manage', 'audit.view', 'settings.manage', 'backup.export')`);
      const merged = new Set([...targetIds, ...requiredPerms.map((p) => p.id)]);
      targetIds = Array.from(merged);
    }

    await db.transaction(async (tx) => {
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      if (targetIds.length > 0) {
        await tx
          .insert(rolePermissions)
          .values(targetIds.map((permissionId) => ({ roleId, permissionId })))
          .onConflictDoNothing();
      }
    });

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'role',
      entityId: String(roleId),
      severity: 'CRITICAL',
      details: { roleCode: role.code, count: targetIds.length },
      req,
    });

    res.json({ ok: true, permissionIds: targetIds });
  } catch (error) {
    console.error('Update role permissions error:', error);
    res.status(500).json({ error: 'Impossible de mettre à jour les permissions.' });
  }
});

// ============================================================
// Audit Logs, Active Sessions & Backups
// ============================================================

apiRouter.get('/audit-logs', requireAuth, requirePermission('audit.view'), async (req, res) => {
  try {
    const severityFilter = typeof req.query['severity'] === 'string' ? req.query['severity'].toUpperCase() : '';
    const rows =
      severityFilter && ['INFO', 'WARNING', 'CRITICAL'].includes(severityFilter)
        ? await db
            .select()
            .from(auditLogs)
            .where(eq(auditLogs.severity, severityFilter))
            .orderBy(desc(auditLogs.createdAt))
            .limit(100)
        : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100);

    res.json({ logs: rows });
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ error: 'Impossible de charger le journal d’audit.' });
  }
});

apiRouter.get('/sessions', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const canManageAll = req.auth!.permissions.includes('users.manage');
    const rows = canManageAll
      ? await db
          .select({
            id: userSessions.id,
            userId: userSessions.userId,
            fullName: users.fullName,
            email: users.email,
            roleCode: roles.code,
            ipAddress: userSessions.ipAddress,
            userAgent: userSessions.userAgent,
            isLocked: userSessions.isLocked,
            lastActivityAt: userSessions.lastActivityAt,
            expiresAt: userSessions.expiresAt,
            createdAt: userSessions.createdAt,
          })
          .from(userSessions)
          .innerJoin(users, eq(userSessions.userId, users.id))
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(and(eq(userSessions.isRevoked, false), gt(userSessions.expiresAt, new Date())))
          .orderBy(desc(userSessions.lastActivityAt))
          .limit(50)
      : await db
          .select({
            id: userSessions.id,
            userId: userSessions.userId,
            fullName: users.fullName,
            email: users.email,
            roleCode: roles.code,
            ipAddress: userSessions.ipAddress,
            userAgent: userSessions.userAgent,
            isLocked: userSessions.isLocked,
            lastActivityAt: userSessions.lastActivityAt,
            expiresAt: userSessions.expiresAt,
            createdAt: userSessions.createdAt,
          })
          .from(userSessions)
          .innerJoin(users, eq(userSessions.userId, users.id))
          .innerJoin(roles, eq(users.roleId, roles.id))
          .where(
            and(
              eq(userSessions.userId, req.auth!.userId),
              eq(userSessions.isRevoked, false),
              gt(userSessions.expiresAt, new Date()),
            ),
          )
          .orderBy(desc(userSessions.lastActivityAt));

    res.json({
      currentSessionId: req.auth!.sessionId ?? null,
      sessions: rows,
    });
  } catch (error) {
    console.error('List sessions error:', error);
    res.status(500).json({ error: 'Impossible de charger les sessions actives.' });
  }
});

apiRouter.delete('/sessions/:id', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params['id'] ?? '');
    if (!z.string().uuid().safeParse(sessionId).success) {
      res.status(400).json({ error: 'Identifiant de session invalide.' });
      return;
    }

    const canManageAll = req.auth!.permissions.includes('users.manage');
    const [target] = await db.select().from(userSessions).where(eq(userSessions.id, sessionId)).limit(1);
    if (!target) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }
    if (!canManageAll && target.userId !== req.auth!.userId) {
      res.status(403).json({ error: 'Action non autorisée sur cette session.' });
      return;
    }

    await db.update(userSessions).set({ isRevoked: true }).where(eq(userSessions.id, sessionId));
    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: req.auth!.fullName,
      action: 'SESSION_REVOKED',
      entityType: 'session',
      entityId: sessionId,
      severity: 'WARNING',
      req,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Revoke session error:', error);
    res.status(500).json({ error: 'Impossible de révoquer la session.' });
  }
});

// Phase 3 full backup/export/restore and encrypted IMC CRUD are served from routes-phase3.ts

// ============================================================
// Database Modules Readiness Overview & Sync Queue
// ============================================================

apiRouter.get('/modules/readiness', requireAuth, requireUnlocked, async (req: AuthRequest, res) => {
  try {
    const perms = req.auth!.permissions;
    const countSafe = async (query: Promise<{ count: number }[]>, allowed: boolean) =>
      allowed ? ((await query)[0]?.count ?? 0) : null;

    const modules = [
      { key: 'employees', label: 'Personnel', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(employees), perms.includes('employees.view')), allowed: perms.includes('employees.view'), sensitive: false },
      { key: 'products', label: 'Produits & Carte', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(products), perms.includes('products.view')), allowed: perms.includes('products.view'), sensitive: false },
      { key: 'stock_movements', label: 'Mouvements de stock', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(stockMovements), perms.includes('stock.view')), allowed: perms.includes('stock.view'), sensitive: false },
      { key: 'recipes', label: 'Recettes & Fiches techniques', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(recipes), perms.includes('recipes.view')), allowed: perms.includes('recipes.view'), sensitive: false },
      { key: 'suppliers', label: 'Fournisseurs', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(suppliers), perms.includes('suppliers.view')), allowed: perms.includes('suppliers.view'), sensitive: false },
      { key: 'purchases', label: 'Achats', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(purchases), perms.includes('purchases.view')), allowed: perms.includes('purchases.view'), sensitive: false },
      { key: 'expenses', label: 'Dépenses', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(expenses), perms.includes('expenses.view') || perms.includes('finance.view')), allowed: perms.includes('expenses.view') || perms.includes('finance.view'), sensitive: true },
      { key: 'orders', label: 'Commandes', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(orders), perms.includes('orders.view')), allowed: perms.includes('orders.view'), sensitive: false },
      { key: 'cash_sessions', label: 'Sessions de caisse', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(cashSessions), perms.includes('cash.view')), allowed: perms.includes('cash.view'), sensitive: false },
      { key: 'imc_records', label: 'Dossiers IMC (Confidentiel)', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(imcRecords), perms.includes('imc.view')), allowed: perms.includes('imc.view'), sensitive: true },
      { key: 'synchronization_queue', label: 'File de synchronisation', count: await countSafe(db.select({ count: sql<number>`count(*)::int` }).from(synchronizationQueue), true), allowed: true, sensitive: false },
    ];

    res.json({ modules });
  } catch (error) {
    console.error('Modules readiness error:', error);
    res.status(500).json({ error: 'Impossible de charger l’état des modules.' });
  }
});

// ============================================================
// Settings Management
// ============================================================

apiRouter.get('/settings', requireAuth, requireUnlocked, async (_req, res) => {
  try {
    const rows = await db.select().from(appSettings).orderBy(appSettings.key);
    res.json({ settings: rows });
  } catch (error) {
    console.error('Get settings error:', error);
    res.status(500).json({ error: 'Impossible de charger les paramètres.' });
  }
});

const updateSettingsSchema = z.object({
  updates: z.array(
    z.object({
      key: z.string().min(1).max(80),
      value: z.string().min(1).max(255),
    }),
  ),
});

const ALLOWED_SETTING_KEYS = new Set([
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

apiRouter.put('/settings', requireAuth, requirePermission('settings.manage'), async (req: AuthRequest, res) => {
  try {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Paramètres invalides.' });
      return;
    }

    for (const item of parsed.data.updates) {
      if (!ALLOWED_SETTING_KEYS.has(item.key)) continue;
      if (['inactivity_lock_minutes', 'max_failed_login_attempts', 'lockout_duration_minutes'].includes(item.key)) {
        const num = Number(item.value);
        if (!Number.isInteger(num) || num < 1 || num > 120) {
          res.status(400).json({ error: `Valeur numérique invalide pour ${item.key}.` });
          return;
        }
      }
      await db
        .update(appSettings)
        .set({ value: item.value, updatedBy: req.auth!.userId, updatedAt: new Date() })
        .where(eq(appSettings.key, item.key));
    }

    await recordAuditLog({
      userId: req.auth!.userId,
      actorLabel: `${req.auth!.fullName} (${req.auth!.roleCode})`,
      action: 'SETTINGS_UPDATED',
      entityType: 'settings',
      severity: 'INFO',
      details: { keys: parsed.data.updates.map((u) => u.key).filter((k) => ALLOWED_SETTING_KEYS.has(k)) },
      req,
    });

    const rows = await db.select().from(appSettings).orderBy(appSettings.key);
    res.json({ settings: rows });
  } catch (error) {
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Impossible de sauvegarder les paramètres.' });
  }
});

// Phase 3 offline sync queue & conflict resolution are served from routes-phase3.ts
