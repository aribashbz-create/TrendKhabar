import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildNewsSitemapXml,
  buildRobotsTxt,
  buildSitemapXml,
  getFirebaseConfig,
  getPublicSeoSnapshot,
  injectSeoIntoHtml,
  invalidateSeoSnapshotCache,
  verifyAuthorizedFirebaseAdminBearer,
} from '../server/seoService.ts';

type PagesContext = {
  request: Request;
  env: Record<string, string | undefined>;
  next: () => Promise<Response>;
};

type SessionPayload = { username: string; exp: number };
const SESSION_COOKIE = 'tk_admin_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

const securityHeaders = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const result = new Headers(headers);
  result.set('Content-Type', 'application/json; charset=utf-8');
  result.set('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(securityHeaders)) result.set(name, value);
  return new Response(JSON.stringify(data), { status, headers: result });
}

function base64UrlEncode(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const result = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) result[i] = binary.charCodeAt(i);
  return result;
}

async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  return `${encoded}.${base64UrlEncode(new Uint8Array(signature))}`;
}

function encodeJsonBase64Url(value: unknown): string {
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
}

async function createFirebaseAdminCustomToken(
  env: Record<string, string | undefined>,
  username: string,
): Promise<string> {
  const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON || '';
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not configured.');
  const serviceAccount = JSON.parse(raw) as {
    project_id?: string;
    client_email?: string;
    private_key_id?: string;
    private_key?: string;
  };
  const firebase = getFirebaseConfig();
  if (
    !serviceAccount.project_id || serviceAccount.project_id !== firebase.projectId ||
    !serviceAccount.client_email || !serviceAccount.private_key
  ) throw new Error('Firebase service account configuration is invalid.');

  const nowSeconds = Math.floor(Date.now() / 1000);
  const claims = {
    email: 'admin@trendkhabar.com',
    email_verified: true,
    cloudflare_admin: true,
    cloudflare_admin_exp: nowSeconds + SESSION_TTL_SECONDS,
    cloudflare_admin_username: username.slice(0, 64),
  };
  const uid = `cloudflare-admin-${serviceAccount.project_id}`.slice(0, 128);
  const header = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT', ...(serviceAccount.private_key_id ? { kid: serviceAccount.private_key_id } : {}) });
  const payload = encodeJsonBase64Url({
    iss: serviceAccount.client_email,
    sub: serviceAccount.client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: nowSeconds,
    exp: nowSeconds + 60 * 60,
    uid,
    ...claims,
  });
  const pem = serviceAccount.private_key.replace(/\\n/g, '\n');
  const der = Uint8Array.from(atob(pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8', keyBuffer(der), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'],
  );
  const input = `${header}.${payload}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  return `${input}.${base64UrlEncode(new Uint8Array(signature))}`;
}

function keyBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function isLoginRateLimited(request: Request): boolean {
  const key = request.headers.get('CF-Connecting-IP') || 'unknown-client';
  const now = Date.now();
  const record = loginAttempts.get(key);
  if (!record || record.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return false;
  }
  record.count += 1;
  return record.count > 5;
}

async function verifySession(token: string | undefined, secret: string): Promise<SessionPayload | null> {
  if (!token || !secret) return null;
  const [encoded, signature, ...extra] = token.split('.');
  if (!encoded || !signature || extra.length > 0) return null;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(signature),
      new TextEncoder().encode(encoded),
    );
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded))) as SessionPayload;
    if (typeof payload.username !== 'string' || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function cookieValue(request: Request, key: string): string | undefined {
  const pair = request.headers.get('Cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${key}=`));
  return pair?.slice(key.length + 1);
}

function isTrustedRequest(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (request.headers.get('X-Requested-With') === 'XMLHttpRequest') return true;
  try {
    return Boolean(origin && new URL(origin).host === new URL(request.url).host);
  } catch {
    return false;
  }
}

function cookieHeader(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function clearSessionCookie(request: Request): string {
  const secure = new URL(request.url).protocol === 'https:';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`;
}

async function requireAdmin(request: Request, env: Record<string, string | undefined>): Promise<boolean> {
  const session = await verifySession(cookieValue(request, SESSION_COOKIE), env.SESSION_SECRET || '');
  if (session && session.username.toLowerCase() === (env.ADMIN_USERNAME || '').trim().toLowerCase()) return true;
  return Boolean(await verifyAuthorizedFirebaseAdminBearer(request.headers.get('Authorization') || undefined));
}

async function handleApi(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === '/api/auth/status' && request.method === 'GET') {
    const configured = Boolean(env.ADMIN_USERNAME && env.ADMIN_PASSWORD && env.SESSION_SECRET?.length && env.SESSION_SECRET.length >= 32 && env.FIREBASE_SERVICE_ACCOUNT_JSON);
    return json({ envConfigured: configured, needsSetup: false });
  }
  if (pathname === '/api/auth/session' && request.method === 'GET') {
    const payload = await verifySession(cookieValue(request, SESSION_COOKIE), env.SESSION_SECRET || '');
    const username = (env.ADMIN_USERNAME || '').trim();
    if (!payload || payload.username.toLowerCase() !== username.toLowerCase()) {
      return json({ authenticated: false, user: null });
    }
    return json({ authenticated: true, user: {
      uid: 'secret-admin', username: payload.username, displayName: payload.username,
      email: 'Admin@trendkhabar.com', photoURL: null, provider: 'secret-env',
    } });
  }
  if (pathname === '/api/auth/login' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const body = await request.json().catch(() => ({})) as { username?: unknown; password?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || username.length > 128 || !password || password.length > 1024) {
      return json({ error: 'Invalid username or password.' }, 401);
    }
    if (isLoginRateLimited(request)) return json({ error: 'Invalid username or password.' }, 429);
    if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
      return json({ error: 'Admin login is not configured.' }, 503);
    }
    if (!constantTimeEqual(username, env.ADMIN_USERNAME.trim()) || !constantTimeEqual(password, env.ADMIN_PASSWORD)) {
      return json({ error: 'Invalid username or password.' }, 401);
    }
    let firebaseCustomToken: string;
    try {
      firebaseCustomToken = await createFirebaseAdminCustomToken(env, username);
    } catch (error) {
      if (error instanceof Error && error.message === 'FIREBASE_SERVICE_ACCOUNT_JSON is not configured.') {
        return json({ error: 'Full admin access requires the server-only FIREBASE_SERVICE_ACCOUNT_JSON Cloudflare secret.' }, 503);
      }
      return json({ error: 'Admin login is temporarily unavailable.' }, 503);
    }
    loginAttempts.delete(request.headers.get('CF-Connecting-IP') || 'unknown-client');
    const token = await signSession({ username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 }, env.SESSION_SECRET);
    return json({ authenticated: true, user: {
      uid: 'secret-admin', username, displayName: username,
      email: 'Admin@trendkhabar.com', photoURL: null, provider: 'secret-env',
    }, firebaseCustomToken }, 200, { 'Set-Cookie': cookieHeader(token, request) });
  }
  if (pathname === '/api/auth/setup' && request.method === 'POST') {
    return json({ error: 'Preview credential setup is not available on Cloudflare Pages. Configure server credentials or use Firebase Authentication.' }, 410);
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const cookie = clearSessionCookie(request);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie });
  }
  if (pathname === '/api/seo/invalidate-cache' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    if (!(await requireAdmin(request, env))) return json({ error: 'Authorized publisher session required.' }, 401);
    invalidateSeoSnapshotCache();
    return json({ ok: true });
  }
  if (pathname.startsWith('/api/admin/indexing')) {
    return json({ error: 'Google Indexing API does not support ordinary news articles. Use XML sitemaps and Search Console crawling.' }, 410);
  }
  return json({ error: 'API route not found.' }, 404);
}

function getBaseUrl(request: Request, env: Record<string, string | undefined>): string {
  const configured = (env.APP_URL || '').trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if ((parsed.protocol === 'https:' || parsed.hostname === 'localhost') && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch {
      // Use the active HTTPS Pages origin until APP_URL is configured with a valid production URL.
    }
  }
  return new URL(request.url).origin;
}

function routeExists(pathname: string, snapshot: Awaited<ReturnType<typeof getPublicSeoSnapshot>>): boolean {
  if (['/', '/admin', '/trending', '/search', '/about', '/contact', '/privacy-policy', '/terms', '/editorial-policy', '/disclaimer'].includes(pathname)) return true;
  try {
    const article = pathname.match(/^\/(?:post|news|article|blog)\/([^/]+)$/);
    if (article) return snapshot.posts.some((post) => post.slug === decodeURIComponent(article[1] || '').toLowerCase());
    const category = pathname.match(/^\/category\/([^/]+)$/);
    if (category) return snapshot.categories.some((item) => item.slug === decodeURIComponent(category[1] || '').toLowerCase());
    const author = pathname.match(/^\/author\/([^/]+)$/);
    if (author) {
      const slug = decodeURIComponent(author[1] || '').toLowerCase();
      return snapshot.posts.some((post) => post.authorName.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-') === slug);
    }
  } catch {
    // Invalid percent-encoding is not a valid application route.
  }
  return false;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 308);
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) return handleApi(context);
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();

  const baseUrl = getBaseUrl(request, context.env);
  const sitemapShard = pathname.match(/^\/sitemap-([1-9]\d*)\.xml$/);
  if (['/robots.txt', '/sitemap.xml', '/news-sitemap.xml', '/llms.txt', '/llms-full.txt'].includes(pathname) || sitemapShard) {
    try {
      const snapshot = await getPublicSeoSnapshot();
      const bodies: Record<string, string> = {
        '/robots.txt': buildRobotsTxt(baseUrl),
        '/sitemap.xml': buildSitemapXml(baseUrl, snapshot),
        '/news-sitemap.xml': buildNewsSitemapXml(baseUrl, snapshot),
        '/llms.txt': buildLlmsTxt(baseUrl, snapshot),
        '/llms-full.txt': buildLlmsFullTxt(baseUrl, snapshot),
      };
      const body = sitemapShard
        ? buildSitemapXml(baseUrl, snapshot, Number(sitemapShard[1]) - 1)
        : bodies[pathname];
      const contentType = pathname.endsWith('.xml') ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8';
      return new Response(request.method === 'HEAD' ? null : body, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=300', ...securityHeaders },
      });
    } catch {
      return new Response('Unable to generate SEO resource.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  }

  const assetResponse = await context.next();
  const contentType = assetResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html')) return assetResponse;

  const snapshot = await getPublicSeoSnapshot().catch(() => null);
  if (!snapshot) return assetResponse;
  const exists = routeExists(pathname, snapshot);
  const rawHtml = await assetResponse.text();
  const html = injectSeoIntoHtml(rawHtml, exists ? `${pathname}${url.search}` : '/404', baseUrl, snapshot);
  const headers = new Headers(assetResponse.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
  return new Response(html, { status: exists ? 200 : 404, headers });
}
