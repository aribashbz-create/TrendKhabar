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
  fetchAdminAuthStatus,
  fetchSecretAuthSession,
  getAdminDashboardLoggedOutFlag,
  loginWithSecretCredentials,
  logoutSecretSession,
  resolveAdminSessionState,
  setAdminDashboardLoggedOutFlag,
  setupPreviewAdminCredentials,
  type AdminAuthStatus,
  type AdminAuthStep,
  type SecretAuthUser,
  type UnifiedAdminSession,
} from '../../lib/adminAuth.ts';
import {
  checkIsAuthorizedFirebaseAdmin,
  clearAdminAuthCache,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleDrivePickerSignIn,
  googleFirebaseSignIn,
  initWorkspaceAuth,
  PUBLIC_EDITORIAL_EMAIL,
  toGoogleSessionUser,
  waitForFirebaseAuthReady,
  workspaceLogOut,
} from '../../lib/firebase.ts';
import { setSecretAdminSessionActive } from '../../lib/newsStore.ts';

export interface AdminAuthContextValue {
  /** Current Firebase Auth user (may be non-null even if not an authorized admin). */
  user: User | null;
  /** Authorized Firebase Google backend user used for all Firestore/Storage operations. */
  firebaseUser: User | null;
  /** Verified Cloudflare/server username+password admin access session user. */
  secretUser: SecretAuthUser | null;
  /** True once either a valid admin session resolves OR both auth checks settle. */
  authReady: boolean;
  /** Exact current step of the independent OR login flow. */
  authStep: AdminAuthStep;
  /** True when EITHER authorized Firebase Google session OR Cloudflare admin cookie is valid (and not explicitly logged out). */
  isAuthenticated: boolean;
  /** True when the Firebase Google backend session passes Firestore's isAdmin() authorization. */
  isAuthorizedAdmin: boolean;
  /** Alias for clarity across existing admin views (tracks Firebase backend session). */
  hasGoogleAdmin: boolean;
  /** True when the Cloudflare/server HTTP-only HMAC admin access cookie is valid. */
  hasSecretAdmin: boolean;
  /** True when an unauthorized Google account is signed in on /admin (preserved without auto sign-out). */
  isUnauthorizedGoogleBlocked: boolean;
  /** Active Firebase admin UID when Google backend session is valid. */
  adminUid: string | null;
  /** Unified display session used across admin chrome. */
  activeSession: UnifiedAdminSession | null;
  /** Server secret credential configuration status. */
  authStatus: AdminAuthStatus;
  /** Current authentication error message, if any. */
  authError: string;
  /** True while Google sign-in popup/redirect is in progress. */
  signingIn: boolean;
  /** True while Cloudflare username/password login is in progress. */
  credentialSigningIn: boolean;
  /** True when the admin explicitly signed out of the Admin Dashboard UI. */
  dashboardLoggedOut: boolean;
  /** Explicit Google Sign-In for Firebase backend auth (no Drive/Gmail scopes). */
  connectGoogle: (options?: { forceSelectAccount?: boolean }) => Promise<User | null>;
  /** Explicit Cloudflare/server username & password login (sets HTTP-only HMAC cookie only). */
  loginWithCredentials: (
    username: string,
    password: string,
    options?: { setupMode?: boolean },
  ) => Promise<SecretAuthUser>;
  /** Explicit Google Drive OAuth flow used strictly by the optional Google Drive Picker. */
  connectDrivePicker: () => Promise<{ user: User; accessToken: string } | null>;
  /** Current in-memory Drive access token (optional, null after full reload). */
  getDriveAccessToken: () => string | null;
  /** Clears only the in-memory Drive token without touching Firebase Auth. */
  clearDriveAccessToken: () => void;
  /** Explicit Google disconnect; NEVER discards the Cloudflare admin cookie. */
  disconnectGoogle: () => Promise<void>;
  /** Explicit admin logout; clears the Cloudflare admin access cookie ONLY (preserves Google Firebase session unless signOutFirebase is explicitly true). */
  logout: (options?: { signOutFirebase?: boolean }) => Promise<void>;
  /** Clears the explicit logged-out flag when either session is already valid so the Dashboard opens immediately. */
  resumeDashboardSession: () => void;
  /** Re-checks Firebase Auth readiness and returns current Firebase user (never treats loading as null). */
  ensureAuthReady: () => Promise<User | null>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
  refreshAuthStatus: () => Promise<AdminAuthStatus>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [authCheckDone, setAuthCheckDone] = useState(false);
  const [secretReady, setSecretReady] = useState(false);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  const [secretUser, setSecretUser] = useState<SecretAuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus>({
    envConfigured: false,
    needsSetup: false,
  });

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

    void Promise.all([fetchAdminAuthStatus(), fetchSecretAuthSession()])
      .then(([status, sessionUser]) => {
        if (!mountedRef.current) return;
        setAuthStatus(status);
        setSecretAdminSessionActive(Boolean(sessionUser));
        setSecretUser(sessionUser);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setSecretAdminSessionActive(false);
        setSecretUser(null);
      })
      .finally(() => {
        if (mountedRef.current) setSecretReady(true);
      });

    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, [evaluateUserAuthorization]);

  const hasGoogleAdmin = isAuthorizedAdmin;
  const firebaseUser = hasGoogleAdmin ? currentUser : null;
  const hasSecretAdmin = Boolean(secretUser);
  // Symmetric OR readiness: open immediately when EITHER valid session is confirmed
  // (and not explicitly logged out), without blocking on the other login provider.
  const authReady =
    (secretReady && hasSecretAdmin && !dashboardLoggedOut) ||
    (firebaseReady && authCheckDone && hasGoogleAdmin && !dashboardLoggedOut) ||
    (firebaseReady && authCheckDone && secretReady);

  useEffect(() => {
    setSecretAdminSessionActive(hasSecretAdmin);
  }, [hasSecretAdmin]);

  const { isAdminAuthenticated, isUnauthorizedGoogleBlocked, authStep } = useMemo(
    () =>
      resolveAdminSessionState({
        hasAuthorizedGoogleAdmin: hasGoogleAdmin,
        hasFirebaseUser: Boolean(currentUser),
        hasSecretAdmin,
        dashboardLoggedOut,
      }),
    [hasGoogleAdmin, currentUser, hasSecretAdmin, dashboardLoggedOut],
  );

  const activeSession: UnifiedAdminSession | null = useMemo(() => {
    if (hasGoogleAdmin && currentUser) {
      const g = toGoogleSessionUser(currentUser);
      return {
        uid: g.uid,
        displayName: secretUser?.displayName || g.displayName,
        email: PUBLIC_EDITORIAL_EMAIL,
        username: secretUser?.username,
        photoURL: g.photoURL,
        provider: 'google',
        firebaseUser: currentUser,
      };
    }
    if (secretUser) {
      return {
        uid: secretUser.uid,
        displayName: secretUser.displayName,
        email: secretUser.email,
        username: secretUser.username,
        photoURL: secretUser.photoURL,
        provider: 'secret-env',
        firebaseUser: null,
      };
    }
    return null;
  }, [hasGoogleAdmin, currentUser, secretUser]);

  const adminUid = activeSession?.uid || null;

  const refreshAuthStatus = useCallback(async () => {
    const nextStatus = await fetchAdminAuthStatus().catch(() => authStatus);
    if (mountedRef.current) setAuthStatus(nextStatus);
    return nextStatus;
  }, [authStatus]);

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
        // Either login grants access independently — clear logged-out flag immediately.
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

  const loginWithCredentials = useCallback(
    async (
      username: string,
      password: string,
      options?: { setupMode?: boolean },
    ): Promise<SecretAuthUser> => {
      setCredentialSigningIn(true);
      setAuthError('');
      try {
        const nextUser = options?.setupMode
          ? await setupPreviewAdminCredentials(username, password)
          : await loginWithSecretCredentials(username, password);
        // Never touch Firebase Google Auth here — both sessions remain independent.
        setSecretAdminSessionActive(true);
        setSecretUser(nextUser);
        setAdminDashboardLoggedOutFlag(false);
        setDashboardLoggedOut(false);
        void fetchAdminAuthStatus()
          .then((status) => {
            if (mountedRef.current) setAuthStatus(status);
          })
          .catch(() => undefined);
        return nextUser;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Incorrect username or password.';
        setAuthError(msg);
        throw err instanceof Error ? err : new Error(msg);
      } finally {
        if (mountedRef.current) setCredentialSigningIn(false);
      }
    },
    [],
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
      // Do NOT discard the Cloudflare admin cookie when explicitly disconnecting Google.
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to disconnect Google account.';
      setAuthError(msg);
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      if (mountedRef.current) setSigningIn(false);
    }
  }, []);

  const logout = useCallback(async (options?: { signOutFirebase?: boolean }) => {
    setAdminDashboardLoggedOutFlag(true);
    setDashboardLoggedOut(true);
    setSecretAdminSessionActive(false);
    setSecretUser(null);
    setAuthError('');
    await logoutSecretSession();
    // Preserve the persistent Firebase Google session by default on admin logout.
    if (options?.signOutFirebase) {
      await workspaceLogOut().catch(() => undefined);
      setCurrentUser(null);
      setIsAuthorizedAdmin(false);
    }
    void fetchAdminAuthStatus()
      .then((status) => {
        if (mountedRef.current) setAuthStatus(status);
      })
      .catch(() => undefined);
  }, []);

  const resumeDashboardSession = useCallback(() => {
    setAdminDashboardLoggedOutFlag(false);
    setDashboardLoggedOut(false);
    setAuthError('');
  }, []);

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const value = useMemo<AdminAuthContextValue>(
    () => ({
      user: currentUser,
      firebaseUser,
      secretUser,
      authReady,
      authStep,
      isAuthenticated: isAdminAuthenticated,
      isAuthorizedAdmin,
      hasGoogleAdmin,
      hasSecretAdmin,
      isUnauthorizedGoogleBlocked,
      adminUid,
      activeSession,
      authStatus,
      authError,
      signingIn,
      credentialSigningIn,
      dashboardLoggedOut,
      connectGoogle,
      loginWithCredentials,
      connectDrivePicker,
      getDriveAccessToken: getWorkspaceAccessToken,
      clearDriveAccessToken: clearWorkspaceAccessToken,
      disconnectGoogle,
      logout,
      resumeDashboardSession,
      ensureAuthReady,
      clearAuthError,
      setAuthError,
      refreshAuthStatus,
    }),
    [
      currentUser,
      firebaseUser,
      secretUser,
      authReady,
      authStep,
      isAdminAuthenticated,
      isAuthorizedAdmin,
      hasGoogleAdmin,
      hasSecretAdmin,
      isUnauthorizedGoogleBlocked,
      adminUid,
      activeSession,
      authStatus,
      authError,
      signingIn,
      credentialSigningIn,
      dashboardLoggedOut,
      connectGoogle,
      loginWithCredentials,
      connectDrivePicker,
      disconnectGoogle,
      logout,
      resumeDashboardSession,
      ensureAuthReady,
      clearAuthError,
      refreshAuthStatus,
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
