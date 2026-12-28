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

import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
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
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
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
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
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
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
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
  };
}
