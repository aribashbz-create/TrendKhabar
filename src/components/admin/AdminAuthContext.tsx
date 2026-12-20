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
  getAdminDashboardLoggedOutFlag,
  logoutSecretSession,
  resolveAdminSessionState,
  setAdminDashboardLoggedOutFlag,
  type UnifiedAdminSession,
} from '../../lib/adminAuth.ts';
import {
  checkIsAuthorizedFirebaseAdmin,
  clearAdminAuthCache,
  clearWorkspaceAccessToken,
  firebaseEmailPasswordSignIn,
  getFirebaseAuthProviderKind,
  getWorkspaceAccessToken,
  googleDrivePickerSignIn,
  googleFirebaseSignIn,
  initWorkspaceAuth,
  PUBLIC_EDITORIAL_EMAIL,
  toGoogleSessionUser,
  waitForFirebaseAuthReady,
  workspaceLogOut,
} from '../../lib/firebase.ts';

export interface AdminAuthContextValue {
  /** Current Firebase Auth user (may be non-null even if not an authorized admin). */
  user: User | null;
  /** Authorized Firebase admin user (Google Sign-In OR Email/Password). */
  firebaseUser: User | null;
  /** True only after Firebase persistence restoration and admin authorization check finish. */
  authReady: boolean;
  /** True when an authorized Firebase admin is signed in and has not logged out of the dashboard. */
  isAuthenticated: boolean;
  /** True when the current Firebase user passes `isAdmin()` (allowlisted verified email OR `/admins/{uid}`). */
  isAuthorizedAdmin: boolean;
  /** Compatibility alias across existing admin views — true for ANY authorized Firebase admin (Google or Email/Password). */
  hasGoogleAdmin: boolean;
  /** Sign-in provider for the active authorized Firebase admin session. */
  authProvider: 'google' | 'password' | null;
  /** True when a non-admin Firebase account is signed in on /admin (preserved without auto sign-out). */
  isUnauthorizedGoogleBlocked: boolean;
  /** Active Firebase admin UID. */
  adminUid: string | null;
  /** Unified display session used across admin chrome. */
  activeSession: UnifiedAdminSession | null;
  /** Current authentication error message, if any. */
  authError: string;
  /** True while Google sign-in popup/redirect is in progress. */
  signingIn: boolean;
  /** True while Firebase Email/Password sign-in is in progress. */
  credentialSigningIn: boolean;
  /** True when the admin explicitly signed out of the dashboard UI. */
  dashboardLoggedOut: boolean;
  /** Explicit Google Sign-In for Admin Firebase Auth (no Drive/Gmail scopes). */
  connectGoogle: (options?: { forceSelectAccount?: boolean }) => Promise<User | null>;
  /** Explicit Firebase Email/Password sign-in (Spark plan native auth — no custom tokens or Admin SDK). */
  loginWithEmailPassword: (email: string, password: string) => Promise<User | null>;
  /** Explicit Google Drive OAuth flow used strictly by the optional Google Drive Picker. */
  connectDrivePicker: () => Promise<{ user: User; accessToken: string } | null>;
  /** Current in-memory Drive access token (optional, null after full reload). */
  getDriveAccessToken: () => string | null;
  /** Clears only the in-memory Drive token without touching Firebase Auth. */
  clearDriveAccessToken: () => void;
  /** Explicit Firebase Auth sign-out (disconnects Google or Email/Password session). */
  disconnectGoogle: () => Promise<void>;
  /** Explicit logout; clears dashboard flag, Drive token, Firebase Auth session, and any legacy cookie. */
  logout: (options?: { signOutFirebase?: boolean }) => Promise<void>;
  /** Re-checks Firebase Auth readiness and returns current Firebase user (never treats loading as null). */
  ensureAuthReady: () => Promise<User | null>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [authCheckDone, setAuthCheckDone] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [credentialSigningIn, setCredentialSigningIn] = useState(false);
  const [dashboardLoggedOut, setDashboardLoggedOut] = useState(() =>
    getAdminDashboardLoggedOutFlag(),
  );

  const mountedRef = useRef(true);
  const authSeqRef = useRef(0);

  const evaluateUserAuthorization = useCallback(async (user: User | null) => {
    const seq = ++authSeqRef.current;
    if (!user) {
      clearAdminAuthCache();
      if (!mountedRef.current || seq !== authSeqRef.current) return false;
      setCurrentUser(null);
      setIsAuthorizedAdmin(false);
      setFirebaseReady(true);
      setAuthCheckDone(true);
      return false;
    }

    // Keep loading state gated until admin authorization finishes.
    if (mountedRef.current) {
      setCurrentUser(user);
      setFirebaseReady(true);
    }
    const allowed = await checkIsAuthorizedFirebaseAdmin(user);
    if (!mountedRef.current || seq !== authSeqRef.current) return allowed;
    setIsAuthorizedAdmin(allowed);
    setAuthCheckDone(true);
    return allowed;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const unsub = initWorkspaceAuth(
      (user) => {
        if (!mountedRef.current) return;
        // Preserve unrelated/reader Firebase sessions instead of silently signing them out.
        void evaluateUserAuthorization(user);
      },
      () => {
        if (!mountedRef.current) return;
        void evaluateUserAuthorization(null);
      },
      (errMessage) => {
        if (!mountedRef.current) return;
        setAuthError(errMessage);
      },
    );

    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [evaluateUserAuthorization]);

  const authReady = firebaseReady && authCheckDone;
  const firebaseUser = isAuthorizedAdmin ? currentUser : null;
  const authProvider = isAuthorizedAdmin ? getFirebaseAuthProviderKind(currentUser) : null;

  const { isAdminAuthenticated, isUnauthorizedGoogleBlocked } = useMemo(
    () =>
      resolveAdminSessionState({
        hasAuthorizedGoogleAdmin: isAuthorizedAdmin,
        hasFirebaseUser: Boolean(currentUser),
        dashboardLoggedOut,
      }),
    [isAuthorizedAdmin, currentUser, dashboardLoggedOut],
  );

  const activeSession: UnifiedAdminSession | null = useMemo(() => {
    if (!isAuthorizedAdmin || !currentUser) return null;
    const g = toGoogleSessionUser(currentUser);
    return {
      uid: g.uid,
      displayName: g.displayName,
      email: PUBLIC_EDITORIAL_EMAIL,
      photoURL: g.photoURL,
      provider: getFirebaseAuthProviderKind(currentUser) || 'password',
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

  const connectGoogle = useCallback(
    async (options?: { forceSelectAccount?: boolean }): Promise<User | null> => {
      setSigningIn(true);
      setAuthError('');
      try {
        const res = await googleFirebaseSignIn(options);
        if (!res?.user) return null;
        clearAdminAuthCache();
        const allowed = await evaluateUserAuthorization(res.user);
        if (!allowed) {
          const msg =
            'This Google account is not authorized to access the Admin Panel. Your session was not cleared; choose an authorized admin account to continue.';
          setAuthError(msg);
          return null;
        }
        setAdminDashboardLoggedOutFlag(false);
        setDashboardLoggedOut(false);
        return res.user;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Google Sign-In failed or was cancelled.';
        setAuthError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        if (mountedRef.current) setSigningIn(false);
      }
    },
    [evaluateUserAuthorization],
  );

  const loginWithEmailPassword = useCallback(
    async (email: string, password: string): Promise<User | null> => {
      setCredentialSigningIn(true);
      setAuthError('');
      try {
        const { user } = await firebaseEmailPasswordSignIn(email, password);
        const allowed = await evaluateUserAuthorization(user);
        if (!allowed) {
          const msg = user.emailVerified
            ? 'This account is signed in, but is not authorized as an Admin. Add this user UID to the Firestore admins collection (or use an allowlisted verified admin email).'
            : 'This account email is not verified and has no admins/{uid} record in Firestore. Verify the email in Firebase Authentication or provision an admins/{uid} document in Firestore Console.';
          setAuthError(msg);
          return null;
        }
        setAdminDashboardLoggedOutFlag(false);
        setDashboardLoggedOut(false);
        return user;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Incorrect email address or password.';
        setAuthError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        if (mountedRef.current) setCredentialSigningIn(false);
      }
    },
    [evaluateUserAuthorization],
  );

  const connectDrivePicker = useCallback(async () => {
    setAuthError('');
    return googleDrivePickerSignIn();
  }, []);

  const disconnectGoogle = useCallback(async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await workspaceLogOut();
      setCurrentUser(null);
      setIsAuthorizedAdmin(false);
      setAdminDashboardLoggedOutFlag(true);
      setDashboardLoggedOut(true);
      void logoutSecretSession();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to sign out right now.';
      setAuthError(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      if (mountedRef.current) setSigningIn(false);
    }
  }, []);

  const logout = useCallback(async (options?: { signOutFirebase?: boolean }) => {
    setAdminDashboardLoggedOutFlag(true);
    setDashboardLoggedOut(true);
    setAuthError('');
    const shouldSignOut = options?.signOutFirebase !== false;
    if (shouldSignOut) {
      await workspaceLogOut().catch(() => undefined);
      setCurrentUser(null);
      setIsAuthorizedAdmin(false);
    }
    // Best-effort clear of any legacy HMAC session cookie without relying on it.
    void logoutSecretSession();
  }, []);

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      user: currentUser,
      firebaseUser,
      authReady,
      isAuthenticated: isAdminAuthenticated,
      isAuthorizedAdmin,
      hasGoogleAdmin: isAuthorizedAdmin,
      authProvider,
      isUnauthorizedGoogleBlocked,
      adminUid,
      activeSession,
      authError,
      signingIn,
      credentialSigningIn,
      dashboardLoggedOut,
      connectGoogle,
      loginWithEmailPassword,
      connectDrivePicker,
      getDriveAccessToken: getWorkspaceAccessToken,
      clearDriveAccessToken: clearWorkspaceAccessToken,
      disconnectGoogle,
      logout,
      ensureAuthReady,
      clearAuthError,
      setAuthError,
    }),
    [
      currentUser,
      firebaseUser,
      authReady,
      isAdminAuthenticated,
      isAuthorizedAdmin,
      authProvider,
      isUnauthorizedGoogleBlocked,
      adminUid,
      activeSession,
      authError,
      signingIn,
      credentialSigningIn,
      dashboardLoggedOut,
      connectGoogle,
      loginWithEmailPassword,
      connectDrivePicker,
      disconnectGoogle,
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
