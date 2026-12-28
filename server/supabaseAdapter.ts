/**
 * Parallel server-side Supabase PostgreSQL adapter (Phase 1 — OFF by default).
 *
 * Design guarantees:
 * - Never imported by browser/client bundles (guards against `window` execution).
 * - Controlled by `ENABLE_SUPABASE_PARALLEL` (strictly defaults to `false`).
 * - Firebase Authentication remains the sole identity provider.
 *   ID tokens are verified server-side via Google's RS256 JWKS endpoint.
 * - Supabase Storage is a separate migration phase; Auth remains with Firebase.
 * - Existing Firestore/Storage rules and live routes remain untouched.
 * - Private tables (admin_profiles, user_profiles, user_bookmarks, contact_inquiries, newsletter_subscribers,
 *   newsletter_signups, active_sessions, page_visits, seo_reports, media_assets,
 *   non-published posts, unapproved comments, inactive sponsors) require
 *   explicit verified Firebase Auth identity and role/ownership checks.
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
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAnonymous: boolean;
}

export class SupabaseAdapterError extends Error {
  readonly code: 'browser_forbidden' | 'disabled' | 'unconfigured' | 'unauthorized' | 'forbidden' | 'invalid_input' | 'upstream_error';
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

const TABLE_ALLOWLIST = new Set([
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
 * Never reads `VITE_*` variables and never returns secret values in error logs.
 */
export async function resolveSupabaseRuntimeConfig(
  env?: SupabaseEnvMap,
): Promise<SupabaseRuntimeConfig> {
  assertServerSideOnly();
  const source: SupabaseEnvMap = env ?? (typeof process !== 'undefined' ? (process.env as unknown as SupabaseEnvMap) : {});
  const [rawFlag, rawUrl, rawKey] = await Promise.all([
    resolveBinding(source.ENABLE_SUPABASE_PARALLEL),
    resolveBinding(source.SUPABASE_URL),
    resolveBinding(source.SUPABASE_SERVICE_ROLE_KEY),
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

  return {
    enabled,
    configured: Boolean(validUrl && rawKey),
    supabaseUrl: validUrl,
    serviceRoleKey: rawKey,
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

async function fetchFirebaseJwks(forceRefresh: boolean): Promise<Map<string, FirebaseJwk>> {
  if (!forceRefresh && cachedUserJwks && Date.now() < cachedUserJwks.expiresAtMs) {
    return cachedUserJwks.keysByKid;
  }
  const res = await fetch(FIREBASE_SECURETOKEN_JWK_URL);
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

/**
 * Verifies any Firebase Auth ID token server-side using RS256 JWKS verification.
 * Keeps Firebase Auth as the sole authentication provider during parallel migration.
 */
export async function verifyFirebaseIdTokenFromHeader(
  authHeader: string | undefined,
): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) return null;

    let keys = await fetchFirebaseJwks(false);
    let jwk = keys.get(header.kid);
    if (!jwk) {
      keys = await fetchFirebaseJwks(true);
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

    const projectId = firebaseConfig.projectId || '';
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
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
  getConfigStatus(): Promise<{ enabled: boolean; configured: boolean }>;
  listPublishedPosts(limit?: number): Promise<Record<string, unknown>[]>;
  getPublishedPostBySlug(slug: string): Promise<Record<string, unknown> | null>;
  listAdminPosts(authHeader: string | undefined, limit?: number): Promise<Record<string, unknown>[]>;
  listUserBookmarks(authHeader: string | undefined, ownerUid: string, limit?: number): Promise<Record<string, unknown>[]>;
  listAdminTable(
    authHeader: string | undefined,
    table: 'admin_profiles' | 'contact_inquiries' | 'newsletter_subscribers' | 'newsletter_signups' | 'active_sessions' | 'page_visits' | 'seo_reports' | 'media_assets' | 'site_settings' | 'user_profiles' | 'user_bookmarks' | 'categories' | 'tags' | 'navigation' | 'uploaded_images' | 'sponsors' | 'comments' | 'posts',
    limit?: number,
  ): Promise<Record<string, unknown>[]>;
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

  return {
    async getConfigStatus() {
      const cfg = await resolveSupabaseRuntimeConfig(deps.env);
      return { enabled: cfg.enabled, configured: cfg.configured };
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
      const clean = slug.trim().toLowerCase();
      if (!clean || clean.length > 128 || !SLUG_RE.test(clean)) {
        throw new SupabaseAdapterError('invalid_input', 'Invalid article slug.', 400);
      }
      const params = new URLSearchParams({
        select: '*',
        slug: `eq.${clean}`,
        status: 'eq.published',
        limit: '1',
      });
      const rows = await queryTable('posts', params);
      return rows[0] ?? null;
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

    async listUserBookmarks(authHeader, ownerUid, limit = 50) {
      const cleanUid = ownerUid.trim();
      if (!cleanUid || cleanUid.length > 128 || !ID_RE.test(cleanUid)) {
        throw new SupabaseAdapterError('invalid_input', 'Invalid user ID.', 400);
      }
      const user = await verifyUser(authHeader);
      if (!user || user.isAnonymous || !user.emailVerified) {
        throw new SupabaseAdapterError('unauthorized', 'Verified Firebase user session required.', 401);
      }
      if (user.uid !== cleanUid) {
        throw new SupabaseAdapterError('forbidden', 'Cannot access another user bookmarks.', 403);
      }
      const params = new URLSearchParams({
        select: '*',
        owner_id: `eq.${cleanUid}`,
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
      const params = new URLSearchParams({
        select: '*',
        limit: clampLimit(limit, 500),
      });
      return queryTable(table, params);
    },
  };
}
