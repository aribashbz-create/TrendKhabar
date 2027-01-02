/**
 * Dedicated Cloudflare Admin Username/Password Authentication & Session Module.
 *
 * Completely independent from normal user Supabase Google OAuth authentication.
 *
 * Security guarantees:
 * - Reads ADMIN_USERNAME, ADMIN_PASSWORD, and ADMIN_SESSION_SECRET (or SESSION_SECRET)
 *   exclusively from the server-side environment bindings passed per request.
 * - Fails closed when required secrets are missing or too short.
 * - Uses Web Crypto HMAC-SHA256 for both constant-time credential comparison
 *   and cryptographic session signing/verification (Cloudflare Workers + Node compatible).
 * - Sets HttpOnly, Secure, SameSite=Strict cookie `tk_admin_session` with 10-hour expiry.
 * - Enforces strict same-origin / CSRF protection on login and logout requests.
 * - Tracks revoked session IDs (jti) in a bounded in-memory map so logout invalidates
 *   the session token immediately even if replayed within the same isolate.
 */

export const ADMIN_SESSION_COOKIE_NAME = 'tk_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 10 * 60 * 60; // 10 hours (within 8–12 hour requirement)
export const ADMIN_SESSION_MIN_SECRET_LENGTH = 16;

const LOGIN_RATE_WINDOW_MS = 15 * 60_000;
const LOGIN_RATE_MAX_ATTEMPTS = 10;
const LOGIN_RATE_MAX_BUCKETS = 2_000;
const REVOKED_MAX_ENTRIES = 2_000;
const CREDENTIAL_COMPARE_CONTEXT = 'TrendKhabar-Admin-Credential-Compare-v1';

export type AdminEnvBindingMap = Record<
  string,
  string | { get: () => Promise<string> } | undefined
>;

export interface ResolvedAdminAuthConfig {
  configured: boolean;
  username: string;
  password: string;
  sessionSecret: string;
  secretSource: 'ADMIN_SESSION_SECRET' | 'SESSION_SECRET' | null;
  missingVars: string[];
}

export interface AdminSessionPayload {
  sub: string;
  role: 'admin';
  iat: number; // unix seconds
  exp: number; // unix seconds
  jti: string;
}

export interface VerifiedAdminSession {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: 'admin';
  iat: number;
  exp: number;
  jti: string;
}

const revokedSessionIds = new Map<string, number>(); // jti -> expMs
const loginAttemptBuckets = new Map<string, number[]>();

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function readEnvValue(env: AdminEnvBindingMap | undefined, key: string): Promise<string> {
  if (!env) return '';
  const raw = env[key];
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

export async function resolveAdminAuthConfig(
  env?: AdminEnvBindingMap,
): Promise<ResolvedAdminAuthConfig> {
  const username = await readEnvValue(env, 'ADMIN_USERNAME');
  const password = await readEnvValue(env, 'ADMIN_PASSWORD');
  const dedicatedSecret = await readEnvValue(env, 'ADMIN_SESSION_SECRET');
  const sharedSecret = await readEnvValue(env, 'SESSION_SECRET');

  const sessionSecret = dedicatedSecret || sharedSecret;
  const secretSource: ResolvedAdminAuthConfig['secretSource'] = dedicatedSecret
    ? 'ADMIN_SESSION_SECRET'
    : sharedSecret
      ? 'SESSION_SECRET'
      : null;

  const missingVars: string[] = [];
  if (!username) missingVars.push('ADMIN_USERNAME');
  if (!password) missingVars.push('ADMIN_PASSWORD');
  if (!sessionSecret || sessionSecret.length < ADMIN_SESSION_MIN_SECRET_LENGTH) {
    missingVars.push('ADMIN_SESSION_SECRET / SESSION_SECRET');
  }

  return {
    configured: missingVars.length === 0,
    username,
    password,
    sessionSecret,
    secretSource,
    missingVars,
  };
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * Constant-time string comparison using Web Crypto HMAC-SHA256.
 * Safe against variable-length leakage because HMAC digests are fixed 32 bytes.
 */
export async function timingSafeStringEqual(actual: string, expected: string): Promise<boolean> {
  const key = await importHmacKey(CREDENTIAL_COMPARE_CONTEXT);
  const expectedMac = await crypto.subtle.sign('HMAC', key, encoder.encode(expected));
  return crypto.subtle.verify('HMAC', key, expectedMac, encoder.encode(actual));
}

export async function verifyAdminCredentials(
  username: string,
  password: string,
  config: ResolvedAdminAuthConfig,
): Promise<boolean> {
  if (!config.configured) return false;
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  // Always evaluate both comparisons to avoid short-circuit timing leakage.
  const userMatches = await timingSafeStringEqual(username.trim(), config.username);
  const passMatches = await timingSafeStringEqual(password, config.password);
  return userMatches && passMatches;
}

export async function signAdminSessionToken(
  username: string,
  sessionSecret: string,
  options?: { nowMs?: number; ttlSeconds?: number; jti?: string },
): Promise<{ token: string; payload: AdminSessionPayload }> {
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const ttl = options?.ttlSeconds ?? ADMIN_SESSION_TTL_SECONDS;
  const randomBytes = new Uint8Array(16);
  crypto.getRandomValues(randomBytes);
  const jti = options?.jti || bytesToBase64Url(randomBytes);

  const payload: AdminSessionPayload = {
    sub: username,
    role: 'admin',
    iat: nowSec,
    exp: nowSec + ttl,
    jti,
  };

  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(sessionSecret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));

  return {
    token: `${payloadB64}.${sigB64}`,
    payload,
  };
}

function pruneRevokedSessions(nowMs = Date.now()): void {
  for (const [id, expMs] of revokedSessionIds.entries()) {
    if (expMs <= nowMs) {
      revokedSessionIds.delete(id);
    }
  }
  while (revokedSessionIds.size > REVOKED_MAX_ENTRIES) {
    const oldest = revokedSessionIds.keys().next().value;
    if (!oldest) break;
    revokedSessionIds.delete(oldest);
  }
}

export function revokeAdminSessionId(jti: string, expSeconds: number): void {
  if (!jti) return;
  const nowMs = Date.now();
  const expMs = Math.max(expSeconds * 1000, nowMs + 60_000);
  revokedSessionIds.set(jti, expMs);
  pruneRevokedSessions(nowMs);
}

export function clearRevokedAdminSessionsForTest(): void {
  revokedSessionIds.clear();
}

export function isAdminSessionRevoked(jti: string, nowMs = Date.now()): boolean {
  const expMs = revokedSessionIds.get(jti);
  if (expMs === undefined) return false;
  if (expMs <= nowMs) {
    revokedSessionIds.delete(jti);
    return false;
  }
  return true;
}

export async function verifyAdminSessionToken(
  token: string,
  sessionSecret: string,
  nowMs = Date.now(),
): Promise<VerifiedAdminSession | null> {
  if (!token || !sessionSecret || sessionSecret.length < ADMIN_SESSION_MIN_SECRET_LENGTH) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes || sigBytes.byteLength !== 32) return null;

  const key = await importHmacKey(sessionSecret);
  const sigValid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    encoder.encode(payloadB64),
  );
  if (!sigValid) return null;

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) return null;

  let parsed: Partial<AdminSessionPayload>;
  try {
    parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<AdminSessionPayload>;
  } catch {
    return null;
  }

  if (
    parsed.role !== 'admin' ||
    typeof parsed.sub !== 'string' ||
    !parsed.sub.trim() ||
    typeof parsed.iat !== 'number' ||
    typeof parsed.exp !== 'number' ||
    typeof parsed.jti !== 'string' ||
    !parsed.jti.trim()
  ) {
    return null;
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(parsed.iat) || !Number.isFinite(parsed.exp)) return null;
  // Reject tokens from the far future (> 5 min clock skew) or expired tokens.
  if (parsed.iat > nowSec + 300) return null;
  if (parsed.exp <= nowSec) return null;
  if (parsed.exp - parsed.iat > ADMIN_SESSION_TTL_SECONDS + 60) return null;
  if (isAdminSessionRevoked(parsed.jti, nowMs)) return null;

  return {
    uid: `cf-admin:${parsed.sub}`,
    username: parsed.sub,
    email: 'admin@trendkhabar.com',
    displayName: 'TrendKhabar Admin',
    role: 'admin',
    iat: parsed.iat,
    exp: parsed.exp,
    jti: parsed.jti,
  };
}

export function readCookieValue(cookieHeader: string | null | undefined, name: string): string {
  if (!cookieHeader) return '';
  const target = `${name}=`;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      return trimmed.slice(target.length).trim();
    }
  }
  return '';
}

export function readAdminSessionCookie(request: Request): string {
  return readCookieValue(request.headers.get('Cookie'), ADMIN_SESSION_COOKIE_NAME);
}

export function buildAdminSessionSetCookieHeader(
  token: string,
  maxAgeSeconds = ADMIN_SESSION_TTL_SECONDS,
): string {
  return `${ADMIN_SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

export function buildAdminSessionClearCookieHeader(): string {
  return `${ADMIN_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/**
 * Verifies the `tk_admin_session` cookie exclusively.
 * Never reads Authorization headers, query strings, or client-supplied admin flags.
 */
export async function verifyAdminSessionFromRequest(
  request: Request,
  env?: AdminEnvBindingMap,
  nowMs = Date.now(),
): Promise<{
  session: VerifiedAdminSession | null;
  configured: boolean;
}> {
  const config = await resolveAdminAuthConfig(env);
  if (!config.configured) {
    return { session: null, configured: false };
  }
  const token = readAdminSessionCookie(request);
  if (!token) {
    return { session: null, configured: true };
  }
  const session = await verifyAdminSessionToken(token, config.sessionSecret, nowMs);
  return { session, configured: true };
}

/**
 * Strict same-origin + CSRF validation for admin login, logout, and state-changing endpoints.
 * - Rejects cross-site `Sec-Fetch-Site` headers.
 * - If `Origin` is present, it MUST strictly match the request host (`X-Forwarded-Host`, `Host`, or URL host).
 * - Requires either a matching `Origin` header OR `X-Requested-With: XMLHttpRequest`.
 */
export function isSameOriginAdminRequest(request: Request): boolean {
  const secFetchSite = (request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const origin = (request.headers.get('Origin') || '').trim();
  const hasOrigin = Boolean(origin);
  let originMatchesHost = false;

  if (hasOrigin) {
    try {
      const originUrl = new URL(origin);
      const originHost = originUrl.host.toLowerCase();
      const candidates = [
        ...(request.headers.get('X-Forwarded-Host') || '').split(','),
        request.headers.get('Host') || '',
        new URL(request.url).host,
      ]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      originMatchesHost = candidates.includes(originHost);
    } catch {
      return false;
    }
    if (!originMatchesHost) {
      return false;
    }
  }

  const requestedWith = (request.headers.get('X-Requested-With') || '').trim();
  return originMatchesHost || requestedWith === 'XMLHttpRequest';
}

export function consumeAdminLoginRateLimit(request: Request, nowMs = Date.now()): number {
  const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
  const recent = (loginAttemptBuckets.get(clientIp) || []).filter(
    (ts) => nowMs - ts < LOGIN_RATE_WINDOW_MS,
  );
  if (recent.length >= LOGIN_RATE_MAX_ATTEMPTS) {
    loginAttemptBuckets.set(clientIp, recent);
    return Math.max(1, Math.ceil((LOGIN_RATE_WINDOW_MS - (nowMs - recent[0])) / 1000));
  }
  recent.push(nowMs);
  loginAttemptBuckets.set(clientIp, recent);

  if (loginAttemptBuckets.size > LOGIN_RATE_MAX_BUCKETS) {
    for (const [ip, timestamps] of loginAttemptBuckets.entries()) {
      if (timestamps.every((ts) => nowMs - ts >= LOGIN_RATE_WINDOW_MS)) {
        loginAttemptBuckets.delete(ip);
      }
      if (loginAttemptBuckets.size <= LOGIN_RATE_MAX_BUCKETS) break;
    }
  }
  return 0;
}

export function clearAdminLoginRateLimitForRequest(request: Request): void {
  const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
  loginAttemptBuckets.delete(clientIp);
}

export function resetAdminLoginRateLimitsForTest(): void {
  loginAttemptBuckets.clear();
}
