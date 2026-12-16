import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildNewsSitemapXml,
  buildRobotsTxt,
  buildSitemapXml,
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
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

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
    const configured = Boolean(env.ADMIN_USERNAME && env.ADMIN_PASSWORD && env.SESSION_SECRET);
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
    if (!env.ADMIN_USERNAME || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
      return json({ error: 'Configure ADMIN_USERNAME, ADMIN_PASSWORD, and SESSION_SECRET in Cloudflare Pages settings.' }, 503);
    }
    if (username !== env.ADMIN_USERNAME.trim() || password !== env.ADMIN_PASSWORD) {
      return json({ error: 'Invalid username or password.' }, 401);
    }
    const token = await signSession({ username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 }, env.SESSION_SECRET);
    return json({ authenticated: true, user: {
      uid: 'secret-admin', username, displayName: username,
      email: 'Admin@trendkhabar.com', photoURL: null, provider: 'secret-env',
    } }, 200, { 'Set-Cookie': cookieHeader(token, request) });
  }
  if (pathname === '/api/auth/setup' && request.method === 'POST') {
    return json({ error: 'Preview credential setup is not available on Cloudflare Pages. Configure server credentials or use Firebase Authentication.' }, 410);
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const secure = new URL(request.url).protocol === 'https:';
    const cookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`;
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
