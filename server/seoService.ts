import crypto from 'node:crypto';
import firebaseConfig from '../firebase-applet-config.json';
import {
  GTM_CONTAINER_ID,
  checkGtmContainerForGa4,
  normalizeGa4MeasurementId as normalizeEnvGa4Id,
  resolveGoogleEnvConfig,
  type RuntimeEnvMap,
} from './googleAnalyticsGsc.ts';
import {
  getCutoverPostBySlug,
  listCutoverPosts,
  resolveSupabaseRuntimeConfig,
  type SupabaseEnvMap,
} from './supabaseAdapter.ts';
import { renderPublicAppHtml } from '../src/entry-server.tsx';
import {
  buildArticleSeo,
  buildAuthorSeo,
  buildCategorySeo,
  buildHomeSeo,
  buildLatestSeo,
  buildNotFoundSeo,
  buildSearchSeo,
  buildStaticPageSeo,
  buildTrendingSeo,
  type ArticleSeoInput,
  type SeoMetadata,
  type StaticPageSlug,
  type TrendingSortOption,
} from '../src/lib/seo.ts';
import {
  authorToSlug,
  cleanArticleBodyHtml,
  cleanImageCaption,
  DEFAULT_CATEGORIES_SEED,
  DEFAULT_NAVIGATION_SEED,
  DEFAULT_PUBLIC_AUTHOR,
  DEFAULT_SITE_SETTINGS_PUBLIC,
  estimateReadingTimeMinutes,
  formatMetaDescription,
  matchesCategorySlugOrName,
  normalizeAssetUrl,
  normalizeCategorySlug,
  normalizeSingleSpaces,
  normalizeTagList,
  resolvePublicAuthor,
  sanitizePublicEmail,
  toTitleCase,
} from '../src/lib/sharedUtils.ts';
import type {
  ArticleDetailData,
  AuthorDetailData,
  CategoryDetailData,
  PaginatedArticlesData,
  SsrPayload,
  SsrRouteData,
} from '../src/lib/ssrContext.tsx';
import {
  appendContextualLinksToBodyHtml,
  buildGuaranteedRelatedArticles,
} from '../src/lib/internalLinking.ts';
import type {
  Article,
  BootstrapData,
  Category,
  HomeData,
  NavItem,
  SitemapHealthReport,
  SiteSettings,
  SponsorBanner,
  SponsorPlacement,
  Tag,
} from '../src/types/news.ts';

export interface FirestoreSiteSettings {
  siteName: string;
  tagline: string;
  logoText: string;
  contactEmail: string;
  defaultSeoTitle: string;
  defaultSeoDescription: string;
  twitterHandle: string;
  commentsEnabled: boolean;
  newsletterHeading: string;
  newsletterSubheading: string;
  tickerText: string;
  footerAbout: string;
  socialLinksJson: string;
  ga4MeasurementId: string;
  gscVerificationTag: string;
  gscSiteUrl: string;
  defaultAuthorName: string;
  defaultAuthorBio: string;
  defaultAuthorPhoto: string;
}

export interface FirestoreCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
}

export interface FirestoreNavItem {
  id: string;
  label: string;
  href: string;
  location: 'header' | 'footer';
  displayOrder: number;
  isActive: boolean;
}

export interface FirestorePost {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categorySlug: string;
  categoryName: string;
  tagSlugs: string[];
  tagNames: string[];
  authorName: string;
  authorBio: string;
  authorPhoto: string;
  seoTitle: string;
  seoDescription: string;
  publishedAtMs: number;
  updatedAtIso: string;
  createdAtIso: string;
  publishedAtIso: string;
  isBreaking: boolean;
  isTrending: boolean;
  isFeatured: boolean;
  editorsChoice: boolean;
  viewsCount: number;
  readingTimeMinutes: number;
  trendingStartedAtMs: number;
  trendingExpiresAtMs: number;
  status?: string;
}

const AUTHORIZED_ADMIN_UID = '7FQlZKTEnKUhwy4xnqveyflAJx32';
const AUTHORIZED_ADMIN_EMAIL = 'aribashbz@gmail.com';
const FIREBASE_SECURETOKEN_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const PUBLIC_SITE_REFERER = 'https://www.trendkhabar.com/';

const DEFAULT_SETTINGS: FirestoreSiteSettings = {
  siteName: DEFAULT_SITE_SETTINGS_PUBLIC.siteName,
  tagline: DEFAULT_SITE_SETTINGS_PUBLIC.tagline,
  logoText: DEFAULT_SITE_SETTINGS_PUBLIC.logoText,
  contactEmail: DEFAULT_SITE_SETTINGS_PUBLIC.contactEmail,
  defaultSeoTitle: DEFAULT_SITE_SETTINGS_PUBLIC.defaultSeoTitle,
  defaultSeoDescription: DEFAULT_SITE_SETTINGS_PUBLIC.defaultSeoDescription,
  twitterHandle: DEFAULT_SITE_SETTINGS_PUBLIC.twitterHandle,
  commentsEnabled: DEFAULT_SITE_SETTINGS_PUBLIC.commentsEnabled,
  newsletterHeading: DEFAULT_SITE_SETTINGS_PUBLIC.newsletterHeading,
  newsletterSubheading: DEFAULT_SITE_SETTINGS_PUBLIC.newsletterSubheading,
  tickerText: DEFAULT_SITE_SETTINGS_PUBLIC.tickerText,
  footerAbout: DEFAULT_SITE_SETTINGS_PUBLIC.footerAbout,
  socialLinksJson: DEFAULT_SITE_SETTINGS_PUBLIC.socialLinksJson,
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: 'https://www.trendkhabar.com/',
  defaultAuthorName: DEFAULT_PUBLIC_AUTHOR.name,
  defaultAuthorBio: DEFAULT_PUBLIC_AUTHOR.bio,
  defaultAuthorPhoto: DEFAULT_PUBLIC_AUTHOR.photo,
};

let cachedFirebaseConfig: {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
} | null = null;

export function getFirebaseConfig() {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  cachedFirebaseConfig = {
    projectId: firebaseConfig.projectId || '',
    apiKey: firebaseConfig.apiKey || '',
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
  };
  return cachedFirebaseConfig;
}

const ALLOWED_UPLOADED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const VALID_MEDIA_ID_RE = /^[a-z0-9-]+$/;

const UPLOADED_IMAGE_CACHE_MAX_ENTRIES = 24;
const UPLOADED_IMAGE_CACHE_TTL_MS = 24 * 60 * 60_000;
const UPLOADED_IMAGE_MISS_CACHE_MAX_ENTRIES = 128;
const UPLOADED_IMAGE_MISS_CACHE_TTL_MS = 10 * 60_000;
const uploadedImageCache = new Map<string, { value: { mimeType: string; dataBase64: string }; cachedAtMs: number }>();
const uploadedImageMissCache = new Map<string, number>();
const inFlightMediaFetches = new Map<string, Promise<{ mimeType: string; dataBase64: string } | null>>();

function rememberUploadedImageMiss(normalizedId: string): void {
  while (uploadedImageMissCache.size >= UPLOADED_IMAGE_MISS_CACHE_MAX_ENTRIES) {
    const oldestKey = uploadedImageMissCache.keys().next().value;
    if (!oldestKey) break;
    uploadedImageMissCache.delete(oldestKey);
  }
  uploadedImageMissCache.set(normalizedId, Date.now());
}

export function clearUploadedImageCacheForTesting(): void {
  uploadedImageCache.clear();
  uploadedImageMissCache.clear();
  inFlightMediaFetches.clear();
}

export async function fetchUploadedImageDoc(
  imageId: string,
): Promise<{ mimeType: string; dataBase64: string } | null> {
  const normalizedId = imageId.trim().toLowerCase();
  if (!normalizedId || normalizedId.length > 128 || !VALID_MEDIA_ID_RE.test(normalizedId)) {
    return null;
  }

  const now = Date.now();
  const cached = uploadedImageCache.get(normalizedId);
  if (cached && now - cached.cachedAtMs < UPLOADED_IMAGE_CACHE_TTL_MS) {
    // Refresh LRU order
    uploadedImageCache.delete(normalizedId);
    uploadedImageCache.set(normalizedId, cached);
    return cached.value;
  }

  const missedAt = uploadedImageMissCache.get(normalizedId);
  if (missedAt !== undefined) {
    if (now - missedAt < UPLOADED_IMAGE_MISS_CACHE_TTL_MS) {
      return null;
    }
    uploadedImageMissCache.delete(normalizedId);
  }

  if (now < quotaCooldownUntilMs) {
    if (cached) return cached.value;
    throw new FirestoreQuotaError(
      'Firestore read quota cooldown active while loading image.',
      Math.max(QUOTA_COOLDOWN_MIN_MS, quotaCooldownUntilMs - now),
    );
  }

  const existingInFlight = inFlightMediaFetches.get(normalizedId);
  if (existingInFlight) return existingInFlight;

  const fetchPromise = (async () => {
    const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
    const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents/uploaded_images/${encodeURIComponent(normalizedId)}${keyParam}`;
    const res = await fetchWithTimeout(url, {
      headers: { Referer: PUBLIC_SITE_REFERER },
    });
    if (res.status === 404) {
      rememberUploadedImageMiss(normalizedId);
      return null;
    }
    if (res.status === 429) {
      const responseBody = await res.text().catch(() => '');
      const summary = summarizeFirestoreErrorBody(responseBody);
      const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'));
      enterQuotaCooldown(retryAfterMs, summary || 'uploaded_images 429');
      if (cached) return cached.value;
      throw new FirestoreQuotaError(
        `Unable to fetch image (429)${summary ? `: ${summary}` : '.'}`,
        retryAfterMs,
      );
    }
    if (!res.ok) {
      throw new Error(`Unable to fetch image (${res.status}).`);
    }
    const docJson = (await res.json()) as {
      fields?: {
        mimeType?: { stringValue?: string };
        dataBase64?: { stringValue?: string };
      };
    };
    const mimeType = (docJson.fields?.mimeType?.stringValue || '').trim().toLowerCase();
    const dataBase64 = docJson.fields?.dataBase64?.stringValue || '';
    if (!ALLOWED_UPLOADED_IMAGE_MIME_TYPES.has(mimeType) || !dataBase64) {
      rememberUploadedImageMiss(normalizedId);
      return null;
    }
    uploadedImageMissCache.delete(normalizedId);
    const value = { mimeType, dataBase64 };
    while (uploadedImageCache.size >= UPLOADED_IMAGE_CACHE_MAX_ENTRIES) {
      const oldestKey = uploadedImageCache.keys().next().value;
      if (!oldestKey) break;
      uploadedImageCache.delete(oldestKey);
    }
    uploadedImageCache.set(normalizedId, { value, cachedAtMs: Date.now() });
    return value;
  })().finally(() => {
    inFlightMediaFetches.delete(normalizedId);
  });

  inFlightMediaFetches.set(normalizedId, fetchPromise);
  return fetchPromise;
}

const VALID_NEWSLETTER_SOURCES = new Set(['homepage', 'footer', 'article']);
const NEWSLETTER_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function createNewsletterSignupDoc(
  rawEmail: string,
  rawSource = 'homepage',
): Promise<{ status: 'created' | 'exists'; emailHash: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || email.length < 5 || email.length > 254 || !NEWSLETTER_EMAIL_RE.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  const source = VALID_NEWSLETTER_SOURCES.has(rawSource) ? rawSource : 'homepage';
  const emailHash = crypto.createHash('sha256').update(email, 'utf8').digest('hex');

  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents:commit${keyParam}`;
  const docName = `projects/${projectId}/databases/${firestoreDatabaseId}/documents/newsletterSignups/${emailHash}`;

  const res = await fetchWithTimeout(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: PUBLIC_SITE_REFERER,
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: {
              emailHash: { stringValue: emailHash },
              email: { stringValue: email },
              source: { stringValue: source },
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [
            {
              fieldPath: 'createdAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      ],
    }),
  });

  if (res.ok) {
    return { status: 'created', emailHash };
  }

  const bodyText = await res.text().catch(() => '');
  if (res.status === 409 || bodyText.includes('ALREADY_EXISTS')) {
    return { status: 'exists', emailHash };
  }

  throw new Error(`Unable to save subscription (${res.status}).`);
}

const COMMENT_SLUG_RE = /^[a-z0-9-]+$/;

export async function createPendingCommentDoc(input: {
  postSlug: string;
  postTitle: string;
  authorName: string;
  body: string;
}): Promise<{ id: string }> {
  const postSlug = input.postSlug.trim().toLowerCase();
  const postTitle = input.postTitle.trim().slice(0, 240);
  const authorName = input.authorName.trim();
  const body = input.body.trim();

  if (!postSlug || postSlug.length > 128 || !COMMENT_SLUG_RE.test(postSlug)) {
    throw new Error('Invalid article reference.');
  }
  if (!postTitle) {
    throw new Error('Invalid article title.');
  }
  if (authorName.length < 2 || authorName.length > 80) {
    throw new Error('Please enter a name between 2 and 80 characters.');
  }
  if (body.length < 3 || body.length > 2000) {
    throw new Error('Please enter a comment between 3 and 2,000 characters.');
  }

  const commentId = `cmt-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents:commit${keyParam}`;
  const docName = `projects/${projectId}/databases/${firestoreDatabaseId}/documents/comments/${commentId}`;

  const res = await fetchWithTimeout(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: PUBLIC_SITE_REFERER,
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields: {
              postSlug: { stringValue: postSlug },
              postTitle: { stringValue: postTitle },
              authorName: { stringValue: authorName },
              body: { stringValue: body },
              status: { stringValue: 'pending' },
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Unable to submit comment (${res.status}).`);
  }

  return { id: commentId };
}

// ============================================================================
// FIREBASE ID TOKEN VERIFICATION (ZERO-IAM WEBCRYPTO JWK VERIFICATION)
// ============================================================================
type FirebaseJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };
let cachedJwks: { keysByKid: Map<string, FirebaseJwk>; expiresAtMs: number } | null = null;

function decodeBase64UrlBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(input: string): T {
  const bytes = decodeBase64UrlBytes(input);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function fetchFirebasePublicJwks(forceRefresh = false): Promise<Map<string, FirebaseJwk>> {
  if (!forceRefresh && cachedJwks && Date.now() < cachedJwks.expiresAtMs) {
    return cachedJwks.keysByKid;
  }
  const res = await fetchWithTimeout(FIREBASE_SECURETOKEN_JWK_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public JWK keys (${res.status}).`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3600_000;
  const body = (await res.json()) as { keys?: FirebaseJwk[] };
  const keysByKid = new Map<string, FirebaseJwk>();
  if (Array.isArray(body.keys)) {
    for (const key of body.keys) {
      if (key && typeof key.kid === 'string' && key.kid) {
        keysByKid.set(key.kid, key);
      }
    }
  }
  if (keysByKid.size === 0) {
    throw new Error('Firebase public JWK response contained no signing keys.');
  }
  cachedJwks = { keysByKid, expiresAtMs: Date.now() + ttlMs };
  return keysByKid;
}

export async function verifyAuthorizedFirebaseAdminBearer(
  authHeader: string | undefined,
): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) return null;

    let keysByKid = await fetchFirebasePublicJwks(false);
    let jwk = keysByKid.get(header.kid);
    if (!jwk) {
      // Refresh once to handle Google signing key rotation cleanly.
      keysByKid = await fetchFirebasePublicJwks(true);
      jwk = keysByKid.get(header.kid);
    }
    if (!jwk) {
      console.warn('[TrendKhabar Auth] Rejected Firebase ID token: signing key id not found.');
      return null;
    }

    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sigBytes = decodeBase64UrlBytes(sigB64);
    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureOk = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigBytes as BufferSource,
      dataBytes as BufferSource,
    );
    if (!signatureOk) {
      console.warn('[TrendKhabar Auth] Rejected Firebase ID token: invalid signature.');
      return null;
    }

    const payload = decodeBase64UrlJson<{
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      firebase?: {
        sign_in_provider?: string;
      };
    }>(payloadB64);

    const { projectId } = getFirebaseConfig();
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300
    ) {
      console.warn('[TrendKhabar Auth] Rejected Firebase ID token: invalid issuer, audience, or expiry.');
      return null;
    }

    const email = (payload.email || '').trim().toLowerCase();
    const isAnonymous = payload.firebase?.sign_in_provider === 'anonymous';
    if (
      isAnonymous ||
      payload.sub !== AUTHORIZED_ADMIN_UID ||
      !payload.email_verified ||
      email !== AUTHORIZED_ADMIN_EMAIL
    ) {
      console.warn('[TrendKhabar Auth] Rejected Firebase ID token: unauthorized or unverified account.');
      return null;
    }

    return { uid: payload.sub, email };
  } catch (err) {
    console.warn(
      '[TrendKhabar Auth] Firebase ID token verification failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return null;
  }
}

// ============================================================================
// PUBLIC FIRESTORE REST SNAPSHOT (WITH 30-SECOND CACHE)
// ============================================================================
type FirestoreFieldVal = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreFieldVal[] };
};

function readStr(fields: Record<string, FirestoreFieldVal> | undefined, key: string, fallback = ''): string {
  const v = fields?.[key];
  return typeof v?.stringValue === 'string' ? v.stringValue : fallback;
}

function readNum(fields: Record<string, FirestoreFieldVal> | undefined, key: string, fallback = 0): number {
  const v = fields?.[key];
  if (typeof v?.integerValue === 'string') return Number(v.integerValue) || fallback;
  if (typeof v?.doubleValue === 'number') return v.doubleValue;
  return fallback;
}

function readBool(fields: Record<string, FirestoreFieldVal> | undefined, key: string, fallback = false): boolean {
  const v = fields?.[key];
  return typeof v?.booleanValue === 'boolean' ? v.booleanValue : fallback;
}

function readStrArray(fields: Record<string, FirestoreFieldVal> | undefined, key: string): string[] {
  const arr = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(arr)) return [];
  return arr.map((item) => item.stringValue || '').filter(Boolean);
}

function readIso(fields: Record<string, FirestoreFieldVal> | undefined, key: string, fallbackIso: string): string {
  const ts = fields?.[key]?.timestampValue;
  return typeof ts === 'string' && ts ? ts : fallbackIso;
}

function readTimestampMs(fields: Record<string, FirestoreFieldVal> | undefined, key: string): number | null {
  const v = fields?.[key];
  if (!v) return null;
  if (typeof v.integerValue === 'string' && v.integerValue.trim() !== '') {
    const parsed = Number(v.integerValue);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof v.doubleValue === 'number' && Number.isFinite(v.doubleValue)) {
    return v.doubleValue;
  }
  if (typeof v.timestampValue === 'string' && v.timestampValue.trim() !== '') {
    const parsed = Date.parse(v.timestampValue);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof v.stringValue === 'string' && v.stringValue.trim() !== '') {
    const parsed = Date.parse(v.stringValue);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const VALID_POST_SLUG_RE = /^[a-z0-9-]+$/;

function normalizeNewsText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export { authorToSlug };

function resolvePostAuthor(
  post: Pick<FirestorePost, 'authorName' | 'authorBio' | 'authorPhoto' | 'categoryName'>,
  settings: FirestoreSiteSettings,
) {
  return resolvePublicAuthor({
    authorName: post.authorName,
    authorBio: post.authorBio,
    authorPhoto: post.authorPhoto,
    categoryName: post.categoryName,
    settings,
  });
}

export function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PublicCatalogSnapshot {
  fetchedAtMs: number;
  settings: FirestoreSiteSettings;
  categories: FirestoreCategory[];
  navigation: FirestoreNavItem[];
  posts: FirestorePost[];
  sponsors?: SponsorBanner[];
  degraded?: boolean;
}

export interface SharedSnapshotCacheAdapter {
  match: () => Promise<PublicCatalogSnapshot | null>;
  put: (snapshot: PublicCatalogSnapshot) => Promise<void>;
}

const MAX_SSR_HTML_CACHE_ENTRIES = 60;
const SSR_HTML_CACHE_TTL_MS = 30_000;
const ssrHtmlCache = new Map<string, { html: string; cachedAtMs: number }>();

let cachedSnapshot: PublicCatalogSnapshot | null = null;
let lastKnownGoodSnapshot: PublicCatalogSnapshot | null = null;
let inFlightSnapshot: Promise<PublicCatalogSnapshot> | null = null;
let quotaCooldownUntilMs = 0;
let lastQuotaWarningAtMs = 0;
const SNAPSHOT_TTL_MS = 60_000;
const SNAPSHOT_DEGRADED_TTL_MS = 30_000;
const STALE_FALLBACK_MAX_AGE_MS = 24 * 60 * 60_000;
const QUOTA_COOLDOWN_DEFAULT_MS = 2 * 60_000;
const QUOTA_COOLDOWN_MIN_MS = 30_000;
const QUOTA_COOLDOWN_MAX_MS = 10 * 60_000;
const DAILY_QUOTA_COOLDOWN_MIN_MS = 60 * 60_000;
const DAILY_QUOTA_COOLDOWN_MAX_MS = 25 * 60 * 60_000;
const TRANSIENT_RETRY_DELAY_MS = 300;
const FIRESTORE_FETCH_TIMEOUT_MS = 4_500;

function isSnapshotFresh(snap: PublicCatalogSnapshot | null, now = Date.now()): boolean {
  if (!snap) return false;
  const ttl = snap.degraded ? SNAPSHOT_DEGRADED_TTL_MS : SNAPSHOT_TTL_MS;
  return now - snap.fetchedAtMs < ttl;
}

export function getCachedSsrHtml(cacheKey: string): string | null {
  const entry = ssrHtmlCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.cachedAtMs >= SSR_HTML_CACHE_TTL_MS) {
    ssrHtmlCache.delete(cacheKey);
    return null;
  }
  ssrHtmlCache.delete(cacheKey);
  ssrHtmlCache.set(cacheKey, entry);
  return entry.html;
}

export function setCachedSsrHtml(cacheKey: string, html: string): void {
  if (!html) return;
  while (ssrHtmlCache.size >= MAX_SSR_HTML_CACHE_ENTRIES) {
    const oldestKey = ssrHtmlCache.keys().next().value;
    if (!oldestKey) break;
    ssrHtmlCache.delete(oldestKey);
  }
  ssrHtmlCache.set(cacheKey, { html, cachedAtMs: Date.now() });
}

export class FirestoreQuotaError extends Error {
  readonly status = 429;
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs = QUOTA_COOLDOWN_DEFAULT_MS) {
    super(message);
    this.name = 'FirestoreQuotaError';
    this.retryAfterMs = retryAfterMs;
  }
}

function isDailyQuotaErrorMessage(detail: string): boolean {
  return /free daily .* per project|free tier database|free tier\./i.test(detail);
}

function msUntilNextPacificMidnight(nowMs = Date.now()): number {
  const fallbackMs = 6 * 60 * 60_000;
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = dtf.formatToParts(new Date(nowMs));
    const readPart = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((p) => p.type === type)?.value || '0');
    const hour = readPart('hour');
    const minute = readPart('minute');
    const second = readPart('second');
    const secondsSinceMidnight = hour * 3600 + minute * 60 + second;
    const remainingMs = (24 * 3600 - secondsSinceMidnight + 60) * 1000;
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) return fallbackMs;
    return Math.min(DAILY_QUOTA_COOLDOWN_MAX_MS, Math.max(DAILY_QUOTA_COOLDOWN_MIN_MS, remainingMs));
  } catch {
    return fallbackMs;
  }
}

function getFirestoreUpgradeUrl(): string {
  const { projectId, firestoreDatabaseId } = getFirebaseConfig();
  if (!projectId || !firestoreDatabaseId || firestoreDatabaseId === '(default)') {
    return 'https://firebase.google.com/pricing#cloud-firestore';
  }
  return `https://console.firebase.google.com/project/${projectId}/firestore/databases/${firestoreDatabaseId}/data?openUpgradeDialog=true`;
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return QUOTA_COOLDOWN_DEFAULT_MS;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(QUOTA_COOLDOWN_MAX_MS, Math.max(QUOTA_COOLDOWN_MIN_MS, Math.round(seconds * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const deltaMs = dateMs - Date.now();
    if (deltaMs > 0) {
      return Math.min(QUOTA_COOLDOWN_MAX_MS, Math.max(QUOTA_COOLDOWN_MIN_MS, deltaMs));
    }
  }
  return QUOTA_COOLDOWN_DEFAULT_MS;
}

function summarizeFirestoreErrorBody(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as
      | { error?: { status?: string; message?: string } }
      | Array<{ error?: { status?: string; message?: string } }>;
    const errObj = Array.isArray(parsed) ? parsed[0]?.error : parsed?.error;
    if (errObj?.message || errObj?.status) {
      const statusPart = errObj.status ? `${errObj.status}: ` : '';
      return `${statusPart}${errObj.message || ''}`.replace(/\s+/g, ' ').trim().slice(0, 220);
    }
  } catch {
    // Non-JSON response body
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 220);
}

function isQuotaError(err: unknown): err is FirestoreQuotaError {
  return (
    err instanceof FirestoreQuotaError ||
    (err instanceof Error && /\(429\)|RESOURCE_EXHAUSTED/i.test(err.message))
  );
}

function enterQuotaCooldown(retryAfterMs: number, detail: string) {
  const now = Date.now();
  const isDailyQuota = isDailyQuotaErrorMessage(detail);
  const clampedMs = isDailyQuota
    ? msUntilNextPacificMidnight(now)
    : Math.min(QUOTA_COOLDOWN_MAX_MS, Math.max(QUOTA_COOLDOWN_MIN_MS, retryAfterMs));
  const wasInDailyCooldown = now < quotaCooldownUntilMs && quotaCooldownUntilMs - now >= DAILY_QUOTA_COOLDOWN_MIN_MS;
  quotaCooldownUntilMs = Math.max(quotaCooldownUntilMs, now + clampedMs);
  const minLogGapMs = isDailyQuota ? DAILY_QUOTA_COOLDOWN_MIN_MS : QUOTA_COOLDOWN_MIN_MS;
  if (!wasInDailyCooldown && now - lastQuotaWarningAtMs >= minLogGapMs) {
    lastQuotaWarningAtMs = now;
    const suffix = detail ? ` (${detail})` : '';
    const resetHint = isDailyQuota
      ? ` Free-tier daily quota resets at midnight Pacific Time. Upgrade or inspect usage: ${getFirestoreUpgradeUrl()}`
      : '';
    console.warn(
      `[TrendKhabar SEO] Firestore quota/rate limit (429); pausing SEO refreshes for ${Math.round(clampedMs / 1000)}s${suffix}.${resetHint}`,
    );
  }
}

export function getSeoQuotaRetryAfterSeconds(fallbackSeconds = 120): number {
  const remainingMs = quotaCooldownUntilMs - Date.now();
  if (remainingMs > 0) {
    return Math.max(fallbackSeconds, Math.ceil(remainingMs / 1000));
  }
  return fallbackSeconds;
}

export function invalidateSeoSnapshotCache() {
  cachedSnapshot = null;
  inFlightSnapshot = null;
  cachedSiteSettingsOnly = null;
  inFlightSiteSettingsOnly = null;
  ssrHtmlCache.clear();
}

const deletedArticleSlugs = new Set<string>();

export function markSlugDeleted(slug: string): void {
  const clean = (slug || '').trim().toLowerCase();
  if (clean && /^[a-z0-9-]+$/.test(clean)) {
    deletedArticleSlugs.add(clean);
  }
}

export function clearDeletedSlug(slug: string): void {
  const clean = (slug || '').trim().toLowerCase();
  if (clean) {
    deletedArticleSlugs.delete(clean);
  }
}

export function isSlugDeleted(slug: string): boolean {
  const clean = (slug || '').trim().toLowerCase();
  return Boolean(clean && deletedArticleSlugs.has(clean));
}

export function resetSeoSnapshotStateForTesting() {
  cachedSnapshot = null;
  lastKnownGoodSnapshot = null;
  inFlightSnapshot = null;
  cachedSiteSettingsOnly = null;
  inFlightSiteSettingsOnly = null;
  ssrHtmlCache.clear();
  deletedArticleSlugs.clear();
  quotaCooldownUntilMs = 0;
  lastQuotaWarningAtMs = 0;
}

export function buildTemporaryUnavailableHtml(pathname: string): string {
  const safePath = escapeHtmlText(pathname || '/');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Temporarily Unavailable — Trend Khabar</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#f5f4fa;color:#17152b;margin:0;padding:48px 20px;text-align:center;">
    <main style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e5e5ea;border-radius:16px;padding:32px;">
      <h1 style="font-size:22px;margin:0 0 12px;">Article temporarily unavailable</h1>
      <p style="font-size:15px;line-height:1.6;color:#4a4860;margin:0 0 20px;">
        We are temporarily unable to load <code>${safePath}</code>. Please try again in a few minutes.
      </p>
      <a href="/" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#1a1238;color:#fff;text-decoration:none;font-size:14px;font-weight:600;">
        Return to Trend Khabar
      </a>
    </main>
  </body>
</html>`;
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = FIRESTORE_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPublishedPostPages(
  documentsUrl: string,
  keyParam: string,
  projectId: string,
  databaseId: string,
): Promise<Array<{ document?: { name?: string; createTime?: string; updateTime?: string; fields?: Record<string, FirestoreFieldVal> } }>> {
  const rows: Array<{ document?: { name?: string; createTime?: string; updateTime?: string; fields?: Record<string, FirestoreFieldVal> } }> = [];
  let cursor: string | undefined;
  const pageSize = 1_000;
  // A Pages Function has a bounded outbound subrequest budget; settings and
  // categories consume two calls, leaving room for at most 48 post pages.
  const maxPages = 48;

  for (let page = 0; page < maxPages; page += 1) {
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: 'posts' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'status' },
          op: 'EQUAL',
          value: { stringValue: 'published' },
        },
      },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: pageSize,
    };
    if (cursor) {
      structuredQuery.startAt = {
        values: [{ referenceValue: cursor }],
        before: false,
      };
    }

    let response: Response | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS));
      }
      try {
        response = await fetchWithTimeout(`${documentsUrl}:runQuery${keyParam}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Referer: PUBLIC_SITE_REFERER,
          },
          body: JSON.stringify({ structuredQuery }),
        });
        // Never immediately retry HTTP 429 or non-retryable 4xx responses.
        if (response.ok || (response.status >= 400 && response.status < 500)) {
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }
    if (!response) {
      throw lastError instanceof Error ? lastError : new Error('Firestore sitemap query failed.');
    }
    if (!response.ok) {
      const responseBody = await response.text().catch(() => '');
      const summary = summarizeFirestoreErrorBody(responseBody);
      if (response.status === 429) {
        throw new FirestoreQuotaError(
          `Firestore sitemap query failed (429)${summary ? `: ${summary}` : ''}.`,
          parseRetryAfterMs(response.headers.get('Retry-After')),
        );
      }
      throw new Error(
        `Firestore sitemap query failed (${response.status})${summary ? `: ${summary}` : ''}.`,
      );
    }
    const pageRows = (await response.json()) as Array<{
      document?: { name?: string; createTime?: string; updateTime?: string; fields?: Record<string, FirestoreFieldVal> };
    }>;
    const documents = pageRows.filter((row) => row.document?.name);
    rows.push(...documents);
    if (documents.length < pageSize) break;
    const lastName = documents[documents.length - 1]?.document?.name;
    if (!lastName || page === maxPages - 1) break;
    const documentPath = `projects/${projectId}/databases/${databaseId}/documents/`;
    cursor = lastName.startsWith(`${documentPath}posts/`)
      ? lastName
      : `${documentPath}posts/${lastName.split('/').pop()}`;
  }
  return rows;
}

async function fetchFirestorePublishedPostBySlug(slug: string): Promise<FirestorePost | null> {
  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug || !VALID_POST_SLUG_RE.test(cleanSlug) || isSlugDeleted(cleanSlug)) {
    return null;
  }

  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  const response = await fetchWithTimeout(
    `${base}/posts/${encodeURIComponent(cleanSlug)}${keyParam}`,
    { headers: { Referer: PUBLIC_SITE_REFERER } },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    const responseBody = await response.text().catch(() => '');
    const summary = summarizeFirestoreErrorBody(responseBody);
    if (response.status === 429) {
      throw new FirestoreQuotaError(
        `Firestore article lookup failed (429)${summary ? `: ${summary}` : ''}.`,
        parseRetryAfterMs(response.headers.get('Retry-After')),
      );
    }
    throw new Error(
      `Firestore article lookup failed (${response.status})${summary ? `: ${summary}` : ''}.`,
    );
  }

  const document = (await response.json()) as {
    name?: string;
    createTime?: string;
    updateTime?: string;
    fields?: Record<string, FirestoreFieldVal>;
  };
  const fields = document.fields;
  if (!fields) return null;
  const documentId = document.name?.split('/').pop()?.trim() || '';
  const documentSlug = readStr(fields, 'slug').trim();
  const status = readStr(fields, 'status').trim().toLowerCase();
  const hasRemovalMarker =
    ['deleted', 'isDeleted', 'removed', 'isRemoved'].some((key) => readBool(fields, key, false)) ||
    ['deletedAt', 'deleted_at', 'removedAt', 'removed_at'].some((key) => {
      const marker = fields[key];
      return Boolean(
        marker &&
          (marker.booleanValue === true ||
            Boolean(marker.stringValue?.trim()) ||
            Boolean(marker.timestampValue?.trim()) ||
            Number(marker.integerValue || 0) > 0 ||
            Number(marker.doubleValue || 0) > 0),
      );
    });
  if (
    documentId !== cleanSlug ||
    documentSlug !== cleanSlug ||
    status !== 'published' ||
    hasRemovalMarker ||
    isSlugDeleted(cleanSlug)
  ) {
    return null;
  }

  const createdAtIso = readIso(fields, 'createdAt', document.createTime || new Date().toISOString());
  const updatedAtIso = readIso(fields, 'updatedAt', document.updateTime || createdAtIso);
  const publishedAtMs = Math.max(
    0,
    Math.floor(readTimestampMs(fields, 'publishedAtMs') || readTimestampMs(fields, 'publishedAt') || 0),
  );
  const publishedAtIso = publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : createdAtIso;
  const content = readStr(fields, 'content', '');
  const readingTime = Math.floor(readNum(fields, 'readingTimeMinutes', 0));

  return {
    id: cleanSlug,
    title: normalizeSingleSpaces(readStr(fields, 'title', '')),
    slug: cleanSlug,
    excerpt: normalizeSingleSpaces(readStr(fields, 'excerpt', '')),
    content,
    featuredImage: readStr(fields, 'featuredImage', '').trim(),
    featuredImageAlt: normalizeSingleSpaces(readStr(fields, 'featuredImageAlt', '')),
    categorySlug: normalizeCategorySlug(
      readStr(fields, 'categorySlug', ''),
      readStr(fields, 'categoryName', ''),
    ),
    categoryName: normalizeSingleSpaces(readStr(fields, 'categoryName', '')),
    tagSlugs: readStrArray(fields, 'tagSlugs'),
    tagNames: readStrArray(fields, 'tagNames'),
    authorName: normalizeSingleSpaces(readStr(fields, 'authorName', '')),
    authorBio: normalizeSingleSpaces(readStr(fields, 'authorBio', '')),
    authorPhoto: normalizeSingleSpaces(readStr(fields, 'authorPhoto', '')),
    seoTitle: normalizeSingleSpaces(readStr(fields, 'seoTitle', '')),
    seoDescription: normalizeSingleSpaces(readStr(fields, 'seoDescription', '')),
    publishedAtMs,
    createdAtIso,
    updatedAtIso,
    publishedAtIso,
    isBreaking: readBool(fields, 'isBreaking', false),
    isTrending: readBool(fields, 'isTrending', false),
    isFeatured: readBool(fields, 'isFeatured', false),
    editorsChoice: readBool(fields, 'editorsChoice', false),
    viewsCount: Math.max(0, Math.floor(readNum(fields, 'viewsCount', 0))),
    readingTimeMinutes:
      readingTime > 0 ? readingTime : estimateReadingTimeMinutes(content),
    trendingStartedAtMs: Math.max(0, Math.floor(readNum(fields, 'trendingStartedAtMs', 0))),
    trendingExpiresAtMs: Math.max(0, Math.floor(readNum(fields, 'trendingExpiresAtMs', 0))),
    status: 'published',
  };
}

let cachedSiteSettingsOnly: { value: FirestoreSiteSettings; fetchedAtMs: number } | null = null;
let inFlightSiteSettingsOnly: Promise<FirestoreSiteSettings | null> | null = null;

function parseSiteSettingsFields(f: Record<string, FirestoreFieldVal>): FirestoreSiteSettings {
  return {
    siteName:
      normalizeSingleSpaces(readStr(f, 'siteName', DEFAULT_SETTINGS.siteName)) ||
      DEFAULT_SETTINGS.siteName,
    tagline:
      normalizeSingleSpaces(readStr(f, 'tagline', DEFAULT_SETTINGS.tagline)) ||
      DEFAULT_SETTINGS.tagline,
    logoText:
      normalizeSingleSpaces(readStr(f, 'logoText', DEFAULT_SETTINGS.logoText)) ||
      DEFAULT_SETTINGS.logoText,
    contactEmail: sanitizePublicEmail(readStr(f, 'contactEmail', DEFAULT_SETTINGS.contactEmail)),
    defaultSeoTitle:
      normalizeSingleSpaces(readStr(f, 'defaultSeoTitle', DEFAULT_SETTINGS.defaultSeoTitle)) ||
      DEFAULT_SETTINGS.defaultSeoTitle,
    defaultSeoDescription:
      normalizeSingleSpaces(
        readStr(f, 'defaultSeoDescription', DEFAULT_SETTINGS.defaultSeoDescription),
      ) || DEFAULT_SETTINGS.defaultSeoDescription,
    twitterHandle: readStr(f, 'twitterHandle', DEFAULT_SETTINGS.twitterHandle),
    commentsEnabled: readBool(f, 'commentsEnabled', DEFAULT_SETTINGS.commentsEnabled),
    newsletterHeading:
      normalizeSingleSpaces(
        readStr(f, 'newsletterHeading', DEFAULT_SETTINGS.newsletterHeading),
      ) || DEFAULT_SETTINGS.newsletterHeading,
    newsletterSubheading:
      normalizeSingleSpaces(
        readStr(f, 'newsletterSubheading', DEFAULT_SETTINGS.newsletterSubheading),
      ) || DEFAULT_SETTINGS.newsletterSubheading,
    tickerText: normalizeSingleSpaces(readStr(f, 'tickerText', '')),
    footerAbout:
      normalizeSingleSpaces(readStr(f, 'footerAbout', DEFAULT_SETTINGS.footerAbout)) ||
      DEFAULT_SETTINGS.footerAbout,
    socialLinksJson: readStr(f, 'socialLinksJson', DEFAULT_SETTINGS.socialLinksJson),
    ga4MeasurementId: readStr(f, 'ga4MeasurementId', ''),
    gscVerificationTag: readStr(f, 'gscVerificationTag', ''),
    gscSiteUrl: readStr(f, 'gscSiteUrl', '') || DEFAULT_SETTINGS.gscSiteUrl,
    defaultAuthorName:
      normalizeSingleSpaces(readStr(f, 'defaultAuthorName', DEFAULT_SETTINGS.defaultAuthorName)) ||
      DEFAULT_SETTINGS.defaultAuthorName,
    defaultAuthorBio:
      normalizeSingleSpaces(readStr(f, 'defaultAuthorBio', DEFAULT_SETTINGS.defaultAuthorBio)) ||
      DEFAULT_SETTINGS.defaultAuthorBio,
    defaultAuthorPhoto: '',
  };
}

/**
 * Lightweight settings-only reader for admin health/realtime endpoints so polling
 * never triggers a full published-posts collection scan.
 */
export async function getPublicSiteSettingsCached(): Promise<FirestoreSiteSettings | null> {
  const now = Date.now();
  if (cachedSnapshot && !cachedSnapshot.degraded && now - cachedSnapshot.fetchedAtMs < SNAPSHOT_TTL_MS) {
    return cachedSnapshot.settings;
  }
  if (cachedSiteSettingsOnly && now - cachedSiteSettingsOnly.fetchedAtMs < SNAPSHOT_TTL_MS) {
    return cachedSiteSettingsOnly.value;
  }
  if (now < quotaCooldownUntilMs) {
    return cachedSiteSettingsOnly?.value || cachedSnapshot?.settings || lastKnownGoodSnapshot?.settings || null;
  }
  if (inFlightSiteSettingsOnly) {
    return inFlightSiteSettingsOnly;
  }
  const promise = (async () => {
    try {
      const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
      const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
      const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents/settings/site${keyParam}`;
      const res = await fetchWithTimeout(url, {
        headers: { Referer: PUBLIC_SITE_REFERER },
      });
      if (res.status === 429) {
        const responseBody = await res.text().catch(() => '');
        const summary = summarizeFirestoreErrorBody(responseBody);
        enterQuotaCooldown(
          parseRetryAfterMs(res.headers.get('Retry-After')),
          summary ? `settings/site returned 429: ${summary}` : 'settings/site returned 429',
        );
        return cachedSiteSettingsOnly?.value || lastKnownGoodSnapshot?.settings || null;
      }
      if (!res.ok) {
        return cachedSiteSettingsOnly?.value || lastKnownGoodSnapshot?.settings || null;
      }
      const docJson = (await res.json().catch(() => null)) as {
        fields?: Record<string, FirestoreFieldVal>;
      } | null;
      if (!docJson?.fields) {
        return cachedSiteSettingsOnly?.value || lastKnownGoodSnapshot?.settings || null;
      }
      const parsed = parseSiteSettingsFields(docJson.fields);
      cachedSiteSettingsOnly = { value: parsed, fetchedAtMs: Date.now() };
      return parsed;
    } catch {
      return cachedSiteSettingsOnly?.value || lastKnownGoodSnapshot?.settings || null;
    }
  })().finally(() => {
    if (inFlightSiteSettingsOnly === promise) {
      inFlightSiteSettingsOnly = null;
    }
  });
  inFlightSiteSettingsOnly = promise;
  return promise;
}

export function getEmptyFallbackSeoSnapshot(): PublicCatalogSnapshot {
  return {
    fetchedAtMs: Date.now(),
    settings: { ...DEFAULT_SETTINGS },
    categories: DEFAULT_CATEGORIES_SEED.map((c) => ({ id: c.slug, ...c })),
    navigation: DEFAULT_NAVIGATION_SEED.map((n) => ({ ...n })),
    posts: [],
  };
}

export function mapSupabaseRowToFirestorePost(
  row: Record<string, unknown>,
): FirestorePost | null {
  const rawSlug = typeof row.slug === 'string' ? row.slug : typeof row.id === 'string' ? row.id : '';
  const slug = rawSlug.trim().toLowerCase();
  if (!slug || !VALID_POST_SLUG_RE.test(slug)) return null;

  const rawStatus = typeof row.status === 'string' ? row.status.trim().toLowerCase() : 'published';
  const status: 'draft' | 'published' | 'scheduled' =
    rawStatus === 'draft' || rawStatus === 'scheduled' ? rawStatus : 'published';

  const nowIso = new Date().toISOString();
  const createdAtIso =
    typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at))
      ? new Date(Date.parse(row.created_at)).toISOString()
      : nowIso;
  const updatedAtIso =
    typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at))
      ? new Date(Date.parse(row.updated_at)).toISOString()
      : createdAtIso;

  const rawPublishedMs = Number(row.published_at_ms);
  const rawPublishedIsoMs =
    typeof row.published_at === 'string' && Number.isFinite(Date.parse(row.published_at))
      ? Date.parse(row.published_at)
      : 0;
  const publishedAtMs =
    Number.isFinite(rawPublishedMs) && rawPublishedMs > 0
      ? Math.floor(rawPublishedMs)
      : rawPublishedIsoMs > 0
        ? Math.floor(rawPublishedIsoMs)
        : 0;
  const publishedAtIso = publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : createdAtIso;
  const content = typeof row.content === 'string' ? row.content : '';
  const rawReadTime = Math.floor(Number(row.reading_time_minutes || 0));

  const tagSlugs = Array.isArray(row.tag_slugs)
    ? row.tag_slugs.map((v) => String(v || '').trim()).filter(Boolean)
    : [];
  const tagNames = Array.isArray(row.tag_names)
    ? row.tag_names.map((v) => String(v || '').trim()).filter(Boolean)
    : [];

  return {
    id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : slug,
    title: normalizeSingleSpaces(typeof row.title === 'string' ? row.title : ''),
    slug,
    excerpt: normalizeSingleSpaces(typeof row.excerpt === 'string' ? row.excerpt : ''),
    content,
    featuredImage: (typeof row.featured_image === 'string' ? row.featured_image : '').trim(),
    featuredImageAlt: normalizeSingleSpaces(typeof row.featured_image_alt === 'string' ? row.featured_image_alt : ''),
    categorySlug: normalizeCategorySlug(
      typeof row.category_slug === 'string' ? row.category_slug : '',
      typeof row.category_name === 'string' ? row.category_name : '',
    ),
    categoryName: normalizeSingleSpaces(typeof row.category_name === 'string' ? row.category_name : ''),
    tagSlugs,
    tagNames,
    authorName: normalizeSingleSpaces(typeof row.author_name === 'string' ? row.author_name : ''),
    authorBio: normalizeSingleSpaces(typeof row.author_bio === 'string' ? row.author_bio : ''),
    authorPhoto: normalizeSingleSpaces(typeof row.author_photo === 'string' ? row.author_photo : ''),
    seoTitle: normalizeSingleSpaces(typeof row.seo_title === 'string' ? row.seo_title : ''),
    seoDescription: normalizeSingleSpaces(typeof row.seo_description === 'string' ? row.seo_description : ''),
    publishedAtMs,
    createdAtIso,
    updatedAtIso,
    publishedAtIso,
    isBreaking: Boolean(row.is_breaking),
    isTrending: Boolean(row.is_trending),
    isFeatured: Boolean(row.is_featured),
    editorsChoice: Boolean(row.editors_choice),
    viewsCount: Math.max(0, Math.floor(Number(row.views_count || 0))),
    readingTimeMinutes: rawReadTime > 0 ? rawReadTime : estimateReadingTimeMinutes(content),
    trendingStartedAtMs: Math.max(0, Math.floor(Number(row.trending_started_at_ms || 0))),
    trendingExpiresAtMs: Math.max(0, Math.floor(Number(row.trending_expires_at_ms || 0))),
    status,
  };
}

export async function getPublicArticleSnapshotBySlug(
  slug: string,
  options?: { env?: SupabaseEnvMap },
): Promise<PublicCatalogSnapshot | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug || !VALID_POST_SLUG_RE.test(cleanSlug) || isSlugDeleted(cleanSlug)) {
    return null;
  }

  const supabaseResult = await getCutoverPostBySlug(cleanSlug, { env: options?.env });
  const post = supabaseResult.configured
    ? supabaseResult.row &&
      !(
        supabaseResult.row.deleted === true ||
        supabaseResult.row.is_deleted === true ||
        supabaseResult.row.isDeleted === true ||
        Boolean(supabaseResult.row.deleted_at) ||
        Boolean(supabaseResult.row.removed_at) ||
        Boolean(supabaseResult.row.deletedAt) ||
        Boolean(supabaseResult.row.removedAt)
      )
      ? mapSupabaseRowToFirestorePost(supabaseResult.row)
      : null
    : await fetchFirestorePublishedPostBySlug(cleanSlug);
  if (
    !post ||
    post.slug !== cleanSlug ||
    post.status !== 'published' ||
    isSlugDeleted(cleanSlug)
  ) {
    return null;
  }

  const snapshot = getEmptyFallbackSeoSnapshot();
  const settings = await getPublicSiteSettingsCached();
  if (settings) snapshot.settings = settings;
  let relatedPosts: FirestorePost[] = [];
  if (supabaseResult.configured) {
    try {
      const relatedResult = await listCutoverPosts({
        env: options?.env,
        status: 'published',
        limit: 25,
      });
      relatedPosts = relatedResult.rows
        .map((row) => mapSupabaseRowToFirestorePost(row))
        .filter(
          (candidate): candidate is FirestorePost =>
            candidate !== null &&
            candidate.slug !== cleanSlug &&
            candidate.categorySlug === post.categorySlug &&
            candidate.status === 'published' &&
            !isSlugDeleted(candidate.slug),
        );
    } catch (error) {
      console.warn('[TrendKhabar SEO] Related posts omitted from degraded article snapshot.', error);
    }
  }
  const categorySlug = normalizeCategorySlug(post.categorySlug, post.categoryName);
  if (categorySlug && !snapshot.categories.some((category) => category.slug === categorySlug)) {
    snapshot.categories.push({
      id: categorySlug,
      name: toTitleCase(post.categoryName || categorySlug),
      slug: categorySlug,
      description: '',
      displayOrder: snapshot.categories.length,
    });
  }
  snapshot.posts = [post, ...relatedPosts];
  snapshot.degraded = true;
  snapshot.fetchedAtMs = Date.now();
  return snapshot;
}

export function mergeLegacyAndSupabasePosts(
  legacyPosts: FirestorePost[],
  supabaseRows: Record<string, unknown>[],
): FirestorePost[] {
  const bySlug = new Map<string, FirestorePost>();
  for (const post of legacyPosts) {
    const slug = (post.slug || '').trim().toLowerCase();
    if (!slug || !VALID_POST_SLUG_RE.test(slug)) continue;
    bySlug.set(slug, post);
  }

  for (const row of supabaseRows) {
    const mapped = mapSupabaseRowToFirestorePost(row);
    if (!mapped) continue;
    // Supabase state overrides any legacy Firebase document with the same slug,
    // including suppressing legacy published copies when unpublished/drafted/scheduled in Supabase.
    bySlug.set(mapped.slug, mapped);
  }

  const merged = Array.from(bySlug.values()).filter((post) => {
    const status = typeof post.status === 'string' ? post.status.trim().toLowerCase() : '';
    return (!status || status === 'published') && !isSlugDeleted(post.slug);
  });

  merged.sort(
    (a, b) =>
      (b.publishedAtMs || Date.parse(b.createdAtIso) || 0) -
      (a.publishedAtMs || Date.parse(a.createdAtIso) || 0),
  );
  return merged;
}

export async function getPublicSeoSnapshot(
  sharedCache?: SharedSnapshotCacheAdapter,
  options?: { env?: SupabaseEnvMap },
): Promise<PublicCatalogSnapshot> {
  const now = Date.now();
  if (isSnapshotFresh(cachedSnapshot, now)) {
    return cachedSnapshot!;
  }

  if (now < quotaCooldownUntilMs) {
    const stale = cachedSnapshot || lastKnownGoodSnapshot;
    if (stale) {
      return stale;
    }
    const remainingSec = Math.max(1, Math.ceil((quotaCooldownUntilMs - now) / 1000));
    throw new FirestoreQuotaError(
      `Firestore quota/rate limit cooldown active; retrying in ${remainingSec}s.`,
      quotaCooldownUntilMs - now,
    );
  }

  if (inFlightSnapshot) {
    return inFlightSnapshot;
  }

  inFlightSnapshot = (async () => {
    if (sharedCache) {
      const sharedHit = await sharedCache.match().catch(() => null);
      if (sharedHit && Array.isArray(sharedHit.posts) && isSnapshotFresh(sharedHit)) {
        // Guarantee draft/non-published isolation even if shared cache payload is inspected
        sharedHit.posts = sharedHit.posts.filter((p) => !p.status || p.status === 'published');
        cachedSnapshot = sharedHit;
        if (!sharedHit.degraded) {
          lastKnownGoodSnapshot = sharedHit;
        }
        return sharedHit;
      }
    }

    const fresh = await loadPublicSeoSnapshotFromFirestore(options?.env);
    if (sharedCache && !fresh.degraded) {
      await sharedCache.put(fresh).catch(() => {});
    }
    return fresh;
  })().finally(() => {
    inFlightSnapshot = null;
  });
  return inFlightSnapshot;
}

async function loadPublicSeoSnapshotFromFirestore(
  supabaseEnv?: SupabaseEnvMap,
): Promise<PublicCatalogSnapshot> {
  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const supabaseConfig = await resolveSupabaseRuntimeConfig(supabaseEnv);
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';

  const [settingsRes, categoriesRes, navigationRes, sponsorsRes, postRowsResult, supabasePostsRes] = await Promise.allSettled([
    fetchWithTimeout(`${base}/settings/site${keyParam}`, {
      headers: { Referer: PUBLIC_SITE_REFERER },
    }),
    fetchWithTimeout(`${base}:runQuery${keyParam}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: PUBLIC_SITE_REFERER,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'categories' }],
          limit: 50,
        },
      }),
    }),
    fetchWithTimeout(`${base}:runQuery${keyParam}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: PUBLIC_SITE_REFERER,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'navigation' }],
          limit: 50,
        },
      }),
    }),
    fetchWithTimeout(`${base}:runQuery${keyParam}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: PUBLIC_SITE_REFERER,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'sponsors' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'isActive' },
              op: 'EQUAL',
              value: { booleanValue: true },
            },
          },
          limit: 40,
        },
      }),
    }),
    supabaseConfig.configured
      ? Promise.resolve([])
      : fetchPublishedPostPages(base, keyParam, projectId, firestoreDatabaseId),
    listCutoverPosts({ env: supabaseEnv, status: 'published', limit: 1000 }),
  ]);

  const supabaseAvailable =
    supabasePostsRes.status === 'fulfilled' && supabasePostsRes.value.configured;
  const supabaseRows = supabaseAvailable ? supabasePostsRes.value.rows : [];
  if (supabaseConfig.configured && !supabaseAvailable) {
    const reason =
      supabasePostsRes.status === 'rejected'
        ? supabasePostsRes.reason
        : new Error('Supabase is configured but its public article query was unavailable.');
    console.error('[TrendKhabar SEO] Supabase public-post query failed.', reason);
    throw reason;
  }

  if (postRowsResult.status === 'rejected' && !supabaseAvailable) {
    const reason = postRowsResult.reason;
    const stale = cachedSnapshot || lastKnownGoodSnapshot;
    if (isQuotaError(reason)) {
      const retryMs =
        reason instanceof FirestoreQuotaError ? reason.retryAfterMs : QUOTA_COOLDOWN_DEFAULT_MS;
      enterQuotaCooldown(retryMs, reason.message);
      if (stale) {
        return stale;
      }
      throw reason;
    }
    if (stale && Date.now() - stale.fetchedAtMs < STALE_FALLBACK_MAX_AGE_MS) {
      return stale;
    }
    console.error('[TrendKhabar SEO] Firestore published-post sitemap query failed.', reason);
    throw reason;
  }

  for (const res of [settingsRes, categoriesRes, navigationRes, sponsorsRes]) {
    if (res.status === 'fulfilled' && res.value.status === 429) {
      const responseBody = await res.value.text().catch(() => '');
      const summary = summarizeFirestoreErrorBody(responseBody);
      enterQuotaCooldown(
        parseRetryAfterMs(res.value.headers.get('Retry-After')),
        summary ? `auxiliary SEO query returned 429: ${summary}` : 'auxiliary SEO query returned 429',
      );
      break;
    }
  }

  const priorGood = lastKnownGoodSnapshot || cachedSnapshot;
  let auxiliaryFailureCount = 0;

  let settings: FirestoreSiteSettings = { ...DEFAULT_SETTINGS };
  let settingsLoaded = false;
  if (settingsRes.status === 'fulfilled' && settingsRes.value.ok) {
    const docJson = (await settingsRes.value.json().catch(() => null)) as {
      fields?: Record<string, FirestoreFieldVal>;
    } | null;
    if (docJson?.fields) {
      settings = parseSiteSettingsFields(docJson.fields);
      cachedSiteSettingsOnly = { value: settings, fetchedAtMs: Date.now() };
      settingsLoaded = true;
    }
  } else if (settingsRes.status === 'rejected' || settingsRes.value.status !== 404) {
    auxiliaryFailureCount += 1;
  }
  if (!settingsLoaded && priorGood?.settings) {
    settings = priorGood.settings;
  }

  let categories: FirestoreCategory[] = [];
  let categoriesLoaded = false;
  if (categoriesRes.status === 'fulfilled' && categoriesRes.value.ok) {
    const rows = (await categoriesRes.value.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreFieldVal> };
    }>;
    for (const row of rows) {
      const f = row.document?.fields;
      if (!f) continue;
      const rawSlug = readStr(f, 'slug') || (row.document?.name?.split('/').pop() || '');
      const slug = normalizeCategorySlug(rawSlug, readStr(f, 'name', ''));
      if (!slug) continue;
      categories.push({
        id: slug,
        name: toTitleCase(normalizeSingleSpaces(readStr(f, 'name', slug)) || slug),
        slug,
        description: normalizeSingleSpaces(readStr(f, 'description', '')),
        displayOrder: readNum(f, 'displayOrder', 0),
      });
    }
    categories.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
    categoriesLoaded = true;
  } else {
    auxiliaryFailureCount += 1;
  }
  if (!categoriesLoaded && priorGood?.categories?.length) {
    categories = priorGood.categories;
  }
  if (categories.length === 0) {
    categories = DEFAULT_CATEGORIES_SEED.map((c) => ({ id: c.slug, ...c }));
  }

  let navigation: FirestoreNavItem[] = [];
  let navigationLoaded = false;
  if (navigationRes.status === 'fulfilled' && navigationRes.value.ok) {
    const rows = (await navigationRes.value.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreFieldVal> };
    }>;
    for (const row of rows) {
      const f = row.document?.fields;
      if (!f) continue;
      const navId = row.document?.name?.split('/').pop() || '';
      const label = normalizeSingleSpaces(readStr(f, 'label', ''));
      const href = readStr(f, 'href', '').trim();
      const rawLoc = readStr(f, 'location', 'header');
      const location: 'header' | 'footer' = rawLoc === 'footer' ? 'footer' : 'header';
      if (!navId || !label || !href || /^\/admin(?:\/|$)/i.test(href)) continue;
      navigation.push({
        id: navId,
        label,
        href,
        location,
        displayOrder: readNum(f, 'displayOrder', 0),
        isActive: readBool(f, 'isActive', true),
      });
    }
    navigation.sort((a, b) => a.location.localeCompare(b.location) || a.displayOrder - b.displayOrder);
    navigationLoaded = true;
  } else {
    auxiliaryFailureCount += 1;
  }
  if (!navigationLoaded && priorGood?.navigation?.length) {
    navigation = priorGood.navigation;
  }
  if (navigation.length === 0) {
    navigation = DEFAULT_NAVIGATION_SEED.map((n) => ({ ...n }));
  }

  const legacyPosts: FirestorePost[] = [];
  if (postRowsResult.status === 'fulfilled') {
    const rows = postRowsResult.value;
    const nowIso = new Date().toISOString();
    for (const row of rows) {
      const docObj = row.document;
      const f = docObj?.fields;
      if (!f) continue;
      const rawStatus = readStr(f, 'status', '').trim().toLowerCase();
      if (rawStatus && rawStatus !== 'published') continue;
      const slug = (readStr(f, 'slug') || (docObj?.name?.split('/').pop() || '')).trim().toLowerCase();
      if (!slug || !VALID_POST_SLUG_RE.test(slug)) continue;
      const createdAtIso = readIso(f, 'createdAt', docObj?.createTime || nowIso);
      const updatedAtIso = readIso(f, 'updatedAt', docObj?.updateTime || createdAtIso);
      const rawPublishedMs = readTimestampMs(f, 'publishedAtMs');
      const rawPublishedFieldMs = readTimestampMs(f, 'publishedAt');
      const publishedAtMs =
        rawPublishedMs !== null && rawPublishedMs > 0
          ? Math.floor(rawPublishedMs)
          : rawPublishedFieldMs !== null && rawPublishedFieldMs > 0
            ? Math.floor(rawPublishedFieldMs)
            : 0;
      const publishedAtIso = publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : createdAtIso;
      const content = readStr(f, 'content', '');
      const readTimeRaw = Math.floor(readNum(f, 'readingTimeMinutes', 0));
      legacyPosts.push({
        id: slug,
        title: normalizeSingleSpaces(readStr(f, 'title', '')),
        slug,
        excerpt: normalizeSingleSpaces(readStr(f, 'excerpt', '')),
        content,
        featuredImage: readStr(f, 'featuredImage', '').trim(),
        featuredImageAlt: normalizeSingleSpaces(readStr(f, 'featuredImageAlt', '')),
        categorySlug: normalizeCategorySlug(readStr(f, 'categorySlug', ''), readStr(f, 'categoryName', '')),
        categoryName: normalizeSingleSpaces(readStr(f, 'categoryName', '')),
        tagSlugs: readStrArray(f, 'tagSlugs'),
        tagNames: readStrArray(f, 'tagNames'),
        authorName: normalizeSingleSpaces(readStr(f, 'authorName', '')),
        authorBio: normalizeSingleSpaces(readStr(f, 'authorBio', '')),
        authorPhoto: normalizeSingleSpaces(readStr(f, 'authorPhoto', '')),
        seoTitle: normalizeSingleSpaces(readStr(f, 'seoTitle', '')),
        seoDescription: normalizeSingleSpaces(readStr(f, 'seoDescription', '')),
        publishedAtMs,
        createdAtIso,
        updatedAtIso,
        publishedAtIso,
        isBreaking: readBool(f, 'isBreaking', false),
        isTrending: readBool(f, 'isTrending', false),
        isFeatured: readBool(f, 'isFeatured', false),
        editorsChoice: readBool(f, 'editorsChoice', false),
        viewsCount: Math.max(0, Math.floor(readNum(f, 'viewsCount', 0))),
        readingTimeMinutes: readTimeRaw > 0 ? readTimeRaw : estimateReadingTimeMinutes(content),
        trendingStartedAtMs: Math.max(0, Math.floor(readNum(f, 'trendingStartedAtMs', 0))),
        trendingExpiresAtMs: Math.max(0, Math.floor(readNum(f, 'trendingExpiresAtMs', 0))),
        status: 'published',
      });
    }
  } else if (priorGood?.posts?.length) {
    auxiliaryFailureCount += 1;
    legacyPosts.push(...priorGood.posts);
  } else {
    auxiliaryFailureCount += 1;
  }

  if (supabasePostsRes.status === 'rejected') {
    auxiliaryFailureCount += 1;
  }
  const posts = mergeLegacyAndSupabasePosts(legacyPosts, supabaseRows);

  let sponsors: SponsorBanner[] = [];
  let sponsorsLoaded = false;
  if (sponsorsRes.status === 'fulfilled' && sponsorsRes.value.ok) {
    const rows = (await sponsorsRes.value.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreFieldVal> };
    }>;
    for (const row of rows) {
      const f = row.document?.fields;
      if (!f) continue;
      const id = row.document?.name?.split('/').pop() || '';
      const rawPlacement = readStr(f, 'placement', 'leaderboard');
      const placement: SponsorPlacement =
        rawPlacement === 'top-banner' ||
        rawPlacement === 'leaderboard' ||
        rawPlacement === 'sidebar-rect' ||
        rawPlacement === 'sidebar-tall' ||
        rawPlacement === 'in-article'
          ? rawPlacement
          : 'leaderboard';
      const imageUrl = readStr(f, 'imageUrl', '').trim();
      const targetUrl = readStr(f, 'targetUrl', '').trim();
      const isActive = readBool(f, 'isActive', false);
      if (!id || !isActive || !/^(https?:\/\/|\/)/i.test(imageUrl) || !targetUrl.startsWith('https://')) {
        continue;
      }
      sponsors.push({
        id,
        title: normalizeSingleSpaces(readStr(f, 'title', '')),
        placement,
        imageUrl,
        altText: normalizeSingleSpaces(readStr(f, 'altText', '')),
        targetUrl,
        badgeText: normalizeSingleSpaces(readStr(f, 'badgeText', 'Sponsored')) || 'Sponsored',
        isActive,
        advertiserName: normalizeSingleSpaces(readStr(f, 'advertiserName', '')),
        durationDays: Math.max(0, Math.round(readNum(f, 'durationDays', 0))),
        startAtMs: Math.max(0, Math.round(readNum(f, 'startAtMs', 0))),
        endAtMs: Math.max(0, Math.round(readNum(f, 'endAtMs', 0))),
        priority: Math.min(100, Math.max(1, Math.round(readNum(f, 'priority', 50)))),
      });
    }
    sponsors.sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50));
    sponsorsLoaded = true;
  } else {
    auxiliaryFailureCount += 1;
  }
  if (!sponsorsLoaded && priorGood?.sponsors) {
    sponsors = priorGood.sponsors;
  }

  const nextSnapshot: PublicCatalogSnapshot = {
    fetchedAtMs: Date.now(),
    settings,
    categories,
    navigation,
    posts,
    sponsors,
    ...(auxiliaryFailureCount > 0 ? { degraded: true } : {}),
  };
  cachedSnapshot = nextSnapshot;
  if (!nextSnapshot.degraded) {
    lastKnownGoodSnapshot = nextSnapshot;
  }
  return nextSnapshot;
}

// ============================================================================
// XML, MARKDOWN (LLMS.TXT), ROBOTS.TXT, AND HTML HEAD GENERATORS
// ============================================================================
function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}


function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function resolvePublicImageUrl(rawUrl: string, baseUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || /^(?:data|blob):/i.test(trimmed)) return `${baseUrl}/Khabar-01.png`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${baseUrl}${trimmed}`;
  return `${baseUrl}/${trimmed}`;
}

export const PRODUCTION_CANONICAL_ORIGIN = 'https://www.trendkhabar.com';

export function buildRobotsTxt(_baseUrl?: string): string {
  return [
    '# Trend Khabar — Search & News Crawler Policy',
    'User-agent: Googlebot-News',
    'Allow: /',
    'Allow: /assets/',
    'Allow: /api/media/',
    'Allow: /cdn-cgi/image/',
    'Disallow: /cdn-cgi/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    'User-agent: Googlebot',
    'Allow: /',
    'Allow: /assets/',
    'Allow: /api/media/',
    'Allow: /cdn-cgi/image/',
    'Disallow: /cdn-cgi/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    'User-agent: Googlebot-Image',
    'Allow: /',
    'Allow: /assets/',
    'Allow: /api/media/',
    'Allow: /cdn-cgi/image/',
    'Disallow: /cdn-cgi/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    'User-agent: Google-InspectionTool',
    'Allow: /',
    'Allow: /assets/',
    'Allow: /api/media/',
    'Allow: /cdn-cgi/image/',
    'Disallow: /cdn-cgi/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    'User-agent: *',
    'Allow: /',
    'Allow: /assets/',
    'Allow: /api/media/',
    'Allow: /cdn-cgi/image/',
    'Disallow: /cdn-cgi/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /api/',
    '',
    'Sitemap: https://www.trendkhabar.com/sitemap.xml',
    'Sitemap: https://www.trendkhabar.com/news-sitemap.xml',
    '',
  ].join('\n');
}
export function buildSitemapXml(baseUrl: string, snap: PublicCatalogSnapshot, page?: number): string {
  const normalizedBaseUrl = (baseUrl || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');
  const todayIso = new Date().toISOString();
  const latestContentModIso = snap.posts[0]?.updatedAtIso || snap.posts[0]?.publishedAtIso || '';
  const staticUrls: Array<{ path: string; lastmod?: string; changefreq: string; priority: string }> = [
    { path: '/', lastmod: latestContentModIso || undefined, changefreq: 'hourly', priority: '1.0' },
    { path: '/latest', lastmod: latestContentModIso || undefined, changefreq: 'hourly', priority: '0.9' },
    { path: '/about', changefreq: 'monthly', priority: '0.6' },
    { path: '/editorial-policy', changefreq: 'monthly', priority: '0.6' },
    { path: '/contact', changefreq: 'monthly', priority: '0.5' },
    { path: '/privacy-policy', changefreq: 'monthly', priority: '0.4' },
    { path: '/terms', changefreq: 'monthly', priority: '0.4' },
    { path: '/disclaimer', changefreq: 'monthly', priority: '0.4' },
  ];

  const publishedPosts = snap.posts.filter((post) => {
    const status = typeof post.status === 'string' ? post.status.trim().toLowerCase() : '';
    if (status && status !== 'published') return false;
    const slug = typeof post.slug === 'string' ? post.slug.trim().toLowerCase() : '';
    return Boolean(slug && VALID_POST_SLUG_RE.test(slug) && !isSlugDeleted(slug));
  });

  // Include only active categories that have at least 1 published post
  const categoryUrls = snap.categories
    .filter((cat) => {
      const catSlug = (cat.slug || '').trim().toLowerCase();
      if (!catSlug || !VALID_POST_SLUG_RE.test(catSlug)) return false;
      return publishedPosts.some((p) => matchesCategorySlugOrName(p, catSlug, cat.name));
    })
    .map((cat) => {
      const catSlug = cat.slug.trim().toLowerCase();
      const latestInCat = publishedPosts.find((p) =>
        matchesCategorySlugOrName(p, catSlug, cat.name),
      );
      return {
        path: `/category/${encodeURIComponent(catSlug)}`,
        lastmod: latestInCat?.updatedAtIso || latestInCat?.publishedAtIso || todayIso,
        changefreq: 'daily',
        priority: '0.8',
      };
    });

  const authorsSeen = new Map<string, string>();
  for (const post of publishedPosts) {
    const aSlug = resolvePostAuthor(post, snap.settings).slug;
    if (aSlug && !authorsSeen.has(aSlug)) {
      authorsSeen.set(aSlug, post.updatedAtIso || post.publishedAtIso || todayIso);
    }
  }
  const authorUrls = Array.from(authorsSeen.entries()).map(([aSlug, lastmod]) => ({
    path: `/author/${encodeURIComponent(aSlug)}`,
    lastmod,
    changefreq: 'weekly',
    priority: '0.6',
  }));

  const articleUrls = publishedPosts.map((post) => ({
    path: `/post/${encodeURIComponent(post.slug.trim().toLowerCase())}`,
    lastmod: post.updatedAtIso || post.publishedAtIso || todayIso,
    changefreq: 'daily',
    priority: post.isTrending ? '0.9' : '0.8',
  }));

  const seenLocs = new Set<string>();
  const entries: Array<{ path: string; lastmod?: string; changefreq: string; priority: string }> = [];
  for (const item of [...staticUrls, ...categoryUrls, ...authorUrls, ...articleUrls]) {
    const loc = `${normalizedBaseUrl}${item.path}`;
    if (seenLocs.has(loc)) continue;
    seenLocs.add(loc);
    entries.push(item);
  }

  const sitemapPageSize = 45_000;

  if (page === undefined && entries.length > 50_000) {
    const sitemapCount = Math.ceil(entries.length / sitemapPageSize);
    const sitemapRows = Array.from({ length: sitemapCount }, (_, index) => {
      const shardSlice = entries.slice(index * sitemapPageSize, (index + 1) * sitemapPageSize);
      const shardLastmod = shardSlice[0]?.lastmod || todayIso;
      return `  <sitemap>\n    <loc>${escapeXml(`${normalizedBaseUrl}/sitemap-${index + 1}.xml`)}</loc>\n    <lastmod>${escapeXml(shardLastmod)}</lastmod>\n  </sitemap>`;
    }).join('\n');
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      sitemapRows,
      '</sitemapindex>',
      '',
    ].join('\n');
  }

  const sitemapEntries = page === undefined
    ? entries
    : entries.slice(Math.max(0, page) * sitemapPageSize, (Math.max(0, page) + 1) * sitemapPageSize);

  const xmlRows = sitemapEntries
    .map((entry) => {
      const lastmodLine = entry.lastmod
        ? `\n    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`
        : '';
      return `  <url>\n    <loc>${escapeXml(`${normalizedBaseUrl}${entry.path}`)}</loc>${lastmodLine}\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    xmlRows,
    '</urlset>',
    '',
  ].join('\n');
}

export interface NewsSitemapStats {
  totalPosts: number;
  publishedEligibleCount: number;
  recentNewsCount: number;
  olderPublishedCount: number;
  excludedCount: number;
  isEmpty: boolean;
  diagnostic: string;
}

export interface NewsSitemapResult {
  xml: string;
  stats: NewsSitemapStats;
}

const NEWS_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_NEWS_SITEMAP_URLS = 1_000;

function resolvePostPublicationMs(post: FirestorePost): number {
  if (typeof post.publishedAtMs === 'number' && Number.isFinite(post.publishedAtMs) && post.publishedAtMs > 0) {
    return post.publishedAtMs;
  }
  if (post.publishedAtIso) {
    const parsed = Date.parse(post.publishedAtIso);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

export function buildNewsSitemapResult(
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  nowMs = Date.now(),
): NewsSitemapResult {
  const cutoffMs = nowMs - NEWS_WINDOW_MS;
  const pubName = normalizeNewsText(snap.settings.siteName || 'Trend Khabar') || 'Trend Khabar';
  const normalizedBaseUrl = (baseUrl || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');

  const eligiblePosts: Array<{
    post: FirestorePost;
    slug: string;
    title: string;
    publicationMs: number;
  }> = [];
  const seenSlugs = new Set<string>();

  for (const post of snap.posts) {
    const status = typeof post.status === 'string' ? post.status.trim().toLowerCase() : '';
    if (status && status !== 'published') continue;

    // Never advertise an image-only or empty article as a fresh Google News story.
    const readableBody = stripHtmlToPlainText(typeof post.content === 'string' ? post.content : '');
    if (!readableBody) continue;

    const slug = typeof post.slug === 'string' ? post.slug.trim().toLowerCase() : '';
    if (!slug || !VALID_POST_SLUG_RE.test(slug) || isSlugDeleted(slug) || seenSlugs.has(slug)) continue;

    const title = typeof post.title === 'string' ? normalizeNewsText(post.title) : '';
    if (!title) continue;

    const publicationMs = resolvePostPublicationMs(post);
    if (!Number.isFinite(publicationMs) || publicationMs <= 0 || publicationMs > nowMs) continue;

    seenSlugs.add(slug);
    eligiblePosts.push({ post, slug, title, publicationMs });
  }

  eligiblePosts.sort((a, b) => b.publicationMs - a.publicationMs);

  // Google News sitemaps must strictly contain ONLY articles published within the last 48 hours.
  // Older published articles automatically drop out of /news-sitemap.xml while remaining in /sitemap.xml.
  const recentNewsPosts = eligiblePosts
    .filter((item) => item.publicationMs >= cutoffMs)
    .slice(0, MAX_NEWS_SITEMAP_URLS);

  const olderPublishedPosts = eligiblePosts.filter((item) => item.publicationMs < cutoffMs);
  const olderPublishedCount = olderPublishedPosts.length;

  const newsXmlRows = recentNewsPosts
    .map((item) => {
      const publicationDate = new Date(item.publicationMs).toISOString();
      return [
        '  <url>',
        `    <loc>${escapeXml(`${normalizedBaseUrl}/post/${encodeURIComponent(item.slug)}`)}</loc>`,
        '    <news:news>',
        '      <news:publication>',
        `        <news:name>${escapeXml(pubName)}</news:name>`,
        '        <news:language>en</news:language>',
        '      </news:publication>',
        `      <news:publication_date>${escapeXml(publicationDate)}</news:publication_date>`,
        `      <news:title>${escapeXml(item.title)}</news:title>`,
        '    </news:news>',
        '  </url>',
      ].join('\n');
    })
    .join('\n');

  const publishedEligibleCount = eligiblePosts.length;
  const recentNewsCount = recentNewsPosts.length;
  const excludedCount = Math.max(0, snap.posts.length - recentNewsCount);
  const isEmpty = recentNewsCount === 0;

  const diagnostic = publishedEligibleCount === 0
    ? 'No published eligible news articles found. Serving the regular sitemap as a valid fallback.'
    : isEmpty
      ? `No articles published within the last 48 hours. Serving the regular sitemap as a valid fallback; ${olderPublishedCount} older article(s) remain in /sitemap.xml.`
      : `OK: ${recentNewsCount} article(s) published within the last 48 hours; ${olderPublishedCount} older article(s) remain exclusively in /sitemap.xml.`;

  // A Google News sitemap must contain only articles published in the last 48 hours.
  // When there are no qualifying stories, serve the regular sitemap instead of an
  // empty <urlset>; Search Console rejects empty sitemaps because they contain no <url>.
  const xml = recentNewsPosts.length > 0
    ? [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">',
        newsXmlRows,
        '</urlset>',
        '',
      ].join('\n')
    : buildSitemapXml(normalizedBaseUrl, snap);
  return {
    xml,
    stats: {
      totalPosts: snap.posts.length,
      publishedEligibleCount,
      recentNewsCount,
      olderPublishedCount,
      excludedCount,
      isEmpty,
      diagnostic,
    },
  };
}

export function buildNewsSitemapXml(
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  nowMs = Date.now(),
): string {
  return buildNewsSitemapResult(baseUrl, snap, nowMs).xml;
}

export interface XmlSitemapHealthAuditResult extends SitemapHealthReport {
  ok: boolean;
  mainSitemapOk: boolean;
  mainSitemapDuplicates: number;
  newsSitemapOk: boolean;
  newsSitemapExpiredCount: number;
  robotsTxtOk: boolean;
  mainLocs: string[];
  newsLocs: string[];
}

export function auditXmlSitemapsAndRobots(
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  nowMs = Date.now(),
): XmlSitemapHealthAuditResult {
  const normalizedBaseUrl = (baseUrl || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');
  const issues: string[] = [];
  const mainXml = buildSitemapXml(normalizedBaseUrl, snap);
  const newsSitemapResult = buildNewsSitemapResult(normalizedBaseUrl, snap, nowMs);
  const { xml: newsXml } = newsSitemapResult;
  const robotsTxt = buildRobotsTxt(normalizedBaseUrl);

  const extractLocs = (xml: string): string[] => {
    const out: string[] = [];
    const re = /<loc>([\s\S]*?)<\/loc>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml)) !== null) {
      const val = (m[1] || '').trim();
      if (val) out.push(val);
    }
    return out;
  };

  const mainLocs = extractLocs(mainXml);
  const uniqueMain = new Set(mainLocs);
  const mainDuplicates = Math.max(0, mainLocs.length - uniqueMain.size);
  const mainHasRoot = mainXml.includes('<?xml') && (mainXml.includes('<urlset') || mainXml.includes('<sitemapindex'));
  const mainHasUnescapedAmp = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(mainXml);
  const forbiddenLocs = mainLocs.filter(
    (loc) => loc.includes('/admin') || loc.includes('/search') || loc.includes('/404'),
  );
  const forbiddenRouteCount = forbiddenLocs.length;
  const mainHasForbiddenRoute = forbiddenRouteCount > 0;
  if (!mainHasRoot) issues.push('/sitemap.xml is missing valid XML root element.');
  if (mainHasUnescapedAmp) issues.push('/sitemap.xml contains unescaped XML ampersand characters.');
  if (mainDuplicates > 0) issues.push(`/sitemap.xml contains ${mainDuplicates} duplicate canonical URL(s).`);
  if (mainHasForbiddenRoute) issues.push('/sitemap.xml includes private or noindex routes (/admin or /search).');
  if (mainLocs.length === 0) issues.push('/sitemap.xml contains zero <loc> entries.');

  const newsLocs = extractLocs(newsXml);
  const uniqueNews = new Set(newsLocs);
  const newsHasGoogleNewsNamespace = newsXml.includes('sitemap-news/0.9');
  const newsUsesRegularFallback = newsSitemapResult.stats.isEmpty && !newsHasGoogleNewsNamespace;
  const newsHasRoot = newsXml.includes('<?xml') && newsXml.includes('<urlset') &&
    (newsHasGoogleNewsNamespace || (newsUsesRegularFallback && newsLocs.length > 0));
  const newsHasUnescapedAmp = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(newsXml);
  if (!newsHasRoot) issues.push('/news-sitemap.xml is missing a valid XML root or URL entries.');
  if (newsHasUnescapedAmp) issues.push('/news-sitemap.xml contains unescaped XML ampersand characters.');
  if (newsLocs.length !== uniqueNews.size) issues.push('/news-sitemap.xml contains duplicate URLs.');

  const cutoffMs = nowMs - NEWS_WINDOW_MS;
  let newsSitemapExpiredCount = 0;
  const pubDateRe = /<news:publication_date>([\s\S]*?)<\/news:publication_date>/gi;
  let pdMatch: RegExpExecArray | null;
  while ((pdMatch = pubDateRe.exec(newsXml)) !== null) {
    const ms = Date.parse((pdMatch[1] || '').trim());
    if (!Number.isFinite(ms) || ms < cutoffMs || ms > nowMs) {
      newsSitemapExpiredCount += 1;
    }
  }
  if (newsSitemapExpiredCount > 0) {
    issues.push(`/news-sitemap.xml contains ${newsSitemapExpiredCount} article(s) outside the 48-hour freshness window.`);
  }
  if (!newsUsesRegularFallback && newsLocs.length > 0 &&
      (!newsXml.includes('<news:name>') || !newsXml.includes('<news:language>en</news:language>'))) {
    issues.push('/news-sitemap.xml entries missing publication name or language metadata.');
  }

  const robotsAllowsGooglebot =
    /User-agent:\s*Googlebot[\s\S]*?Allow:\s*\/\b/i.test(robotsTxt) &&
    !/User-agent:\s*Googlebot[\s\S]*?Disallow:\s*\/\s*$/im.test(robotsTxt);
  const robotsAllowsInspectionTool =
    /User-agent:\s*Google-InspectionTool[\s\S]*?Allow:\s*\/\b/i.test(robotsTxt);
  const robotsHasSitemaps =
    robotsTxt.includes('/sitemap.xml') && robotsTxt.includes('/news-sitemap.xml');
  if (!robotsAllowsGooglebot) issues.push('robots.txt does not explicitly allow Googlebot on /.');
  if (!robotsAllowsInspectionTool) issues.push('robots.txt does not explicitly allow Google-InspectionTool.');
  if (!robotsHasSitemaps) issues.push('robots.txt is missing Sitemap declarations for /sitemap.xml or /news-sitemap.xml.');

  const mainSitemapOk = mainHasRoot && !mainHasUnescapedAmp && mainDuplicates === 0 && !mainHasForbiddenRoute && mainLocs.length > 0;
  const newsSitemapOk = newsHasRoot && !newsHasUnescapedAmp && newsLocs.length === uniqueNews.size && newsSitemapExpiredCount === 0;
  const robotsTxtOk = robotsAllowsGooglebot && robotsAllowsInspectionTool && robotsHasSitemaps;
  const healthy = issues.length === 0;

  return {
    checkedAtMs: nowMs,
    healthy,
    ok: healthy,
    mainSitemapUrl: `${normalizedBaseUrl}/sitemap.xml`,
    newsSitemapUrl: `${normalizedBaseUrl}/news-sitemap.xml`,
    mainSitemapOk,
    mainSitemapUrlCount: mainLocs.length,
    mainSitemapDuplicates: mainDuplicates,
    duplicateCount: mainDuplicates,
    newsSitemapOk,
    newsSitemapUrlCount: newsLocs.length,
    newsSitemapExpiredCount,
    expiredInNewsCount: newsSitemapExpiredCount,
    forbiddenRouteCount,
    robotsTxtOk,
    robotsAllowsGooglebot,
    robotsAllowsInspectionTool,
    robotsHasSitemaps,
    issues,
    mainLocs,
    newsLocs,
  };
}

function inferRssImageMimeType(imageUrl: string): string | undefined {
  const cleanPath = imageUrl.split('?')[0].split('#')[0].toLowerCase();
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.gif')) return 'image/gif';
  if (cleanPath.endsWith('.avif')) return 'image/avif';
  return undefined;
}

export function buildRssXml(baseUrl: string, snap: PublicCatalogSnapshot): string {
  const siteName = normalizeNewsText(snap.settings.siteName) || 'Trend Khabar';
  const siteDesc = normalizeNewsText(formatMetaDescription(snap.settings.defaultSeoDescription, '', 200)) || 'Latest news and analysis from Trend Khabar.';
  const nowRfc822 = new Date().toUTCString();
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const latestPosts = snap.posts
    .filter((post) => {
      const status = typeof post.status === 'string' ? post.status.trim().toLowerCase() : '';
      if (status && status !== 'published') return false;
      const slug = typeof post.slug === 'string' ? post.slug.trim().toLowerCase() : '';
      const title = typeof post.title === 'string' ? normalizeNewsText(post.title) : '';
      return Boolean(slug && VALID_POST_SLUG_RE.test(slug) && !isSlugDeleted(slug) && title);
    })
    .slice(0, 50);

  const itemsXml = latestPosts
    .map((post) => {
      const slug = post.slug.trim().toLowerCase();
      const postTitle = normalizeNewsText(post.title);
      const postUrl = `${normalizedBase}/post/${encodeURIComponent(slug)}`;
      const parsedPub = Date.parse(post.publishedAtIso || '');
      const parsedCreated = Date.parse(post.createdAtIso || '');
      const rawTs =
        (typeof post.publishedAtMs === 'number' && Number.isFinite(post.publishedAtMs) && post.publishedAtMs > 0
          ? post.publishedAtMs
          : 0) ||
        (Number.isFinite(parsedPub) && parsedPub > 0 ? parsedPub : 0) ||
        (Number.isFinite(parsedCreated) && parsedCreated > 0 ? parsedCreated : 0) ||
        Date.now();
      const pubDate = new Date(rawTs).toUTCString();
      const author = resolvePostAuthor(post, snap.settings);
      const rawExcerpt = post.excerpt || stripHtmlToPlainText(post.content).slice(0, 300) || postTitle;
      const cleanExcerpt = normalizeNewsText(rawExcerpt) || postTitle;
      const categoryName = normalizeNewsText(post.categoryName) || 'News';

      const rawFeatured = (post.featuredImage || '').trim();
      const hasValidFeaturedImg = Boolean(rawFeatured && !/^(?:data|blob):/i.test(rawFeatured));
      const resolvedImg = hasValidFeaturedImg ? resolvePublicImageUrl(rawFeatured, normalizedBase) : '';
      const isHttpImg = /^https?:\/\//i.test(resolvedImg);
      const inferredMime = isHttpImg ? inferRssImageMimeType(resolvedImg) : undefined;
      const typeAttr = inferredMime ? ` type="${inferredMime}"` : '';
      const mediaTag = isHttpImg
        ? `\n      <media:content url="${escapeXml(resolvedImg)}" medium="image"${typeAttr} />`
        : '';

      return [
        '    <item>',
        `      <title>${escapeXml(postTitle)}</title>`,
        `      <link>${escapeXml(postUrl)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(postUrl)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <dc:creator>${escapeXml(normalizeNewsText(author.name) || 'Editorial Desk')}</dc:creator>`,
        `      <category>${escapeXml(categoryName)}</category>`,
        `      <description>${escapeXml(cleanExcerpt)}</description>${mediaTag}`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    `    <title>${escapeXml(siteName)}</title>`,
    `    <link>${escapeXml(normalizedBase)}</link>`,
    `    <description>${escapeXml(siteDesc)}</description>`,
    `    <language>en</language>`,
    `    <lastBuildDate>${nowRfc822}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(`${normalizedBase}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
    ...(itemsXml ? [itemsXml] : []),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export function buildLlmsTxt(baseUrl: string, snap: PublicCatalogSnapshot): string {
  const siteName = snap.settings.siteName || 'Trend Khabar';
  const lines: string[] = [
    `# ${siteName}`,
    '',
    `> ${snap.settings.tagline}. ${snap.settings.defaultSeoDescription}`,
    '',
    `${snap.settings.footerAbout}`,
    '',
    `- Full AI Digest: [llms-full.txt](${baseUrl}/llms-full.txt)`,
    `- XML Sitemap: [sitemap.xml](${baseUrl}/sitemap.xml)`,
    `- News Sitemap: [news-sitemap.xml](${baseUrl}/news-sitemap.xml)`,
    `- RSS Feed: [rss.xml](${baseUrl}/rss.xml)`,
    '',
    '## Editorial Standards & Publication Info',
    '',
    `- [About ${siteName}](${baseUrl}/about): Publication overview, mission, coverage desks, and editorial leadership.`,
    `- [Editorial Policy & Standards](${baseUrl}/editorial-policy): Primary-source verification, attribution rules, independence charter, and corrections policy.`,
    `- [Contact the Newsroom](${baseUrl}/contact): Press office, corrections desk, and editorial inquiries (${snap.settings.contactEmail}).`,
    `- [Latest News](${baseUrl}/latest): Chronological archive of all published articles.`,
    '',
    '## Coverage Categories',
    '',
    ...snap.categories
      .filter((cat) => snap.posts.some((p) => matchesCategorySlugOrName(p, cat.slug, cat.name)))
      .map(
        (cat) =>
          `- [${toTitleCase(cat.name)}](${baseUrl}/category/${cat.slug}): ${cat.description || `${toTitleCase(cat.name)} news and reporting.`}`,
      ),
    '',
    '## Latest News Headlines',
    '',
  ];

  const latestPosts = snap.posts.slice(0, 30);
  if (latestPosts.length === 0) {
    lines.push('- No published articles available yet.');
  } else {
    for (const post of latestPosts) {
      const summary = post.excerpt || stripHtmlToPlainText(post.content).slice(0, 220);
      const dateStr = (post.publishedAtIso || post.createdAtIso).slice(0, 10);
      const author = resolvePostAuthor(post, snap.settings);
      lines.push(
        `- [${post.title}](${baseUrl}/post/${post.slug}): ${summary} (${post.categoryName || 'News'}, ${dateStr}, by ${author.name})`,
      );
    }
  }

  const authors = new Map<string, string>();
  for (const post of snap.posts) {
    const author = resolvePostAuthor(post, snap.settings);
    if (!authors.has(author.slug)) authors.set(author.slug, author.name);
  }
  if (authors.size > 0) {
    lines.push('', '## Journalists & Authors', '');
    for (const [aSlug, aName] of authors.entries()) {
      lines.push(`- [${aName}](${baseUrl}/author/${aSlug}): Articles and investigative dispatches by ${aName}.`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function buildLlmsFullTxt(baseUrl: string, snap: PublicCatalogSnapshot): string {
  const siteName = snap.settings.siteName || 'Trend Khabar';
  const lines: string[] = [
    `# ${siteName} — Complete Newsroom & Article Digest`,
    '',
    `> ${snap.settings.tagline}`,
    '',
    `Canonical Origin: ${baseUrl}`,
    `Editorial Contact: ${snap.settings.contactEmail}`,
    `Standards & Corrections: ${baseUrl}/editorial-policy`,
    `Concise Index: ${baseUrl}/llms.txt`,
    '',
    '## Publication Charter',
    '',
    snap.settings.footerAbout,
    '',
    'Every report published by this newsroom undergoes source verification, factual review, and transparent timestamped corrections when updates are required.',
    '',
    '## Editorial Sections',
    '',
    ...snap.categories
      .filter((cat) => snap.posts.some((p) => matchesCategorySlugOrName(p, cat.slug, cat.name)))
      .map(
        (cat) =>
          `- **${toTitleCase(cat.name)}** (${baseUrl}/category/${cat.slug}): ${cat.description || `${toTitleCase(cat.name)} news and reporting.`}`,
      ),
    '',
    '## Full Article Archive Digest',
    '',
  ];

  const digestPosts = snap.posts.slice(0, 40);
  for (const post of digestPosts) {
    const plainBody = stripHtmlToPlainText(post.content).slice(0, 3500);
    const author = resolvePostAuthor(post, snap.settings);
    const cleanTags = normalizeTagList(post.tagNames, post.tagSlugs).map((t) => t.name);
    lines.push(
      `### ${post.title}`,
      '',
      `- URL: ${baseUrl}/post/${post.slug}`,
      `- Section: ${post.categoryName || 'News'}`,
      `- Author: ${author.name} (${baseUrl}/author/${author.slug})`,
      `- Published: ${post.publishedAtIso}`,
      `- Updated: ${post.updatedAtIso}`,
      ...(cleanTags.length > 0 ? [`- Topics: ${cleanTags.join(', ')}`] : []),
      '',
      post.excerpt ? `**Summary:** ${post.excerpt}` : '',
      '',
      plainBody,
      '',
      '---',
      '',
    );
  }

  return lines.join('\n');
}

function normalizeGa4Id(raw?: string): string {
  const t = (raw || '').trim();
  return /^G-[A-Z0-9]{4,20}$/i.test(t) ? t.toUpperCase() : '';
}

function normalizeGscToken(raw?: string): string {
  const t = (raw || '').trim();
  if (!t) return '';
  const m = t.match(/content\s*=\s*["']([^"']+)["']/i);
  const token = (m ? m[1] : t).trim();
  return /^[A-Za-z0-9_-]{6,160}$/.test(token) ? token : '';
}

export function routeExistsInSnapshot(
  rawPathname: string,
  snap: PublicCatalogSnapshot,
): boolean {
  const clean = rawPathname.split('?')[0] || '/';
  const decodedPath = safeDecodeSegment(clean);
  const pathname = (decodedPath.length > 1 ? decodedPath.replace(/\/+$/, '') : decodedPath || '/').toLowerCase();
  if (
    [
      '/',
      '/admin',
      '/latest',
      '/trending',
      '/search',
      '/about',
      '/contact',
      '/privacy-policy',
      '/terms',
      '/editorial-policy',
      '/disclaimer',
    ].includes(pathname) ||
    pathname.startsWith('/admin/')
  ) {
    return true;
  }

  const articleMatch = pathname.match(/^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/([^/]+)$/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[1] || '').toLowerCase();
    if (isSlugDeleted(slug)) return false;
    return snap.posts.some((post) => post.slug.trim().toLowerCase() === slug);
  }

  const categoryMatch = pathname.match(/^\/category\/([^/]+)$/);
  if (categoryMatch) {
    const slug = safeDecodeSegment(categoryMatch[1] || '').toLowerCase();
    return snap.categories.some((cat) => cat.slug.trim().toLowerCase() === slug);
  }

  const authorMatch = pathname.match(/^\/author\/([^/]+)$/);
  if (authorMatch) {
    const slug = safeDecodeSegment(authorMatch[1] || '').toLowerCase();
    const targetSlug =
      slug === 'admin'
        ? authorToSlug(snap.settings.defaultAuthorName || DEFAULT_PUBLIC_AUTHOR.name)
        : slug;
    return snap.posts.some((post) => resolvePostAuthor(post, snap.settings).slug === targetSlug);
  }

  return false;
}

export function resolveRouteHttpStatus(
  rawPathname: string,
  snap: PublicCatalogSnapshot,
): 200 | 404 | 410 {
  if (routeExistsInSnapshot(rawPathname, snap)) {
    return 200;
  }
  const clean = rawPathname.split('?')[0] || '/';
  const decodedPath = safeDecodeSegment(clean);
  const pathname = (decodedPath.length > 1 ? decodedPath.replace(/\/+$/, '') : decodedPath || '/').toLowerCase();
  const articleMatch = pathname.match(/^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/([^/]+)$/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[1] || '').toLowerCase();
    if (isSlugDeleted(slug)) {
      return 410;
    }
  }
  return 404;
}

function toPublicCategory(cat: FirestoreCategory, postCount?: number): Category {
  const cleanSlug = normalizeCategorySlug(cat.slug, cat.name);
  return {
    id: cat.id || cleanSlug,
    name: toTitleCase(cat.name || cleanSlug.replace(/-/g, ' ')),
    slug: cleanSlug,
    description: cat.description,
    displayOrder: cat.displayOrder,
    ...(typeof postCount === 'number' ? { postCount } : {}),
  };
}

function toPublicArticle(
  post: FirestorePost,
  catMap: Map<string, Category>,
  nowMs: number,
  settings: FirestoreSiteSettings,
  includeBodyHtml = true,
): Article {
  const expiresMs = post.trendingExpiresAtMs || 0;
  const startedMs = post.trendingStartedAtMs || 0;
  const isTrendingActive = Boolean(post.isTrending && expiresMs > nowMs);
  const diffMs = Math.max(0, expiresMs - nowMs);
  const dayMs = 24 * 60 * 60 * 1000;
  const remainingHours = isTrendingActive ? Math.ceil(diffMs / (60 * 60 * 1000)) : 0;
  const remainingDays = isTrendingActive ? Math.ceil(diffMs / dayMs) : 0;

  const categoryObj: Category | null = post.categorySlug
    ? catMap.get(post.categorySlug) || {
        id: post.categorySlug,
        name: post.categoryName || post.categorySlug,
        slug: post.categorySlug,
        description: '',
        displayOrder: 0,
      }
    : null;

  const tags: Tag[] = normalizeTagList(post.tagNames, post.tagSlugs);

  const createdMs = Date.parse(post.createdAtIso) || nowMs;
  const effectivePublishedMs = post.publishedAtMs > 0 ? post.publishedAtMs : createdMs;
  const cleanedCaption = cleanImageCaption(post.featuredImageAlt);
  // Listing cards and shared bootstrap data only need excerpts and metadata.
  // Avoid sanitizing and serializing full article bodies into every repeated SSR list.
  const sanitizedContent = includeBodyHtml
    ? cleanArticleBodyHtml(post.content, post.title, post.featuredImageAlt)
    : '';
  const resolvedAuthor = resolvePostAuthor(post, settings);

  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    content: sanitizedContent,
    featuredImage: post.featuredImage,
    featuredImageAlt: cleanedCaption,
    categoryId: post.categorySlug || null,
    categorySlug: post.categorySlug,
    categoryName: post.categoryName || categoryObj?.name || '',
    authorUid: 'editorial-desk',
    authorName: resolvedAuthor.name,
    authorEmail: '',
    authorBio: resolvedAuthor.bio,
    authorPhoto: resolvedAuthor.photo,
    status: 'published',
    isTrending: post.isTrending,
    isTrendingActive,
    trendingStartedAt: startedMs > 0 ? new Date(startedMs).toISOString() : null,
    trendingExpiresAt: expiresMs > 0 ? new Date(expiresMs).toISOString() : null,
    trendingStartedAtMs: startedMs,
    trendingExpiresAtMs: expiresMs,
    trendingRemainingDays: remainingDays,
    trendingRemainingHours: remainingHours,
    isBreaking: post.isBreaking,
    isFeatured: post.isFeatured,
    editorsChoice: post.editorsChoice,
    seoTitle: post.seoTitle,
    seoDescription: post.seoDescription,
    readingTimeMinutes: post.readingTimeMinutes || 3,
    viewsCount: post.viewsCount || 0,
    hasViewData: post.viewsCount > 0,
    scheduledFor: null,
    scheduledForMs: 0,
    publishedAt: post.publishedAtIso || post.createdAtIso,
    publishedAtMs: effectivePublishedMs,
    updatedAt: post.updatedAtIso || post.publishedAtIso || post.createdAtIso,
    createdAt: post.createdAtIso,
    category: categoryObj,
    tags,
  };
}

export function snapshotToArticles(
  snap: PublicCatalogSnapshot,
  nowMs = Date.now(),
  includeBodyHtml = true,
): Article[] {
  const catMap = new Map<string, Category>();
  for (const cat of snap.categories) {
    catMap.set(cat.slug, toPublicCategory(cat));
  }
  return snap.posts.map((post) => toPublicArticle(post, catMap, nowMs, snap.settings, includeBodyHtml));
}

function buildBootstrapFromSnapshot(
  snap: PublicCatalogSnapshot,
  articles: Article[],
): BootstrapData {
  // Compute published post count per category and hide empty categories from public nav/footer/ribbon
  const activeCategories = snap.categories
    .map((cat) => {
      const count = articles.filter((a) => matchesCategorySlugOrName(a, cat.slug, cat.name)).length;
      return toPublicCategory(cat, count);
    })
    .filter((cat) => (cat.postCount || 0) > 0);
  const activeCatSlugs = new Set(activeCategories.map((c) => c.slug));

  const navigation: NavItem[] = snap.navigation
    .filter((n) => {
      const href = (n.href || '').trim();
      if (/^\/admin(?:\/|$)/i.test(href)) return false;
      const catMatch = href.match(/^\/category\/([^/?#]+)/i);
      if (catMatch) {
        const catSlug = normalizeCategorySlug(safeDecodeSegment(catMatch[1]));
        if (!activeCatSlugs.has(catSlug)) return false;
      }
      return true;
    })
    .map((n) => ({
      id: n.id,
      label: n.label,
      href: n.href,
      location: n.location,
      displayOrder: n.displayOrder,
      isActive: n.isActive,
    }));
  const settings: SiteSettings = {
    id: 'site',
    siteName: snap.settings.siteName,
    tagline: snap.settings.tagline,
    logoText: snap.settings.logoText,
    contactEmail: sanitizePublicEmail(snap.settings.contactEmail),
    defaultSeoTitle: snap.settings.defaultSeoTitle,
    defaultSeoDescription: snap.settings.defaultSeoDescription,
    twitterHandle: snap.settings.twitterHandle,
    commentsEnabled: snap.settings.commentsEnabled,
    newsletterHeading: snap.settings.newsletterHeading,
    newsletterSubheading: snap.settings.newsletterSubheading,
    tickerText: snap.settings.tickerText,
    footerAbout: snap.settings.footerAbout,
    socialLinksJson: snap.settings.socialLinksJson,
    ga4MeasurementId: snap.settings.ga4MeasurementId,
    gscVerificationTag: snap.settings.gscVerificationTag,
    gscSiteUrl: snap.settings.gscSiteUrl,
    defaultAuthorName: snap.settings.defaultAuthorName,
    defaultAuthorBio: snap.settings.defaultAuthorBio,
    defaultAuthorPhoto: snap.settings.defaultAuthorPhoto,
  };
  const nowMs = Date.now();
  const activeSponsors = (snap.sponsors || []).filter((s) => {
    if (!s.isActive) return false;
    if (s.startAtMs && s.startAtMs > nowMs) return false;
    if (s.endAtMs && s.endAtMs <= nowMs) return false;
    return true;
  });
  const latestPublishedAtMs = articles.reduce(
    (max, a) => Math.max(max, a.publishedAtMs || 0),
    0,
  );
  return {
    settings,
    categories: activeCategories,
    navigation,
    breaking: articles.filter((a) => a.isBreaking).slice(0, 5),
    activeSponsors,
    latestPublishedAtMs,
  };
}

function buildHomeDataFromArticles(published: Article[]): HomeData {
  if (published.length === 0) {
    return {
      heroArticle: null,
      secondaryFeatured: [],
      trending: [],
      latest: [],
      popular: [],
      techBusiness: [],
      worldNews: [],
      pakistanNews: [],
      entertainmentSports: [],
    };
  }

  const heroArticle = published.find((a) => a.isFeatured) || published[0] || null;
  const secondaryFeatured = published
    .filter((a) => a.id !== heroArticle?.id && (a.isFeatured || a.editorsChoice))
    .slice(0, 3);
  const trending = published
    .filter((a) => a.isTrendingActive)
    .sort((a, b) => b.trendingStartedAtMs - a.trendingStartedAtMs || b.publishedAtMs - a.publishedAtMs);
  const latest = published.slice(0, 12);
  const popular = [...published].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 6);
  const bySlugs = (slugs: string[], max: number) =>
    published.filter((a) => slugs.includes(a.categorySlug)).slice(0, max);

  return {
    heroArticle,
    secondaryFeatured,
    trending,
    latest,
    popular,
    techBusiness: bySlugs(['technology', 'business'], 4),
    worldNews: bySlugs(['world', 'politics', 'environment'], 4),
    pakistanNews: bySlugs(['pakistan'], 4),
    entertainmentSports: bySlugs(['entertainment', 'sports', 'lifestyle'], 4),
  };
}

function parseReqUrl(reqPath: string): { pathname: string; search: string; params: URLSearchParams } {
  const [rawPathPart, rawSearchPart = ''] = reqPath.split('?');
  const normalizedPath =
    rawPathPart && rawPathPart.length > 1
      ? rawPathPart.replace(/\/+$/, '')
      : rawPathPart || '/';
  const search = rawSearchPart ? `?${rawSearchPart}` : '';
  return {
    pathname: normalizedPath,
    search,
    params: new URLSearchParams(rawSearchPart),
  };
}

function parsePageParam(params: URLSearchParams): number {
  const num = Number(params.get('page') || '1');
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
}

export function buildSsrPayloadForRequest(
  reqPath: string,
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  nowMs = Date.now(),
  options?: { ga4MeasurementId?: string; gtmHasGa4?: boolean },
): SsrPayload {
  const { pathname, search, params } = parseReqUrl(reqPath);
  const catList = snap.categories.map(toPublicCategory);
  const catMap = new Map(catList.map((c) => [c.slug, c]));
  // Most SSR routes render article previews. Keep those payloads lightweight;
  // only the requested article detail below receives the full sanitized body.
  const published = snap.posts.map((p) => toPublicArticle(p, catMap, nowMs, snap.settings, false));
  const bootstrap = buildBootstrapFromSnapshot(snap, published);

  let route: SsrRouteData = { kind: 'not-found' };

  if (pathname === '/' || pathname === '') {
    route = { kind: 'home', data: buildHomeDataFromArticles(published) };
  } else if (pathname === '/latest') {
    const page = parsePageParam(params);
    const pageSize = 24;
    const total = published.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = published.slice((page - 1) * pageSize, page * pageSize);
    route = { kind: 'latest', page, data: { items, total, page, totalPages } };
  } else if (pathname === '/trending') {
    const rawSort = params.get('sort');
    const sort: 'newest' | 'most_viewed' | 'editors_choice' =
      rawSort === 'most_viewed' || rawSort === 'editors_choice' ? rawSort : 'newest';
    const page = parsePageParam(params);
    let activeTrending = published.filter((a) => a.isTrendingActive);
    if (sort === 'most_viewed') {
      activeTrending = [...activeTrending].sort((a, b) => b.viewsCount - a.viewsCount);
    } else if (sort === 'editors_choice') {
      const picks = activeTrending.filter((a) => a.editorsChoice);
      activeTrending = picks.length > 0 ? picks : activeTrending;
    } else {
      activeTrending = [...activeTrending].sort(
        (a, b) => b.trendingStartedAtMs - a.trendingStartedAtMs || b.publishedAtMs - a.publishedAtMs,
      );
    }
    const pageSize = 10;
    const total = activeTrending.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = activeTrending.slice((page - 1) * pageSize, page * pageSize);
    route = { kind: 'trending', sort, page, data: { items, total, page, totalPages } };
  } else if (pathname.startsWith('/category/')) {
    const slug = normalizeCategorySlug(safeDecodeSegment(pathname.replace('/category/', '').split('/')[0] || ''));
    const page = parsePageParam(params);
    const category = catMap.get(slug) || null;
    if (!category) {
      route = { kind: 'category', slug, page, data: null };
    } else {
      const matching = published.filter((a) =>
        matchesCategorySlugOrName(a, category.slug, category.name),
      );
      const popular = [...matching].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5);
      const pageSize = 9;
      const total = matching.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const items = matching.slice((page - 1) * pageSize, page * pageSize);
      const data: CategoryDetailData = {
        category: { ...category, postCount: total },
        items,
        popular,
        total,
        page,
        totalPages,
      };
      route = { kind: 'category', slug, page, data };
    }
  } else if (pathname.startsWith('/author/')) {
    const slug = safeDecodeSegment(pathname.replace('/author/', '').split('/')[0] || '').toLowerCase();
    const page = parsePageParam(params);
    const targetAuthorSlug =
      slug === 'admin'
        ? authorToSlug(snap.settings.defaultAuthorName || DEFAULT_PUBLIC_AUTHOR.name)
        : slug;
    const matching = published.filter((a) => authorToSlug(a.authorName) === targetAuthorSlug);
    if (matching.length === 0) {
      route = { kind: 'author', slug, page, data: null };
    } else {
      const resolvedAuthor = resolvePublicAuthor({
        authorName: matching[0].authorName,
        authorBio: matching[0].authorBio,
        authorPhoto: matching[0].authorPhoto,
        categoryName: matching[0].category?.name,
        settings: bootstrap.settings,
      });
      const pageSize = 9;
      const total = matching.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const items = matching.slice((page - 1) * pageSize, page * pageSize);
      const data: AuthorDetailData = {
        authorName: resolvedAuthor.name,
        authorSlug: resolvedAuthor.slug,
        authorBio: resolvedAuthor.bio,
        authorPhoto: resolvedAuthor.photo,
        items,
        total,
        page,
        totalPages,
      };
      route = { kind: 'author', slug, page, data };
    }
  } else if (/^\/(post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/[^/]+/.test(pathname)) {
    const slug = safeDecodeSegment(
      pathname.replace(/^\/(post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\//, '').split('/')[0] || '',
    ).toLowerCase();
    const targetPost = snap.posts.find((p) => p.slug === slug) || null;
    if (!targetPost) {
      route = { kind: 'article', slug, data: null };
    } else {
      // The active article page needs its body for SSR and React hydration.
      // Related, trending, previous/next, and ticker entries remain body-free previews.
      const target = toPublicArticle(targetPost, catMap, nowMs, snap.settings, true);
      const enrichedTarget: Article = {
        ...target,
        content: appendContextualLinksToBodyHtml(target.content, target, published, catList),
      };
      const related = buildGuaranteedRelatedArticles(enrichedTarget, published, 3, 4);
      const trending = published
        .filter((a) => a.isTrendingActive && a.id !== target.id)
        .slice(0, 5);
      const currentIdx = published.findIndex((a) => a.id === target.id);
      const previousArticle = currentIdx > 0 ? published[currentIdx - 1] : null;
      const nextArticle =
        currentIdx >= 0 && currentIdx < published.length - 1 ? published[currentIdx + 1] : null;
      const data: ArticleDetailData = {
        article: enrichedTarget,
        related,
        trending,
        previousArticle,
        nextArticle,
      };
      route = { kind: 'article', slug, data };
    }
  } else if (pathname === '/search') {
    const q = params.get('q') || '';
    const categorySlug = params.get('category') || '';
    const tagSlug = params.get('tag') || '';
    const page = parsePageParam(params);
    const qLower = q.trim().toLowerCase();
    const catFilter = categorySlug.trim().toLowerCase();
    const tagFilter = tagSlug.trim().toLowerCase();
    const filtered = published.filter((a) => {
      if (catFilter && a.categorySlug !== catFilter) return false;
      if (tagFilter && !a.tags.some((t) => t.slug === tagFilter)) return false;
      if (qLower) {
        const hay = `${a.title} ${a.excerpt} ${a.authorName} ${a.categoryName} ${a.tags
          .map((t) => t.name)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
    const pageSize = 10;
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);
    const tagMap = new Map<string, Tag>();
    for (const art of published) {
      for (const t of art.tags) {
        if (!tagMap.has(t.slug)) tagMap.set(t.slug, t);
      }
    }
    const tags = Array.from(tagMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    const data: PaginatedArticlesData = { items, total, page, totalPages };
    route = { kind: 'search', q, categorySlug, tagSlug, page, data, tags };
  } else if (
    pathname === '/about' ||
    pathname === '/contact' ||
    pathname === '/privacy-policy' ||
    pathname === '/terms' ||
    pathname === '/editorial-policy' ||
    pathname === '/disclaimer'
  ) {
    route = { kind: 'static', pageKey: pathname.slice(1) };
  }

  return {
    pathname,
    search,
    nowMs,
    origin: baseUrl,
    bootstrap,
    route,
    ga4MeasurementId: options?.ga4MeasurementId,
    gtmHasGa4: options?.gtmHasGa4,
  };
}

function toArticleSeoInput(post: FirestorePost): ArticleSeoInput {
  return {
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    content: post.content,
    featuredImage: post.featuredImage,
    categorySlug: post.categorySlug,
    categoryName: post.categoryName,
    authorName: post.authorName,
    authorBio: post.authorBio,
    authorPhoto: post.authorPhoto,
    seoTitle: post.seoTitle,
    seoDescription: post.seoDescription,
    publishedAt: post.publishedAtIso,
    publishedAtMs: post.publishedAtMs,
    updatedAt: post.updatedAtIso,
    createdAt: post.createdAtIso,
    tagNames: post.tagNames,
  };
}

function resolveUniqueArticleSeo(
  targetPost: FirestorePost,
  snap: PublicCatalogSnapshot,
  origin: string,
): SeoMetadata {
  const targetInput = toArticleSeoInput(targetPost);
  const candidate = buildArticleSeo(targetInput, snap.settings, { origin });
  const otherPosts = snap.posts.filter((other) => other.slug !== targetPost.slug);
  const hasCollision = otherPosts.some(
    (other) => buildArticleSeo(toArticleSeoInput(other), snap.settings, { origin }).title === candidate.title,
  );
  if (!hasCollision) return candidate;

  const takenTitles = new Set(
    otherPosts.map((other) => buildArticleSeo(toArticleSeoInput(other), snap.settings, { origin }).title),
  );

  const pubDate = new Date(
    targetPost.publishedAtMs || Date.parse(targetPost.publishedAtIso || '') || Date.now(),
  );
  const shortDate = Number.isFinite(pubDate.getTime())
    ? pubDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
  const slugTailWords = targetPost.slug
    .split('-')
    .filter((w) => w.length >= 3)
    .slice(-2)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  const uniqueQualifiers = [
    targetPost.tagNames[0],
    slugTailWords,
    shortDate,
    targetPost.categoryName ? `${targetPost.categoryName} Desk` : '',
    targetPost.slug.slice(-6).toUpperCase(),
  ].filter((val): val is string => Boolean(val && val.trim()));

  for (const qualifier of uniqueQualifiers) {
    const disambiguated = buildArticleSeo(targetInput, snap.settings, {
      origin,
      disambiguateQualifier: qualifier,
    });
    if (!takenTitles.has(disambiguated.title)) {
      return disambiguated;
    }
  }

  return buildArticleSeo(targetInput, snap.settings, {
    origin,
    disambiguateQualifier: targetPost.slug.slice(-8).toUpperCase(),
  });
}

export function buildRouteHeadMetadata(
  reqPath: string,
  _baseUrl: string,
  snap: PublicCatalogSnapshot,
  isNotFound = false,
): SeoMetadata {
  const baseUrl = PRODUCTION_CANONICAL_ORIGIN;
  const { pathname: cleanPath, params } = parseReqUrl(reqPath);
  const page = parsePageParam(params);

  if (isNotFound || cleanPath === '/404') {
    return buildNotFoundSeo('page', '', snap.settings, baseUrl);
  }

  // Article Route (canonical and legacy article URL prefixes)
  const articleMatch = cleanPath.match(/^\/(post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/([^/]+)/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[2]).toLowerCase();
    const post = snap.posts.find((p) => p.slug === slug);
    if (!post) {
      return buildNotFoundSeo('article', slug, snap.settings, baseUrl);
    }
    return resolveUniqueArticleSeo(post, snap, baseUrl);
  }

  // Category Route (/category/:slug)
  if (cleanPath.startsWith('/category/')) {
    const slug = normalizeCategorySlug(safeDecodeSegment(cleanPath.replace('/category/', '').split('/')[0] || ''));
    const cat = snap.categories.find((c) => normalizeCategorySlug(c.slug, c.name) === slug);
    if (!cat) {
      return buildNotFoundSeo('category', slug, snap.settings, baseUrl);
    }
    const matchingPosts = snap.posts.filter((p) =>
      matchesCategorySlugOrName(p, cat.slug, cat.name),
    );
    const firstPost = matchingPosts[0];
    return buildCategorySeo(cat, {
      page,
      total: matchingPosts.length,
      noIndex: matchingPosts.length === 0,
      leadArticle: firstPost
        ? { title: firstPost.title, featuredImage: firstPost.featuredImage }
        : null,
      settings: snap.settings,
      origin: baseUrl,
    });
  }

  // Author Archive Route (/author/:slug)
  if (cleanPath.startsWith('/author/')) {
    const aSlug = safeDecodeSegment(cleanPath.replace('/author/', '').split('/')[0]).toLowerCase();
    const targetAuthorSlug =
      aSlug === 'admin'
        ? authorToSlug(snap.settings.defaultAuthorName || DEFAULT_PUBLIC_AUTHOR.name)
        : aSlug;
    const matchedPost = snap.posts.find(
      (p) => resolvePostAuthor(p, snap.settings).slug === targetAuthorSlug,
    );
    if (!matchedPost) {
      return buildNotFoundSeo('author', aSlug, snap.settings, baseUrl);
    }
    const resolvedAuthor = resolvePostAuthor(matchedPost, snap.settings);
    return buildAuthorSeo(
      {
        name: resolvedAuthor.name,
        slug: resolvedAuthor.slug,
        bio: resolvedAuthor.bio,
        photo: resolvedAuthor.photo,
      },
      {
        page,
        leadArticle: {
          title: matchedPost.title,
          featuredImage: matchedPost.featuredImage,
        },
        settings: snap.settings,
        origin: baseUrl,
      },
    );
  }

  // Latest Dispatches Archive (/latest)
  if (cleanPath === '/latest') {
    const leadPost = snap.posts[0];
    return buildLatestSeo({
      page,
      total: snap.posts.length,
      leadArticle: leadPost
        ? { title: leadPost.title, featuredImage: leadPost.featuredImage }
        : null,
      settings: snap.settings,
      origin: baseUrl,
    });
  }

  // Trending Route (/trending)
  if (cleanPath === '/trending') {
    const rawSort = params.get('sort');
    const sort: TrendingSortOption =
      rawSort === 'most_viewed' || rawSort === 'editors_choice' ? rawSort : 'newest';
    const trendingPool = snap.posts.filter((p) => p.isTrending);
    const pool = trendingPool.length > 0 ? trendingPool : snap.posts;
    let leadPost = pool[0];
    if (sort === 'most_viewed') {
      leadPost = [...pool].sort((a, b) => b.viewsCount - a.viewsCount)[0];
    } else if (sort === 'editors_choice') {
      leadPost = pool.find((p) => p.editorsChoice) || pool[0];
    }
    return buildTrendingSeo({
      sort,
      page,
      total: trendingPool.length,
      leadArticle: leadPost
        ? { title: leadPost.title, featuredImage: leadPost.featuredImage }
        : null,
      settings: snap.settings,
      origin: baseUrl,
    });
  }

  // Search Route (/search)
  if (cleanPath === '/search') {
    const q = normalizeSingleSpaces(params.get('q') || '');
    const categorySlug = normalizeSingleSpaces(params.get('category') || '').toLowerCase();
    const tagSlug = normalizeSingleSpaces(params.get('tag') || '').toLowerCase();
    const matchedCat = categorySlug
      ? snap.categories.find((c) => c.slug === categorySlug)
      : undefined;
    return buildSearchSeo({
      q,
      categorySlug,
      categoryName: matchedCat?.name,
      tagSlug,
      page,
      settings: snap.settings,
      origin: baseUrl,
    });
  }

  // Static E-E-A-T & Legal Routes
  if (
    cleanPath === '/about' ||
    cleanPath === '/editorial-policy' ||
    cleanPath === '/contact' ||
    cleanPath === '/privacy-policy' ||
    cleanPath === '/terms' ||
    cleanPath === '/disclaimer'
  ) {
    return buildStaticPageSeo(cleanPath.slice(1) as StaticPageSlug, snap.settings, baseUrl);
  }

  // Homepage
  if (cleanPath === '/' || cleanPath === '') {
    const heroPost = snap.posts.find((p) => p.isFeatured) || snap.posts[0];
    return buildHomeSeo(
      snap.settings,
      heroPost ? { featuredImage: heroPost.featuredImage } : null,
      baseUrl,
    );
  }

  // Unmatched paths fallback
  return buildNotFoundSeo('page', cleanPath, snap.settings, baseUrl);
}

function buildFallbackCanonicalUrl(reqPath: string): string {
  const { pathname: rawPath, params } = parseReqUrl(reqPath);
  const cleanPath = rawPath === '' ? '/' : rawPath;
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    return `${PRODUCTION_CANONICAL_ORIGIN}/admin`;
  }
  const page = parsePageParam(params);
  if (cleanPath === '/trending') {
    const rawSort = params.get('sort');
    const qs = new URLSearchParams();
    if (rawSort === 'most_viewed' || rawSort === 'editors_choice') qs.set('sort', rawSort);
    if (page > 1) qs.set('page', String(page));
    return `${PRODUCTION_CANONICAL_ORIGIN}/trending${qs.toString() ? `?${qs.toString()}` : ''}`;
  }
  if (
    page > 1 &&
    (cleanPath === '/latest' ||
      cleanPath.startsWith('/category/') ||
      cleanPath.startsWith('/author/'))
  ) {
    return `${PRODUCTION_CANONICAL_ORIGIN}${cleanPath}?page=${page}`;
  }
  return `${PRODUCTION_CANONICAL_ORIGIN}${cleanPath}`;
}

export function injectFallbackCanonicalIntoHtml(html: string, reqPath: string): string {
  const { pathname: cleanPath } = parseReqUrl(reqPath);
  const canonicalUrl = buildFallbackCanonicalUrl(reqPath);
  let out = html
    .replace(/<link\b[^>]*rel=["']?canonical["']?[^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']?robots["']?[^>]*>\s*/gi, '');

  const isAdminRoute = cleanPath === '/admin' || cleanPath.startsWith('/admin/');
  const isSearchRoute = cleanPath === '/search';
  if (isAdminRoute) {
    out = out
      .replace(/<!-- Google Tag Manager -->[\s\S]*?<!-- End Google Tag Manager -->/gi, '')
      .replace(/<!-- Google Tag Manager \(noscript\) -->[\s\S]*?<!-- End Google Tag Manager \(noscript\) -->/gi, '')
      .replace(/<script[^>]*id="tk-ga4-[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<script[^>]*src="[^"]*googletagmanager\.com\/(?:gtm|gtag)[^"]*"[^>]*><\/script>/gi, '');
  }

  const additions = [`<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`];
  if (isAdminRoute) {
    additions.push('<meta name="robots" content="noindex, nofollow" />');
  } else if (isSearchRoute) {
    additions.push('<meta name="robots" content="noindex, follow" />');
  }
  return out.replace('</head>', `    ${additions.join('\n    ')}\n  </head>`);
}

export async function injectSeoIntoHtml(
  html: string,
  reqPath: string,
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  isNotFound = false,
  env?: RuntimeEnvMap,
): Promise<string> {
  const { pathname: cleanPath } = parseReqUrl(reqPath);

  // Never inject public SEO/GA4/SSR into /admin console HTML and strictly exclude all GTM/GA4 tracking scripts on admin
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    return injectFallbackCanonicalIntoHtml(html, '/admin');
  }

  const canonicalOrigin = PRODUCTION_CANONICAL_ORIGIN;
  const meta = buildRouteHeadMetadata(reqPath, canonicalOrigin, snap, isNotFound);
  const siteName = meta.ogSiteName || normalizeSingleSpaces(snap.settings.siteName) || 'Trend Khabar';
  const cfg = resolveGoogleEnvConfig(env, snap.settings);
  const gtmCheck = await checkGtmContainerForGa4(GTM_CONTAINER_ID, cfg.ga4MeasurementId);
  const effectiveGa4Id = cfg.ga4MeasurementId || gtmCheck.detectedMeasurementIds[0] || '';
  const gscToken = normalizeGscToken(snap.settings.gscVerificationTag);
  const twitterSite = meta.twitterSite || (snap.settings.twitterHandle || '').trim();

  // Replace base placeholder meta tags cleanly to guarantee exactly one canonical and no duplicate head tags
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(meta.title)}</title>`)
    .replace(
      /<meta\s+name=["']?description["']?[\s\S]*?\/?>/i,
      `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`,
    )
    .replace(/<link\b[^>]*rel=["']?canonical["']?[^>]*>\s*/gi, '')
    .replace(/<link\b[^>]*rel=["']?alternate["']?[^>]*application\/rss\+xml[^>]*>\s*/gi, '')
    .replace(
      /<meta\s+property=["']?og:(title|description|type|url|site_name|image)["']?[\s\S]*?\/?>\s*/gi,
      '',
    )
    .replace(
      /<meta\s+property=["']?article:(published_time|modified_time|section|tag)["']?[\s\S]*?\/?>\s*/gi,
      '',
    )
    .replace(/<meta\s+name=["']?twitter:(card|title|description|image|site)["']?[\s\S]*?\/?>\s*/gi, '')
    .replace(/<meta\s+name=["']?(author|robots)["']?[\s\S]*?\/?>\s*/gi, '')
    .replace(/<script\b[^>]*id=["']?meridian-jsonld-schema["']?[^>]*>[\s\S]*?<\/script>\s*/gi, '');

  const headAdditions: string[] = [
    `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtmlAttr(siteName)} RSS Feed" href="${escapeHtmlAttr(`${canonicalOrigin}/rss.xml`)}" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.ogDescription)}" />`,
    `<meta property="og:type" content="${meta.ogType}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(meta.ogUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(siteName)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(meta.ogImage)}" />`,
    `<meta name="twitter:card" content="${meta.twitterCard}" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.twitterTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.twitterDescription)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(meta.twitterImage)}" />`,
  ];

  if (meta.noIndex || meta.robotsContent) {
    const robotsValue = meta.robotsContent || 'noindex, follow';
    headAdditions.push(`<meta name="robots" content="${escapeHtmlAttr(robotsValue)}" />`);
  }

  if (twitterSite) {
    headAdditions.push(`<meta name="twitter:site" content="${escapeHtmlAttr(twitterSite)}" />`);
  }
  if (meta.publishedTime) {
    headAdditions.push(
      `<meta property="article:published_time" content="${escapeHtmlAttr(meta.publishedTime)}" />`,
    );
  }
  if (meta.modifiedTime) {
    headAdditions.push(
      `<meta property="article:modified_time" content="${escapeHtmlAttr(meta.modifiedTime)}" />`,
    );
  }
  if (meta.section) {
    headAdditions.push(
      `<meta property="article:section" content="${escapeHtmlAttr(meta.section)}" />`,
    );
  }
  if (meta.tags && meta.tags.length > 0) {
    for (const tag of meta.tags.slice(0, 8)) {
      headAdditions.push(`<meta property="article:tag" content="${escapeHtmlAttr(tag)}" />`);
    }
  }
  if (meta.author) {
    headAdditions.push(
      `<meta name="author" content="${escapeHtmlAttr(meta.author)}" />`,
    );
  }
  if (gscToken) {
    headAdditions.push(
      `<meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" data-managed-by="trend-khabar-admin" />`,
    );
  }
  // Pass the fallback GA4 ID to the deferred bootstrap. The external gtag.js
  // request is loaded after first paint/idle or user interaction, not in <head>.
  if (cfg.ga4MeasurementId && (!gtmCheck.hasGa4Tag || !gtmCheck.matchesTarget)) {
    headAdditions.push(
      `<script id="tk-ga4-deferred-config">window.__TK_GA4_MEASUREMENT_ID__ = ${JSON.stringify(cfg.ga4MeasurementId)};</script>`,
    );
  }
  if (meta.schemaData) {
    headAdditions.push(
      `<script id="meridian-jsonld-schema" type="application/ld+json">${safeJsonLd(meta.schemaData)}</script>`,
    );
  }

  // Render full public React tree on the server for crawlers and instant First Contentful Paint
  const ssrPayload = buildSsrPayloadForRequest(reqPath, baseUrl, snap, Date.now(), {
    ga4MeasurementId: effectiveGa4Id,
    gtmHasGa4: gtmCheck.hasGa4Tag,
  });

  // Preload critical built CSS & route LCP hero/featured image for faster LCP and zero layout jank
  const cssHrefMatches = Array.from(out.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["'](\/assets\/[^"']+\.css)["'][^>]*>/gi));
  for (const m of cssHrefMatches) {
    if (m[1]) {
      headAdditions.push(`<link rel="preload" as="style" href="${escapeHtmlAttr(m[1])}" />`);
    }
  }
  let lcpHeroImg = '';
  if (ssrPayload.route.kind === 'home') {
    lcpHeroImg = normalizeAssetUrl(ssrPayload.route.data.heroArticle?.featuredImage);
  } else if (ssrPayload.route.kind === 'article' && ssrPayload.route.data?.article) {
    lcpHeroImg = normalizeAssetUrl(ssrPayload.route.data.article.featuredImage);
  } else if (ssrPayload.route.kind === 'category' && ssrPayload.route.data?.items[0]) {
    lcpHeroImg = normalizeAssetUrl(ssrPayload.route.data.items[0].featuredImage);
  } else if (ssrPayload.route.kind === 'trending' || ssrPayload.route.kind === 'latest') {
    lcpHeroImg = normalizeAssetUrl(ssrPayload.route.data.items[0]?.featuredImage);
  }
  if (lcpHeroImg && !/^(?:data|blob):/i.test(lcpHeroImg)) {
    headAdditions.push(
      `<link rel="preload" as="image" href="${escapeHtmlAttr(lcpHeroImg)}" fetchpriority="high" />`,
    );
  }

  out = out.replace('</head>', `    ${headAdditions.join('\n    ')}\n  </head>`);
  try {
    const appHtml = renderPublicAppHtml(ssrPayload);
    if (appHtml) {
      out = out
        .replace('<div id="root"></div>', () => `<div id="root">${appHtml}</div>`)
        .replace(
          '</body>',
          () =>
            `    <script id="__TK_SSR_DATA__" type="application/json">${safeJsonLd(ssrPayload)}</script>\n  </body>`,
        );
    }
  } catch (err) {
    console.error('[TrendKhabar SSR] Server render fallback triggered:', err);
  }

  return out;
}
