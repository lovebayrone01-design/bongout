import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { permissions, rolePermissions, roles, userSessions, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { hashToken } from './crypto.ts';
import { ensureRbacSeeded } from './rbac-seed.ts';
import { recordAuditLog } from './audit.ts';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  username: string | null;
  fullName: string;
  roleId: number;
  roleCode: string;
  roleName: string;
  permissions: string[];
  mustChangePassword: boolean;
  authProvider: 'password' | 'firebase';
  sessionId?: string;
  isLocked: boolean;
}

export interface AuthRequest extends Request {
  auth?: AuthenticatedContext;
}

export async function loadUserContextById(userId: string): Promise<Omit<AuthenticatedContext, 'authProvider' | 'sessionId' | 'isLocked'> | null> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      username: users.username,
      fullName: users.fullName,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      roleId: roles.id,
      roleCode: roles.code,
      roleName: roles.name,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) {
    return null;
  }

  const permRows = await db
    .select({ code: permissions.code })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(rolePermissions.roleId, row.roleId));

  return {
    userId: row.userId,
    email: row.email,
    username: row.username,
    fullName: row.fullName,
    roleId: row.roleId,
    roleCode: row.roleCode,
    roleName: row.roleName,
    mustChangePassword: row.mustChangePassword,
    permissions: permRows.map((p) => p.code),
  };
}

async function resolveFromSessionToken(rawToken: string): Promise<AuthenticatedContext | null> {
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const rows = await db
    .select({
      sessionId: userSessions.id,
      userId: userSessions.userId,
      isLocked: userSessions.isLocked,
    })
    .from(userSessions)
    .where(
      and(
        eq(userSessions.tokenHash, tokenHash),
        eq(userSessions.isRevoked, false),
        gt(userSessions.expiresAt, now),
      ),
    )
    .limit(1);

  const session = rows[0];
  if (!session) {
    return null;
  }

  const ctx = await loadUserContextById(session.userId);
  if (!ctx) {
    return null;
  }

  // Update last activity timestamp lazily (non-blocking)
  db.update(userSessions)
    .set({ lastActivityAt: now })
    .where(eq(userSessions.id, session.sessionId))
    .catch((err) => console.error('Failed to update session activity:', err));

  return {
    ...ctx,
    authProvider: 'password',
    sessionId: session.sessionId,
    isLocked: session.isLocked,
  };
}

async function resolveFromFirebaseToken(rawToken: string): Promise<AuthenticatedContext | null> {
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(rawToken);
  } catch {
    return null;
  }

  const firebaseUid = decoded.uid;
  const email = (decoded.email ?? '').trim().toLowerCase();
  if (!email) {
    return null;
  }
  const fullName = (decoded.name ?? email.split('@')[0] ?? 'Utilisateur').trim();

  // Check if user already exists by firebaseUid or email
  const existingByUid = await db
    .select({ id: users.id, isActive: users.isActive })
    .from(users)
    .where(eq(users.firebaseUid, firebaseUid))
    .limit(1);

  let userId: string | null = existingByUid[0]?.id ?? null;

  if (!userId) {
    const existingByEmail = await db
      .select({ id: users.id, isActive: users.isActive, firebaseUid: users.firebaseUid })
      .from(users)
      .where(sql`LOWER(${users.email}) = ${email}`)
      .limit(1);

    if (existingByEmail[0]) {
      // Link Firebase UID to existing pre-authorized account
      const linked = await db
        .update(users)
        .set({
          firebaseUid,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, existingByEmail[0].id), isNull(users.firebaseUid)))
        .returning({ id: users.id });
      userId = linked[0]?.id ?? (existingByEmail[0].firebaseUid === firebaseUid ? existingByEmail[0].id : null);
    } else {
      // First-time user: assign ADMINISTRATEUR ONLY if no user exists yet or email matches bootstrap admin
      const userCountRows = await db.select({ count: sql<number>`count(*)::int` }).from(users);
      const isFirstUser = (userCountRows[0]?.count ?? 0) === 0;
      const bootstrapEmail = (process.env['ADMIN_BOOTSTRAP_EMAIL'] ?? '').trim().toLowerCase();
      const isBootstrapAdmin = isFirstUser || (bootstrapEmail.length > 0 && email === bootstrapEmail);

      const targetRoleCode = isBootstrapAdmin ? 'ADMINISTRATEUR' : null;
      if (!targetRoleCode) {
        // Deny unknown Google users when accounts already exist (enterprise closed registration!)
        return null;
      }

      const [adminRole] = await db
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.code, targetRoleCode))
        .limit(1);
      if (!adminRole) {
        return null;
      }

      const [created] = await db
        .insert(users)
        .values({
          firebaseUid,
          email,
          fullName,
          roleId: adminRole.id,
          isActive: true,
          lastLoginAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.firebaseUid,
          set: { lastLoginAt: new Date(), updatedAt: new Date() },
        })
        .returning({ id: users.id });
      userId = created?.id ?? null;
    }
  }

  if (!userId) {
    return null;
  }

  const ctx = await loadUserContextById(userId);
  if (!ctx) {
    return null;
  }

  return {
    ...ctx,
    authProvider: 'firebase',
    isLocked: false,
  };
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    await ensureRbacSeeded();

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Jeton d’authentification manquant.' });
      return;
    }

    // Try server-side session token first (faster & avoids Firebase call for credential users)
    let authCtx: AuthenticatedContext | null = null;
    if (!token.includes('.')) {
      authCtx = await resolveFromSessionToken(token);
    } else {
      authCtx = await resolveFromFirebaseToken(token);
    }

    if (!authCtx) {
      res.status(401).json({ error: 'Session invalide ou expirée.' });
      return;
    }

    req.auth = authCtx;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Erreur interne d’authentification.' });
  }
}

export function requireUnlocked(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.auth?.isLocked) {
    res.status(423).json({ error: 'Session verrouillée pour inactivité. Veuillez vous déverrouiller.' });
    return;
  }
  next();
}

export function requirePermission(permissionCode: string) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (req.auth.isLocked) {
      res.status(423).json({ error: 'Session verrouillée. Veuillez saisir votre mot de passe.' });
      return;
    }
    if (!req.auth.permissions.includes(permissionCode)) {
      await recordAuditLog({
        userId: req.auth.userId,
        actorLabel: `${req.auth.fullName} (${req.auth.roleCode})`,
        action: 'ACCESS_DENIED',
        entityType: 'permission',
        entityId: permissionCode,
        severity: 'WARNING',
        details: { path: req.originalUrl, method: req.method },
        req,
      });
      res.status(403).json({
        error: 'Accès refusé : vous ne disposez pas de l’autorisation nécessaire.',
      });
      return;
    }
    next();
  };
}
