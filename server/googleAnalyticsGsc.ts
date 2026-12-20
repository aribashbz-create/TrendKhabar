import firebaseConfig from '../firebase-applet-config.json';
import type {
  ArticleIndexingStatusKind,
  ArticleInspectionItem,
  Ga4PeriodStats,
  Ga4RealtimeSnapshot,
  Ga4TrafficSnapshot,
  GoogleIntegrationHealth,
  GscSearchAnalyticsSnapshot,
  GscSitemapInfo,
  SeoDashboardReport,
  SitemapSubmissionLogEntry,
} from '../src/types/news.ts';

export const GTM_CONTAINER_ID = 'GTM-K45WWRFN';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const PUBLIC_SITE_REFERER = 'https://www.trendkhabar.com/';
const CANONICAL_ORIGIN = 'https://www.trendkhabar.com';

export type RuntimeEnvMap = Record<string, string | undefined>;

export interface ResolvedGoogleSecrets {
  serviceAccountRaw: string;
  ga4PropertyId: string;
  ga4MeasurementId: string;
  gscSiteUrl: string;
  cronSecret: string;
}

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

function readRuntimeVar(env: RuntimeEnvMap | undefined, key: string): string {
  const fromEnv = env?.[key];
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return fromEnv.trim();
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return (process.env[key] || '').trim();
  }
  return '';
}

export function normalizeGa4MeasurementId(raw?: string | null): string {
  const t = (raw || '').trim();
  return /^G-[A-Z0-9]{4,20}$/i.test(t) ? t.toUpperCase() : '';
}

export function resolveGoogleEnvConfig(
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): ResolvedGoogleSecrets {
  const serviceAccountRaw = readRuntimeVar(env, 'GOOGLE_SERVICE_ACCOUNT_JSON');
  const rawPropertyId = readRuntimeVar(env, 'GA4_PROPERTY_ID').replace(/^properties\//i, '');
  const envMeasurementId = normalizeGa4MeasurementId(readRuntimeVar(env, 'GA4_MEASUREMENT_ID'));
  const settingsMeasurementId = normalizeGa4MeasurementId(settingsFallback?.ga4MeasurementId);
  const envGscSiteUrl = readRuntimeVar(env, 'GSC_SITE_URL');
  const settingsGscSiteUrl = (settingsFallback?.gscSiteUrl || '').trim();
  const cronSecret = readRuntimeVar(env, 'CRON_SECRET');

  return {
    serviceAccountRaw,
    ga4PropertyId: rawPropertyId,
    ga4MeasurementId: envMeasurementId || settingsMeasurementId,
    gscSiteUrl: envGscSiteUrl || settingsGscSiteUrl || 'sc-domain:trendkhabar.com',
    cronSecret,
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
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/[\r\n\s]/g, '');
  if (!cleaned) {
    throw new Error('Service account private_key is empty or malformed.');
  }
  const binary = atob(cleaned);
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
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON.');
  }

  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawPrivateKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  const privateKeyPem = rawPrivateKey.replace(/\\n/g, '\n').trim();
  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';

  if (!clientEmail || !clientEmail.includes('@')) {
    throw new Error('Service account JSON is missing a valid client_email.');
  }
  if (!privateKeyPem.includes('BEGIN PRIVATE KEY')) {
    throw new Error('Service account JSON is missing a valid PKCS#8 private_key.');
  }

  return { clientEmail, privateKeyPem, projectId };
}

const tokenCache = new Map<string, { accessToken: string; expiresAtMs: number }>();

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
  const keyBuffer = pemToPkcs8Buffer(sa.privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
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
  const cacheKey = `${sa.clientEmail}|${scope}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAtMs - 120_000) {
    return cached.accessToken;
  }

  const assertion = await signJwtAssertionWithWebCrypto(sa, scope);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetchWithRetry(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google OAuth token exchange failed (${res.status}): ${errText.slice(0, 260)}`);
  }

  const tokenData = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!tokenData.access_token) {
    throw new Error('Google OAuth response did not contain an access_token.');
  }

  const ttlMs = Math.max(300, Number(tokenData.expires_in) || 3600) * 1000;
  tokenCache.set(cacheKey, {
    accessToken: tokenData.access_token,
    expiresAtMs: Date.now() + ttlMs,
  });
  return tokenData.access_token;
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
      error?: { message?: string; status?: string };
    };
    const msg = parsed.error?.message || bodyText.slice(0, 220);
    return msg || `HTTP ${status}`;
  } catch {
    return bodyText.slice(0, 220) || `HTTP ${status}`;
  }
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
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<GoogleIntegrationHealth> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const gtmCheck = await checkGtmContainerForGa4(GTM_CONTAINER_ID, cfg.ga4MeasurementId);
  const effectiveMeasurementId =
    cfg.ga4MeasurementId || gtmCheck.detectedMeasurementIds[0] || '';

  let sa: ParsedServiceAccount | null = null;
  let saError: string | null = null;

  if (!cfg.serviceAccountRaw) {
    saError = 'GOOGLE_SERVICE_ACCOUNT_JSON secret is not configured.';
  } else {
    try {
      sa = parseServiceAccountJson(cfg.serviceAccountRaw);
    } catch (err) {
      saError = err instanceof Error ? err.message : 'Invalid GOOGLE_SERVICE_ACCOUNT_JSON.';
    }
  }

  let ga4Status: GoogleIntegrationHealth['ga4Status'] = 'unconfigured';
  let ga4Message = '';
  let gscStatus: GoogleIntegrationHealth['gscStatus'] = 'unconfigured';
  let gscMessage = '';

  if (!sa) {
    ga4Status = 'unconfigured';
    ga4Message = saError || 'Add GOOGLE_SERVICE_ACCOUNT_JSON secret to enable GA4 reports.';
    gscStatus = 'unconfigured';
    gscMessage = saError || 'Add GOOGLE_SERVICE_ACCOUNT_JSON secret to enable Search Console automation.';
  } else {
    // Check GA4
    if (!cfg.ga4PropertyId) {
      ga4Status = 'unconfigured';
      ga4Message = 'GA4_PROPERTY_ID secret is not set. Add your numeric GA4 Property ID.';
    } else if (/^G-/i.test(cfg.ga4PropertyId)) {
      ga4Status = 'error';
      ga4Message = `GA4_PROPERTY_ID ("${cfg.ga4PropertyId}") looks like a Measurement ID. Use the numeric Property ID from GA4 Admin → Property Details.`;
    } else {
      try {
        const token = await getGoogleAccessToken(sa, GA4_SCOPE);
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
          ga4Message = `Connected to GA4 Property ${cfg.ga4PropertyId}.`;
        } else {
          const text = await res.text().catch(() => '');
          const apiErr = parseGoogleApiError(res.status, text);
          if (res.status === 401 || res.status === 403) {
            ga4Status = 'permission_denied';
            ga4Message = `Add ${sa.clientEmail} to GA4 (Admin → Property Access Management) as Viewer.`;
          } else if (res.status === 404) {
            ga4Status = 'error';
            ga4Message = `GA4 Property ${cfg.ga4PropertyId} not found. Verify GA4_PROPERTY_ID.`;
          } else {
            ga4Status = 'error';
            ga4Message = `GA4 API error (${res.status}): ${apiErr}`;
          }
          console.error('[TrendKhabar GA4 Health]', res.status, apiErr);
        }
      } catch (err) {
        ga4Status = 'error';
        ga4Message = err instanceof Error ? err.message : 'Unable to reach GA4 Data API.';
        console.error('[TrendKhabar GA4 Health]', ga4Message);
      }
    }

    // Check Search Console
    if (!cfg.gscSiteUrl) {
      gscStatus = 'unconfigured';
      gscMessage = 'GSC_SITE_URL is not set (e.g., sc-domain:trendkhabar.com or https://www.trendkhabar.com/).';
    } else {
      try {
        const token = await getGoogleAccessToken(sa, GSC_SCOPE);
        const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);
        const res = await fetchWithRetry(
          `https://www.googleapis.com/webmasters/v3/sites/${siteEncoded}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.ok) {
          const siteInfo = (await res.json().catch(() => ({}))) as { permissionLevel?: string };
          const perm = siteInfo.permissionLevel || '';
          if (perm === 'siteRestrictedUser' || perm === 'siteUnverifiedUser') {
            gscStatus = 'permission_denied';
            gscMessage = `Service account ${sa.clientEmail} has "${perm}" access. Upgrade it to Full user in Search Console to allow automated sitemap submission and URL Inspection.`;
          } else {
            gscStatus = 'connected';
            gscMessage = `Connected to Search Console (${cfg.gscSiteUrl}${perm ? ` · ${perm}` : ''}).`;
          }
        } else {
          const text = await res.text().catch(() => '');
          const apiErr = parseGoogleApiError(res.status, text);
          if (res.status === 401 || res.status === 403 || res.status === 404) {
            gscStatus = 'permission_denied';
            gscMessage = `Add ${sa.clientEmail} as a Full user in Google Search Console (${cfg.gscSiteUrl} → Settings → Users and permissions).`;
          } else {
            gscStatus = 'error';
            gscMessage = `Search Console API error (${res.status}): ${apiErr}`;
          }
          console.error('[TrendKhabar GSC Health]', res.status, apiErr);
        }
      } catch (err) {
        gscStatus = 'error';
        gscMessage = err instanceof Error ? err.message : 'Unable to reach Search Console API.';
        console.error('[TrendKhabar GSC Health]', gscMessage);
      }
    }
  }

  return {
    serviceAccountConfigured: Boolean(sa),
    serviceAccountEmail: sa?.clientEmail || null,
    serviceAccountError: saError,
    ga4PropertyId: cfg.ga4PropertyId,
    ga4MeasurementId: effectiveMeasurementId,
    gtmContainerId: GTM_CONTAINER_ID,
    gtmHasGa4: gtmCheck.hasGa4Tag,
    gtmDetectedIds: gtmCheck.detectedMeasurementIds,
    ga4Status,
    ga4Message,
    gscSiteUrl: cfg.gscSiteUrl,
    gscStatus,
    gscMessage,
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
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<Ga4RealtimeSnapshot> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const nowMs = Date.now();
  if (!cfg.serviceAccountRaw || !cfg.ga4PropertyId) {
    return {
      status: 'unconfigured',
      message: !cfg.serviceAccountRaw
        ? 'GOOGLE_SERVICE_ACCOUNT_JSON secret not set.'
        : 'GA4_PROPERTY_ID secret not set.',
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }

  let sa: ParsedServiceAccount;
  try {
    sa = parseServiceAccountJson(cfg.serviceAccountRaw);
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Invalid service account JSON.',
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }

  try {
    const token = await getGoogleAccessToken(sa, GA4_SCOPE);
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
      const isPerm = totalRes.status === 401 || totalRes.status === 403;
      console.error('[TrendKhabar GA4 Realtime]', totalRes.status, parsed);
      return {
        status: isPerm ? 'permission_denied' : 'error',
        message: isPerm
          ? `Add ${sa.clientEmail} to GA4 Property Access Management as Viewer.`
          : parsed,
        activeUsers: 0,
        topPages: [],
        topCountries: [],
        devices: [],
        fetchedAtMs: nowMs,
      };
    }

    const totalJson = (await totalRes.json()) as Ga4RunReportResponse;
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
      message: 'Live GA4 Realtime connected.',
      activeUsers,
      topPages,
      topCountries,
      devices,
      fetchedAtMs: nowMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch GA4 Realtime report.';
    console.error('[TrendKhabar GA4 Realtime]', msg);
    return {
      status: 'error',
      message: msg,
      activeUsers: 0,
      topPages: [],
      topCountries: [],
      devices: [],
      fetchedAtMs: nowMs,
    };
  }
}

export async function fetchGa4TrafficSnapshot(
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<Ga4TrafficSnapshot> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const nowMs = Date.now();
  const emptyPeriods = {
    today: { views: 0, users: 0, sessions: 0 },
    last7d: { views: 0, users: 0, sessions: 0 },
    last28d: { views: 0, users: 0, sessions: 0 },
  };

  if (!cfg.serviceAccountRaw || !cfg.ga4PropertyId) {
    return {
      status: 'unconfigured',
      message: !cfg.serviceAccountRaw
        ? 'GOOGLE_SERVICE_ACCOUNT_JSON secret not set.'
        : 'GA4_PROPERTY_ID secret not set.',
      periods: emptyPeriods,
      topArticles: [],
      sources: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  let sa: ParsedServiceAccount;
  try {
    sa = parseServiceAccountJson(cfg.serviceAccountRaw);
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Invalid service account JSON.',
      periods: emptyPeriods,
      topArticles: [],
      sources: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  try {
    const token = await getGoogleAccessToken(sa, GA4_SCOPE);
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
      const isPerm = periodsRes.status === 401 || periodsRes.status === 403;
      console.error('[TrendKhabar GA4 Traffic]', periodsRes.status, parsed);
      return {
        status: isPerm ? 'permission_denied' : 'error',
        message: isPerm
          ? `Add ${sa.clientEmail} to GA4 Property Access Management as Viewer.`
          : parsed,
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

    const breakdownJson = breakdownRes.ok
      ? ((await breakdownRes.json()) as { reports?: Ga4RunReportResponse[] })
      : { reports: [] };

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
      message: 'GA4 traffic data synced.',
      periods,
      topArticles,
      sources,
      countries,
      devices,
      syncedAtMs: nowMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch GA4 traffic data.';
    console.error('[TrendKhabar GA4 Traffic]', msg);
    return {
      status: 'error',
      message: msg,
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

export async function submitSitemapsToGsc(
  baseUrl: string,
  trigger: string,
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<SitemapSubmissionLogEntry> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const origin = (baseUrl || CANONICAL_ORIGIN).replace(/\/+$/, '');
  const feedUrls = [`${origin}/sitemap.xml`, `${origin}/news-sitemap.xml`];
  const timestampMs = Date.now();

  if (!cfg.serviceAccountRaw || !cfg.gscSiteUrl) {
    const reason = !cfg.serviceAccountRaw
      ? 'GOOGLE_SERVICE_ACCOUNT_JSON secret not configured.'
      : 'GSC_SITE_URL not configured.';
    console.warn(`[TrendKhabar GSC Sitemap Submit] Skipped (${trigger}): ${reason}`);
    return {
      timestampMs,
      trigger,
      sitemaps: feedUrls.map((url) => ({ url, ok: false, statusCode: 0, error: reason })),
    };
  }

  let sa: ParsedServiceAccount;
  try {
    sa = parseServiceAccountJson(cfg.serviceAccountRaw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Invalid service account JSON.';
    console.error(`[TrendKhabar GSC Sitemap Submit] Failed (${trigger}): ${reason}`);
    return {
      timestampMs,
      trigger,
      sitemaps: feedUrls.map((url) => ({ url, ok: false, statusCode: 0, error: reason })),
    };
  }

  const token = await getGoogleAccessToken(sa, GSC_SCOPE);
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
        const msg = parseGoogleApiError(res.status, body);
        console.error(`[TrendKhabar GSC Sitemap Submit] Error ${res.status} (${trigger}) for ${feedUrl}: ${msg}`);
        return { url: feedUrl, ok: false, statusCode: res.status, error: msg };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error submitting sitemap.';
        console.error(`[TrendKhabar GSC Sitemap Submit] Exception (${trigger}) for ${feedUrl}: ${msg}`);
        return { url: feedUrl, ok: false, statusCode: 0, error: msg };
      }
    }),
  );

  return { timestampMs, trigger, sitemaps: results };
}

interface GscQueryRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export async function fetchGscSearchAnalyticsSnapshot(
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<GscSearchAnalyticsSnapshot> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const nowMs = Date.now();
  const emptyTotals = { clicks: 0, impressions: 0, ctr: 0, position: 0 };

  if (!cfg.serviceAccountRaw || !cfg.gscSiteUrl) {
    return {
      status: 'unconfigured',
      message: !cfg.serviceAccountRaw
        ? 'GOOGLE_SERVICE_ACCOUNT_JSON secret not set.'
        : 'GSC_SITE_URL not set.',
      totals: emptyTotals,
      daily: [],
      topQueries: [],
      topPages: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  let sa: ParsedServiceAccount;
  try {
    sa = parseServiceAccountJson(cfg.serviceAccountRaw);
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Invalid service account JSON.',
      totals: emptyTotals,
      daily: [],
      topQueries: [],
      topPages: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }

  try {
    const token = await getGoogleAccessToken(sa, GSC_SCOPE);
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

    const [dailyRes, queryRes, pageRes, countryRes, deviceRes] = await Promise.all([
      runQuery(['date'], 35),
      runQuery(['query'], 40),
      runQuery(['page'], 80),
      runQuery(['country'], 30),
      runQuery(['device'], 10),
    ]);

    if (!dailyRes.ok) {
      const body = await dailyRes.text().catch(() => '');
      const parsed = parseGoogleApiError(dailyRes.status, body);
      const isPerm = dailyRes.status === 401 || dailyRes.status === 403 || dailyRes.status === 404;
      console.error('[TrendKhabar GSC Search Analytics]', dailyRes.status, parsed);
      return {
        status: isPerm ? 'permission_denied' : 'error',
        message: isPerm
          ? `Add ${sa.clientEmail} as a Full user in Search Console (${cfg.gscSiteUrl}).`
          : parsed,
        totals: emptyTotals,
        daily: [],
        topQueries: [],
        topPages: [],
        countries: [],
        devices: [],
        syncedAtMs: nowMs,
      };
    }

    const dailyRows = ((await dailyRes.json()) as { rows?: GscQueryRow[] }).rows || [];
    const queryRows = queryRes.ok ? (((await queryRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
    const pageRows = pageRes.ok ? (((await pageRes.json()) as { rows?: GscQueryRow[] }).rows || []) : [];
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
    const weightedPosSum = daily.reduce((s, d) => s + d.position * Math.max(1, d.impressions), 0);
    const weightTotal = daily.reduce((s, d) => s + Math.max(1, d.impressions), 0);

    const totals = {
      clicks: totalClicks,
      impressions: totalImpressions,
      ctr: totalImpressions > 0 ? Number(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0,
      position: daily.length > 0 ? Number((weightedPosSum / weightTotal).toFixed(1)) : 0,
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
      message: 'Search Console analytics synced.',
      totals,
      daily,
      topQueries,
      topPages,
      countries,
      devices,
      syncedAtMs: nowMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to fetch Search Console analytics.';
    console.error('[TrendKhabar GSC Search Analytics]', msg);
    return {
      status: 'error',
      message: msg,
      totals: emptyTotals,
      daily: [],
      topQueries: [],
      topPages: [],
      countries: [],
      devices: [],
      syncedAtMs: nowMs,
    };
  }
}

export async function fetchGscSitemapsStatus(
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<{ status: GscSearchAnalyticsSnapshot['status']; message: string; items: GscSitemapInfo[]; syncedAtMs: number }> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const nowMs = Date.now();
  if (!cfg.serviceAccountRaw || !cfg.gscSiteUrl) {
    return {
      status: 'unconfigured',
      message: 'Search Console credentials not configured.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

  try {
    const sa = parseServiceAccountJson(cfg.serviceAccountRaw);
    const token = await getGoogleAccessToken(sa, GSC_SCOPE);
    const siteEncoded = encodeURIComponent(cfg.gscSiteUrl);
    const res = await fetchWithRetry(
      `https://www.googleapis.com/webmasters/v3/sites/${siteEncoded}/sitemaps`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const parsed = parseGoogleApiError(res.status, body);
      const isPerm = res.status === 401 || res.status === 403 || res.status === 404;
      return {
        status: isPerm ? 'permission_denied' : 'error',
        message: parsed,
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
    const msg = err instanceof Error ? err.message : 'Unable to fetch sitemaps status.';
    console.error('[TrendKhabar GSC Sitemaps]', msg);
    return { status: 'error', message: msg, items: [], syncedAtMs: nowMs };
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

export async function inspectRecentArticlesInGsc(
  articles: Array<{ slug: string; title: string; publishedAtMs: number }>,
  baseUrl: string,
  env?: RuntimeEnvMap,
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null,
): Promise<{ status: GscSearchAnalyticsSnapshot['status']; message: string; items: ArticleInspectionItem[]; syncedAtMs: number }> {
  const cfg = resolveGoogleEnvConfig(env, settingsFallback);
  const nowMs = Date.now();

  if (!cfg.serviceAccountRaw || !cfg.gscSiteUrl) {
    return {
      status: 'unconfigured',
      message: 'Search Console credentials not configured.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

  let sa: ParsedServiceAccount;
  try {
    sa = parseServiceAccountJson(cfg.serviceAccountRaw);
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Invalid service account JSON.',
      items: [],
      syncedAtMs: nowMs,
    };
  }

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

  const origin = (baseUrl || CANONICAL_ORIGIN).replace(/\/+$/, '');
  const inspectOrigin = cfg.gscSiteUrl.startsWith('http')
    ? cfg.gscSiteUrl.replace(/\/+$/, '')
    : origin;

  try {
    const token = await getGoogleAccessToken(sa, GSC_SCOPE);
    const results: ArticleInspectionItem[] = [];
    let permissionDeniedError: string | null = null;

    const batchSize = 3;
    for (let i = 0; i < recentArticles.length; i += batchSize) {
      const batch = recentArticles.slice(i, i + batchSize);
      const batchOut = await Promise.all(
        batch.map(async (art) => {
          const inspectionUrl = `${inspectOrigin}/post/${encodeURIComponent(art.slug)}`;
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
              if (res.status === 401 || res.status === 403) {
                permissionDeniedError = `Add ${sa.clientEmail} as a Full user in Search Console (${cfg.gscSiteUrl}).`;
              }
              console.error(`[TrendKhabar URL Inspection] ${res.status} for ${inspectionUrl}: ${parsedErr}`);
              return {
                slug: art.slug,
                url: inspectionUrl,
                title: art.title,
                publishedAtMs: art.publishedAtMs,
                status: 'errors' as const,
                verdict: 'ERROR',
                coverageState: `HTTP ${res.status}`,
                lastCrawlTime: null,
                robotsTxtState: '',
                pageFetchState: '',
                indexingState: '',
                googleCanonical: '',
                issueSummary: parsedErr,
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

            return {
              slug: art.slug,
              url: inspectionUrl,
              title: art.title,
              publishedAtMs: art.publishedAtMs,
              status: classified.status,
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
            console.error(`[TrendKhabar URL Inspection] Exception for ${inspectionUrl}: ${msg}`);
            return {
              slug: art.slug,
              url: inspectionUrl,
              title: art.title,
              publishedAtMs: art.publishedAtMs,
              status: 'errors' as const,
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
      if (permissionDeniedError) break;
      if (i + batchSize < recentArticles.length) {
        await sleep(120);
      }
    }

    if (permissionDeniedError) {
      return {
        status: 'permission_denied',
        message: permissionDeniedError,
        items: [],
        syncedAtMs: Date.now(),
      };
    }

    return {
      status: 'ok',
      message: `Inspected ${results.length} recent article(s) (last 30 days).`,
      items: results,
      syncedAtMs: Date.now(),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'URL Inspection batch failed.';
    console.error('[TrendKhabar URL Inspection Batch]', msg);
    return {
      status: 'error',
      message: msg,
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
  env?: RuntimeEnvMap;
}

async function resolveFirestoreWriteAuth(
  adminBearerHeader?: string,
  adminBearerIsVerified = false,
  env?: RuntimeEnvMap,
): Promise<string | null> {
  const verifiedFirebaseIdToken =
    adminBearerIsVerified && adminBearerHeader?.startsWith('Bearer ')
      ? adminBearerHeader.slice(7).trim()
      : '';
  if (verifiedFirebaseIdToken) {
    return verifiedFirebaseIdToken;
  }
  const cfg = resolveGoogleEnvConfig(env);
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
      data: { entries: merged },
    },
    options,
  );
  return merged;
}

export async function runFullSeoSync(opts: {
  baseUrl: string;
  articles: Array<{ slug: string; title: string; publishedAtMs: number }>;
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null;
  env?: RuntimeEnvMap;
  adminBearerHeader?: string;
  adminBearerIsVerified?: boolean;
}): Promise<SeoDashboardReport> {
  const nowMs = Date.now();
  const [health, traffic, search, sitemapsRes, inspectionRes, subLogsDoc] = await Promise.all([
    checkGoogleConnectionsHealth(opts.env, opts.settingsFallback),
    fetchGa4TrafficSnapshot(opts.env, opts.settingsFallback),
    fetchGscSearchAnalyticsSnapshot(opts.env, opts.settingsFallback),
    fetchGscSitemapsStatus(opts.env, opts.settingsFallback),
    inspectRecentArticlesInGsc(opts.articles, opts.baseUrl, opts.env, opts.settingsFallback),
    readSeoReportDocFromFirestore('submission-log', {
      adminBearerHeader: opts.adminBearerHeader,
      adminBearerIsVerified: opts.adminBearerIsVerified,
      env: opts.env,
    }),
  ]);

  const storedSubs = Array.isArray(subLogsDoc?.entries)
    ? (subLogsDoc.entries as SitemapSubmissionLogEntry[])
    : getInMemorySubmissionLogs();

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
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: opts.env },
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
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: opts.env },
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
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: opts.env },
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
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: opts.env },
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
      { adminBearerHeader: opts.adminBearerHeader, adminBearerIsVerified: opts.adminBearerIsVerified, env: opts.env },
    ),
  ]);

  return report;
}

export async function loadCachedSeoReport(opts: {
  env?: RuntimeEnvMap;
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null;
  adminBearerHeader?: string;
  adminBearerIsVerified?: boolean;
}): Promise<SeoDashboardReport> {
  const health = await checkGoogleConnectionsHealth(opts.env, opts.settingsFallback);
  const [trafficDoc, searchDoc, indexingDoc, sitemapsDoc, subLogDoc] = await Promise.all([
    readSeoReportDocFromFirestore('traffic', opts),
    readSeoReportDocFromFirestore('search', opts),
    readSeoReportDocFromFirestore('indexing', opts),
    readSeoReportDocFromFirestore('sitemaps', opts),
    readSeoReportDocFromFirestore('submission-log', opts),
  ]);

  const mem = getInMemorySeoReport();
  const nowMs = Date.now();

  const traffic = (trafficDoc as unknown as Ga4TrafficSnapshot | null) || mem?.traffic || {
    status: health.ga4Status === 'connected' ? 'ok' : health.ga4Status === 'permission_denied' ? 'permission_denied' : 'unconfigured',
    message: health.ga4Message,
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
  };

  const search = (searchDoc as unknown as GscSearchAnalyticsSnapshot | null) || mem?.search || {
    status: health.gscStatus === 'connected' ? 'ok' : health.gscStatus === 'permission_denied' ? 'permission_denied' : 'unconfigured',
    message: health.gscMessage,
    totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    daily: [],
    topQueries: [],
    topPages: [],
    countries: [],
    devices: [],
    syncedAtMs: 0,
  };

  const indexing = (indexingDoc as unknown as SeoDashboardReport['indexing'] | null) || mem?.indexing || {
    status: health.gscStatus === 'connected' ? 'ok' : health.gscStatus === 'permission_denied' ? 'permission_denied' : 'unconfigured',
    message: health.gscMessage,
    items: [],
    syncedAtMs: 0,
  };

  const storedSubs = Array.isArray(subLogDoc?.entries)
    ? (subLogDoc.entries as SitemapSubmissionLogEntry[])
    : getInMemorySubmissionLogs();

  const sitemaps = (sitemapsDoc as unknown as SeoDashboardReport['sitemaps'] | null) || mem?.sitemaps || {
    status: health.gscStatus === 'connected' ? 'ok' : health.gscStatus === 'permission_denied' ? 'permission_denied' : 'unconfigured',
    message: health.gscMessage,
    items: [],
    recentSubmissions: storedSubs,
    syncedAtMs: 0,
  };

  const syncedAtMs = Math.max(
    traffic.syncedAtMs || 0,
    search.syncedAtMs || 0,
    indexing.syncedAtMs || 0,
    sitemaps.syncedAtMs || 0,
  );

  return {
    syncedAtMs: syncedAtMs || nowMs,
    health,
    traffic,
    search,
    indexing,
    sitemaps: {
      ...sitemaps,
      recentSubmissions: sitemaps.recentSubmissions?.length ? sitemaps.recentSubmissions : storedSubs,
    },
  };
}
