import 'dotenv/config';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import {
  FirestoreQuotaError,
  auditXmlSitemapsAndRobots,
  authorToSlug,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildNewsSitemapResult,
  buildRobotsTxt,
  buildRssXml,
  buildSitemapXml,
  buildTemporaryUnavailableHtml,
  clearDeletedSlug,
  createNewsletterSignupDoc,
  createPendingCommentDoc,
  fetchUploadedImageDoc,
  getCachedSsrHtml,
  getPublicSeoSnapshot,
  getPublicSiteSettingsCached,
  getSeoQuotaRetryAfterSeconds,
  injectFallbackCanonicalIntoHtml,
  injectSeoIntoHtml,
  invalidateSeoSnapshotCache,
  markSlugDeleted,
  resolveRouteHttpStatus,
  routeExistsInSnapshot,
  setCachedSsrHtml,
  snapshotToArticles,
} from './server/seoService.ts';
import {
  GOOGLE_OAUTH_SCOPES,
  appendSitemapSubmissionLog,
  buildGoogleOAuthAuthorizationUrl,
  checkGoogleConnectionsHealth,
  exchangeGoogleOAuthCode,
  fetchGa4RealtimeSnapshot,
  fetchGa4TrafficSnapshot,
  generatePkcePair,
  getInMemoryWorkflowTelemetry,
  loadCachedSeoReport,
  loadWorkflowTelemetry,
  resolveGoogleEnvConfig,
  runFullSeoSync,
  saveWorkflowTelemetry,
  submitSitemapsToGsc,
} from './server/googleAnalyticsGsc.ts';
import {
  executePublishingSeoWorkflow,
  runScheduledSeoMaintenance,
  type PublishingWorkflowAction,
} from './server/seoWorkflow.ts';
import {
  OAUTH_STATE_COOKIE_NAME,
  consumePendingOAuthState,
  createPendingOAuthState,
  getGoogleOAuthRedirectUri,
  readCookieFromHeader,
  renderOAuthCallbackHtml,
} from './server/oauthHelpers.ts';
import {
  ADMIN_READABLE_TABLES,
  SupabaseAdapterError,
  addCutoverMediaAsset,
  createSupabaseParallelAdapter,
  deleteCutoverMediaAsset,
  deleteCutoverPost,
  getCutoverUploadedImageById,
  incrementCutoverArticleView,
  listCutoverMediaAssets,
  listCutoverPosts,
  resolveSupabaseStatusPayload,
  updateCutoverTrending,
  uploadCutoverMediaToStorage,
  upsertCutoverPost,
  verifyFirebaseIdTokenFromHeader,
  type AdminReadableSupabaseTable,
  type CutoverPostSaveInput,
} from './server/supabaseAdapter.ts';
import {
  resolvePublicSupabaseConfigPayload,
  verifySupabaseUserFromHeader,
} from './server/supabaseAuth.ts';
import {
  buildAdminSessionClearCookieHeader,
  buildAdminSessionSetCookieHeader,
  clearAdminLoginRateLimitForRequest,
  consumeAdminLoginRateLimit,
  isSameOriginAdminRequest,
  resolveAdminAuthConfig,
  revokeAdminSessionId,
  signAdminSessionToken,
  verifyAdminCredentials,
  verifyAdminSessionFromRequest,
  type AdminEnvBindingMap,
} from './server/adminAuth.ts';
import {
  approveUserSubmission,
  createUserSubmission,
  listPublicSupabaseCategories,
  listUserSubmissions,
  rejectUserSubmission,
  updateUserSubmission,
  type SubmissionInputPayload,
} from './server/submissionsService.ts';

const app = express();
const PORT = 3000;
const isProduction = process.env['NODE_ENV'] === 'production';
const CANONICAL_ORIGIN = 'https://www.trendkhabar.com';

app.set('trust proxy', true);
app.use((req, res, next) => {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hostname = rawHost.replace(/:\d+$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
    .split(',')[0]
    .trim()
    .toLowerCase();

  const qIdx = req.originalUrl.indexOf('?');
  const rawPath = qIdx >= 0 ? req.originalUrl.slice(0, qIdx) : req.originalUrl;
  const search = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
  const hasTrailingSlash =
    (req.method === 'GET' || req.method === 'HEAD') &&
    rawPath.length > 1 &&
    rawPath.endsWith('/') &&
    !rawPath.startsWith('/api/') &&
    !rawPath.startsWith('/assets/') &&
    rawPath !== '/auth/callback/' &&
    rawPath !== '/auth/supabase-callback/' &&
    !/\.(?:xml|txt)\/$/i.test(rawPath);
  const normalizedPath = hasTrailingSlash ? rawPath.replace(/\/+$/, '') || '/' : rawPath;
  if ((req.method === 'GET' || req.method === 'HEAD') && /^\/(?:index\.php|home)\/?$/i.test(rawPath)) {
    res.redirect(301, `${CANONICAL_ORIGIN}/`);
    return;
  }
  const isAdminCaseMismatch =
    /^\/admin(?:\/|$)/i.test(normalizedPath) && normalizedPath !== normalizedPath.toLowerCase();
  const canonicalPath = isAdminCaseMismatch ? normalizedPath.toLowerCase() : normalizedPath;

  if (hostname === 'trendkhabar.com' || (hostname === 'www.trendkhabar.com' && proto === 'http')) {
    res.redirect(301, `${CANONICAL_ORIGIN}${canonicalPath}${search}`);
    return;
  }
  if (hasTrailingSlash) {
    res.redirect(301, `${canonicalPath}${search}`);
    return;
  }
  if (isAdminCaseMismatch) {
    res.redirect(308, `${canonicalPath}${search}`);
    return;
  }
  next();
});
app.use('/api', express.json({ limit: '4mb' }));

function isTrustedRequest(req: express.Request): boolean {
  const requestedWith = String(req.headers['x-requested-with'] || '');
  if (requestedWith === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const host = rawHost.split(',')[0].trim();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function toWebRequest(req: express.Request): Request {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }
  return new Request(`${proto}://${host}${req.originalUrl}`, {
    method: req.method,
    headers,
  });
}

function getExpressAdminEnv(): AdminEnvBindingMap {
  return process.env as AdminEnvBindingMap;
}

function isSameOriginExpressAdminRequest(req: express.Request): boolean {
  return isSameOriginAdminRequest(toWebRequest(req));
}

async function requireAdminAuth(
  req: express.Request,
): Promise<{ uid: string; email: string } | null> {
  const { session } = await verifyAdminSessionFromRequest(toWebRequest(req), getExpressAdminEnv());
  if (!session) return null;
  return { uid: session.uid, email: session.email };
}

async function ensureAdminAuthOrRespond(
  req: express.Request,
  res: express.Response,
): Promise<{ uid: string; email: string } | null> {
  const { session, configured } = await verifyAdminSessionFromRequest(
    toWebRequest(req),
    getExpressAdminEnv(),
  );
  if (!configured) {
    res.status(503).json({
      error: 'Admin authentication is not configured. Please set admin secrets.',
    });
    return null;
  }
  if (!session) {
    res.status(401).json({ error: 'Authorized administrator session required.' });
    return null;
  }
  return { uid: session.uid, email: session.email };
}

function timingSafeTextEqual(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual, 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

type CronCaller = 'cron' | 'admin' | null;

async function isAuthorizedCronCaller(req: express.Request): Promise<CronCaller> {
  const cronSecret = (process.env['CRON_SECRET'] || '').trim();
  const authHeader = req.headers.authorization || '';
  const suppliedSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (cronSecret && suppliedSecret && timingSafeTextEqual(suppliedSecret, cronSecret)) {
    return 'cron';
  }

  // With no configured CRON_SECRET, only a verified admin session cookie is allowed.
  const verifiedAdmin = await requireAdminAuth(req);
  return verifiedAdmin ? 'admin' : null;
}

app.post('/api/admin/auth/login', async (req, res) => {
  const webReq = toWebRequest(req);
  if (!isSameOriginAdminRequest(webReq)) {
    res.status(403).json({ error: 'Forbidden cross-origin request.' });
    return;
  }
  const config = await resolveAdminAuthConfig(getExpressAdminEnv());
  if (!config.configured) {
    res.status(503).json({
      ok: false,
      authenticated: false,
      configured: false,
      error: 'Admin authentication is not configured. Please set admin secrets.',
    });
    return;
  }
  const retryAfter = consumeAdminLoginRateLimit(webReq);
  if (retryAfter > 0) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'Too many login attempts. Please wait before trying again.' });
    return;
  }
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!username.trim() || !password) {
    res.status(401).json({ error: 'Invalid admin username or password.' });
    return;
  }
  const valid = await verifyAdminCredentials(username, password, config);
  if (!valid) {
    res.status(401).json({ error: 'Invalid admin username or password.' });
    return;
  }
  clearAdminLoginRateLimitForRequest(webReq);
  const { token, payload } = await signAdminSessionToken(config.username, config.sessionSecret);
  res.setHeader('Set-Cookie', buildAdminSessionSetCookieHeader(token));
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    authenticated: true,
    configured: true,
    admin: {
      uid: `cf-admin:${payload.sub}`,
      username: payload.sub,
      displayName: 'TrendKhabar Admin',
      role: 'admin',
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    },
  });
});

app.get('/api/admin/auth/session', async (req, res) => {
  const { session, configured } = await verifyAdminSessionFromRequest(
    toWebRequest(req),
    getExpressAdminEnv(),
  );
  res.setHeader('Cache-Control', 'no-store');
  if (!configured) {
    res.status(503).json({
      authenticated: false,
      configured: false,
      error: 'Admin authentication is not configured.',
    });
    return;
  }
  if (!session) {
    res.status(401).json({
      authenticated: false,
      configured: true,
      error: 'Admin session required.',
    });
    return;
  }
  res.json({
    authenticated: true,
    configured: true,
    admin: {
      uid: session.uid,
      username: session.username,
      displayName: session.displayName,
      role: session.role,
      expiresAt: new Date(session.exp * 1000).toISOString(),
    },
  });
});

app.post('/api/admin/auth/logout', async (req, res) => {
  const webReq = toWebRequest(req);
  if (!isSameOriginAdminRequest(webReq)) {
    res.status(403).json({ error: 'Forbidden cross-origin request.' });
    return;
  }
  const { session } = await verifyAdminSessionFromRequest(webReq, getExpressAdminEnv());
  if (session) {
    revokeAdminSessionId(session.jti, session.exp);
  }
  res.setHeader('Set-Cookie', buildAdminSessionClearCookieHeader());
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, authenticated: false });
});

app.all('/api/admin/indexing-config', (_req, res) =>
  res.status(410).json({
    error: 'Google Indexing API support is disabled for ordinary news articles. Service account keys are not accepted here.',
  }),
);

app.all('/api/admin/indexing/publish', (_req, res) =>
  res.status(410).json({
    error: 'Google Indexing API does not support ordinary news articles. Use XML sitemaps and Search Console crawling.',
  }),
);

app.post('/api/seo/invalidate-cache', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  invalidateSeoSnapshotCache();

  let gscResult: unknown = null;
  let gscError: string | undefined;
  const shouldSubmitGsc = Boolean(req.query['submitGsc'] === '1' || req.body?.submitGsc);
  if (shouldSubmitGsc) {
    try {
      const snap = await getPublicSeoSnapshot(undefined, { env: process.env }).catch(() => null);
      const trigger = typeof req.body?.trigger === 'string' ? req.body.trigger : 'cms-update';
      const entry = await submitSitemapsToGsc(getBaseUrl(req), trigger, process.env, snap?.settings);
      await appendSitemapSubmissionLog(entry, { env: process.env });
      gscResult = entry;
    } catch (gscErr) {
      gscError = gscErr instanceof Error ? gscErr.message : 'Google Search Console submission failed.';
      console.warn('[TrendKhabar Invalidate Cache] GSC submit failed non-blockingly:', gscError);
    }
  }

  res.json({ ok: true, cacheInvalidated: true, gsc: gscResult, ...(gscError ? { gscError } : {}) });
});

app.get('/api/admin/seo/health', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
    const health = await checkGoogleConnectionsHealth(process.env, settingsFallback || undefined);
    res.json(health);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check Google connections health.' });
  }
});

const OAUTH_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

app.get('/api/admin/google-oauth/url', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  const cfg = resolveGoogleEnvConfig(process.env);
  if (!cfg.oauthClientId) {
    res.status(500).json({ error: 'GOOGLE_OAUTH_CLIENT_ID is not configured on the server.' });
    return;
  }
  try {
    const pkce = await generatePkcePair();
    const { state, nonce } = createPendingOAuthState(pkce.codeVerifier);
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
      ...OAUTH_STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });
    const url = buildGoogleOAuthAuthorizationUrl({
      clientId: cfg.oauthClientId,
      redirectUri: getGoogleOAuthRedirectUri('/auth/callback', process.env),
      state,
      codeChallenge: pkce.codeChallenge,
      scopes: GOOGLE_OAUTH_SCOPES,
      prompt: 'consent',
    });
    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to create OAuth URL.' });
  }
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const oauthError = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = readCookieFromHeader(req.headers.cookie, OAUTH_STATE_COOKIE_NAME);

  res.clearCookie(OAUTH_STATE_COOKIE_NAME, OAUTH_STATE_COOKIE_OPTIONS);

  const pending = consumePendingOAuthState(state, stateNonce);
  if (oauthError || !code || !pending) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, oauthError || 'Invalid or expired OAuth state.'));
    return;
  }

  const cfg = resolveGoogleEnvConfig(process.env);
  if (!cfg.oauthClientId || !cfg.oauthClientSecret) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Server OAuth credentials are not configured.'));
    return;
  }

  try {
    const exchanged = await exchangeGoogleOAuthCode({
      clientId: cfg.oauthClientId,
      clientSecret: cfg.oauthClientSecret,
      code,
      redirectUri: getGoogleOAuthRedirectUri('/auth/callback', process.env),
      codeVerifier: pending.codeVerifier,
    });
    if (!exchanged.refreshToken) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'Google did not return a refresh token. Revoke prior access and retry, or run scripts/google-oauth-setup.ts locally.',
          ),
        );
      return;
    }
    // Never expose tokens to frontend HTML, JS, postMessage, or logs.
    res
      .status(200)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          true,
          'OAuth authorization verified. For production Cloudflare Pages secrets, generate and store GOOGLE_OAUTH_REFRESH_TOKEN via scripts/google-oauth-setup.ts.',
        ),
      );
  } catch {
    // Avoid 502/503/504 on OAuth callback.
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Token exchange failed.'));
  }
});

app.get('/api/admin/seo-reports', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
    const report = await loadCachedSeoReport({
      env: process.env,
      settingsFallback: settingsFallback || undefined,
    });
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to load SEO reports.' });
  }
});

app.post('/api/admin/seo-reports/sync', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const report = await runFullSeoSync({
      baseUrl: getBaseUrl(req),
      articles: snap.posts,
      settingsFallback: snap.settings,
      env: process.env,
    });
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'SEO reports sync failed.' });
  }
});

app.get('/api/admin/ga4/realtime', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
    const snapshot = await fetchGa4RealtimeSnapshot(process.env, settingsFallback || undefined);
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to fetch GA4 Realtime.' });
  }
});

app.get('/api/admin/ga4/traffic', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
    const snapshot = await fetchGa4TrafficSnapshot(process.env, settingsFallback || undefined);
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to fetch GA4 traffic.' });
  }
});

app.post('/api/admin/gsc/submit-sitemaps', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    invalidateSeoSnapshotCache();
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env }).catch(() => null);
    const trigger = typeof req.body?.trigger === 'string' ? req.body.trigger : 'manual';
    const entry = await submitSitemapsToGsc(getBaseUrl(req), trigger, process.env, snap?.settings);
    await appendSitemapSubmissionLog(entry, { env: process.env });
    res.json({ ok: true, entry });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to submit sitemaps.' });
  }
});

app.post('/api/admin/seo/publish-workflow', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  const body = (req.body || {}) as {
    action?: unknown;
    slug?: unknown;
    postId?: unknown;
    article?: Record<string, unknown>;
    forceGscSubmit?: unknown;
  };
  const validActions = new Set<PublishingWorkflowAction>([
    'publish',
    'update',
    'unpublish',
    'delete',
    'scheduled_publish',
  ]);
  const action =
    typeof body.action === 'string' && validActions.has(body.action as PublishingWorkflowAction)
      ? (body.action as PublishingWorkflowAction)
      : 'publish';
  try {
    const result = await executePublishingSeoWorkflow({
      action,
      slug: typeof body.slug === 'string' ? body.slug : undefined,
      postId: typeof body.postId === 'string' ? body.postId : undefined,
      article:
        body.article && typeof body.article === 'object'
          ? (body.article as unknown as Parameters<typeof executePublishingSeoWorkflow>[0]['article'])
          : undefined,
      baseUrl: getBaseUrl(req),
      env: process.env,
      supabaseEnv: process.env as Record<string, string | undefined>,
      forceGscSubmit: Boolean(body.forceGscSubmit),
    });
    res.status(result.blocked ? 422 : 200).json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Publishing SEO workflow failed.',
    });
  }
});

app.post('/api/admin/seo/health-check', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    invalidateSeoSnapshotCache();
    const baseUrl = getBaseUrl(req);
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const sitemapHealth = auditXmlSitemapsAndRobots(baseUrl, snap);
    const current = await loadWorkflowTelemetry({ env: process.env });
    const updatedTelemetry = await saveWorkflowTelemetry(
      { ...current, sitemapHealth },
      { env: process.env },
    );
    res.json({ ok: true, sitemapHealth, telemetry: updatedTelemetry });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Sitemap health check failed.' });
  }
});

app.post('/api/admin/seo/retry-tasks', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await ensureAdminAuthOrRespond(req, res))) {
    return;
  }
  try {
    const result = await runScheduledSeoMaintenance({
      baseUrl: getBaseUrl(req),
      source: 'admin-retry-trigger',
      env: process.env,
      supabaseEnv: process.env as Record<string, string | undefined>,
      retryBaseDelayMs: 1_000,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Retry queue processing failed.' });
  }
});

let inFlightExpressCronSync: Promise<{
  ok: true;
  syncedAtMs: number;
  promotedScheduledCount: number;
  articlesInspected: number;
  sitemapSubmission: { status: string; skippedDuplicate: boolean; message: string };
  sitemapHealth: Awaited<ReturnType<typeof runScheduledSeoMaintenance>>['sitemapHealth'];
  retrySummary: { processed: number; completed: number; rescheduled: number; exhausted: number };
  cleanupSummary: { purgedEvents: number; purgedTasks: number; purgedAlerts: number; totalPurged: number };
  message: string;
}> | null = null;

app.all('/api/cron/seo-sync', async (req, res) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }
  const cronCaller = await isAuthorizedCronCaller(req);
  if (!cronCaller) {
    res.status(401).json({ error: 'Unauthorized: invalid or missing CRON_SECRET / admin token.' });
    return;
  }
  if (inFlightExpressCronSync) {
    try {
      const shared = await inFlightExpressCronSync;
      res.json({ ...shared, deduplicated: true });
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scheduled SEO maintenance failed.';
      res.status(500).json({ error: msg });
      return;
    }
  }
  const source =
    typeof req.body?.source === 'string' && req.body.source.trim()
      ? req.body.source.trim()
      : cronCaller === 'admin'
        ? 'admin-cron-trigger'
        : 'scheduled-cron';
  const runPromise = (async () => {
    const result = await runScheduledSeoMaintenance({
      baseUrl: getBaseUrl(req),
      source,
      env: process.env,
      supabaseEnv: process.env as Record<string, string | undefined>,
    });
    return {
      ok: true as const,
      syncedAtMs: result.syncedAtMs,
      promotedScheduledCount: result.promotedScheduledCount,
      articlesInspected: result.articlesInspected,
      sitemapSubmission: result.sitemapSubmission,
      sitemapHealth: result.sitemapHealth,
      retrySummary: result.retrySummary,
      cleanupSummary: result.cleanupSummary,
      message: result.message,
    };
  })().finally(() => {
    if (inFlightExpressCronSync === runPromise) {
      inFlightExpressCronSync = null;
    }
  });
  inFlightExpressCronSync = runPromise;
  try {
    const payload = await runPromise;
    res.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Scheduled SEO maintenance failed.';
    console.error('[TrendKhabar SEO Cron]', msg);
    res.status(500).json({ error: msg });
  }
});

const newsletterRateLimitMap = new Map<string, number[]>();
const NEWSLETTER_RATE_LIMIT_WINDOW_MS = 60_000;
const NEWSLETTER_RATE_LIMIT_MAX = 5;

function isNewsletterRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (newsletterRateLimitMap.get(ip) || []).filter(
    (ts) => now - ts < NEWSLETTER_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length >= NEWSLETTER_RATE_LIMIT_MAX) {
    newsletterRateLimitMap.set(ip, recent);
    return true;
  }
  recent.push(now);
  newsletterRateLimitMap.set(ip, recent);
  if (newsletterRateLimitMap.size > 2000) {
    for (const [key, timestamps] of newsletterRateLimitMap.entries()) {
      if (timestamps.every((ts) => now - ts >= NEWSLETTER_RATE_LIMIT_WINDOW_MS)) {
        newsletterRateLimitMap.delete(key);
      }
    }
  }
  return false;
}

app.post('/api/newsletter/subscribe', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
    .split(',')[0]
    .trim();
  if (isNewsletterRateLimited(clientIp)) {
    res.status(429).json({ error: 'Too many subscription attempts. Please wait a minute.' });
    return;
  }
  const body = (req.body || {}) as { email?: unknown; source?: unknown; website?: unknown };
  // Silent honeypot success for automated bots
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    res.json({ ok: true, message: 'Confirmed — you are subscribed to The Morning Dispatch.' });
    return;
  }
  const email = typeof body.email === 'string' ? body.email : '';
  const source = typeof body.source === 'string' ? body.source : 'homepage';
  try {
    await createNewsletterSignupDoc(email, source);
    res.json({ ok: true, message: 'Confirmed — you are subscribed to The Morning Dispatch.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Subscription failed. Please try again.';
    const status = msg.toLowerCase().includes('valid email') ? 400 : 502;
    res.status(status).json({ error: msg });
  }
});

const commentRateLimitMap = new Map<string, number[]>();
const COMMENT_RATE_LIMIT_WINDOW_MS = 60_000;
const COMMENT_RATE_LIMIT_MAX = 4;

function isCommentRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (commentRateLimitMap.get(ip) || []).filter(
    (ts) => now - ts < COMMENT_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length >= COMMENT_RATE_LIMIT_MAX) {
    commentRateLimitMap.set(ip, recent);
    return true;
  }
  recent.push(now);
  commentRateLimitMap.set(ip, recent);
  if (commentRateLimitMap.size > 2000) {
    for (const [key, timestamps] of commentRateLimitMap.entries()) {
      if (timestamps.every((ts) => now - ts >= COMMENT_RATE_LIMIT_WINDOW_MS)) {
        commentRateLimitMap.delete(key);
      }
    }
  }
  return false;
}

app.post('/api/comments/submit', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
    .split(',')[0]
    .trim();
  if (isCommentRateLimited(clientIp)) {
    res.status(429).json({ error: 'Too many comments submitted. Please wait a minute.' });
    return;
  }
  const body = (req.body || {}) as {
    postSlug?: unknown;
    postTitle?: unknown;
    authorName?: unknown;
    body?: unknown;
    website?: unknown;
  };
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    res.json({ ok: true, message: 'Thank you — your comment has been submitted for review.' });
    return;
  }
  try {
    await createPendingCommentDoc({
      postSlug: typeof body.postSlug === 'string' ? body.postSlug : '',
      postTitle: typeof body.postTitle === 'string' ? body.postTitle : '',
      authorName: typeof body.authorName === 'string' ? body.authorName : '',
      body: typeof body.body === 'string' ? body.body : '',
    });
    res.status(201).json({
      ok: true,
      message: 'Thank you — your comment is awaiting editorial approval.',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to submit comment.';
    const isClientErr =
      msg.includes('Please enter') || msg.includes('Invalid article');
    res.status(isClientErr ? 400 : 502).json({ error: msg });
  }
});

app.all('/api/guest-posts/invalidate', (_req, res) => {
  res.status(410).json({
    error: 'Anonymous guest submissions are disabled. Please sign in with Google at /submit-article.',
  });
});

// Public, browser-safe Supabase client configuration (never exposes service-role key).
app.get('/api/auth/supabase-config', async (_req, res) => {
  const payload = await resolvePublicSupabaseConfigPayload(process.env);
  res.setHeader('Cache-Control', 'no-store');
  res.json(payload);
});

app.get('/api/auth/me', async (req, res) => {
  const user = await verifySupabaseUserFromHeader(req.headers.authorization, {
    env: process.env,
  });
  if (!user) {
    res.status(401).json({ error: 'Valid Supabase Google session required.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      provider: user.provider,
      isAdmin: user.isAdmin,
    },
  });
});

// Dedicated popup/redirect callback page for Supabase Google OAuth.
// Preserves /auth/callback exclusively for Google Search Console / GA4 admin OAuth.
app.get(['/auth/supabase-callback', '/auth/supabase-callback/'], (_req, res) => {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Completing Sign In — Trend Khabar</title>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#F5F4FA;color:#17152B;">
    <div style="text-align:center;padding:24px;">
      <p style="font-size:15px;font-weight:600;margin:0 0 8px;">Completing Google sign-in...</p>
      <p style="font-size:13px;color:#777489;margin:0;">This window will close automatically.</p>
    </div>
    <script>
      (function () {
        var search = window.location.search || '';
        var hash = window.location.hash || '';
        if (window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(
              { type: 'SUPABASE_OAUTH_CALLBACK', search: search, hash: hash },
              window.location.origin
            );
          } catch (e) {}
          setTimeout(function () { window.close(); }, 150);
          return;
        }
        var target = '/submit-article';
        try {
          var saved = sessionStorage.getItem('tk_oauth_return_to');
          if (saved && saved.charAt(0) === '/' && saved.slice(0, 2) !== '//' && saved.indexOf('\\\\') === -1) {
            var pathOnly = saved.split(/[?#]/)[0].toLowerCase().replace(/\\/+$/, '') || '/';
            if (
              pathOnly !== '/admin' && pathOnly.indexOf('/admin/') !== 0 &&
              pathOnly !== '/login' && pathOnly.indexOf('/login/') !== 0 &&
              pathOnly !== '/auth' && pathOnly.indexOf('/auth/') !== 0
            ) {
              target = saved;
            }
          }
        } catch (e) {}
        var outParams = new URLSearchParams();
        outParams.set('oauth_complete', '1');
        outParams.set('next', target);
        if (search) {
          var inParams = new URLSearchParams(search.charAt(0) === '?' ? search.slice(1) : search);
          inParams.forEach(function (val, key) {
            if (key !== 'oauth_complete' && key !== 'next') outParams.append(key, val);
          });
        }
        window.location.replace('/login?' + outParams.toString() + hash);
      })();
    </script>
  </body>
</html>`;
  res.status(200).set({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  }).send(html);
});

app.get('/api/public/categories', async (_req, res) => {
  try {
    const categories = await listPublicSupabaseCategories({ env: process.env });
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    res.json({ categories });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load categories from Supabase.' });
  }
});

const submissionRateLimitMap = new Map<string, number[]>();
const SUBMISSION_RATE_WINDOW_MS = 15 * 60_000;
const SUBMISSION_RATE_MAX = 5;

function isSubmissionRateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (submissionRateLimitMap.get(key) || []).filter(
    (ts) => now - ts < SUBMISSION_RATE_WINDOW_MS,
  );
  if (recent.length >= SUBMISSION_RATE_MAX) {
    submissionRateLimitMap.set(key, recent);
    return true;
  }
  recent.push(now);
  submissionRateLimitMap.set(key, recent);
  if (submissionRateLimitMap.size > 2000) {
    for (const [k, list] of submissionRateLimitMap.entries()) {
      if (list.every((ts) => now - ts >= SUBMISSION_RATE_WINDOW_MS)) {
        submissionRateLimitMap.delete(k);
      }
    }
  }
  return false;
}

app.get('/api/submissions/mine', async (req, res) => {
  const user = await verifySupabaseUserFromHeader(req.headers.authorization, {
    env: process.env,
  });
  if (!user) {
    res.status(401).json({ error: 'Please sign in with Google to view your submitted articles.' });
    return;
  }
  try {
    const submissions = await listUserSubmissions({ user, env: process.env });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ submissions });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load your submitted articles.' });
  }
});

app.post('/api/submissions', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const user = await verifySupabaseUserFromHeader(req.headers.authorization, {
    env: process.env,
  });
  if (!user) {
    res.status(401).json({ error: 'Please sign in with Google to submit an article.' });
    return;
  }
  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
    .split(',')[0]
    .trim();
  if (isSubmissionRateLimited(`user:${user.id}`) || isSubmissionRateLimited(`ip:${clientIp}`)) {
    res.status(429).json({
      error: 'You have reached the submission rate limit. Please wait 15 minutes and try again.',
    });
    return;
  }
  try {
    const submission = await createUserSubmission({
      user,
      payload: (req.body || {}) as SubmissionInputPayload,
      env: process.env,
    });
    res.status(201).json({ ok: true, submission });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to submit article right now.',
    });
  }
});

app.put('/api/submissions/:id', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const user = await verifySupabaseUserFromHeader(req.headers.authorization, {
    env: process.env,
  });
  if (!user) {
    res.status(401).json({ error: 'Please sign in with Google to edit your submission.' });
    return;
  }
  const clientIp = String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
    .split(',')[0]
    .trim();
  if (isSubmissionRateLimited(`edit:${user.id}`) || isSubmissionRateLimited(`edit-ip:${clientIp}`)) {
    res.status(429).json({
      error: 'Too many edits in a short period. Please wait a few minutes and try again.',
    });
    return;
  }
  try {
    const submission = await updateUserSubmission({
      user,
      submissionId: String(req.params['id'] || ''),
      payload: (req.body || {}) as SubmissionInputPayload,
      env: process.env,
    });
    res.json({ ok: true, submission });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to update submission right now.',
    });
  }
});

app.post('/api/admin/submissions/:id/approve', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  try {
    const row = await approveUserSubmission({
      admin: { id: admin.uid },
      submissionId: String(req.params['id'] || ''),
      env: process.env,
    });
    const slug = typeof row.slug === 'string' ? row.slug : '';
    if (slug) clearDeletedSlug(slug);
    invalidateSeoSnapshotCache();
    res.json({ ok: true, row });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to approve submission.' });
  }
});

app.post('/api/admin/submissions/:id/reject', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const row = await rejectUserSubmission({
      admin: { id: admin.uid },
      submissionId: String(req.params['id'] || ''),
      reason,
      env: process.env,
    });
    invalidateSeoSnapshotCache();
    res.json({ ok: true, row });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to reject submission.' });
  }
});

app.get('/api/admin/supabase/status', async (req, res) => {
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const status = await resolveSupabaseStatusPayload(process.env);
  res.setHeader('Cache-Control', 'no-store');
  res.json(status);
});

app.get('/api/admin/supabase/posts', async (req, res) => {
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const adapter = createSupabaseParallelAdapter({
    env: process.env,
    verifyAdmin: async () => admin,
  });
  const rawLimit = Number(req.query.limit || 200);
  try {
    const rows = await adapter.listAdminPosts(
      undefined,
      Number.isFinite(rawLimit) ? rawLimit : 200,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rows });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load parallel posts.' });
  }
});

app.get('/api/admin/supabase/table/:table', async (req, res) => {
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const tableName = String(req.params['table'] || '').trim();
  if (!ADMIN_READABLE_TABLES.has(tableName)) {
    res.status(400).json({ error: 'Unsupported admin table.' });
    return;
  }
  const adapter = createSupabaseParallelAdapter({
    env: process.env,
    verifyAdmin: async () => admin,
  });
  const rawLimit = Number(req.query.limit || 200);
  try {
    const rows = await adapter.listAdminTable(
      undefined,
      tableName as AdminReadableSupabaseTable,
      Number.isFinite(rawLimit) ? rawLimit : 200,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rows });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load parallel admin records.' });
  }
});

app.get('/api/user/supabase/bookmarks', async (req, res) => {
  const user = await verifyFirebaseIdTokenFromHeader(req.headers.authorization);
  if (!user || user.isAnonymous || !user.emailVerified) {
    res.status(401).json({ error: 'Verified Firebase user session required.' });
    return;
  }
  const adapter = createSupabaseParallelAdapter({ env: process.env });
  const rawLimit = Number(req.query.limit || 50);
  try {
    const rows = await adapter.listUserBookmarks(
      req.headers.authorization,
      user.uid,
      Number.isFinite(rawLimit) ? rawLimit : 50,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rows });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load parallel bookmarks.' });
  }
});

app.get('/api/public/posts', async (_req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const articles = snapshotToArticles(snap, Date.now(), false);
    res
      .status(200)
      .set('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120')
      .json({ articles, generatedAtMs: snap.fetchedAtMs });
  } catch (err) {
    if (err instanceof FirestoreQuotaError) {
      res
        .status(503)
        .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
        .json({ error: 'Public catalog temporarily unavailable.' });
      return;
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to load public articles.' });
  }
});

app.post('/api/public/posts/:slug/view', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const slug = String(req.params['slug'] || '').trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) {
    res.status(400).json({ error: 'Invalid article slug.' });
    return;
  }
  try {
    const result = await incrementCutoverArticleView(slug, { env: process.env });
    if (!result.updated) {
      res.status(404).json({ ok: false, error: 'Article not found in Supabase.' });
      return;
    }
    res.json({ ok: true, backend: 'supabase', viewsCount: result.viewsCount });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to record article view.' });
  }
});

app.get('/api/public/posts/:slug', async (req, res) => {
  const slug = String(req.params['slug'] || '').trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) {
    res.status(400).json({ error: 'Invalid article slug.' });
    return;
  }
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const articles = snapshotToArticles(snap, Date.now(), true);
    const article = articles.find((a) => a.slug.toLowerCase() === slug);
    if (!article) {
      res.status(404).json({ error: 'Article not found.' });
      return;
    }
    res
      .status(200)
      .set('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120')
      .json({ article });
  } catch (err) {
    if (err instanceof FirestoreQuotaError) {
      res
        .status(503)
        .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
        .json({ error: 'Article temporarily unavailable.' });
      return;
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to load article.' });
  }
});

app.get('/api/admin/posts', async (req, res) => {
  if (!(await ensureAdminAuthOrRespond(req, res))) return;
  const rawLimit = Number(req.query.limit || 500);
  try {
    const result = await listCutoverPosts({
      env: process.env,
      status: 'all',
      limit: Number.isFinite(rawLimit) ? rawLimit : 500,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ configured: result.configured, rows: result.rows });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load Supabase posts.' });
  }
});

app.post('/api/admin/posts', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  try {
    const saved = await upsertCutoverPost({
      env: process.env,
      payload: (req.body || {}) as CutoverPostSaveInput,
      verifyAdmin: async () => admin,
    });
    clearDeletedSlug(saved.slug);
    invalidateSeoSnapshotCache();
    res.json({ ok: true, id: saved.id, slug: saved.slug, row: saved.row });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to save article in Supabase.' });
  }
});

app.post('/api/admin/posts/:id/trending', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const body = (req.body || {}) as {
    action?: unknown;
    days?: unknown;
    existingPostFallback?: CutoverPostSaveInput;
  };
  const action =
    body.action === 'activate' || body.action === 'extend' || body.action === 'remove'
      ? body.action
      : 'activate';
  try {
    const updated = await updateCutoverTrending({
      env: process.env,
      idOrSlug: String(req.params['id'] || ''),
      action,
      days: typeof body.days === 'number' ? body.days : undefined,
      existingPostFallback: body.existingPostFallback,
      verifyAdmin: async () => admin,
    });
    invalidateSeoSnapshotCache();
    res.json({ ok: true, ...updated });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to update trending status.' });
  }
});

app.delete('/api/admin/posts/:id', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  try {
    const result = await deleteCutoverPost({
      env: process.env,
      idOrSlug: String(req.params['id'] || ''),
      verifyAdmin: async () => admin,
    });
    if (result.slug) {
      markSlugDeleted(result.slug);
    }
    invalidateSeoSnapshotCache();
    res.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to delete article from Supabase.' });
  }
});

app.get('/api/admin/media', async (req, res) => {
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const rawLimit = Number(req.query.limit || 250);
  try {
    const rows = await listCutoverMediaAssets({
      env: process.env,
      limit: Number.isFinite(rawLimit) ? rawLimit : 250,
      verifyAdmin: async () => admin,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rows });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to load Supabase media assets.' });
  }
});

app.post('/api/admin/media', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const body = (req.body || {}) as {
    id?: string;
    filename?: string;
    mimeType?: string;
    url?: string;
    altText?: string;
    caption?: string;
  };
  try {
    const created = await addCutoverMediaAsset({
      env: process.env,
      verifyAdmin: async () => admin,
      input: {
        id: typeof body.id === 'string' ? body.id : undefined,
        filename: typeof body.filename === 'string' ? body.filename : 'image.jpg',
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg',
        url: typeof body.url === 'string' ? body.url : '',
        altText: typeof body.altText === 'string' ? body.altText : '',
        caption: typeof body.caption === 'string' ? body.caption : '',
      },
    });
    res.status(201).json({ ok: true, ...created });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to save media asset.' });
  }
});

app.post('/api/admin/media/upload', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const body = (req.body || {}) as {
    filename?: unknown;
    mimeType?: unknown;
    dataBase64?: unknown;
    altText?: unknown;
    caption?: unknown;
    recordInMediaLibrary?: unknown;
  };
  try {
    const uploaded = await uploadCutoverMediaToStorage({
      env: process.env,
      verifyAdmin: async () => admin,
      filename: typeof body.filename === 'string' ? body.filename : 'image.webp',
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : '',
      dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
      altText: typeof body.altText === 'string' ? body.altText : undefined,
      caption: typeof body.caption === 'string' ? body.caption : undefined,
      recordInMediaLibrary: body.recordInMediaLibrary !== false,
    });
    res.status(201).json({ ok: true, ...uploaded });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to upload image to Supabase Storage.' });
  }
});

app.delete('/api/admin/media/:id', async (req, res) => {
  if (!isSameOriginExpressAdminRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  const admin = await ensureAdminAuthOrRespond(req, res);
  if (!admin) return;
  const imageUrlParam = typeof req.query['imageUrl'] === 'string' ? req.query['imageUrl'] : undefined;
  const bodyImageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : undefined;
  try {
    const deleted = await deleteCutoverMediaAsset({
      env: process.env,
      verifyAdmin: async () => admin,
      mediaId: String(req.params['id'] || ''),
      imageUrl: bodyImageUrl || imageUrlParam,
    });
    res.json({ ok: true, ...deleted });
  } catch (err) {
    if (err instanceof SupabaseAdapterError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Unable to delete Supabase media asset.' });
  }
});

app.get('/api/media/:id', async (req, res) => {
  const imageId = String(req.params['id'] || '').trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(imageId) || imageId.length > 128) {
    res.status(400).json({ error: 'Invalid media ID.' });
    return;
  }
  const etag = `"${imageId}"`;
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }
  try {
    let docData: { mimeType: string; dataBase64: string } | null = null;
    docData = await getCutoverUploadedImageById(imageId, { env: process.env }).catch(() => null);
    if (!docData) {
      docData = await fetchUploadedImageDoc(imageId);
    }
    if (!docData) {
      res.status(404).type('text/plain').send('Image not found.');
      return;
    }
    const bytes = Buffer.from(docData.dataBase64, 'base64');
    res
      .status(200)
      .set({
        'Content-Type': docData.mimeType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        ETag: etag,
      })
      .send(bytes);
  } catch (err) {
    if (err instanceof FirestoreQuotaError) {
      res
        .status(503)
        .set({
          'Cache-Control': 'no-store',
          'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
        })
        .type('text/plain')
        .send('Image temporarily unavailable due to database quota limit.');
      return;
    }
    res.status(502).type('text/plain').send('Unable to load image.');
  }
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

function getBaseUrl(req: express.Request): string {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim() || 'localhost:3000';
  const hostname = rawHost.replace(/:\d+$/, '').toLowerCase();
  if (hostname === 'trendkhabar.com' || hostname === 'www.trendkhabar.com') {
    return CANONICAL_ORIGIN;
  }
  const configured = process.env['APP_URL'];
  if (configured && configured.startsWith('http')) {
    return configured.replace(/\/+$/, '');
  }
  const proto =
    String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim() || 'https';
  return `${proto}://${rawHost}`;
}

app.get('/robots.txt', (req, res) => {
  res
    .status(200)
    .set({
      'Content-Type': 'text/plain; charset=utf-8',
      // Keep robots.txt changes immediately visible after deployment, matching functions/[[path]].ts.
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'CDN-Cache-Control': 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store',
      Pragma: 'no-cache',
      Expires: '0',
    })
    .send(buildRobotsTxt(getBaseUrl(req)));
});

app.get('/sitemap.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    res
      .status(200)
      .set({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      })
      .send(buildSitemapXml(getBaseUrl(req), snap));
  } catch {
    res
      .status(503)
      .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
      .type('text/plain')
      .send('Unable to generate sitemap.');
  }
});

app.get(/^\/sitemap-([1-9]\d*)\.xml$/, async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const page = Number(req.path.match(/^\/sitemap-(\d+)\.xml$/)?.[1] || '1') - 1;
    res
      .status(200)
      .set({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      })
      .send(buildSitemapXml(getBaseUrl(req), snap, page));
  } catch {
    res
      .status(503)
      .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
      .type('text/plain')
      .send('Unable to generate sitemap shard.');
  }
});

app.get('/news-sitemap.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    const { xml, stats } = buildNewsSitemapResult(getBaseUrl(req), snap);
    const headers: Record<string, string> = {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300, must-revalidate',
      'X-News-Sitemap-Status': stats.isEmpty ? 'fallback' : 'ok',
      'X-News-Sitemap-Count': String(stats.recentNewsCount),
      'X-News-Sitemap-Recent': String(stats.recentNewsCount),
      'X-News-Sitemap-Older': String(stats.olderPublishedCount),
    };
    if (stats.isEmpty || stats.excludedCount > 0) {
      headers['X-News-Sitemap-Diagnostic'] = stats.diagnostic;
    }
    res.status(200).set(headers).send(xml);
  } catch (err) {
    console.warn('[TrendKhabar News Sitemap] No cached snapshot available during outage:', err instanceof Error ? err.message : err);
    res
      .status(503)
      .set({
        'Cache-Control': 'no-store',
        'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
        'X-News-Sitemap-Status': 'unavailable',
      })
      .type('text/plain')
      .send('Google News sitemap temporarily unavailable.');
  }
});

app.get('/llms.txt', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    res
      .status(200)
      .set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      })
      .send(buildLlmsTxt(getBaseUrl(req), snap));
  } catch {
    res
      .status(503)
      .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
      .type('text/plain')
      .send('Unable to generate llms.txt.');
  }
});

app.get('/llms-full.txt', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    res
      .status(200)
      .set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      })
      .send(buildLlmsFullTxt(getBaseUrl(req), snap));
  } catch {
    res
      .status(503)
      .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
      .type('text/plain')
      .send('Unable to generate llms-full.txt.');
  }
});

app.get('/feed.xml', (req, res) => {
  res.redirect(301, `${getBaseUrl(req)}/rss.xml`);
});

app.get('/rss.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot(undefined, { env: process.env });
    res
      .status(200)
      .set({
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      })
      .send(buildRssXml(getBaseUrl(req), snap));
  } catch (err) {
    console.warn('[TrendKhabar RSS] No cached snapshot available during outage:', err instanceof Error ? err.message : err);
    res
      .status(503)
      .set({ 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) })
      .type('text/plain')
      .send('RSS feed temporarily unavailable.');
  }
});

const CRAWLER_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/news-sitemap.xml',
  '/rss.xml',
  '/llms.txt',
  '/llms-full.txt',
]);

const STATIC_ASSET_EXT_RE =
  /\.(?:ico|png|jpe?g|webp|avif|gif|svg|js|mjs|css|map|json|woff2?|ttf|otf|txt|xml)$/i;

const ARTICLE_ROUTE_RE =
  /^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\//i;

function shouldSkipSeoSnapshot(cleanPath: string): boolean {
  const lower = cleanPath.toLowerCase();
  if (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/login' ||
    lower === '/submit-article' ||
    lower === '/auth/supabase-callback'
  ) {
    return true;
  }
  if (lower.startsWith('/.well-known/')) return true;
  return STATIC_ASSET_EXT_RE.test(lower);
}

function isPublicSsrCacheablePath(cleanPath: string): boolean {
  const lower = cleanPath.toLowerCase();
  if (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/login' ||
    lower === '/submit-article' ||
    lower === '/search' ||
    lower === '/auth' ||
    lower.startsWith('/auth/') ||
    lower === '/author/admin' ||
    lower.startsWith('/.well-known/')
  ) {
    return false;
  }
  return !STATIC_ASSET_EXT_RE.test(lower);
}

function normalizeExpressCacheKey(cleanPath: string, originalUrl: string): string {
  const qIdx = originalUrl.indexOf('?');
  if (qIdx < 0) return cleanPath;
  const rawParams = new URLSearchParams(originalUrl.slice(qIdx + 1));
  const params = new URLSearchParams();
  const page = rawParams.get('page');
  if (page && /^[1-9]\d*$/.test(page) && page !== '1') {
    params.set('page', page);
  }
  if (cleanPath === '/trending') {
    const sort = rawParams.get('sort');
    if (sort === 'most_viewed' || sort === 'editors_choice') {
      params.set('sort', sort);
    }
  }
  const qs = params.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.get('*', async (req, res, next) => {
      const cleanPath = req.originalUrl.split('?')[0];
      if (CRAWLER_PATHS.has(cleanPath) || cleanPath.startsWith('/api/')) {
        return next();
      }
      if (/\.(?:xml|txt)$/i.test(cleanPath)) {
        res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not Found');
        return;
      }
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        const template = fs.readFileSync(indexPath, 'utf-8');
        const skipSnapshot = shouldSkipSeoSnapshot(cleanPath);
        const [transformed, snap] = await Promise.all([
          vite.transformIndexHtml(req.originalUrl, template),
          skipSnapshot ? Promise.resolve(null) : getPublicSeoSnapshot(undefined, { env: process.env }).catch(() => null),
        ]);
        if (cleanPath.toLowerCase() === '/author/admin') {
          const targetAuthorSlug = authorToSlug(snap?.settings.defaultAuthorName || '');
          const qsIndex = req.originalUrl.indexOf('?');
          const suffix = qsIndex >= 0 ? req.originalUrl.slice(qsIndex) : '';
          res.redirect(301, `/author/${targetAuthorSlug}${suffix}`);
          return;
        }
        if (!snap && ARTICLE_ROUTE_RE.test(cleanPath)) {
          res
            .status(503)
            .set({
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
            })
            .end(buildTemporaryUnavailableHtml(cleanPath));
          return;
        }
        const httpStatus = snap ? resolveRouteHttpStatus(cleanPath, snap) : 200;
        const exists = httpStatus === 200;
        const finalHtml = snap
          ? await injectSeoIntoHtml(transformed, req.originalUrl, getBaseUrl(req), snap, !exists, process.env)
          : injectFallbackCanonicalIntoHtml(transformed, req.originalUrl);
        const lowerClean = cleanPath.toLowerCase();
        const isPrivateNoIndex =
          lowerClean === '/admin' ||
          lowerClean.startsWith('/admin/') ||
          lowerClean === '/login' ||
          lowerClean === '/auth/supabase-callback';
        const devHeaders: Record<string, string> = {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': isPrivateNoIndex || lowerClean === '/submit-article' ? 'no-store, private' : 'no-store',
        };
        if (isPrivateNoIndex) {
          devHeaders['X-Robots-Tag'] = 'noindex, nofollow';
        } else if (httpStatus === 404 || httpStatus === 410) {
          devHeaders['X-Robots-Tag'] = 'noindex, follow';
        }
        res
          .status(httpStatus)
          .set(devHeaders)
          .end(finalHtml);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false, maxAge: '1y', immutable: true }));
    app.get('*', async (req, res, next) => {
      const cleanPath = req.originalUrl.split('?')[0];
      if (CRAWLER_PATHS.has(cleanPath) || cleanPath.startsWith('/api/')) {
        return next();
      }
      if (/\.(?:xml|txt)$/i.test(cleanPath)) {
        res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not Found');
        return;
      }
      if (cleanPath.startsWith('/assets/')) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
      const indexHtmlPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(404).send('Build output not found.');
        return;
      }
      try {
        const rawHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
        const snap = shouldSkipSeoSnapshot(cleanPath)
          ? null
          : await getPublicSeoSnapshot(undefined, { env: process.env }).catch(() => null);
        if (cleanPath.toLowerCase() === '/author/admin') {
          const targetAuthorSlug = authorToSlug(snap?.settings.defaultAuthorName || '');
          const qsIndex = req.originalUrl.indexOf('?');
          const suffix = qsIndex >= 0 ? req.originalUrl.slice(qsIndex) : '';
          res.redirect(301, `/author/${targetAuthorSlug}${suffix}`);
          return;
        }
        if (!snap && ARTICLE_ROUTE_RE.test(cleanPath)) {
          res
            .status(503)
            .set({
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
            })
            .end(buildTemporaryUnavailableHtml(cleanPath));
          return;
        }
        const lowerCleanProd = cleanPath.toLowerCase();
        const isAdmin =
          lowerCleanProd === '/admin' ||
          lowerCleanProd.startsWith('/admin/') ||
          lowerCleanProd === '/login' ||
          lowerCleanProd === '/auth/supabase-callback';
        const baseUrl = getBaseUrl(req);
        const httpStatus = snap ? resolveRouteHttpStatus(cleanPath, snap) : 200;
        const exists = httpStatus === 200;
        const shouldCacheResponse = Boolean(snap && !snap.degraded && exists && isPublicSsrCacheablePath(cleanPath));
        const normalizedKey = shouldCacheResponse ? normalizeExpressCacheKey(cleanPath, req.originalUrl) : '';
        const cacheKey = shouldCacheResponse && snap ? `${snap.fetchedAtMs}:${baseUrl}:${normalizedKey}` : '';
        let finalHtml = cacheKey ? getCachedSsrHtml(cacheKey) : null;
        if (!finalHtml) {
          finalHtml = snap
            ? await injectSeoIntoHtml(rawHtml, req.originalUrl, baseUrl, snap, !exists, process.env)
            : injectFallbackCanonicalIntoHtml(rawHtml, req.originalUrl);
          if (cacheKey && finalHtml) {
            setCachedSsrHtml(cacheKey, finalHtml);
          }
        }
        const headers: Record<string, string> = {
          'Content-Type': 'text/html; charset=utf-8',
        };
        if (shouldCacheResponse && snap) {
          const etag = `W/"${snap.fetchedAtMs}-${Buffer.from(normalizedKey).toString('base64url').slice(0, 16)}"`;
          headers['ETag'] = etag;
          headers['Cache-Control'] = 'public, max-age=0, s-maxage=30, stale-while-revalidate=60, must-revalidate';
          if (req.headers['if-none-match'] === etag) {
            res.status(304).set(headers).end();
            return;
          }
        } else {
          headers['Cache-Control'] = isAdmin ? 'no-store, private' : 'no-store';
          if (isAdmin) {
            headers['X-Robots-Tag'] = 'noindex, nofollow';
          } else if (httpStatus === 404 || httpStatus === 410) {
            headers['X-Robots-Tag'] = 'noindex, follow';
          }
        }
        res
          .status(httpStatus)
          .set(headers)
          .end(finalHtml);
      } catch {
        const isAdminFallback = cleanPath.toLowerCase() === '/admin' || cleanPath.toLowerCase().startsWith('/admin/');
        const rawHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
        res
          .status(200)
          .set({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': isAdminFallback ? 'no-store, private' : 'no-store',
            ...(isAdminFallback ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
          })
          .end(injectFallbackCanonicalIntoHtml(rawHtml, req.originalUrl));
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
