import crypto from 'crypto';
import firebaseConfig from '../firebase-applet-config.json';
import {
  GTM_CONTAINER_ID,
  checkGtmContainerForGa4,
  normalizeGa4MeasurementId as normalizeEnvGa4Id,
  resolveGoogleEnvConfig,
  type RuntimeEnvMap,
} from './googleAnalyticsGsc.ts';
import { renderPublicAppHtml } from '../src/entry-server.tsx';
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
  formatMetaTitle,
  normalizeAssetUrl,
  normalizeSingleSpaces,
  normalizeTagList,
  resolvePublicAuthor,
  sanitizePublicEmail,
} from '../src/lib/sharedUtils.ts';
import type {
  ArticleDetailData,
  AuthorDetailData,
  CategoryDetailData,
  PaginatedArticlesData,
  SsrPayload,
  SsrRouteData,
} from '../src/lib/ssrContext.tsx';
import type {
  Article,
  BootstrapData,
  Category,
  HomeData,
  NavItem,
  SiteSettings,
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
const FIREBASE_SECURETOKEN_X509_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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

export async function fetchUploadedImageDoc(
  imageId: string,
): Promise<{ mimeType: string; dataBase64: string } | null> {
  const normalizedId = imageId.trim().toLowerCase();
  if (!normalizedId || normalizedId.length > 128 || !VALID_MEDIA_ID_RE.test(normalizedId)) {
    return null;
  }
  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents/uploaded_images/${encodeURIComponent(normalizedId)}${keyParam}`;
  const res = await fetchWithTimeout(url, {
    headers: { Referer: PUBLIC_SITE_REFERER },
  });
  if (res.status === 404) return null;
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
    return null;
  }
  return { mimeType, dataBase64 };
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
// FIREBASE ID TOKEN VERIFICATION (ZERO-IAM X.509 CERT VERIFICATION)
// ============================================================================
let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }
  const res = await fetch(FIREBASE_SECURETOKEN_X509_URL);
  if (!res.ok) {
    throw new Error('Failed to fetch Firebase public signing certificates.');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const certs = (await res.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAtMs: Date.now() + ttlMs };
  return certs;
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
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await fetchFirebasePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureOk = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
    if (!signatureOk) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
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
    };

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
      return null;
    }

    return { uid: payload.sub, email };
  } catch {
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

interface PublicCatalogSnapshot {
  fetchedAtMs: number;
  settings: FirestoreSiteSettings;
  categories: FirestoreCategory[];
  navigation: FirestoreNavItem[];
  posts: FirestorePost[];
}

let cachedSnapshot: PublicCatalogSnapshot | null = null;
const SNAPSHOT_TTL_MS = 30_000;
const STALE_FALLBACK_MAX_AGE_MS = 15 * 60_000;
const FIRESTORE_FETCH_TIMEOUT_MS = 4_500;

export function invalidateSeoSnapshotCache() {
  cachedSnapshot = null;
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

    const response = await fetchWithTimeout(`${documentsUrl}:runQuery${keyParam}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: PUBLIC_SITE_REFERER,
      },
      body: JSON.stringify({ structuredQuery }),
    });
    if (!response.ok) {
      const responseBody = await response.text().catch(() => '');
      throw new Error(
        `Firestore sitemap query failed (${response.status})${responseBody ? `: ${responseBody.slice(0, 300)}` : ''}.`,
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

export async function getPublicSeoSnapshot(): Promise<PublicCatalogSnapshot> {
  if (cachedSnapshot && Date.now() - cachedSnapshot.fetchedAtMs < SNAPSHOT_TTL_MS) {
    return cachedSnapshot;
  }

  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';

  const [settingsRes, categoriesRes, navigationRes, postRowsResult] = await Promise.allSettled([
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
    fetchPublishedPostPages(base, keyParam, projectId, firestoreDatabaseId),
  ]);

  if (postRowsResult.status === 'rejected') {
    if (
      cachedSnapshot &&
      Date.now() - cachedSnapshot.fetchedAtMs < STALE_FALLBACK_MAX_AGE_MS
    ) {
      return cachedSnapshot;
    }
    console.error('[TrendKhabar SEO] Firestore published-post sitemap query failed.', postRowsResult.reason);
    throw postRowsResult.reason;
  }

  let settings: FirestoreSiteSettings = { ...DEFAULT_SETTINGS };
  if (settingsRes.status === 'fulfilled' && settingsRes.value.ok) {
    const docJson = (await settingsRes.value.json().catch(() => null)) as {
      fields?: Record<string, FirestoreFieldVal>;
    } | null;
    if (docJson?.fields) {
      const f = docJson.fields;
      settings = {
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
        defaultAuthorPhoto:
          normalizeAssetUrl(readStr(f, 'defaultAuthorPhoto', DEFAULT_SETTINGS.defaultAuthorPhoto)) ||
          DEFAULT_SETTINGS.defaultAuthorPhoto,
      };
    }
  }

  let categories: FirestoreCategory[] = [];
  if (categoriesRes.status === 'fulfilled' && categoriesRes.value.ok) {
    const rows = (await categoriesRes.value.json().catch(() => [])) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreFieldVal> };
    }>;
    for (const row of rows) {
      const f = row.document?.fields;
      if (!f) continue;
      const slug = readStr(f, 'slug') || (row.document?.name?.split('/').pop() || '');
      if (!slug) continue;
      categories.push({
        id: slug,
        name: normalizeSingleSpaces(readStr(f, 'name', slug)) || slug,
        slug,
        description: normalizeSingleSpaces(readStr(f, 'description', '')),
        displayOrder: readNum(f, 'displayOrder', 0),
      });
    }
    categories.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
  }
  if (categories.length === 0) {
    categories = DEFAULT_CATEGORIES_SEED.map((c) => ({ id: c.slug, ...c }));
  }

  let navigation: FirestoreNavItem[] = [];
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
  }
  if (navigation.length === 0) {
    navigation = DEFAULT_NAVIGATION_SEED.map((n) => ({ ...n }));
  }

  const posts: FirestorePost[] = [];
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
      posts.push({
        id: slug,
        title: normalizeSingleSpaces(readStr(f, 'title', '')),
        slug,
        excerpt: normalizeSingleSpaces(readStr(f, 'excerpt', '')),
        content,
        featuredImage: readStr(f, 'featuredImage', '').trim(),
        featuredImageAlt: normalizeSingleSpaces(readStr(f, 'featuredImageAlt', '')),
        categorySlug: readStr(f, 'categorySlug', '').trim().toLowerCase(),
        categoryName: normalizeSingleSpaces(readStr(f, 'categoryName', '')),
        tagSlugs: readStrArray(f, 'tagSlugs'),
        tagNames: readStrArray(f, 'tagNames'),
        authorName: normalizeSingleSpaces(readStr(f, 'authorName', '')),
        authorBio: normalizeSingleSpaces(readStr(f, 'authorBio', '')),
        authorPhoto: normalizeAssetUrl(readStr(f, 'authorPhoto', '')),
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
    posts.sort(
      (a, b) =>
        (b.publishedAtMs || Date.parse(b.createdAtIso) || 0) -
        (a.publishedAtMs || Date.parse(a.createdAtIso) || 0),
    );
  }

  cachedSnapshot = { fetchedAtMs: Date.now(), settings, categories, navigation, posts };
  return cachedSnapshot;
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

function sanitizeXmlComment(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/--/g, '- -')
    .trim();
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
  if (!rawUrl) return `${baseUrl}/Khabar-01.png`;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
  if (rawUrl.startsWith('/')) return `${baseUrl}${rawUrl}`;
  return `${baseUrl}/${rawUrl}`;
}

export function buildRobotsTxt(_baseUrl: string): string {
  return [
    "# Trend Khabar — Search & AI Crawler Policy",
    "User-agent: Googlebot",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: Googlebot-News",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: Googlebot-Image",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: GPTBot",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: Google-Extended",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: PerplexityBot",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: ClaudeBot",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: Applebot-Extended",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "User-agent: *",
    "Allow: /",
    "Allow: /api/media/",
    "Disallow: /admin",
    "Disallow: /api/",
    '',
    "Sitemap: https://www.trendkhabar.com/sitemap.xml",
    "Sitemap: https://www.trendkhabar.com/news-sitemap.xml",
    '',
  ].join('\n');
}
export function buildSitemapXml(baseUrl: string, snap: PublicCatalogSnapshot, page?: number): string {
  const todayIso = new Date().toISOString();
  const staticUrls = [
    { path: '/', lastmod: snap.posts[0]?.updatedAtIso || todayIso, changefreq: 'hourly', priority: '1.0' },
    { path: '/latest', lastmod: snap.posts[0]?.updatedAtIso || todayIso, changefreq: 'hourly', priority: '0.9' },
    { path: '/trending', lastmod: snap.posts[0]?.updatedAtIso || todayIso, changefreq: 'hourly', priority: '0.9' },
    { path: '/about', lastmod: todayIso, changefreq: 'monthly', priority: '0.6' },
    { path: '/editorial-policy', lastmod: todayIso, changefreq: 'monthly', priority: '0.6' },
    { path: '/contact', lastmod: todayIso, changefreq: 'monthly', priority: '0.5' },
    { path: '/privacy-policy', lastmod: todayIso, changefreq: 'monthly', priority: '0.4' },
    { path: '/terms', lastmod: todayIso, changefreq: 'monthly', priority: '0.4' },
    { path: '/disclaimer', lastmod: todayIso, changefreq: 'monthly', priority: '0.4' },
  ];

  const categoryUrls = snap.categories.map((cat) => ({
    path: `/category/${encodeURIComponent(cat.slug)}`,
    lastmod: snap.posts.find((p) => p.categorySlug === cat.slug)?.updatedAtIso || todayIso,
    changefreq: 'daily',
    priority: '0.8',
  }));

  const authorsSeen = new Map<string, string>();
  for (const post of snap.posts) {
    const aSlug = resolvePostAuthor(post, snap.settings).slug;
    if (!authorsSeen.has(aSlug)) {
      authorsSeen.set(aSlug, post.updatedAtIso);
    }
  }
  const authorUrls = Array.from(authorsSeen.entries()).map(([aSlug, lastmod]) => ({
    path: `/author/${encodeURIComponent(aSlug)}`,
    lastmod,
    changefreq: 'weekly',
    priority: '0.6',
  }));

  const articleUrls = snap.posts.map((post) => ({
    path: `/post/${encodeURIComponent(post.slug)}`,
    lastmod: post.updatedAtIso || post.publishedAtIso || todayIso,
    changefreq: 'daily',
    priority: post.isTrending ? '0.9' : '0.8',
  }));

  const entries = [...staticUrls, ...categoryUrls, ...authorUrls, ...articleUrls];
  const sitemapPageSize = 45_000;

  if (page === undefined && entries.length > 50_000) {
    const sitemapCount = Math.ceil(entries.length / sitemapPageSize);
    const sitemapRows = Array.from({ length: sitemapCount }, (_, index) =>
      `  <sitemap><loc>${escapeXml(`${baseUrl}/sitemap-${index + 1}.xml`)}</loc></sitemap>`,
    ).join('\n');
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
    .map(
      (entry) =>
        `  <url>\n    <loc>${escapeXml(`${baseUrl}${entry.path}`)}</loc>\n    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`,
    )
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
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');

  const eligiblePosts: Array<{
    post: FirestorePost;
    slug: string;
    title: string;
    publicationMs: number;
  }> = [];

  for (const post of snap.posts) {
    const status = typeof post.status === 'string' ? post.status.trim().toLowerCase() : '';
    if (status && status !== 'published') continue;

    // Never advertise an image-only or empty article as a fresh Google News story.
    const readableBody = stripHtmlToPlainText(typeof post.content === 'string' ? post.content : '');
    const visibleImageOnly = /<img\b/i.test(typeof post.content === 'string' ? post.content : '');
    if (readableBody.length === 0 || visibleImageOnly && readableBody.length === 0) continue;
    if (!readableBody) continue;

    const slug = typeof post.slug === 'string' ? post.slug.trim().toLowerCase() : '';
    if (!slug || !VALID_POST_SLUG_RE.test(slug)) continue;

    const title = typeof post.title === 'string' ? normalizeNewsText(post.title) : '';
    if (!title) continue;

    const publicationMs = resolvePostPublicationMs(post);
    if (!Number.isFinite(publicationMs) || publicationMs <= 0 || publicationMs > nowMs) continue;

    eligiblePosts.push({ post, slug, title, publicationMs });
  }

  eligiblePosts.sort((a, b) => b.publicationMs - a.publicationMs);

  const recentNewsPosts = eligiblePosts
    .filter((item) => item.publicationMs >= cutoffMs)
    .slice(0, MAX_NEWS_SITEMAP_URLS);

  const olderPublishedCount = eligiblePosts.filter((item) => item.publicationMs < cutoffMs).length;

  const xmlRows = recentNewsPosts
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
  const excludedCount = Math.max(0, snap.posts.length - publishedEligibleCount);
  const isEmpty = recentNewsCount === 0;

  const diagnostic = publishedEligibleCount === 0
    ? 'No published articles found in Firestore posts collection. Intentionally empty Google News sitemap.'
    : isEmpty
      ? `No articles published within the last 48 hours. ${olderPublishedCount} older published article(s) remain in /sitemap.xml.`
      : `OK: ${recentNewsCount} article(s) published within the last 48 hours.`;

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">',
    ...(xmlRows
      ? [xmlRows]
      : [`  <!-- ${sanitizeXmlComment(diagnostic)} -->`]),
    '</urlset>',
    '',
  ].join('\n');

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

export function buildRssXml(baseUrl: string, snap: PublicCatalogSnapshot): string {
  const siteName = normalizeSingleSpaces(snap.settings.siteName) || 'Trend Khabar';
  const siteDesc = formatMetaDescription(snap.settings.defaultSeoDescription, '', 200);
  const nowRfc822 = new Date().toUTCString();
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const latestPosts = snap.posts.slice(0, 50);

  const itemsXml = latestPosts
    .map((post) => {
      const postUrl = `${normalizedBase}/post/${encodeURIComponent(post.slug)}`;
      const pubDate = new Date(
        post.publishedAtMs || Date.parse(post.publishedAtIso) || Date.parse(post.createdAtIso) || Date.now(),
      ).toUTCString();
      const author = resolvePostAuthor(post, snap.settings);
      const rawExcerpt = post.excerpt || stripHtmlToPlainText(post.content).slice(0, 300);
      const cleanExcerpt = normalizeSingleSpaces(rawExcerpt);
      const categoryName = post.categoryName || 'News';

      const enclosure = post.featuredImage
        ? `\n      <enclosure url="${escapeXml(resolvePublicImageUrl(post.featuredImage, normalizedBase))}" length="0" type="image/jpeg" />`
        : '';

      return [
        '    <item>',
        `      <title>${escapeXml(post.title)}</title>`,
        `      <link>${escapeXml(postUrl)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(postUrl)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <dc:creator>${escapeXml(author.name)}</dc:creator>`,
        `      <category>${escapeXml(categoryName)}</category>`,
        `      <description>${escapeXml(cleanExcerpt)}</description>${enclosure}`,
        '    </item>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '  <channel>',
    `    <title>${escapeXml(siteName)}</title>`,
    `    <link>${escapeXml(normalizedBase)}</link>`,
    `    <description>${escapeXml(siteDesc)}</description>`,
    `    <language>en</language>`,
    `    <lastBuildDate>${nowRfc822}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(`${normalizedBase}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
    itemsXml,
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
    `- [Trending Index](${baseUrl}/trending): Rolling 10-day editorial showcase of high-impact global dispatches.`,
    '',
    '## Coverage Categories',
    '',
    ...snap.categories.map(
      (cat) =>
        `- [${cat.name}](${baseUrl}/category/${cat.slug}): ${cat.description || `${cat.name} news and reporting.`}`,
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
    ...snap.categories.map(
      (cat) => `- **${cat.name}** (${baseUrl}/category/${cat.slug}): ${cat.description}`,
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
  const pathname = clean.length > 1 ? clean.replace(/\/+$/, '') : clean || '/';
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

  const articleMatch = pathname.match(/^\/(?:post|news|article|blog)\/([^/]+)$/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[1] || '').toLowerCase();
    return snap.posts.some((post) => post.slug === slug);
  }

  const categoryMatch = pathname.match(/^\/category\/([^/]+)$/);
  if (categoryMatch) {
    const slug = safeDecodeSegment(categoryMatch[1] || '').toLowerCase();
    return snap.categories.some((cat) => cat.slug === slug);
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

function toPublicCategory(cat: FirestoreCategory): Category {
  return {
    id: cat.id || cat.slug,
    name: cat.name,
    slug: cat.slug,
    description: cat.description,
    displayOrder: cat.displayOrder,
  };
}

function toPublicArticle(
  post: FirestorePost,
  catMap: Map<string, Category>,
  nowMs: number,
  settings: FirestoreSiteSettings,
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
  const sanitizedContent = cleanArticleBodyHtml(
    post.content,
    post.title,
    post.featuredImageAlt,
  );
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

function buildBootstrapFromSnapshot(
  snap: PublicCatalogSnapshot,
  articles: Article[],
): BootstrapData {
  const categories = snap.categories.map(toPublicCategory);
  const navigation: NavItem[] = snap.navigation
    .filter((n) => !/^\/admin(?:\/|$)/i.test((n.href || '').trim()))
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
    contactEmail: snap.settings.contactEmail,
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
  return {
    settings,
    categories,
    navigation,
    breaking: articles.filter((a) => a.isBreaking).slice(0, 5),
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
  const published = snap.posts.map((p) => toPublicArticle(p, catMap, nowMs, snap.settings));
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
    const slug = safeDecodeSegment(pathname.replace('/category/', '').split('/')[0] || '').toLowerCase();
    const page = parsePageParam(params);
    const category = catMap.get(slug) || null;
    if (!category) {
      route = { kind: 'category', slug, page, data: null };
    } else {
      const matching = published.filter((a) => a.categorySlug === slug);
      const popular = [...matching].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5);
      const pageSize = 9;
      const total = matching.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const items = matching.slice((page - 1) * pageSize, page * pageSize);
      const data: CategoryDetailData = { category, items, popular, total, page, totalPages };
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
  } else if (/^\/(post|news|article|blog)\/[^/]+/.test(pathname)) {
    const slug = safeDecodeSegment(
      pathname.replace(/^\/(post|news|article|blog)\//, '').split('/')[0] || '',
    ).toLowerCase();
    const target = published.find((a) => a.slug === slug) || null;
    if (!target) {
      route = { kind: 'article', slug, data: null };
    } else {
      const targetTagSlugs = new Set(target.tags.map((t) => t.slug));
      const related = published
        .filter((a) => {
          if (a.id === target.id) return false;
          const sameCategory = Boolean(target.categorySlug && a.categorySlug === target.categorySlug);
          const sharedTag = a.tags.some((t) => targetTagSlugs.has(t.slug));
          return sameCategory || sharedTag;
        })
        .map((a) => {
          const sameCategoryScore = target.categorySlug && a.categorySlug === target.categorySlug ? 10 : 0;
          const sharedTagScore = a.tags.filter((t) => targetTagSlugs.has(t.slug)).length;
          return { article: a, score: sameCategoryScore + sharedTagScore };
        })
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.article)
        .slice(0, 4);
      const trending = published
        .filter((a) => a.isTrendingActive && a.id !== target.id)
        .slice(0, 5);
      const currentIdx = published.findIndex((a) => a.id === target.id);
      const previousArticle = currentIdx > 0 ? published[currentIdx - 1] : null;
      const nextArticle =
        currentIdx >= 0 && currentIdx < published.length - 1 ? published[currentIdx + 1] : null;
      const data: ArticleDetailData = {
        article: target,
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

function buildRouteHeadMetadata(
  reqPath: string,
  baseUrl: string,
  snap: PublicCatalogSnapshot,
  isNotFound = false,
): {
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: 'website' | 'article';
  ogImage: string;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  authorName?: string;
  noIndex?: boolean;
  schemas: Record<string, unknown>[];
} {
  const { pathname: cleanPath, params } = parseReqUrl(reqPath);
  const page = parsePageParam(params);
  const siteName = normalizeSingleSpaces(snap.settings.siteName) || 'Trend Khabar';

  let socialSameAs: string[] = [];
  try {
    const parsed = JSON.parse(snap.settings.socialLinksJson || '{}') as Record<string, string>;
    socialSameAs = Object.values(parsed).filter((v) => {
      if (typeof v !== 'string' || !v.startsWith('https://')) return false;
      try {
        return new URL(v).pathname !== '/';
      } catch {
        return false;
      }
    });
  } catch {
    socialSameAs = [];
  }

  const orgSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    name: siteName,
    url: baseUrl,
    description: formatMetaDescription(snap.settings.defaultSeoDescription, '', 160),
    logo: {
      '@type': 'ImageObject',
      url: `${baseUrl}/Khabar-01.png`,
    },
    publishingPrinciples: `${baseUrl}/editorial-policy`,
    ...(socialSameAs.length > 0 ? { sameAs: socialSameAs } : {}),
  };

  if (isNotFound || cleanPath === '/404') {
    return {
      title: formatMetaTitle('404 — Page Not Found', siteName, 60),
      description: formatMetaDescription(
        `The requested news report, category, or page could not be located on ${siteName}.`,
        '',
        160,
      ),
      canonicalUrl: `${baseUrl}/404`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      noIndex: true,
      schemas: [orgSchema],
    };
  }

  // Article Route (/post/:slug, /news/:slug, /article/:slug, /blog/:slug)
  const articleMatch = cleanPath.match(/^\/(post|news|article|blog)\/([^/]+)/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[2]).toLowerCase();
    const post = snap.posts.find((p) => p.slug === slug);
    if (!post) {
      return {
        title: formatMetaTitle('Story Not Found', siteName, 60),
        description: formatMetaDescription(
          'This dispatch may have been relocated or is currently undergoing editorial review.',
          '',
          160,
        ),
        canonicalUrl: `${baseUrl}/post/${slug}`,
        ogType: 'website',
        ogImage: `${baseUrl}/Khabar-01.png`,
        noIndex: true,
        schemas: [orgSchema],
      };
    }

    const canonicalUrl = `${baseUrl}/post/${post.slug}`;
    const ogImage = resolvePublicImageUrl(post.featuredImage, baseUrl);
    const title = formatMetaTitle(post.seoTitle || post.title, siteName, 60);
    const description = formatMetaDescription(
      post.seoDescription || post.excerpt,
      snap.settings.defaultSeoDescription,
      160,
    );
    const resolvedAuthor = resolvePostAuthor(post, snap.settings);
    const authorName = resolvedAuthor.name;
    const authorUrl = `${baseUrl}/author/${resolvedAuthor.slug}`;
    const authorPhotoUrl = resolvePublicImageUrl(resolvedAuthor.photo, baseUrl);
    const publishedTime = post.publishedAtIso || post.createdAtIso;
    const modifiedTime = post.updatedAtIso || publishedTime;

    const newsArticleSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: normalizeSingleSpaces(post.seoTitle || post.title),
      description,
      image: [ogImage],
      datePublished: publishedTime,
      dateModified: modifiedTime,
      author: {
        '@type': 'Person',
        name: authorName,
        url: authorUrl,
        description: resolvedAuthor.bio,
        image: authorPhotoUrl,
      },
      publisher: {
        '@type': 'NewsMediaOrganization',
        name: siteName,
        url: baseUrl,
        logo: {
          '@type': 'ImageObject',
          url: `${baseUrl}/Khabar-01.png`,
        },
      },
      ...(post.categoryName ? { articleSection: post.categoryName } : {}),
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': canonicalUrl,
      },
    };

    const breadcrumbItems: Record<string, unknown>[] = [
      { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
    ];
    if (post.categorySlug) {
      breadcrumbItems.push({
        '@type': 'ListItem',
        position: 2,
        name: post.categoryName || post.categorySlug,
        item: `${baseUrl}/category/${post.categorySlug}`,
      });
    }
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: post.categorySlug ? 3 : 2,
      name: post.title,
      item: canonicalUrl,
    });

    const breadcrumbSchema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbItems,
    };

    return {
      title,
      description,
      canonicalUrl,
      ogType: 'article',
      ogImage,
      publishedTime,
      modifiedTime,
      section: post.categoryName || undefined,
      authorName,
      schemas: [newsArticleSchema, breadcrumbSchema, orgSchema],
    };
  }

  // Category Route (/category/:slug)
  if (cleanPath.startsWith('/category/')) {
    const slug = safeDecodeSegment(cleanPath.replace('/category/', '').split('/')[0]).toLowerCase();
    const cat = snap.categories.find((c) => c.slug === slug);
    if (!cat) {
      return {
        title: formatMetaTitle('Section Not Found', siteName, 60),
        description: formatMetaDescription(
          'The requested news category does not exist or has been relocated.',
          '',
          160,
        ),
        canonicalUrl: `${baseUrl}/category/${slug}`,
        ogType: 'website',
        ogImage: `${baseUrl}/Khabar-01.png`,
        noIndex: true,
        schemas: [orgSchema],
      };
    }
    const catName = cat.name || slug;
    const canonicalPath = page > 1 ? `/category/${slug}?page=${page}` : `/category/${slug}`;
    const canonicalUrl = `${baseUrl}${canonicalPath}`;
    const firstPost = snap.posts.find((p) => p.categorySlug === slug);
    const title = formatMetaTitle(
      page > 1 ? `${catName} News — Page ${page}` : `${catName} News`,
      siteName,
      60,
    );
    const description = formatMetaDescription(
      cat.description,
      `Latest reporting, features, and analysis from the ${catName} desk at ${siteName}.`,
      160,
    );
    return {
      title,
      description,
      canonicalUrl,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(firstPost?.featuredImage || '', baseUrl),
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: title,
          description,
          url: canonicalUrl,
          isPartOf: { '@type': 'WebSite', name: siteName, url: baseUrl },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
            { '@type': 'ListItem', position: 2, name: catName, item: `${baseUrl}/category/${slug}` },
          ],
        },
      ],
    };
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
      return {
        title: formatMetaTitle('Author Archive Not Found', siteName, 60),
        description: formatMetaDescription(
          `No published articles were found for this author archive on ${siteName}.`,
          '',
          160,
        ),
        canonicalUrl: `${baseUrl}/author/${aSlug}`,
        ogType: 'website',
        ogImage: `${baseUrl}/Khabar-01.png`,
        noIndex: true,
        schemas: [orgSchema],
      };
    }
    const resolvedAuthor = resolvePostAuthor(matchedPost, snap.settings);
    const authorName = resolvedAuthor.name;
    const authorPhotoUrl = resolvePublicImageUrl(resolvedAuthor.photo, baseUrl);
    const canonicalSlug = resolvedAuthor.slug;
    const canonicalPath = page > 1 ? `/author/${canonicalSlug}?page=${page}` : `/author/${canonicalSlug}`;
    const canonicalUrl = `${baseUrl}${canonicalPath}`;
    const title = formatMetaTitle(
      page > 1 ? `Articles by ${authorName} — Page ${page}` : `Articles by ${authorName}`,
      siteName,
      60,
    );
    const description = formatMetaDescription(
      resolvedAuthor.bio,
      `Published articles and investigations attributed to ${authorName} at ${siteName}.`,
      160,
    );
    return {
      title,
      description,
      canonicalUrl,
      ogType: 'website',
      ogImage: authorPhotoUrl,
      authorName,
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'ProfilePage',
          url: canonicalUrl,
          mainEntity: {
            '@type': 'Person',
            name: authorName,
            url: `${baseUrl}/author/${canonicalSlug}`,
            description: resolvedAuthor.bio,
            image: authorPhotoUrl,
            worksFor: { '@type': 'NewsMediaOrganization', name: siteName, url: baseUrl },
          },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
            { '@type': 'ListItem', position: 2, name: authorName, item: `${baseUrl}/author/${canonicalSlug}` },
          ],
        },
      ],
    };
  }

  // Latest Dispatches Archive (/latest)
  if (cleanPath === '/latest') {
    const canonicalPath = page > 1 ? `/latest?page=${page}` : '/latest';
    const canonicalUrl = `${baseUrl}${canonicalPath}`;
    const title = formatMetaTitle(
      page > 1 ? `Latest News Archive — Page ${page}` : 'Latest News & Dispatches',
      siteName,
      60,
    );
    const description = formatMetaDescription(
      `Browse all published news dispatches, investigations, and analysis chronologically on ${siteName}.`,
      '',
      160,
    );
    return {
      title,
      description,
      canonicalUrl,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(snap.posts[0]?.featuredImage || '', baseUrl),
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: title,
          description,
          url: canonicalUrl,
          isPartOf: { '@type': 'WebSite', name: siteName, url: baseUrl },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
            { '@type': 'ListItem', position: 2, name: 'Latest News', item: `${baseUrl}/latest` },
          ],
        },
      ],
    };
  }

  // Trending Route (/trending)
  if (cleanPath === '/trending') {
    const canonicalPath = page > 1 ? `/trending?page=${page}` : '/trending';
    const canonicalUrl = `${baseUrl}${canonicalPath}`;
    return {
      title: formatMetaTitle(
        page > 1 ? `Trending News — Page ${page}` : 'Trending News',
        siteName,
        60,
      ),
      description: formatMetaDescription(
        'Active trending investigations and high-impact dispatches curated for a rolling 10-day editorial window.',
        '',
        160,
      ),
      canonicalUrl,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(
        snap.posts.find((p) => p.isTrending)?.featuredImage || snap.posts[0]?.featuredImage || '',
        baseUrl,
      ),
      schemas: [orgSchema],
    };
  }

  // Search Route (/search)
  if (cleanPath === '/search') {
    const q = normalizeSingleSpaces(params.get('q') || '');
    return {
      title: formatMetaTitle(q ? `Search Archive: ${q}` : 'Search Archive', siteName, 60),
      description: formatMetaDescription(
        `Search articles, investigations, topics, categories, and tags across ${siteName}.`,
        '',
        160,
      ),
      canonicalUrl: `${baseUrl}/search`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      noIndex: true,
      schemas: [orgSchema],
    };
  }

  // Static E-E-A-T Routes
  if (cleanPath === '/about') {
    return {
      title: formatMetaTitle(`About ${siteName}`, siteName, 60),
      description: formatMetaDescription(
        `Learn about ${siteName}, our independent newsroom mission, coverage desks, and journalistic accountability.`,
        '',
        160,
      ),
      canonicalUrl: `${baseUrl}/about`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [orgSchema],
    };
  }
  if (cleanPath === '/editorial-policy') {
    return {
      title: formatMetaTitle('Editorial Policy & Standards', siteName, 60),
      description: formatMetaDescription(
        `Source verification, attribution, independence charter, and corrections policy at ${siteName}.`,
        '',
        160,
      ),
      canonicalUrl: `${baseUrl}/editorial-policy`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [orgSchema],
    };
  }
  if (cleanPath === '/contact') {
    return {
      title: formatMetaTitle('Contact the Newsroom', siteName, 60),
      description: formatMetaDescription(
        `Reach ${siteName} editorial desk, corrections team, and press office (${snap.settings.contactEmail}).`,
        '',
        160,
      ),
      canonicalUrl: `${baseUrl}/contact`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'ContactPage',
          url: `${baseUrl}/contact`,
          mainEntity: orgSchema,
        },
      ],
    };
  }

  const staticPageMeta: Record<string, { title: string; description: string }> = {
    '/privacy-policy': {
      title: formatMetaTitle('Privacy Policy', siteName, 60),
      description: formatMetaDescription(
        `How ${siteName} collects, uses, protects, and shares visitor information, including advertising and cookie disclosures.`,
        '',
        160,
      ),
    },
    '/terms': {
      title: formatMetaTitle('Terms & Conditions', siteName, 60),
      description: formatMetaDescription(
        `Terms and conditions governing access to and use of ${siteName} and its published content.`,
        '',
        160,
      ),
    },
    '/disclaimer': {
      title: formatMetaTitle('Disclaimer', siteName, 60),
      description: formatMetaDescription(
        `Important information about the scope, accuracy, sources, and use of reporting published by ${siteName}.`,
        '',
        160,
      ),
    },
  };
  const pageMeta = staticPageMeta[cleanPath];
  if (pageMeta) {
    const canonicalUrl = `${baseUrl}${cleanPath}`;
    return {
      title: pageMeta.title,
      description: pageMeta.description,
      canonicalUrl,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [orgSchema],
    };
  }

  // Homepage
  if (cleanPath === '/' || cleanPath === '') {
    return {
      title: formatMetaTitle(
        snap.settings.defaultSeoTitle || `${siteName} — Global News & Trending Reporting`,
        siteName,
        60,
      ),
      description: formatMetaDescription(snap.settings.defaultSeoDescription, '', 160),
      canonicalUrl: `${baseUrl}/`,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(snap.posts[0]?.featuredImage || '', baseUrl),
      schemas: [
        orgSchema,
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: siteName,
          url: baseUrl,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${baseUrl}/search?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
          },
        },
      ],
    };
  }

  // Unmatched paths fallback
  return {
    title: formatMetaTitle('404 — Page Not Found', siteName, 60),
    description: formatMetaDescription(
      `The requested news report, category, or page could not be located on ${siteName}.`,
      '',
      160,
    ),
    canonicalUrl: `${baseUrl}/404`,
    ogType: 'website',
    ogImage: `${baseUrl}/Khabar-01.png`,
    noIndex: true,
    schemas: [orgSchema],
  };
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
    const stripped = html
      .replace(/<!-- Google Tag Manager -->[\s\S]*?<!-- End Google Tag Manager -->/gi, '')
      .replace(/<!-- Google Tag Manager \(noscript\) -->[\s\S]*?<!-- End Google Tag Manager \(noscript\) -->/gi, '')
      .replace(/<script[^>]*id="tk-ga4-[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<script[^>]*src="[^"]*googletagmanager\.com\/(?:gtm|gtag)[^"]*"[^>]*><\/script>/gi, '');
    return stripped.replace('</head>', '<meta name="robots" content="noindex,follow" /></head>');
  }

  const meta = buildRouteHeadMetadata(reqPath, baseUrl, snap, isNotFound);
  const siteName = normalizeSingleSpaces(snap.settings.siteName) || 'Trend Khabar';
  const cfg = resolveGoogleEnvConfig(env, snap.settings);
  const gtmCheck = await checkGtmContainerForGa4(GTM_CONTAINER_ID, cfg.ga4MeasurementId);
  const effectiveGa4Id = cfg.ga4MeasurementId || gtmCheck.detectedMeasurementIds[0] || '';
  const gscToken = normalizeGscToken(snap.settings.gscVerificationTag);
  const twitterSite = (snap.settings.twitterHandle || '').trim();

  // Replace base placeholder meta tags cleanly to avoid duplicate head tags
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(meta.title)}</title>`)
    .replace(
      /<meta\s+name="description"[\s\S]*?\/>/i,
      `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`,
    )
    .replace(/<meta\s+property="og:(title|description|type|site_name|image)"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+name="twitter:(card|title|description|image)"[\s\S]*?\/>\s*/gi, '')
    .replace(/<meta\s+name="robots"[\s\S]*?\/>\s*/gi, '');

  const headAdditions: string[] = [
    `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />`,
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtmlAttr(siteName)} RSS Feed" href="${escapeHtmlAttr(`${baseUrl}/rss.xml`)}" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `<meta property="og:type" content="${meta.ogType}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(meta.canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(siteName)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(meta.ogImage)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(meta.ogImage)}" />`,
  ];

  if (meta.noIndex) {
    headAdditions.push('<meta name="robots" content="noindex,follow" />');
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
  if (meta.authorName) {
    headAdditions.push(
      `<meta name="author" content="${escapeHtmlAttr(meta.authorName)}" />`,
    );
  }
  if (gscToken) {
    headAdditions.push(
      `<meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" data-managed-by="trend-khabar-admin" />`,
    );
  }
  // Only inject direct gtag script if GTM container does NOT already load GA4 or target GA4 ID is not matched by GTM
  if (cfg.ga4MeasurementId && (!gtmCheck.hasGa4Tag || !gtmCheck.matchesTarget)) {
    headAdditions.push(
      `<script id="tk-ga4-gtag-src" async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cfg.ga4MeasurementId)}"></script>`,
      `<script id="tk-ga4-gtag-init" data-ga4-id="${escapeHtmlAttr(cfg.ga4MeasurementId)}">window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', ${JSON.stringify(cfg.ga4MeasurementId)}, { send_page_view: false });</script>`,
    );
  }
  if (meta.schemas.length > 0) {
    headAdditions.push(
      `<script id="meridian-jsonld-schema" type="application/ld+json">${safeJsonLd(meta.schemas)}</script>`,
    );
  }

  out = out.replace('</head>', `    ${headAdditions.join('\n    ')}\n  </head>`);

  // Render full public React tree on the server for crawlers and instant First Contentful Paint
  const ssrPayload = buildSsrPayloadForRequest(reqPath, baseUrl, snap, Date.now(), {
    ga4MeasurementId: effectiveGa4Id,
    gtmHasGa4: gtmCheck.hasGa4Tag,
  });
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
