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
} from '../server/seoService.ts';

type PagesContext = {
  request: Request;
  env: Record<string, string | undefined>;
  next: () => Promise<Response>;
};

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

async function requireAdmin(request: Request): Promise<boolean> {
  return Boolean(await verifyAuthorizedFirebaseAdminBearer(request.headers.get('Authorization') || undefined));
}

async function handleApi(context: PagesContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === '/api/seo/invalidate-cache' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    if (!(await requireAdmin(request))) return json({ error: 'Authorized publisher session required.' }, 401);
    invalidateSeoSnapshotCache();
    return json({ ok: true });
  }
  if (pathname === '/api/newsletter/subscribe' && request.method === 'POST') {
    if (!isTrustedRequest(request)) return json({ error: 'Forbidden request origin.' }, 403);
    const body = (await request.json().catch(() => ({}))) as {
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
    const body = (await request.json().catch(() => ({}))) as {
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
  const mediaMatch = pathname.match(/^\/api\/media\/([a-z0-9-]+)$/);
  if (mediaMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    const imageId = mediaMatch[1];
    if (imageId.length > 128) return json({ error: 'Invalid media ID.' }, 400);
    const etag = `"${imageId}"`;
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' } });
    }
    try {
      const docData = await fetchUploadedImageDoc(imageId);
      if (!docData) {
        return new Response('Image not found.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      const binary = atob(docData.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new Response(request.method === 'HEAD' ? null : bytes, {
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
    } catch {
      return new Response('Unable to load image.', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  }
  return json({ error: 'API route not found.' }, 404);
}

const CANONICAL_ORIGIN = 'https://www.trendkhabar.com';

function getBaseUrl(request: Request, env: Record<string, string | undefined>): string {
  const requestUrl = new URL(request.url);
  const hostname = requestUrl.hostname.toLowerCase();

  // The purchased production host has one canonical origin.
  if (hostname === 'trendkhabar.com' || hostname === 'www.trendkhabar.com') {
    return CANONICAL_ORIGIN;
  }

  // Keep Cloudflare preview deployments on their own origin unless APP_URL is explicitly set.
  const configured = (env.APP_URL || '').trim();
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

  if (url.hostname.toLowerCase() === 'trendkhabar.com') {
    url.protocol = 'https:';
    url.hostname = 'www.trendkhabar.com';
    return Response.redirect(url.toString(), 308);
  }

  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 308);
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) return handleApi(context);
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();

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
  const sitemapShard = pathname.match(/^\/sitemap-([1-9]\d*)\.xml$/);
  if (['/sitemap.xml', '/news-sitemap.xml', '/llms.txt', '/llms-full.txt'].includes(pathname) || sitemapShard) {
    try {
      const snapshot = await getPublicSeoSnapshot();
      if (pathname === '/news-sitemap.xml') {
        const { xml, stats } = buildNewsSitemapResult(baseUrl, snapshot);
        const headers: Record<string, string> = {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': stats.isEmpty ? 'no-cache, max-age=0' : 'public, max-age=300',
          'X-News-Sitemap-Status': stats.isEmpty ? 'empty' : 'ok',
          'X-News-Sitemap-Count': String(stats.recentNewsCount),
          'X-News-Sitemap-Recent': String(stats.recentNewsCount),
          'X-News-Sitemap-Older': String(stats.olderPublishedCount),
          ...securityHeaders,
        };
        if (stats.isEmpty || stats.excludedCount > 0) {
          headers['X-News-Sitemap-Diagnostic'] = stats.diagnostic;
        }
        return new Response(request.method === 'HEAD' ? null : xml, {
          status: 200,
          headers,
        });
      }
      const bodies: Record<string, string> = {
        '/sitemap.xml': buildSitemapXml(baseUrl, snapshot),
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
  if (assetResponse.status >= 500) return assetResponse;
  const contentType = assetResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html')) return assetResponse;

  const snapshot = await getPublicSeoSnapshot().catch(() => null);
  if (!snapshot) return assetResponse;

  const rawHtml = await assetResponse.text();
  try {
    const exists = routeExists(pathname, snapshot);
    const html = injectSeoIntoHtml(rawHtml, exists ? `${pathname}${url.search}` : '/404', baseUrl, snapshot);
    const headers = new Headers(assetResponse.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
    return new Response(html, { status: exists ? 200 : 404, headers });
  } catch {
    const headers = new Headers(assetResponse.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    for (const [name, value] of Object.entries(securityHeaders)) headers.set(name, value);
    return new Response(rawHtml, { status: assetResponse.status, headers });
  }
}
