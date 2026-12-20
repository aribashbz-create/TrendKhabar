import type { User } from 'firebase/auth';

export interface SecretAuthUser {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  provider: 'secret-env';
}

export interface AdminAuthStatus {
  envConfigured: boolean;
  needsSetup: boolean;
}

export interface UnifiedAdminSession {
  uid: string;
  displayName: string;
  email: string;
  username?: string;
  photoURL: string | null;
  provider: 'google' | 'secret-env';
  firebaseUser: User | null;
}

export type AdminAuthStep =
  | 'connect-google'
  | 'unauthorized-google'
  | 'admin-password'
  | 'authenticated';

export const ADMIN_DASHBOARD_LOGGED_OUT_KEY = 'tk_admin_dashboard_logged_out';

let inMemoryLoggedOutFlag = false;

export function getAdminDashboardLoggedOutFlag(storage?: {
  getItem: (key: string) => string | null;
} | null): boolean {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (store) {
      return store.getItem(ADMIN_DASHBOARD_LOGGED_OUT_KEY) === '1';
    }
  } catch {
    // Fall back to in-memory flag if storage is unavailable
  }
  return inMemoryLoggedOutFlag;
}

export function setAdminDashboardLoggedOutFlag(
  loggedOut: boolean,
  storage?: {
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
  } | null,
): void {
  inMemoryLoggedOutFlag = loggedOut;
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!store) return;
    if (loggedOut) {
      store.setItem(ADMIN_DASHBOARD_LOGGED_OUT_KEY, '1');
    } else {
      store.removeItem(ADMIN_DASHBOARD_LOGGED_OUT_KEY);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function resolveAdminSessionState(input: {
  hasAuthorizedGoogleAdmin: boolean;
  hasFirebaseUser: boolean;
  hasSecretAdmin: boolean;
  dashboardLoggedOut: boolean;
}): {
  isAdminAuthenticated: boolean;
  isUnauthorizedGoogleBlocked: boolean;
  authStep: AdminAuthStep;
} {
  // OR authentication: either an authorized Google Firebase session OR a valid
  // server-verified admin session cookie immediately grants Admin Dashboard access.
  if ((input.hasAuthorizedGoogleAdmin || input.hasSecretAdmin) && !input.dashboardLoggedOut) {
    return {
      isAdminAuthenticated: true,
      isUnauthorizedGoogleBlocked: false,
      authStep: 'authenticated',
    };
  }
  const isUnauthorizedGoogleBlocked =
    input.hasFirebaseUser &&
    !input.hasAuthorizedGoogleAdmin &&
    !input.hasSecretAdmin &&
    !input.dashboardLoggedOut;
  if (isUnauthorizedGoogleBlocked) {
    return {
      isAdminAuthenticated: false,
      isUnauthorizedGoogleBlocked: true,
      authStep: 'unauthorized-google',
    };
  }
  return {
    isAdminAuthenticated: false,
    isUnauthorizedGoogleBlocked: false,
    authStep: input.hasAuthorizedGoogleAdmin ? 'admin-password' : 'connect-google',
  };
}

const AUTH_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
};

async function parseAuthJson<T>(res: Response): Promise<T & { error?: string }> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    throw new Error('Unexpected response from authentication server.');
  }
}

export async function fetchAdminAuthStatus(): Promise<AdminAuthStatus> {
  const res = await fetch('/api/auth/status', {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
  if (!res.ok) {
    return { envConfigured: false, needsSetup: false };
  }
  const data = await parseAuthJson<AdminAuthStatus>(res);
  return {
    envConfigured: Boolean(data.envConfigured),
    needsSetup: Boolean(data.needsSetup),
  };
}

export async function fetchSecretAuthSession(): Promise<SecretAuthUser | null> {
  const res = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
  if (!res.ok) return null;
  const data = await parseAuthJson<{ authenticated?: boolean; user?: SecretAuthUser | null }>(res);
  if (!data.authenticated || !data.user) return null;
  return data.user;
}

export async function loginWithSecretCredentials(
  username: string,
  password: string,
): Promise<SecretAuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: AUTH_HEADERS,
    body: JSON.stringify({ username, password }),
  });
  const data = await parseAuthJson<{ authenticated?: boolean; user?: SecretAuthUser }>(res);
  if (!res.ok || !data.authenticated || !data.user) {
    throw new Error(data.error || 'Invalid username or password.');
  }
  return data.user;
}

export async function setupPreviewAdminCredentials(
  username: string,
  password: string,
): Promise<SecretAuthUser> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    credentials: 'include',
    headers: AUTH_HEADERS,
    body: JSON.stringify({ username, password }),
  });
  const data = await parseAuthJson<{ authenticated?: boolean; user?: SecretAuthUser }>(res);
  if (!res.ok || !data.authenticated || !data.user) {
    throw new Error(data.error || 'Unable to configure preview credentials.');
  }
  return data.user;
}

export async function logoutSecretSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: AUTH_HEADERS,
    });
  } catch {
    // Best-effort server cookie clear
  }
}
