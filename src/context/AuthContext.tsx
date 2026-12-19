import React, { createContext, useCallback, useContext, useState } from 'react';
import { apiFetch, setSessionToken } from '../lib/api';
import { auth, signInWithGoogle, signOutFirebase } from '../lib/firebase';
import type { AppRuntimeConfig, AuthUser } from '../types/app';

const DEFAULT_CONFIG: AppRuntimeConfig = {
  currencyCode: 'XOF',
  currencySymbol: 'FCFA',
  timezone: 'Africa/Lome',
  inactivityLockMinutes: 15,
  restaurantName: 'RESTAURANT ROUGE',
  restaurantLocation: 'Agoenyive, après l’échangeur en face de la station YATT & CO',
  restaurantPhone: '91962061',
};

interface AuthContextValue {
  user: AuthUser | null;
  config: AppRuntimeConfig;
  requiresInitialAdminClaim: boolean;
  isLoadingSession: boolean;
  bootstrapError: string | null;
  hasPermission: (code: string) => boolean;
  checkInitialSession: () => Promise<void>;
  refreshSession: () => Promise<void>;
  loginWithCredentials: (identifier: string, password: string) => Promise<void>;
  claimInitialAdmin: (payload: {
    fullName: string;
    username: string;
    email: string;
    password: string;
  }) => Promise<void>;
  loginWithGoogleAccount: () => Promise<void>;
  lockSession: () => Promise<void>;
  unlockSession: (password?: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [config, setConfig] = useState<AppRuntimeConfig>(DEFAULT_CONFIG);
  const [requiresInitialAdminClaim, setRequiresInitialAdminClaim] = useState(false);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);

  const checkInitialSession = useCallback(async () => {
    setIsLoadingSession(true);
    setBootstrapError(null);
    try {
      if (navigator.onLine) {
        try {
          const status = await apiFetch<{
            requiresInitialAdminClaim: boolean;
            currencyCode: string;
            currencySymbol: string;
            timezone: string;
            inactivityLockMinutes: number;
          }>('/api/auth/bootstrap-status', {}, false);
          setRequiresInitialAdminClaim(status.requiresInitialAdminClaim);
          setConfig((prev) => ({
            ...prev,
            currencyCode: status.currencyCode,
            currencySymbol: status.currencySymbol,
            timezone: status.timezone,
            inactivityLockMinutes: status.inactivityLockMinutes,
          }));
        } catch (err) {
          console.warn('Bootstrap status unreachable:', err);
          setBootstrapError('Serveur momentanément indisponible. Mode hors ligne prêt.');
        }

        // Check if Firebase already holds a valid signed-in user session
        await auth.authStateReady();
        if (auth.currentUser) {
          try {
            const me = await apiFetch<{ user: AuthUser; config: AppRuntimeConfig }>('/api/auth/me');
            setUser(me.user);
            setConfig(me.config);
            setRequiresInitialAdminClaim(false);
          } catch {
            await signOutFirebase().catch(() => {});
            setUser(null);
          }
        }
      }
    } finally {
      setIsLoadingSession(false);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const me = await apiFetch<{ user: AuthUser; config: AppRuntimeConfig }>('/api/auth/me');
      setUser(me.user);
      setConfig(me.config);
    } catch {
      setSessionToken(null);
      setUser(null);
    }
  }, []);

  const loginWithCredentials = useCallback(async (identifier: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      },
      false,
    );
    setSessionToken(res.token);
    setUser(res.user);
    setRequiresInitialAdminClaim(false);
    try {
      const me = await apiFetch<{ user: AuthUser; config: AppRuntimeConfig }>('/api/auth/me');
      setUser(me.user);
      setConfig(me.config);
    } catch {
      // Keep initial login user response
    }
  }, []);

  const claimInitialAdmin = useCallback(
    async (payload: { fullName: string; username: string; email: string; password: string }) => {
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/claim-admin',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        false,
      );
      setSessionToken(res.token);
      setUser(res.user);
      setRequiresInitialAdminClaim(false);
    },
    [],
  );

  const loginWithGoogleAccount = useCallback(async () => {
    setSessionToken(null);
    await signInWithGoogle();
    try {
      const me = await apiFetch<{ user: AuthUser; config: AppRuntimeConfig }>('/api/auth/me');
      setUser(me.user);
      setConfig(me.config);
      setRequiresInitialAdminClaim(false);
    } catch (err) {
      await signOutFirebase().catch(() => {});
      throw err;
    }
  }, []);

  const lockSession = useCallback(async () => {
    if (!user || user.isLocked) return;
    setUser((prev) => (prev ? { ...prev, isLocked: true } : null));
    try {
      await apiFetch('/api/auth/session/lock', { method: 'POST' });
    } catch {
      // Local lock remains enforced even offline
    }
  }, [user]);

  const unlockSession = useCallback(
    async (password?: string) => {
      if (!user) return;
      if (user.authProvider === 'firebase') {
        await signInWithGoogle();
        const me = await apiFetch<{ user: AuthUser; config: AppRuntimeConfig }>('/api/auth/me');
        setUser({ ...me.user, isLocked: false });
        setConfig(me.config);
        return;
      }
      await apiFetch('/api/auth/session/unlock', {
        method: 'POST',
        body: JSON.stringify({ password: password ?? '' }),
      });
      setUser((prev) => (prev ? { ...prev, isLocked: false } : null));
    },
    [user],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Continue clearing client state cleanly
    }
    setSessionToken(null);
    await signOutFirebase().catch(() => {});
    setUser(null);
  }, []);

  const hasPermission = useCallback(
    (code: string) => Boolean(user && user.permissions.includes(code)),
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        config,
        requiresInitialAdminClaim,
        isLoadingSession,
        bootstrapError,
        hasPermission,
        checkInitialSession,
        refreshSession,
        loginWithCredentials,
        claimInitialAdmin,
        loginWithGoogleAccount,
        lockSession,
        unlockSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth doit être utilisé dans un AuthProvider.');
  }
  return ctx;
}
