import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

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
}

interface ServiceAccountCreds {
  type: 'service_account';
  project_id: string;
  private_key_id?: string;
  private_key: string;
  client_email: string;
  token_uri: string;
}

export interface IndexingAttemptStatus {
  at: string;
  url: string;
  type: 'URL_UPDATED' | 'URL_DELETED';
  ok: boolean;
  status: 'submitted' | 'not_configured' | 'error';
  message: string;
  httpStatus?: number;
}

const AUTHORIZED_ADMIN_EMAILS = ['aribashbz@gmail.com', 'admin@trendkhabar.com'];
const FIREBASE_SECURETOKEN_X509_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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
  socialLinksJson: JSON.stringify({
    x: 'https://x.com',
    linkedin: 'https://linkedin.com',
    youtube: 'https://youtube.com',
  }),
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: '',
};

let cachedFirebaseConfig: {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
} | null = null;

export function getFirebaseConfig() {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'),
  ) as {
    projectId?: string;
    apiKey?: string;
    firestoreDatabaseId?: string;
  };
  cachedFirebaseConfig = {
    projectId: raw.projectId || '',
    apiKey: raw.apiKey || '',
    firestoreDatabaseId: raw.firestoreDatabaseId || '(default)',
  };
  return cachedFirebaseConfig;
}

// ============================================================================
// SECURE GOOGLE INDEXING SERVICE ACCOUNT STATE (SERVER-MEMORY ONLY)
// ============================================================================
let runtimeServiceAccount: ServiceAccountCreds | null = null;
let cachedOAuthToken: { token: string; expiresAtMs: number; clientEmail: string } | null = null;
let lastIndexingAttempt: IndexingAttemptStatus | null = null;

function parseServiceAccountJson(rawInput: string): ServiceAccountCreds {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawInput);
  } catch {
    throw new Error('Invalid JSON format for Google Service Account credentials.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Service Account JSON must be a valid JSON object.');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.type !== 'service_account') {
    throw new Error('JSON must have "type": "service_account".');
  }
  const clientEmail = typeof obj.client_email === 'string' ? obj.client_email.trim() : '';
  const privateKey = typeof obj.private_key === 'string' ? obj.private_key.replace(/\\n/g, '\n') : '';
  const projectId = typeof obj.project_id === 'string' ? obj.project_id.trim() : '';
  const tokenUri =
    typeof obj.token_uri === 'string' && obj.token_uri.startsWith('https://')
      ? obj.token_uri.trim()
      : 'https://oauth2.googleapis.com/token';

  if (!clientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
    throw new Error('Service Account JSON is missing a valid client_email.');
  }
  if (!privateKey.includes('BEGIN') || !privateKey.includes('PRIVATE KEY')) {
    throw new Error('Service Account JSON is missing a valid PEM private_key.');
  }
  if (!projectId) {
    throw new Error('Service Account JSON is missing project_id.');
  }

  return {
    type: 'service_account',
    project_id: projectId,
    private_key_id: typeof obj.private_key_id === 'string' ? obj.private_key_id : undefined,
    private_key: privateKey,
    client_email: clientEmail,
    token_uri: tokenUri,
  };
}

function getActiveServiceAccount(): {
  creds: ServiceAccountCreds | null;
  source: 'env' | 'runtime' | 'none';
} {
  const envRaw = (process.env['GOOGLE_INDEXING_SA_JSON'] || '').trim();
  if (envRaw) {
    try {
      return { creds: parseServiceAccountJson(envRaw), source: 'env' };
    } catch {
      // Fall back cleanly if env value is malformed
    }
  }
  if (runtimeServiceAccount) {
    return { creds: runtimeServiceAccount, source: 'runtime' };
  }
  return { creds: null, source: 'none' };
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const head = local.slice(0, Math.min(4, local.length));
  return `${head}***@${domain}`;
}

export function getIndexingConfigSummary() {
  const { creds, source } = getActiveServiceAccount();
  return {
    configured: Boolean(creds),
    source,
    projectId: creds?.project_id || '',
    clientEmailMasked: creds ? maskEmail(creds.client_email) : '',
    lastAttempt: lastIndexingAttempt,
  };
}

export function setRuntimeServiceAccountJson(rawJson: string) {
  const parsed = parseServiceAccountJson(rawJson);
  runtimeServiceAccount = parsed;
  cachedOAuthToken = null;
  return getIndexingConfigSummary();
}

export function clearRuntimeServiceAccountJson() {
  runtimeServiceAccount = null;
  cachedOAuthToken = null;
  return getIndexingConfigSummary();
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
    if (!payload.email_verified || !AUTHORIZED_ADMIN_EMAILS.includes(email)) {
      return null;
    }

    return { uid: payload.sub, email };
  } catch {
    return null;
  }
}

// ============================================================================
// GOOGLE INDEXING API v3 PUBLISHER
// ============================================================================
async function getGoogleIndexingAccessToken(creds: ServiceAccountCreds): Promise<string> {
  if (
    cachedOAuthToken &&
    cachedOAuthToken.clientEmail === creds.client_email &&
    Date.now() < cachedOAuthToken.expiresAtMs - 60_000
  ) {
    return cachedOAuthToken.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString(
    'base64url',
  );
  const claim = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/indexing',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
    'utf8',
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  signer.end();
  const signature = signer.sign(creds.private_key).toString('base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || 'Failed to obtain Google Indexing OAuth token.',
    );
  }

  cachedOAuthToken = {
    token: tokenJson.access_token,
    expiresAtMs: Date.now() + Number(tokenJson.expires_in || 3600) * 1000,
    clientEmail: creds.client_email,
  };
  return cachedOAuthToken.token;
}

export async function publishUrlToGoogleIndexing(
  targetUrl: string,
  type: 'URL_UPDATED' | 'URL_DELETED' = 'URL_UPDATED',
): Promise<IndexingAttemptStatus> {
  const { creds } = getActiveServiceAccount();
  if (!creds) {
    const status: IndexingAttemptStatus = {
      at: new Date().toISOString(),
      url: targetUrl,
      type,
      ok: false,
      status: 'not_configured',
      message:
        'Google Indexing API Service Account JSON is not configured yet. Add it in Admin -> SEO Settings to enable instant Google indexing.',
    };
    lastIndexingAttempt = status;
    return status;
  }

  try {
    const accessToken = await getGoogleIndexingAccessToken(creds);
    const res = await fetch('https://indexing.googleapis.com/v3/urlNotifications:publish', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ url: targetUrl, type }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      urlNotificationMetadata?: { url?: string };
      error?: { message?: string };
    };

    if (!res.ok) {
      const status: IndexingAttemptStatus = {
        at: new Date().toISOString(),
        url: targetUrl,
        type,
        ok: false,
        status: 'error',
        httpStatus: res.status,
        message:
          data.error?.message || `Google Indexing API returned HTTP ${res.status}.`,
      };
      lastIndexingAttempt = status;
      return status;
    }

    const status: IndexingAttemptStatus = {
      at: new Date().toISOString(),
      url: data.urlNotificationMetadata?.url || targetUrl,
      type,
      ok: true,
      status: 'submitted',
      httpStatus: res.status,
      message: `Submitted ${type} notification to Google Indexing API.`,
    };
    lastIndexingAttempt = status;
    return status;
  } catch (err) {
    const status: IndexingAttemptStatus = {
      at: new Date().toISOString(),
      url: targetUrl,
      type,
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Google Indexing API request failed.',
    };
    lastIndexingAttempt = status;
    return status;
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

export function invalidateSeoSnapshotCache() {
  cachedSnapshot = null;
}

export async function getPublicSeoSnapshot(): Promise<PublicCatalogSnapshot> {
  if (cachedSnapshot && Date.now() - cachedSnapshot.fetchedAtMs < SNAPSHOT_TTL_MS) {
    return cachedSnapshot;
  }

  const { projectId, apiKey, firestoreDatabaseId } = getFirebaseConfig();
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${firestoreDatabaseId}/documents`;
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';

  const [settingsRes, categoriesRes, postsRes] = await Promise.allSettled([
    fetch(`${base}/settings/site${keyParam}`),
    fetch(`${base}:runQuery${keyParam}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'categories' }],
          limit: 50,
        },
      }),
    }),
    fetch(`${base}:runQuery${keyParam}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'posts' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'status' },
              op: 'EQUAL',
              value: { stringValue: 'published' },
            },
          },
          limit: 200,
        },
      }),
    }),
  ]);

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
        gscSiteUrl: readStr(f, 'gscSiteUrl', ''),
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
  if (postsRes.status === 'fulfilled' && postsRes.value.ok) {
    const rows = (await postsRes.value.json().catch(() => [])) as Array<{
      document?: {
        name?: string;
        createTime?: string;
        updateTime?: string;
        fields?: Record<string, FirestoreFieldVal>;
      };
    }>;
    const nowIso = new Date().toISOString();
    for (const row of rows) {
      const docObj = row.document;
      const f = docObj?.fields;
      if (!f) continue;
      const slug = readStr(f, 'slug') || (docObj?.name?.split('/').pop() || '');
      if (!slug) continue;
      const createdAtIso = readIso(f, 'createdAt', docObj?.createTime || nowIso);
      const updatedAtIso = readIso(f, 'updatedAt', docObj?.updateTime || createdAtIso);
      const publishedAtMs = readNum(f, 'publishedAtMs', Date.parse(createdAtIso) || Date.now());
      posts.push({
        id: slug,
        title: readStr(f, 'title', slug),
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
        publishedAtIso: publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : createdAtIso,
        isBreaking: readBool(f, 'isBreaking', false),
        isTrending: readBool(f, 'isTrending', false),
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
  if (!rawUrl) return `${baseUrl}/Khabar-01.png`;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
  if (rawUrl.startsWith('/')) return `${baseUrl}${rawUrl}`;
  return `${baseUrl}/${rawUrl}`;
}

export function buildRobotsTxt(baseUrl: string): string {
  return [
    '# Trend Khabar — Search & AI Crawler Policy',
    'User-agent: Googlebot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: Googlebot-News',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: GPTBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: Applebot-Extended',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    `Host: ${baseUrl}`,
    `Sitemap: ${baseUrl}/sitemap.xml`,
    `Sitemap: ${baseUrl}/news-sitemap.xml`,
    '',
  ].join('\n');
}

export function buildSitemapXml(baseUrl: string, snap: PublicCatalogSnapshot): string {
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
    { path: '/search', lastmod: todayIso, changefreq: 'daily', priority: '0.5' },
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

  const xmlRows = entries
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

export function buildNewsSitemapXml(baseUrl: string, snap: PublicCatalogSnapshot): string {
  const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
  const recentPosts = snap.posts.filter((p) => p.publishedAtMs >= cutoffMs);
  const pubName = snap.settings.siteName || 'Trend Khabar';

  const xmlRows = recentPosts
    .map((post) => {
      const pubDate = post.publishedAtIso || post.createdAtIso;
      const keywords = [post.categoryName, ...post.tagNames].filter(Boolean).slice(0, 8).join(', ');
      return [
        '  <url>',
        `    <loc>${escapeXml(`${baseUrl}/post/${encodeURIComponent(post.slug)}`)}</loc>`,
        '    <news:news>',
        '      <news:publication>',
        `        <news:name>${escapeXml(pubName)}</news:name>`,
        '        <news:language>en</news:language>',
        '      </news:publication>',
        `      <news:publication_date>${escapeXml(pubDate)}</news:publication_date>`,
        `      <news:title>${escapeXml(post.title)}</news:title>`,
        ...(keywords ? [`      <news:keywords>${escapeXml(keywords)}</news:keywords>`] : []),
        '    </news:news>',
        '  </url>',
      ].join('\n');
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">',
    ...(xmlRows ? [xmlRows] : []),
    '</urlset>',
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
    `- Google News Sitemap (48h): [news-sitemap.xml](${baseUrl}/news-sitemap.xml)`,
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
  const cleanPath = reqPath.split('?')[0] || '/';
  const siteName = snap.settings.siteName || 'Trend Khabar';

  let socialSameAs: string[] = [];
  try {
    const parsed = JSON.parse(snap.settings.socialLinksJson || '{}') as Record<string, string>;
    socialSameAs = Object.values(parsed).filter((v) => typeof v === 'string' && v.startsWith('http'));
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
    const slug = decodeURIComponent(articleMatch[2]).toLowerCase();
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
    const slug = decodeURIComponent(cleanPath.replace('/category/', '').split('/')[0]).toLowerCase();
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
    const aSlug = decodeURIComponent(cleanPath.replace('/author/', '').split('/')[0]).toLowerCase();
    const matchedPost = snap.posts.find((p) => authorToSlug(p.authorName) === aSlug);
    const authorName = matchedPost?.authorName || aSlug.replace(/-/g, ' ');
    const canonicalUrl = `${baseUrl}/author/${aSlug}`;
    return {
      title: `${authorName} — Journalist Archive — ${siteName}`,
      description: `Read published articles and investigative reporting by ${authorName} at ${siteName}.`,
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
    return html;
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
    .replace(/<meta\s+name="twitter:(card|title|description|image)"[\s\S]*?\/>\s*/gi, '');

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
