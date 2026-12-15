import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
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

export const SCOPES = [
  // Gmail scopes (Contact form & admin notifications)
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.addons.current.action.compose',
  'https://www.googleapis.com/auth/gmail.addons.current.message.action',
  'https://www.googleapis.com/auth/gmail.addons.current.message.metadata',
  'https://www.googleapis.com/auth/gmail.addons.current.message.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.insert',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/gmail.settings.sharing',
  // Google Drive & Picker scopes (Featured image selection)
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

export const googleAuthProvider = new GoogleAuthProvider();
SCOPES.forEach((scope) => googleAuthProvider.addScope(scope));
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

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

export function isAuthorizedAdminUser(user: User | null): boolean {
  if (!user) return false;
  const userEmail = (user.email || '').trim().toLowerCase();
  return (
    Boolean(user.emailVerified) &&
    (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(userEmail)
  );
}

export function initWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string | null) => void,
  onAuthSignedOut?: () => void,
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (!isSigningIn) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else {
        onAuthSuccess?.(user, cachedAccessToken);
      }
    } else {
      cachedAccessToken = null;
      onAuthSignedOut?.();
    }
  });
}

export async function googleWorkspaceSignIn(): Promise<{
  user: User;
  accessToken: string;
} | null> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to get access token from Google sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    await ensureUserWorkspaceProfile(result.user);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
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
