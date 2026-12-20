import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildNewsSitemapResult,
  buildRobotsTxt,
  buildSitemapXml,
  createNewsletterSignupDoc,
  createPendingCommentDoc,
  fetchUploadedImageDoc,
  getPublicSeoSnapshot,
  injectSeoIntoHtml,
  invalidateSeoSnapshotCache,
  verifyAuthorizedFirebaseAdminBearer,
} from './server/seoService.ts';

const app = express();
const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

app.set('trust proxy', true);
app.use('/api', express.json({ limit: '128kb' }));

const SESSION_COOKIE_NAME = 'tk_admin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET =
  (process.env['SESSION_SECRET'] || '').trim() || crypto.randomBytes(32).toString('hex');

interface ClaimedPreviewCredential {
  usernameDisplay: string;
  usernameHash: Buffer;
  salt: Buffer;
  passwordHash: Buffer;
}

let claimedPreviewCredential: ClaimedPreviewCredential | null = null;

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function constantTimeStringEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function getEnvAdminCredentials(): { username: string; password: string } | null {
  const username = (process.env['ADMIN_USERNAME'] || '').trim();
  const password = (process.env['ADMIN_PASSWORD'] || '').replace(/^[\r\n]+|[\r\n]+$/g, '');
  if (!username || !password.trim()) return null;
  return { username, password };
}

function getCurrentAuthMode(): 'env' | 'claimed' | 'unconfigured' {
  if (getEnvAdminCredentials()) return 'env';
  if (claimedPreviewCredential) return 'claimed';
  return 'unconfigured';
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function signSessionPayload(payload: {
  username: string;
  mode: 'env' | 'claimed';
  exp: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(
  token: string | undefined,
): { username: string; mode: 'env' | 'claimed'; exp: number } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  if (!constantTimeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as { username?: unknown; mode?: unknown; exp?: unknown };
    if (
      typeof parsed.username !== 'string' ||
      (parsed.mode !== 'env' && parsed.mode !== 'claimed') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const activeMode = getCurrentAuthMode();
    if (parsed.mode !== activeMode) return null;
    return { username: parsed.username, mode: parsed.mode, exp: parsed.exp };
  } catch {
    return null;
  }
}

function isHttpsRequest(req: express.Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || forwardedProto === 'https';
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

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

async function requireAdminAuth(req: express.Request): Promise<boolean> {
  const cookies = parseCookies(req.headers.cookie);
  if (verifySessionToken(cookies[SESSION_COOKIE_NAME])) {
    return true;
  }
  const firebaseAdmin = await verifyAuthorizedFirebaseAdminBearer(req.headers.authorization);
  return Boolean(firebaseAdmin);
}

app.get('/api/auth/status', (_req, res) => {
  const envCreds = getEnvAdminCredentials();
  res.json({
    envConfigured: Boolean(envCreds),
    needsSetup: !envCreds && !claimedPreviewCredential,
  });
});

app.get('/api/auth/session', (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const payload = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!payload) {
    res.json({ authenticated: false, user: null });
    return;
  }
  res.json({
    authenticated: true,
    user: {
      uid: 'secret-admin',
      username: payload.username,
      displayName: payload.username,
      email: 'Admin@trendkhabar.com',
      photoURL: null,
      provider: 'secret-env',
    },
  });
});

app.post('/api/auth/setup', (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (getEnvAdminCredentials() || claimedPreviewCredential) {
    res.status(409).json({
      error: 'Admin credentials are already configured for this environment.',
    });
    return;
  }

  const body = (req.body || {}) as { username?: unknown; password?: unknown };
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (username.length < 2 || username.length > 120) {
    res.status(400).json({ error: 'Username must be between 2 and 120 characters.' });
    return;
  }
  if (password.length < 6 || password.length > 200) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  const salt = crypto.randomBytes(16);
  const passwordHash = crypto.scryptSync(password, salt, 64);
  claimedPreviewCredential = {
    usernameDisplay: username,
    usernameHash: sha256(username.toLowerCase()),
    salt,
    passwordHash,
  };

  const token = signSessionPayload({
    username,
    mode: 'claimed',
    exp: Date.now() + SESSION_TTL_MS,
  });
  setSessionCookie(req, res, token);

  res.status(201).json({
    authenticated: true,
    user: {
      uid: 'secret-admin',
      username,
      displayName: username,
      email: 'Admin@trendkhabar.com',
      photoURL: null,
      provider: 'secret-env',
    },
  });
});

const loginFailureMap = new Map<string, number[]>();
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60_000;
const LOGIN_RATE_LIMIT_MAX_FAILURES = 8;

function getLoginClientIp(req: express.Request): string {
  return (
    String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
      .split(',')[0]
      .trim() || 'unknown'
  );
}

function getLoginRetryAfterSec(ip: string): number {
  const now = Date.now();
  const recent = (loginFailureMap.get(ip) || []).filter(
    (ts) => now - ts < LOGIN_RATE_LIMIT_WINDOW_MS,
  );
  if (recent.length > 0) loginFailureMap.set(ip, recent);
  else loginFailureMap.delete(ip);
  if (recent.length < LOGIN_RATE_LIMIT_MAX_FAILURES) return 0;
  const oldest = Math.min(...recent);
  return Math.max(1, Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - now) / 1000));
}

function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const recent = (loginFailureMap.get(ip) || []).filter(
    (ts) => now - ts < LOGIN_RATE_LIMIT_WINDOW_MS,
  );
  recent.push(now);
  loginFailureMap.set(ip, recent);
  if (loginFailureMap.size > 2000) {
    for (const [key, timestamps] of loginFailureMap.entries()) {
      if (timestamps.every((ts) => now - ts >= LOGIN_RATE_LIMIT_WINDOW_MS)) {
        loginFailureMap.delete(key);
      }
    }
  }
}

app.post('/api/auth/login', (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }

  const clientIp = getLoginClientIp(req);
  const retryAfterSec = getLoginRetryAfterSec(clientIp);
  if (retryAfterSec > 0) {
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: 'Too many failed login attempts. Please wait a few minutes and try again.',
    });
    return;
  }

  const body = (req.body || {}) as { username?: unknown; password?: unknown };
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    res.status(400).json({ error: 'Please enter both username and password.' });
    return;
  }

  const envCreds = getEnvAdminCredentials();
  if (envCreds) {
    const userOk = constantTimeStringEqual(
      username.toLowerCase(),
      envCreds.username.toLowerCase(),
    );
    const passOk = constantTimeStringEqual(password, envCreds.password);

    if (!userOk || !passOk) {
      recordLoginFailure(clientIp);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    loginFailureMap.delete(clientIp);

    const token = signSessionPayload({
      username: envCreds.username,
      mode: 'env',
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);
    res.json({
      authenticated: true,
      user: {
        uid: 'secret-admin',
        username: envCreds.username,
        displayName: envCreds.username,
        email: 'Admin@trendkhabar.com',
        photoURL: null,
        provider: 'secret-env',
      },
    });
    return;
  }

  if (claimedPreviewCredential) {
    const userOk = crypto.timingSafeEqual(
      sha256(username.toLowerCase()),
      claimedPreviewCredential.usernameHash,
    );
    const derived = crypto.scryptSync(password, claimedPreviewCredential.salt, 64);
    const passOk = crypto.timingSafeEqual(derived, claimedPreviewCredential.passwordHash);
    if (!userOk || !passOk) {
      recordLoginFailure(clientIp);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    loginFailureMap.delete(clientIp);

    const token = signSessionPayload({
      username: claimedPreviewCredential.usernameDisplay,
      mode: 'claimed',
      exp: Date.now() + SESSION_TTL_MS,
    });
    setSessionCookie(req, res, token);
    res.json({
      authenticated: true,
      user: {
        uid: 'secret-admin',
        username: claimedPreviewCredential.usernameDisplay,
        displayName: claimedPreviewCredential.usernameDisplay,
        email: 'Admin@trendkhabar.com',
        photoURL: null,
        provider: 'secret-env',
      },
    });
    return;
  }

  res.status(401).json({
    error:
      'No secret admin credentials configured yet. Use "Configure Preview Credentials" below or add ADMIN_USERNAME and ADMIN_PASSWORD in AI Studio Secrets.',
    needsSetup: true,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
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
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await requireAdminAuth(req))) {
    res.status(401).json({ error: 'Authorized publisher session required.' });
    return;
  }
  invalidateSeoSnapshotCache();
  res.json({ ok: true });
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
    const docData = await fetchUploadedImageDoc(imageId);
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
  } catch {
    res.status(502).type('text/plain').send('Unable to load image.');
  }
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

function getBaseUrl(req: express.Request): string {
  const configured = process.env['APP_URL'];
  if (configured && configured.startsWith('http')) {
    return configured.replace(/\/+$/, '');
  }
  const proto =
    String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
      .split(',')[0]
      .trim() || 'https';
  const host =
    String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
      .split(',')[0]
      .trim() || 'localhost:3000';
  return `${proto}://${host}`;
}

app.get('/robots.txt', (req, res) => {
  res
    .status(200)
    .set({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    })
    .send(buildRobotsTxt(getBaseUrl(req)));
});

app.get('/sitemap.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    res
      .status(200)
      .set({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      })
      .send(buildSitemapXml(getBaseUrl(req), snap));
  } catch {
    res.status(500).type('text/plain').send('Unable to generate sitemap.');
  }
});

app.get(/^\/sitemap-([1-9]\d*)\.xml$/, async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    const page = Number(req.path.match(/^\/sitemap-(\d+)\.xml$/)?.[1] || '1') - 1;
    res
      .status(200)
      .set({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      })
      .send(buildSitemapXml(getBaseUrl(req), snap, page));
  } catch {
    res.status(500).type('text/plain').send('Unable to generate sitemap shard.');
  }
});

app.get('/news-sitemap.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    const { xml, stats } = buildNewsSitemapResult(getBaseUrl(req), snap);
    const headers: Record<string, string> = {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': stats.isEmpty ? 'no-cache, max-age=0' : 'public, max-age=60',
      'X-News-Sitemap-Status': stats.isEmpty ? 'empty' : 'ok',
      'X-News-Sitemap-Count': String(stats.recentNewsCount),
      'X-News-Sitemap-Recent': String(stats.recentNewsCount),
      'X-News-Sitemap-Older': String(stats.olderPublishedCount),
    };
    if (stats.isEmpty || stats.excludedCount > 0) {
      headers['X-News-Sitemap-Diagnostic'] = stats.diagnostic;
    }
    res.status(200).set(headers).send(xml);
  } catch {
    res.status(500).type('text/plain').send('Unable to generate news sitemap.');
  }
});

app.get('/llms.txt', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    res
      .status(200)
      .set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      })
      .send(buildLlmsTxt(getBaseUrl(req), snap));
  } catch {
    res.status(500).type('text/plain').send('Unable to generate llms.txt.');
  }
});

app.get('/llms-full.txt', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    res
      .status(200)
      .set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      })
      .send(buildLlmsFullTxt(getBaseUrl(req), snap));
  } catch {
    res.status(500).type('text/plain').send('Unable to generate llms-full.txt.');
  }
});

const CRAWLER_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/news-sitemap.xml',
  '/llms.txt',
  '/llms-full.txt',
]);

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
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        const template = fs.readFileSync(indexPath, 'utf-8');
        const [transformed, snap] = await Promise.all([
          vite.transformIndexHtml(req.originalUrl, template),
          getPublicSeoSnapshot().catch(() => null),
        ]);
        const finalHtml = snap
          ? injectSeoIntoHtml(transformed, req.originalUrl, getBaseUrl(req), snap)
          : transformed;
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(finalHtml);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', async (req, res, next) => {
      const cleanPath = req.originalUrl.split('?')[0];
      if (CRAWLER_PATHS.has(cleanPath) || cleanPath.startsWith('/api/')) {
        return next();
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
        const snap = await getPublicSeoSnapshot().catch(() => null);
        const finalHtml = snap
          ? injectSeoIntoHtml(rawHtml, req.originalUrl, getBaseUrl(req), snap)
          : rawHtml;
        res.status(200).set({ 'Content-Type': 'text/html; charset=utf-8' }).end(finalHtml);
      } catch {
        res.sendFile(indexHtmlPath);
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
