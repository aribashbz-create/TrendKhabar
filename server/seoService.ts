import crypto from 'crypto';
import firebaseConfig from '../firebase-applet-config.json';

export interface FirestoreSiteSettings {
  siteName: string;
  tagline: string;
  logoText: string;
  contactEmail: string;
  defaultSeoTitle: string;
  defaultSeoDescription: string;
  twitterHandle: string;
  footerAbout: string;
  socialLinksJson: string;
  ga4MeasurementId: string;
  gscVerificationTag: string;
  gscSiteUrl: string;
}

export interface FirestoreCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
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
  tagNames: string[];
  authorName: string;
  seoTitle: string;
  seoDescription: string;
  publishedAtMs: number;
  updatedAtIso: string;
  createdAtIso: string;
  publishedAtIso: string;
  isBreaking: boolean;
  isTrending: boolean;
  status?: string;
}

const AUTHORIZED_ADMIN_EMAILS = ['admin@trendkhabar.com'];
const AUTHORIZED_ADMIN_UIDS = ['2Fpplj9OOMf9cpp3gg37DxU5xpF2'];
const FIREBASE_SECURETOKEN_X509_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const PUBLIC_SITE_REFERER = 'https://www.trendkhabar.com/';

const DEFAULT_SETTINGS: FirestoreSiteSettings = {
  siteName: 'Trend Khabar',
  tagline: 'Independent Global Journalism & Trending Investigations',
  logoText: 'Trend Khabar',
  contactEmail: 'Admin@trendkhabar.com',
  defaultSeoTitle: 'Trend Khabar — Global News & Trending Reporting',
  defaultSeoDescription:
    'Read trending global investigations, breaking dispatches, and authoritative reporting across world affairs, technology, business, science, and culture.',
  twitterHandle: '@trendkhabar',
  footerAbout:
    'An independent international newsroom dedicated to verifiable reporting, investigative depth, and clear daily coverage of global affairs.',
  socialLinksJson: '{}',
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: 'https://trendkhabar.com/',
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
    const isAuthorizedByUid = !isAnonymous && AUTHORIZED_ADMIN_UIDS.includes(payload.sub);
    const isAuthorizedByVerifiedEmail =
      Boolean(payload.email_verified) && AUTHORIZED_ADMIN_EMAILS.includes(email);
    if (!isAuthorizedByUid && !isAuthorizedByVerifiedEmail) {
      return null;
    }

    return { uid: payload.sub, email: email || AUTHORIZED_ADMIN_EMAILS[0] };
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

export function authorToSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'editorial-desk'
  );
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

  const [settingsRes, categoriesRes, postRowsResult] = await Promise.allSettled([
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
        siteName: readStr(f, 'siteName', DEFAULT_SETTINGS.siteName),
        tagline: readStr(f, 'tagline', DEFAULT_SETTINGS.tagline),
        logoText: readStr(f, 'logoText', DEFAULT_SETTINGS.logoText),
        contactEmail: readStr(f, 'contactEmail', DEFAULT_SETTINGS.contactEmail),
        defaultSeoTitle: readStr(f, 'defaultSeoTitle', DEFAULT_SETTINGS.defaultSeoTitle),
        defaultSeoDescription: readStr(
          f,
          'defaultSeoDescription',
          DEFAULT_SETTINGS.defaultSeoDescription,
        ),
        twitterHandle: readStr(f, 'twitterHandle', DEFAULT_SETTINGS.twitterHandle),
        footerAbout: readStr(f, 'footerAbout', DEFAULT_SETTINGS.footerAbout),
        socialLinksJson: readStr(f, 'socialLinksJson', DEFAULT_SETTINGS.socialLinksJson),
        ga4MeasurementId: readStr(f, 'ga4MeasurementId', ''),
        gscVerificationTag: readStr(f, 'gscVerificationTag', ''),
        gscSiteUrl: readStr(f, 'gscSiteUrl', '') || DEFAULT_SETTINGS.gscSiteUrl,
      };
    }
  }

  const categories: FirestoreCategory[] = [];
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
        name: readStr(f, 'name', slug),
        slug,
        description: readStr(f, 'description', ''),
        displayOrder: readNum(f, 'displayOrder', 0),
      });
    }
    categories.sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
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
      const publishedAtIso = publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : '';
      posts.push({
        id: slug,
        title: readStr(f, 'title', '').trim(),
        slug,
        excerpt: readStr(f, 'excerpt', ''),
        content: readStr(f, 'content', ''),
        featuredImage: readStr(f, 'featuredImage', ''),
        featuredImageAlt: readStr(f, 'featuredImageAlt', ''),
        categorySlug: readStr(f, 'categorySlug', ''),
        categoryName: readStr(f, 'categoryName', ''),
        tagNames: readStrArray(f, 'tagNames'),
        authorName: readStr(f, 'authorName', 'Editorial Desk'),
        seoTitle: readStr(f, 'seoTitle', ''),
        seoDescription: readStr(f, 'seoDescription', ''),
        publishedAtMs,
        createdAtIso,
        updatedAtIso,
        publishedAtIso,
        isBreaking: readBool(f, 'isBreaking', false),
        isTrending: readBool(f, 'isTrending', false),
        status: 'published',
      });
    }
    posts.sort((a, b) => b.publishedAtMs - a.publishedAtMs);
  }

  cachedSnapshot = { fetchedAtMs: Date.now(), settings, categories, posts };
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
    const aSlug = authorToSlug(post.authorName);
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
      lines.push(
        `- [${post.title}](${baseUrl}/post/${post.slug}): ${summary} (${post.categoryName || 'News'}, ${dateStr}, by ${post.authorName})`,
      );
    }
  }

  const authors = new Map<string, string>();
  for (const post of snap.posts) {
    const aSlug = authorToSlug(post.authorName);
    if (!authors.has(aSlug)) authors.set(aSlug, post.authorName);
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
    lines.push(
      `### ${post.title}`,
      '',
      `- URL: ${baseUrl}/post/${post.slug}`,
      `- Section: ${post.categoryName || 'News'}`,
      `- Author: ${post.authorName} (${baseUrl}/author/${authorToSlug(post.authorName)})`,
      `- Published: ${post.publishedAtIso}`,
      `- Updated: ${post.updatedAtIso}`,
      ...(post.tagNames.length > 0 ? [`- Topics: ${post.tagNames.join(', ')}`] : []),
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

function buildRouteHeadMetadata(
  reqPath: string,
  baseUrl: string,
  snap: PublicCatalogSnapshot,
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
  schemas: Record<string, unknown>[];
} {
  const rawPath = reqPath.split('?')[0] || '/';
  const cleanPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : '/';
  const siteName = snap.settings.siteName || 'Trend Khabar';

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
    description: snap.settings.defaultSeoDescription,
    logo: {
      '@type': 'ImageObject',
      url: `${baseUrl}/Khabar-01.png`,
    },
    publishingPrinciples: `${baseUrl}/editorial-policy`,
    ...(socialSameAs.length > 0 ? { sameAs: socialSameAs } : {}),
  };

  // Article Route (/post/:slug, /news/:slug, /article/:slug, /blog/:slug)
  const articleMatch = cleanPath.match(/^\/(post|news|article|blog)\/([^/]+)/);
  if (articleMatch) {
    const slug = safeDecodeSegment(articleMatch[2]).toLowerCase();
    const post = snap.posts.find((p) => p.slug === slug);
    if (post) {
      const canonicalUrl = `${baseUrl}/post/${post.slug}`;
      const ogImage = resolvePublicImageUrl(post.featuredImage, baseUrl);
      const title = `${post.seoTitle || post.title} — ${siteName}`;
      const description = post.seoDescription || post.excerpt || snap.settings.defaultSeoDescription;
      const authorUrl = `${baseUrl}/author/${authorToSlug(post.authorName)}`;

      const newsArticleSchema: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        headline: post.seoTitle || post.title,
        description,
        image: [ogImage],
        datePublished: post.publishedAtIso,
        dateModified: post.updatedAtIso,
        author: {
          '@type': 'Person',
          name: post.authorName,
          url: authorUrl,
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
        publishedTime: post.publishedAtIso,
        modifiedTime: post.updatedAtIso,
        section: post.categoryName || undefined,
        authorName: post.authorName,
        schemas: [newsArticleSchema, breadcrumbSchema, orgSchema],
      };
    }
  }

  // Category Route (/category/:slug)
  if (cleanPath.startsWith('/category/')) {
    const slug = safeDecodeSegment(cleanPath.replace('/category/', '').split('/')[0]).toLowerCase();
    const cat = snap.categories.find((c) => c.slug === slug);
    const catName = cat?.name || slug;
    const canonicalUrl = `${baseUrl}/category/${slug}`;
    const firstPost = snap.posts.find((p) => p.categorySlug === slug);
    return {
      title: `${catName} News — ${siteName}`,
      description:
        cat?.description ||
        `Latest reporting, features, and analysis from the ${catName} desk at ${siteName}.`,
      canonicalUrl,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(firstPost?.featuredImage || '', baseUrl),
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: `${catName} News — ${siteName}`,
          url: canonicalUrl,
          isPartOf: { '@type': 'WebSite', name: siteName, url: baseUrl },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
            { '@type': 'ListItem', position: 2, name: catName, item: canonicalUrl },
          ],
        },
      ],
    };
  }

  // Author Archive Route (/author/:slug)
  if (cleanPath.startsWith('/author/')) {
    const aSlug = safeDecodeSegment(cleanPath.replace('/author/', '').split('/')[0]).toLowerCase();
    const matchedPost = snap.posts.find((p) => authorToSlug(p.authorName) === aSlug);
    const authorName = matchedPost?.authorName || aSlug.replace(/-/g, ' ');
    const canonicalUrl = `${baseUrl}/author/${aSlug}`;
    return {
      title: `Articles by ${authorName} — ${siteName}`,
      description: `Published articles attributed to ${authorName} at ${siteName}.`,
      canonicalUrl,
      ogType: 'website',
      ogImage: resolvePublicImageUrl(matchedPost?.featuredImage || '', baseUrl),
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'ProfilePage',
          url: canonicalUrl,
          mainEntity: {
            '@type': 'Person',
            name: authorName,
            url: canonicalUrl,
            worksFor: { '@type': 'NewsMediaOrganization', name: siteName, url: baseUrl },
          },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: baseUrl },
            { '@type': 'ListItem', position: 2, name: authorName, item: canonicalUrl },
          ],
        },
      ],
    };
  }

  // Static E-E-A-T Routes
  if (cleanPath === '/about') {
    return {
      title: `About ${siteName} — Editorial Mission & Standards`,
      description: `Learn about ${siteName}, our independent newsroom mission, coverage desks, and journalistic accountability.`,
      canonicalUrl: `${baseUrl}/about`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [orgSchema],
    };
  }
  if (cleanPath === '/editorial-policy') {
    return {
      title: `Editorial Policy & Standards — ${siteName}`,
      description: `Source verification, attribution, independence charter, and corrections policy at ${siteName}.`,
      canonicalUrl: `${baseUrl}/editorial-policy`,
      ogType: 'website',
      ogImage: `${baseUrl}/Khabar-01.png`,
      schemas: [orgSchema],
    };
  }
  if (cleanPath === '/contact') {
    return {
      title: `Contact the Newsroom — ${siteName}`,
      description: `Reach ${siteName} editorial desk, corrections team, and press office (${snap.settings.contactEmail}).`,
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

  // Other trust and policy pages have distinct server-delivered titles and descriptions.
  const staticPageMeta: Record<string, { title: string; description: string }> = {
    '/privacy-policy': {
      title: `Privacy Policy — ${siteName}`,
      description: `How ${siteName} collects, uses, protects, and shares visitor information, including advertising and cookie disclosures.`,
    },
    '/terms': {
      title: `Terms of Use — ${siteName}`,
      description: `Terms and conditions governing access to and use of ${siteName} and its published content.`,
    },
    '/disclaimer': {
      title: `Editorial Disclaimer — ${siteName}`,
      description: `Important information about the scope, accuracy, sources, and use of reporting published by ${siteName}.`,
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

  // Default / Homepage / Trending / Other routes
  const canonicalUrl = `${baseUrl}${cleanPath === '' ? '/' : cleanPath}`;
  return {
    title: snap.settings.defaultSeoTitle || `${siteName} — Global News & Trending Reporting`,
    description: snap.settings.defaultSeoDescription,
    canonicalUrl,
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

export function injectSeoIntoHtml(
  html: string,
  reqPath: string,
  baseUrl: string,
  snap: PublicCatalogSnapshot,
): string {
  // Never inject public SEO/GA4 snippets into /admin console HTML
  if (reqPath === '/admin' || reqPath.startsWith('/admin/')) {
    return html.replace('</head>', '<meta name="robots" content="noindex,follow" /></head>');
  }

  const meta = buildRouteHeadMetadata(reqPath, baseUrl, snap);
  const siteName = snap.settings.siteName || 'Trend Khabar';
  const ga4Id = normalizeGa4Id(snap.settings.ga4MeasurementId);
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

  if (reqPath.startsWith('/search') || reqPath === '/404' || reqPath.startsWith('/admin')) {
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
  if (ga4Id) {
    headAdditions.push(
      `<script id="tk-ga4-gtag-src" async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4Id)}"></script>`,
      `<script id="tk-ga4-gtag-init" data-ga4-id="${escapeHtmlAttr(ga4Id)}">window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', ${JSON.stringify(ga4Id)}, { send_page_view: false });</script>`,
    );
  }
  if (meta.schemas.length > 0) {
    headAdditions.push(
      `<script id="meridian-jsonld-schema" type="application/ld+json">${safeJsonLd(meta.schemas)}</script>`,
    );
  }

  return out.replace('</head>', `    ${headAdditions.join('\n    ')}\n  </head>`);
}
