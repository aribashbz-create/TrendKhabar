import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';
import { PUBLIC_EDITORIAL_EMAIL } from '../../lib/sharedUtils.ts';
import {
  useSupabaseAuth,
  type AuthenticatedSupabaseUser,
} from '../../lib/supabaseAuthClient.tsx';

export interface UnifiedAdminSession {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
}

export interface AdminAuthContextValue {
  /** Current verified Supabase Google user (may be non-admin). */
  user: AuthenticatedSupabaseUser | null;
  /** Back-compat alias kept null because Firebase login is disabled. */
  firebaseUser: null;
  /** True once Supabase Auth session restoration and server verification complete. */
  authReady: boolean;
  /** True when Supabase URL and Anon Key are configured in runtime env. */
  configured: boolean;
  /** True ONLY when a server-verified Google admin account is active. */
  isAuthenticated: boolean;
  /** Alias matching isAuthenticated for existing admin CMS views. */
  isAuthorizedAdmin: boolean;
  /** Alias kept for compatibility across existing admin CMS views. */
  hasGoogleAdmin: boolean;
  /** True when a Google user is signed in but is not authorized as admin. */
  isAccessDenied: boolean;
  /** Active Supabase admin user ID when authorized. */
  adminUid: string | null;
  /** Unified display session used across admin chrome. */
  activeSession: UnifiedAdminSession | null;
  /** Current authentication error message, if any. */
  authError: string;
  /** True while Google OAuth sign-in is in progress. */
  signingIn: boolean;
  /** Starts Supabase Google OAuth login (only supported method). */
  signInWithGoogle: () => Promise<boolean>;
  /** Signs out the current Supabase Auth session completely. */
  logout: () => Promise<void>;
  /** Refreshes the verified server profile and returns active user. */
  ensureAuthReady: () => Promise<AuthenticatedSupabaseUser | null>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const {
    configured,
    loading,
    user,
    authError,
    signingIn,
    signInWithGoogle: supabaseSignInWithGoogle,
    signOut,
    refreshProfile,
    clearAuthError,
    setAuthError,
  } = useSupabaseAuth();

  const authReady = !loading;
  const isAuthorizedAdmin = Boolean(user && user.isAdmin);
  const isAccessDenied = Boolean(user && !user.isAdmin);

  const activeSession: UnifiedAdminSession | null = useMemo(() => {
    if (!isAuthorizedAdmin || !user) return null;
    return {
      uid: user.id,
      displayName: user.displayName || 'Managing Editor',
      email: PUBLIC_EDITORIAL_EMAIL,
      photoURL: user.avatarUrl,
    };
  }, [isAuthorizedAdmin, user]);

  const adminUid = activeSession?.uid || null;

  const signInWithGoogle = useCallback(async () => {
    return supabaseSignInWithGoogle('/admin');
  }, [supabaseSignInWithGoogle]);

  const ensureAuthReady = useCallback(async () => {
    return refreshProfile();
  }, [refreshProfile]);

  const logout = useCallback(async () => {
    await signOut();
  }, [signOut]);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      user,
      firebaseUser: null,
      authReady,
      configured,
      isAuthenticated: isAuthorizedAdmin,
      isAuthorizedAdmin,
      hasGoogleAdmin: isAuthorizedAdmin,
      isAccessDenied,
      adminUid,
      activeSession,
      authError,
      signingIn,
      signInWithGoogle,
      logout,
      ensureAuthReady,
      clearAuthError,
      setAuthError,
    }),
    [
      user,
      authReady,
      configured,
      isAuthorizedAdmin,
      isAccessDenied,
      adminUid,
      activeSession,
      authError,
      signingIn,
      signInWithGoogle,
      logout,
      ensureAuthReady,
      clearAuthError,
      setAuthError,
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
