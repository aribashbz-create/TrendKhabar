import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const FIRESTORE_DATABASE_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-themeridiandispa-39acd049-b5b5-415e-a0da-84b0ea9e4b33';

export const AUTHORIZED_ADMIN_UID = 'UlaUKtUV2NRvu2FxtdvG8rjCXGB3' as const;
export const AUTHORIZED_ADMIN_EMAIL = 'admin@trendkhabar.com' as const;
export const UNAUTHORIZED_ADMIN_EMAIL_MESSAGE =
  'This email address is not authorized to access the Admin Panel.';

export function isAllowedAdminLoginEmail(email: string): boolean {
  return email.trim().toLowerCase() === AUTHORIZED_ADMIN_EMAIL;
}

export const PUBLIC_EDITORIAL_EMAIL = 'Admin@trendkhabar.com';

export function sanitizePublicEmail(email?: string | null): string {
  if (!email) return PUBLIC_EDITORIAL_EMAIL;
  const trimmed = email.trim();
  if (trimmed.toLowerCase() === 'admin@trendkhabar.com') {
    return PUBLIC_EDITORIAL_EMAIL;
  }
  return trimmed;
}

function createFirestoreInstance(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  if (typeof window !== 'undefined') {
    try {
      // Avoids WebChannel streaming hangs behind proxies/preview iframes that
      // buffer responses indefinitely and trigger 10s offline timeouts.
      return initializeFirestore(
        firebaseApp,
        {
          experimentalForceLongPolling: true,
          experimentalLongPollingOptions: { timeoutSeconds: 10 },
        },
        databaseId,
      );
    } catch {
      return getFirestore(firebaseApp, databaseId);
    }
  }
  return getFirestore(firebaseApp, databaseId);
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = createFirestoreInstance(app, FIRESTORE_DATABASE_ID);
export const auth = getAuth(app);
export const storage = getStorage(app);

const persistenceReady: Promise<void> =
  typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch(() => undefined)
    : Promise.resolve();

function buildGoogleProvider(options?: {
  forceSelectAccount?: boolean;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  if (options?.forceSelectAccount) {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

export const basicGoogleAuthProvider = buildGoogleProvider();

export async function waitForFirebaseAuthReady(): Promise<User | null> {
  await persistenceReady;
  const authWithReady = auth as typeof auth & { authStateReady?: () => Promise<void> };
  if (typeof authWithReady.authStateReady === 'function') {
    await authWithReady.authStateReady();
  }
  return auth.currentUser;
}

export class FirebaseAdminAuthError extends Error {
  readonly code: 'auth-required' | 'email-unverified' | 'unauthorized-account';
  readonly signedInEmail: string | null;

  constructor(
    message: string,
    code: 'auth-required' | 'email-unverified' | 'unauthorized-account',
    signedInEmail: string | null = null,
  ) {
    super(message);
    this.name = 'FirebaseAdminAuthError';
    this.code = code;
    this.signedInEmail = signedInEmail;
  }
}

export function describeAdminAuthRequirement(user: User | null): {
  message: string;
  code: 'auth-required' | 'email-unverified' | 'unauthorized-account';
  signedInEmail: string | null;
} | null {
  if (!user) {
    return {
      code: 'auth-required',
      signedInEmail: null,
      message: 'Your admin session has expired. Please sign in again to continue.',
    };
  }
  const email = (user.email || '').trim();
  const normalized = email.toLowerCase();
  if (
    user.isAnonymous ||
    user.uid !== AUTHORIZED_ADMIN_UID ||
    normalized !== AUTHORIZED_ADMIN_EMAIL
  ) {
    return {
      code: 'unauthorized-account',
      signedInEmail: email || null,
      message: 'Access Denied. You do not have permission to perform admin actions.',
    };
  }
  if (!user.emailVerified) {
    return {
      code: 'email-unverified',
      signedInEmail: email || null,
      message: 'Access Denied. Please verify your email address before accessing the Admin Panel.',
    };
  }
  return null;
}

export function formatFirestoreAdminError(error: unknown): {
  message: string;
} {
  if (error instanceof FirebaseAdminAuthError) {
    return { message: error.message };
  }
  const raw = error instanceof Error ? error.message : String(error || '');
  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        path?: string | null;
      };
      const baseErr = parsed.error || 'Missing or insufficient permissions.';
      if (baseErr.toLowerCase().includes('permission')) {
        return {
          message: 'Access Denied. Please ensure you are signed in with a verified admin account.',
        };
      }
      return {
        message: `Firestore error${parsed.path ? ` (${parsed.path})` : ''}: ${baseErr}`,
      };
    } catch {
      // Fall through to plain message
    }
  }
  return {
    message: raw || 'Operation failed. Please check your connection and try again.',
  };
}

// Validate Firestore connection on initial startup
async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let isSigningIn = false;
let redirectResolutionPromise: Promise<{
  user: User | null;
  error: string | null;
}> | null = null;

export interface GoogleSessionUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
}

export function toGoogleSessionUser(user: User): GoogleSessionUser {
  const email = (user.email || '').trim();
  const displayName =
    (user.displayName || email.split('@')[0] || 'Reader').trim() || 'Reader';
  return {
    uid: user.uid,
    email,
    displayName,
    photoURL: user.photoURL || null,
    emailVerified: Boolean(user.emailVerified),
    isAdmin: isAuthorizedAdminUser(user),
  };
}

export function formatGoogleAuthError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const hostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this domain';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In popup was closed before completing. Please try again.';
    case 'auth/cancelled-popup-request':
      return 'A Google Sign-In window is already open. Please complete or close it and try again.';
    case 'auth/popup-blocked':
      return 'Browser blocked the Google Sign-In popup. Please allow popups for this site or try again.';
    case 'auth/unauthorized-domain':
      return `Domain "${hostname}" is not authorized for Google Sign-In in Firebase.`;
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Authentication for this project.';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Google Sign-In popup is not supported in this browser environment. Redirecting instead.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In. Check your connection and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider.';
    case 'auth/user-disabled':
      return 'This Google account has been disabled in Firebase Authentication.';
    default: {
      if (error instanceof Error && error.message) {
        return error.message.replace(/^Firebase:\s*/i, '');
      }
      return 'Google Sign-In failed or was cancelled. Please try again.';
    }
  }
}

export function isAuthorizedAdminUser(user: User | null): boolean {
  if (!user || user.isAnonymous) return false;
  const userEmail = (user.email || '').trim().toLowerCase();
  return (
    user.uid === AUTHORIZED_ADMIN_UID &&
    Boolean(user.emailVerified) &&
    userEmail === AUTHORIZED_ADMIN_EMAIL
  );
}

const adminUidCheckCache = new Map<string, boolean>();
const adminUidInFlight = new Map<string, Promise<boolean>>();

export function clearAdminAuthCache(): void {
  adminUidCheckCache.clear();
  adminUidInFlight.clear();
}

export function isCachedAuthorizedAdminUid(uid?: string | null): boolean {
  if (!uid || uid !== AUTHORIZED_ADMIN_UID) return false;
  return adminUidCheckCache.get(uid) === true;
}

/**
 * Strict single-admin authorization check matching firestore.rules `isAdmin()`:
 * Requires a non-anonymous Firebase user with exact UID AUTHORIZED_ADMIN_UID,
 * exact email AUTHORIZED_ADMIN_EMAIL, and emailVerified === true.
 */
export async function checkIsAuthorizedFirebaseAdmin(user: User | null): Promise<boolean> {
  if (!user) return false;
  const allowed = isAuthorizedAdminUser(user);
  adminUidCheckCache.set(user.uid, allowed);
  return allowed;
}

export function formatEmailPasswordAuthError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/network-request-failed':
      return 'Network error while signing in. Please check your connection and try again.';
    default:
      return 'Unable to sign in. Please verify your email and password.';
  }
}

export async function firebaseAdminEmailSignIn(
  email: string,
  password: string,
): Promise<User> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!isAllowedAdminLoginEmail(normalizedEmail)) {
    throw new Error(UNAUTHORIZED_ADMIN_EMAIL_MESSAGE);
  }
  await persistenceReady;
  try {
    isSigningIn = true;
    const result = await signInWithEmailAndPassword(auth, normalizedEmail, password);
    return result.user;
  } catch (err) {
    throw new Error(formatEmailPasswordAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

/**
 * Sends an email-verification link only for the single configured Admin account.
 * Returns true when an email was sent, or false if the account is already verified.
 */
export async function resendAdminVerificationEmail(user: User | null): Promise<boolean> {
  const email = (user?.email || '').trim().toLowerCase();
  if (
    !user ||
    user.isAnonymous ||
    user.uid !== AUTHORIZED_ADMIN_UID ||
    email !== AUTHORIZED_ADMIN_EMAIL
  ) {
    throw new FirebaseAdminAuthError(
      'Only the authorized Admin account can request email verification.',
      'unauthorized-account',
      user?.email || null,
    );
  }

  await user.reload();
  if (user.emailVerified) return false;

  try {
    await sendEmailVerification(user);
    return true;
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/too-many-requests') {
      throw new Error('A verification email was recently requested. Please wait before trying again.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error while sending the verification email. Please try again.');
    }
    throw new Error('Unable to send the verification email. Check your connection and try again.');
  }
}

/**
 * Reloads the Firebase user and refreshes the ID token after the verification link
 * has been opened. Returns true only when the exact configured Admin is verified.
 */
export async function refreshAdminEmailVerificationStatus(user: User | null): Promise<boolean> {
  const email = (user?.email || '').trim().toLowerCase();
  if (
    !user ||
    user.isAnonymous ||
    user.uid !== AUTHORIZED_ADMIN_UID ||
    email !== AUTHORIZED_ADMIN_EMAIL
  ) {
    return false;
  }

  await user.reload();
  await user.getIdToken(true);
  return isAuthorizedAdminUser(user);
}

export async function sendAdminPasswordReset(email: string): Promise<void> {
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  // Avoid leaking whether any arbitrary email exists or is authorized, and never call Firebase for other emails.
  if (!isAllowedAdminLoginEmail(trimmed)) {
    return;
  }
  await persistenceReady;
  try {
    await sendPasswordResetEmail(auth, trimmed);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/too-many-requests') {
      throw new Error('Too many reset requests. Please wait a few minutes and try again.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error. Please check your connection and try again.');
    }
  }
}

export function initAdminAuthListener(
  onUserChange: (user: User | null) => void,
  onAuthError?: (message: string) => void,
) {
  let active = true;
  let unsubscribe: (() => void) | null = null;

  void persistenceReady
    .then(() => {
      if (!active) return;
      unsubscribe = onAuthStateChanged(
        auth,
        (user: User | null) => {
          if (!active) return;
          onUserChange(user);
        },
        (err) => {
          if (!active) return;
          onAuthError?.(err instanceof Error ? err.message : 'Unable to check authentication session.');
        },
      );
    })
    .catch((err) => {
      if (!active) return;
      onAuthError?.(err instanceof Error ? err.message : 'Unable to initialize authentication.');
    });

  return () => {
    active = false;
    unsubscribe?.();
  };
}

export function resolveGoogleRedirectSignIn(): Promise<{
  user: User | null;
  error: string | null;
}> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ user: null, error: null });
  }
  if (!redirectResolutionPromise) {
    redirectResolutionPromise = (async () => {
      await persistenceReady;
      try {
        const result = await getRedirectResult(auth);
        if (!result) {
          return { user: null, error: null };
        }
        try {
          await ensureUserWorkspaceProfile(result.user);
        } catch {
          // Non-fatal profile sync error
        }
        return {
          user: result.user,
          error: null,
        };
      } catch (err) {
        return {
          user: null,
          error: formatGoogleAuthError(err),
        };
      }
    })();
  }
  return redirectResolutionPromise;
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User) => void,
  onAuthSignedOut?: () => void,
  onAuthError?: (message: string) => void,
) {
  let active = true;
  let unsubscribe: (() => void) | null = null;

  void resolveGoogleRedirectSignIn().then((redirectState) => {
    if (!active) return;
    if (redirectState.error) {
      onAuthError?.(redirectState.error);
    }
    unsubscribe = onAuthStateChanged(auth, (user: User | null) => {
      if (!active) return;
      if (user) {
        if (!isSigningIn) {
          void ensureUserWorkspaceProfile(user).catch(() => undefined);
        }
        onAuthSuccess?.(user);
      } else {
        onAuthSignedOut?.();
      }
    });
  });

  return () => {
    active = false;
    unsubscribe?.();
  };
}

async function signInWithGoogleProvider(provider: GoogleAuthProvider): Promise<{
  user: User;
} | null> {
  await persistenceReady;
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    try {
      await ensureUserWorkspaceProfile(result.user);
    } catch {
      // Non-fatal profile sync error should not prevent login
    }
    return { user: result.user };
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try {
        await signInWithRedirect(auth, provider);
        return null;
      } catch (redirectErr) {
        throw new Error(formatGoogleAuthError(redirectErr));
      }
    }
    throw new Error(formatGoogleAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export async function googleFirebaseSignIn(options?: {
  forceSelectAccount?: boolean;
}): Promise<{
  user: User;
} | null> {
  await waitForFirebaseAuthReady();
  if (
    !options?.forceSelectAccount &&
    auth.currentUser &&
    isAuthorizedAdminUser(auth.currentUser)
  ) {
    return { user: auth.currentUser };
  }
  const provider = options?.forceSelectAccount
    ? buildGoogleProvider({ forceSelectAccount: true })
    : basicGoogleAuthProvider;
  const res = await signInWithGoogleProvider(provider);
  if (!res) return null;
  return { user: res.user };
}

export async function workspaceLogOut(): Promise<void> {
  clearAdminAuthCache();
  await signOut(auth);
}

// Schema constants synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  idMaxLength: 128,
  slugPattern: /^[a-z0-9-]+$/,
  postSlugMaxLength: 128,
  taxonomySlugMaxLength: 80,
  emailMaxLength: 254,
  displayNameMaxLength: 120,
  titleMaxLength: 240,
  excerptMaxLength: 600,
  contentMaxLength: 100000,
  urlMaxLength: 1000,
  altMaxLength: 300,
  categoryNameMaxLength: 80,
  tagNameMaxLength: 80,
  maxTagsPerPost: 10,
  seoTitleMaxLength: 160,
  seoDescMaxLength: 320,
  inquirySubjectMaxLength: 200,
  inquiryMessageMaxLength: 5000,
  ga4IdMaxLength: 40,
  gscTagMaxLength: 300,
  gscSiteUrlMaxLength: 240,
  geoLabelMaxLength: 80,
  countryCodeMaxLength: 8,
  pathMaxLength: 240,
} as const;

export interface SavedBookmarkRecord {
  id: string;
  ownerId: string;
  articleSlug: string;
  articleTitle: string;
  categoryName: string;
  createdAtMs: number;
}

export function toTimestampMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function ensureUserWorkspaceProfile(user: User): Promise<void> {
  const uid = user.uid;
  if (!BLUEPRINT_LIMITS.idPattern.test(uid) || uid.length > BLUEPRINT_LIMITS.idMaxLength) {
    throw new Error('Invalid user identifier format.');
  }
  const email = (user.email || '').trim().slice(0, BLUEPRINT_LIMITS.emailMaxLength);
  if (email.length < 3) {
    throw new Error('A verified Google account email is required.');
  }
  const displayName =
    (user.displayName || email.split('@')[0] || 'Reader')
      .trim()
      .slice(0, BLUEPRINT_LIMITS.displayNameMaxLength) || 'Reader';

  const profilePath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, profilePath);
    }
    return;
  }

  const existing = snap.data() as { email?: string; displayName?: string };
  if (existing.email !== email || existing.displayName !== displayName) {
    try {
      await updateDoc(ref, {
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }
  }
}

export async function fetchSavedBookmarks(uid: string): Promise<SavedBookmarkRecord[]> {
  const path = `users/${uid}/bookmarks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'bookmarks'),
      where('ownerId', '==', uid),
      limit(50),
    );
    const snapshot = await getDocs(q);
    const items: SavedBookmarkRecord[] = snapshot.docs.map((d) => {
      const data = d.data() as {
        ownerId: string;
        articleSlug: string;
        articleTitle: string;
        categoryName: string;
        createdAt?: unknown;
      };
      return {
        id: d.id,
        ownerId: data.ownerId,
        articleSlug: data.articleSlug,
        articleTitle: data.articleTitle,
        categoryName: data.categoryName,
        createdAtMs: toTimestampMs(data.createdAt),
      };
    });
    return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveArticleBookmark(
  uid: string,
  input: {
    articleSlug: string;
    articleTitle: string;
    categoryName: string;
  },
): Promise<string> {
  const normalizedSlug = input.articleSlug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, BLUEPRINT_LIMITS.postSlugMaxLength);

  if (!normalizedSlug || !BLUEPRINT_LIMITS.slugPattern.test(normalizedSlug)) {
    throw new Error('Invalid article slug for bookmark.');
  }

  const bookmarkId = normalizedSlug.slice(0, BLUEPRINT_LIMITS.idMaxLength);
  const articleTitle =
    input.articleTitle.trim().slice(0, BLUEPRINT_LIMITS.titleMaxLength) || 'Untitled';
  const categoryName =
    input.categoryName.trim().slice(0, BLUEPRINT_LIMITS.categoryNameMaxLength) || 'News';
  const path = `users/${uid}/bookmarks/${bookmarkId}`;

  try {
    await setDoc(doc(db, 'users', uid, 'bookmarks', bookmarkId), {
      ownerId: uid,
      articleSlug: normalizedSlug,
      articleTitle,
      categoryName,
      createdAt: serverTimestamp(),
    });
    return bookmarkId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSavedBookmark(uid: string, bookmarkId: string): Promise<void> {
  const path = `users/${uid}/bookmarks/${bookmarkId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'bookmarks', bookmarkId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
