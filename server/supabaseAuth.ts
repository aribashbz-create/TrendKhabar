/**
 * Server-side Supabase Auth verification & configuration helpers.
 *
 * Security guarantees:
 * - Never trusts client-decoded JWT payloads without server-side verification
 *   against Supabase Auth (`/auth/v1/user`).
 * - Strictly enforces Google OAuth provider for user and admin sessions.
 * - Preserves existing admin authorization (`aribashbz@gmail.com` plus optional
 *   `AUTHORIZED_ADMIN_EMAILS` env var and `public.admin_role_allowlist` table).
 * - Never exposes `SUPABASE_SERVICE_ROLE_KEY` or OAuth secrets to client bundles.
 */

import crypto from 'node:crypto';
import { buildSupabaseApiKeyHeaders } from './supabaseAdapter.ts';

export type ServerEnvMap = Record<string, string | { get: () => Promise<string> } | undefined>;

export interface SupabaseAuthConfig {
  configured: boolean;
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  storageBucket: string;
  adminEmails: string[];
}

export interface VerifiedSupabaseUser {
  id: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
  isGoogleUser: boolean;
  isAdmin: boolean;
}

const DEFAULT_AUTHORIZED_ADMIN_EMAILS = ['aribashbz@gmail.com'];
const DEFAULT_STORAGE_BUCKET = 'article-images';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TOKEN_CACHE_TTL_MS = 30_000;
const tokenVerifyCache = new Map<string, { user: VerifiedSupabaseUser; expiresAtMs: number }>();

async function readEnvValue(env: ServerEnvMap | undefined, key: string): Promise<string> {
  const source = env ?? (process.env as ServerEnvMap);
  const raw = source[key];
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object' && typeof raw.get === 'function') {
    try {
      const value = await raw.get();
      return typeof value === 'string' ? value.trim() : '';
    } catch {
      return '';
    }
  }
  return '';
}

function parseAdminEmailList(raw: string): string[] {
  const merged = new Set<string>(DEFAULT_AUTHORIZED_ADMIN_EMAILS);
  if (raw) {
    for (const part of raw.split(',')) {
      const email = part.trim().toLowerCase();
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        merged.add(email);
      }
    }
  }
  return Array.from(merged);
}

export async function resolveSupabaseAuthConfig(env?: ServerEnvMap): Promise<SupabaseAuthConfig> {
  const supabaseUrl = (
    (await readEnvValue(env, 'SUPABASE_URL')) ||
    (await readEnvValue(env, 'VITE_SUPABASE_URL'))
  ).replace(/\/+$/, '');
  const anonKey =
    (await readEnvValue(env, 'SUPABASE_ANON_KEY')) ||
    (await readEnvValue(env, 'VITE_SUPABASE_ANON_KEY'));
  // Service-role key is strictly server-side — never read from VITE_* variables.
  const serviceRoleKey = await readEnvValue(env, 'SUPABASE_SERVICE_ROLE_KEY');
  const storageBucket =
    (await readEnvValue(env, 'SUPABASE_STORAGE_BUCKET')) || DEFAULT_STORAGE_BUCKET;
  const adminEmailsRaw = await readEnvValue(env, 'AUTHORIZED_ADMIN_EMAILS');

  return {
    configured: Boolean(supabaseUrl && anonKey),
    supabaseUrl,
    anonKey,
    serviceRoleKey,
    storageBucket,
    adminEmails: parseAdminEmailList(adminEmailsRaw),
  };
}

/**
 * Returns ONLY public, browser-safe Supabase settings (never the service-role key).
 */
export async function resolvePublicSupabaseConfigPayload(env?: ServerEnvMap): Promise<{
  configured: boolean;
  supabaseUrl: string;
  anonKey: string;
  storageBucket: string;
  authProvider: 'google';
}> {
  const cfg = await resolveSupabaseAuthConfig(env);
  return {
    configured: Boolean(cfg.supabaseUrl && cfg.anonKey),
    supabaseUrl: cfg.supabaseUrl,
    anonKey: cfg.anonKey,
    storageBucket: cfg.storageBucket,
    authProvider: 'google',
  };
}

export function isValidSafeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) return '/';
  return trimmed;
}

export function clearSupabaseTokenCache(): void {
  tokenVerifyCache.clear();
}

function hashTokenForCache(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hasGoogleIdentity(payload: Record<string, unknown>): boolean {
  const appMeta = (payload['app_metadata'] || {}) as Record<string, unknown>;
  const provider = typeof appMeta['provider'] === 'string' ? appMeta['provider'].toLowerCase() : '';
  if (provider === 'google') return true;

  const providers = Array.isArray(appMeta['providers']) ? appMeta['providers'] : [];
  if (providers.some((p) => typeof p === 'string' && p.toLowerCase() === 'google')) {
    return true;
  }

  const identities = Array.isArray(payload['identities']) ? payload['identities'] : [];
  if (
    identities.some(
      (id) =>
        id &&
        typeof id === 'object' &&
        typeof (id as Record<string, unknown>)['provider'] === 'string' &&
        String((id as Record<string, unknown>)['provider']).toLowerCase() === 'google',
    )
  ) {
    return true;
  }
  return false;
}

function extractBearerToken(authHeader?: string): string {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice(7).trim();
}

async function checkAdminAllowlistInSupabase(
  cfg: SupabaseAuthConfig,
  email: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  if (!cfg.supabaseUrl || !cfg.serviceRoleKey) return false;
  try {
    const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
    const url = new URL(`${cfg.supabaseUrl}/rest/v1/admin_role_allowlist`);
    url.searchParams.set('select', 'email,role,is_active');
    url.searchParams.set('email', `eq.${email.toLowerCase()}`);
    url.searchParams.set('is_active', 'eq.true');
    url.searchParams.set('role', 'eq.admin');
    url.searchParams.set('limit', '1');

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers,
    });
    if (!res.ok) return false;
    const rows = (await res.json()) as unknown;
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

export interface VerifySupabaseUserOptions {
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
  requireGoogleProvider?: boolean;
  skipCache?: boolean;
}

export async function verifySupabaseUserFromHeader(
  authHeader: string | undefined,
  options: VerifySupabaseUserOptions = {},
): Promise<VerifiedSupabaseUser | null> {
  const token = extractBearerToken(authHeader);
  if (!token || token.split('.').length !== 3) return null;

  const cfg = await resolveSupabaseAuthConfig(options.env);
  if (!cfg.configured) return null;

  const cacheKey = hashTokenForCache(token);
  if (!options.skipCache) {
    const cached = tokenVerifyCache.get(cacheKey);
    if (cached && cached.expiresAtMs > Date.now()) {
      if (options.requireGoogleProvider !== false && !cached.user.isGoogleUser) {
        return null;
      }
      return cached.user;
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${cfg.supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      tokenVerifyCache.delete(cacheKey);
      return null;
    }
    const raw = (await res.json()) as Record<string, unknown>;
    const id = typeof raw['id'] === 'string' ? raw['id'].trim() : '';
    const email = typeof raw['email'] === 'string' ? raw['email'].trim().toLowerCase() : '';
    if (!UUID_RE.test(id) || !email) return null;
    if (raw['is_anonymous'] === true) return null;

    const emailConfirmedAt = raw['email_confirmed_at'] || raw['confirmed_at'];
    const emailVerified = Boolean(emailConfirmedAt);
    if (!emailVerified) return null;

    const isGoogleUser = hasGoogleIdentity(raw);
    if (options.requireGoogleProvider !== false && !isGoogleUser) {
      return null;
    }

    const userMeta = (raw['user_metadata'] || {}) as Record<string, unknown>;
    const displayName =
      (typeof userMeta['full_name'] === 'string' && userMeta['full_name'].trim()) ||
      (typeof userMeta['name'] === 'string' && userMeta['name'].trim()) ||
      email.split('@')[0] ||
      'Contributor';
    const avatarUrl =
      (typeof userMeta['avatar_url'] === 'string' && userMeta['avatar_url'].trim()) ||
      (typeof userMeta['picture'] === 'string' && userMeta['picture'].trim()) ||
      null;

    const isListedEnvAdmin = cfg.adminEmails.includes(email);
    const isAdmin =
      isListedEnvAdmin || (await checkAdminAllowlistInSupabase(cfg, email, fetchImpl));

    const appMeta = (raw['app_metadata'] || {}) as Record<string, unknown>;
    const provider =
      typeof appMeta['provider'] === 'string' && appMeta['provider']
        ? appMeta['provider'].toLowerCase()
        : isGoogleUser
          ? 'google'
          : 'unknown';

    const verified: VerifiedSupabaseUser = {
      id,
      email,
      emailVerified,
      displayName: displayName.slice(0, 120),
      avatarUrl,
      provider,
      isGoogleUser,
      isAdmin,
    };

    tokenVerifyCache.set(cacheKey, {
      user: verified,
      expiresAtMs: Date.now() + TOKEN_CACHE_TTL_MS,
    });
    if (tokenVerifyCache.size > 500) {
      const now = Date.now();
      for (const [k, v] of tokenVerifyCache.entries()) {
        if (v.expiresAtMs <= now) tokenVerifyCache.delete(k);
      }
    }

    return verified;
  } catch {
    return null;
  }
}

export async function verifyAuthorizedSupabaseAdminBearer(
  authHeader: string | undefined,
  options: VerifySupabaseUserOptions = {},
): Promise<VerifiedSupabaseUser | null> {
  const user = await verifySupabaseUserFromHeader(authHeader, options);
  if (!user || !user.isGoogleUser || !user.emailVerified || !user.isAdmin) {
    return null;
  }
  return user;
}
