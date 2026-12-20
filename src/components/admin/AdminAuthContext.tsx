import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { User } from 'firebase/auth';
import {
  checkIsAuthorizedFirebaseAdmin,
  clearAdminAuthCache,
  describeAdminAuthRequirement,
  firebaseAdminEmailSignIn,
  initAdminAuthListener,
  isAllowedAdminLoginEmail,
  isAuthorizedAdminUser,
  PUBLIC_EDITORIAL_EMAIL,
  refreshAdminEmailVerificationStatus,
  resendAdminVerificationEmail,
  sendAdminPasswordReset,
  toGoogleSessionUser,
  UNAUTHORIZED_ADMIN_EMAIL_MESSAGE,
  waitForFirebaseAuthReady,
  workspaceLogOut,
} from '../../lib/firebase.ts';

export interface UnifiedAdminSession {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  firebaseUser: User;
}

export interface AdminAuthContextValue {
  /** Current Firebase Auth user (may be non-null even if not authorized for admin). */
  user: User | null;
  /** Verified authorized Firebase Admin user for all Firestore/Storage operations. */
  firebaseUser: User | null;
  /** True once Firebase Auth session restoration and authorization check complete. */
  authReady: boolean;
  /** True ONLY when an authenticated, email-verified admin account is active. */
  isAuthenticated: boolean;
  /** Alias matching isAuthenticated for existing admin CMS views. */
  isAuthorizedAdmin: boolean;
  /** Alias kept for compatibility across existing admin CMS views. */
  hasGoogleAdmin: boolean;
  /** True when a Firebase user is signed in but is not authorized (wrong or unverified email). */
  isAccessDenied: boolean;
  /** Active Firebase admin UID when authorized. */
  adminUid: string | null;
  /** Unified display session used across admin chrome. */
  activeSession: UnifiedAdminSession | null;
  /** Current authentication error message, if any. */
  authError: string;
  /** True while email/password sign-in is in progress. */
  signingIn: boolean;
  /** True while password reset email request is in progress. */
  resettingPassword: boolean;
  /** Native Firebase Email/Password sign-in (single admin account only). */
  signInWithEmail: (email: string, password: string) => Promise<User | null>;
  /** Sends a password reset link via Firebase Auth without leaking account existence. */
  requestPasswordReset: (email: string) => Promise<void>;
  /** Sends a verification email for the exact authorized Admin account. */
  resendVerificationEmail: () => Promise<boolean>;
  /** Reloads the Firebase user and checks whether email verification is complete. */
  refreshVerificationStatus: () => Promise<boolean>;
  /** Signs out the current Firebase Auth session completely. */
  logout: () => Promise<void>;
  /** Re-checks Firebase Auth readiness and returns current Firebase user. */
  ensureAuthReady: () => Promise<User | null>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);

  const mountedRef = useRef(true);
  const authSeqRef = useRef(0);

  const evaluateUserAuthorization = useCallback(async (user: User | null) => {
    const seq = ++authSeqRef.current;
    if (!user) {
      clearAdminAuthCache();
      if (!mountedRef.current || seq !== authSeqRef.current) return false;
      setCurrentUser(null);
      setIsAuthorizedAdmin(false);
      setAuthReady(true);
      return false;
    }

    const allowed = await checkIsAuthorizedFirebaseAdmin(user);
    if (!mountedRef.current || seq !== authSeqRef.current) return allowed;
    setCurrentUser(user);
    setIsAuthorizedAdmin(allowed);
    setAuthReady(true);
    return allowed;
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const unsub = initAdminAuthListener(
      (user) => {
        if (!mountedRef.current) return;
        void evaluateUserAuthorization(user);
      },
      (errMessage) => {
        if (!mountedRef.current) return;
        setAuthError(errMessage);
        setAuthReady(true);
      },
    );

    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [evaluateUserAuthorization]);

  const firebaseUser = isAuthorizedAdmin ? currentUser : null;
  const isAccessDenied = Boolean(currentUser) && !isAuthorizedAdmin;

  const activeSession: UnifiedAdminSession | null = useMemo(() => {
    if (!isAuthorizedAdmin || !currentUser) return null;
    const g = toGoogleSessionUser(currentUser);
    return {
      uid: g.uid,
      displayName: currentUser.displayName || 'Managing Editor',
      email: PUBLIC_EDITORIAL_EMAIL,
      photoURL: g.photoURL,
      firebaseUser: currentUser,
    };
  }, [isAuthorizedAdmin, currentUser]);

  const adminUid = activeSession?.uid || null;

  const ensureAuthReady = useCallback(async () => {
    const readyUser = await waitForFirebaseAuthReady();
    if (mountedRef.current) {
      await evaluateUserAuthorization(readyUser);
    }
    return readyUser;
  }, [evaluateUserAuthorization]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<User | null> => {
      const normalizedEmail = email.trim().toLowerCase();
      if (!isAllowedAdminLoginEmail(normalizedEmail)) {
        setAuthError(UNAUTHORIZED_ADMIN_EMAIL_MESSAGE);
        return null;
      }
      setSigningIn(true);
      setAuthError('');
      try {
        const user = await firebaseAdminEmailSignIn(normalizedEmail, password);
        clearAdminAuthCache();
        const allowed = await evaluateUserAuthorization(user);
        if (!allowed || !isAuthorizedAdminUser(user)) {
          const detail = describeAdminAuthRequirement(user);
          setAuthError(
            detail?.message ||
              'Access Denied. You do not have permission to access the Admin Dashboard.',
          );
          return null;
        }
        return user;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to sign in. Please verify your email and password.';
        setAuthError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        if (mountedRef.current) setSigningIn(false);
      }
    },
    [evaluateUserAuthorization],
  );

  const resendVerificationEmail = useCallback(async (): Promise<boolean> => {
    return resendAdminVerificationEmail(currentUser);
  }, [currentUser]);

  const refreshVerificationStatus = useCallback(async (): Promise<boolean> => {
    if (!currentUser) return false;
    const allowed = await refreshAdminEmailVerificationStatus(currentUser);
    await evaluateUserAuthorization(currentUser);
    return allowed;
  }, [currentUser, evaluateUserAuthorization]);

  const requestPasswordReset = useCallback(async (email: string): Promise<void> => {
    setResettingPassword(true);
    setAuthError('');
    try {
      await sendAdminPasswordReset(email);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to send password reset email.';
      setAuthError(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      if (mountedRef.current) setResettingPassword(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError('');
    await workspaceLogOut();
    if (!mountedRef.current) return;
    setCurrentUser(null);
    setIsAuthorizedAdmin(false);
  }, []);

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      user: currentUser,
      firebaseUser,
      authReady,
      isAuthenticated: isAuthorizedAdmin,
      isAuthorizedAdmin,
      hasGoogleAdmin: isAuthorizedAdmin,
      isAccessDenied,
      adminUid,
      activeSession,
      authError,
      signingIn,
      resettingPassword,
      signInWithEmail,
      requestPasswordReset,
      resendVerificationEmail,
      refreshVerificationStatus,
      logout,
      ensureAuthReady,
      clearAuthError,
      setAuthError,
    }),
    [
      currentUser,
      firebaseUser,
      authReady,
      isAuthorizedAdmin,
      isAccessDenied,
      adminUid,
      activeSession,
      authError,
      signingIn,
      resettingPassword,
      signInWithEmail,
      requestPasswordReset,
      resendVerificationEmail,
      refreshVerificationStatus,
      logout,
      ensureAuthReady,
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
