import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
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
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const FIRESTORE_DATABASE_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-themeridiandispa-39acd049-b5b5-415e-a0da-84b0ea9e4b33';

export const AUTHORIZED_ADMIN_EMAILS = [
  'aribashbz@gmail.com',
  'admin@trendkhabar.com',
] as const;

export const PUBLIC_EDITORIAL_EMAIL = 'Admin@trendkhabar.com';

// Backward compatibility alias for any modules importing AUTHORIZED_ADMIN_EMAIL
export const AUTHORIZED_ADMIN_EMAIL = PUBLIC_EDITORIAL_EMAIL;

export function sanitizePublicEmail(email?: string | null): string {
  if (!email) return PUBLIC_EDITORIAL_EMAIL;
  const trimmed = email.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower === 'aribashbz@gmail.com' ||
    lower.includes('aribashbz') ||
    lower === 'admin@trendkhabar.com'
  ) {
    return PUBLIC_EDITORIAL_EMAIL;
  }
  return trimmed;
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, FIRESTORE_DATABASE_ID);
export const auth = getAuth(app);

const persistenceReady: Promise<void> =
  typeof window !== 'undefined'
    ? setPersistence(auth, browserLocalPersistence).catch(() => undefined)
    : Promise.resolve();

export const SCOPES = [
  // Only the scopes used by the current optional integrations (Gmail contact & Drive Picker).
  'https://www.googleapis.com/auth/gmail.send',
  // Picker-selected files can be accessed through the per-file scope.
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const basicGoogleAuthProvider = new GoogleAuthProvider();
basicGoogleAuthProvider.addScope('email');
basicGoogleAuthProvider.addScope('profile');
basicGoogleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('email');
googleAuthProvider.addScope('profile');
SCOPES.forEach((scope) => googleAuthProvider.addScope(scope));
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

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
      message:
        'You are signed in with Admin Username & Password only. To save settings to Cloud Firestore on the Starter Tier, click "Connect Google" and sign in with an authorized admin email (aribashbz@gmail.com or admin@trendkhabar.com).',
    };
  }
  const email = (user.email || '').trim();
  const normalized = email.toLowerCase();
  if (!user.emailVerified) {
    return {
      code: 'email-unverified',
      signedInEmail: email || null,
      message: `Your Google account (${email || 'unknown'}) does not have a verified email address. Cloud Firestore requires a verified authorized admin email (aribashbz@gmail.com or admin@trendkhabar.com).`,
    };
  }
  if (!(AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(normalized)) {
    return {
      code: 'unauthorized-account',
      signedInEmail: email || null,
      message: `Signed into Google as ${email || 'an unauthorized account'}, which is not permitted by Firestore Security Rules. Switch to aribashbz@gmail.com or admin@trendkhabar.com.`,
    };
  }
  return null;
}

export function formatFirestoreAdminError(error: unknown): {
  message: string;
  needsGoogleAuth: boolean;
} {
  if (error instanceof FirebaseAdminAuthError) {
    return { message: error.message, needsGoogleAuth: true };
  }
  const raw = error instanceof Error ? error.message : String(error || '');
  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: string;
        path?: string | null;
        authInfo?: { email?: string | null; emailVerified?: boolean | null };
      };
      const baseErr = parsed.error || 'Missing or insufficient permissions.';
      const email = parsed.authInfo?.email;
      if (baseErr.toLowerCase().includes('permission')) {
        if (!email) {
          return {
            needsGoogleAuth: true,
            message:
              'Cloud Firestore rejected this write (no Firebase Google session). Connect an authorized admin Google account (aribashbz@gmail.com or admin@trendkhabar.com) and try again.',
          };
        }
        return {
          needsGoogleAuth: true,
          message: `Cloud Firestore rejected this write for ${email}${parsed.authInfo?.emailVerified === false ? ' (email not verified)' : ''}. Ensure you are signed in with aribashbz@gmail.com or admin@trendkhabar.com.`,
        };
      }
      return {
        needsGoogleAuth: false,
        message: `Firestore error${parsed.path ? ` (${parsed.path})` : ''}: ${baseErr}`,
      };
    } catch {
      // Fall through to plain message
    }
  }
  return {
    needsGoogleAuth: false,
    message: raw || 'Operation failed. Please check your connection and try again.',
  };
}

// Validate Firestore connection on initial startup
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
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

// In-memory Workspace OAuth token caching (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let redirectResolutionPromise: Promise<{
  user: User | null;
  accessToken: string | null;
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
      return `Domain "${hostname}" is not authorized for Google Sign-In in Firebase. Add it under Firebase Authentication → Settings → Authorized domains, or sign in with Username & Password.`;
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
  if (!user) return false;
  const userEmail = (user.email || '').trim().toLowerCase();
  return (
    Boolean(user.emailVerified) &&
    (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(userEmail)
  );
}

export function resolveGoogleRedirectSignIn(): Promise<{
  user: User | null;
  accessToken: string | null;
  error: string | null;
}> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ user: null, accessToken: null, error: null });
  }
  if (!redirectResolutionPromise) {
    redirectResolutionPromise = (async () => {
      await persistenceReady;
      try {
        const result = await getRedirectResult(auth);
        if (!result) {
          return { user: null, accessToken: null, error: null };
        }
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (credential?.accessToken) {
          cachedAccessToken = credential.accessToken;
        }
        try {
          await ensureUserWorkspaceProfile(result.user);
        } catch {
          // Non-fatal profile sync error
        }
        return {
          user: result.user,
          accessToken: cachedAccessToken,
          error: null,
        };
      } catch (err) {
        return {
          user: null,
          accessToken: null,
          error: formatGoogleAuthError(err),
        };
      }
    })();
  }
  return redirectResolutionPromise;
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string | null) => void,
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
        onAuthSuccess?.(user, cachedAccessToken);
      } else {
        cachedAccessToken = null;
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
  accessToken: string;
} | null> {
  await persistenceReady;
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    try {
      await ensureUserWorkspaceProfile(result.user);
    } catch {
      // Non-fatal profile sync error should not prevent login
    }
    return { user: result.user, accessToken: credential?.accessToken || '' };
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
  const res = await signInWithGoogleProvider(basicGoogleAuthProvider);
  if (!res) return null;
  return { user: res.user };
}

export async function googleWorkspaceSignIn(): Promise<{
  user: User;
  accessToken: string;
} | null> {
  return signInWithGoogleProvider(googleAuthProvider);
}

export function getWorkspaceAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearWorkspaceAccessToken() {
  cachedAccessToken = null;
}

export async function workspaceLogOut(): Promise<void> {
  cachedAccessToken = null;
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
