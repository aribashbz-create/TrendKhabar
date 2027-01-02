import {
  FirestoreQuotaError,
  type PublicCatalogSnapshot,
  type SharedSnapshotCacheAdapter,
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
} from '../server/seoService.ts';
import {
  type RuntimeEnvBindingMap,
  type RuntimeEnvMap,
  appendSitemapSubmissionLog,
  checkGoogleConnectionsHealth,
  fetchGa4RealtimeSnapshot,
  fetchGa4TrafficSnapshot,
  loadCachedSeoReport,
  loadWorkflowTelemetry,
  resolveRuntimeEnvMap,
  runFullSeoSync,
  saveWorkflowTelemetry,
  submitSitemapsToGsc,
} from '../server/googleAnalyticsGsc.ts';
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
  type SupabaseEnvMap,
} from '../server/supabaseAdapter.ts';
import {
  executePublishingSeoWorkflow,
  runScheduledSeoMaintenance,
  type PublishingWorkflowAction,
} from '../server/seoWorkflow.ts';
import {
  resolvePublicSupabaseConfigPayload,
  verifySupabaseUserFromHeader,
  type ServerEnvMap,
} from '../server/supabaseAuth.ts';
import {
  type AdminEnvBindingMap,
  type VerifiedAdminSession,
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
} from '../server/adminAuth.ts';
import {
  approveUserSubmission,
  createUserSubmission,
  listPublicSupabaseCategories,
  listUserSubmissions,
  rejectUserSubmission,
  updateUserSubmission,
  type SubmissionInputPayload,
} from '../server/submissionsService.ts';
import type { SitemapHealthReport } from '../src/types/news.ts';

type PagesContext = {
  request: Request;
  env: RuntimeEnvBindingMap;
  next: () => Promise<Response>;
  waitUntil?: (promise: Promise<unknown>) => void;
};

const securityHeaders = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()',
  'Content-Security-Policy-Report-Only': "default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://pagead2.googlesyndication.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https://firebasestorage.googleapis.com https://*.supabase.co; connect-src 'self' https://*.supabase.co https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firebaseinstallations.googleapis.com https://firebasestorage.googleapis.com https://www.googleapis.com https://oauth2.googleapis.com https://analyticsdata.googleapis.com https://www.google-analytics.com https://region1.google-analytics.com https://searchconsole.googleapis.com; frame-src 'self' https://www.googletagmanager.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://accounts.google.com; frame-ancestors 'self'; form-action 'self' https://accounts.google.com; media-src 'self' blob: data:; worker-src 'self' blob:; upgrade-insecure-requests",
};

function getDefaultEdgeCache(): Cache | null {
  if (typeof caches !== 'undefined' && 'default' in caches) {
    return (caches as unknown as { default: Cache }).default;
  }
  return null;
}

let inMemoryEdgeGen = 'v1';

async function getEdgeCacheGeneration(edgeCache: Cache | null, origin: string): Promise<string> {
  if (!edgeCache) return inMemoryEdgeGen;
  const genUrl = `${origin}/__tk_internal_cache/edge-gen-v1`;
  try {
    const res = await edgeCache.match(genUrl);
    if (res && res.ok) {
      const val = (await res.text()).trim();
      if (val) {
        inMemoryEdgeGen = val;
        return val;
      }
    }
  } catch {
    // Fall back to isolate generation
  }
  return inMemoryEdgeGen;
}

async function bumpEdgeCacheGeneration(edgeCache: Cache | null, origin: string): Promise<string> {
  const nextGen = `g-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  inMemoryEdgeGen = nextGen;
  if (!edgeCache) return nextGen;
  const genUrl = `${origin}/__tk_internal_cache/edge-gen-v1`;
  await edgeCache
    .put(
      genUrl,
      new Response(nextGen, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
        },
      }),
    )
    .catch(() => {});
  return nextGen;
}

function createSharedSnapshotCacheAdapter(
  edgeCache: Cache | null,
  origin: string,
  edgeGen: string,
  waitUntil?: (promise: Promise<unknown>) => void,
): SharedSnapshotCacheAdapter | undefined {
  if (!edgeCache) return undefined;
  const snapshotUrl = `${origin}/__tk_internal_cache/public-snapshot-${edgeGen}.json`;
  return {
    match: async () => {
      const hit = await edgeCache.match(snapshotUrl).catch(() => undefined);
      if (!hit || !hit.ok) return null;
      const parsed = (await hit.json().catch(() => null)) as PublicCatalogSnapshot | null;
      if (!parsed || !Array.isArray(parsed.posts) || typeof parsed.fetchedAtMs !== 'number') {
        return null;
      }
      return parsed;
    },
    put: async (snapshot: PublicCatalogSnapshot) => {
      if (snapshot.degraded) return;
      const res = new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
        },
      });
      const putPromise = edgeCache.put(snapshotUrl, res).catch(() => {});
      if (waitUntil) waitUntil(putPromise);
      await putPromise;
    },
  };
}

function normalizePublicCachePathAndSearch(pathname: string, url: URL): string {
  const params = new URLSearchParams();
  const page = url.searchParams.get('page');
  if (page && /^[1-9]\d*$/.test(page) && page !== '1') {
    params.set('page', page);
  }
  if (pathname === '/trending') {
    const sort = url.searchParams.get('sort');
    if (sort === 'most_viewed' || sort === 'editors_choice') {
      params.set('sort', sort);
    }
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function isPublicHtmlCacheablePath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/login' ||
    lower === '/submit-article' ||
    lower === '/search' ||
    lower === '/auth' ||
    lower.startsWith('/auth/') ||
    lower.startsWith('/api/') ||
    lower.startsWith('/assets/') ||
    lower.startsWith('/__tk_internal_cache/') ||
    lower.startsWith('/.well-known/')
  ) {
    return false;
  }
  if (lower === '/author/admin') return false;
  return !/\.(?:ico|png|jpe?g|webp|avif|gif|svg|js|mjs|css|map|json|woff2?|ttf|otf|txt|xml)$/i.test(lower);
}

function shouldSkipSeoSnapshot(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/login' ||
    lower === '/submit-article' ||
    lower === '/auth' ||
    lower.startsWith('/auth/') ||
    lower.startsWith('/.well-known/')
  ) {
    return true;
  }
  return /\.(?:ico|png|jpe?g|webp|avif|gif|svg|js|mjs|css|map|json|woff2?|ttf|otf|txt|xml)$/i.test(lower);
}

function computeWeakEtag(edgeGen: string, keyText: string): string {
  let hash = 2166136261;
  for (let i = 0; i < keyText.length; i += 1) {
    hash ^= keyText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `W/"${edgeGen}-${(hash >>> 0).toString(36)}"`;
}

function applySecurityHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    headers.set('X-Frame-Options', 'DENY');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const result = new Headers(headers);
  result.set('Content-Type', 'application/json; charset=utf-8');
  result.set('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(securityHeaders)) result.set(name, value);
  return new Response(JSON.stringify(data), { status, headers: result });
}

interface CronSyncRunResult {
  ok: true;
  syncedAtMs: number;
  promotedScheduledCount: number;
  articlesInspected: number;
  sitemapSubmission: { status: string; skippedDuplicate: boolean; message: string };
  sitemapHealth: SitemapHealthReport;
  retrySummary: { processed: number; completed: number; rescheduled: number; exhausted: number };
  cleanupSummary: { purgedEvents: number; purgedTasks: number; purgedAlerts: number; totalPurged: number };
  message: string;
}

let inFlightCronSync: Promise<CronSyncRunResult> | null = null;

function isTrustedRequest(request: Request): boolean {
  if (request.headers.get('X-Requested-With') === 'XMLHttpRequest') {
    return true;
  }
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const candidates = [
      ...(request.headers.get('X-Forwarded-Host') || '').split(','),
      request.headers.get('Host') || '',
      new URL(request.url).host,
    ]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    return candidates.includes(originHost);
  } catch {
    return false;
  }
}

const PUBLIC_SUBMISSION_RATE_WINDOW_MS = 60_000;
const PUBLIC_SUBMISSION_RATE_MAX_BUCKETS = 5_000;
const publicSubmissionRateBuckets = new Map<string, number[]>();

/**
 * Best-effort per-isolate limiter for Cloudflare Pages public submissions.
 * Prefer CF-Connecting-IP because Cloudflare supplies it at the edge; the
 * in-memory bucket is intentionally bounded and complements edge rate rules.
 */
function consumePublicSubmissionRateLimit(
  request: Request,
  endpoint: 'newsletter' | 'comment' | 'article-submit' | 'article-edit',
  maxRequests: number,
  windowMs = PUBLIC_SUBMISSION_RATE_WINDOW_MS,
): number {
  // CF-Connecting-IP is injected by Cloudflare. Do not trust client-supplied
  // forwarding headers as rate-limit identities when that edge value is absent.
  const clientIp = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
  const key = `${endpoint}:${clientIp}`;
  const now = Date.now();
  const recent = (publicSubmissionRateBuckets.get(key) || []).filter(
    (timestamp) => now - timestamp < windowMs,
  );

  if (recent.length >= maxRequests) {
    publicSubmissionRateBuckets.set(key, recent);
    return Math.max(
      1,
      Math.ceil((windowMs - (now - recent[0])) / 1000),
    );
  }

  recent.push(now);
  publicSubmissionRateBuckets.set(key, recent);

  if (publicSubmissionRateBuckets.size > PUBLIC_SUBMISSION_RATE_MAX_BUCKETS) {
    for (const [bucketKey, timestamps] of publicSubmissionRateBuckets.entries()) {
      if (timestamps.every((timestamp) => now - timestamp >= PUBLIC_SUBMISSION_RATE_WINDOW_MS)) {
        publicSubmissionRateBuckets.delete(bucketKey);
      }
      if (publicSubmissionRateBuckets.size <= PUBLIC_SUBMISSION_RATE_MAX_BUCKETS) break;
    }
    while (publicSubmissionRateBuckets.size > PUBLIC_SUBMISSION_RATE_MAX_BUCKETS) {
      const oldestKey = publicSubmissionRateBuckets.keys().next().value;
      if (!oldestKey) break;
      publicSubmissionRateBuckets.delete(oldestKey);
    }
  }

  return 0;
}

async function readBoundedJsonBody(
  request: Request,
  maxBytes = 8 * 1024,
): Promise<{ data: Record<string, unknown> | null; error: 'too-large' | 'invalid' | null }> {
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    return { data: null, error: 'too-large' };
  }

  if (!request.body) return { data: {}, error: null };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { data: null, error: 'too-large' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { data: parsed as Record<string, unknown>, error: null };
    }
    return { data: {}, error: null };
  } catch {
    return { data: null, error: 'invalid' };
  }
}

async function requireAdminSession(
  request: Request,
  env?: AdminEnvBindingMap,
): Promise<{ session: VerifiedAdminSession } | { errorResponse: Response }> {
  const { session, configured } = await verifyAdminSessionFromRequest(request, env);
  if (!configured) {
    return {
      errorResponse: json(
        { error: 'Admin authentication is temporarily unavailable.' },
        503,
      ),
    };
  }
  if (!session) {
    return {
      errorResponse: json({ error: 'Authorized administrator session required.' }, 401),
    };
  }
  return { session };
}

function makeVerifiedCutoverAdmin(session: VerifiedAdminSession) {
  return async () => ({ uid: session.uid, email: session.email });
}

async function timingSafeSecretMatch(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode('TrendKhabar-Cron-Secret-Comparison-v1'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const expectedSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(expected));
  return crypto.subtle.verify('HMAC', key, expectedSignature, encoder.encode(actual));
}

type CronCaller = 'cron' | 'admin' | null;

async function isAuthorizedCronCaller(
  request: Request,
  env: RuntimeEnvMap,
  adminEnv?: AdminEnvBindingMap,
): Promise<CronCaller> {
  const cronSecret = (env.CRON_SECRET || '').trim();
  const authHeader = request.headers.get('Authorization') || '';
  const suppliedSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (cronSecret && suppliedSecret && await timingSafeSecretMatch(suppliedSecret, cronSecret)) {
    return 'cron';
  }

  // A missing CRON_SECRET disables shared-secret auth; a verified Cloudflare
  // admin session cookie remains the only permitted manual caller.
  const { session } = await verifyAdminSessionFromRequest(request, adminEnv);
  return session ? 'admin' : null;
}

async function handleApi(context: PagesContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const { pathname } = url;
  const needsGoogleEnv =
    pathname === '/api/seo/invalidate-cache' ||
    pathname === '/api/cron/seo-sync' ||
    pathname.startsWith('/api/admin/seo') ||
    pathname.startsWith('/api/admin/ga4/') ||
    pathname.startsWith('/api/admin/gsc/');
  const env = needsGoogleEnv ? (await resolveRuntimeEnvMap(context.env)) ?? {} : {};
  const supabaseEnv = (context.env || {}) as SupabaseEnvMap;
  const authEnv = (context.env || {}) as ServerEnvMap;
  const adminEnv = (context.env || {}) as AdminEnvBindingMap;
  const baseUrl = getBaseUrl(request, context.env);

  // Dedicated Cloudflare Admin Username/Password Authentication endpoints.
  // Completely separate from normal user Supabase Google OAuth login.
  if (pathname === '/api/admin/auth/login' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) {
      return json({ error: 'Forbidden cross-origin request.' }, 403);
    }
    const adminConfig = await resolveAdminAuthConfig(adminEnv);
    if (!adminConfig.configured) {
      return json(
        {
          ok: false,
          authenticated: false,
          configured: false,
          error: 'Admin authentication is temporarily unavailable.',
        },
        503,
      );
    }
    const retryAfter = consumeAdminLoginRateLimit(request);
    if (retryAfter > 0) {
      return json(
        { error: 'Too many login attempts. Please wait before trying again.' },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }
    const parsedBody = await readBoundedJsonBody(request, 4 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    const username = typeof parsedBody.data?.username === 'string' ? parsedBody.data.username : '';
    const password = typeof parsedBody.data?.password === 'string' ? parsedBody.data.password : '';
    if (!username.trim() || !password) {
      return json({ error: 'Invalid admin username or password.' }, 401);
    }
    const valid = await verifyAdminCredentials(username, password, adminConfig);
    if (!valid) {
      return json({ error: 'Invalid admin username or password.' }, 401);
    }
    clearAdminLoginRateLimitForRequest(request);
    const { token, payload } = await signAdminSessionToken(
      adminConfig.username,
      adminConfig.sessionSecret,
    );
    return json(
      {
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
      },
      200,
      {
        'Set-Cookie': buildAdminSessionSetCookieHeader(token),
        'Cache-Control': 'no-store',
      },
    );
  }

  if (pathname === '/api/admin/auth/session' && request.method === 'GET') {
    const { session, configured } = await verifyAdminSessionFromRequest(request, adminEnv);
    if (!configured) {
      return json(
        {
          authenticated: false,
          configured: false,
          error: 'Admin authentication is not configured.',
        },
        503,
        { 'Cache-Control': 'no-store' },
      );
    }
    if (!session) {
      return json(
        {
          authenticated: false,
          configured: true,
          error: 'Admin session required.',
        },
        401,
        { 'Cache-Control': 'no-store' },
      );
    }
    return json(
      {
        authenticated: true,
        configured: true,
        admin: {
          uid: session.uid,
          username: session.username,
          displayName: session.displayName,
          role: session.role,
          expiresAt: new Date(session.exp * 1000).toISOString(),
        },
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  if (pathname === '/api/admin/auth/logout' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) {
      return json({ error: 'Forbidden cross-origin request.' }, 403);
    }
    const { session } = await verifyAdminSessionFromRequest(request, adminEnv);
    if (session) {
      revokeAdminSessionId(session.jti, session.exp);
    }
    return json(
      { ok: true, authenticated: false },
      200,
      {
        'Set-Cookie': buildAdminSessionClearCookieHeader(),
        'Cache-Control': 'no-store',
      },
    );
  }

  if (pathname === '/api/guest-posts/invalidate') {
    return json(
      { error: 'Anonymous guest submissions are disabled. Please sign in with Google at /submit-article.' },
      410,
    );
  }

  // Public, browser-safe Supabase client configuration read directly from Cloudflare env.
  // Never exposes SUPABASE_SERVICE_ROLE_KEY or AUTHORIZED_ADMIN_EMAILS.
  if (pathname === '/api/auth/supabase-config' && request.method === 'GET') {
    const payload = await resolvePublicSupabaseConfigPayload(authEnv);
    return json(payload, 200, { 'Cache-Control': 'no-store' });
  }

  if (pathname === '/api/auth/me' && request.method === 'GET') {
    const user = await verifySupabaseUserFromHeader(
      request.headers.get('Authorization') || undefined,
      { env: authEnv },
    );
    if (!user) {
      return json({ error: 'Valid Supabase Google session required.' }, 401);
    }
    return json(
      {
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          avatarUrl: user.avatarUrl,
          provider: user.provider,
          isAdmin: user.isAdmin,
        },
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  if (pathname === '/api/public/categories' && request.method === 'GET') {
    try {
      const categories = await listPublicSupabaseCategories({ env: authEnv });
      return json(
        { categories },
        200,
        { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=120' },
      );
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load categories from Supabase.' }, 502);
    }
  }

  if (pathname === '/api/submissions/mine' && request.method === 'GET') {
    const user = await verifySupabaseUserFromHeader(
      request.headers.get('Authorization') || undefined,
      { env: authEnv },
    );
    if (!user) {
      return json({ error: 'Please sign in with Google to view your submitted articles.' }, 401);
    }
    try {
      const submissions = await listUserSubmissions({ user, env: authEnv });
      return json({ submissions }, 200, { 'Cache-Control': 'no-store' });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load your submitted articles.' }, 502);
    }
  }

  if (pathname === '/api/submissions' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const user = await verifySupabaseUserFromHeader(
      request.headers.get('Authorization') || undefined,
      { env: authEnv },
    );
    if (!user) {
      return json({ error: 'Please sign in with Google to submit an article.' }, 401);
    }
    const retryAfter = consumePublicSubmissionRateLimit(request, 'article-submit', 5, 15 * 60_000);
    if (retryAfter > 0) {
      return json(
        { error: 'You have reached the submission rate limit. Please wait before trying again.' },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }
    const parsedBody = await readBoundedJsonBody(request, 2 * 1024 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    try {
      const submission = await createUserSubmission({
        user,
        payload: (parsedBody.data || {}) as unknown as SubmissionInputPayload,
        env: authEnv,
      });
      return json({ ok: true, submission }, 201);
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json(
        { error: err instanceof Error ? err.message : 'Unable to submit article right now.' },
        502,
      );
    }
  }

  const submissionIdMatch = pathname.match(/^\/api\/submissions\/([^/]+)$/);
  if (submissionIdMatch && request.method === 'PUT') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const user = await verifySupabaseUserFromHeader(
      request.headers.get('Authorization') || undefined,
      { env: authEnv },
    );
    if (!user) {
      return json({ error: 'Please sign in with Google to edit your submission.' }, 401);
    }
    const retryAfter = consumePublicSubmissionRateLimit(request, 'article-edit', 10, 15 * 60_000);
    if (retryAfter > 0) {
      return json(
        { error: 'Too many edits in a short period. Please wait before trying again.' },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }
    const parsedBody = await readBoundedJsonBody(request, 2 * 1024 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    try {
      const submission = await updateUserSubmission({
        user,
        submissionId: decodeURIComponent(submissionIdMatch[1]),
        payload: (parsedBody.data || {}) as unknown as SubmissionInputPayload,
        env: authEnv,
      });
      return json({ ok: true, submission });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json(
        { error: err instanceof Error ? err.message : 'Unable to update submission right now.' },
        502,
      );
    }
  }

  const adminSubmissionApproveMatch = pathname.match(/^\/api\/admin\/submissions\/([^/]+)\/approve$/);
  if (adminSubmissionApproveMatch && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const row = await approveUserSubmission({
        admin: { id: adminCheck.session.uid },
        submissionId: decodeURIComponent(adminSubmissionApproveMatch[1]),
        env: authEnv,
      });
      const slug = typeof row.slug === 'string' ? row.slug : '';
      if (slug) clearDeletedSlug(slug);
      invalidateSeoSnapshotCache();
      await bumpEdgeCacheGeneration(getDefaultEdgeCache(), url.origin);
      return json({ ok: true, row });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to approve submission.' }, 502);
    }
  }

  const adminSubmissionRejectMatch = pathname.match(/^\/api\/admin\/submissions\/([^/]+)\/reject$/);
  if (adminSubmissionRejectMatch && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 8 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    try {
      const reason = typeof parsedBody.data?.reason === 'string' ? parsedBody.data.reason : '';
      const row = await rejectUserSubmission({
        admin: { id: adminCheck.session.uid },
        submissionId: decodeURIComponent(adminSubmissionRejectMatch[1]),
        reason,
        env: authEnv,
      });
      invalidateSeoSnapshotCache();
      await bumpEdgeCacheGeneration(getDefaultEdgeCache(), url.origin);
      return json({ ok: true, row });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to reject submission.' }, 502);
    }
  }

  if (pathname === '/api/seo/invalidate-cache' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request);
    if (parsedBody.error === 'too-large') {
      return json({ error: 'Request body is too large.' }, 413);
    }
    if (parsedBody.error === 'invalid') {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    const body = parsedBody.data as { submitGsc?: unknown; trigger?: unknown };
    invalidateSeoSnapshotCache();
    const edgeCache = getDefaultEdgeCache();
    const nextEdgeGen = await bumpEdgeCacheGeneration(edgeCache, url.origin);
    const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
      edgeCache,
      url.origin,
      nextEdgeGen,
      context.waitUntil?.bind(context),
    );

    let gscResult: unknown = null;
    let gscError: string | undefined;
    const shouldSubmitGsc = url.searchParams.get('submitGsc') === '1' || Boolean(body.submitGsc);
    if (shouldSubmitGsc) {
      try {
        const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv }).catch(() => null);
        const trigger = typeof body.trigger === 'string' ? body.trigger : 'cache-invalidation';
        const entry = await submitSitemapsToGsc(baseUrl, trigger, env, snap?.settings);
        await appendSitemapSubmissionLog(entry, { env });
        gscResult = entry;
      } catch (gscErr) {
        gscError = gscErr instanceof Error ? gscErr.message : 'Google Search Console submission failed.';
        console.warn('[TrendKhabar Invalidate Cache] GSC submit failed non-blockingly:', gscError);
      }
    }
    return json({ ok: true, cacheInvalidated: true, gsc: gscResult, ...(gscError ? { gscError } : {}) });
  }

  if (pathname === '/api/admin/seo/health' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
      const health = await checkGoogleConnectionsHealth(env, settingsFallback || undefined);
      return json(health);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Unable to check Google connections health.' }, 500);
    }
  }

  if (pathname === '/api/admin/seo-reports' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
      const report = await loadCachedSeoReport({
        env,
        settingsFallback: settingsFallback || undefined,
      });
      return json(report);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Unable to load SEO reports.' }, 500);
    }
  }

  if (pathname === '/api/admin/seo-reports/sync' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const edgeCache = getDefaultEdgeCache();
      const edgeGen = await getEdgeCacheGeneration(edgeCache, url.origin);
      const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
        edgeCache,
        url.origin,
        edgeGen,
        context.waitUntil?.bind(context),
      );
      const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
      const report = await runFullSeoSync({
        baseUrl,
        articles: snap.posts,
        settingsFallback: snap.settings,
        env,
      });
      return json(report);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'SEO reports sync failed.' }, 500);
    }
  }

  if (pathname === '/api/admin/ga4/realtime' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
      const snapshot = await fetchGa4RealtimeSnapshot(env, settingsFallback || undefined);
      return json(snapshot);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Unable to fetch GA4 Realtime.' }, 500);
    }
  }

  if (pathname === '/api/admin/ga4/traffic' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const settingsFallback = await getPublicSiteSettingsCached().catch(() => null);
      const snapshot = await fetchGa4TrafficSnapshot(env, settingsFallback || undefined);
      return json(snapshot);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Unable to fetch GA4 traffic.' }, 500);
    }
  }

  if (pathname === '/api/admin/gsc/submit-sitemaps' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request);
    if (parsedBody.error === 'too-large') {
      return json({ error: 'Request body is too large.' }, 413);
    }
    if (parsedBody.error === 'invalid') {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    try {
      invalidateSeoSnapshotCache();
      const edgeCache = getDefaultEdgeCache();
      const nextEdgeGen = await bumpEdgeCacheGeneration(edgeCache, url.origin);
      const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
        edgeCache,
        url.origin,
        nextEdgeGen,
        context.waitUntil?.bind(context),
      );
      const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv }).catch(() => null);
      const body = parsedBody.data as { trigger?: unknown };
      const trigger = typeof body.trigger === 'string' ? body.trigger : 'manual';
      const entry = await submitSitemapsToGsc(baseUrl, trigger, env, snap?.settings);
      await appendSitemapSubmissionLog(entry, { env });
      return json({ ok: true, entry });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Unable to submit sitemaps.' }, 500);
    }
  }

  if (pathname === '/api/admin/seo/publish-workflow' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 256 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    const body = parsedBody.data as {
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
      invalidateSeoSnapshotCache();
      const edgeCache = getDefaultEdgeCache();
      await bumpEdgeCacheGeneration(edgeCache, url.origin);
      const rawSlug =
        typeof body.slug === 'string'
          ? body.slug
          : typeof body.article?.slug === 'string'
            ? body.article.slug
            : '';
      const cleanSlug = rawSlug.trim().toLowerCase();
      if (cleanSlug) {
        if (action === 'delete') {
          markSlugDeleted(cleanSlug);
        } else {
          clearDeletedSlug(cleanSlug);
        }
        if (edgeCache) {
          const goneCacheUrl = `${url.origin}/__tk_internal_cache/gone/${encodeURIComponent(cleanSlug)}`;
          if (action === 'delete') {
            await edgeCache
              .put(goneCacheUrl, new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=2592000' } }))
              .catch(() => {});
          } else {
            await edgeCache.delete(goneCacheUrl).catch(() => {});
          }
        }
      }
      const result = await executePublishingSeoWorkflow({
        action,
        slug: cleanSlug || undefined,
        postId: typeof body.postId === 'string' ? body.postId : undefined,
        article:
          body.article && typeof body.article === 'object'
            ? (body.article as unknown as Parameters<typeof executePublishingSeoWorkflow>[0]['article'])
            : undefined,
        baseUrl,
        env,
        supabaseEnv: (context.env || {}) as SupabaseEnvMap,
        forceGscSubmit: Boolean(body.forceGscSubmit),
      });
      return json(result, result.blocked ? 422 : 200);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Publishing SEO workflow failed.' }, 500);
    }
  }

  if (pathname === '/api/admin/seo/health-check' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      invalidateSeoSnapshotCache();
      const edgeCache = getDefaultEdgeCache();
      const nextEdgeGen = await bumpEdgeCacheGeneration(edgeCache, url.origin);
      const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
        edgeCache,
        url.origin,
        nextEdgeGen,
        context.waitUntil?.bind(context),
      );
      const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
      const sitemapHealth = auditXmlSitemapsAndRobots(baseUrl, snap);
      const authOpts = { env };
      const current = await loadWorkflowTelemetry(authOpts);
      const updatedTelemetry = await saveWorkflowTelemetry({ ...current, sitemapHealth }, authOpts);
      return json({ ok: true, sitemapHealth, telemetry: updatedTelemetry });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Sitemap health check failed.' }, 500);
    }
  }

  if (pathname === '/api/admin/seo/retry-tasks' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const result = await runScheduledSeoMaintenance({
        baseUrl,
        source: 'admin-retry-trigger',
        env,
        supabaseEnv: (context.env || {}) as SupabaseEnvMap,
        retryBaseDelayMs: 1_000,
      });
      return json(result);
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : 'Retry queue processing failed.' }, 500);
    }
  }

  if (pathname === '/api/cron/seo-sync') {
    if (request.method !== 'POST' && request.method !== 'GET') {
      return json({ error: 'Method not allowed.' }, 405);
    }
    const cronCaller = await isAuthorizedCronCaller(request, env, adminEnv);
    if (!cronCaller) {
      return json({ error: 'Unauthorized: invalid or missing CRON_SECRET / admin session.' }, 401);
    }
    if (inFlightCronSync) {
      try {
        const sharedResult = await inFlightCronSync;
        return json({ ...sharedResult, deduplicated: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Scheduled SEO maintenance failed.';
        return json({ error: msg }, 500);
      }
    }
    const runPromise = (async (): Promise<CronSyncRunResult> => {
      invalidateSeoSnapshotCache();
      const edgeCache = getDefaultEdgeCache();
      await bumpEdgeCacheGeneration(edgeCache, url.origin);
      const result = await runScheduledSeoMaintenance({
        baseUrl,
        source: cronCaller === 'admin' ? 'admin-cron-trigger' : 'cloudflare-cron-trigger',
        env,
        supabaseEnv: (context.env || {}) as SupabaseEnvMap,
      });
      return {
        ok: true,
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
      if (inFlightCronSync === runPromise) {
        inFlightCronSync = null;
      }
    });
    inFlightCronSync = runPromise;
    try {
      const payload = await runPromise;
      return json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scheduled SEO maintenance failed.';
      console.error('[TrendKhabar SEO Cron]', msg);
      return json({ error: msg }, 500);
    }
  }

  if (pathname === '/api/newsletter/subscribe' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const retryAfter = consumePublicSubmissionRateLimit(request, 'newsletter', 5);
    if (retryAfter > 0) {
      return json(
        { error: 'Too many subscription attempts. Please wait before trying again.' },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }
    const parsedBody = await readBoundedJsonBody(request);
    if (parsedBody.error === 'too-large') {
      return json({ error: 'Request body is too large.' }, 413);
    }
    if (parsedBody.error === 'invalid') {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    const body = parsedBody.data as {
      email?: unknown;
      source?: unknown;
      website?: unknown;
    };
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      return json({ ok: true, message: 'Confirmed — you are subscribed to The Morning Dispatch.' });
    }
    const email = typeof body.email === 'string' ? body.email : '';
    const source = typeof body.source === 'string' ? body.source : 'homepage';
    try {
      await createNewsletterSignupDoc(email, source);
      return json({ ok: true, message: 'Confirmed — you are subscribed to The Morning Dispatch.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Subscription failed. Please try again.';
      const status = msg.toLowerCase().includes('valid email') ? 400 : 502;
      return json({ error: msg }, status);
    }
  }
  if (pathname === '/api/comments/submit' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const retryAfter = consumePublicSubmissionRateLimit(request, 'comment', 4);
    if (retryAfter > 0) {
      return json(
        { error: 'Too many comments submitted. Please wait before trying again.' },
        429,
        { 'Retry-After': String(retryAfter) },
      );
    }
    const parsedBody = await readBoundedJsonBody(request);
    if (parsedBody.error === 'too-large') {
      return json({ error: 'Request body is too large.' }, 413);
    }
    if (parsedBody.error === 'invalid') {
      return json({ error: 'Invalid JSON request body.' }, 400);
    }
    const body = parsedBody.data as {
      postSlug?: unknown;
      postTitle?: unknown;
      authorName?: unknown;
      body?: unknown;
      website?: unknown;
    };
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      return json({ ok: true, message: 'Thank you — your comment has been submitted for review.' });
    }
    try {
      await createPendingCommentDoc({
        postSlug: typeof body.postSlug === 'string' ? body.postSlug : '',
        postTitle: typeof body.postTitle === 'string' ? body.postTitle : '',
        authorName: typeof body.authorName === 'string' ? body.authorName : '',
        body: typeof body.body === 'string' ? body.body : '',
      });
      return json(
        { ok: true, message: 'Thank you — your comment is awaiting editorial approval.' },
        201,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit comment.';
      const isClientErr = msg.includes('Please enter') || msg.includes('Invalid article');
      return json({ error: msg }, isClientErr ? 400 : 502);
    }
  }
  if (pathname.startsWith('/api/admin/indexing')) {
    return json({ error: 'Google Indexing API does not support ordinary news articles. Use XML sitemaps and Search Console crawling.' }, 410);
  }
  if (pathname === '/api/public/posts' && request.method === 'GET') {
    const edgeCache = getDefaultEdgeCache();
    const edgeGen = await getEdgeCacheGeneration(edgeCache, url.origin);
    const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
      edgeCache,
      url.origin,
      edgeGen,
      context.waitUntil?.bind(context),
    );
    try {
      const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
      const articles = snapshotToArticles(snap, Date.now(), false);
      return json(
        { articles, generatedAtMs: snap.fetchedAtMs },
        200,
        { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' },
      );
    } catch (err) {
      if (err instanceof FirestoreQuotaError) {
        return json(
          { error: 'Public catalog temporarily unavailable.' },
          503,
          { 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) },
        );
      }
      return json({ error: err instanceof Error ? err.message : 'Unable to load public articles.' }, 502);
    }
  }

  const publicPostViewMatch = pathname.match(/^\/api\/public\/posts\/([a-z0-9-]+)\/view$/i);
  if (publicPostViewMatch && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const slug = publicPostViewMatch[1].toLowerCase();
    try {
      const result = await incrementCutoverArticleView(slug, { env: supabaseEnv });
      if (!result.updated) {
        return json({ ok: false, error: 'Article not found in Supabase.' }, 404);
      }
      return json({ ok: true, backend: 'supabase', viewsCount: result.viewsCount });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to record article view.' }, 502);
    }
  }

  const publicPostSlugMatch = pathname.match(/^\/api\/public\/posts\/([a-z0-9-]+)$/i);
  if (publicPostSlugMatch && request.method === 'GET') {
    const slug = publicPostSlugMatch[1].toLowerCase();
    const edgeCache = getDefaultEdgeCache();
    const edgeGen = await getEdgeCacheGeneration(edgeCache, url.origin);
    const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
      edgeCache,
      url.origin,
      edgeGen,
      context.waitUntil?.bind(context),
    );
    try {
      const snap = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
      const articles = snapshotToArticles(snap, Date.now(), true);
      const article = articles.find((a) => a.slug.toLowerCase() === slug);
      if (!article) return json({ error: 'Article not found.' }, 404);
      return json(
        { article },
        200,
        { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' },
      );
    } catch (err) {
      if (err instanceof FirestoreQuotaError) {
        return json(
          { error: 'Article temporarily unavailable.' },
          503,
          { 'Cache-Control': 'no-store', 'Retry-After': String(getSeoQuotaRetryAfterSeconds()) },
        );
      }
      return json({ error: err instanceof Error ? err.message : 'Unable to load article.' }, 502);
    }
  }

  if (pathname === '/api/admin/posts' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const rawLimit = Number(url.searchParams.get('limit') || 500);
    try {
      const result = await listCutoverPosts({
        env: supabaseEnv,
        status: 'all',
        limit: Number.isFinite(rawLimit) ? rawLimit : 500,
      });
      return json({ configured: result.configured, rows: result.rows }, 200, { 'Cache-Control': 'no-store' });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load Supabase posts.' }, 502);
    }
  }

  if (pathname === '/api/admin/posts' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 3 * 1024 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    try {
      const saved = await upsertCutoverPost({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        payload: parsedBody.data as unknown as CutoverPostSaveInput,
      });
      clearDeletedSlug(saved.slug);
      invalidateSeoSnapshotCache();
      const edgeCache = getDefaultEdgeCache();
      await bumpEdgeCacheGeneration(edgeCache, url.origin);
      if (edgeCache && saved.slug) {
        await edgeCache
          .delete(`${url.origin}/__tk_internal_cache/gone/${encodeURIComponent(saved.slug)}`)
          .catch(() => {});
      }
      return json({ ok: true, id: saved.id, slug: saved.slug, row: saved.row });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: err instanceof Error ? err.message : 'Unable to save article in Supabase.' }, 502);
    }
  }

  const adminPostTrendingMatch = pathname.match(/^\/api\/admin\/posts\/([^/]+)\/trending$/);
  if (adminPostTrendingMatch && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 512 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    const body = parsedBody.data as {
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
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        idOrSlug: decodeURIComponent(adminPostTrendingMatch[1]),
        action,
        days: typeof body.days === 'number' ? body.days : undefined,
        existingPostFallback: body.existingPostFallback,
      });
      invalidateSeoSnapshotCache();
      await bumpEdgeCacheGeneration(getDefaultEdgeCache(), url.origin);
      return json({ ok: true, ...updated });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to update trending status.' }, 502);
    }
  }

  const adminPostIdMatch = pathname.match(/^\/api\/admin\/posts\/([^/]+)$/);
  if (adminPostIdMatch && request.method === 'DELETE') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    try {
      const result = await deleteCutoverPost({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        idOrSlug: decodeURIComponent(adminPostIdMatch[1]),
      });
      const edgeCache = getDefaultEdgeCache();
      if (result.slug) {
        markSlugDeleted(result.slug);
        if (edgeCache) {
          await edgeCache
            .put(
              `${url.origin}/__tk_internal_cache/gone/${encodeURIComponent(result.slug)}`,
              new Response('1', { status: 200, headers: { 'Cache-Control': 'public, max-age=2592000' } }),
            )
            .catch(() => {});
        }
      }
      invalidateSeoSnapshotCache();
      await bumpEdgeCacheGeneration(edgeCache, url.origin);
      return json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to delete article from Supabase.' }, 502);
    }
  }

  if (pathname === '/api/admin/media' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const rawLimit = Number(url.searchParams.get('limit') || 250);
    try {
      const rows = await listCutoverMediaAssets({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        limit: Number.isFinite(rawLimit) ? rawLimit : 250,
      });
      return json({ rows }, 200, { 'Cache-Control': 'no-store' });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load Supabase media assets.' }, 502);
    }
  }

  if (pathname === '/api/admin/media' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 32 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Request body is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    const body = parsedBody.data as {
      id?: string;
      filename?: string;
      mimeType?: string;
      url?: string;
      altText?: string;
      caption?: string;
    };
    try {
      const created = await addCutoverMediaAsset({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        input: {
          id: typeof body.id === 'string' ? body.id : undefined,
          filename: typeof body.filename === 'string' ? body.filename : 'image.jpg',
          mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg',
          url: typeof body.url === 'string' ? body.url : '',
          altText: typeof body.altText === 'string' ? body.altText : '',
          caption: typeof body.caption === 'string' ? body.caption : '',
        },
      });
      return json({ ok: true, ...created }, 201);
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to save media asset.' }, 502);
    }
  }

  if (pathname === '/api/admin/media/upload' && request.method === 'POST') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const parsedBody = await readBoundedJsonBody(request, 3 * 1024 * 1024);
    if (parsedBody.error === 'too-large') return json({ error: 'Image upload request is too large.' }, 413);
    if (parsedBody.error === 'invalid') return json({ error: 'Invalid JSON request body.' }, 400);
    const body = parsedBody.data as {
      filename?: unknown;
      mimeType?: unknown;
      dataBase64?: unknown;
      altText?: unknown;
      caption?: unknown;
      recordInMediaLibrary?: unknown;
    };
    try {
      const uploaded = await uploadCutoverMediaToStorage({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        filename: typeof body.filename === 'string' ? body.filename : 'image.webp',
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : '',
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
        altText: typeof body.altText === 'string' ? body.altText : undefined,
        caption: typeof body.caption === 'string' ? body.caption : undefined,
        recordInMediaLibrary: body.recordInMediaLibrary !== false,
      });
      return json({ ok: true, ...uploaded }, 201);
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to upload image to Supabase Storage.' }, 502);
    }
  }

  const adminMediaIdMatch = pathname.match(/^\/api\/admin\/media\/([^/]+)$/);
  if (adminMediaIdMatch && request.method === 'DELETE') {
    if (!isSameOriginAdminRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const imageUrlParam = url.searchParams.get('imageUrl') || undefined;
    try {
      const deleted = await deleteCutoverMediaAsset({
        env: supabaseEnv,
        verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
        mediaId: decodeURIComponent(adminMediaIdMatch[1]),
        imageUrl: imageUrlParam,
      });
      return json({ ok: true, ...deleted });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to delete Supabase media asset.' }, 502);
    }
  }

  if (pathname === '/api/admin/supabase/status' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const status = await resolveSupabaseStatusPayload(supabaseEnv);
    return json(status);
  }
  if (pathname === '/api/admin/supabase/posts' && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const adapter = createSupabaseParallelAdapter({
      env: supabaseEnv,
      verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
    });
    const rawLimit = Number(url.searchParams.get('limit') || 200);
    try {
      const rows = await adapter.listAdminPosts(
        undefined,
        Number.isFinite(rawLimit) ? rawLimit : 200,
      );
      return json({ rows });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load parallel posts.' }, 502);
    }
  }
  const supaTableMatch = pathname.match(/^\/api\/admin\/supabase\/table\/([a-z_]+)$/);
  if (supaTableMatch && request.method === 'GET') {
    const adminCheck = await requireAdminSession(request, adminEnv);
    if ('errorResponse' in adminCheck) return adminCheck.errorResponse;
    const tableName = supaTableMatch[1];
    if (!ADMIN_READABLE_TABLES.has(tableName)) {
      return json({ error: 'Unsupported admin table.' }, 400);
    }
    const adapter = createSupabaseParallelAdapter({
      env: supabaseEnv,
      verifyAdmin: makeVerifiedCutoverAdmin(adminCheck.session),
    });
    const rawLimit = Number(url.searchParams.get('limit') || 200);
    try {
      const rows = await adapter.listAdminTable(
        undefined,
        tableName as AdminReadableSupabaseTable,
        Number.isFinite(rawLimit) ? rawLimit : 200,
      );
      return json({ rows });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load parallel admin records.' }, 502);
    }
  }
  if (pathname === '/api/user/supabase/bookmarks' && request.method === 'GET') {
    const authHeader = request.headers.get('Authorization') || undefined;
    const user = await verifyFirebaseIdTokenFromHeader(authHeader);
    if (!user || user.isAnonymous || !user.emailVerified) {
      return json({ error: 'Verified Firebase user session required.' }, 401);
    }
    const adapter = createSupabaseParallelAdapter({ env: supabaseEnv });
    const rawLimit = Number(url.searchParams.get('limit') || 50);
    try {
      const rows = await adapter.listUserBookmarks(
        authHeader,
        user.uid,
        Number.isFinite(rawLimit) ? rawLimit : 50,
      );
      return json({ rows });
    } catch (err) {
      if (err instanceof SupabaseAdapterError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      return json({ error: 'Unable to load parallel bookmarks.' }, 502);
    }
  }
  const mediaMatch = pathname.match(/^\/api\/media\/([a-z0-9-]+)$/);
  if (mediaMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    const imageId = mediaMatch[1];
    if (imageId.length > 128) return json({ error: 'Invalid media ID.' }, 400);
    const etag = `"${imageId}"`;
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          ...securityHeaders,
        },
      });
    }
    const edgeCache =
      typeof caches !== 'undefined' && 'default' in caches
        ? (caches as unknown as { default: Cache }).default
        : null;
    const cacheKey = edgeCache ? new Request(`${url.origin}/api/media/${imageId}`, { method: 'GET' }) : null;
    if (edgeCache && cacheKey) {
      const cachedResponse = await edgeCache.match(cacheKey).catch(() => undefined);
      if (cachedResponse) {
        if (request.method === 'HEAD') {
          return new Response(null, { status: cachedResponse.status, headers: cachedResponse.headers });
        }
        return cachedResponse;
      }
    }
    try {
      let docData: { mimeType: string; dataBase64: string } | null = null;
      docData = await getCutoverUploadedImageById(imageId, { env: supabaseEnv });
      if (!docData) {
        docData = await fetchUploadedImageDoc(imageId);
      }
      if (!docData) {
        return new Response('Image not found.', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders },
        });
      }
      const binary = atob(docData.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const response = new Response(request.method === 'HEAD' ? null : bytes, {
        status: 200,
        headers: {
          'Content-Type': docData.mimeType,
          'Content-Length': String(bytes.byteLength),
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          ETag: etag,
          ...securityHeaders,
        },
      });
      if (edgeCache && cacheKey && request.method === 'GET') {
        const putPromise = edgeCache.put(cacheKey, response.clone()).catch(() => {});
        if (typeof context.waitUntil === 'function') {
          context.waitUntil(putPromise);
        }
      }
      return response;
    } catch (err) {
      if (err instanceof FirestoreQuotaError) {
        return new Response('Image temporarily unavailable due to database quota limit.', {
          status: 503,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
            ...securityHeaders,
          },
        });
      }
      return new Response('Unable to load image.', {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders },
      });
    }
  }
  return json({ error: 'API route not found.' }, 404);
}

const CANONICAL_ORIGIN = 'https://www.trendkhabar.com';

function getBaseUrl(request: Request, env: RuntimeEnvBindingMap | RuntimeEnvMap): string {
  const requestUrl = new URL(request.url);
  const hostname = requestUrl.hostname.toLowerCase();

  // The purchased production host has one canonical origin.
  if (hostname === 'trendkhabar.com' || hostname === 'www.trendkhabar.com') {
    return CANONICAL_ORIGIN;
  }

  // Keep Cloudflare preview deployments on their own origin unless APP_URL is explicitly set.
  const rawAppUrl = env.APP_URL;
  const configured = typeof rawAppUrl === 'string' ? rawAppUrl.trim() : '';
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid APP_URL and fall back to the active preview origin.
    }
  }

  return requestUrl.origin;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const isTrailingSlashRedirectable =
    (request.method === 'GET' || request.method === 'HEAD') &&
    url.pathname.length > 1 &&
    url.pathname.endsWith('/') &&
    !pathname.startsWith('/api/') &&
    !pathname.startsWith('/assets/') &&
    url.pathname !== '/auth/callback/' &&
    url.pathname !== '/auth/supabase-callback/' &&
    !/\.(?:xml|txt)$/i.test(pathname);

  // Legacy PHP/WordPress homepage URLs should consolidate to the canonical root.
  // Email-protection URLs are handled as Cloudflare platform endpoints below.
  if ((request.method === 'GET' || request.method === 'HEAD') && /^\/(?:index\.php|home)$/i.test(pathname)) {
    return Response.redirect('https://www.trendkhabar.com/', 301);
  }

  const isAdminCaseMismatch =
    /^\/admin(?:\/|$)/i.test(pathname) && pathname !== pathname.toLowerCase();
  const canonicalPathname = isAdminCaseMismatch ? pathname.toLowerCase() : pathname;

  let needsRedirect = false;
  if (url.hostname.toLowerCase() === 'trendkhabar.com') {
    url.protocol = 'https:';
    url.hostname = 'www.trendkhabar.com';
    needsRedirect = true;
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    url.protocol = 'https:';
    needsRedirect = true;
  }
  if (isTrailingSlashRedirectable) {
    url.pathname = canonicalPathname;
    needsRedirect = true;
  }
  if (needsRedirect) {
    if (isAdminCaseMismatch) {
      url.pathname = canonicalPathname;
    }
    return Response.redirect(url.toString(), 301);
  }

  // Admin routes are case-insensitive, but always use the canonical lowercase URL.
  if (isAdminCaseMismatch) {
    url.pathname = canonicalPathname;
    return Response.redirect(url.toString(), 308);
  }

  if (pathname.startsWith('/__tk_internal_cache/')) {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store', ...securityHeaders } });
  }
  if (pathname === '/api' || pathname.startsWith('/api/')) return handleApi(context);
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();

  // Dedicated popup/redirect callback page for Supabase Google OAuth.
  // Preserves /auth/callback exclusively for Google Search Console / GA4 admin OAuth.
  if (pathname === '/auth/supabase-callback') {
    const callbackHtml = `<!doctype html>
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
    return applySecurityHeaders(
      new Response(request.method === 'HEAD' ? null : callbackHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      }),
      pathname,
    );
  }

  const baseUrl = getBaseUrl(request, context.env);
  if (pathname === '/robots.txt') {
    const body = buildRobotsTxt(baseUrl);
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        // robots.txt changes should become visible immediately after deployment.
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
        'Pragma': 'no-cache',
        'Expires': '0',
        'X-TrendKhabar-Robots-Version': '2026-12-19-c014159',
        ...securityHeaders,
      },
    });
  }

  const edgeCache = getDefaultEdgeCache();
  const edgeGen = await getEdgeCacheGeneration(edgeCache, url.origin);
  const supabaseEnv = (context.env || {}) as SupabaseEnvMap;
  const sharedSnapshotAdapter = createSharedSnapshotCacheAdapter(
    edgeCache,
    url.origin,
    edgeGen,
    context.waitUntil?.bind(context),
  );

  if (pathname === '/news-sitemap.xml') {
    const feedCacheKey = edgeCache ? `${url.origin}/__tk_internal_cache/feed/${edgeGen}/news-sitemap.xml` : null;
    if (edgeCache && feedCacheKey) {
      const hit = await edgeCache.match(feedCacheKey).catch(() => undefined);
      if (hit) {
        return request.method === 'HEAD'
          ? new Response(null, { status: hit.status, headers: hit.headers })
          : hit;
      }
    }
    let snapshot = null as Awaited<ReturnType<typeof getPublicSeoSnapshot>> | null;
    try {
      snapshot = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
    } catch (err) {
      console.warn('[TrendKhabar News Sitemap] No cached snapshot available during outage:', err instanceof Error ? err.message : err);
      return new Response('Google News sitemap temporarily unavailable.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
          'X-News-Sitemap-Status': 'unavailable',
          ...securityHeaders,
        },
      });
    }
    const { xml, stats } = buildNewsSitemapResult(baseUrl, snapshot);
    const headers: Record<string, string> = {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300, must-revalidate',
      'X-News-Sitemap-Status': stats.isEmpty ? 'fallback' : 'ok',
      'X-News-Sitemap-Count': String(stats.recentNewsCount),
      'X-News-Sitemap-Recent': String(stats.recentNewsCount),
      'X-News-Sitemap-Older': String(stats.olderPublishedCount),
      ...securityHeaders,
    };
    if (stats.isEmpty || stats.excludedCount > 0) {
      headers['X-News-Sitemap-Diagnostic'] = stats.diagnostic;
    }
    const response = new Response(request.method === 'HEAD' ? null : xml, {
      status: 200,
      headers,
    });
    if (edgeCache && feedCacheKey && request.method === 'GET' && !snapshot.degraded) {
      const putPromise = edgeCache.put(feedCacheKey, response.clone()).catch(() => {});
      if (typeof context.waitUntil === 'function') context.waitUntil(putPromise);
    }
    return response;
  }
  if (pathname === '/feed.xml') {
    return Response.redirect(`${baseUrl}/rss.xml`, 301);
  }
  if (pathname === '/rss.xml') {
    const rssCacheKey = edgeCache ? `${url.origin}/__tk_internal_cache/feed/${edgeGen}/rss.xml` : null;
    if (edgeCache && rssCacheKey) {
      const hit = await edgeCache.match(rssCacheKey).catch(() => undefined);
      if (hit) {
        return request.method === 'HEAD'
          ? new Response(null, { status: hit.status, headers: hit.headers })
          : hit;
      }
    }
    let snapshot = null as Awaited<ReturnType<typeof getPublicSeoSnapshot>> | null;
    try {
      snapshot = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
    } catch (err) {
      console.warn('[TrendKhabar RSS] No cached snapshot available during outage:', err instanceof Error ? err.message : err);
      return new Response('RSS feed temporarily unavailable.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
          ...securityHeaders,
        },
      });
    }
    const body = buildRssXml(baseUrl, snapshot);
    const response = new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        ...securityHeaders,
      },
    });
    if (edgeCache && rssCacheKey && request.method === 'GET' && !snapshot.degraded) {
      const putPromise = edgeCache.put(rssCacheKey, response.clone()).catch(() => {});
      if (typeof context.waitUntil === 'function') context.waitUntil(putPromise);
    }
    return response;
  }
  const sitemapShard = pathname.match(/^\/sitemap-([1-9]\d*)\.xml$/);
  if (['/sitemap.xml', '/llms.txt', '/llms-full.txt'].includes(pathname) || sitemapShard) {
    const seoResourceCacheKey = edgeCache ? `${url.origin}/__tk_internal_cache/feed/${edgeGen}${pathname}` : null;
    if (edgeCache && seoResourceCacheKey) {
      const hit = await edgeCache.match(seoResourceCacheKey).catch(() => undefined);
      if (hit) {
        return request.method === 'HEAD'
          ? new Response(null, { status: hit.status, headers: hit.headers })
          : hit;
      }
    }
    try {
      const snapshot = await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv });
      const bodies: Record<string, string> = {
        '/sitemap.xml': buildSitemapXml(baseUrl, snapshot),
        '/llms.txt': buildLlmsTxt(baseUrl, snapshot),
        '/llms-full.txt': buildLlmsFullTxt(baseUrl, snapshot),
      };
      const body = sitemapShard
        ? buildSitemapXml(baseUrl, snapshot, Number(sitemapShard[1]) - 1)
        : bodies[pathname];
      const contentType = pathname.endsWith('.xml')
        ? 'application/xml; charset=utf-8'
        : 'text/plain; charset=utf-8';
      const response = new Response(request.method === 'HEAD' ? null : body, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=300', ...securityHeaders },
      });
      if (edgeCache && seoResourceCacheKey && request.method === 'GET' && !snapshot.degraded) {
        const putPromise = edgeCache.put(seoResourceCacheKey, response.clone()).catch(() => {});
        if (typeof context.waitUntil === 'function') context.waitUntil(putPromise);
      }
      return response;
    } catch {
      return new Response('Unable to generate SEO resource.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
          ...securityHeaders,
        },
      });
    }
  }

  const isPublicCacheable = isPublicHtmlCacheablePath(pathname);
  const normalizedPathAndSearch = isPublicCacheable
    ? normalizePublicCachePathAndSearch(pathname, url)
    : `${pathname}${url.search}`;
  const htmlEdgeCacheKey =
    edgeCache && isPublicCacheable
      ? `${url.origin}/__tk_internal_cache/html/${edgeGen}${normalizedPathAndSearch}`
      : null;

  if (edgeCache && htmlEdgeCacheKey) {
    const cachedHtmlRes = await edgeCache.match(htmlEdgeCacheKey).catch(() => undefined);
    if (cachedHtmlRes && cachedHtmlRes.status === 200) {
      const cachedEtag = cachedHtmlRes.headers.get('ETag');
      if (cachedEtag && request.headers.get('If-None-Match') === cachedEtag) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: cachedEtag,
            'Cache-Control': cachedHtmlRes.headers.get('Cache-Control') || 'public, max-age=0, s-maxage=60, stale-while-revalidate=120, must-revalidate',
            ...securityHeaders,
          },
        });
      }
      const hitHeaders = new Headers(cachedHtmlRes.headers);
      hitHeaders.set('X-TrendKhabar-Cache', 'HIT');
      return new Response(request.method === 'HEAD' ? null : cachedHtmlRes.body, {
        status: 200,
        headers: hitHeaders,
      });
    }
  }

  const assetResponse = await context.next();
  if (assetResponse.status >= 500) return applySecurityHeaders(assetResponse, pathname);
  const contentType = assetResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html')) return applySecurityHeaders(assetResponse, pathname);

  if (/\.(?:xml|txt)$/i.test(pathname)) {
    return applySecurityHeaders(
      new Response(request.method === 'HEAD' ? null : 'Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }),
      pathname,
    );
  }
  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
  const isNoIndexPrivatePath =
    isAdminPath || pathname === '/login' || pathname === '/submit-article';
  const snapshot = shouldSkipSeoSnapshot(pathname)
    ? null
    : await getPublicSeoSnapshot(sharedSnapshotAdapter, { env: supabaseEnv }).catch(() => null);
  if (pathname.toLowerCase() === '/author/admin') {
    const targetAuthorSlug = authorToSlug(snapshot?.settings.defaultAuthorName || '');
    return Response.redirect(`${baseUrl}/author/${targetAuthorSlug}${url.search}`, 301);
  }
  const rawHtml = await assetResponse.text();
  if (!snapshot) {
    if (/^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\//i.test(pathname)) {
      return applySecurityHeaders(
        new Response(request.method === 'HEAD' ? null : buildTemporaryUnavailableHtml(pathname), {
          status: 503,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(getSeoQuotaRetryAfterSeconds()),
          },
        }),
        pathname,
      );
    }
    const fallbackHtml = injectFallbackCanonicalIntoHtml(rawHtml, `${pathname}${url.search}`);
    const headers = new Headers(assetResponse.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', isNoIndexPrivatePath ? 'no-store, private' : 'no-store');
    if (isNoIndexPrivatePath) {
      headers.delete('Access-Control-Allow-Origin');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return applySecurityHeaders(new Response(fallbackHtml, { status: assetResponse.status, headers }), pathname);
  }

  try {
    let httpStatus = resolveRouteHttpStatus(pathname, snapshot);
    if (httpStatus === 404 && edgeCache) {
      const slugMatch = pathname.match(/^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/([^/]+)$/i);
      if (slugMatch) {
        const deletedCheck = await edgeCache
          .match(`${url.origin}/__tk_internal_cache/gone/${encodeURIComponent(slugMatch[1].toLowerCase())}`)
          .catch(() => undefined);
        if (deletedCheck) httpStatus = 410;
      }
    }
    const exists = httpStatus === 200;
    const shouldCacheResponse = isPublicCacheable && exists && !snapshot.degraded;
    const inMemoryHtmlKey = shouldCacheResponse
      ? `${snapshot.fetchedAtMs}:${baseUrl}:${normalizedPathAndSearch}`
      : '';
    let html = inMemoryHtmlKey ? getCachedSsrHtml(inMemoryHtmlKey) : null;
    if (!html) {
      const rawGa4MeasurementId = context.env.GA4_MEASUREMENT_ID;
      const ga4MeasurementId = typeof rawGa4MeasurementId === 'string'
        ? rawGa4MeasurementId.trim()
        : rawGa4MeasurementId && typeof rawGa4MeasurementId === 'object' && !Array.isArray(rawGa4MeasurementId) && typeof rawGa4MeasurementId.get === 'function'
          ? (await rawGa4MeasurementId.get().catch(() => '')).trim()
          : '';
      const rawAppUrl = context.env.APP_URL;
      const appUrl = typeof rawAppUrl === 'string' ? rawAppUrl.trim() : undefined;
      html = await injectSeoIntoHtml(
        rawHtml,
        `${pathname}${url.search}`,
        baseUrl,
        snapshot,
        !exists,
        { GA4_MEASUREMENT_ID: ga4MeasurementId, APP_URL: appUrl },
      );
      if (inMemoryHtmlKey && html) {
        setCachedSsrHtml(inMemoryHtmlKey, html);
      }
    }
    const headers = new Headers(assetResponse.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    if (shouldCacheResponse) {
      const etag = computeWeakEtag(edgeGen, `${snapshot.fetchedAtMs}:${normalizedPathAndSearch}`);
      if (request.headers.get('If-None-Match') === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: etag,
            'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=60, must-revalidate',
            ...securityHeaders,
          },
        });
      }
      headers.set('ETag', etag);
      headers.set('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=60, must-revalidate');
      headers.set('CDN-Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      headers.set('X-TrendKhabar-Cache', 'MISS');
    } else {
      headers.set('Cache-Control', isAdminPath ? 'no-store, private' : 'no-store');
      if (isAdminPath) {
        headers.set('X-Robots-Tag', 'noindex, nofollow');
      } else if (httpStatus === 404 || httpStatus === 410) {
        headers.set('X-Robots-Tag', 'noindex, follow');
      }
    }
    const finalResponse = applySecurityHeaders(
      new Response(request.method === 'HEAD' ? null : html, { status: httpStatus, headers }),
      pathname,
    );
    if (shouldCacheResponse && edgeCache && htmlEdgeCacheKey && request.method === 'GET') {
      const putPromise = edgeCache.put(htmlEdgeCacheKey, finalResponse.clone()).catch(() => {});
      if (typeof context.waitUntil === 'function') context.waitUntil(putPromise);
    }
    return finalResponse;
  } catch {
    const fallbackHtml = injectFallbackCanonicalIntoHtml(rawHtml, `${pathname}${url.search}`);
    const headers = new Headers(assetResponse.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', isAdminPath ? 'no-store, private' : 'no-store');
    if (isAdminPath) {
      headers.delete('Access-Control-Allow-Origin');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    return applySecurityHeaders(new Response(fallbackHtml, { status: assetResponse.status, headers }), pathname);
  }
}
