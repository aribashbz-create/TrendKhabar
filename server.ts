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
  buildNewsSitemapXml,
  buildRobotsTxt,
  buildSitemapXml,
  clearRuntimeServiceAccountJson,
  getIndexingConfigSummary,
  getPublicSeoSnapshot,
  injectSeoIntoHtml,
  invalidateSeoSnapshotCache,
  publishUrlToGoogleIndexing,
  setRuntimeServiceAccountJson,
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
  process.env['SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');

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
  const password = process.env['ADMIN_PASSWORD'] || '';
  if (!username || !password) return null;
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
    usernameHash: sha256(username),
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

app.post('/api/auth/login', (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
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
    const cleanEnvUser = envCreds.username.replace(/^["']|["']$/g, '').trim();
    const cleanEnvPass = envCreds.password.replace(/^["']|["']$/g, '').trim();

    const normalizedUser = username.toLowerCase();
    const normalizedEnv = cleanEnvUser.toLowerCase();
    const transposedEnv = normalizedEnv
      .replace(/shahabz/g, 'shahbaz')
      .replace(/shahbaz/g, 'shahabz');
    const transposedInput = normalizedUser
      .replace(/shahabz/g, 'shahbaz')
      .replace(/shahbaz/g, 'shahabz');

    const userOk =
      constantTimeStringEqual(normalizedUser, normalizedEnv) ||
      constantTimeStringEqual(normalizedUser, envCreds.username.toLowerCase()) ||
      constantTimeStringEqual(normalizedUser, transposedEnv) ||
      constantTimeStringEqual(transposedInput, normalizedEnv);

    const passOk =
      constantTimeStringEqual(password, envCreds.password) ||
      constantTimeStringEqual(password.trim(), envCreds.password.trim()) ||
      constantTimeStringEqual(password, cleanEnvPass) ||
      constantTimeStringEqual(password.trim(), cleanEnvPass);

    if (!userOk || !passOk) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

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
      sha256(username),
      claimedPreviewCredential.usernameHash,
    );
    const derived = crypto.scryptSync(password, claimedPreviewCredential.salt, 64);
    const passOk = crypto.timingSafeEqual(derived, claimedPreviewCredential.passwordHash);
    if (!userOk || !passOk) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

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

app.get('/api/admin/indexing-config', async (req, res) => {
  if (!(await requireAdminAuth(req))) {
    res.status(401).json({ error: 'Authorized publisher session required.' });
    return;
  }
  res.json(getIndexingConfigSummary());
});

app.post('/api/admin/indexing-config', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await requireAdminAuth(req))) {
    res.status(401).json({ error: 'Authorized publisher session required.' });
    return;
  }
  const body = (req.body || {}) as { serviceAccountJson?: unknown };
  const rawJson = typeof body.serviceAccountJson === 'string' ? body.serviceAccountJson.trim() : '';
  if (!rawJson) {
    res.status(400).json({ error: 'Service Account JSON payload is required.' });
    return;
  }
  try {
    const summary = setRuntimeServiceAccountJson(rawJson);
    res.json(summary);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid Google Service Account JSON.',
    });
  }
});

app.delete('/api/admin/indexing-config', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await requireAdminAuth(req))) {
    res.status(401).json({ error: 'Authorized publisher session required.' });
    return;
  }
  res.json(clearRuntimeServiceAccountJson());
});

app.post('/api/admin/indexing/publish', async (req, res) => {
  if (!isTrustedRequest(req)) {
    res.status(403).json({ error: 'Forbidden request origin.' });
    return;
  }
  if (!(await requireAdminAuth(req))) {
    res.status(401).json({ error: 'Authorized publisher session required.' });
    return;
  }

  const body = (req.body || {}) as { url?: unknown; type?: unknown };
  const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
  const type = body.type === 'URL_DELETED' ? 'URL_DELETED' : 'URL_UPDATED';
  if (!rawUrl) {
    res.status(400).json({ error: 'Article URL or path is required for indexing.' });
    return;
  }

  const requestBaseUrl = getBaseUrl(req);
  const snap = await getPublicSeoSnapshot().catch(() => null);
  const gscSiteUrl = snap?.settings?.gscSiteUrl?.trim() || '';
  const preferredOrigin = /^https?:\/\//i.test(gscSiteUrl)
    ? gscSiteUrl.replace(/\/+$/, '')
    : requestBaseUrl;

  let resolvedUrl = '';
  try {
    if (rawUrl.startsWith('/')) {
      resolvedUrl = new URL(rawUrl, preferredOrigin).toString();
    } else {
      const parsed = new URL(rawUrl);
      const allowedHosts = new Set([
        new URL(requestBaseUrl).host,
        new URL(preferredOrigin).host,
      ]);
      if (!/^https?:$/i.test(parsed.protocol) || !allowedHosts.has(parsed.host)) {
        res.status(400).json({ error: 'Target URL host does not match this publication.' });
        return;
      }
      resolvedUrl = parsed.toString();
    }
  } catch {
    res.status(400).json({ error: 'Invalid target URL format.' });
    return;
  }

  invalidateSeoSnapshotCache();
  const attempt = await publishUrlToGoogleIndexing(resolvedUrl, type);
  res.json(attempt);
});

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

app.get('/news-sitemap.xml', async (req, res) => {
  try {
    const snap = await getPublicSeoSnapshot();
    res
      .status(200)
      .set({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      })
      .send(buildNewsSitemapXml(getBaseUrl(req), snap));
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
