import { signInWithCustomToken, signOut, type User } from 'firebase/auth';
import { auth, isAuthorizedAdminUser } from './firebase.ts';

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
  const data = await parseAuthJson<{
    authenticated?: boolean;
    firebaseCustomToken?: string;
    user?: SecretAuthUser;
  }>(res);
  if (!res.ok || !data.authenticated || !data.user || !data.firebaseCustomToken) {
    throw new Error(data.error || 'Invalid username or password.');
  }
  try {
    const credential = await signInWithCustomToken(auth, data.firebaseCustomToken);
    if (!isAuthorizedAdminUser(credential.user)) throw new Error('Admin authorization was not granted.');
    return { ...data.user, uid: credential.user.uid };
  } catch (error) {
    await signOut(auth).catch(() => undefined);
    await logoutSecretSession();
    throw new Error(error instanceof Error ? error.message : 'Unable to establish the administrator session.');
  }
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
