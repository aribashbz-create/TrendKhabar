import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  fetchWithAdminSession,
  setCachedAdminSessionActive,
} from '../../lib/adminSessionClient.ts';
import { PUBLIC_EDITORIAL_EMAIL } from '../../lib/sharedUtils.ts';

export interface CloudflareAdminUser {
  id: string;
  uid: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  provider: 'cloudflare-admin';
  isAdmin: true;
  expiresAt?: string;
}

export interface UnifiedAdminSession {
  uid: string;
  username: string;
  displayName: string;
  email: string;
  photoURL: string | null;
}

export interface AdminAuthContextValue {
  /** Current server-verified Cloudflare admin session user. */
  user: CloudflareAdminUser | null;
  /** Back-compat alias kept null because Firebase login is disabled. */
  firebaseUser: null;
  /** True once initial server check (/api/admin/auth/session) finishes. */
  authReady: boolean;
  /** True when Cloudflare admin credentials and session secret are configured. */
  configured: boolean;
  /** True ONLY when the server verifies a valid tk_admin_session cookie. */
  isAuthenticated: boolean;
  /** Alias matching isAuthenticated for existing admin CMS views. */
  isAuthorizedAdmin: boolean;
  /** Alias kept for compatibility across existing admin CMS views. */
  hasGoogleAdmin: boolean;
  /** Always false in the dedicated Cloudflare admin auth flow. */
  isAccessDenied: boolean;
  /** Active Cloudflare admin identifier when authorized. */
  adminUid: string | null;
  /** Unified display session used across admin chrome. */
  activeSession: UnifiedAdminSession | null;
  /** Current authentication error message, if any. */
  authError: string;
  /** True while admin username/password login is submitting. */
  signingIn: boolean;
  /** Authenticates against POST /api/admin/auth/login with credentials. */
  signInWithPassword: (username: string, password: string) => Promise<boolean>;
  /** Clears only the Cloudflare admin session cookie (never touches user Google auth). */
  logout: () => Promise<void>;
  /** Re-validates the HttpOnly admin session cookie against the server. */
  ensureAuthReady: () => Promise<CloudflareAdminUser | null>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

interface SessionApiPayload {
  authenticated?: boolean;
  configured?: boolean;
  error?: string;
  admin?: {
    uid?: string;
    username?: string;
    displayName?: string;
    role?: string;
    expiresAt?: string;
  };
}

function mapPayloadToAdminUser(payload: SessionApiPayload): CloudflareAdminUser | null {
  if (!payload.authenticated || !payload.admin || payload.admin.role !== 'admin') {
    return null;
  }
  const username = String(payload.admin.username || 'admin').trim();
  const uid = String(payload.admin.uid || `cf-admin:${username}`).trim();
  return {
    id: uid,
    uid,
    username,
    email: PUBLIC_EDITORIAL_EMAIL,
    displayName: String(payload.admin.displayName || 'TrendKhabar Admin').trim(),
    avatarUrl: null,
    provider: 'cloudflare-admin',
    isAdmin: true,
    expiresAt: payload.admin.expiresAt,
  };
}

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CloudflareAdminUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const checkSession = useCallback(async (): Promise<CloudflareAdminUser | null> => {
    try {
      const res = await fetchWithAdminSession('/api/admin/auth/session', {
        method: 'GET',
      });
      const payload = (await res.json().catch(() => ({}))) as SessionApiPayload;

      if (res.status === 503 || payload.configured === false) {
        setConfigured(false);
        setUser(null);
        setCachedAdminSessionActive(false);
        return null;
      }

      setConfigured(true);
      if (!res.ok) {
        setUser(null);
        setCachedAdminSessionActive(false);
        return null;
      }

      const verified = mapPayloadToAdminUser(payload);
      setUser(verified);
      setCachedAdminSessionActive(Boolean(verified));
      return verified;
    } catch {
      setUser(null);
      setCachedAdminSessionActive(false);
      return null;
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  const signInWithPassword = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setSigningIn(true);
      setAuthError('');
      try {
        const res = await fetchWithAdminSession('/api/admin/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim(),
            password,
          }),
        });
        const payload = (await res.json().catch(() => ({}))) as SessionApiPayload & {
          ok?: boolean;
        };

        if (res.status === 503 || payload.configured === false) {
          setConfigured(false);
          setUser(null);
          setCachedAdminSessionActive(false);
          setAuthError(
            payload.error ||
              'Admin authentication is not configured yet. Please set the Cloudflare admin secrets.',
          );
          return false;
        }

        if (!res.ok || !payload.authenticated) {
          setUser(null);
          setCachedAdminSessionActive(false);
          setAuthError(
            payload.error || 'Invalid admin username or password.',
          );
          return false;
        }

        const verified = mapPayloadToAdminUser(payload);
        if (!verified) {
          setUser(null);
          setCachedAdminSessionActive(false);
          setAuthError('Unable to verify admin session.');
          return false;
        }

        setConfigured(true);
        setUser(verified);
        setCachedAdminSessionActive(true);
        setAuthReady(true);
        return true;
      } catch {
        setUser(null);
        setCachedAdminSessionActive(false);
        setAuthError('Unable to reach the admin authentication server. Please try again.');
        return false;
      } finally {
        setSigningIn(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await fetchWithAdminSession('/api/admin/auth/logout', {
        method: 'POST',
      });
    } catch {
      // Clear local admin UI state even if network request fails.
    } finally {
      setUser(null);
      setCachedAdminSessionActive(false);
      setAuthError('');
    }
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError('');
  }, []);

  const isAuthorizedAdmin = Boolean(user && user.isAdmin);

  const activeSession: UnifiedAdminSession | null = useMemo(() => {
    if (!isAuthorizedAdmin || !user) return null;
    return {
      uid: user.uid,
      username: user.username,
      displayName: user.displayName,
      email: PUBLIC_EDITORIAL_EMAIL,
      photoURL: null,
    };
  }, [isAuthorizedAdmin, user]);

  const adminUid = activeSession?.uid || null;

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      user,
      firebaseUser: null,
      authReady,
      configured,
      isAuthenticated: isAuthorizedAdmin,
      isAuthorizedAdmin,
      hasGoogleAdmin: isAuthorizedAdmin,
      isAccessDenied: false,
      adminUid,
      activeSession,
      authError,
      signingIn,
      signInWithPassword,
      logout,
      ensureAuthReady: checkSession,
      clearAuthError,
      setAuthError,
    }),
    [
      user,
      authReady,
      configured,
      isAuthorizedAdmin,
      adminUid,
      activeSession,
      authError,
      signingIn,
      signInWithPassword,
      logout,
      checkSession,
      clearAuthError,
    ],
  );

  return (
    <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
  );
}

export function useAdminAuth(): AdminAuthContextValue {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside <AdminAuthProvider>.');
  }
  return ctx;
}
