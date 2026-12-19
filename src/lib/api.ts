import { auth } from './firebase';
import { getOrCreateDeviceId } from './db-local';

// In-memory session token for custom password authentication (never stored in localStorage/sessionStorage)
let inMemorySessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  inMemorySessionToken = token;
}

export function getSessionToken(): string | null {
  return inMemorySessionToken;
}

export class ApiError extends Error {
  status: number;
  isOffline: boolean;
  constructor(message: string, status: number, isOffline = false) {
    super(message);
    this.status = status;
    this.isOffline = isOffline;
  }
}

export async function resolveBearerToken(): Promise<string | null> {
  if (inMemorySessionToken) {
    return inMemorySessionToken;
  }
  try {
    await auth.authStateReady();
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    return null;
  }
  return null;
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  requiresAuth = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Attach persistent non-secret device identifier for multi-device audit & sync tracing
  try {
    const deviceId = await getOrCreateDeviceId();
    if (!headers.has('X-Device-Id')) {
      headers.set('X-Device-Id', deviceId);
    }
  } catch {
    // Non-fatal
  }

  if (requiresAuth) {
    const token = await resolveBearerToken();
    if (!token) {
      throw new ApiError('Session non active. Veuillez vous connecter.', 401);
    }
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Connexion réseau indisponible. L’application bascule en mode hors ligne.',
      0,
      true,
    );
  }

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!response.ok) {
    const errMsg =
      typeof data['error'] === 'string'
        ? data['error']
        : `Erreur serveur (${response.status}).`;
    throw new ApiError(errMsg, response.status);
  }

  return data as T;
}
