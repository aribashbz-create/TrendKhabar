import firebaseConfig from '../firebase-applet-config.json';
import type {
  ArticleIndexingStatusKind,
  ArticleInspectionItem,
  ArticleSeoStatusLabel,
  ConnectionStatusKind,
  EnvPresenceDiagnostics,
  Ga4PeriodStats,
  Ga4RealtimeSnapshot,
  Ga4TrafficSnapshot,
  GoogleIntegrationHealth,
  GscSearchAnalyticsSnapshot,
  GscSitemapInfo,
  PublishingWorkflowEvent,
  ReportSectionStatus,
  SeoDashboardReport,
  SeoFailureAlert,
  SeoRetryTask,
  SeoWorkflowTelemetry,
  SitemapHealthReport,
  SitemapSubmissionLogEntry,
  TechnicalSeoIssueItem,
} from '../src/types/news.ts';

export const GTM_CONTAINER_ID = 'GTM-K45WWRFN';
const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
export const GOOGLE_OAUTH_SCOPES = [GA4_SCOPE, GSC_SCOPE] as const;
const PUBLIC_SITE_REFERER = 'https://www.trendkhabar.com/';
const CANONICAL_ORIGIN = 'https://www.trendkhabar.com';
const GA4_PROPERTY_ID_RE = /^\d+$/;

export type RuntimeEnvValue =
  | string
  | { get?: () => Promise<string> }
  | undefined;

export type RuntimeEnvMap = Record<string, string | undefined>;
export type RuntimeEnvBindingMap = Record<string, RuntimeEnvValue>;

export const GOOGLE_RUNTIME_ENV_KEYS = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REFRESH_TOKEN',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GA4_PROPERTY_ID',
  'GA4_MEASUREMENT_ID',
  'GSC_SITE_URL',
  'CRON_SECRET',
  'APP_URL',
] as const;

export interface ResolvedGoogleSecrets {
  oauthClientId: string;
  oauthClientSecret: string;
  oauthRefreshToken: string;
  serviceAccountRaw: string;
  ga4PropertyId: string;
  ga4MeasurementId: string;
  gscSiteUrl: string;
  gscSiteUrlSource: 'env' | 'settings' | 'default';
  cronSecret: string;
  appUrl: string;
}

export interface GoogleOAuthCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export type ResolvedGoogleAuth =
  | { mode: 'oauth'; oauth: GoogleOAuthCredentials }
  | { mode: 'service_account'; sa: ParsedServiceAccount };

export interface ParsedServiceAccount {
  clientEmail: string;
  privateKeyPem: string;
  projectId: string;
}

export interface GtmDetectionResult {
  gtmId: string;
  checked: boolean;
  hasGa4Tag: boolean;
  detectedMeasurementIds: string[];
  matchesTarget: boolean;
  checkedAtMs: number;
}

/**
 * Resolves a runtime env binding object (including Cloudflare Pages `context.env`,
 * Proxy-backed env objects, or Cloudflare Secrets Store bindings exposing `.get()`).
 * Preserves `undefined` when omitted so Node callers explicitly opt in or out of
 * `process.env` without Cloudflare ever silently falling back to `process.env`.
 */
export async function resolveRuntimeEnvMap(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
): Promise<RuntimeEnvMap | undefined> {
  if (env === undefined) return undefined;
  const resolved: RuntimeEnvMap = {};
  for (const key of GOOGLE_RUNTIME_ENV_KEYS) {
    const raw = (env as Record<string, RuntimeEnvValue>)[key];
    if (typeof raw === 'string') {
      resolved[key] = raw.trim();
    } else if (raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.get === 'function') {
      try {
        const secretVal = await raw.get();
        resolved[key] = typeof secretVal === 'string' ? secretVal.trim() : '';
      } catch {
        resolved[key] = '';
      }
    } else if (raw === undefined) {
      resolved[key] = undefined;
    }
  }
  return resolved;
}

/**
 * Reads a runtime variable from the explicit binding map (Cloudflare Pages `context.env`
 * or Node `process.env` when explicitly passed). Only falls back to `process.env` when
 * `env` is omitted (`undefined`) so Cloudflare Pages Functions never silently mask missing
 * Production bindings with `process.env`.
 */
function readRuntimeVar(env: RuntimeEnvBindingMap | RuntimeEnvMap | undefined, key: string): string {
  if (env !== undefined) {
    const fromEnv = (env as Record<string, RuntimeEnvValue>)[key];
    return typeof fromEnv === 'string' ? fromEnv.trim() : '';
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return (process.env[key] || '').trim();
  }
  return '';
}

export function getEnvPresenceDiagnostics(env?: RuntimeEnvMap): EnvPresenceDiagnostics {
  return {
    GOOGLE_OAUTH_CLIENT_ID: Boolean(readRuntimeVar(env, 'GOOGLE_OAUTH_CLIENT_ID')),
    GOOGLE_OAUTH_CLIENT_SECRET: Boolean(readRuntimeVar(env, 'GOOGLE_OAUTH_CLIENT_SECRET')),
    GOOGLE_OAUTH_REFRESH_TOKEN: Boolean(readRuntimeVar(env, 'GOOGLE_OAUTH_REFRESH_TOKEN')),
    GOOGLE_SERVICE_ACCOUNT_JSON: Boolean(readRuntimeVar(env, 'GOOGLE_SERVICE_ACCOUNT_JSON')),
    GA4_PROPERTY_ID: Boolean(readRuntimeVar(env, 'GA4_PROPERTY_ID')),
    GA4_MEASUREMENT_ID: Boolean(readRuntimeVar(env, 'GA4_MEASUREMENT_ID')),
    GSC_SITE_URL: Boolean(readRuntimeVar(env, 'GSC_SITE_URL')),
    CRON_SECRET: Boolean(readRuntimeVar(env, 'CRON_SECRET')),
    APP_URL: Boolean(readRuntimeVar(env, 'APP_URL')),
  };
}

export function isValidGa4PropertyId(propertyId: string): boolean {
  return GA4_PROPERTY_ID_RE.test(propertyId.trim());
}

export function normalizeGa4MeasurementId(raw?: string | null): string {
  const t = (raw || '').trim();
  return /^G-[A-Z0-9]{4,20}$/i.test(t) ? t.toUpperCase() : '';
}

export function resolveGoogleEnvConfig(
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): ResolvedGoogleSecrets {
  const oauthClientId = readRuntimeVar(env, 'GOOGLE_OAUTH_CLIENT_ID');
  const oauthClientSecret = readRuntimeVar(env, 'GOOGLE_OAUTH_CLIENT_SECRET');
  const oauthRefreshToken = readRuntimeVar(env, 'GOOGLE_OAUTH_REFRESH_TOKEN');
  const serviceAccountRaw = readRuntimeVar(env, 'GOOGLE_SERVICE_ACCOUNT_JSON');
  const rawPropertyId = readRuntimeVar(env, 'GA4_PROPERTY_ID').replace(/^properties\//i, '').trim();
  const envMeasurementId = normalizeGa4MeasurementId(readRuntimeVar(env, 'GA4_MEASUREMENT_ID'));
  const settingsMeasurementId = normalizeGa4MeasurementId(settingsFallback?.ga4MeasurementId);
  const envGscSiteUrl = readRuntimeVar(env, 'GSC_SITE_URL');
  const settingsGscSiteUrl = (settingsFallback?.gscSiteUrl || '').trim();
  const cronSecret = readRuntimeVar(env, 'CRON_SECRET');
  const appUrl = readRuntimeVar(env, 'APP_URL');

  const gscSiteUrl = envGscSiteUrl || settingsGscSiteUrl || 'sc-domain:trendkhabar.com';
  const gscSiteUrlSource: ResolvedGoogleSecrets['gscSiteUrlSource'] = envGscSiteUrl
    ? 'env'
    : settingsGscSiteUrl
      ? 'settings'
      : 'default';

  return {
    oauthClientId,
    oauthClientSecret,
    oauthRefreshToken,
    serviceAccountRaw,
    ga4PropertyId: rawPropertyId,
    ga4MeasurementId: envMeasurementId || settingsMeasurementId,
    gscSiteUrl,
    gscSiteUrlSource,
    cronSecret,
    appUrl,
  };
}

// ============================================================================
// WEBCRYPTO RS256 OAUTH JWT SIGNING (CLOUDFLARE WORKERS + NODE COMPATIBLE)
// ============================================================================
function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text));
}

function pemToPkcs8Buffer(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  if (!normalized.includes('-----BEGIN PRIVATE KEY-----') || !normalized.includes('-----END PRIVATE KEY-----')) {
    throw new Error('Service account private_key is missing PKCS#8 BEGIN/END PRIVATE KEY markers.');
  }
  const cleaned = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/[\r\n\s]/g, '');
  if (!cleaned) {
    throw new Error('Service account private_key is empty or malformed.');
  }
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new Error('Service account private_key contains invalid base64 encoding.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function parseServiceAccountJson(rawJson: string): ParsedServiceAccount {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON secret is not configured.');
  }
  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(trimmed);
  } catch {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON.');
  }

  if (!parsedValue || typeof parsedValue !== 'object' || Array.isArray(parsedValue)) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON must be a JSON object.');
  }
  const parsed = parsedValue as Record<string, unknown>;

  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKeyPem = rawPrivateKey.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';

  if (!clientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
    throw new Error('Service account JSON is missing a valid client_email.');
  }
  if (!projectId) {
    throw new Error('Service account JSON is missing project_id.');
  }
  if (!privateKeyPem.includes('-----BEGIN PRIVATE KEY-----') || !privateKeyPem.includes('-----END PRIVATE KEY-----')) {
    throw new Error('Service account JSON is missing a valid PKCS#8 private_key.');
  }
  // Verify base64 body decodes cleanly before attempting WebCrypto import.
  pemToPkcs8Buffer(privateKeyPem);

  return { clientEmail, privateKeyPem, projectId };
}

export async function validateAndImportServiceAccountKey(sa: ParsedServiceAccount): Promise<CryptoKey> {
  const keyBuffer = pemToPkcs8Buffer(sa.privateKeyPem);
  try {
    return await crypto.subtle.importKey(
      'pkcs8',
      keyBuffer,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch {
    throw new Error('Service account private_key could not be imported as a valid PKCS#8 RSA key.');
  }
}

export class GoogleOAuthError extends Error {
  readonly kind: 'invalid_credentials' | 'api_unavailable';
  readonly statusCode: number;

  constructor(message: string, kind: 'invalid_credentials' | 'api_unavailable', statusCode = 0) {
    super(message);
    this.name = 'GoogleOAuthError';
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

function keyFingerprint(pem: string): string {
  // Lightweight non-reversible fingerprint solely to invalidate tokenCache if rotated.
  let h1 = 0x811c9dc5;
  for (let i = 0; i < pem.length; i += 1) {
    h1 ^= pem.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `${pem.length}:${(h1 >>> 0).toString(16)}`;
}

const tokenCache = new Map<string, { accessToken: string; expiresAtMs: number }>();

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}> {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  const codeVerifier = base64UrlEncodeBytes(randomBytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = base64UrlEncodeBytes(new Uint8Array(digest));
  return { codeVerifier, codeChallenge, codeChallengeMethod: 'S256' };
}

export function generateOAuthStateToken(): string {
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  return base64UrlEncodeBytes(randomBytes);
}

export function buildGoogleOAuthAuthorizationUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
  scopes?: readonly string[];
  prompt?: string;
}): string {
  const clientId = params.clientId.trim();
  if (!clientId) {
    throw new GoogleOAuthError('GOOGLE_OAUTH_CLIENT_ID is not configured.', 'invalid_credentials');
  }
  const scopes = params.scopes && params.scopes.length > 0 ? params.scopes : GOOGLE_OAUTH_SCOPES;
  const search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    access_type: 'offline',
    prompt: params.prompt ?? 'consent',
    include_granted_scopes: 'true',
    state: params.state,
  });
  if (params.codeChallenge) {
    search.set('code_challenge', params.codeChallenge);
    search.set('code_challenge_method', 'S256');
  }
  return `${GOOGLE_OAUTH_AUTH_URL}?${search.toString()}`;
}

export async function exchangeGoogleOAuthCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope?: string;
}> {
  if (!params.clientId.trim() || !params.clientSecret.trim()) {
    throw new GoogleOAuthError(
      'GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are required.',
      'invalid_credentials',
    );
  }
  if (!params.code.trim()) {
    throw new GoogleOAuthError('Authorization code is missing.', 'invalid_credentials');
  }
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId.trim(),
    client_secret: params.clientSecret.trim(),
    code: params.code.trim(),
    redirect_uri: params.redirectUri,
  });
  if (params.codeVerifier) {
    form.set('code_verifier', params.codeVerifier);
  }

  let res: Response;
  try {
    res = await fetchWithRetry(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
  } catch (err) {
    throw new GoogleOAuthError(
      err instanceof Error ? `Google OAuth service unreachable: ${err.message}` : 'Google OAuth service unreachable.',
      'api_unavailable',
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const parsedErr = parseGoogleApiError(res.status, errText);
    const kind = res.status === 429 || res.status >= 500 ? 'api_unavailable' : 'invalid_credentials';
    throw new GoogleOAuthError(`Google OAuth code exchange failed (${res.status}): ${parsedErr}`, kind, res.status);
  }

  const tokenData = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokenData.access_token) {
    throw new GoogleOAuthError('Google OAuth response did not contain an access_token.', 'api_unavailable');
  }
  return {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: Math.max(300, Number(tokenData.expires_in) || 3600),
    scope: tokenData.scope,
  };
}

function oauthTokenCacheKey(creds: GoogleOAuthCredentials): string {
  return `oauth|${creds.clientId.trim()}|${keyFingerprint(creds.clientSecret.trim())}|${keyFingerprint(creds.refreshToken.trim())}`;
}

function evictOAuthAccessTokenCache(creds: GoogleOAuthCredentials): void {
  tokenCache.delete(oauthTokenCacheKey(creds));
}

function serviceAccountTokenCacheKey(sa: ParsedServiceAccount, scope: string): string {
  return `${sa.clientEmail}|${scope}|${keyFingerprint(sa.privateKeyPem)}`;
}

function evictServiceAccountAccessTokenCache(sa: ParsedServiceAccount, scope: string): void {
  tokenCache.delete(serviceAccountTokenCacheKey(sa, scope));
}

export async function getGoogleOAuthRefreshAccessToken(
  creds: GoogleOAuthCredentials,
): Promise<string> {
  const clientId = creds.clientId.trim();
  const clientSecret = creds.clientSecret.trim();
  const refreshToken = creds.refreshToken.trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new GoogleOAuthError(
      'Google OAuth 2.0 requires GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and GOOGLE_OAUTH_REFRESH_TOKEN.',
      'invalid_credentials',
    );
  }

  const cacheKey = oauthTokenCacheKey(creds);
  const cached = tokenCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAtMs - 120_000) {
    return cached.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  let res: Response;
  try {
    res = await fetchWithRetry(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    throw new GoogleOAuthError(
      err instanceof Error ? `Google OAuth service unreachable: ${err.message}` : 'Google OAuth service unreachable.',
      'api_unavailable',
    );
  }

  if (!res.ok) {
    tokenCache.delete(cacheKey);
    const errText = await res.text().catch(() => '');
    const parsedErr = parseGoogleApiError(res.status, errText);
    const kind = res.status === 429 || res.status >= 500 ? 'api_unavailable' : 'invalid_credentials';
    const combinedErr = `${errText} ${parsedErr}`;
    let hint = '';
    if (/invalid_grant/i.test(combinedErr)) {
      hint = ' Refresh token is expired, revoked, or issued for a different Google account/OAuth client — confirm the OAuth consent screen is In production, re-run scripts/google-oauth-setup.ts with the current GOOGLE_OAUTH_CLIENT_ID & GOOGLE_OAUTH_CLIENT_SECRET, and update GOOGLE_OAUTH_REFRESH_TOKEN.';
    } else if (/unauthorized_client/i.test(combinedErr)) {
      hint = ' GOOGLE_OAUTH_REFRESH_TOKEN does not match the configured GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET.';
    } else if (/invalid_client/i.test(combinedErr)) {
      hint = ' GOOGLE_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_SECRET was rejected by Google.';
    }
    throw new GoogleOAuthError(
      `Google OAuth token refresh failed (${res.status}): ${parsedErr}${hint}`,
      kind,
      res.status,
    );
  }

  const tokenData = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    throw new GoogleOAuthError('Google OAuth refresh response did not contain an access_token.', 'api_unavailable');
  }

  const ttlMs = Math.max(300, Number(tokenData.expires_in) || 3600) * 1000;
  tokenCache.set(cacheKey, {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + ttlMs,
  });
  return tokenData.access_token;
}

function getMissingOAuthVarNames(cfg: ResolvedGoogleSecrets): string[] {
  const missing: string[] = [];
  if (!cfg.oauthClientId) missing.push('GOOGLE_OAUTH_CLIENT_ID');
  if (!cfg.oauthClientSecret) missing.push('GOOGLE_OAUTH_CLIENT_SECRET');
  if (!cfg.oauthRefreshToken) missing.push('GOOGLE_OAUTH_REFRESH_TOKEN');
  return missing;
}

async function resolveGoogleAuth(
  cfg: ResolvedGoogleSecrets,
): Promise<{
  auth: ResolvedGoogleAuth | null;
  authMode: 'oauth' | 'service_account' | 'none';
  oauthConfigured: boolean;
  oauthValid: boolean;
  oauthError: string | null;
  sa: ParsedServiceAccount | null;
  saError: string | null;
  status: ConnectionStatusKind | null;
  message: string;
}> {
  const missingOAuth = getMissingOAuthVarNames(cfg);
  const oauthAnySet = missingOAuth.length < 3;
  const oauthConfigured = missingOAuth.length === 0;
  const serviceAccountConfigured = Boolean(cfg.serviceAccountRaw);

  let sa: ParsedServiceAccount | null = null;
  let saError: string | null = null;
  if (serviceAccountConfigured) {
    try {
      sa = parseServiceAccountJson(cfg.serviceAccountRaw);
      await validateAndImportServiceAccountKey(sa);
    } catch (err) {
      sa = null;
      saError = err instanceof Error ? err.message : 'Invalid GOOGLE_SERVICE_ACCOUNT_JSON.';
    }
  } else {
    saError = 'GOOGLE_SERVICE_ACCOUNT_JSON secret is not configured.';
  }

  if (oauthConfigured) {
    return {
      auth: {
        mode: 'oauth',
        oauth: {
          clientId: cfg.oauthClientId,
          clientSecret: cfg.oauthClientSecret,
          refreshToken: cfg.oauthRefreshToken,
        },
      },
      authMode: 'oauth',
      oauthConfigured: true,
      oauthValid: true,
      oauthError: null,
      sa,
      saError,
      status: null,
      message: '',
    };
  }

  const oauthError = oauthAnySet
    ? `Incomplete Google OAuth 2.0 configuration. Missing: ${missingOAuth.join(', ')}.`
    : 'Google OAuth 2.0 secrets are not configured.';

  if (sa) {
    return {
      auth: { mode: 'service_account', sa },
      authMode: 'service_account',
      oauthConfigured: false,
      oauthValid: false,
      oauthError,
      sa,
      saError: null,
      status: null,
      message: '',
    };
  }

  const status: ConnectionStatusKind = oauthAnySet || serviceAccountConfigured ? 'invalid_credentials' : 'unconfigured';
  const message = oauthAnySet
    ? oauthError
    : serviceAccountConfigured
      ? saError || 'Invalid GOOGLE_SERVICE_ACCOUNT_JSON.'
      : 'Google credentials are not configured. Set Google OAuth 2.0 secrets (GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN) or legacy GOOGLE_SERVICE_ACCOUNT_JSON.';

  return {
    auth: null,
    authMode: 'none',
    oauthConfigured: false,
    oauthValid: false,
    oauthError,
    sa: null,
    saError,
    status,
    message,
  };
}

async function getAccessTokenForAuth(auth: ResolvedGoogleAuth, scope: string): Promise<string> {
  if (auth.mode === 'oauth') {
    return getGoogleOAuthRefreshAccessToken(auth.oauth);
  }
  return getGoogleAccessToken(auth.sa, scope);
}

async function signJwtAssertionWithWebCrypto(
  sa: ParsedServiceAccount,
  scope: string,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const headerB64 = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimB64 = base64UrlEncodeText(
    JSON.stringify({
      iss: sa.clientEmail,
      scope,
      aud: OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${headerB64}.${claimB64}`;
  const cryptoKey = await validateAndImportServiceAccountKey(sa);
  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const sigB64 = base64UrlEncodeBytes(new Uint8Array(signatureBuffer));
  return `${signingInput}.${sigB64}`;
}

export async function getGoogleAccessToken(
  sa: ParsedServiceAccount,
  scope: string,
): Promise<string> {
  const cacheKey = serviceAccountTokenCacheKey(sa, scope);
  const cached = tokenCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAtMs - 120_000) {
    return cached.accessToken;
  }

  let assertion: string;
  try {
    assertion = await signJwtAssertionWithWebCrypto(sa, scope);
  } catch (err) {
    throw new GoogleOAuthError(
      err instanceof Error ? err.message : 'Unable to sign OAuth JWT assertion with service account key.',
      'invalid_credentials',
    );
  }

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  let res: Response;
  try {
    res = await fetchWithRetry(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    throw new GoogleOAuthError(
      err instanceof Error ? `Google OAuth service unreachable: ${err.message}` : 'Google OAuth service unreachable.',
      'api_unavailable',
    );
  }

  if (!res.ok) {
    tokenCache.delete(cacheKey);
    const errText = await res.text().catch(() => '');
    const parsedErr = parseGoogleApiError(res.status, errText);
    const kind = res.status === 429 || res.status >= 500 ? 'api_unavailable' : 'invalid_credentials';
    const hint = /invalid_grant/i.test(`${errText} ${parsedErr}`)
      ? ' Service account credentials in GOOGLE_SERVICE_ACCOUNT_JSON were rejected (account deleted, disabled, or key revoked). Configure Google OAuth 2.0 secrets or update GOOGLE_SERVICE_ACCOUNT_JSON.'
      : '';
    throw new GoogleOAuthError(`Google Service Account token exchange failed (${res.status}): ${parsedErr}${hint}`, kind, res.status);
  }

  const tokenData = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    throw new GoogleOAuthError('Google OAuth response did not contain an access_token.', 'api_unavailable');
  }

  const ttlMs = Math.max(300, Number(tokenData.expires_in) || 3600) * 1000;
  tokenCache.set(cacheKey, {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + ttlMs,
  });
  return tokenData.access_token;
}

export function clearGoogleTokenCacheForTesting(): void {
  tokenCache.clear();
  gtmCache = null;
  lastSitemapSubmitByKey.clear();
}

// ============================================================================
// BOUNDED FETCH + EXPONENTIAL RETRY/BACKOFF FOR RATE LIMITS
// ============================================================================
async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: { timeoutMs?: number; maxRetries?: number } = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const maxRetries = options.maxRetries ?? 2;

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if ((res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503) && attempt < maxRetries) {
        const retryAfterRaw = res.headers.get('Retry-After');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const backoffMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(8_000, retryAfterSec * 1000)
          : Math.min(5_000, 650 * (2 ** attempt) + Math.floor(Math.random() * 250));
        await sleep(backoffMs);
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(500 * (2 ** attempt));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

function parseGoogleApiError(status: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: string | { message?: string; status?: string };
      error_description?: string;
    };
    if (typeof parsed.error === 'string') {
      return parsed.error_description || parsed.error || `HTTP ${status}`;
    }
    const msg = parsed.error?.message || parsed.error_description || bodyText.slice(0, 220);
    return msg || `HTTP ${status}`;
  } catch {
    return bodyText.slice(0, 220) || `HTTP ${status}`;
  }
}

function classifyGoogleHttpFailure(
  status: number,
  apiErr: string,
  context: 'ga4' | 'gsc',
  auth: ResolvedGoogleAuth,
  target: string,
): { status: Exclude<ConnectionStatusKind, 'connected' | 'unconfigured'>; message: string } {
  const errLower = apiErr.toLowerCase();
  const isApiDisabled =
    errLower.includes('has not been used') ||
    errLower.includes('is disabled') ||
    errLower.includes('accessnotconfigured');
  const actorLabel =
    auth.mode === 'oauth' ? 'the connected Google OAuth account' : auth.sa.clientEmail;

  if (isApiDisabled) {
    const apiName = context === 'ga4' ? 'Google Analytics Data API' : 'Google Search Console API';
    const projectPart =
      auth.mode === 'service_account'
        ? `Google Cloud project "${auth.sa.projectId}"`
        : 'the OAuth client Google Cloud project';
    return {
      status: 'permission_denied',
      message: `${apiName} is not enabled for ${projectPart}. Enable it in Google Cloud Console → APIs & Services.`,
    };
  }
  if (status === 401) {
    return {
      status: 'invalid_credentials',
      message: `Google rejected credentials for ${actorLabel} (HTTP 401): ${apiErr}`,
    };
  }
  if (status === 403) {
    return {
      status: 'permission_denied',
      message:
        context === 'ga4'
          ? `Grant ${actorLabel} Viewer access to GA4 Property ${target} (Admin → Property Access Management).`
          : `Grant ${actorLabel} Full user access in Google Search Console (${target} → Settings → Users and permissions).`,
    };
  }
  if (status === 404) {
    return {
      status: 'error',
      message:
        context === 'ga4'
          ? `GA4 Property ${target} not found (HTTP 404). Verify GA4_PROPERTY_ID.`
          : `Search Console property "${target}" not found or unverified (HTTP 404). Confirm GSC_SITE_URL matches the exact verified property (e.g. sc-domain:trendkhabar.com).`,
    };
  }
  if (status === 429 || status >= 500) {
    return {
      status: 'api_unavailable',
      message: `${context === 'ga4' ? 'GA4 Data API' : 'Search Console API'} temporarily unavailable (HTTP ${status}): ${apiErr}`,
    };
  }
  return {
    status: 'error',
    message: `${context === 'ga4' ? 'GA4' : 'Search Console'} API error (${status}): ${apiErr}`,
  };
}

function classifyThrownGoogleError(
  err: unknown,
  fallbackMessage: string,
): { status: 'invalid_credentials' | 'api_unavailable' | 'error'; message: string } {
  if (err instanceof GoogleOAuthError) {
    return { status: err.kind, message: err.message };
  }
  const msg = err instanceof Error ? err.message : fallbackMessage;
  return { status: 'api_unavailable', message: msg };
}

function validateGa4PropertyIdValue(propertyId: string): { valid: boolean; status: ConnectionStatusKind; message: string } {
  if (!propertyId) {
    return {
      valid: false,
      status: 'unconfigured',
      message: 'GA4_PROPERTY_ID secret is not set. Add your numeric GA4 Property ID.',
    };
  }
  if (/^G-/i.test(propertyId)) {
    return {
      valid: false,
      status: 'error',
      message: `GA4_PROPERTY_ID ("${propertyId}") is a Measurement ID, not a Property ID. Use the numeric Property ID from GA4 Admin → Property Details.`,
    };
  }
  if (!isValidGa4PropertyId(propertyId)) {
    return {
      valid: false,
      status: 'error',
      message: `GA4_PROPERTY_ID ("${propertyId}") must contain digits only. Copy the numeric Property ID from GA4 Admin → Property Details.`,
    };
  }
  return { valid: true, status: 'connected', message: '' };
}

// ============================================================================
// GTM CONTAINER GA4 TAG INSPECTION (CACHED)
// ============================================================================
let gtmCache: { key: string; result: GtmDetectionResult; expiresAtMs: number } | null = null;
const GTM_CHECK_TTL_MS = 30 * 60_000;

export async function checkGtmContainerForGa4(
  gtmId = GTM_CONTAINER_ID,
  targetMeasurementId?: string,
): Promise<GtmDetectionResult> {
  const cleanTarget = normalizeGa4MeasurementId(targetMeasurementId);
  const cacheKey = `${gtmId}|${cleanTarget}`;
  if (gtmCache && gtmCache.key === cacheKey && Date.now() < gtmCache.expiresAtMs) {
    return gtmCache.result;
  }

  try {
    const res = await fetchWithRetry(
      `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`,
      { headers: { Referer: PUBLIC_SITE_REFERER } },
      { timeoutMs: 2_500, maxRetries: 1 },
    );
    if (!res.ok) {
      const result: GtmDetectionResult = {
        gtmId,
        checked: false,
        hasGa4Tag: false,
        detectedMeasurementIds: [],
        matchesTarget: false,
        checkedAtMs: Date.now(),
      };
      gtmCache = { key: cacheKey, result, expiresAtMs: Date.now() + 5 * 60_000 };
      return result;
    }

    const scriptText = await res.text();
    const matches = scriptText.match(/\bG-[A-Z0-9]{6,15}\b/g) || [];
    const detected = Array.from(new Set(matches.map((id) => id.toUpperCase())));
    const hasGa4Tag = detected.length > 0;
    const matchesTarget = cleanTarget ? detected.includes(cleanTarget) : hasGa4Tag;

    const result: GtmDetectionResult = {
      gtmId,
      checked: true,
      hasGa4Tag,
      detectedMeasurementIds: detected,
      matchesTarget,
      checkedAtMs: Date.now(),
    };
    gtmCache = { key: cacheKey, result, expiresAtMs: Date.now() + GTM_CHECK_TTL_MS };
    return result;
  } catch {
    const result: GtmDetectionResult = {
      gtmId,
      checked: false,
      hasGa4Tag: false,
      detectedMeasurementIds: [],
      matchesTarget: false,
      checkedAtMs: Date.now(),
    };
    gtmCache = { key: cacheKey, result, expiresAtMs: Date.now() + 3 * 60_000 };
    return result;
  }
}

// ============================================================================
// CONNECTION HEALTH DIAGNOSTICS
// ============================================================================
export async function checkGoogleConnectionsHealth(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<GoogleIntegrationHealth> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const envDiagnostics = getEnvPresenceDiagnostics(resolvedEnv);
  const gtmCheck = await checkGtmContainerForGa4(GTM_CONTAINER_ID, cfg.ga4MeasurementId);
  const effectiveMeasurementId =
    cfg.ga4MeasurementId || gtmCheck.detectedMeasurementIds[0] || '';
  const ga4PropCheck = validateGa4PropertyIdValue(cfg.ga4PropertyId);

  const resolvedAuth = await resolveGoogleAuth(cfg);
  const serviceAccountConfigured = Boolean(cfg.serviceAccountRaw);

  let ga4Status: GoogleIntegrationHealth['ga4Status'] = 'unconfigured';
  let ga4Message = '';
  let gscStatus: GoogleIntegrationHealth['gscStatus'] = 'unconfigured';
  let gscMessage = '';
  let gscPermissionLevel: string | null = null;
  let oauthValid = resolvedAuth.oauthValid;
  let oauthError = resolvedAuth.oauthError;
  let serviceAccountValid = Boolean(resolvedAuth.sa);
  let serviceAccountError = resolvedAuth.saError;

  if (!resolvedAuth.auth) {
    const missingOrInvalid: ConnectionStatusKind = resolvedAuth.status || 'unconfigured';
    ga4Status = missingOrInvalid;
    ga4Message = resolvedAuth.message;
    gscStatus = missingOrInvalid;
    gscMessage = resolvedAuth.message;
  } else {
    const activeAuth = resolvedAuth.auth;
    const actorLabel =
      activeAuth.mode === 'oauth' ? 'Connected Google OAuth account' : `Service account ${activeAuth.sa.clientEmail}`;

    // Verify a real OAuth token refresh upfront before reporting oauthValid=true,
    // even if GA4_PROPERTY_ID or GSC_SITE_URL validation skips an API check below.
    let upfrontOAuthFailure: { status: 'invalid_credentials' | 'api_unavailable' | 'error'; message: string } | null = null;
    if (activeAuth.mode === 'oauth') {
      try {
        await getAccessTokenForAuth(activeAuth, GA4_SCOPE);
      } catch (err) {
        const classified = classifyThrownGoogleError(err, 'Unable to refresh Google OAuth access token.');
        upfrontOAuthFailure = classified;
        oauthValid = false;
        oauthError = classified.message;
      }
    }

    // Check GA4
    if (!ga4PropCheck.valid) {
      ga4Status = ga4PropCheck.status;
      ga4Message = ga4PropCheck.message;
    } else if (upfrontOAuthFailure) {
      ga4Status = upfrontOAuthFailure.status;
      ga4Message = upfrontOAuthFailure.message;
    } else {
      try {
        const token = await getAccessTokenForAuth(activeAuth, GA4_SCOPE);
        const res = await fetchWithRetry(
          `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cfg.ga4PropertyId)}:runRealtimeReport`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ metrics: [{ name: 'activeUsers' }] }),
          },
        );
        if (res.ok) {
          ga4Status = 'connected';
          ga4Message = `Connected to GA4 Property ${cfg.ga4PropertyId} (${activeAuth.mode === 'oauth' ? 'OAuth 2.0' : 'service account'}).`;
        } else {
          const text = await res.text().catch(() => '');
          const apiErr = parseGoogleApiError(res.status, text);
          const classified = classifyGoogleHttpFailure(res.status, apiErr, 'ga4', activeAuth, cfg.ga4PropertyId);
          ga4Status = classified.status;
          ga4Message = classified.message;
          if (res.status === 401) {
            if (activeAuth.mode === 'oauth') {
              evictOAuthAccessTokenCache(activeAuth.oauth);
              oauthValid = false;
              oauthError = classified.message;
            } else {
              evictServiceAccountAccessTokenCache(activeAuth.sa, GA4_SCOPE);
              serviceAccountValid = false;
              serviceAccountError = classified.message;
            }
          }
          console.error('[TrendKhabar GA4 Health]', res.status, apiErr);
        }
      } catch (err) {
        const classified = classifyThrownGoogleError(err, 'Unable to reach GA4 Data API.');
        ga4Status = classified.status;
        ga4Message = classified.message;
        if (activeAuth.mode === 'oauth') {
          oauthValid = false;
          oauthError = classified.message;
        } else if (classified.status === 'invalid_credentials') {
          serviceAccountValid = false;
          serviceAccountError = classified.message;
        }
        console.error('[TrendKhabar GA4 Health]', ga4Message);
      }
    }

    // Check Search Console
    if (!cfg.gscSiteUrl) {
      gscStatus = 'unconfigured';
      gscMessage = 'GSC_SITE_URL is not set (e.g., sc-domain:trendkhabar.com or https://www.trendkhabar.com/).';
    } else if (upfrontOAuthFailure) {
      gscStatus = upfrontOAuthFailure.status;
      gscMessage = upfrontOAuthFailure.message;
    } else {
      try {
        const token = await getAccessTokenForAuth(activeAuth, GSC_SCOPE);
        const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);
        const res = await fetchWithRetry(
          `https://www.googleapis.com/webmasters/v3/sites/${siteEncoded}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.ok) {
          const siteInfo = (await res.json().catch(() => ({}))) as { permissionLevel?: string };
          const perm = siteInfo.permissionLevel || '';
          gscPermissionLevel = perm || null;
          if (perm === 'siteRestrictedUser' || perm === 'siteUnverifiedUser') {
            gscStatus = 'permission_denied';
            gscMessage = `${actorLabel} has "${perm}" access on ${cfg.gscSiteUrl}. Upgrade it to Full user in Search Console for sitemap submission and URL Inspection.`;
          } else {
            gscStatus = 'connected';
            gscMessage = `Connected to Search Console (${cfg.gscSiteUrl}${perm ? ` · ${perm}` : ''}).`;
          }
        } else {
          const text = await res.text().catch(() => '');
          const apiErr = parseGoogleApiError(res.status, text);
          const classified = classifyGoogleHttpFailure(res.status, apiErr, 'gsc', activeAuth, cfg.gscSiteUrl);
          gscStatus = classified.status;
          gscMessage = classified.message;
          if (res.status === 401) {
            if (activeAuth.mode === 'oauth') {
              evictOAuthAccessTokenCache(activeAuth.oauth);
              oauthValid = false;
              oauthError = classified.message;
            } else {
              evictServiceAccountAccessTokenCache(activeAuth.sa, GSC_SCOPE);
              serviceAccountValid = false;
              serviceAccountError = classified.message;
            }
          }
          console.error('[TrendKhabar GSC Health]', res.status, apiErr);
        }
      } catch (err) {
        const classified = classifyThrownGoogleError(err, 'Unable to reach Search Console API.');
        gscStatus = classified.status;
        gscMessage = classified.message;
        if (activeAuth.mode === 'oauth') {
          oauthValid = false;
          oauthError = classified.message;
        } else if (classified.status === 'invalid_credentials') {
          serviceAccountValid = false;
          serviceAccountError = classified.message;
        }
        console.error('[TrendKhabar GSC Health]', gscMessage);
      }
    }
  }

  return {
    authMode: resolvedAuth.authMode,
    oauthConfigured: resolvedAuth.oauthConfigured,
    oauthValid,
    oauthError,
    serviceAccountConfigured,
    serviceAccountValid,
    serviceAccountEmail: resolvedAuth.sa?.clientEmail || null,
    serviceAccountProjectId: resolvedAuth.sa?.projectId || null,
    serviceAccountError,
    ga4PropertyId: cfg.ga4PropertyId,
    ga4PropertyIdValid: ga4PropCheck.valid,
    ga4MeasurementId: effectiveMeasurementId,
    gtmContainerId: GTM_CONTAINER_ID,
    gtmHasGa4: gtmCheck.hasGa4Tag,
    gtmDetectedIds: gtmCheck.detectedMeasurementIds,
    ga4Status,
    ga4Message,
    gscSiteUrl: cfg.gscSiteUrl,
    gscSiteUrlSource: cfg.gscSiteUrlSource,
    gscPermissionLevel,
    gscStatus,
    gscMessage,
    cronSecretConfigured: envDiagnostics.CRON_SECRET,
    appUrlConfigured: envDiagnostics.APP_URL,
    envDiagnostics,
    checkedAtMs: Date.now(),
  };
}

// ============================================================================
// GA4 DATA API: REALTIME & TRAFFIC REPORTS
// ============================================================================
interface Ga4RunReportResponse {
  rows?: Array<{
    dimensionValues?: Array<{ value?: string }>;
    metricValues?: Array<{ value?: string }>;
  }>;
  totals?: Array<{
    metricValues?: Array<{ value?: string }>;
  }>;
}

export async function fetchGa4RealtimeSnapshot(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<Ga4RealtimeSnapshot> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const nowMs = Date.now();
  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth) {
    return {
      status: resolvedAuth.status === 'invalid_credentials' ? 'invalid_credentials' : 'unconfigured',
      message: resolvedAuth.message,
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }

  const propCheck = validateGa4PropertyIdValue(cfg.ga4PropertyId);
  if (!propCheck.valid) {
    return {
      status: propCheck.status === 'unconfigured' ? 'unconfigured' : 'error',
      message: propCheck.message,
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }

  const auth = resolvedAuth.auth;

  try {
    const token = await getAccessTokenForAuth(auth, GA4_SCOPE);
    const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cfg.ga4PropertyId)}:runRealtimeReport`;
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const [totalRes, pagesRes, countriesRes, devicesRes] = await Promise.all([
      fetchWithRetry(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ metrics: [{ name: 'activeUsers' }] }),
      }),
      fetchWithRetry(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dimensions: [{ name: 'unifiedScreenName' }],
          metrics: [{ name: 'activeUsers' }],
          limit: 10,
        }),
      }),
      fetchWithRetry(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dimensions: [{ name: 'country' }],
          metrics: [{ name: 'activeUsers' }],
          limit: 10,
        }),
      }),
      fetchWithRetry(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dimensions: [{ name: 'deviceCategory' }],
          metrics: [{ name: 'activeUsers' }],
          limit: 5,
        }),
      }),
    ]);

    if (!totalRes.ok) {
      const errText = await totalRes.text().catch(() => '');
      const parsed = parseGoogleApiError(totalRes.status, errText);
      const classified = classifyGoogleHttpFailure(totalRes.status, parsed, 'ga4', auth, cfg.ga4PropertyId);
      console.error('[TrendKhabar GA4 Realtime]', totalRes.status, parsed);
      return {
        status: classified.status,
        message: classified.message,
        activeUsers: 0,
        topPages: [],
        topCountries: [],
        devices: [],
        fetchedAtMs: nowMs,
      };
    }

    const totalJson = (await totalRes.json()) as Ga4RunReportResponse;
    const partialFailures: string[] = [];
    if (!pagesRes.ok) partialFailures.push(`pages (${pagesRes.status})`);
    if (!countriesRes.ok) partialFailures.push(`countries (${countriesRes.status})`);
    if (!devicesRes.ok) partialFailures.push(`devices (${devicesRes.status})`);
    if (partialFailures.length > 0) {
      console.warn('[TrendKhabar GA4 Realtime] partial breakdown failure:', partialFailures.join(', '));
    }

    const pagesJson = pagesRes.ok ? ((await pagesRes.json()) as Ga4RunReportResponse) : { rows: [] };
    const countriesJson = countriesRes.ok ? ((await countriesRes.json()) as Ga4RunReportResponse) : { rows: [] };
    const devicesJson = devicesRes.ok ? ((await devicesRes.json()) as Ga4RunReportResponse) : { rows: [] };

    const activeUsers = Number(
      totalJson.rows?.[0]?.metricValues?.[0]?.value ??
      totalJson.totals?.[0]?.metricValues?.[0]?.value ??
      0,
    ) || 0;

    const topPages = (pagesJson.rows || []).map((row) => {
      const title = row.dimensionValues?.[0]?.value || 'Untitled Page';
      return {
        path: title,
        title,
        activeUsers: Number(row.metricValues?.[0]?.value || 0) || 0,
      };
    });

    const topCountries = (countriesJson.rows || []).map((row) => ({
      country: row.dimensionValues?.[0]?.value || 'Unknown',
      activeUsers: Number(row.metricValues?.[0]?.value || 0) || 0,
    }));

    const devices = (devicesJson.rows || []).map((row) => ({
      device: row.dimensionValues?.[0]?.value || 'Unknown',
      activeUsers: Number(row.metricValues?.[0]?.value || 0) || 0,
    }));

    return {
      status: 'ok',
      message:
        partialFailures.length > 0
          ? `Live GA4 Realtime connected (unavailable breakdowns: ${partialFailures.join(', ')}).`
          : 'Live GA4 Realtime connected.',
      activeUsers,
      topPages,
      topCountries,
      devices,
      fetchedAtMs: nowMs,
    };
  } catch (err) {
    const classified = classifyThrownGoogleError(err, 'Unable to fetch GA4 Realtime report.');
    console.error('[TrendKhabar GA4 Realtime]', classified.message);
    return {
      status: classified.status,
      message: classified.message,
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }
}

export async function fetchGa4TrafficSnapshot(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<Ga4TrafficSnapshot> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const nowMs = Date.now();
  const emptyPeriods = {
    today: { views: 0, users: 0, sessions: 0 },
    last7d: { views: 0, users: 0, sessions: 0 },
    last28d: { views: 0, users: 0, sessions: 0 },
  };

  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth) {
    return {
      status: resolvedAuth.status === 'invalid_credentials' ? 'invalid_credentials' : 'unconfigured',
      message: resolvedAuth.message,
      periods: emptyPeriods,
      topArticles: [],
      sources: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  const propCheck = validateGa4PropertyIdValue(cfg.ga4PropertyId);
  if (!propCheck.valid) {
    return {
      status: propCheck.status === 'unconfigured' ? 'unconfigured' : 'error',
      message: propCheck.message,
      periods: emptyPeriods,
      topArticles: [],
      sources: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  const auth = resolvedAuth.auth;

  try {
    const token = await getAccessTokenForAuth(auth, GA4_SCOPE);
    const baseEndpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(cfg.ga4PropertyId)}`;
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const [periodsRes, breakdownRes] = await Promise.all([
      fetchWithRetry(`${baseEndpoint}:batchRunReports`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          requests: [
            {
              dateRanges: [{ startDate: 'today', endDate: 'today' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'sessions' }],
            },
            {
              dateRanges: [{ startDate: '6daysAgo', endDate: 'today' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'sessions' }],
            },
            {
              dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }],
              metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'sessions' }],
            },
          ],
        }),
      }),
      fetchWithRetry(`${baseEndpoint}:batchRunReports`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          requests: [
            {
              dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }],
              dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
              metrics: [
                { name: 'screenPageViews' },
                { name: 'activeUsers' },
                { name: 'userEngagementDuration' },
              ],
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 40,
            },
            {
              dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }],
              dimensions: [{ name: 'sessionSource' }, { name: 'sessionMedium' }],
              metrics: [{ name: 'sessions' }, { name: 'activeUsers' }, { name: 'screenPageViews' }],
              orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
              limit: 12,
            },
            {
              dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }],
              dimensions: [{ name: 'country' }, { name: 'countryId' }],
              metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 25,
            },
            {
              dateRanges: [{ startDate: '27daysAgo', endDate: 'today' }],
              dimensions: [{ name: 'deviceCategory' }],
              metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
              orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
              limit: 10,
            },
          ],
        }),
      }),
    ]);

    if (!periodsRes.ok) {
      const errText = await periodsRes.text().catch(() => '');
      const parsed = parseGoogleApiError(periodsRes.status, errText);
      const classified = classifyGoogleHttpFailure(periodsRes.status, parsed, 'ga4', auth, cfg.ga4PropertyId);
      console.error('[TrendKhabar GA4 Traffic]', periodsRes.status, parsed);
      return {
        status: classified.status,
        message: classified.message,
        periods: emptyPeriods,
        topArticles: [],
        sources: [],
        countries: [],
        devices: [],
        syncedAtMs: nowMs,
      };
    }

    const extractPeriod = (rep?: Ga4RunReportResponse): Ga4PeriodStats => {
      const row = rep?.rows?.[0] || rep?.totals?.[0];
      return {
        views: Number(row?.metricValues?.[0]?.value || 0) || 0,
        users: Number(row?.metricValues?.[1]?.value || 0) || 0,
        sessions: Number(row?.metricValues?.[2]?.value || 0) || 0,
      };
    };

    const periodsJson = (await periodsRes.json()) as { reports?: Ga4RunReportResponse[] };
    const periods = {
      today: extractPeriod(periodsJson.reports?.[0]),
      last7d: extractPeriod(periodsJson.reports?.[1]),
      last28d: extractPeriod(periodsJson.reports?.[2]),
    };

    let breakdownWarning = '';
    let breakdownJson: { reports?: Ga4RunReportResponse[] } = { reports: [] };
    if (breakdownRes.ok) {
      breakdownJson = (await breakdownRes.json()) as { reports?: Ga4RunReportResponse[] };
    } else {
      const bText = await breakdownRes.text().catch(() => '');
      const bErr = parseGoogleApiError(breakdownRes.status, bText);
      breakdownWarning = ` (breakdown tables unavailable: HTTP ${breakdownRes.status} — ${bErr})`;
      console.warn('[TrendKhabar GA4 Traffic] breakdown request failed:', breakdownRes.status, bErr);
    }

    const pagesReport = breakdownJson.reports?.[0];
    const sourcesReport = breakdownJson.reports?.[1];
    const countriesReport = breakdownJson.reports?.[2];
    const devicesReport = breakdownJson.reports?.[3];

    const topArticles = (pagesReport?.rows || [])
      .map((row) => {
        const pagePath = row.dimensionValues?.[0]?.value || '/';
        const pageTitle = row.dimensionValues?.[1]?.value || pagePath;
        const views = Number(row.metricValues?.[0]?.value || 0) || 0;
        const users = Number(row.metricValues?.[1]?.value || 0) || 0;
        const totalEngSec = Number(row.metricValues?.[2]?.value || 0) || 0;
        return {
          path: pagePath,
          title: pageTitle,
          views,
          users,
          avgEngagementSeconds: users > 0 ? Math.round(totalEngSec / users) : 0,
        };
      })
      .filter((item) => !item.path.startsWith('/admin'));

    const sources = (sourcesReport?.rows || []).map((row) => {
      const src = row.dimensionValues?.[0]?.value || '(direct)';
      const med = row.dimensionValues?.[1]?.value || '(none)';
      const label = med && med !== '(none)' ? `${src} / ${med}` : src;
      return {
        source: label,
        sessions: Number(row.metricValues?.[0]?.value || 0) || 0,
        users: Number(row.metricValues?.[1]?.value || 0) || 0,
        views: Number(row.metricValues?.[2]?.value || 0) || 0,
      };
    });

    const countries = (countriesReport?.rows || []).map((row) => {
      const country = row.dimensionValues?.[0]?.value || 'Unknown';
      const rawCode = (row.dimensionValues?.[1]?.value || 'XX').toUpperCase();
      return {
        country,
        countryCode: rawCode.length === 2 && rawCode !== '(N' ? rawCode : 'XX',
        users: Number(row.metricValues?.[0]?.value || 0) || 0,
        views: Number(row.metricValues?.[1]?.value || 0) || 0,
      };
    });

    const devices = (devicesReport?.rows || []).map((row) => ({
      device: row.dimensionValues?.[0]?.value || 'desktop',
      users: Number(row.metricValues?.[0]?.value || 0) || 0,
      views: Number(row.metricValues?.[1]?.value || 0) || 0,
    }));

    return {
      status: 'ok',
      message: `GA4 traffic data synced${breakdownWarning}.`,
      periods,
      topArticles,
      sources,
      countries,
      devices,
      syncedAtMs: nowMs,
    };
  } catch (err) {
    const classified = classifyThrownGoogleError(err, 'Unable to fetch GA4 traffic data.');
    console.error('[TrendKhabar GA4 Traffic]', classified.message);
    return {
      status: classified.status,
      message: classified.message,
      periods: emptyPeriods,
      topArticles: [],
      sources: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }
}

// ============================================================================
// GOOGLE SEARCH CONSOLE: SITEMAPS SUBMIT, STATUS, SEARCH ANALYTICS, URL INSPECTION
// ============================================================================
function formatUtcYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const lastSitemapSubmitByKey = new Map<string, { atMs: number; signature?: string; entry: SitemapSubmissionLogEntry }>();

export async function submitSitemapsToGsc(
  baseUrl: string,
  trigger: string,
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
  options?: {
    dedupeWindowMs?: number;
    force?: boolean;
    contentSignature?: string;
    nowMs?: number;
  },
): Promise<SitemapSubmissionLogEntry> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const origin = (baseUrl || CANONICAL_ORIGIN).replace(/\/+$/, '');
  const feedUrls = [`${origin}/sitemap.xml`, `${origin}/news-sitemap.xml`];
  const timestampMs = options?.nowMs ?? Date.now();

  const dedupeWindowMs = Math.max(0, options?.dedupeWindowMs ?? 0);
  const dedupeKey = `${cfg.gscSiteUrl}|${origin}`;
  if (!options?.force && dedupeWindowMs > 0) {
    const prev = lastSitemapSubmitByKey.get(dedupeKey);
    const sameSignature =
      options?.contentSignature !== undefined &&
      prev?.signature !== undefined &&
      prev.signature === options.contentSignature;
    if (
      prev &&
      timestampMs - prev.atMs < dedupeWindowMs &&
      (options?.contentSignature === undefined || sameSignature) &&
      prev.entry.sitemaps.every((s) => s.ok)
    ) {
      return {
        timestampMs,
        trigger,
        skippedDuplicate: true,
        sitemaps: feedUrls.map((url) => ({
          url,
          ok: true,
          statusCode: 204,
        })),
      };
    }
  }

  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth || !cfg.gscSiteUrl) {
    const reason = !resolvedAuth.auth
      ? resolvedAuth.message
      : 'GSC_SITE_URL not configured.';
    console.warn(`[TrendKhabar GSC Sitemap Submit] Skipped (${trigger}): ${reason}`);
    return {
      timestampMs,
      trigger,
      sitemaps: feedUrls.map((url) => ({ url, ok: false, statusCode: 0, error: reason, retryable: false })),
    };
  }

  const auth = resolvedAuth.auth;
  let token: string;
  try {
    token = await getAccessTokenForAuth(auth, GSC_SCOPE);
  } catch (err) {
    const statusCode = err instanceof GoogleOAuthError ? err.statusCode : 0;
    const isUnavailable = !(err instanceof GoogleOAuthError) || err.kind === 'api_unavailable';
    const rawMsg = err instanceof Error ? err.message : 'Google token exchange failed.';
    const authLabel = auth.mode === 'oauth' ? 'Google OAuth' : 'Google Service Account';
    const reason = isUnavailable
      ? `${authLabel} temporarily unavailable: ${rawMsg}`
      : `${authLabel} authentication failed: ${rawMsg}`;
    console.error(`[TrendKhabar GSC Sitemap Submit] Auth failed (${trigger}): ${reason}`);
    return {
      timestampMs,
      trigger,
      sitemaps: feedUrls.map((url) => ({
        url,
        ok: false,
        statusCode,
        error: reason,
        retryable: isUnavailable,
      })),
    };
  }

  const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);

  const results = await Promise.all(
    feedUrls.map(async (feedUrl) => {
      try {
        const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${siteEncoded}/sitemaps/${encodeURIComponent(feedUrl)}`;
        const res = await fetchWithRetry(endpoint, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          console.log(`[TrendKhabar GSC Sitemap Submit] OK (${trigger}): ${feedUrl}`);
          return { url: feedUrl, ok: true, statusCode: res.status };
        }
        const body = await res.text().catch(() => '');
        const parsedMsg = parseGoogleApiError(res.status, body);
        const retryable = res.status === 429 || res.status >= 500;
        const msg =
          res.status === 401
            ? `Authentication error (HTTP 401): ${parsedMsg}`
            : res.status === 403
              ? `Permission denied (HTTP 403): ${parsedMsg}`
              : res.status === 404
                ? `Search Console property or sitemap not found (HTTP 404): ${parsedMsg}`
                : res.status === 429
                  ? `Quota or rate limit exceeded (HTTP 429): ${parsedMsg}`
                  : res.status >= 500
                    ? `Temporary Search Console API error (HTTP ${res.status}): ${parsedMsg}`
                    : parsedMsg;
        console.error(`[TrendKhabar GSC Sitemap Submit] Error ${res.status} (${trigger}) for ${feedUrl}: ${msg}`);
        return { url: feedUrl, ok: false, statusCode: res.status, error: msg, retryable };
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Network error submitting sitemap.';
        const msg = `Network error submitting sitemap: ${rawMsg}`;
        console.error(`[TrendKhabar GSC Sitemap Submit] Exception (${trigger}) for ${feedUrl}: ${msg}`);
        return { url: feedUrl, ok: false, statusCode: 0, error: msg, retryable: true };
      }
    }),
  );

  const outEntry: SitemapSubmissionLogEntry = { timestampMs, trigger, sitemaps: results };
  if (results.every((s) => s.ok)) {
    lastSitemapSubmitByKey.set(dedupeKey, {
      atMs: timestampMs,
      signature: options?.contentSignature,
      entry: outEntry,
    });
  }
  return outEntry;
}

interface GscQueryRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export async function fetchGscSearchAnalyticsSnapshot(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<GscSearchAnalyticsSnapshot> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const nowMs = Date.now();
  const emptyTotals = { clicks: 0, impressions: 0, ctr: 0, position: 0 };

  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth || !cfg.gscSiteUrl) {
    return {
      status: !resolvedAuth.auth && resolvedAuth.status === 'invalid_credentials' ? 'invalid_credentials' : 'unconfigured',
      message: !resolvedAuth.auth ? resolvedAuth.message : 'GSC_SITE_URL not set.',
      totals: emptyTotals,
      daily: [],
      topQueries: [],
      topPages: [],
      queryPageRows: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  const auth = resolvedAuth.auth;

  try {
    const token = await getAccessTokenForAuth(auth, GSC_SCOPE);
    const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);
    const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${siteEncoded}/searchAnalytics/query`;
    const endDate = formatUtcYmd(nowMs - 24 * 60 * 60 * 1000);
    const startDate = formatUtcYmd(nowMs - 28 * 24 * 60 * 60 * 1000);
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const runQuery = (dimensions: string[], rowLimit: number) =>
      fetchWithRetry(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          startDate,
          endDate,
          dimensions,
          rowLimit,
          dataState: 'all',
        }),
      });

    const [dailyRes, queryRes, pageRes, queryPageRes, countryRes, deviceRes] = await Promise.all([
      runQuery(['date'], 35),
      runQuery(['query'], 40),
      runQuery(['page'], 80),
      runQuery(['query', 'page', 'country'], 500),
      runQuery(['country'], 30),
      runQuery(['device'], 10),
    ]);

    if (!dailyRes.ok) {
      const body = await dailyRes.text().catch(() => '');
      const parsed = parseGoogleApiError(dailyRes.status, body);
      const classified = classifyGoogleHttpFailure(dailyRes.status, parsed, 'gsc', auth, cfg.gscSiteUrl);
      console.error('[TrendKhabar GSC Search Analytics]', dailyRes.status, parsed);
      return {
        status: classified.status,
        message: classified.message,
        totals: emptyTotals,
        daily: [],
        topQueries: [],
        topPages: [],
        queryPageRows: [],
        countries: [],
        devices: [],
        syncedAtMs: nowMs,
      };
    }

    const partialFailures: string[] = [];
    if (!queryRes.ok) partialFailures.push(`queries (${queryRes.status})`);
    if (!pageRes.ok) partialFailures.push(`pages (${pageRes.status})`);
    if (!queryPageRes.ok) partialFailures.push(`query × page × country (${queryPageRes.status})`);
    if (!countryRes.ok) partialFailures.push(`countries (${countryRes.status})`);
    if (!deviceRes.ok) partialFailures.push(`devices (${deviceRes.status})`);
    if (partialFailures.length > 0) {
      console.warn('[TrendKhabar GSC Search Analytics] partial breakdown failure:', partialFailures.join(', '));
    }

    const dailyRows = ((await dailyRes.json()) as { rows?: GscQueryRow[] }).rows || [];
    const queryRows = queryRes.ok ? (((await queryRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
    const pageRows = pageRes.ok ? (((await pageRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
    const queryPageRowsRaw = queryPageRes.ok ? (((await queryPageRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
    const countryRows = countryRes.ok ? (((await countryRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
    const deviceRows = deviceRes.ok ? (((await deviceRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];

    const daily = dailyRows.map((r) => ({
      date: r.keys?.[0] || '',
      clicks: Math.round(r.clicks || 0),
      impressions: Math.round(r.impressions || 0),
      ctr: Number(((r.ctr || 0) * 100).toFixed(2)),
      position: Number((r.position || 0).toFixed(1)),
    }));

    const totalClicks = daily.reduce((s, d) => s + d.clicks, 0);
    const totalImpressions = daily.reduce((s, d) => s + d.impressions, 0);
    const weightedPosSum = daily.reduce((s, d) => s + d.position * d.impressions, 0);

    const totals = {
      clicks: totalClicks,
      impressions: totalImpressions,
      ctr: totalImpressions > 0 ? Number(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0,
      position: totalImpressions > 0 ? Number((weightedPosSum / totalImpressions).toFixed(1)) : 0,
    };

    const topQueries = queryRows.map((r) => ({
      query: r.keys?.[0] || '',
      clicks: Math.round(r.clicks || 0),
      impressions: Math.round(r.impressions || 0),
      ctr: Number(((r.ctr || 0) * 100).toFixed(2)),
      position: Number((r.position || 0).toFixed(1)),
    }));

    const topPages = pageRows.map((r) => {
      const pageUrl = r.keys?.[0] || '';
      let pathOnly = pageUrl;
      try {
        pathOnly = new URL(pageUrl).pathname;
      } catch {
        // Keep raw
      }
      return {
        page: pageUrl,
        path: pathOnly,
        clicks: Math.round(r.clicks || 0),
        impressions: Math.round(r.impressions || 0),
        ctr: Number(((r.ctr || 0) * 100).toFixed(2)),
        position: Number((r.position || 0).toFixed(1)),
      };
    });

    const queryPageRows = queryPageRowsRaw.map((r) => {
      const pageUrl = r.keys?.[1] || '';
      let pathOnly = pageUrl;
      try {
        pathOnly = new URL(pageUrl).pathname;
      } catch {
        // Keep the original value if Google returns a non-absolute URL.
      }
      return {
        query: r.keys?.[0] || '',
        page: pageUrl,
        path: pathOnly,
        country: (r.keys?.[2] || 'unknown').toUpperCase(),
        clicks: Math.round(r.clicks || 0),
        impressions: Math.round(r.impressions || 0),
        ctr: Number(((r.ctr || 0) * 100).toFixed(2)),
        position: Number((r.position || 0).toFixed(1)),
      };
    }).sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);

    const countries = countryRows.map((r) => ({
      country: (r.keys?.[0] || 'unknown').toUpperCase(),
      clicks: Math.round(r.clicks || 0),
      impressions: Math.round(r.impressions || 0),
    }));

    const devices = deviceRows.map((r) => ({
      device: r.keys?.[0] || 'DESKTOP',
      clicks: Math.round(r.clicks || 0),
      impressions: Math.round(r.impressions || 0),
    }));

    return {
      status: 'ok',
      message:
        partialFailures.length > 0
          ? `Search Console analytics synced (unavailable breakdowns: ${partialFailures.join(', ')}).`
          : 'Search Console analytics synced.',
      totals,
      daily,
      topQueries,
      topPages,
      queryPageRows,
      countries,
      devices,
      syncedAtMs: nowMs,
    };
  } catch (err) {
    const classified = classifyThrownGoogleError(err, 'Unable to fetch Search Console analytics.');
    console.error('[TrendKhabar GSC Search Analytics]', classified.message);
    return {
      status: classified.status,
      message: classified.message,
      totals: emptyTotals,
      daily: [],
      topQueries: [],
      topPages: [],
      queryPageRows: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }
}

export async function fetchGscSitemapsStatus(
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<{ status: GscSearchAnalyticsSnapshot['status']; message: string; items: GscSitemapInfo[]; syncedAtMs: number }> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const nowMs = Date.now();
  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth || !cfg.gscSiteUrl) {
    return {
      status: !resolvedAuth.auth && resolvedAuth.status === 'invalid_credentials' ? 'invalid_credentials' : 'unconfigured',
      message: !resolvedAuth.auth ? resolvedAuth.message : 'Search Console credentials not configured.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

  const auth = resolvedAuth.auth;

  try {
    const token = await getAccessTokenForAuth(auth, GSC_SCOPE);
    const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);
    const res = await fetchWithRetry(
      `https://www.googleapis.com/webmasters/v3/sites/${siteEncoded}/sitemaps`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const parsed = parseGoogleApiError(res.status, body);
      const classified = classifyGoogleHttpFailure(res.status, parsed, 'gsc', auth, cfg.gscSiteUrl);
      console.error('[TrendKhabar GSC Sitemaps]', res.status, parsed);
      return {
        status: classified.status,
        message: classified.message,
        items: [],
        syncedAtMs: nowMs,
      };
    }

    const payload = (await res.json()) as {
      sitemap?: Array<{
        path?: string;
        lastSubmitted?: string;
        lastDownloaded?: string;
        isPending?: boolean;
        isSitemapsIndex?: boolean;
        warnings?: string;
        errors?: string;
        contents?: Array<{ type?: string; submitted?: string; indexed?: string }>;
      }>;
    };

    const items: GscSitemapInfo[] = (payload.sitemap || []).map((sm) => {
      const contents = sm.contents || [];
      const submittedCount = contents.reduce((sum, c) => sum + (Number(c.submitted || 0) || 0), 0);
      const indexedCount = contents.reduce((sum, c) => sum + (Number(c.indexed || 0) || 0), 0);
      return {
        path: sm.path || '',
        lastSubmitted: sm.lastSubmitted || null,
        lastDownloaded: sm.lastDownloaded || null,
        isPending: Boolean(sm.isPending),
        isSitemapsIndex: Boolean(sm.isSitemapsIndex),
        warnings: Number(sm.warnings || 0) || 0,
        errors: Number(sm.errors || 0) || 0,
        submittedCount,
        indexedCount,
      };
    });

    return {
      status: 'ok',
      message: `${items.length} sitemap(s) tracked in Search Console.`,
      items,
      syncedAtMs: nowMs,
    };
  } catch (err) {
    const classified = classifyThrownGoogleError(err, 'Unable to fetch sitemaps status.');
    console.error('[TrendKhabar GSC Sitemaps]', classified.message);
    return { status: classified.status, message: classified.message, items: [], syncedAtMs: nowMs };
  }
}

function classifyInspectionResult(
  verdict: string,
  coverageState: string,
  pageFetchState: string,
  robotsTxtState: string,
): { status: ArticleIndexingStatusKind; issueSummary: string } {
  const cov = coverageState.toLowerCase();
  const v = verdict.toUpperCase();
  const fetchLow = pageFetchState.toLowerCase();
  const robotsLow = robotsTxtState.toLowerCase();

  if (robotsLow === 'disallowed') {
    return { status: 'errors', issueSummary: 'Blocked by robots.txt' };
  }
  if (fetchLow && fetchLow !== 'successful' && fetchLow !== 'page_fetch_state_unspecified') {
    return { status: 'errors', issueSummary: `Fetch issue: ${pageFetchState}` };
  }
  if (v === 'PASS' || (cov.includes('indexed') && !cov.includes('not indexed'))) {
    return { status: 'indexed', issueSummary: '' };
  }
  if (cov.includes('crawled') && cov.includes('not indexed')) {
    return { status: 'crawled-not-indexed', issueSummary: coverageState };
  }
  if (cov.includes('discovered') && cov.includes('not indexed')) {
    return { status: 'discovered-not-indexed', issueSummary: coverageState };
  }
  if (v === 'FAIL' || cov.includes('error') || cov.includes('404') || cov.includes('redirect')) {
    return { status: 'errors', issueSummary: coverageState || verdict || 'Indexing error' };
  }
  return { status: 'pending', issueSummary: coverageState || 'Awaiting Google crawl' };
}

export function mapInspectionToDisplayStatus(
  status: ArticleIndexingStatusKind,
  options?: {
    verdict?: string;
    coverageState?: string;
    robotsTxtState?: string;
    pageFetchState?: string;
    inMainSitemap?: boolean;
  },
): ArticleSeoStatusLabel {
  const cov = (options?.coverageState || '').toLowerCase();
  const robotsLow = (options?.robotsTxtState || '').toLowerCase();
  const fetchLow = (options?.pageFetchState || '').toLowerCase();

  if (status === 'indexed') return 'Indexed';
  if (status === 'discovered-not-indexed') return 'Google Discovered';
  if (status === 'crawled-not-indexed') return 'Not Indexed';
  if (status === 'errors') {
    if (
      robotsLow === 'disallowed' ||
      cov.includes('robots') ||
      (fetchLow && fetchLow !== 'successful' && fetchLow !== 'page_fetch_state_unspecified') ||
      cov.includes('crawl') ||
      cov.includes('404') ||
      cov.includes('5xx') ||
      cov.includes('redirect')
    ) {
      return 'Crawling Issue';
    }
    if (cov.includes('canonical') || cov.includes('noindex')) {
      return 'Technical SEO Issue';
    }
    if (options?.verdict === 'ERROR') {
      return 'Not Yet Verified';
    }
    return 'Technical SEO Issue';
  }
  // Never assume sitemap submission equals indexing
  if (cov.includes('unknown') || !options?.coverageState) {
    return 'Not Yet Verified';
  }
  return 'Unknown';
}

export async function inspectRecentArticlesInGsc(
  articles: Array<{ slug: string; title: string; publishedAtMs: number }>,
  baseUrl: string,
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
  options?: {
    existingItems?: ArticleInspectionItem[];
    force?: boolean;
    cooldownMs?: number;
    sitemapSlugs?: Set<string>;
    newsSitemapSlugs?: Set<string>;
  },
): Promise<{ status: GscSearchAnalyticsSnapshot['status']; message: string; items: ArticleInspectionItem[]; syncedAtMs: number }> {
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv, settingsFallback);
  const nowMs = Date.now();

  const resolvedAuth = await resolveGoogleAuth(cfg);
  if (!resolvedAuth.auth || !cfg.gscSiteUrl) {
    return {
      status: !resolvedAuth.auth && resolvedAuth.status === 'invalid_credentials' ? 'invalid_credentials' : 'unconfigured',
      message: !resolvedAuth.auth ? resolvedAuth.message : 'Search Console credentials not configured.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

  const auth = resolvedAuth.auth;

  const thirtyDaysAgoMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const recentArticles = [...articles]
    .filter((a) => a.publishedAtMs >= thirtyDaysAgoMs)
    .sort((a, b) => b.publishedAtMs - a.publishedAtMs)
    .slice(0, 35);

  if (recentArticles.length === 0) {
    return {
      status: 'ok',
      message: 'No articles published in the last 30 days to inspect.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

  const cooldownMs = Math.max(0, options?.cooldownMs ?? 0);
  const existingBySlug = new Map<string, ArticleInspectionItem>();
  for (const item of options?.existingItems || []) {
    if (item?.slug) existingBySlug.set(item.slug, item);
  }

  const preservedFreshItems: ArticleInspectionItem[] = [];
  const articlesToInspect: Array<{ slug: string; title: string; publishedAtMs: number }> = [];
  for (const art of recentArticles) {
    const prev = existingBySlug.get(art.slug);
    if (
      !options?.force &&
      cooldownMs > 0 &&
      prev &&
      prev.inspectedAtMs > 0 &&
      nowMs - prev.inspectedAtMs < cooldownMs &&
      prev.verdict !== 'ERROR'
    ) {
      const inMain = options?.sitemapSlugs ? options.sitemapSlugs.has(art.slug) : prev.inMainSitemap;
      const inNews = options?.newsSitemapSlugs ? options.newsSitemapSlugs.has(art.slug) : prev.inNewsSitemap;
      preservedFreshItems.push({
        ...prev,
        title: art.title || prev.title,
        inMainSitemap: inMain,
        inNewsSitemap: inNews,
        displayStatus: prev.displayStatus || mapInspectionToDisplayStatus(prev.status, prev),
      });
    } else {
      articlesToInspect.push(art);
    }
  }

  if (articlesToInspect.length === 0 && preservedFreshItems.length > 0) {
    return {
      status: 'ok',
      message: `Reused cached Search Console inspections for ${preservedFreshItems.length} recent article(s) within cooldown window.`,
      items: preservedFreshItems,
      syncedAtMs: nowMs,
    };
  }

  const origin = (baseUrl || CANONICAL_ORIGIN).replace(/\/+$/, '');
  const inspectOrigin = cfg.gscSiteUrl.startsWith('http')
    ? cfg.gscSiteUrl.replace(/\/+$/, '')
    : origin;

  try {
    const token = await getAccessTokenForAuth(auth, GSC_SCOPE);
    const results: ArticleInspectionItem[] = [];
    const fatalAuthErrors: Array<{ status: 'invalid_credentials' | 'permission_denied'; message: string }> = [];
    let apiUnavailableCount = 0;
    let lastApiUnavailableMessage = '';
    let notFoundCount = 0;
    let lastNotFoundMessage = '';
    let otherErrorCount = 0;
    let lastOtherErrorMessage = '';

    const batchSize = 3;
    const inspectList = articlesToInspect;
    for (let i = 0; i < inspectList.length; i += batchSize) {
      const batch = inspectList.slice(i, i + batchSize);
      const batchOut = await Promise.all(
        batch.map(async (art) => {
          const inspectionUrl = `${inspectOrigin}/post/${encodeURIComponent(art.slug)}`;
          const inMainSitemap = options?.sitemapSlugs ? options.sitemapSlugs.has(art.slug) : true;
          const inNewsSitemap = options?.newsSitemapSlugs
            ? options.newsSitemapSlugs.has(art.slug)
            : art.publishedAtMs >= nowMs - 48 * 60 * 60 * 1000;
          try {
            const res = await fetchWithRetry(
              'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  inspectionUrl,
                  siteUrl: cfg.gscSiteUrl,
                  languageCode: 'en-US',
                }),
              },
              { timeoutMs: 8_000, maxRetries: 2 },
            );

            if (!res.ok) {
              const errBody = await res.text().catch(() => '');
              const parsedErr = parseGoogleApiError(res.status, errBody);
              const classified = classifyGoogleHttpFailure(res.status, parsedErr, 'gsc', auth, cfg.gscSiteUrl);
              if (classified.status === 'invalid_credentials' || classified.status === 'permission_denied') {
                fatalAuthErrors.push({ status: classified.status, message: classified.message });
              } else if (res.status === 404) {
                notFoundCount += 1;
                lastNotFoundMessage = classified.message;
              } else if (classified.status === 'api_unavailable') {
                apiUnavailableCount += 1;
                lastApiUnavailableMessage = classified.message;
              } else {
                otherErrorCount += 1;
                lastOtherErrorMessage = classified.message;
              }
              console.error(`[TrendKhabar URL Inspection] ${res.status} for ${inspectionUrl}: ${parsedErr}`);
              return {
                slug: art.slug,
                url: inspectionUrl,
                title: art.title,
                publishedAtMs: art.publishedAtMs,
                status: 'errors' as const,
                displayStatus: 'Not Yet Verified' as const,
                inMainSitemap,
                inNewsSitemap,
                verdict: 'ERROR',
                coverageState: `HTTP ${res.status}`,
                lastCrawlTime: null,
                robotsTxtState: '',
                pageFetchState: '',
                indexingState: '',
                googleCanonical: '',
                issueSummary: classified.message,
                inspectedAtMs: Date.now(),
              };
            }

            const json = (await res.json()) as {
              inspectionResult?: {
                indexStatusResult?: {
                  verdict?: string;
                  coverageState?: string;
                  robotsTxtState?: string;
                  indexingState?: string;
                  lastCrawlTime?: string;
                  pageFetchState?: string;
                  googleCanonical?: string;
                };
              };
            };
            const idx = json.inspectionResult?.indexStatusResult || {};
            const verdict = idx.verdict || 'NEUTRAL';
            const coverageState = idx.coverageState || 'Unknown';
            const pageFetchState = idx.pageFetchState || '';
            const robotsTxtState = idx.robotsTxtState || '';
            const classified = classifyInspectionResult(
              verdict,
              coverageState,
              pageFetchState,
              robotsTxtState,
            );
            const displayStatus = mapInspectionToDisplayStatus(classified.status, {
              verdict,
              coverageState,
              robotsTxtState,
              pageFetchState,
              inMainSitemap,
            });

            return {
              slug: art.slug,
              url: inspectionUrl,
              title: art.title,
              publishedAtMs: art.publishedAtMs,
              status: classified.status,
              displayStatus,
              inMainSitemap,
              inNewsSitemap,
              verdict,
              coverageState,
              lastCrawlTime: idx.lastCrawlTime || null,
              robotsTxtState,
              pageFetchState,
              indexingState: idx.indexingState || '',
              googleCanonical: idx.googleCanonical || '',
              issueSummary: classified.issueSummary,
              inspectedAtMs: Date.now(),
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Inspection request failed.';
            apiUnavailableCount += 1;
            lastApiUnavailableMessage = msg;
            console.error(`[TrendKhabar URL Inspection] Exception for ${inspectionUrl}: ${msg}`);
            return {
              slug: art.slug,
              url: inspectionUrl,
              title: art.title,
              publishedAtMs: art.publishedAtMs,
              status: 'errors' as const,
              displayStatus: 'Not Yet Verified' as const,
              inMainSitemap,
              inNewsSitemap,
              verdict: 'ERROR',
              coverageState: 'Request Failed',
              lastCrawlTime: null,
              robotsTxtState: '',
              pageFetchState: '',
              indexingState: '',
              googleCanonical: '',
              issueSummary: msg,
              inspectedAtMs: Date.now(),
            };
          }
        }),
      );
      results.push(...batchOut);
      if (fatalAuthErrors.length > 0) break;
      if (i + batchSize < inspectList.length) {
        await sleep(120);
      }
    }

    if (fatalAuthErrors.length > 0) {
      const firstFatalAuth = fatalAuthErrors[0];
      return {
        status: firstFatalAuth.status,
        message: firstFatalAuth.message,
        items: [],
        syncedAtMs: Date.now(),
      };
    }

    const mergedResults = [...results, ...preservedFreshItems].sort((a, b) => b.publishedAtMs - a.publishedAtMs);
    const failedCount = notFoundCount + apiUnavailableCount + otherErrorCount;
    const succeededCount = results.length - failedCount;
    if (results.length > 0 && succeededCount === 0 && preservedFreshItems.length === 0) {
      const isApiUnavailable = apiUnavailableCount > 0 && notFoundCount === 0;
      return {
        status: isApiUnavailable ? 'api_unavailable' : 'error',
        message:
          (isApiUnavailable ? lastApiUnavailableMessage : lastNotFoundMessage) ||
          lastApiUnavailableMessage ||
          lastNotFoundMessage ||
          lastOtherErrorMessage ||
          'URL Inspection failed for all recent articles.',
        items: mergedResults,
        syncedAtMs: Date.now(),
      };
    }

    return {
      status: 'ok',
      message:
        failedCount > 0
          ? `Inspected ${succeededCount} of ${results.length} recent article(s) (last 30 days; ${failedCount} unavailable or failed).`
          : `Inspected ${results.length} article(s) (${preservedFreshItems.length} cached in cooldown).`,
      items: mergedResults,
      syncedAtMs: Date.now(),
    };
  } catch (err) {
    const classified = classifyThrownGoogleError(err, 'URL Inspection batch failed.');
    console.error('[TrendKhabar URL Inspection Batch]', classified.message);
    return {
      status: classified.status,
      message: classified.message,
      items: [],
      syncedAtMs: Date.now(),
    };
  }
}

// ============================================================================
// FIRESTORE `seo_reports` CACHE STORAGE (REST + TYPED VALUE ENCODING)
// ============================================================================
type FirestoreVal =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreVal[] } }
  | { mapValue: { fields?: Record<string, FirestoreVal> } };

function toFirestoreVal(value: unknown): FirestoreVal {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { integerValue: '0' };
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => toFirestoreVal(item)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreVal> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreVal(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function fromFirestoreVal(val: FirestoreVal | undefined): unknown {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((item) => fromFirestoreVal(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreVal(v);
    }
    return out;
  }
  return null;
}

function getFirestoreDocEndpoint(reportId: string): { commitUrl: string; docUrl: string; docName: string } {
  const projectId = firebaseConfig.projectId || '';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey || '';
  const keyParam = apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
  return {
    commitUrl: `${base}:commit${keyParam}`,
    docUrl: `${base}/seo_reports/${encodeURIComponent(reportId)}${keyParam}`,
    docName: `projects/${projectId}/databases/${databaseId}/documents/seo_reports/${reportId}`,
  };
}

let cachedMemoryReport: SeoDashboardReport | null = null;
const cachedSubmissionLogs: SitemapSubmissionLogEntry[] = [];

export function getInMemorySeoReport(): SeoDashboardReport | null {
  return cachedMemoryReport;
}

export function getInMemorySubmissionLogs(): SitemapSubmissionLogEntry[] {
  return [...cachedSubmissionLogs];
}

export function recordInMemorySubmissionLog(entry: SitemapSubmissionLogEntry) {
  cachedSubmissionLogs.unshift(entry);
  if (cachedSubmissionLogs.length > 20) cachedSubmissionLogs.length = 20;
  if (cachedMemoryReport) {
    cachedMemoryReport = {
      ...cachedMemoryReport,
      sitemaps: {
        ...cachedMemoryReport.sitemaps,
        recentSubmissions: [...cachedSubmissionLogs],
      },
    };
  }
}

interface FirestoreAuthOptions {
  adminBearerHeader?: string;
  /**
   * Set only after verifyAuthorizedFirebaseAdminBearer() succeeds at the
   * calling route. Unverified headers (including CRON_SECRET) are never
   * forwarded to the Firestore REST API.
   */
  adminBearerIsVerified?: boolean;
  env?: RuntimeEnvBindingMap | RuntimeEnvMap;
}

async function resolveFirestoreWriteAuth(
  adminBearerHeader?: string,
  adminBearerIsVerified = false,
  env?: RuntimeEnvBindingMap | RuntimeEnvMap,
): Promise<string | null> {
  const verifiedFirebaseIdToken =
    adminBearerIsVerified && adminBearerHeader?.startsWith('Bearer ')
      ? adminBearerHeader.slice(7).trim()
      : '';
  if (verifiedFirebaseIdToken) {
    return verifiedFirebaseIdToken;
  }
  const resolvedEnv = await resolveRuntimeEnvMap(env);
  const cfg = resolveGoogleEnvConfig(resolvedEnv);
  if (!cfg.serviceAccountRaw) return null;
  try {
    const sa = parseServiceAccountJson(cfg.serviceAccountRaw);
    return await getGoogleAccessToken(sa, DATASTORE_SCOPE);
  } catch {
    return null;
  }
}

export async function writeSeoReportDocToFirestore(
  reportId: 'summary' | 'traffic' | 'search' | 'indexing' | 'sitemaps' | 'submission-log',
  input: {
    status: 'ok' | 'partial' | 'unconfigured' | 'error';
    syncedAtMs: number;
    dateRange: string;
    message: string;
    data: Record<string, unknown>;
  },
  options?: FirestoreAuthOptions,
): Promise<boolean> {
  const bearer = await resolveFirestoreWriteAuth(options?.adminBearerHeader, options?.adminBearerIsVerified, options?.env);
  if (!bearer) return false;
  const { commitUrl, docName } = getFirestoreDocEndpoint(reportId);
  try {
    const res = await fetchWithRetry(commitUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
        Referer: PUBLIC_SITE_REFERER,
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docName,
              fields: {
                reportType: { stringValue: reportId },
                status: { stringValue: input.status },
                syncedAtMs: { integerValue: String(Math.max(0, Math.floor(input.syncedAtMs))) },
                dateRange: { stringValue: input.dateRange.slice(0, 40) },
                message: { stringValue: input.message.slice(0, 600) },
                data: toFirestoreVal(input.data),
              },
            },
            updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          },
        ],
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.warn(`[TrendKhabar seo_reports write ${reportId}] skipped (${res.status}): ${txt.slice(0, 180)}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[TrendKhabar seo_reports write ${reportId}] exception:`, err instanceof Error ? err.message : err);
    return false;
  }
}

export async function readSeoReportDocFromFirestore(
  reportId: 'summary' | 'traffic' | 'search' | 'indexing' | 'sitemaps' | 'submission-log',
  options?: FirestoreAuthOptions,
): Promise<Record<string, unknown> | null> {
  const bearer = await resolveFirestoreWriteAuth(options?.adminBearerHeader, options?.adminBearerIsVerified, options?.env);
  if (!bearer) return null;
  const { docUrl } = getFirestoreDocEndpoint(reportId);
  try {
    const res = await fetchWithRetry(docUrl, {
      headers: {
        Authorization: `Bearer ${bearer}`,
        Referer: PUBLIC_SITE_REFERER,
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { fields?: Record<string, FirestoreVal> };
    if (!json.fields?.data) return null;
    return fromFirestoreVal(json.fields.data) as Record<string, unknown>;
  } catch {
    return null;
  }
}

let cachedWorkflowTelemetry: SeoWorkflowTelemetry = {
  sitemapHealth: null,
  recentEvents: [],
  retryQueue: [],
  technicalIssues: [],
  alerts: [],
  lastCronRunMs: 0,
  lastGscSyncMs: 0,
  lastCleanupAtMs: 0,
  purgedRecordsCount: 0,
};

export function resetSeoWorkflowStateForTesting(): void {
  cachedMemoryReport = null;
  cachedSubmissionLogs.length = 0;
  lastSitemapSubmitByKey.clear();
  cachedWorkflowTelemetry = {
    sitemapHealth: null,
    recentEvents: [],
    retryQueue: [],
    technicalIssues: [],
    alerts: [],
    lastCronRunMs: 0,
    lastGscSyncMs: 0,
    lastCleanupAtMs: 0,
    purgedRecordsCount: 0,
  };
}

export function getInMemoryWorkflowTelemetry(): SeoWorkflowTelemetry {
  return {
    ...cachedWorkflowTelemetry,
    recentEvents: [...cachedWorkflowTelemetry.recentEvents],
    retryQueue: [...cachedWorkflowTelemetry.retryQueue],
    technicalIssues: [...cachedWorkflowTelemetry.technicalIssues],
    alerts: [...cachedWorkflowTelemetry.alerts],
  };
}

function coerceWorkflowTelemetry(raw: unknown): SeoWorkflowTelemetry | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Partial<SeoWorkflowTelemetry>;
  return {
    sitemapHealth: w.sitemapHealth && typeof w.sitemapHealth === 'object' ? (w.sitemapHealth as SitemapHealthReport) : null,
    recentEvents: Array.isArray(w.recentEvents) ? (w.recentEvents as PublishingWorkflowEvent[]) : [],
    retryQueue: Array.isArray(w.retryQueue) ? (w.retryQueue as SeoRetryTask[]) : [],
    technicalIssues: Array.isArray(w.technicalIssues) ? (w.technicalIssues as TechnicalSeoIssueItem[]) : [],
    alerts: Array.isArray(w.alerts) ? (w.alerts as SeoFailureAlert[]) : [],
    lastCronRunMs: typeof w.lastCronRunMs === 'number' ? w.lastCronRunMs : 0,
    lastGscSyncMs: typeof w.lastGscSyncMs === 'number' ? w.lastGscSyncMs : 0,
    lastCleanupAtMs: typeof w.lastCleanupAtMs === 'number' ? w.lastCleanupAtMs : 0,
    purgedRecordsCount: typeof w.purgedRecordsCount === 'number' ? w.purgedRecordsCount : 0,
  };
}

export async function loadWorkflowTelemetry(options?: FirestoreAuthOptions): Promise<SeoWorkflowTelemetry> {
  const doc = await readSeoReportDocFromFirestore('submission-log', options);
  const fromDoc = coerceWorkflowTelemetry(doc?.workflow);
  if (fromDoc) {
    cachedWorkflowTelemetry = {
      sitemapHealth: fromDoc.sitemapHealth ?? cachedWorkflowTelemetry.sitemapHealth,
      recentEvents: fromDoc.recentEvents.length > 0 ? fromDoc.recentEvents : cachedWorkflowTelemetry.recentEvents,
      retryQueue: fromDoc.retryQueue.length > 0 ? fromDoc.retryQueue : cachedWorkflowTelemetry.retryQueue,
      technicalIssues:
        fromDoc.technicalIssues.length > 0 ? fromDoc.technicalIssues : cachedWorkflowTelemetry.technicalIssues,
      alerts: fromDoc.alerts.length > 0 ? fromDoc.alerts : cachedWorkflowTelemetry.alerts,
      lastCronRunMs: Math.max(fromDoc.lastCronRunMs, cachedWorkflowTelemetry.lastCronRunMs),
      lastGscSyncMs: Math.max(fromDoc.lastGscSyncMs, cachedWorkflowTelemetry.lastGscSyncMs),
      lastCleanupAtMs: Math.max(fromDoc.lastCleanupAtMs, cachedWorkflowTelemetry.lastCleanupAtMs),
      purgedRecordsCount: Math.max(fromDoc.purgedRecordsCount, cachedWorkflowTelemetry.purgedRecordsCount),
    };
  }
  return getInMemoryWorkflowTelemetry();
}

export async function saveWorkflowTelemetry(
  next: SeoWorkflowTelemetry,
  options?: FirestoreAuthOptions,
  extraEntries?: SitemapSubmissionLogEntry[],
): Promise<SeoWorkflowTelemetry> {
  const trimmed: SeoWorkflowTelemetry = {
    ...next,
    recentEvents: next.recentEvents.slice(0, 60),
    retryQueue: next.retryQueue.slice(0, 50),
    technicalIssues: next.technicalIssues.slice(0, 50),
    alerts: next.alerts.slice(0, 30),
  };
  cachedWorkflowTelemetry = trimmed;
  if (cachedMemoryReport) {
    cachedMemoryReport = { ...cachedMemoryReport, workflow: trimmed };
  }
  const existing = await readSeoReportDocFromFirestore('submission-log', options);
  const entries =
    extraEntries ??
    (Array.isArray(existing?.entries) ? (existing.entries as SitemapSubmissionLogEntry[]) : getInMemorySubmissionLogs());
  const nowMs = Date.now();
  await writeSeoReportDocToFirestore(
    'submission-log',
    {
      status: trimmed.alerts.some((a) => !a.resolved && a.severity === 'critical') ? 'partial' : 'ok',
      syncedAtMs: nowMs,
      dateRange: 'latest',
      message: trimmed.sitemapHealth
        ? `Sitemap URLs: ${trimmed.sitemapHealth.mainSitemapUrlCount}, News 48h: ${trimmed.sitemapHealth.newsSitemapUrlCount}`
        : 'SEO workflow telemetry updated',
      data: {
        entries: entries.slice(0, 20),
        workflow: trimmed,
      },
    },
    options,
  );
  return getInMemoryWorkflowTelemetry();
}

export function recordWorkflowEventInState(event: PublishingWorkflowEvent): SeoWorkflowTelemetry {
  const filtered = cachedWorkflowTelemetry.recentEvents.filter((e) => e.id !== event.id);
  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    recentEvents: [event, ...filtered].slice(0, 60),
  };
  if (cachedMemoryReport) {
    cachedMemoryReport = { ...cachedMemoryReport, workflow: getInMemoryWorkflowTelemetry() };
  }
  return getInMemoryWorkflowTelemetry();
}

export function enqueueSeoRetryTask(input: {
  kind: SeoRetryTask['kind'];
  targetKey: string;
  payload: Record<string, unknown>;
  lastError: string;
  nowMs?: number;
  baseDelayMs?: number;
  maxAttempts?: number;
}): SeoRetryTask {
  const nowMs = input.nowMs ?? Date.now();
  const baseDelayMs = Math.max(1_000, input.baseDelayMs ?? 60_000);
  const maxAttempts = Math.max(1, Math.min(8, input.maxAttempts ?? 5));

  // Idempotent duplicate check: never enqueue duplicate pending tasks for the same kind+targetKey
  const existing = cachedWorkflowTelemetry.retryQueue.find(
    (t) => t.kind === input.kind && t.targetKey === input.targetKey && t.status === 'pending',
  );
  if (existing) {
    const nextAttempts = existing.attempts + 1;
    const exhausted = nextAttempts >= existing.maxAttempts;
    const delayMs = baseDelayMs * 2 ** Math.min(6, Math.max(0, nextAttempts - 1));
    existing.attempts = nextAttempts;
    existing.lastAttemptAtMs = nowMs;
    existing.lastError = input.lastError;
    existing.status = exhausted ? 'exhausted' : 'pending';
    existing.nextRetryAtMs = exhausted ? nowMs : nowMs + delayMs;
    if (exhausted) {
      raiseSeoFailureAlert({
        severity: 'critical',
        code: `RETRY_EXHAUSTED_${input.kind.toUpperCase()}`,
        slug: input.targetKey,
        message: `Task "${input.kind}" for "${input.targetKey}" exhausted ${maxAttempts} attempts: ${input.lastError}`,
        nowMs,
      });
    }
    return existing;
  }

  const task: SeoRetryTask = {
    id: `${input.kind}:${input.targetKey}`,
    kind: input.kind,
    targetKey: input.targetKey,
    payload: input.payload,
    attempts: 1,
    maxAttempts,
    nextRetryAtMs: nowMs + baseDelayMs,
    lastAttemptAtMs: nowMs,
    createdAtMs: nowMs,
    lastError: input.lastError,
    status: maxAttempts <= 1 ? 'exhausted' : 'pending',
  };
  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    retryQueue: [task, ...cachedWorkflowTelemetry.retryQueue].slice(0, 50),
  };
  return task;
}

export function raiseSeoFailureAlert(input: {
  severity: 'critical' | 'warning';
  code: string;
  message: string;
  slug?: string;
  nowMs?: number;
}): SeoFailureAlert {
  const nowMs = input.nowMs ?? Date.now();
  const existingIdx = cachedWorkflowTelemetry.alerts.findIndex(
    (a) => a.code === input.code && (a.slug || '') === (input.slug || '') && !a.resolved,
  );
  const alert: SeoFailureAlert = {
    id: `${input.code}:${input.slug || 'global'}`,
    severity: input.severity,
    code: input.code,
    slug: input.slug,
    message: input.message,
    createdAtMs: existingIdx >= 0 ? cachedWorkflowTelemetry.alerts[existingIdx].createdAtMs : nowMs,
    resolved: false,
  };
  const list = [...cachedWorkflowTelemetry.alerts];
  if (existingIdx >= 0) {
    list[existingIdx] = alert;
  } else {
    list.unshift(alert);
  }
  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    alerts: list.slice(0, 30),
  };
  return alert;
}

export function resolveSeoFailureAlertsByCode(code: string, slug?: string): void {
  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    alerts: cachedWorkflowTelemetry.alerts.map((a) =>
      a.code === code && (!slug || a.slug === slug) ? { ...a, resolved: true } : a,
    ),
  };
}

export async function processSeoRetryQueueWithHandlers(
  handlers: {
    gsc_sitemap_submit?: (task: SeoRetryTask) => Promise<{ ok: boolean; error?: string }>;
    supabase_post_upsert?: (task: SeoRetryTask) => Promise<{ ok: boolean; error?: string }>;
    supabase_post_delete?: (task: SeoRetryTask) => Promise<{ ok: boolean; error?: string }>;
    sitemap_health_check?: (task: SeoRetryTask) => Promise<{ ok: boolean; error?: string }>;
  },
  options?: { nowMs?: number; baseDelayMs?: number },
): Promise<{ processed: number; completed: number; rescheduled: number; exhausted: number }> {
  const nowMs = options?.nowMs ?? Date.now();
  const baseDelayMs = Math.max(1_000, options?.baseDelayMs ?? 60_000);
  let processed = 0;
  let completed = 0;
  let rescheduled = 0;
  let exhausted = 0;

  const updatedQueue: SeoRetryTask[] = [];
  for (const task of cachedWorkflowTelemetry.retryQueue) {
    if (task.status !== 'pending' || task.nextRetryAtMs > nowMs) {
      updatedQueue.push(task);
      continue;
    }
    const handler = handlers[task.kind];
    if (!handler) {
      updatedQueue.push(task);
      continue;
    }
    processed += 1;
    try {
      const outcome = await handler(task);
      if (outcome.ok) {
        completed += 1;
        resolveSeoFailureAlertsByCode(`RETRY_EXHAUSTED_${task.kind.toUpperCase()}`, task.targetKey);
        updatedQueue.push({
          ...task,
          status: 'completed',
          lastAttemptAtMs: nowMs,
          lastError: '',
        });
      } else {
        const nextAttempts = task.attempts + 1;
        const isExhausted = nextAttempts >= task.maxAttempts;
        const delayMs = baseDelayMs * 2 ** Math.min(6, Math.max(0, nextAttempts - 1));
        if (isExhausted) {
          exhausted += 1;
          raiseSeoFailureAlert({
            severity: 'critical',
            code: `RETRY_EXHAUSTED_${task.kind.toUpperCase()}`,
            slug: task.targetKey,
            message: `Automated retry exhausted for ${task.kind} (${task.targetKey}): ${outcome.error || 'Unknown error'}`,
            nowMs,
          });
        } else {
          rescheduled += 1;
        }
        updatedQueue.push({
          ...task,
          attempts: nextAttempts,
          lastAttemptAtMs: nowMs,
          nextRetryAtMs: isExhausted ? nowMs : nowMs + delayMs,
          lastError: outcome.error || 'Retry attempt failed.',
          status: isExhausted ? 'exhausted' : 'pending',
        });
      }
    } catch (err) {
      const nextAttempts = task.attempts + 1;
      const isExhausted = nextAttempts >= task.maxAttempts;
      const delayMs = baseDelayMs * 2 ** Math.min(6, Math.max(0, nextAttempts - 1));
      const errMsg = err instanceof Error ? err.message : 'Retry handler threw error.';
      if (isExhausted) {
        exhausted += 1;
        raiseSeoFailureAlert({
          severity: 'critical',
          code: `RETRY_EXHAUSTED_${task.kind.toUpperCase()}`,
          slug: task.targetKey,
          message: `Automated retry exhausted for ${task.kind} (${task.targetKey}): ${errMsg}`,
          nowMs,
        });
      } else {
        rescheduled += 1;
      }
      updatedQueue.push({
        ...task,
        attempts: nextAttempts,
        lastAttemptAtMs: nowMs,
        nextRetryAtMs: isExhausted ? nowMs : nowMs + delayMs,
        lastError: errMsg,
        status: isExhausted ? 'exhausted' : 'pending',
      });
    }
  }

  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    retryQueue: updatedQueue.slice(0, 50),
  };

  return { processed, completed, rescheduled, exhausted };
}

export function cleanupStaleSeoRecords(
  activePublishedSlugs: Set<string>,
  nowMs = Date.now(),
): { purgedEvents: number; purgedTasks: number; purgedAlerts: number; totalPurged: number } {
  const sevenDaysAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

  const beforeEvents = cachedWorkflowTelemetry.recentEvents.length;
  const retainedEvents = cachedWorkflowTelemetry.recentEvents.filter((e) => e.timestampMs >= thirtyDaysAgo);
  const purgedEvents = beforeEvents - retainedEvents.length;

  const beforeTasks = cachedWorkflowTelemetry.retryQueue.length;
  const retainedTasks = cachedWorkflowTelemetry.retryQueue.filter((t) => {
    if (t.status === 'pending') return true;
    const refTime = t.lastAttemptAtMs || t.createdAtMs;
    return refTime >= sevenDaysAgo;
  });
  const purgedTasks = beforeTasks - retainedTasks.length;

  const beforeAlerts = cachedWorkflowTelemetry.alerts.length;
  const retainedAlerts = cachedWorkflowTelemetry.alerts.filter((a) => {
    if (!a.resolved) return true;
    return a.createdAtMs >= thirtyDaysAgo;
  });
  const purgedAlerts = beforeAlerts - retainedAlerts.length;

  // Also prune in-memory report inspection entries for deleted/removed slugs cleanly
  if (cachedMemoryReport && Array.isArray(cachedMemoryReport.indexing?.items)) {
    const filteredItems = cachedMemoryReport.indexing.items.filter(
      (item) => activePublishedSlugs.size === 0 || activePublishedSlugs.has(item.slug),
    );
    if (filteredItems.length !== cachedMemoryReport.indexing.items.length) {
      cachedMemoryReport = {
        ...cachedMemoryReport,
        indexing: {
          ...cachedMemoryReport.indexing,
          items: filteredItems,
        },
      };
    }
  }

  const totalPurged = purgedEvents + purgedTasks + purgedAlerts;
  cachedWorkflowTelemetry = {
    ...cachedWorkflowTelemetry,
    recentEvents: retainedEvents,
    retryQueue: retainedTasks,
    alerts: retainedAlerts,
    lastCleanupAtMs: nowMs,
    purgedRecordsCount: cachedWorkflowTelemetry.purgedRecordsCount + totalPurged,
  };

  return { purgedEvents, purgedTasks, purgedAlerts, totalPurged };
}

export async function appendSitemapSubmissionLog(
  entry: SitemapSubmissionLogEntry,
  options?: FirestoreAuthOptions,
): Promise<SitemapSubmissionLogEntry[]> {
  recordInMemorySubmissionLog(entry);
  const existing = await readSeoReportDocFromFirestore('submission-log', options);
  const prevList = Array.isArray(existing?.entries)
    ? (existing.entries as SitemapSubmissionLogEntry[])
    : [];
  const merged = [entry, ...prevList].slice(0, 20);
  await writeSeoReportDocToFirestore(
    'submission-log',
    {
      status: entry.sitemaps.every((s: { ok: boolean }) => s.ok) ? 'ok' : 'partial',
      syncedAtMs: entry.timestampMs,
      dateRange: 'latest',
      message: `Triggered by ${entry.trigger}`,
      data: {
        entries: merged,
        workflow: cachedWorkflowTelemetry,
      },
    },
    options,
  );
  return merged;
}

export async function runFullSeoSync(opts: {
  baseUrl: string;
  articles: Array<{ slug: string; title: string; publishedAtMs: number }>;
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null;
  env?: RuntimeEnvBindingMap | RuntimeEnvMap;
  adminBearerHeader?: string;
  adminBearerIsVerified?: boolean;
  inspectionCooldownMs?: number;
  forceInspection?: boolean;
}): Promise<SeoDashboardReport> {
  const nowMs = Date.now();
  const resolvedEnv = await resolveRuntimeEnvMap(opts.env);
  const existingReport = getInMemorySeoReport();
  const sitemapSlugs = new Set(opts.articles.map((a) => a.slug));
  const fortyEightHoursAgoMs = nowMs - 48 * 60 * 60 * 1000;
  const newsSitemapSlugs = new Set(
    opts.articles.filter((a) => a.publishedAtMs >= fortyEightHoursAgoMs).map((a) => a.slug),
  );

  const [health, traffic, search, sitemapsRes, inspectionRes, subLogsDoc] = await Promise.all([
    checkGoogleConnectionsHealth(resolvedEnv, opts.settingsFallback),
    fetchGa4TrafficSnapshot(resolvedEnv, opts.settingsFallback),
    fetchGscSearchAnalyticsSnapshot(resolvedEnv, opts.settingsFallback),
    fetchGscSitemapsStatus(resolvedEnv, opts.settingsFallback),
    inspectRecentArticlesInGsc(opts.articles, opts.baseUrl, resolvedEnv, opts.settingsFallback, {
      existingItems: existingReport?.indexing?.items,
      cooldownMs: opts.inspectionCooldownMs ?? 0,
      force: opts.forceInspection,
      sitemapSlugs,
      newsSitemapSlugs,
    }),
    readSeoReportDocFromFirestore('submission-log', {
      adminBearerHeader: opts.adminBearerHeader,
      adminBearerIsVerified: opts.adminBearerIsVerified,
      env: resolvedEnv,
    }),
  ]);

  const storedSubs = Array.isArray(subLogsDoc?.entries)
    ? (subLogsDoc.entries as SitemapSubmissionLogEntry[])
    : getInMemorySubmissionLogs();

  const fromDocWorkflow = coerceWorkflowTelemetry(subLogsDoc?.workflow);
  const workflow: SeoWorkflowTelemetry = {
    ...(fromDocWorkflow ?? getInMemoryWorkflowTelemetry()),
    lastGscSyncMs: health.gscStatus === 'connected' ? nowMs : (fromDocWorkflow?.lastGscSyncMs ?? cachedWorkflowTelemetry.lastGscSyncMs),
  };
  cachedWorkflowTelemetry = workflow;

  const report: SeoDashboardReport = {
    syncedAtMs: nowMs,
    health,
    traffic,
    search,
    indexing: inspectionRes,
    sitemaps: {
      status: sitemapsRes.status,
      message: sitemapsRes.message,
      items: sitemapsRes.items,
      recentSubmissions: storedSubs,
      syncedAtMs: sitemapsRes.syncedAtMs,
    },
    workflow,
  };

  cachedMemoryReport = report;

  await Promise.all([
    writeSeoReportDocToFirestore(
      'traffic',
      {
        status: traffic.status === 'ok' ? 'ok' : traffic.status === 'unconfigured' ? 'unconfigured' : 'error',
        syncedAtMs: nowMs,
        dateRange: '28d',
        message: traffic.message,
        data: traffic as unknown as Record<string, unknown>,
      },
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: resolvedEnv },
    ),
    writeSeoReportDocToFirestore(
      'search',
      {
        status: search.status === 'ok' ? 'ok' : search.status === 'unconfigured' ? 'unconfigured' : 'error',
        syncedAtMs: nowMs,
        dateRange: '28d',
        message: search.message,
        data: search as unknown as Record<string, unknown>,
      },
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: resolvedEnv },
    ),
    writeSeoReportDocToFirestore(
      'indexing',
      {
        status: inspectionRes.status === 'ok' ? 'ok' : inspectionRes.status === 'unconfigured' ? 'unconfigured' : 'error',
        syncedAtMs: nowMs,
        dateRange: '30d',
        message: inspectionRes.message,
        data: inspectionRes as unknown as Record<string, unknown>,
      },
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: resolvedEnv },
    ),
    writeSeoReportDocToFirestore(
      'sitemaps',
      {
        status: sitemapsRes.status === 'ok' ? 'ok' : sitemapsRes.status === 'unconfigured' ? 'unconfigured' : 'error',
        syncedAtMs: nowMs,
        dateRange: 'latest',
        message: sitemapsRes.message,
        data: report.sitemaps as unknown as Record<string, unknown>,
      },
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: resolvedEnv },
    ),
    writeSeoReportDocToFirestore(
      'summary',
      {
        status:
          traffic.status === 'ok' && search.status === 'ok'
            ? 'ok'
            : health.ga4Status === 'unconfigured' && health.gscStatus === 'unconfigured'
              ? 'unconfigured'
              : 'partial',
        syncedAtMs: nowMs,
        dateRange: '28d',
        message: `Health + 28d summary synced at ${new Date(nowMs).toISOString()}`,
        data: { health, syncedAtMs: nowMs },
      },
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: resolvedEnv },
    ),
  ]);

  return report;
}

function mapConnectionToReportStatus(status: ConnectionStatusKind): ReportSectionStatus {
  if (status === 'connected') return 'not_synced';
  return status;
}

export async function loadCachedSeoReport(opts: {
  env?: RuntimeEnvBindingMap | RuntimeEnvMap;
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null;
  adminBearerHeader?: string;
  adminBearerIsVerified?: boolean;
}): Promise<SeoDashboardReport> {
  const resolvedEnv = await resolveRuntimeEnvMap(opts.env);
  const scopedOpts = { ...opts, env: resolvedEnv };
  const health = await checkGoogleConnectionsHealth(resolvedEnv, opts.settingsFallback);
  const [trafficDoc, searchDoc, indexingDoc, sitemapsDoc, subLogDoc] = await Promise.all([
    readSeoReportDocFromFirestore('traffic', scopedOpts),
    readSeoReportDocFromFirestore('search', scopedOpts),
    readSeoReportDocFromFirestore('indexing', scopedOpts),
    readSeoReportDocFromFirestore('sitemaps', scopedOpts),
    readSeoReportDocFromFirestore('submission-log', scopedOpts),
  ]);

  const mem = getInMemorySeoReport();

  const pickFreshSection = <T extends { status?: string }>(
    doc: Record<string, unknown> | null,
    memSection: T | undefined,
    fallback: T,
  ): T => {
    const candidate = (doc as unknown as T | null) || memSection;
    if (candidate && candidate.status === 'ok') {
      return candidate;
    }
    // Never let stale Firestore error docs override current live health status.
    return fallback;
  };

  const trafficFallbackStatus = mapConnectionToReportStatus(health.ga4Status);
  const traffic = pickFreshSection<Ga4TrafficSnapshot>(trafficDoc, mem?.traffic, {
    status: trafficFallbackStatus,
    message:
      health.ga4Status === 'connected'
        ? 'Connected to GA4. Run "Sync Google Data" to load traffic reports.'
        : health.ga4Message,
    periods: {
      today: { views: 0, users: 0, sessions: 0 },
      last7d: { views: 0, users: 0, sessions: 0 },
      last28d: { views: 0, users: 0, sessions: 0 },
    },
    topArticles: [],
    sources: [],
    countries: [],
    devices: [],
    syncedAtMs: 0,
  });

  const gscFallbackStatus = mapConnectionToReportStatus(health.gscStatus);
  const search = pickFreshSection<GscSearchAnalyticsSnapshot>(searchDoc, mem?.search, {
    status: gscFallbackStatus,
    message:
      health.gscStatus === 'connected'
        ? 'Connected to Search Console. Run "Sync Google Data" to load search analytics.'
        : health.gscMessage,
    totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    daily: [],
    topQueries: [],
    topPages: [],
    queryPageRows: [],
    countries: [],
    devices: [],
    syncedAtMs: 0,
  });

  const indexing = pickFreshSection<SeoDashboardReport['indexing']>(indexingDoc, mem?.indexing, {
    status: gscFallbackStatus,
    message:
      health.gscStatus === 'connected'
        ? 'Connected to Search Console. Run "Sync Google Data" to inspect article URLs.'
        : health.gscMessage,
    items: [],
    syncedAtMs: 0,
  });

  const storedSubs = Array.isArray(subLogDoc?.entries)
    ? (subLogDoc.entries as SitemapSubmissionLogEntry[])
    : getInMemorySubmissionLogs();

  const sitemaps = pickFreshSection<SeoDashboardReport['sitemaps']>(sitemapsDoc, mem?.sitemaps, {
    status: gscFallbackStatus,
    message:
      health.gscStatus === 'connected'
        ? 'Connected to Search Console. Run "Sync Google Data" to load sitemap statuses.'
        : health.gscMessage,
    items: [],
    recentSubmissions: storedSubs,
    syncedAtMs: 0,
  });

  const workflow = coerceWorkflowTelemetry(subLogDoc?.workflow) ?? mem?.workflow ?? getInMemoryWorkflowTelemetry();

  const syncedAtMs = Math.max(
    traffic.status === 'ok' ? traffic.syncedAtMs || 0 : 0,
    search.status === 'ok' ? search.syncedAtMs || 0 : 0,
    indexing.status === 'ok' ? indexing.syncedAtMs || 0 : 0,
    sitemaps.status === 'ok' ? sitemaps.syncedAtMs || 0 : 0,
  );

  return {
    syncedAtMs,
    health,
    traffic,
    search,
    indexing,
    sitemaps: {
      ...sitemaps,
      recentSubmissions: sitemaps.recentSubmissions?.length ? sitemaps.recentSubmissions : storedSubs,
    },
    workflow,
  };
}
