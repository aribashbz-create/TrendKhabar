/**
 * Parallel server-side Supabase PostgreSQL adapter (OFF by default).
 *
 * Target Supabase project ref: `nkmoxmdvkfrfqiyaeukq`
 * Schema migration: `20261224074508_trendkhabar_parallel_firestore_schema`
 *
 * Design guarantees:
 * - Never imported by browser/client bundles (guards against `window` execution).
 * - Controlled by `ENABLE_SUPABASE_PARALLEL` (strictly defaults to `false`).
 * - Firebase Authentication (`focused-theorem-b6t0w`) remains the sole identity
 *   provider. ID tokens are verified server-side via RS256 JWKS (signature,
 *   issuer, audience, expiry, issued-at, and UID checks).
 * - Firebase Storage remains the media storage provider.
 * - Service-role key bypasses RLS on Supabase, so EVERY private table and
 *   owner-scoped read enforces explicit server-side Firebase Auth checks.
 * - Compatible with both Node.js (Express) and Cloudflare Pages Functions.
 */

import firebaseConfig from '../firebase-applet-config.json';
import { validateArticleForPublishing } from '../src/lib/articleSeoValidation.ts';
import {
  DEFAULT_PUBLIC_AUTHOR,
  PUBLIC_EDITORIAL_EMAIL,
  cleanArticleBodyHtml,
  cleanImageCaption,
  estimateReadingTimeMinutes,
  isGenericAdminAuthor,
  normalizeSingleSpaces,
  normalizeTagList,
  stripHtmlToPlainText,
} from '../src/lib/sharedUtils.ts';
import { verifyAuthorizedFirebaseAdminBearer } from './seoService.ts';

export type SupabaseEnvBinding =
  | string
  | { get: () => Promise<string> }
  | undefined;

export type SupabaseEnvMap = Record<string, SupabaseEnvBinding>;

export interface SupabaseRuntimeConfig {
  enabled: boolean;
  configured: boolean;
  supabaseUrl: string;
  serviceRoleKey: string;
  storageBucket: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAnonymous: boolean;
}

export interface UploadedImageRow {
  mimeType: string;
  dataBase64: string;
  sizeBytes: number;
}

export interface SupabaseStorageUploadResult {
  bucket: string;
  path: string;
  publicUrl: string;
  contentType: string;
  sizeBytes: number;
}

export type AdminReadableSupabaseTable =
  | 'admin_profiles'
  | 'user_profiles'
  | 'user_bookmarks'
  | 'contact_inquiries'
  | 'newsletter_subscribers'
  | 'newsletter_signups'
  | 'active_sessions'
  | 'page_visits'
  | 'seo_reports'
  | 'media_assets';

export interface SupabasePostWritePayload {
  id: string;
  title: string;
  slug: string;
  excerpt?: string;
  content?: string;
  featuredImage?: string;
  featuredImageAlt?: string;
  categorySlug?: string;
  categoryName?: string;
  tagSlugs?: string[];
  tagNames?: string[];
  authorUid?: string;
  authorName?: string;
  authorBio?: string | null;
  authorPhoto?: string | null;
  authorEmail?: string;
  status?: 'draft' | 'published' | 'scheduled';
  isTrending?: boolean;
  trendingStartedAtMs?: number | null;
  trendingExpiresAtMs?: number | null;
  isBreaking?: boolean;
  isFeatured?: boolean;
  editorsChoice?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  readingTimeMinutes?: number;
  viewsCount?: number;
  scheduledForMs?: number | null;
  publishedAtMs?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface SupabaseSyncOutcome {
  status: 'synced' | 'deleted' | 'skipped' | 'error';
  message: string;
  table: 'posts' | 'seo_reports';
  recordId: string;
}

export class SupabaseAdapterError extends Error {
  readonly code:
    | 'browser_forbidden'
    | 'disabled'
    | 'unconfigured'
    | 'unauthorized'
    | 'forbidden'
    | 'invalid_input'
    | 'upstream_error';
  readonly status: number;

  constructor(
    code: SupabaseAdapterError['code'],
    message: string,
    status = 500,
  ) {
    super(message);
    this.name = 'SupabaseAdapterError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Opaque `sb_secret_*` keys are API keys, not JWTs, and must be sent on `apikey` only.
 * Legacy `service_role` JWTs use both `apikey` and `Authorization: Bearer`.
 */
export function buildSupabaseApiKeyHeaders(serviceRoleKey: string): Record<string, string> {
  const key = serviceRoleKey.trim();
  if (!key || key.startsWith('sb_publishable_')) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'SUPABASE_SERVICE_ROLE_KEY must be a server-side Supabase secret key or legacy service_role key.',
      503,
    );
  }
  return key.startsWith('sb_secret_')
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };
}

const FIREBASE_SECURETOKEN_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const SLUG_RE = /^[a-z0-9-]+$/;
const ID_RE = /^[a-zA-Z0-9_-]+$/;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const SUPABASE_TABLES = [
  'posts',
  'categories',
  'tags',
  'navigation',
  'site_settings',
  'media_assets',
  'uploaded_images',
  'contact_inquiries',
  'admin_profiles',
  'user_profiles',
  'user_bookmarks',
  'newsletter_subscribers',
  'newsletter_signups',
  'sponsors',
  'comments',
  'active_sessions',
  'page_visits',
  'seo_reports',
] as const;

const TABLE_ALLOWLIST = new Set<string>(SUPABASE_TABLES);

export const ADMIN_READABLE_TABLES = new Set<string>([
  'admin_profiles',
  'user_profiles',
  'user_bookmarks',
  'contact_inquiries',
  'newsletter_subscribers',
  'newsletter_signups',
  'active_sessions',
  'page_visits',
  'seo_reports',
  'media_assets',
]);

type FirebaseJwk = JsonWebKey & { kid?: string; alg?: string; use?: string };
let cachedUserJwks: { keysByKid: Map<string, FirebaseJwk>; expiresAtMs: number } | null = null;

function assertServerSideOnly(): void {
  if (typeof window !== 'undefined') {
    throw new SupabaseAdapterError(
      'browser_forbidden',
      'Supabase server adapter cannot execute in browser code.',
      403,
    );
  }
}

async function resolveBinding(value: SupabaseEnvBinding): Promise<string> {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.get === 'function') {
    try {
      const resolved = await value.get();
      return typeof resolved === 'string' ? resolved.trim() : '';
    } catch {
      return '';
    }
  }
  return '';
}

export function isSupabaseParallelEnabledValue(raw?: string): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/**
 * Resolves parallel Supabase settings exclusively from server-side bindings or `process.env`.
 * Never reads `VITE_*` variables and never returns secret values in status payloads or logs.
 */
export async function resolveSupabaseRuntimeConfig(
  env?: SupabaseEnvMap,
): Promise<SupabaseRuntimeConfig> {
  assertServerSideOnly();
  const source: SupabaseEnvMap = env ?? (typeof process !== 'undefined' ? (process.env as unknown as SupabaseEnvMap) : {});
  const [rawFlag, rawUrl, rawKey, rawBucket] = await Promise.all([
    resolveBinding(source.ENABLE_SUPABASE_PARALLEL),
    resolveBinding(source.SUPABASE_URL),
    resolveBinding(source.SUPABASE_SERVICE_ROLE_KEY),
    resolveBinding(source.SUPABASE_STORAGE_BUCKET),
  ]);

  const enabled = isSupabaseParallelEnabledValue(rawFlag);
  let validUrl = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        validUrl = parsed.origin;
      }
    } catch {
      validUrl = '';
    }
  }
  const storageBucket = /^[a-z0-9._-]+$/i.test(rawBucket) ? rawBucket : 'media';

  return {
    enabled,
    configured: Boolean(validUrl && rawKey),
    supabaseUrl: validUrl,
    serviceRoleKey: rawKey,
    storageBucket,
  };
}

/**
 * Safe non-secret status summary for admin-authenticated health checks.
 */
export async function resolveSupabaseStatusPayload(env?: SupabaseEnvMap): Promise<{
  enabled: boolean;
  configured: boolean;
  activeBackend: 'supabase-parallel' | 'firestore';
}> {
  const cfg = await resolveSupabaseRuntimeConfig(env);
  return {
    enabled: cfg.enabled,
    configured: cfg.configured,
    activeBackend: cfg.enabled && cfg.configured ? 'supabase-parallel' : 'firestore',
  };
}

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
  return JSON.parse(new TextDecoder().decode(decodeBase64UrlBytes(input))) as T;
}

async function fetchFirebaseJwks(
  forceRefresh: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<Map<string, FirebaseJwk>> {
  if (!forceRefresh && cachedUserJwks && Date.now() < cachedUserJwks.expiresAtMs) {
    return cachedUserJwks.keysByKid;
  }
  const res = await fetchImpl(FIREBASE_SECURETOKEN_JWK_URL);
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public keys (${res.status}).`);
  }
  const body = (await res.json()) as { keys?: FirebaseJwk[] };
  const keysByKid = new Map<string, FirebaseJwk>();
  for (const key of body.keys || []) {
    if (key.kid) keysByKid.set(key.kid, key);
  }
  if (keysByKid.size === 0) {
    throw new Error('Firebase public JWK response contained no keys.');
  }
  cachedUserJwks = { keysByKid, expiresAtMs: Date.now() + 60 * 60 * 1000 };
  return keysByKid;
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string;
  nowMs?: number;
  getJwks?: (forceRefresh: boolean) => Promise<Map<string, FirebaseJwk>>;
}

/**
 * Verifies any Firebase Auth ID token server-side using RS256 JWKS verification.
 * Validates signature, algorithm, audience, issuer, expiry, issued-at, and UID.
 * Keeps Firebase Auth as the sole authentication provider during parallel migration.
 */
export async function verifyFirebaseIdTokenFromHeader(
  authHeader: string | undefined,
  options: VerifyFirebaseTokenOptions = {},
): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) return null;

    const getJwks = options.getJwks ?? ((force) => fetchFirebaseJwks(force));
    let keys = await getJwks(false);
    let jwk = keys.get(header.kid);
    if (!jwk) {
      keys = await getJwks(true);
      jwk = keys.get(header.kid);
    }
    if (!jwk) return null;

    const cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sigOk = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      decodeBase64UrlBytes(sigB64) as BufferSource,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`) as BufferSource,
    );
    if (!sigOk) return null;

    const payload = decodeBase64UrlJson<{
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      firebase?: { sign_in_provider?: string };
    }>(payloadB64);

    const projectId = options.projectId || firebaseConfig.projectId || '';
    const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
    if (
      !projectId ||
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
      payload.sub.length > 128 ||
      !ID_RE.test(payload.sub) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300
    ) {
      return null;
    }

    return {
      uid: payload.sub,
      email: (payload.email || '').trim().toLowerCase(),
      emailVerified: Boolean(payload.email_verified),
      isAnonymous: payload.firebase?.sign_in_provider === 'anonymous',
    };
  } catch {
    return null;
  }
}

export interface SupabaseAdapterDeps {
  env?: SupabaseEnvMap;
  fetchImpl?: typeof fetch;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  verifyUser?: (authHeader: string | undefined) => Promise<VerifiedFirebaseUser | null>;
}

export interface SupabaseParallelAdapter {
  getConfigStatus(): Promise<{ enabled: boolean; configured: boolean; activeBackend: 'supabase-parallel' | 'firestore' }>;
  listPublishedPosts(limit?: number): Promise<Record<string, unknown>[]>;
  getPublishedPostBySlug(slug: string): Promise<Record<string, unknown> | null>;
  getPublicSiteSettings(): Promise<Record<string, unknown> | null>;
  listPublicCategories(limit?: number): Promise<Record<string, unknown>[]>;
  listPublicTags(limit?: number): Promise<Record<string, unknown>[]>;
  listPublicNavigation(limit?: number): Promise<Record<string, unknown>[]>;
  listActiveSponsors(limit?: number): Promise<Record<string, unknown>[]>;
  listApprovedCommentsByPostSlug(postSlug: string, limit?: number): Promise<Record<string, unknown>[]>;
  getUploadedImageById(imageId: string): Promise<UploadedImageRow | null>;
  listAdminPosts(authHeader: string | undefined, limit?: number): Promise<Record<string, unknown>[]>;
  getAdminProfile(authHeader: string | undefined, uid: string): Promise<Record<string, unknown> | null>;
  getUserProfile(authHeader: string | undefined, uid: string): Promise<Record<string, unknown> | null>;
  listUserBookmarks(authHeader: string | undefined, userId: string, limit?: number): Promise<Record<string, unknown>[]>;
  listAdminTable(
    authHeader: string | undefined,
    table: AdminReadableSupabaseTable,
    limit?: number,
  ): Promise<Record<string, unknown>[]>;
  uploadStorageObject(
    authHeader: string | undefined,
    objectPath: string,
    bytes: Uint8Array,
    contentType: string,
    cacheControl?: string,
  ): Promise<SupabaseStorageUploadResult>;
  deleteStorageObject(authHeader: string | undefined, objectPath: string): Promise<void>;
  getStoragePublicUrl(objectPath: string): Promise<string>;
  upsertPost(authHeader: string | undefined, post: SupabasePostWritePayload): Promise<SupabaseSyncOutcome>;
  deletePost(authHeader: string | undefined, postIdOrSlug: string): Promise<SupabaseSyncOutcome>;
  upsertSeoReport(
    authHeader: string | undefined,
    reportId: string,
    payload: {
      reportType: string;
      status: string;
      syncedAtMs: number;
      dateRange?: string;
      message?: string;
      data?: Record<string, unknown>;
      updatedAt?: string;
    },
  ): Promise<SupabaseSyncOutcome>;
}

function toFiniteInt(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toIsoOrNow(value?: string | null): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

export function transformPostToSupabaseRow(post: SupabasePostWritePayload): Record<string, unknown> {
  const cleanId = (post.id || post.slug || '').trim();
  const cleanSlug = (post.slug || cleanId).trim().toLowerCase();
  const status = post.status === 'published' || post.status === 'scheduled' ? post.status : 'draft';
  const nowIso = new Date().toISOString();
  return {
    id: cleanId,
    title: String(post.title || '').trim(),
    slug: cleanSlug,
    excerpt: String(post.excerpt || ''),
    content: String(post.content || ''),
    featured_image: String(post.featuredImage || ''),
    featured_image_alt: String(post.featuredImageAlt || ''),
    category_slug: String(post.categorySlug || ''),
    category_name: String(post.categoryName || ''),
    tag_slugs: Array.isArray(post.tagSlugs) ? post.tagSlugs.map((t) => String(t)) : [],
    tag_names: Array.isArray(post.tagNames) ? post.tagNames.map((t) => String(t)) : [],
    author_uid: String(post.authorUid || ''),
    author_name: String(post.authorName || ''),
    author_bio: typeof post.authorBio === 'string' ? post.authorBio : null,
    author_photo: typeof post.authorPhoto === 'string' ? post.authorPhoto : null,
    author_email: String(post.authorEmail || ''),
    status,
    is_trending: Boolean(post.isTrending),
    trending_started_at_ms: toFiniteInt(post.trendingStartedAtMs, 0),
    trending_expires_at_ms: toFiniteInt(post.trendingExpiresAtMs, 0),
    is_breaking: Boolean(post.isBreaking),
    is_featured: Boolean(post.isFeatured),
    editors_choice: Boolean(post.editorsChoice),
    seo_title: String(post.seoTitle || ''),
    seo_description: String(post.seoDescription || ''),
    reading_time_minutes: Math.max(1, toFiniteInt(post.readingTimeMinutes, 1)),
    views_count: Math.max(0, toFiniteInt(post.viewsCount, 0)),
    scheduled_for_ms: toFiniteInt(post.scheduledForMs, 0),
    published_at_ms: toFiniteInt(post.publishedAtMs, 0),
    created_at: toIsoOrNow(post.createdAt || nowIso),
    updated_at: toIsoOrNow(post.updatedAt || nowIso),
  };
}

export function createSupabaseParallelAdapter(deps: SupabaseAdapterDeps = {}): SupabaseParallelAdapter {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const verifyAdmin = deps.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const verifyUser = deps.verifyUser ?? verifyFirebaseIdTokenFromHeader;

  async function requireActiveConfig(): Promise<SupabaseRuntimeConfig> {
    const cfg = await resolveSupabaseRuntimeConfig(deps.env);
    if (!cfg.enabled) {
      throw new SupabaseAdapterError(
        'disabled',
        'Supabase parallel adapter is disabled (ENABLE_SUPABASE_PARALLEL is off).',
        503,
      );
    }
    if (!cfg.configured) {
      throw new SupabaseAdapterError(
        'unconfigured',
        'Supabase parallel adapter credentials are not configured.',
        503,
      );
    }
    return cfg;
  }

  async function queryTable(
    table: string,
    params: URLSearchParams,
  ): Promise<Record<string, unknown>[]> {
    if (!TABLE_ALLOWLIST.has(table)) {
      throw new SupabaseAdapterError('invalid_input', 'Unsupported table reference.', 400);
    }
    const cfg = await requireActiveConfig();
    const url = `${cfg.supabaseUrl}/rest/v1/${encodeURIComponent(table)}?${params.toString()}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new SupabaseAdapterError(
        'upstream_error',
        `Supabase read failed (HTTP ${res.status}).`,
        502,
      );
    }
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  }

  function clampLimit(raw?: number, max = 200): string {
    const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.trunc(raw) : 50;
    return String(Math.min(max, Math.max(1, n)));
  }

  function assertValidSlug(slug: string, maxLen = 128): string {
    const clean = slug.trim().toLowerCase();
    if (!clean || clean.length > maxLen || !SLUG_RE.test(clean)) {
      throw new SupabaseAdapterError('invalid_input', 'Invalid slug.', 400);
    }
    return clean;
  }

  function assertValidId(id: string): string {
    const clean = id.trim();
    if (!clean || clean.length > 128 || !ID_RE.test(clean)) {
      throw new SupabaseAdapterError('invalid_input', 'Invalid identifier.', 400);
    }
    return clean;
  }

  return {
    async getConfigStatus() {
      return resolveSupabaseStatusPayload(deps.env);
    },

    async listPublishedPosts(limit = 50) {
      const params = new URLSearchParams({
        select: '*',
        status: 'eq.published',
        order: 'published_at_ms.desc',
        limit: clampLimit(limit, 1000),
      });
      return queryTable('posts', params);
    },

    async getPublishedPostBySlug(slug: string) {
      const clean = assertValidSlug(slug, 128);
      const params = new URLSearchParams({
        select: '*',
        slug: `eq.${clean}`,
        status: 'eq.published',
        limit: '1',
      });
      const rows = await queryTable('posts', params);
      return rows[0] ?? null;
    },

    async getPublicSiteSettings() {
      const params = new URLSearchParams({
        select: '*',
        id: 'eq.site',
        limit: '1',
      });
      const rows = await queryTable('site_settings', params);
      return rows[0] ?? null;
    },

    async listPublicCategories(limit = 100) {
      const params = new URLSearchParams({
        select: '*',
        order: 'display_order.asc',
        limit: clampLimit(limit, 200),
      });
      return queryTable('categories', params);
    },

    async listPublicTags(limit = 200) {
      const params = new URLSearchParams({
        select: '*',
        order: 'name.asc',
        limit: clampLimit(limit, 500),
      });
      return queryTable('tags', params);
    },

    async listPublicNavigation(limit = 100) {
      const params = new URLSearchParams({
        select: '*',
        is_active: 'eq.true',
        order: 'display_order.asc',
        limit: clampLimit(limit, 200),
      });
      return queryTable('navigation', params);
    },

    async listActiveSponsors(limit = 50) {
      const params = new URLSearchParams({
        select: '*',
        is_active: 'eq.true',
        limit: clampLimit(limit, 100),
      });
      return queryTable('sponsors', params);
    },

    async listApprovedCommentsByPostSlug(postSlug: string, limit = 100) {
      const clean = assertValidSlug(postSlug, 128);
      const params = new URLSearchParams({
        select: 'id,post_slug,post_title,author_name,body,status,created_at,updated_at',
        post_slug: `eq.${clean}`,
        status: 'eq.approved',
        order: 'created_at.desc',
        limit: clampLimit(limit, 200),
      });
      return queryTable('comments', params);
    },

    async getUploadedImageById(imageId: string) {
      const clean = assertValidSlug(imageId, 128);
      const params = new URLSearchParams({
        select: 'mime_type,data_base64,size_bytes',
        id: `eq.${clean}`,
        limit: '1',
      });
      const rows = await queryTable('uploaded_images', params);
      const row = rows[0];
      if (!row) return null;
      const mimeType = typeof row.mime_type === 'string' ? row.mime_type : '';
      const dataBase64 = typeof row.data_base64 === 'string' ? row.data_base64 : '';
      const sizeBytes = typeof row.size_bytes === 'number' ? row.size_bytes : 0;
      if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !dataBase64) {
        return null;
      }
      return { mimeType, dataBase64, sizeBytes };
    },

    async listAdminPosts(authHeader, limit = 200) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const params = new URLSearchParams({
        select: '*',
        order: 'updated_at.desc',
        limit: clampLimit(limit, 1000),
      });
      return queryTable('posts', params);
    },

    async getAdminProfile(authHeader, uid) {
      const cleanUid = assertValidId(uid);
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      if (admin.uid !== cleanUid) {
        throw new SupabaseAdapterError('forbidden', 'Cannot access another admin profile.', 403);
      }
      const params = new URLSearchParams({
        select: '*',
        uid: `eq.${cleanUid}`,
        limit: '1',
      });
      const rows = await queryTable('admin_profiles', params);
      return rows[0] ?? null;
    },

    async getUserProfile(authHeader, uid) {
      const cleanUid = assertValidId(uid);
      const user = await verifyUser(authHeader);
      if (!user || user.isAnonymous || !user.emailVerified) {
        throw new SupabaseAdapterError('unauthorized', 'Verified Firebase user session required.', 401);
      }
      if (user.uid !== cleanUid) {
        throw new SupabaseAdapterError('forbidden', 'Cannot access another user profile.', 403);
      }
      const params = new URLSearchParams({
        select: '*',
        uid: `eq.${cleanUid}`,
        limit: '1',
      });
      const rows = await queryTable('user_profiles', params);
      return rows[0] ?? null;
    },

    async listUserBookmarks(authHeader, userId, limit = 50) {
      const cleanUid = assertValidId(userId);
      const user = await verifyUser(authHeader);
      if (!user || user.isAnonymous || !user.emailVerified) {
        throw new SupabaseAdapterError('unauthorized', 'Verified Firebase user session required.', 401);
      }
      if (user.uid !== cleanUid) {
        throw new SupabaseAdapterError('forbidden', 'Cannot access another user bookmarks.', 403);
      }
      const params = new URLSearchParams({
        select: '*',
        user_id: `eq.${cleanUid}`,
        order: 'created_at.desc',
        limit: clampLimit(limit, 100),
      });
      return queryTable('user_bookmarks', params);
    },

    async listAdminTable(authHeader, table, limit = 200) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      if (!ADMIN_READABLE_TABLES.has(table)) {
        throw new SupabaseAdapterError('invalid_input', 'Unsupported admin table reference.', 400);
      }
      const params = new URLSearchParams({
        select: '*',
        limit: clampLimit(limit, 500),
      });
      return queryTable(table, params);
    },

    async uploadStorageObject(
      authHeader,
      objectPath,
      bytes,
      contentType,
      cacheControl = 'public, max-age=31536000, immutable',
    ) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const cleanPath = objectPath.trim();
      if (
        !cleanPath ||
        cleanPath.startsWith('/') ||
        cleanPath.includes('\\') ||
        cleanPath.split('/').some((s) => !s || s === '.' || s === '..')
      ) {
        throw new SupabaseAdapterError('invalid_input', 'Invalid storage object path.', 400);
      }
      const cleanMime = contentType.trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.has(cleanMime)) {
        throw new SupabaseAdapterError('invalid_input', 'Unsupported image MIME type.', 400);
      }
      if (bytes.byteLength <= 0 || bytes.byteLength > 8 * 1024 * 1024) {
        throw new SupabaseAdapterError('invalid_input', 'Image size must be between 1 byte and 8 MB.', 400);
      }
      const cfg = await requireActiveConfig();
      const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
      const uploadUrl = `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
      const res = await fetchImpl(uploadUrl, {
        method: 'POST',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
          'Content-Type': cleanMime,
          'x-upsert': 'true',
          'Cache-Control': cacheControl,
        },
        body: bytes as BodyInit,
      });
      if (!res.ok) {
        throw new SupabaseAdapterError('upstream_error', `Supabase Storage upload failed (HTTP ${res.status}).`, 502);
      }
      return {
        bucket: cfg.storageBucket,
        path: cleanPath,
        publicUrl: `${cfg.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`,
        contentType: cleanMime,
        sizeBytes: bytes.byteLength,
      };
    },

    async deleteStorageObject(authHeader, objectPath) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const cleanPath = objectPath.trim();
      if (
        !cleanPath ||
        cleanPath.startsWith('/') ||
        cleanPath.includes('\\') ||
        cleanPath.split('/').some((s) => !s || s === '.' || s === '..')
      ) {
        throw new SupabaseAdapterError('invalid_input', 'Invalid storage object path.', 400);
      }
      const cfg = await requireActiveConfig();
      const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
      const deleteUrl = `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
      const res = await fetchImpl(deleteUrl, {
        method: 'DELETE',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        },
      });
      if (!res.ok && res.status !== 404) {
        throw new SupabaseAdapterError('upstream_error', `Supabase Storage delete failed (HTTP ${res.status}).`, 502);
      }
    },

    async getStoragePublicUrl(objectPath) {
      const cleanPath = objectPath.trim();
      if (
        !cleanPath ||
        cleanPath.startsWith('/') ||
        cleanPath.includes('\\') ||
        cleanPath.split('/').some((s) => !s || s === '.' || s === '..')
      ) {
        throw new SupabaseAdapterError('invalid_input', 'Invalid storage object path.', 400);
      }
      const cfg = await requireActiveConfig();
      const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
      return `${cfg.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
    },

    async upsertPost(authHeader, post) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const cfg = await requireActiveConfig();
      const row = transformPostToSupabaseRow(post);
      const recordId = assertValidId(String(row.id || ''));
      const url = `${cfg.supabaseUrl}/rest/v1/posts?on_conflict=id`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify([row]),
      });
      if (!res.ok) {
        throw new SupabaseAdapterError('upstream_error', `Supabase post upsert failed (HTTP ${res.status}).`, 502);
      }
      return {
        status: 'synced',
        table: 'posts',
        recordId,
        message: `Article "${row.slug}" saved in Supabase PostgreSQL.`,
      };
    },

    async deletePost(authHeader, postIdOrSlug) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const cleanId = assertValidId(postIdOrSlug);
      const cfg = await requireActiveConfig();
      const params = new URLSearchParams({
        or: `(id.eq.${cleanId},slug.eq.${cleanId.toLowerCase()})`,
      });
      const url = `${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'DELETE',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        },
      });
      if (!res.ok && res.status !== 404) {
        throw new SupabaseAdapterError('upstream_error', `Supabase post delete failed (HTTP ${res.status}).`, 502);
      }
      return {
        status: 'deleted',
        table: 'posts',
        recordId: cleanId,
        message: `Article "${cleanId}" removed from Supabase PostgreSQL.`,
      };
    },

    async upsertSeoReport(authHeader, reportId, payload) {
      const admin = await verifyAdmin(authHeader);
      if (!admin) {
        throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
      }
      const cleanId = assertValidId(reportId);
      const cfg = await requireActiveConfig();
      const url = `${cfg.supabaseUrl}/rest/v1/seo_reports?on_conflict=id`;
      const row = {
        id: cleanId,
        report_type: payload.reportType || cleanId,
        status: payload.status || 'ok',
        synced_at_ms: toFiniteInt(payload.syncedAtMs, Date.now()),
        date_range: payload.dateRange || '',
        message: String(payload.message || '').slice(0, 600),
        data: payload.data && typeof payload.data === 'object' ? payload.data : {},
        updated_at: toIsoOrNow(payload.updatedAt),
      };
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify([row]),
      });
      if (!res.ok) {
        throw new SupabaseAdapterError('upstream_error', `Supabase seo_reports upsert failed (HTTP ${res.status}).`, 502);
      }
      return {
        status: 'synced',
        table: 'seo_reports',
        recordId: cleanId,
        message: `SEO report "${cleanId}" saved in Supabase PostgreSQL.`,
      };
    },
  };
}

/**
 * Automated publishing workflow helper for syncing articles to Supabase PostgreSQL.
 * Runs cleanly whenever `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured
 * (even if `ENABLE_SUPABASE_PARALLEL` read-routing flag is off), and returns `'skipped'`
 * gracefully in preview/test environments without credentials.
 */
export async function syncPostToSupabase(options: {
  env?: SupabaseEnvMap;
  fetchImpl?: typeof fetch;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  bypassAdminCheckForCron?: boolean;
  action: 'upsert' | 'delete';
  postId: string;
  postData?: SupabasePostWritePayload;
}): Promise<SupabaseSyncOutcome> {
  const cleanId = (options.postId || options.postData?.id || options.postData?.slug || '').trim();
  if (!cleanId || !ID_RE.test(cleanId)) {
    return {
      status: 'error',
      table: 'posts',
      recordId: cleanId || 'unknown',
      message: 'Invalid post identifier for Supabase synchronization.',
    };
  }

  if (!options.bypassAdminCheckForCron) {
    const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
    const admin = await verifyAdminFn(options.authHeader);
    if (!admin) {
      return {
        status: 'error',
        table: 'posts',
        recordId: cleanId,
        message: 'Authorized Firebase admin session required for Supabase write.',
      };
    }
  }

  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    return {
      status: 'skipped',
      table: 'posts',
      recordId: cleanId,
      message: 'Supabase credentials are not configured in this runtime.',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    if (options.action === 'delete') {
      const params = new URLSearchParams({
        or: `(id.eq.${cleanId},slug.eq.${cleanId.toLowerCase()})`,
      });
      const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`, {
        method: 'DELETE',
        headers: {
          ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        },
      });
      if (!res.ok && res.status !== 404) {
        return {
          status: 'error',
          table: 'posts',
          recordId: cleanId,
          message: `Supabase post delete failed (HTTP ${res.status}).`,
        };
      }
      return {
        status: 'deleted',
        table: 'posts',
        recordId: cleanId,
        message: `Removed "${cleanId}" from Supabase PostgreSQL.`,
      };
    }

    if (!options.postData) {
      return {
        status: 'error',
        table: 'posts',
        recordId: cleanId,
        message: 'Missing postData payload for Supabase upsert.',
      };
    }
    const row = transformPostToSupabaseRow({ ...options.postData, id: cleanId });
    const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/posts?on_conflict=id`, {
      method: 'POST',
      headers: {
        ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([row]),
    });
    if (!res.ok) {
      return {
        status: 'error',
        table: 'posts',
        recordId: cleanId,
        message: `Supabase post upsert failed (HTTP ${res.status}).`,
      };
    }
    return {
      status: 'synced',
      table: 'posts',
      recordId: cleanId,
      message: `Saved "${row.slug}" (${row.status}) to Supabase PostgreSQL.`,
    };
  } catch (err) {
    return {
      status: 'error',
      table: 'posts',
      recordId: cleanId,
      message: err instanceof Error ? err.message : 'Supabase write error.',
    };
  }
}

export async function syncSeoReportToSupabase(options: {
  env?: SupabaseEnvMap;
  fetchImpl?: typeof fetch;
  reportId: string;
  reportType: string;
  status: string;
  syncedAtMs: number;
  dateRange?: string;
  message?: string;
  data?: Record<string, unknown>;
}): Promise<SupabaseSyncOutcome> {
  const cleanId = (options.reportId || '').trim();
  if (!cleanId || !ID_RE.test(cleanId)) {
    return {
      status: 'error',
      table: 'seo_reports',
      recordId: cleanId || 'unknown',
      message: 'Invalid reportId for Supabase SEO sync.',
    };
  }
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    return {
      status: 'skipped',
      table: 'seo_reports',
      recordId: cleanId,
      message: 'Supabase credentials are not configured in this runtime.',
    };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const row = {
      id: cleanId,
      report_type: options.reportType || cleanId,
      status: options.status || 'ok',
      synced_at_ms: toFiniteInt(options.syncedAtMs, Date.now()),
      date_range: options.dateRange || '',
      message: String(options.message || '').slice(0, 600),
      data: options.data && typeof options.data === 'object' ? options.data : {},
      updated_at: new Date().toISOString(),
    };
    const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/seo_reports?on_conflict=id`, {
      method: 'POST',
      headers: {
        ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([row]),
    });
    if (!res.ok) {
      return {
        status: 'error',
        table: 'seo_reports',
        recordId: cleanId,
        message: `Supabase seo_reports sync failed (HTTP ${res.status}).`,
      };
    }
    return {
      status: 'synced',
      table: 'seo_reports',
      recordId: cleanId,
      message: `Saved seo_reports/${cleanId} to Supabase PostgreSQL.`,
    };
  } catch (err) {
    return {
      status: 'error',
      table: 'seo_reports',
      recordId: cleanId,
      message: err instanceof Error ? err.message : 'Supabase seo_reports write error.',
    };
  }
}

// ============================================================================
// SUPABASE CUTOVER SERVER OPERATIONS
// Active whenever SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are configured,
// while keeping Firebase Auth and legacy published Firebase posts intact.
// ============================================================================

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function sanitizeSlugInput(input: string, maxLen = 128): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return cleaned || `dispatch-${Date.now()}`;
}

function assertValidCutoverId(id: string): string {
  const clean = id.trim();
  if (!clean || clean.length > 128 || !ID_RE.test(clean)) {
    throw new SupabaseAdapterError('invalid_input', 'Invalid identifier.', 400);
  }
  return clean;
}

function assertValidCutoverSlug(slug: string, maxLen = 128): string {
  const clean = slug.trim().toLowerCase();
  if (!clean || clean.length > maxLen || !SLUG_RE.test(clean)) {
    throw new SupabaseAdapterError('invalid_input', 'Invalid article slug.', 400);
  }
  return clean;
}

function buildSafeStorageFilename(rawName: string): string {
  return (
    rawName
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .slice(-140) || 'image.webp'
  );
}

function decodeBase64ToBytes(rawBase64: string): Uint8Array {
  const clean = rawBase64.replace(/\s+/g, '');
  if (!clean) {
    throw new SupabaseAdapterError('invalid_input', 'Image payload is empty.', 400);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function listCutoverPosts(options: {
  env?: SupabaseEnvMap;
  status?: 'published' | 'all';
  limit?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<{ configured: boolean; rows: Record<string, unknown>[] }> {
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    return { configured: false, rows: [] };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRows = Math.min(1000, Math.max(1, Math.trunc(options.limit ?? 1000)));
  const params = new URLSearchParams({
    select: '*',
    order: options.status === 'published' ? 'published_at_ms.desc' : 'updated_at.desc',
    limit: String(maxRows),
  });
  if (options.status === 'published') {
    params.set('status', 'eq.published');
  }
  const url = `${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase posts query failed (HTTP ${res.status}).`,
      502,
    );
  }
  const data = (await res.json().catch(() => [])) as unknown;
  return {
    configured: true,
    rows: Array.isArray(data) ? (data as Record<string, unknown>[]) : [],
  };
}

export async function getCutoverPostBySlug(
  slug: string,
  options: { env?: SupabaseEnvMap; fetchImpl?: typeof fetch } = {},
): Promise<{ configured: boolean; row: Record<string, unknown> | null }> {
  const cleanSlug = assertValidCutoverSlug(slug);
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    return { configured: false, row: null };
  }

  const params = new URLSearchParams({
    select: '*',
    slug: `eq.${cleanSlug}`,
    status: 'eq.published',
    limit: '1',
  });
  const res = await (options.fetchImpl ?? fetch)(
    `${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`,
    {
      method: 'GET',
      headers: {
        ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
        Accept: 'application/json',
      },
    },
  );
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase article lookup failed (HTTP ${res.status}).`,
      502,
    );
  }

  const data = (await res.json().catch(() => [])) as unknown;
  if (!Array.isArray(data)) {
    throw new SupabaseAdapterError('upstream_error', 'Supabase article lookup returned invalid data.', 502);
  }
  const row = data[0] as Record<string, unknown> | undefined;
  if (
    !row ||
    String(row.slug || '').trim().toLowerCase() !== cleanSlug ||
    String(row.status || '').trim().toLowerCase() !== 'published'
  ) {
    return { configured: true, row: null };
  }
  return { configured: true, row };
}

export async function listCutoverScheduledDuePosts(options: {
  env?: SupabaseEnvMap;
  nowMs?: number;
  limit?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<Record<string, unknown>[]> {
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) return [];
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = Math.trunc(options.nowMs ?? Date.now());
  const maxRows = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
  const params = new URLSearchParams({
    select: '*',
    status: 'eq.scheduled',
    order: 'scheduled_for_ms.asc',
    limit: String(maxRows),
  });
  params.append('scheduled_for_ms', 'gt.0');
  params.append('scheduled_for_ms', `lte.${nowMs}`);

  const url = `${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase scheduled posts query failed (HTTP ${res.status}).`,
      502,
    );
  }
  const data = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

export async function getCutoverUploadedImageById(
  imageId: string,
  options: { env?: SupabaseEnvMap; fetchImpl?: typeof fetch } = {},
): Promise<UploadedImageRow | null> {
  const cleanId = assertValidCutoverSlug(imageId, 128);
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    select: 'mime_type,data_base64,size_bytes',
    id: `eq.${cleanId}`,
    limit: '1',
  });
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/uploaded_images?${params.toString()}`, {
    method: 'GET',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      Accept: 'application/json',
    },
  });
  if (!res.ok) return null;
  const rows = (await res.json().catch(() => [])) as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) return null;
  const mimeType = typeof row.mime_type === 'string' ? row.mime_type : '';
  const dataBase64 = typeof row.data_base64 === 'string' ? row.data_base64 : '';
  const sizeBytes = typeof row.size_bytes === 'number' ? row.size_bytes : 0;
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType) || !dataBase64) return null;
  return { mimeType, dataBase64, sizeBytes };
}

export interface CutoverPostSaveInput {
  id?: string;
  originalId?: string;
  title: string;
  slug?: string;
  excerpt?: string;
  content?: string;
  featuredImage?: string;
  featuredImageAlt?: string;
  categorySlug?: string;
  categoryName?: string;
  tagSlugs?: string[];
  tagNames?: string[];
  newTagNames?: string[];
  authorName?: string;
  authorBio?: string;
  authorPhoto?: string;
  status?: 'draft' | 'published' | 'scheduled';
  isTrending?: boolean;
  trendingStartedAt?: string | null;
  trendingStartedAtMs?: number;
  trendingExpiresAtMs?: number;
  isBreaking?: boolean;
  isFeatured?: boolean;
  editorsChoice?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  scheduledFor?: string | null;
  scheduledForMs?: number;
  publishedAtMs?: number;
  viewsCount?: number;
  createdAt?: string | null;
}

export async function upsertCutoverPost(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  bypassAdminCheck?: boolean;
  payload: CutoverPostSaveInput;
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; slug: string; row: Record<string, unknown>; status: 'synced' }> {
  let adminUid = 'system-cron';
  if (!options.bypassAdminCheck) {
    const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
    const admin = await verifyAdminFn(options.authHeader);
    if (!admin) {
      throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
    }
    adminUid = admin.uid;
  }

  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) are not configured.',
      503,
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const payload = options.payload;
  const cleanTitle = normalizeSingleSpaces(payload.title || '').slice(0, 300);
  if (!cleanTitle) {
    throw new SupabaseAdapterError('invalid_input', 'Article title is required.', 400);
  }

  const cleanSlug = sanitizeSlugInput(payload.slug?.trim() || cleanTitle, 128);
  const originalId = (payload.originalId || payload.id || '').trim();
  const status = payload.status === 'published' || payload.status === 'scheduled' ? payload.status : 'draft';
  const rawContent = String(payload.content || '').trim();
  const plainBody = stripHtmlToPlainText(rawContent);
  const wordCount = plainBody ? plainBody.split(/\s+/).filter(Boolean).length : 0;
  if (status !== 'draft' && wordCount === 0) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Add readable article text before publishing or scheduling. An image alone is not an article body.',
      400,
    );
  }

  const cleanAlt = (
    cleanImageCaption(payload.featuredImageAlt) ||
    String(payload.featuredImageAlt || '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  ).slice(0, 300);
  const cleanContent =
    cleanArticleBodyHtml(rawContent, cleanTitle, cleanAlt).slice(0, 200_000) || '<p></p>';

  // Check for existing rows matching target slug and/or originalId
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const slugLookupRes = await fetchImpl(
    `${cfg.supabaseUrl}/rest/v1/posts?${new URLSearchParams({
      select: 'id,slug,views_count,created_at,published_at_ms,trending_started_at_ms,trending_expires_at_ms',
      slug: `eq.${cleanSlug}`,
      limit: '1',
    }).toString()}`,
    { method: 'GET', headers: { ...headers, Accept: 'application/json' } },
  );
  if (!slugLookupRes.ok) {
    throw new SupabaseAdapterError('upstream_error', `Supabase slug lookup failed (HTTP ${slugLookupRes.status}).`, 502);
  }
  const existingBySlugRows = (await slugLookupRes.json().catch(() => [])) as Array<Record<string, unknown>>;
  const existingBySlug = existingBySlugRows[0] || null;

  let existingOriginal: Record<string, unknown> | null = null;
  if (originalId && originalId !== cleanSlug && ID_RE.test(originalId)) {
    const origRes = await fetchImpl(
      `${cfg.supabaseUrl}/rest/v1/posts?${new URLSearchParams({
        select: 'id,slug,views_count,created_at,published_at_ms,trending_started_at_ms,trending_expires_at_ms',
        or: `(id.eq.${originalId},slug.eq.${originalId.toLowerCase()})`,
        limit: '1',
      }).toString()}`,
      { method: 'GET', headers: { ...headers, Accept: 'application/json' } },
    );
    if (origRes.ok) {
      const rows = (await origRes.json().catch(() => [])) as Array<Record<string, unknown>>;
      existingOriginal = rows[0] || null;
    }
  } else if (existingBySlug && originalId && (existingBySlug.id === originalId || existingBySlug.slug === originalId.toLowerCase())) {
    existingOriginal = existingBySlug;
  }

  if (existingBySlug) {
    const existingIdStr = String(existingBySlug.id || '');
    const existingSlugStr = String(existingBySlug.slug || '').toLowerCase();
    const editingSameArticle = Boolean(
      originalId &&
        (originalId === existingIdStr ||
          originalId.toLowerCase() === existingSlugStr ||
          (existingOriginal && String(existingOriginal.id || '') === existingIdStr)),
    );
    if (!editingSameArticle) {
      throw new SupabaseAdapterError('invalid_input', `An article with slug "${cleanSlug}" already exists.`, 409);
    }
  }

  // Merge and optionally persist new tags in Supabase `tags`
  const mergedTags = normalizeTagList(payload.tagNames, payload.tagSlugs);
  const tagSlugs = mergedTags.map((t) => t.slug);
  const tagNames = mergedTags.map((t) => t.name);
  const newTagRows: Array<{ id: string; name: string; slug: string; created_at: string; updated_at: string }> = [];
  const nowIso = new Date().toISOString();

  for (const extra of normalizeTagList(payload.newTagNames || [], [])) {
    const tName = extra.name.trim().slice(0, 80);
    if (!tName) continue;
    const tSlug = sanitizeSlugInput(tName, 80);
    if (!tagSlugs.includes(tSlug) && tagSlugs.length < 15) {
      tagSlugs.push(tSlug);
      tagNames.push(tName);
      newTagRows.push({
        id: tSlug,
        name: tName,
        slug: tSlug,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  if (newTagRows.length > 0) {
    await fetchImpl(`${cfg.supabaseUrl}/rest/v1/tags?on_conflict=id`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      },
      body: JSON.stringify(newTagRows),
    }).catch(() => {});
  }

  const nowMs = Date.now();
  const baseRow = existingOriginal || existingBySlug;
  let trendingStartedAtMs = Math.max(
    0,
    toFiniteInt(payload.trendingStartedAtMs ?? baseRow?.trending_started_at_ms, 0),
  );
  let trendingExpiresAtMs = Math.max(
    0,
    toFiniteInt(payload.trendingExpiresAtMs ?? baseRow?.trending_expires_at_ms, 0),
  );

  if (payload.isTrending) {
    if (payload.trendingStartedAt) {
      const parsed = Date.parse(payload.trendingStartedAt);
      if (Number.isFinite(parsed) && parsed > 0) {
        trendingStartedAtMs = parsed;
        trendingExpiresAtMs = parsed + TEN_DAYS_MS;
      }
    } else if (trendingExpiresAtMs <= nowMs) {
      trendingStartedAtMs = nowMs;
      trendingExpiresAtMs = nowMs + TEN_DAYS_MS;
    }
  } else {
    trendingStartedAtMs = 0;
    trendingExpiresAtMs = 0;
  }

  let scheduledForMs = toFiniteInt(payload.scheduledForMs, 0);
  if (status === 'scheduled' && payload.scheduledFor && scheduledForMs <= 0) {
    const parsed = Date.parse(payload.scheduledFor);
    if (Number.isFinite(parsed) && parsed > 0) scheduledForMs = parsed;
  }
  if (status !== 'scheduled') {
    scheduledForMs = 0;
  }

  let publishedAtMs = Math.max(
    0,
    toFiniteInt(payload.publishedAtMs ?? baseRow?.published_at_ms, 0),
  );
  if (status === 'published' && publishedAtMs === 0) {
    publishedAtMs = nowMs;
  }

  const existingViews = toFiniteInt(baseRow?.views_count, 0);
  const viewsCount = Math.max(0, existingViews, toFiniteInt(payload.viewsCount, 0));

  const rawAuthorName = normalizeSingleSpaces(payload.authorName || '').slice(0, 120);
  const cleanAuthorName = isGenericAdminAuthor(rawAuthorName)
    ? DEFAULT_PUBLIC_AUTHOR.name
    : rawAuthorName;
  const cleanAuthorBio = normalizeSingleSpaces(payload.authorBio || '').slice(0, 1000) || null;
  const cleanAuthorPhoto = normalizeSingleSpaces(payload.authorPhoto || '').slice(0, 1000);
  const recordId = cleanSlug;

  // Enforce the tax/solar evidence requirements at the API boundary too.
  // This prevents a direct POST from bypassing the CMS's client-side publish checks.
  if (status !== 'draft') {
    const editorialValidation = validateArticleForPublishing({
      title: cleanTitle,
      slug: cleanSlug,
      excerpt: String(payload.excerpt || '').trim().slice(0, 500),
      content: cleanContent,
      featuredImage: String(payload.featuredImage || '').trim().slice(0, 1000),
      featuredImageAlt: cleanAlt,
      categorySlug: String(payload.categorySlug || '').trim().toLowerCase().slice(0, 80),
      categoryName: String(payload.categoryName || '').trim().slice(0, 80),
      tagNames: tagNames.slice(0, 15),
      tags: tagSlugs.slice(0, 15).map((slug, index) => ({ slug, name: tagNames[index] || slug })),
      authorName: cleanAuthorName,
      authorBio: cleanAuthorBio || '',
      authorPhoto: cleanAuthorPhoto,
      status,
      publishedAt: publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : null,
      publishedAtMs,
      createdAt: (typeof baseRow?.created_at === 'string' && baseRow.created_at) || payload.createdAt || undefined,
      updatedAt: nowIso,
      noIndex: false,
      seoTitle: String(payload.seoTitle || '').trim().slice(0, 160),
      seoDescription: String(payload.seoDescription || '').trim().slice(0, 320),
    });
    const requiredEvidenceIds = new Set([
      'regulatory_primary_source',
      'verification_date',
      'named_human_reviewer',
      'original_evidence_section',
      'verified_author_bio',
    ]);
    const missingEvidence = editorialValidation.checks
      .filter((check) => requiredEvidenceIds.has(check.id) && check.severity === 'error')
      .map((check) => check.message);
    if (missingEvidence.length > 0) {
      throw new SupabaseAdapterError(
        'invalid_input',
        'Tax/solar publishing requires verified source and editorial evidence: ' + missingEvidence.join(' '),
        400,
      );
    }
  }

  const row = transformPostToSupabaseRow({
    id: recordId,
    title: cleanTitle,
    slug: cleanSlug,
    excerpt: String(payload.excerpt || '').trim().slice(0, 500),
    content: cleanContent,
    featuredImage: String(payload.featuredImage || '').trim().slice(0, 1000),
    featuredImageAlt: cleanAlt,
    categorySlug: String(payload.categorySlug || '').trim().toLowerCase().slice(0, 80),
    categoryName: String(payload.categoryName || '').trim().slice(0, 80),
    tagSlugs: tagSlugs.slice(0, 15),
    tagNames: tagNames.slice(0, 15),
    authorUid: adminUid,
    authorName: cleanAuthorName,
    authorBio: cleanAuthorBio,
    authorPhoto: cleanAuthorPhoto || null,
    authorEmail: PUBLIC_EDITORIAL_EMAIL,
    status,
    isTrending: Boolean(payload.isTrending),
    trendingStartedAtMs,
    trendingExpiresAtMs,
    isBreaking: Boolean(payload.isBreaking),
    isFeatured: Boolean(payload.isFeatured),
    editorsChoice: Boolean(payload.editorsChoice),
    seoTitle: String(payload.seoTitle || '').trim().slice(0, 160),
    seoDescription: String(payload.seoDescription || '').trim().slice(0, 320),
    readingTimeMinutes: estimateReadingTimeMinutes(cleanContent),
    viewsCount,
    scheduledForMs,
    publishedAtMs,
    createdAt:
      (typeof baseRow?.created_at === 'string' && baseRow.created_at) ||
      payload.createdAt ||
      nowIso,
    updatedAt: nowIso,
  });

  const upsertRes = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/posts?on_conflict=id`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify([row]),
  });
  if (!upsertRes.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase post save failed (HTTP ${upsertRes.status}).`,
      502,
    );
  }

  // Clean up previous Supabase record ID when slug changes
  const oldSupabaseId = existingOriginal ? String(existingOriginal.id || '') : '';
  if (oldSupabaseId && oldSupabaseId !== recordId && ID_RE.test(oldSupabaseId)) {
    await fetchImpl(
      `${cfg.supabaseUrl}/rest/v1/posts?id=eq.${encodeURIComponent(oldSupabaseId)}`,
      { method: 'DELETE', headers },
    ).catch(() => {});
  }

  return { id: recordId, slug: cleanSlug, row, status: 'synced' };
}

export async function deleteCutoverPost(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  idOrSlug: string;
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; slug: string; deletedCount: number }> {
  const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const admin = await verifyAdminFn(options.authHeader);
  if (!admin) {
    throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
  }
  const cleanId = assertValidCutoverId(options.idOrSlug);
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials are not configured.',
      503,
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const params = new URLSearchParams({
    or: `(id.eq.${cleanId},slug.eq.${cleanId.toLowerCase()})`,
  });
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/posts?${params.toString()}`, {
    method: 'DELETE',
    headers: {
      ...headers,
      Prefer: 'return=representation',
    },
  });
  if (!res.ok && res.status !== 404) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase post delete failed (HTTP ${res.status}).`,
      502,
    );
  }
  const deletedRows = (await res.json().catch(() => [])) as Array<Record<string, unknown>>;
  const deletedSlug = String(deletedRows[0]?.slug || cleanId).trim().toLowerCase();
  return {
    id: cleanId,
    slug: deletedSlug,
    deletedCount: Array.isArray(deletedRows) ? deletedRows.length : 0,
  };
}

export async function updateCutoverTrending(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  idOrSlug: string;
  action: 'activate' | 'extend' | 'remove';
  days?: number;
  existingPostFallback?: CutoverPostSaveInput;
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; slug: string; isTrending: boolean; trendingStartedAtMs: number; trendingExpiresAtMs: number }> {
  const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const admin = await verifyAdminFn(options.authHeader);
  if (!admin) {
    throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
  }
  const cleanId = assertValidCutoverId(options.idOrSlug);
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials are not configured.',
      503,
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const lookupUrl = `${cfg.supabaseUrl}/rest/v1/posts?${new URLSearchParams({
    select: 'id,slug,trending_started_at_ms,trending_expires_at_ms',
    or: `(id.eq.${cleanId},slug.eq.${cleanId.toLowerCase()})`,
    limit: '1',
  }).toString()}`;
  const lookupRes = await fetchImpl(lookupUrl, {
    method: 'GET',
    headers: { ...headers, Accept: 'application/json' },
  });
  if (!lookupRes.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase trending lookup failed (HTTP ${lookupRes.status}).`,
      502,
    );
  }
  const rows = (await lookupRes.json().catch(() => [])) as Array<Record<string, unknown>>;
  let existing = rows[0] || null;

  const now = Date.now();
  const baseStarted = toFiniteInt(existing?.trending_started_at_ms ?? options.existingPostFallback?.trendingStartedAtMs, 0);
  const baseExpires = toFiniteInt(existing?.trending_expires_at_ms ?? options.existingPostFallback?.trendingExpiresAtMs, 0);

  let isTrending = true;
  let trendingStartedAtMs = baseStarted || now;
  let trendingExpiresAtMs = baseExpires || now + TEN_DAYS_MS;

  if (options.action === 'activate') {
    trendingStartedAtMs = now;
    trendingExpiresAtMs = now + TEN_DAYS_MS;
  } else if (options.action === 'extend') {
    const baseMs = trendingExpiresAtMs > now ? trendingExpiresAtMs : now;
    trendingExpiresAtMs = baseMs + Math.max(1, toFiniteInt(options.days, 10)) * DAY_MS;
  } else {
    isTrending = false;
    trendingExpiresAtMs = now;
  }

  if (!existing && options.existingPostFallback) {
    const saved = await upsertCutoverPost({
      env: options.env,
      authHeader: options.authHeader,
      verifyAdmin: options.verifyAdmin,
      bypassAdminCheck: true,
      fetchImpl,
      payload: {
        ...options.existingPostFallback,
        id: cleanId,
        isTrending,
        trendingStartedAtMs,
        trendingExpiresAtMs,
      },
    });
    return {
      id: saved.id,
      slug: saved.slug,
      isTrending,
      trendingStartedAtMs,
      trendingExpiresAtMs,
    };
  }

  if (!existing) {
    throw new SupabaseAdapterError('invalid_input', `Article "${cleanId}" was not found in Supabase.`, 404);
  }

  const targetId = String(existing.id || cleanId);
  const targetSlug = String(existing.slug || cleanId).toLowerCase();
  const patchRes = await fetchImpl(
    `${cfg.supabaseUrl}/rest/v1/posts?id=eq.${encodeURIComponent(targetId)}`,
    {
      method: 'PATCH',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        is_trending: isTrending,
        trending_started_at_ms: Math.max(0, Math.floor(trendingStartedAtMs)),
        trending_expires_at_ms: Math.max(0, Math.floor(trendingExpiresAtMs)),
        updated_at: new Date(now).toISOString(),
      }),
    },
  );
  if (!patchRes.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase trending update failed (HTTP ${patchRes.status}).`,
      502,
    );
  }
  return {
    id: targetId,
    slug: targetSlug,
    isTrending,
    trendingStartedAtMs: Math.max(0, Math.floor(trendingStartedAtMs)),
    trendingExpiresAtMs: Math.max(0, Math.floor(trendingExpiresAtMs)),
  };
}

export async function incrementCutoverArticleView(
  idOrSlug: string,
  options: { env?: SupabaseEnvMap; fetchImpl?: typeof fetch } = {},
): Promise<{ updated: boolean; viewsCount?: number }> {
  const clean = assertValidCutoverId(idOrSlug).toLowerCase();
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) return { updated: false };

  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const lookupRes = await fetchImpl(
    `${cfg.supabaseUrl}/rest/v1/posts?${new URLSearchParams({
      select: 'id,views_count,status',
      or: `(id.eq.${clean},slug.eq.${clean})`,
      status: 'eq.published',
      limit: '1',
    }).toString()}`,
    { method: 'GET', headers: { ...headers, Accept: 'application/json' } },
  );
  if (!lookupRes.ok) return { updated: false };
  const rows = (await lookupRes.json().catch(() => [])) as Array<Record<string, unknown>>;
  const row = rows[0];
  if (!row) return { updated: false };

  const nextViews = Math.max(0, toFiniteInt(row.views_count, 0)) + 1;
  const patchRes = await fetchImpl(
    `${cfg.supabaseUrl}/rest/v1/posts?id=eq.${encodeURIComponent(String(row.id || clean))}`,
    {
      method: 'PATCH',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ views_count: nextViews }),
    },
  );
  return patchRes.ok ? { updated: true, viewsCount: nextViews } : { updated: false };
}

export async function listCutoverMediaAssets(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  limit?: number;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>[]> {
  const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const admin = await verifyAdminFn(options.authHeader);
  if (!admin) {
    throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
  }
  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) return [];

  const fetchImpl = options.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    select: '*',
    order: 'created_at.desc',
    limit: String(Math.min(500, Math.max(1, Math.trunc(options.limit ?? 250)))),
  });
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/media_assets?${params.toString()}`, {
    method: 'GET',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase media_assets list failed (HTTP ${res.status}).`,
      502,
    );
  }
  const data = (await res.json().catch(() => [])) as unknown;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

export async function addCutoverMediaAsset(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  bypassAdminCheck?: boolean;
  ownerUid?: string;
  input: {
    id?: string;
    filename: string;
    mimeType?: string;
    url: string;
    altText: string;
    caption?: string;
  };
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; row: Record<string, unknown> }> {
  let ownerUid = options.ownerUid || '';
  if (!options.bypassAdminCheck) {
    const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
    const admin = await verifyAdminFn(options.authHeader);
    if (!admin) {
      throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
    }
    ownerUid = admin.uid;
  }

  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials are not configured.',
      503,
    );
  }

  const cleanUrl = String(options.input.url || '').trim().slice(0, 1000);
  if (!cleanUrl || !/^(https?:\/\/|\/)/i.test(cleanUrl)) {
    throw new SupabaseAdapterError('invalid_input', 'Image URL must start with https://, http://, or /.', 400);
  }

  const rand = Math.random().toString(36).slice(2, 7);
  const id = options.input.id && ID_RE.test(options.input.id)
    ? options.input.id
    : `media-${Date.now()}-${rand}`;
  const nowIso = new Date().toISOString();
  const row = {
    id,
    filename: String(options.input.filename || 'image.jpg').trim().slice(0, 240) || 'image.jpg',
    mime_type: String(options.input.mimeType || 'image/jpeg').trim().slice(0, 120) || 'image/jpeg',
    url: cleanUrl,
    alt_text: String(options.input.altText || '').trim().slice(0, 300),
    caption: String(options.input.caption || '').trim().slice(0, 300),
    owner_uid: ownerUid,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const fetchImpl = options.fetchImpl ?? fetch;
  const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/media_assets?on_conflict=id`, {
    method: 'POST',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify([row]),
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase media_assets write failed (HTTP ${res.status}).`,
      502,
    );
  }
  return { id, row };
}

export async function uploadCutoverMediaToStorage(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  filename: string;
  mimeType: string;
  dataBase64: string;
  altText?: string;
  caption?: string;
  recordInMediaLibrary?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  url: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  mediaAssetId?: string;
}> {
  const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const admin = await verifyAdminFn(options.authHeader);
  if (!admin) {
    throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
  }

  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase Storage credentials are not configured.',
      503,
    );
  }

  const cleanMime = options.mimeType.trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(cleanMime)) {
    throw new SupabaseAdapterError('invalid_input', 'Unsupported image MIME type. Choose JPG, PNG, WebP, or GIF.', 400);
  }

  const bytes = decodeBase64ToBytes(options.dataBase64);
  if (bytes.byteLength <= 0 || bytes.byteLength > 8 * 1024 * 1024) {
    throw new SupabaseAdapterError('invalid_input', 'Image size must be greater than 0 and up to 8 MB.', 400);
  }

  const safeFilename = buildSafeStorageFilename(options.filename);
  const rand = Math.random().toString(36).slice(2, 8);
  const objectPath = `article-images/${Date.now()}-${rand}-${safeFilename}`;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const uploadUrl = `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
  const fetchImpl = options.fetchImpl ?? fetch;

  const uploadRes = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      'Content-Type': cleanMime,
      'x-upsert': 'true',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
    body: bytes as BodyInit,
  });
  if (!uploadRes.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Supabase Storage upload failed (HTTP ${uploadRes.status}).`,
      502,
    );
  }

  const publicUrl = `${cfg.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
  let mediaAssetId: string | undefined;
  if (options.recordInMediaLibrary !== false) {
    const registered = await addCutoverMediaAsset({
      env: options.env,
      bypassAdminCheck: true,
      ownerUid: admin.uid,
      fetchImpl,
      input: {
        filename: safeFilename,
        mimeType: cleanMime,
        url: publicUrl,
        altText: (options.altText || cleanImageCaption(safeFilename) || safeFilename).slice(0, 300),
        caption: (options.caption || '').slice(0, 300),
      },
    });
    mediaAssetId = registered.id;
  }

  return {
    url: publicUrl,
    mimeType: cleanMime,
    sizeBytes: bytes.byteLength,
    storagePath: objectPath,
    ...(mediaAssetId ? { mediaAssetId } : {}),
  };
}

export async function deleteCutoverMediaAsset(options: {
  env?: SupabaseEnvMap;
  authHeader?: string;
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
  mediaId?: string;
  imageUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ deletedAssetRow: boolean; deletedStorageObject: boolean }> {
  const verifyAdminFn = options.verifyAdmin ?? verifyAuthorizedFirebaseAdminBearer;
  const admin = await verifyAdminFn(options.authHeader);
  if (!admin) {
    throw new SupabaseAdapterError('unauthorized', 'Authorized Firebase admin session required.', 401);
  }

  const cfg = await resolveSupabaseRuntimeConfig(options.env);
  if (!cfg.configured) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials are not configured.',
      503,
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  let targetUrl = (options.imageUrl || '').trim();
  let deletedAssetRow = false;

  if (options.mediaId && options.mediaId !== 'storage-object') {
    const cleanId = assertValidCutoverId(options.mediaId);
    const lookupRes = await fetchImpl(
      `${cfg.supabaseUrl}/rest/v1/media_assets?select=id,url&id=eq.${encodeURIComponent(cleanId)}&limit=1`,
      { method: 'GET', headers: { ...headers, Accept: 'application/json' } },
    );
    if (lookupRes.ok) {
      const rows = (await lookupRes.json().catch(() => [])) as Array<{ id?: string; url?: string }>;
      if (!targetUrl && rows[0]?.url) {
        targetUrl = rows[0].url;
      }
    }

    const delRes = await fetchImpl(
      `${cfg.supabaseUrl}/rest/v1/media_assets?id=eq.${encodeURIComponent(cleanId)}`,
      {
        method: 'DELETE',
        headers: {
          ...headers,
          Prefer: 'return=representation',
        },
      },
    );
    if (delRes.ok) {
      const deletedRows = (await delRes.json().catch(() => [])) as unknown;
      deletedAssetRow = Array.isArray(deletedRows) && deletedRows.length > 0;
    }
  }

  let deletedStorageObject = false;
  if (targetUrl) {
    const prefix = `${cfg.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(cfg.storageBucket)}/`;
    if (targetUrl.startsWith(prefix)) {
      const rawObjectPath = targetUrl
        .slice(prefix.length)
        .split('?')[0]
        .split('/')
        .map(decodeURIComponent)
        .join('/');
      if (
        rawObjectPath &&
        !rawObjectPath.startsWith('/') &&
        !rawObjectPath.includes('\\') &&
        rawObjectPath.split('/').every((s) => s && s !== '.' && s !== '..')
      ) {
        const encoded = rawObjectPath.split('/').map(encodeURIComponent).join('/');
        const storageDelRes = await fetchImpl(
          `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${encoded}`,
          { method: 'DELETE', headers },
        );
        if (storageDelRes.ok) {
          deletedStorageObject = true;
        }
      }
    }
  }

  return { deletedAssetRow, deletedStorageObject };
}
