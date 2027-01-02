import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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

export const AUTHORIZED_ADMIN_UID = '7FQlZKTEnKUhwy4xnqveyflAJx32' as const;
export const AUTHORIZED_ADMIN_EMAIL = 'aribashbz@gmail.com' as const;
export const UNAUTHORIZED_ADMIN_EMAIL_MESSAGE =
  'This email address is not authorized to access the Admin Panel.';

export function isAllowedAdminLoginEmail(email: string): boolean {
  return email.trim().toLowerCase() === AUTHORIZED_ADMIN_EMAIL;
}

export const PUBLIC_EDITORIAL_EMAIL = 'admin@trendkhabar.com';

export function sanitizePublicEmail(email?: string | null): string {
  if (!email) return PUBLIC_EDITORIAL_EMAIL;
  const trimmed = email.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'aribashbz@gmail.com' || lower === 'admin@trendkhabar.com') {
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

// Startup connection probe removed to avoid burning a Firestore read unit on every page load.
// Actual data queries surface offline/quota errors directly with cached fallbacks.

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
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const technicalMessage =
    error instanceof Error ? error.message : String(error || 'Unknown Firestore error');
  const isQuotaExceeded = /quota(?:\s+limit)?\s+exceeded|resource[_ -]?exhausted/i.test(technicalMessage);
  const publicMessage = isQuotaExceeded
    ? 'Firestore daily quota has been reached. Wait for the daily reset, or upgrade this Google AI Studio database to pay-as-you-go in Firebase Console.'
    : technicalMessage || 'Firestore operation failed. Please try again.';

  // Keep useful diagnostics for developers without exposing the signed-in
  // administrator's UID, email, or provider details in the thrown UI error.
  const errInfo: FirestoreErrorInfo = {
    error: publicMessage,
    operationType,
    path,
  };
  console.error('Firestore Error:', { ...errInfo, technicalMessage });
  throw new Error(publicMessage);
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

// Legacy Firebase interactive sign-in flows have been removed.
// Public user login uses Supabase Google OAuth (/login, /auth/supabase-callback).
// Admin login uses Cloudflare Pages username/password sessions (/admin/login).
export async function workspaceLogOut(): Promise<void> {
  clearAdminAuthCache();
  clearUserProfileCacheForTesting();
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
  maxTagsPerPost: 15,
  authorBioMaxLength: 400,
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

const ensuredUserProfileKeys = new Map<string, string>();
const inFlightUserProfiles = new Map<string, Promise<void>>();

export function clearUserProfileCacheForTesting(): void {
  ensuredUserProfileKeys.clear();
  inFlightUserProfiles.clear();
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

  const profileKey = `${email}|${displayName}`;
  if (ensuredUserProfileKeys.get(uid) === profileKey) {
    return;
  }

  const pending = inFlightUserProfiles.get(uid);
  if (pending) {
    return pending;
  }

  const promise = (async () => {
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
      ensuredUserProfileKeys.set(uid, profileKey);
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
    ensuredUserProfileKeys.set(uid, profileKey);
  })().finally(() => {
    if (inFlightUserProfiles.get(uid) === promise) {
      inFlightUserProfiles.delete(uid);
    }
  });

  inFlightUserProfiles.set(uid, promise);
  return promise;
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
