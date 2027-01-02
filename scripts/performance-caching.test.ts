/**
 * Automated tests for TrendKhabar caching, SSR hydration, image delivery,
 * draft/admin cache isolation, background job separation, cron auth,
 * bounded retry/backoff, and Firestore read reduction.
 *
 * Uses mocked fetch, mocked Cloudflare caches.default, and SSR React markup —
 * zero live Firestore reads/writes and zero production mutations.
 * Run with: npx tsx scripts/performance-caching.test.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { onRequest } from '../functions/[[path]].ts';
import {
  FirestoreQuotaError,
  buildRobotsTxt,
  routeExistsInSnapshot,
  resolveRouteHttpStatus,
  clearUploadedImageCacheForTesting,
  fetchUploadedImageDoc,
  getPublicArticleSnapshotBySlug,
  getCachedSsrHtml,
  getPublicSeoSnapshot,
  getPublicSiteSettingsCached,
  injectSeoIntoHtml,
  invalidateSeoSnapshotCache,
  resetSeoSnapshotStateForTesting,
  setCachedSsrHtml,
} from '../server/seoService.ts';
import workerDefault, {
  resetWorkerSyncStateForTesting,
  triggerCronSyncWithRetry,
} from '../workers/seo-cron-worker.ts';
import { EditorialImage } from '../src/components/EditorialImage.tsx';
import { AdSlot } from '../src/components/AdSlot.tsx';
import { isArticleRoute, PublicNewsApp } from '../src/components/PublicNewsApp.tsx';
import { SearchPage } from '../src/pages/SearchPage.tsx';
import { PublicRuntimeProvider, type PublicRuntimeActions } from '../src/lib/publicRuntime.tsx';
import { RouterProvider } from '../src/lib/router.tsx';
import { sanitizeIsomorphicHtml } from '../src/lib/sharedUtils.ts';
import { createServer as createViteServer } from 'vite';
import { SsrDataProvider, type SsrPayload } from '../src/lib/ssrContext.tsx';
import type { Article, BootstrapData, HomeData } from '../src/types/news.ts';

function makeInMemoryCache() {
  const store = new Map<string, Response>();
  return {
    async match(req: Request | string) {
      const key = typeof req === 'string' ? req : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req: Request | string, res: Response) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res.clone());
    },
    async delete(req: Request | string) {
      const key = typeof req === 'string' ? req : req.url;
      return store.delete(key);
    },
    keys() {
      return Array.from(store.keys());
    },
    size() {
      return store.size;
    },
    clear() {
      store.clear();
    },
  };
}

const SAMPLE_SHELL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Trend Khabar</title>
    <meta name="description" content="Default description" />
    <link rel="stylesheet" href="/assets/index-test.css" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

interface MockCounters {
  firestoreCalls: number;
  settingsCalls: number;
  postsQueryCalls: number;
  mediaCalls: number;
  gtmCalls: number;
  gscCalls: number;
  ga4Calls: number;
  seoReportReadsWrites: number;
}

function createCounters(): MockCounters {
  return {
    firestoreCalls: 0,
    settingsCalls: 0,
    postsQueryCalls: 0,
    mediaCalls: 0,
    gtmCalls: 0,
    gscCalls: 0,
    ga4Calls: 0,
    seoReportReadsWrites: 0,
  };
}

function makeFirestorePostDoc(opts: {
  slug: string;
  title: string;
  status?: 'published' | 'draft' | 'scheduled';
  categorySlug?: string;
  categoryName?: string;
  featuredImage?: string;
  authorName?: string;
  isTrending?: boolean;
  publishedAtMs?: number;
}) {
  const pubMs = opts.publishedAtMs ?? Date.now() - 3_600_000;
  return {
    document: {
      name: `projects/focused-theorem-b6t0w/databases/testdb/documents/posts/${opts.slug}`,
      fields: {
        title: { stringValue: opts.title },
        slug: { stringValue: opts.slug },
        excerpt: { stringValue: `${opts.title} summary excerpt.` },
        content: { stringValue: `<p>${opts.title} full verified reporting body.</p>` },
        status: { stringValue: opts.status ?? 'published' },
        categorySlug: { stringValue: opts.categorySlug ?? 'world' },
        categoryName: { stringValue: opts.categoryName ?? 'World' },
        featuredImage: {
          stringValue:
            opts.featuredImage ??
            'https://firebasestorage.googleapis.com/v0/b/focused-theorem-b6t0w.firebasestorage.app/o/article-images%2Fphoto-1.webp?alt=media&token=abc-123-preserve',
        },
        featuredImageAlt: { stringValue: `${opts.title} hero photo` },
        authorName: { stringValue: opts.authorName ?? 'Tariq Mahmood' },
        isTrending: { booleanValue: opts.isTrending ?? false },
        trendingStartedAtMs: { integerValue: String(pubMs) },
        trendingExpiresAtMs: { integerValue: String(pubMs + 10 * 86_400_000) },
        publishedAtMs: { integerValue: String(pubMs) },
      },
    },
  };
}

function installFirestoreMock(
  counters: MockCounters,
  getPostDocs: () => Array<ReturnType<typeof makeFirestorePostDoc>>,
  options?: { auxiliaryStatus?: number; postsStatus?: number; delayMs?: number },
) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (options?.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }

    if (url.includes('searchconsole.googleapis.com') || url.includes('google.com/webmasters')) {
      counters.gscCalls += 1;
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('analyticsdata.googleapis.com')) {
      counters.ga4Calls += 1;
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('googletagmanager.com')) {
      counters.gtmCalls += 1;
      return new Response('// gtm container mock', { status: 200 });
    }
    if (url.includes('firestore.googleapis.com')) {
      counters.firestoreCalls += 1;
      if (url.includes('seo_reports') || url.includes('sitemapSubmissions')) {
        counters.seoReportReadsWrites += 1;
      }
      if (url.includes('/documents/settings/site')) {
        counters.settingsCalls += 1;
        if (options?.auxiliaryStatus && options.auxiliaryStatus !== 200) {
          return new Response('Settings upstream failure', { status: options.auxiliaryStatus });
        }
        return new Response(
          JSON.stringify({
            fields: {
              siteName: { stringValue: 'Trend Khabar' },
              defaultAuthorName: { stringValue: 'Tariq Mahmood' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/documents/uploaded_images/')) {
        counters.mediaCalls += 1;
        if (url.includes('img-bench-missing')) {
          return new Response('', { status: 404 });
        }
        return new Response(
          JSON.stringify({
            fields: {
              mimeType: { stringValue: 'image/webp' },
              dataBase64: { stringValue: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes(':runQuery')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const col = body?.structuredQuery?.from?.[0]?.collectionId;
        if (col === 'posts') {
          counters.postsQueryCalls += 1;
          if (options?.postsStatus && options.postsStatus !== 200) {
            return new Response('Posts query failure', { status: options.postsStatus });
          }
          return new Response(JSON.stringify(getPostDocs()), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (options?.auxiliaryStatus && options.auxiliaryStatus !== 200) {
          return new Response('Aux query failure', { status: options.auxiliaryStatus });
        }
        if (col === 'categories') {
          return new Response(
            JSON.stringify([
              {
                document: {
                  name: 'projects/p/databases/d/documents/categories/world',
                  fields: {
                    name: { stringValue: 'World' },
                    slug: { stringValue: 'world' },
                    description: { stringValue: 'World desk coverage.' },
                    displayOrder: { integerValue: '1' },
                  },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

function makePagesCtx(url: string, opts?: { method?: string; headers?: Record<string, string>; env?: Record<string, string | undefined>; body?: string }) {
  return {
    request: new Request(url, {
      method: opts?.method || 'GET',
      headers: opts?.headers,
      body: opts?.body,
    }),
    env: opts?.env || {},
    next: async () => {
      // Cloudflare Pages serves public/ assets before the SPA fallback.
      // Mirror the committed security.txt static asset in this test context.
      if (new URL(url).pathname === '/.well-known/security.txt') {
        return new Response(readFileSync('public/.well-known/security.txt', 'utf8'), {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      return new Response(SAMPLE_SHELL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
    waitUntil: () => {},
  };
}

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    resetSeoSnapshotStateForTesting();
    clearUploadedImageCacheForTesting();
    resetWorkerSyncStateForTesting();
    await fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error('  ', err instanceof Error ? err.stack || err.message : err);
  }
}

async function main() {
  const origFetch = globalThis.fetch;
  const origCaches = (globalThis as { caches?: unknown }).caches;

  try {
    // 1. Edge cache hits/misses, ETag 304, query normalization, and sitemaps caching
    await runTest('Edge HTML & sitemap caching hits across cold isolates, supports ETag 304, and strips tracking params', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      installFirestoreMock(counters, () => [
        makeFirestorePostDoc({ slug: 'world-summit-2026', title: 'World Summit 2026', isTrending: true }),
      ]);

      // First visit: MISS -> reads Firestore once (5 requests) and caches HTML + snapshot
      const firstHome = await onRequest(makePagesCtx('https://www.trendkhabar.com/'));
      assert.equal(firstHome.status, 200);
      assert.equal(firstHome.headers.get('X-TrendKhabar-Cache'), 'MISS');
      const etag = firstHome.headers.get('ETag');
      assert.ok(etag, 'Public 200 SSR response should set ETag');
      assert.ok((firstHome.headers.get('Cache-Control') || '').includes('s-maxage=30'));
      assert.equal(counters.firestoreCalls, 5);

      // Simulate a fresh Cloudflare isolate (wipe isolate memory; shared caches.default remains warm)
      resetSeoSnapshotStateForTesting();

      // Second visit with UTM tracking params hits the normalized cached HTML key with 0 Firestore calls
      const hitHome = await onRequest(
        makePagesCtx('https://www.trendkhabar.com/?utm_source=newsletter&fbclid=xyz123'),
      );
      assert.equal(hitHome.status, 200);
      assert.equal(hitHome.headers.get('X-TrendKhabar-Cache'), 'HIT');
      assert.equal(counters.firestoreCalls, 5, 'Cache HIT across isolates must execute 0 Firestore calls');

      // Conditional ETag request returns 304 Not Modified without body
      const notModified = await onRequest(
        makePagesCtx('https://www.trendkhabar.com/', { headers: { 'If-None-Match': etag! } }),
      );
      assert.equal(notModified.status, 304);
      assert.equal(counters.firestoreCalls, 5);

      // Another cold isolate visiting an uncached route (/post/world-summit-2026) reuses shared snapshot from caches.default!
      resetSeoSnapshotStateForTesting();
      const postRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/post/world-summit-2026'));
      assert.equal(postRes.status, 200);
      assert.equal(counters.firestoreCalls, 5, 'Cold isolate must rehydrate PublicCatalogSnapshot from caches.default with 0 Firestore reads');

      // Sitemap, RSS, News Sitemap work and reuse cache on repeat hits across isolates
      const sitemapRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/sitemap.xml'));
      assert.equal(sitemapRes.status, 200);
      assert.ok((await sitemapRes.text()).includes('world-summit-2026'));
      resetSeoSnapshotStateForTesting();
      const sitemapHit = await onRequest(makePagesCtx('https://www.trendkhabar.com/sitemap.xml'));
      assert.equal(sitemapHit.status, 200);
      assert.equal(counters.firestoreCalls, 5);
    });

    // 2. Cache invalidation after article publish / edit / unpublish
    await runTest('Cache invalidation refreshes public pages & sitemaps promptly after publish and unpublish', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      let docs = [makeFirestorePostDoc({ slug: 'initial-story', title: 'Initial Story', isTrending: true })];
      installFirestoreMock(counters, () => docs);

      // Warm caches — new-story does not exist yet (404, uncached)
      const homeBefore = await onRequest(makePagesCtx('https://www.trendkhabar.com/'));
      assert.equal(homeBefore.status, 200);
      const missingBefore = await onRequest(makePagesCtx('https://www.trendkhabar.com/post/new-story'));
      assert.equal(missingBefore.status, 404);
      assert.equal(missingBefore.headers.get('Cache-Control'), 'no-store');

      // Simulate article publish in Firestore + in-memory/edge cache invalidation
      docs = [
        makeFirestorePostDoc({ slug: 'initial-story', title: 'Initial Story', isTrending: true }),
        makeFirestorePostDoc({ slug: 'new-story', title: 'Breaking New Story', isTrending: true }),
      ];
      // Simulate admin invalidate call with an invalid/unauthenticated request first (must be 401/403)
      const unauthInv = await onRequest(
        makePagesCtx('https://www.trendkhabar.com/api/seo/invalidate-cache', {
          method: 'POST',
          headers: { Origin: 'https://www.trendkhabar.com', 'Content-Type': 'application/json' },
          body: '{}',
        }),
      );
      assert.equal(unauthInv.status, 401);

      // Perform server/edge invalidation (mirroring authenticated admin invalidate-cache)
      invalidateSeoSnapshotCache();
      await edgeCache.put(
        'https://www.trendkhabar.com/__tk_internal_cache/edge-gen-v1',
        new Response('g-after-publish', { status: 200 }),
      );

      const newPostAfter = await onRequest(makePagesCtx('https://www.trendkhabar.com/post/new-story'));
      assert.equal(newPostAfter.status, 200);
      assert.ok((await newPostAfter.text()).includes('Breaking New Story'));

      const homeAfter = await onRequest(makePagesCtx('https://www.trendkhabar.com/'));
      assert.ok((await homeAfter.text()).includes('Breaking New Story'));

      // Unpublish initial-story -> set status to draft + invalidate
      docs = [
        makeFirestorePostDoc({ slug: 'initial-story', title: 'Initial Story', status: 'draft' }),
        makeFirestorePostDoc({ slug: 'new-story', title: 'Breaking New Story', isTrending: true }),
      ];
      invalidateSeoSnapshotCache();
      await edgeCache.put(
        'https://www.trendkhabar.com/__tk_internal_cache/edge-gen-v1',
        new Response('g-after-unpublish', { status: 200 }),
      );

      const unpublishedRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/post/initial-story'));
      assert.equal(unpublishedRes.status, 404, 'Unpublished article must return 404 immediately after invalidation');
    });

    // 3. Draft isolation & private/admin route cache isolation & error never cached
    await runTest('Draft/scheduled articles never leak publicly; admin/search/errors are never cached', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      installFirestoreMock(counters, () => [
        makeFirestorePostDoc({ slug: 'public-dispatch', title: 'Public Dispatch' }),
        makeFirestorePostDoc({ slug: 'secret-draft-leak', title: 'Secret Draft Leak', status: 'draft' }),
        makeFirestorePostDoc({ slug: 'scheduled-future', title: 'Scheduled Future', status: 'scheduled' }),
      ]);

      const homeText = await (await onRequest(makePagesCtx('https://www.trendkhabar.com/'))).text();
      assert.ok(homeText.includes('Public Dispatch'));
      assert.equal(homeText.includes('Secret Draft Leak'), false, 'Draft must never appear on homepage SSR');
      assert.equal(homeText.includes('Scheduled Future'), false, 'Scheduled post must never appear publicly');

      const draftPost = await onRequest(makePagesCtx('https://www.trendkhabar.com/post/secret-draft-leak'));
      assert.equal(draftPost.status, 404);
      assert.equal(draftPost.headers.get('Cache-Control'), 'no-store');

      const sitemapText = await (await onRequest(makePagesCtx('https://www.trendkhabar.com/sitemap.xml'))).text();
      assert.equal(sitemapText.includes('secret-draft-leak'), false);
      assert.equal(sitemapText.includes('scheduled-future'), false);

      // Admin and search must return no-store and must NEVER enter edgeCache
      const cacheCountBeforeAdmin = edgeCache.size();
      const adminRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/admin'));
      assert.equal(adminRes.status, 200);
      assert.ok((adminRes.headers.get('Cache-Control') || '').includes('no-store'));
      const searchRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/search?q=public'));
      assert.equal(searchRes.status, 200);
      assert.equal(searchRes.headers.get('Cache-Control'), 'no-store');
      assert.equal(edgeCache.size(), cacheCountBeforeAdmin, 'Admin and search responses must not populate edge cache');

      // Internal cache prefix must be unreachable externally
      const internalProbe = await onRequest(makePagesCtx('https://www.trendkhabar.com/__tk_internal_cache/edge-gen-v1'));
      assert.equal(internalProbe.status, 404);

      // Failed Firestore posts query must NOT cache empty snapshot
      resetSeoSnapshotStateForTesting();
      edgeCache.clear();
      installFirestoreMock(counters, () => [], { postsStatus: 500 });
      await assert.rejects(() => getPublicSeoSnapshot());
      assert.equal(edgeCache.size(), 0, 'Errors must never cache empty snapshot');

      // Bounded SSR HTML cache hit/miss & invalidation check
      setCachedSsrHtml('k1', '<html>cached</html>');
      assert.equal(getCachedSsrHtml('k1'), '<html>cached</html>');
      invalidateSeoSnapshotCache();
      assert.equal(getCachedSsrHtml('k1'), null);
    });

    // 4. Partial auxiliary failure preserves live metadata and avoids 30-min degraded lock-in
    await runTest('Partial Firestore failure preserves prior live settings and does not cache degraded state into shared cache', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();

      // First good load populates lastKnownGoodSnapshot
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'live-story', title: 'Live Story' })]);
      const goodSnap = await getPublicSeoSnapshot();
      assert.equal(goodSnap.degraded, undefined);
      assert.equal(goodSnap.categories[0]?.slug, 'world');

      // Simulate cache invalidation + auxiliary 503 failure while posts succeeds
      invalidateSeoSnapshotCache();
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'live-story', title: 'Live Story' })], {
        auxiliaryStatus: 503,
      });
      let sharedPutCalled = false;
      const degradedSnap = await getPublicSeoSnapshot({
        match: async () => null,
        put: async () => {
          sharedPutCalled = true;
        },
      });
      assert.equal(degradedSnap.degraded, true);
      assert.equal(degradedSnap.categories[0]?.slug, 'world', 'Must preserve prior known-good categories');
      assert.equal(sharedPutCalled, false, 'Degraded snapshot must not be written into shared edge cache');
    });

    // 5. Concurrent request deduplication (stampede prevention)
    await runTest('Concurrent request deduplication collapses stampeding snapshot, media, and cron calls', async () => {
      const counters = createCounters();
      installFirestoreMock(
        counters,
        () => [makeFirestorePostDoc({ slug: 'concurrent-story', title: 'Concurrent Story' })],
        { delayMs: 25 },
      );
      (globalThis as { caches?: unknown }).caches = undefined;

      const snaps = await Promise.all(Array.from({ length: 10 }, () => getPublicSeoSnapshot()));
      assert.equal(snaps.length, 10);
      assert.equal(counters.postsQueryCalls, 1, '10 concurrent getPublicSeoSnapshot calls must perform 1 posts query');
      assert.equal(counters.settingsCalls, 1, '10 concurrent getPublicSeoSnapshot calls must perform 1 settings read');

      // Concurrent overlapping cron calls share one execution
      const [cron1, cron2] = await Promise.all([
        onRequest(
          makePagesCtx('https://www.trendkhabar.com/api/cron/seo-sync', {
            method: 'POST',
            headers: { Authorization: 'Bearer cron-secret-123' },
            env: { CRON_SECRET: 'cron-secret-123' },
          }),
        ),
        onRequest(
          makePagesCtx('https://www.trendkhabar.com/api/cron/seo-sync', {
            method: 'POST',
            headers: { Authorization: 'Bearer cron-secret-123' },
            env: { CRON_SECRET: 'cron-secret-123' },
          }),
        ),
      ]);
      assert.equal(cron1.status, 200);
      assert.equal(cron2.status, 200);
      const body1 = (await cron1.json()) as { deduplicated?: boolean };
      const body2 = (await cron2.json()) as { deduplicated?: boolean };
      assert.ok(body1.deduplicated || body2.deduplicated, 'Second concurrent cron call must attach to in-flight run');
      assert.equal(counters.postsQueryCalls, 2, 'Overlapping cron runs must execute only 1 extra snapshot refresh total');
    });

    // 6. SSR hydration without duplicate client fetching across public routes
    await runTest('SSR renders all public route types and hydrates React pages with zero duplicate client calls', async () => {
      const counters = createCounters();
      installFirestoreMock(counters, () => [
        makeFirestorePostDoc({ slug: 'ssr-hero-story', title: 'SSR Hero Story', isTrending: true }),
      ]);
      const snap = await getPublicSeoSnapshot();

      const routesToCheck = [
        '/',
        '/post/ssr-hero-story',
        '/posts/ssr-hero-story',
        '/news/ssr-hero-story',
        '/article/ssr-hero-story',
        '/articles/ssr-hero-story',
        '/blog/ssr-hero-story',
        '/story/ssr-hero-story',
        '/stories/ssr-hero-story',
        '/dispatch/ssr-hero-story',
        '/dispatches/ssr-hero-story',
        '/category/world',
        '/trending',
        '/latest',
        '/author/tariq-mahmood',
      ];
      for (const routePath of routesToCheck) {
        const html = await injectSeoIntoHtml(
          SAMPLE_SHELL_HTML,
          routePath,
          'https://www.trendkhabar.com',
          snap,
          false,
          {},
        );
        assert.ok(html.includes('id="__TK_SSR_DATA__"'), `${routePath} must include serialized __TK_SSR_DATA__`);
        assert.ok(html.includes('<link rel="canonical"'), `${routePath} must preserve canonical URL`);
        assert.ok(html.includes('SSR Hero Story'), `${routePath} must contain server-rendered article headline`);
      }

      // Admin route must never inject public SSR data or GA4 scripts
      const adminHtml = await injectSeoIntoHtml(
        SAMPLE_SHELL_HTML,
        '/admin',
        'https://www.trendkhabar.com',
        snap,
        false,
        { GA4_MEASUREMENT_ID: 'G-TEST99999' },
      );
      assert.equal(adminHtml.includes('id="__TK_SSR_DATA__"'), false);
      assert.equal(adminHtml.includes('tk-ga4-deferred-config'), false);

      // Verify React hydration payload seeds newsStore cleanly when window is present
      const sampleArticle: Article = {
        id: 'ssr-hero-story',
        title: 'SSR Hero Story',
        slug: 'ssr-hero-story',
        excerpt: 'Summary',
        content: '<p>Body content</p>',
        featuredImage: 'https://firebasestorage.googleapis.com/v0/b/p/o/a.webp?alt=media',
        featuredImageAlt: 'Hero alt',
        categoryId: 'world',
        categorySlug: 'world',
        categoryName: 'World',
        authorUid: '',
        authorName: 'Tariq Mahmood',
        authorEmail: 'editorial@trendkhabar.com',
        authorBio: 'Senior Editor',
        authorPhoto: '',
        status: 'published',
        isTrending: true,
        isTrendingActive: true,
        trendingStartedAt: new Date().toISOString(),
        trendingExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        trendingStartedAtMs: Date.now(),
        trendingExpiresAtMs: Date.now() + 86_400_000,
        trendingRemainingDays: 1,
        trendingRemainingHours: 24,
        isBreaking: false,
        isFeatured: true,
        editorsChoice: true,
        seoTitle: 'SSR Hero Story',
        seoDescription: 'Summary',
        readingTimeMinutes: 2,
        viewsCount: 10,
        hasViewData: true,
        scheduledFor: null,
        scheduledForMs: 0,
        publishedAt: new Date().toISOString(),
        publishedAtMs: Date.now(),
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        category: { id: 'world', name: 'World', slug: 'world', description: 'World', displayOrder: 1 },
        tags: [],
      };
      const bootstrap: BootstrapData = {
        settings: {
          id: 'site',
          siteName: 'Trend Khabar',
          tagline: 'Independent Global Journalism',
          logoText: 'Trend Khabar',
          contactEmail: 'editorial@trendkhabar.com',
          defaultSeoTitle: 'Trend Khabar',
          defaultSeoDescription: 'Global News',
          twitterHandle: '@trendkhabar',
          commentsEnabled: false,
          newsletterHeading: 'Dispatch',
          newsletterSubheading: 'Sub',
          tickerText: '',
          footerAbout: 'About',
          socialLinksJson: '{}',
          ga4MeasurementId: '',
          gscVerificationTag: '',
          gscSiteUrl: 'https://www.trendkhabar.com/',
          defaultAuthorName: 'Tariq Mahmood',
          defaultAuthorBio: 'Senior Editor',
          defaultAuthorPhoto: '',
        },
        categories: [{ id: 'world', name: 'World', slug: 'world', description: 'World', displayOrder: 1 }],
        navigation: [],
        breaking: [],
        activeSponsors: [],
      };
      const homeData: HomeData = {
        heroArticle: sampleArticle,
        secondaryFeatured: [],
        trending: [sampleArticle],
        latest: [sampleArticle],
        popular: [sampleArticle],
        techBusiness: [],
        worldNews: [sampleArticle],
        pakistanNews: [],
        entertainmentSports: [],
      };

      const ssrPayload: SsrPayload = {
        pathname: '/',
        search: '',
        nowMs: Date.now(),
        origin: 'https://www.trendkhabar.com',
        bootstrap,
        route: { kind: 'home', data: homeData },
      };

      // Simulate browser seeding from SSR payload using real newsStore via Vite SSR module loader
      const vite = await createViteServer({
        server: { middlewareMode: true, ws: false, hmr: false },
        appType: 'custom',
        logLevel: 'silent',
      });
      try {
        const newsStore = (await vite.ssrLoadModule('/src/lib/newsStore.ts')) as {
          seedPublicStoreFromSsr: (ssr: SsrPayload | null | undefined) => void;
          clearPublicStoreCachesForTesting: () => void;
          getPublicBootstrap: (opts?: { fromServer?: boolean }) => Promise<BootstrapData>;
          getArticleBySlug: (slug: string) => Promise<{ article: Article } | null>;
          getActiveSponsorBanners: () => Promise<BootstrapData['activeSponsors']>;
        };
        newsStore.clearPublicStoreCachesForTesting();
        (globalThis as { window?: unknown }).window = {};
        try {
          newsStore.seedPublicStoreFromSsr(ssrPayload);
          newsStore.seedPublicStoreFromSsr({
            ...ssrPayload,
            pathname: '/post/ssr-hero-story',
            route: {
              kind: 'article',
              slug: 'ssr-hero-story',
              data: {
                article: sampleArticle,
                related: [],
                trending: [],
                previousArticle: null,
                nextArticle: null,
              },
            },
          });
          const [cachedDetail, cachedSponsors] = await Promise.all([
            newsStore.getArticleBySlug('ssr-hero-story'),
            newsStore.getActiveSponsorBanners(),
          ]);
          assert.equal(cachedDetail?.article.slug, 'ssr-hero-story');
          assert.equal(cachedSponsors?.length, 0);
        } finally {
          delete (globalThis as { window?: unknown }).window;
        }
        assert.ok(typeof newsStore.getPublicBootstrap === 'function');
      } finally {
        await vite.close();
      }

      // Render HomePage under PublicRuntimeProvider spying on client calls (sync render must invoke 0 fetches)
      let runtimeCalls = 0;
      const spyRuntime: PublicRuntimeActions = {
        getHomeData: async () => {
          runtimeCalls += 1;
          return homeData;
        },
        getActiveSponsorBanners: async () => {
          runtimeCalls += 1;
          return [];
        },
      };
      const renderedHome = renderToString(
        createElement(SsrDataProvider, {
          value: ssrPayload,
          children: createElement(PublicRuntimeProvider, {
            value: spyRuntime,
            children: createElement(RouterProvider, {
              initialPathname: '/',
              initialSearch: '',
              children: createElement(PublicNewsApp, { pathname: '/', bootstrap }),
            }),
          }),
        }),
      );
      assert.ok(renderedHome.includes('SSR Hero Story'));
      assert.equal(runtimeCalls, 0);
    });

    // 7. Image delivery, browser caching, lazy/eager loading, and URL preservation
    await runTest('/api/media/:id uses immutable browser + edge caching and Storage image URLs load directly with preserved attributes', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      installFirestoreMock(counters, () => []);

      const media1 = await onRequest(makePagesCtx('https://www.trendkhabar.com/api/media/img-cache-check-1'));
      assert.equal(media1.status, 200);
      assert.equal(media1.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
      assert.equal(media1.headers.get('ETag'), '"img-cache-check-1"');
      assert.equal(counters.mediaCalls, 1);

      // Simulate new isolate: caches.default returns image without Firestore lookup
      clearUploadedImageCacheForTesting();
      const media2 = await onRequest(makePagesCtx('https://www.trendkhabar.com/api/media/img-cache-check-1'));
      assert.equal(media2.status, 200);
      assert.equal(counters.mediaCalls, 1, 'Repeat /api/media fetch must not hit Firestore');

      // Conditional ETag -> 304
      const media304 = await onRequest(
        makePagesCtx('https://www.trendkhabar.com/api/media/img-cache-check-1', {
          headers: { 'If-None-Match': '"img-cache-check-1"' },
        }),
      );
      assert.equal(media304.status, 304);

      // Firebase Storage URL preservation + priority vs lazy loading attributes
      const storageUrl =
        'https://firebasestorage.googleapis.com/v0/b/focused-theorem-b6t0w.firebasestorage.app/o/article-images%2Flead-photo.webp?alt=media&token=keep-this-token-123';
      const heroMarkup = renderToStaticMarkup(
        createElement(EditorialImage, {
          src: storageUrl,
          alt: 'Lead story image',
          priority: true,
          width: 1200,
          height: 675,
        }),
      );
      assert.ok(heroMarkup.includes(storageUrl.replace(/&/g, '&amp;')), 'Exact Firebase Storage URL + token must be preserved');
      assert.ok(heroMarkup.includes('loading="eager"'));
      assert.ok(heroMarkup.includes('fetchPriority="high"') || heroMarkup.includes('fetchpriority="high"'));
      assert.ok(heroMarkup.includes('width="1200"') && heroMarkup.includes('height="675"'));

      const cardMarkup = renderToStaticMarkup(
        createElement(EditorialImage, {
          src: storageUrl,
          alt: 'Secondary card image',
          priority: false,
          width: 400,
          height: 225,
        }),
      );
      assert.ok(cardMarkup.includes('loading="lazy"'));
      assert.ok(cardMarkup.includes('decoding="async"'));

      const bodyHtml = sanitizeIsomorphicHtml(`<p>Lead</p><img src="${storageUrl}" alt="Inline photo" />`);
      assert.ok(bodyHtml.includes('loading="lazy"'));
      assert.ok(bodyHtml.includes('decoding="async"'));
      assert.ok(bodyHtml.includes(storageUrl.replace(/&/g, '&amp;')));

      // Verify AdSlot lazy loads non-top sponsor banner directly from image URL
      const sponsorHtml = renderToStaticMarkup(
        createElement(SsrDataProvider, {
          value: {
            pathname: '/',
            search: '',
            nowMs: 1_700_000_000_000,
            origin: 'https://www.trendkhabar.com',
            route: { kind: 'static', pageKey: 'about' },
            bootstrap: {
              settings: {} as BootstrapData['settings'],
              categories: [],
              navigation: [],
              breaking: [],
              activeSponsors: [
                {
                  id: 'sp-1',
                  title: 'Sponsor Banner',
                  placement: 'leaderboard',
                  imageUrl: storageUrl,
                  altText: 'Sponsor alt',
                  targetUrl: 'https://example.com',
                  badgeText: 'Sponsored',
                  isActive: true,
                  priority: 80,
                },
              ],
            },
          },
          children: createElement(AdSlot, { variant: 'leaderboard' }),
        }),
      );
      assert.ok(sponsorHtml.includes('loading="lazy"'));
      assert.ok(sponsorHtml.includes(storageUrl.replace(/&/g, '&amp;')));

      // Empty or placeholder campaigns must not leave visible ad-slot boxes.
      const placeholderHtml = renderToStaticMarkup(
        createElement(SsrDataProvider, {
          value: {
            pathname: '/',
            search: '',
            nowMs: 1_700_000_000_000,
            origin: 'https://www.trendkhabar.com',
            route: { kind: 'static', pageKey: 'about' },
            bootstrap: {
              settings: {} as BootstrapData['settings'],
              categories: [],
              navigation: [],
              breaking: [],
              activeSponsors: [
                {
                  id: 'sp-placeholder',
                  title: 'AD SLOT',
                  placement: 'leaderboard',
                  // Valid creative and destination test the placeholder-title rule directly.
                  imageUrl: storageUrl,
                  altText: 'Placeholder creative',
                  targetUrl: 'https://example.com',
                  badgeText: 'Sponsored',
                  isActive: true,
                },
              ],
            },
          },
          children: createElement(AdSlot, { variant: 'leaderboard' }),
        }),
      );
      assert.equal(placeholderHtml, '', 'Placeholder sponsor entries must not render an empty ad box.');
    });

    // 8. Background jobs NOT running on normal public page visits
    await runTest('Normal public page visits and sitemap reads trigger zero background GSC/GA4/SEO sync jobs', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      installFirestoreMock(counters, () => [
        makeFirestorePostDoc({ slug: 'traffic-test-article', title: 'Traffic Test Article', isTrending: true }),
      ]);

      const publicUrls = [
        'https://www.trendkhabar.com/',
        'https://www.trendkhabar.com/post/traffic-test-article',
        'https://www.trendkhabar.com/category/world',
        'https://www.trendkhabar.com/latest',
        'https://www.trendkhabar.com/trending',
        'https://www.trendkhabar.com/author/tariq-mahmood',
        'https://www.trendkhabar.com/sitemap.xml',
        'https://www.trendkhabar.com/news-sitemap.xml',
        'https://www.trendkhabar.com/rss.xml',
      ];
      for (const u of publicUrls) {
        const res = await onRequest(makePagesCtx(u));
        assert.equal(res.status, 200);
      }

      assert.equal(counters.gscCalls, 0, 'Public visits must trigger 0 Search Console API calls');
      assert.equal(counters.ga4Calls, 0, 'Public visits must trigger 0 GA4 Data API calls');
      assert.equal(counters.seoReportReadsWrites, 0, 'Public visits must execute 0 seo_reports / sitemapSubmissions Firestore operations');
    });

    // 9. Cron authorization & bounded retry/backoff behavior
    await runTest('Cron worker and /api/cron/seo-sync enforce CRON_SECRET auth and perform bounded exponential backoff retries', async () => {
      // Pages Function rejects missing/invalid CRON_SECRET
      const badPagesCron = await onRequest(
        makePagesCtx('https://www.trendkhabar.com/api/cron/seo-sync', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong-secret' },
          env: { CRON_SECRET: 'real-cron-secret' },
        }),
      );
      assert.equal(badPagesCron.status, 401);

      // Worker /trigger rejects unauthorized and wrong method
      const badWorkerRes = await workerDefault.fetch(
        new Request('https://cron.example.com/trigger', {
          method: 'POST',
          headers: { Authorization: 'Bearer wrong' },
        }),
        { CRON_SECRET: 'real-cron-secret', APP_URL: 'https://www.trendkhabar.com' },
      );
      assert.equal(badWorkerRes.status, 401);

      // Worker scheduled skips cleanly when CRON_SECRET missing
      let scheduledFetchCalled = false;
      globalThis.fetch = async () => {
        scheduledFetchCalled = true;
        return new Response('{}', { status: 200 });
      };
      const bgPromises: Promise<unknown>[] = [];
      await workerDefault.scheduled(
        { scheduledTime: Date.now(), cron: '0 2 * * *' },
        { APP_URL: 'https://www.trendkhabar.com' },
        { waitUntil: (p) => bgPromises.push(p), passThroughOnException: () => {} },
      );
      assert.equal(scheduledFetchCalled, false);

      // Retry + backoff on transient 503 then 200 success
      let attemptsSeen = 0;
      const recordedDelays: number[] = [];
      globalThis.fetch = async () => {
        attemptsSeen += 1;
        if (attemptsSeen < 3) {
          return new Response('Upstream busy', { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      };
      const retrySuccess = await triggerCronSyncWithRetry(
        'https://www.trendkhabar.com/api/cron/seo-sync',
        'secret',
        { source: 'test' },
        {
          maxRetries: 2,
          baseDelayMs: 100,
          maxDelayMs: 5_000,
          sleep: async (ms) => {
            recordedDelays.push(ms);
          },
        },
      );
      assert.equal(retrySuccess.status, 200);
      assert.equal(retrySuccess.attempts, 3);
      assert.equal(recordedDelays.length, 2);
      assert.ok(recordedDelays[1] >= recordedDelays[0], 'Backoff delay must increase across attempts');

      // Non-retryable 401 must NOT retry
      resetWorkerSyncStateForTesting();
      let authFailAttempts = 0;
      globalThis.fetch = async () => {
        authFailAttempts += 1;
        return new Response('Unauthorized', { status: 401 });
      };
      const nonRetryable = await triggerCronSyncWithRetry(
        'https://www.trendkhabar.com/api/cron/seo-sync',
        'bad-secret',
        { source: 'test' },
        { maxRetries: 2, sleep: async () => {} },
      );
      assert.equal(nonRetryable.status, 401);
      assert.equal(nonRetryable.attempts, 1, '401 Unauthorized must never be retried');
      assert.equal(authFailAttempts, 1);

      // Retry exhaustion stops cleanly at maxRetries + 1 attempts (no infinite loop)
      resetWorkerSyncStateForTesting();
      let always500Attempts = 0;
      globalThis.fetch = async () => {
        always500Attempts += 1;
        return new Response('Internal Error', { status: 500 });
      };
      const exhausted = await triggerCronSyncWithRetry(
        'https://www.trendkhabar.com/api/cron/seo-sync',
        'secret',
        { source: 'test' },
        { maxRetries: 2, sleep: async () => {} },
      );
      assert.equal(exhausted.status, 500);
      assert.equal(exhausted.attempts, 3);
      assert.equal(always500Attempts, 3);

      // Concurrent worker calls share singleflight run
      resetWorkerSyncStateForTesting();
      let concurrentCount = 0;
      globalThis.fetch = async () => {
        concurrentCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response('{"ok":true}', { status: 200 });
      };
      const [c1, c2] = await Promise.all([
        triggerCronSyncWithRetry('https://www.trendkhabar.com/api/cron/seo-sync', 's', {}),
        triggerCronSyncWithRetry('https://www.trendkhabar.com/api/cron/seo-sync', 's', {}),
      ]);
      assert.equal(c1.status, 200);
      assert.equal(c2.status, 200);
      assert.equal(concurrentCount, 1);
    });

    // 10. Firestore quota 429 cooldown guardrail still preserved
    await runTest('Firestore 429 still activates quota cooldown cleanly', async () => {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' } }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' } },
        );
      await assert.rejects(() => getPublicSeoSnapshot(), (err: unknown) => err instanceof FirestoreQuotaError);
    });

    await runTest('Published article slug reads survive a failed catalog query without exposing nonpublished posts', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const slug = 'recovered-supabase-story';
      const supabaseRow = {
        id: slug,
        slug,
        title: 'Recovered Supabase Story',
        excerpt: 'A verified published article.',
        content: '<p>Full article content is preserved.</p>',
        status: 'published',
        category_slug: 'world',
        category_name: 'World',
        author_name: 'Tariq Mahmood',
        featured_image: 'https://images.example.test/story.webp',
        published_at_ms: Date.now() - 60_000,
        published_at: new Date(Date.now() - 60_000).toISOString(),
      };
      let fullCatalogCalls = 0;
      let directArticleCalls = 0;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.hostname === 'firestore.googleapis.com') {
          if (url.pathname.endsWith('/documents/settings/site')) {
            return new Response(JSON.stringify({ fields: {} }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response('[]', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.hostname === 'supabase.test') {
          if (url.searchParams.get('slug') === `eq.${slug}`) {
            directArticleCalls += 1;
            return new Response(JSON.stringify([supabaseRow]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url.searchParams.get('limit') === '25') {
            return new Response(JSON.stringify([supabaseRow]), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          fullCatalogCalls += 1;
          return new Response('temporary database failure', { status: 503 });
        }
        return new Response('{}', { status: 200 });
      }) as typeof fetch;

      const response = await onRequest(
        makePagesCtx(`https://www.trendkhabar.com/api/public/posts/${slug}`, {
          env: {
            SUPABASE_URL: 'https://supabase.test',
            SUPABASE_SERVICE_ROLE_KEY: 'test-only-secret',
          },
        }),
      );
      const payload = (await response.json()) as { article?: Article };
      assert.equal(response.status, 200);
      assert.equal(payload.article?.title, 'Recovered Supabase Story');
      assert.equal(fullCatalogCalls, 1);
      assert.equal(directArticleCalls, 1);
    });

    await runTest('Article SSR recovers from a failed collection snapshot with an exact published document read', async () => {
      (globalThis as { caches?: unknown }).caches = undefined;
      const slug = 'ssr-recovered-published-story';
      const publishedDoc = makeFirestorePostDoc({
        slug,
        title: 'SSR Recovered Published Story',
      }).document;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.hostname !== 'firestore.googleapis.com') {
          return new Response('{}', { status: 200 });
        }
        if (url.pathname.endsWith('/documents/settings/site')) {
          return new Response(JSON.stringify({ fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.pathname.endsWith(':runQuery')) {
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          if (body?.structuredQuery?.from?.[0]?.collectionId === 'posts') {
            return new Response('collection query unavailable', { status: 503 });
          }
          return new Response('[]', { status: 200 });
        }
        if (url.pathname.endsWith(`/documents/posts/${slug}`)) {
          return new Response(JSON.stringify(publishedDoc), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      const response = await onRequest(makePagesCtx(`https://www.trendkhabar.com/post/${slug}`));
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.ok(html.includes('SSR Recovered Published Story'));
      assert.ok(html.includes(`<link rel="canonical" href="https://www.trendkhabar.com/post/${slug}"`));
      assert.ok(html.includes('application/ld+json'));
    });

    await runTest('Firestore slug fallback validates exact published documents and preserves transient failures', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const slug = 'legacy-published-story';
      const publishedDoc = makeFirestorePostDoc({ slug, title: 'Legacy Published Story' }).document;
      let directStatus = 200;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.hostname !== 'firestore.googleapis.com') {
          return new Response('{}', { status: 200 });
        }
        if (url.pathname.endsWith('/documents/settings/site')) {
          return new Response(JSON.stringify({ fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.pathname.endsWith(':runQuery')) {
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          const collectionId = body?.structuredQuery?.from?.[0]?.collectionId;
          if (collectionId === 'posts') {
            return new Response('collection query unavailable', { status: 503 });
          }
          return new Response('[]', { status: 200 });
        }
        if (url.pathname.endsWith(`/documents/posts/${slug}`)) {
          return new Response(JSON.stringify(publishedDoc), {
            status: directStatus,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('{}', { status: 200 });
      }) as typeof fetch;

      const recovered = await getPublicArticleSnapshotBySlug(slug, { env: {} });
      assert.equal(recovered?.posts[0]?.slug, slug);
      assert.equal(recovered?.posts[0]?.status, 'published');

      resetSeoSnapshotStateForTesting();
      directStatus = 429;
      await assert.rejects(
        () => getPublicArticleSnapshotBySlug(slug, { env: {} }),
        (error: unknown) => error instanceof FirestoreQuotaError,
      );
      const rateLimitedResponse = await onRequest(
        makePagesCtx(`https://www.trendkhabar.com/api/public/posts/${slug}`),
      );
      assert.equal(rateLimitedResponse.status, 503);
      directStatus = 503;
      await assert.rejects(() => getPublicArticleSnapshotBySlug(slug, { env: {} }));
      const upstreamErrorResponse = await onRequest(
        makePagesCtx(`https://www.trendkhabar.com/api/public/posts/${slug}`),
      );
      assert.notEqual(upstreamErrorResponse.status, 404);
    });

    await runTest('Slug fallback rejects drafts, scheduled, removed and unknown documents', async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.hostname !== 'firestore.googleapis.com') {
          return new Response('{}', { status: 200 });
        }
        if (url.pathname.endsWith('/documents/settings/site')) {
          return new Response(JSON.stringify({ fields: {} }), { status: 200 });
        }
        const slug = url.pathname.split('/').pop() || '';
        if (slug === 'unknown-story') return new Response('{}', { status: 404 });
        const status = slug === 'draft-story' ? 'draft' : slug === 'scheduled-story' ? 'scheduled' : 'published';
        const docSlug = slug === 'slug-mismatch' ? 'different-story' : slug;
        const doc = makeFirestorePostDoc({ slug: docSlug, title: docSlug, status }).document;
        if (slug === 'removed-story') {
          Object.assign(doc.fields, { isDeleted: { booleanValue: true } });
        }
        return new Response(JSON.stringify(doc), { status: 200 });
      }) as typeof fetch;

      assert.equal(await getPublicArticleSnapshotBySlug('draft-story', { env: {} }), null);
      resetSeoSnapshotStateForTesting();
      assert.equal(await getPublicArticleSnapshotBySlug('scheduled-story', { env: {} }), null);
      resetSeoSnapshotStateForTesting();
      assert.equal(await getPublicArticleSnapshotBySlug('removed-story', { env: {} }), null);
      resetSeoSnapshotStateForTesting();
      assert.equal(await getPublicArticleSnapshotBySlug('unknown-story', { env: {} }), null);
      resetSeoSnapshotStateForTesting();
      assert.equal(await getPublicArticleSnapshotBySlug('slug-mismatch', { env: {} }), null);
    });

    // 11. Degraded cachedSnapshot must not lock getPublicSiteSettingsCached onto stale settings
    await runTest('getPublicSiteSettingsCached skips degraded cachedSnapshot and reads live settings/site', async () => {
      const counters = createCounters();
      (globalThis as { caches?: unknown }).caches = undefined;

      // Step 1: initial good snapshot populates lastKnownGoodSnapshot
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'live-story', title: 'Live Story' })]);
      await getPublicSeoSnapshot();

      // Step 2: invalidate & fail auxiliary queries so cachedSnapshot has degraded: true
      invalidateSeoSnapshotCache();
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'live-story', title: 'Live Story' })], {
        auxiliaryStatus: 503,
      });
      const degradedSnap = await getPublicSeoSnapshot();
      assert.equal(degradedSnap.degraded, true);

      // Step 3: auxiliary recovers; getPublicSiteSettingsCached must NOT trust the degraded snapshot
      const settingsCallsBefore = counters.settingsCalls;
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'live-story', title: 'Live Story' })]);
      const freshSettings = await getPublicSiteSettingsCached();
      assert.equal(freshSettings?.siteName, 'Trend Khabar');
      assert.equal(counters.settingsCalls, settingsCallsBefore + 1, 'Degraded snapshot must not short-circuit live settings lookup');
    });

    // 12. Utility paths (/.well-known/* and /auth/*) skip Firestore snapshot entirely
    await runTest('Utility HTML routes (/.well-known/* and /auth/*) trigger zero Firestore snapshot reads', async () => {
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const counters = createCounters();
      installFirestoreMock(counters, () => [makeFirestorePostDoc({ slug: 'story-1', title: 'Story 1' })]);

      const wellKnownRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/.well-known/security.txt'));
      assert.equal(wellKnownRes.status, 200);
      assert.equal(counters.firestoreCalls, 0);

      const authRes = await onRequest(makePagesCtx('https://www.trendkhabar.com/auth/callback'));
      assert.equal(authRes.status, 200);
      assert.equal(authRes.headers.get('Cache-Control'), 'no-store');
      assert.equal(counters.firestoreCalls, 0);

      // Normal /author/admin still resolves settings/default author redirect cleanly
      const authorAdminRedirect = await onRequest(makePagesCtx('https://www.trendkhabar.com/author/admin'));
      assert.equal(authorAdminRedirect.status, 301);
      assert.equal(authorAdminRedirect.headers.get('Location'), 'https://www.trendkhabar.com/author/tariq-mahmood');
    });

    // 13. SearchPage SSR with empty tags and synchronous SSR seeding in App
    await runTest('SearchPage uses empty SSR tags without refetching and App seeds public store synchronously during render', async () => {
      const bootstrap: BootstrapData = {
        settings: {
          id: 'site',
          siteName: 'Trend Khabar',
          tagline: 'Tagline',
          logoText: 'Trend Khabar',
          contactEmail: 'editorial@trendkhabar.com',
          defaultSeoTitle: 'Trend Khabar',
          defaultSeoDescription: 'Desc',
          twitterHandle: '@trendkhabar',
          commentsEnabled: true,
          newsletterHeading: 'Dispatch',
          newsletterSubheading: 'Sub',
          tickerText: '',
          footerAbout: 'About',
          socialLinksJson: '{}',
          ga4MeasurementId: '',
          gscVerificationTag: '',
          gscSiteUrl: 'https://www.trendkhabar.com/',
          defaultAuthorName: 'Tariq Mahmood',
          defaultAuthorBio: 'Editor',
          defaultAuthorPhoto: '',
        },
        categories: [{ id: 'world', name: 'World', slug: 'world', description: 'World', displayOrder: 1 }],
        navigation: [],
        breaking: [],
        activeSponsors: [],
      };
      const searchPayload: SsrPayload = {
        pathname: '/search',
        search: '?q=summit',
        nowMs: Date.now(),
        origin: 'https://www.trendkhabar.com',
        bootstrap,
        route: {
          kind: 'search',
          q: 'summit',
          categorySlug: '',
          tagSlug: '',
          page: 1,
          data: { items: [], total: 0, page: 1, totalPages: 1 },
          tags: [],
        },
      };

      let tagFetches = 0;
      let searchFetches = 0;
      const runtime: PublicRuntimeActions = {
        getPublicTags: async () => {
          tagFetches += 1;
          return [];
        },
        searchPublicArticles: async () => {
          searchFetches += 1;
          return { items: [], total: 0, page: 1, totalPages: 1 };
        },
      };

      const markup = renderToString(
        createElement(SsrDataProvider, {
          value: searchPayload,
          children: createElement(PublicRuntimeProvider, {
            value: runtime,
            children: createElement(RouterProvider, {
              initialPathname: '/search',
              initialSearch: '?q=summit',
              children: createElement(SearchPage, { bootstrap }),
            }),
          }),
        }),
      );
      assert.ok(markup.includes('No Articles Found'));
      assert.equal(tagFetches, 0);
      assert.equal(searchFetches, 0);

      // Verify App synchronously triggers render-phase seeding before any useEffect runs
      const vite = await createViteServer({
        server: { middlewareMode: true, ws: false, hmr: false },
        appType: 'custom',
        logLevel: 'silent',
      });
      (globalThis as { window?: unknown }).window = {
        location: {
          pathname: '/search',
          search: '?q=summit',
          href: 'https://www.trendkhabar.com/search?q=summit',
        },
      };
      try {
        const appMod = (await vite.ssrLoadModule('/src/App.tsx')) as {
          default: (props: { initialSsrData?: SsrPayload | null }) => ReturnType<typeof createElement>;
        };
        const newsStoreMod = (await vite.ssrLoadModule('/src/lib/newsStore.ts')) as {
          clearPublicStoreCachesForTesting: () => void;
          getPublicTags: () => Promise<unknown[]>;
          getActiveSponsorBanners: () => Promise<unknown[]>;
        };
        newsStoreMod.clearPublicStoreCachesForTesting();
        const appHtml = renderToString(createElement(appMod.default, { initialSsrData: searchPayload }));
        assert.ok(appHtml.includes('Search'));
        // Confirm public tags & sponsors resolve immediately from cache seeded synchronously during render
        const [seededTags, seededSponsors] = await Promise.all([
          newsStoreMod.getPublicTags(),
          newsStoreMod.getActiveSponsorBanners(),
        ]);
        assert.equal(seededTags.length, 0);
        assert.equal(seededSponsors.length, 0);
      } finally {
        delete (globalThis as { window?: unknown }).window;
        await vite.close();
      }
    });

    // 14. Client comment caching/dedup/invalidation and user profile ensure caching
    await runTest('Client getApprovedArticleComments & ensureUserWorkspaceProfile cache, deduplicate, skip errors, and invalidate cleanly', async () => {
      let commentGetDocsCalls = 0;
      let userGetDocCalls = 0;
      let shouldFailComments = false;
      let shouldFailUser = false;

      const vite = await createViteServer({
        server: { middlewareMode: true, ws: false, hmr: false },
        appType: 'custom',
        logLevel: 'silent',
        ssr: {
          noExternal: ['firebase'],
        },
        plugins: [
          {
            name: 'mock-firebase-sdks',
            enforce: 'pre',
            resolveId(id) {
              if (
                id === 'firebase/app' ||
                id === 'firebase/auth' ||
                id === 'firebase/firestore' ||
                id === 'firebase/storage'
              ) {
                return `\0mock-${id}`;
              }
              return null;
            },
            load(id) {
              if (id === '\0mock-firebase/app') {
                return `
                  export const getApps = () => [{ name: '[DEFAULT]' }];
                  export const getApp = () => ({ name: '[DEFAULT]' });
                  export const initializeApp = () => ({ name: '[DEFAULT]' });
                `;
              }
              if (id === '\0mock-firebase/storage') {
                return `export const getStorage = () => ({});`;
              }
              if (id === '\0mock-firebase/auth') {
                return `
                  export const browserLocalPersistence = {};
                  export const getAuth = () => ({ currentUser: null });
                  export const getRedirectResult = async () => null;
                  export class GoogleAuthProvider { addScope() {} setCustomParameters() {} }
                  export const onAuthStateChanged = () => () => {};
                  export const sendEmailVerification = async () => {};
                  export const sendPasswordResetEmail = async () => {};
                  export const setPersistence = async () => {};
                  export const signInWithEmailAndPassword = async () => ({ user: null });
                  export const signInWithPopup = async () => ({ user: null });
                  export const signInWithRedirect = async () => {};
                  export const signOut = async () => { globalThis.__mockSignOutCalls = (globalThis.__mockSignOutCalls || 0) + 1; };
                `;
              }
              if (id === '\0mock-firebase/firestore') {
                return `
                  export class Timestamp { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } }
                  export const initializeFirestore = () => ({});
                  export const getFirestore = () => ({});
                  export const collection = (_db, name) => ({ path: name });
                  export const doc = (_db, ...parts) => ({ path: parts.join('/') });
                  export const where = () => ({});
                  export const orderBy = () => ({});
                  export const limit = () => ({});
                  export const startAfter = () => ({});
                  export const documentId = () => '__name__';
                  export const query = (col) => ({ col });
                  export const serverTimestamp = () => new Date();
                  export const increment = (n) => n;
                  export const getCountFromServer = async () => ({ data: () => ({ count: 0 }) });
                  export const onSnapshot = () => () => {};
                  export const writeBatch = () => ({ set() {}, update() {}, delete() {}, commit: async () => {} });
                  export const setDoc = async () => {};
                  export const updateDoc = async () => {};
                  export const deleteDoc = async () => {};
                  export const getDocFromServer = async (ref) => globalThis.__mockFirestore.getDoc(ref);
                  export const getDoc = async (ref) => globalThis.__mockFirestore.getDoc(ref);
                  export const getDocs = async (q) => globalThis.__mockFirestore.getDocs(q);
                `;
              }
              return null;
            },
          },
        ],
      });

      (globalThis as { __mockFirestore?: unknown }).__mockFirestore = {
        getDocs: async () => {
          commentGetDocsCalls += 1;
          await new Promise((r) => setTimeout(r, 10));
          if (shouldFailComments) {
            throw new Error('Transient Firestore error');
          }
          return {
            docs: [
              {
                id: 'c-1',
                data: () => ({
                  postId: 'p-1',
                  postSlug: 'cached-story',
                  postTitle: 'Cached Story',
                  authorName: 'Reader One',
                  body: 'Verified comment',
                  status: 'approved',
                  createdAt: new Date(1_700_000_000_000),
                  updatedAt: new Date(1_700_000_000_000),
                }),
              },
            ],
          };
        },
        getDoc: async () => {
          userGetDocCalls += 1;
          await new Promise((r) => setTimeout(r, 10));
          if (shouldFailUser) {
            const err = new Error('Simulated getDoc failure');
            throw err;
          }
          return {
            exists: () => true,
            data: () => ({ email: 'reader@example.com', displayName: 'Reader One' }),
          };
        },
      };

      try {
        const firebaseMod = (await vite.ssrLoadModule('/src/lib/firebase.ts')) as {
          ensureUserWorkspaceProfile: (u: { uid: string; email: string; displayName: string }) => Promise<void>;
          workspaceLogOut: () => Promise<void>;
          clearUserProfileCacheForTesting: () => void;
        };
        const newsStoreMod = (await vite.ssrLoadModule('/src/lib/newsStore.ts')) as {
          getApprovedArticleComments: (slug: string) => Promise<Array<{ id: string; body: string }>>;
          invalidateArticleCommentsCache: (slug?: string) => void;
          clearPublicStoreCachesForTesting: () => void;
        };

        newsStoreMod.clearPublicStoreCachesForTesting();
        firebaseMod.clearUserProfileCacheForTesting();

        // Comments: error is NOT cached
        shouldFailComments = true;
        const failedComments = await newsStoreMod.getApprovedArticleComments('cached-story');
        assert.equal(failedComments.length, 0);
        assert.equal(commentGetDocsCalls, 1);

        // Next recovery + 5 concurrent calls dedup to 1 getDocs call
        shouldFailComments = false;
        const concurrentComments = await Promise.all(
          Array.from({ length: 5 }, () => newsStoreMod.getApprovedArticleComments('cached-story')),
        );
        assert.equal(commentGetDocsCalls, 2);
        assert.equal(concurrentComments[0]?.[0]?.body, 'Verified comment');

        // Repeat call hits cache -> 0 additional reads
        await newsStoreMod.getApprovedArticleComments('cached-story');
        assert.equal(commentGetDocsCalls, 2);

        // Invalidation clears cache -> triggers fresh read
        newsStoreMod.invalidateArticleCommentsCache('cached-story');
        await newsStoreMod.getApprovedArticleComments('cached-story');
        assert.equal(commentGetDocsCalls, 3);

        // User profile ensure: error not cached, concurrent dedup + repeat cached, logout clears cache
        const readerUser = { uid: 'readerUid123456', email: 'reader@example.com', displayName: 'Reader One' };
        shouldFailUser = true;
        await assert.rejects(() => firebaseMod.ensureUserWorkspaceProfile(readerUser));
        assert.equal(userGetDocCalls, 1);

        shouldFailUser = false;
        await Promise.all([
          firebaseMod.ensureUserWorkspaceProfile(readerUser),
          firebaseMod.ensureUserWorkspaceProfile(readerUser),
          firebaseMod.ensureUserWorkspaceProfile(readerUser),
        ]);
        assert.equal(userGetDocCalls, 2, 'Concurrent ensureUserWorkspaceProfile must share 1 getDoc');

        await firebaseMod.ensureUserWorkspaceProfile(readerUser);
        assert.equal(userGetDocCalls, 2, 'Subsequent navigation with unchanged profile must make 0 getDoc reads');

        await firebaseMod.workspaceLogOut();
        await firebaseMod.ensureUserWorkspaceProfile(readerUser);
        assert.equal(userGetDocCalls, 3, 'Sign-out must clear profile cache for next sign-in');
      } finally {
        delete (globalThis as { __mockFirestore?: unknown }).__mockFirestore;
        await vite.close();
      }
    });


    await runTest('Legacy homepage aliases redirect to canonical homepage without intermediate /home 404', async () => {
      const homeAlias = await onRequest(makePagesCtx('https://www.trendkhabar.com/home/'));
      assert.equal(homeAlias.status, 301);
      assert.equal(homeAlias.headers.get('Location'), 'https://www.trendkhabar.com/');

      const phpAlias = await onRequest(makePagesCtx('http://www.trendkhabar.com/index.php'));
      assert.equal(phpAlias.status, 301);
      assert.equal(phpAlias.headers.get('Location'), 'https://www.trendkhabar.com/');
    });

    await runTest('Robots policy excludes Cloudflare utility endpoints but allows image transformations', () => {
      const robots = buildRobotsTxt();
      assert.match(robots, /Allow: \/cdn-cgi\/image\//);
      assert.equal((robots.match(/Disallow: \/cdn-cgi\//g) || []).length, 5);
    });

    await runTest('SEO route matching is case-insensitive and supports encoded article/category slugs', () => {
      const snapshot = {
        fetchedAtMs: Date.now(),
        settings: { defaultAuthorName: 'Tariq Mahmood' },
        categories: [{ id: 'opinion', slug: 'Opinion', name: 'Opinion', description: '', displayOrder: 1 }],
        navigation: [],
        posts: [{
          id: 'global-markets-recovery',
          slug: 'Global-Markets-Recovery',
          title: 'Global Markets Recovery',
          authorName: 'Tariq Mahmood',
          authorBio: '',
          authorPhoto: '',
        }],
      } as unknown as Parameters<typeof routeExistsInSnapshot>[1];

      const articleAliases = [
        '/post/global-markets-recovery',
        '/posts/global-markets-recovery',
        '/news/global-markets-recovery',
        '/article/global-markets-recovery',
        '/articles/global-markets-recovery',
        '/blog/global-markets-recovery',
        '/story/global-markets-recovery',
        '/stories/global-markets-recovery',
        '/dispatch/global-markets-recovery',
        '/dispatches/global-markets-recovery',
      ];
      for (const articlePath of articleAliases) {
        assert.equal(routeExistsInSnapshot(articlePath, snapshot), true, `${articlePath} must resolve to the published article`);
        assert.equal(resolveRouteHttpStatus(articlePath, snapshot), 200, `${articlePath} must return HTTP 200`);
        assert.equal(isArticleRoute(articlePath), true, `${articlePath} must be routed by the public app`);
      }
      assert.equal(routeExistsInSnapshot('/post/GLOBAL-MARKETS-RECOVERY?utm_source=gsc', snapshot), true);
      assert.equal(routeExistsInSnapshot('/category/opinion', snapshot), true);
      assert.equal(routeExistsInSnapshot('/category/%6fpinion/', snapshot), true);
      assert.equal(routeExistsInSnapshot('/post/nonexistent-story', snapshot), false);
      assert.equal(resolveRouteHttpStatus('/post/nonexistent-story', snapshot), 404);
    });

    // 15. Comparable Firestore reads BEFORE vs AFTER measurement scenario
    await runTest('Comparable BEFORE vs AFTER Firestore read measurement across SSR, feeds, media, and stampede', async () => {
      const articles = [
        makeFirestorePostDoc({ slug: 'story-alpha', title: 'Story Alpha', isTrending: true }),
        makeFirestorePostDoc({ slug: 'story-beta', title: 'Story Beta', isTrending: true }),
      ];
      const routes = [
        '/',
        '/',
        '/post/story-alpha',
        '/post/story-beta',
        '/post/story-alpha',
        '/category/world',
        '/category/world',
        '/latest',
        '/latest',
        '/trending',
        '/author/tariq-mahmood',
        '/author/tariq-mahmood',
        '/sitemap.xml',
        '/rss.xml',
      ];
      const mediaIds = ['img-bench-1', 'img-bench-1', 'img-bench-missing', 'img-bench-missing'];

      // ---- BEFORE (Uncached baseline: no edge cache, fresh isolate per request, no media 404 negative cache, no stampede dedup) ----
      const beforeCounters = createCounters();
      (globalThis as { caches?: unknown }).caches = undefined;
      installFirestoreMock(beforeCounters, () => articles);

      // 14 public page/feed visits without HTML or shared snapshot caching
      for (const _route of routes) {
        resetSeoSnapshotStateForTesting();
        await getPublicSeoSnapshot();
      }
      // 4 media lookups (2 existing + 2 missing) without cache or negative 404 cache
      for (const id of mediaIds) {
        clearUploadedImageCacheForTesting();
        await fetchUploadedImageDoc(id).catch(() => null);
      }
      // 10 cold concurrent snapshot callers with no single-flight dedup (each triggers a cold fetch)
      for (let i = 0; i < 10; i += 1) {
        resetSeoSnapshotStateForTesting();
        await getPublicSeoSnapshot();
      }
      // 1 cache invalidation + 2 post-publish route reloads
      resetSeoSnapshotStateForTesting();
      await getPublicSeoSnapshot();
      resetSeoSnapshotStateForTesting();
      await getPublicSeoSnapshot();

      // ---- AFTER (With edge HTML cache, shared catalog snapshot, single-flight dedup, media LRU + negative cache, invalidation) ----
      resetSeoSnapshotStateForTesting();
      clearUploadedImageCacheForTesting();
      const edgeCache = makeInMemoryCache();
      (globalThis as { caches?: unknown }).caches = { default: edgeCache };
      const afterCounters = createCounters();
      installFirestoreMock(afterCounters, () => articles);

      // 14 public page/feed visits across different routes/isolates
      for (const route of routes) {
        const res = await onRequest(makePagesCtx(`https://www.trendkhabar.com${route}`));
        assert.equal(res.status, 200);
      }
      // 4 media lookups (first hits/misses once, repeat hits edge/memory + negative 404 cache)
      for (const id of mediaIds) {
        await onRequest(makePagesCtx(`https://www.trendkhabar.com/api/media/${id}`));
      }
      // 10 concurrent snapshot callers on a fresh uncached isolate (single-flight dedup)
      resetSeoSnapshotStateForTesting();
      edgeCache.clear();
      await Promise.all(Array.from({ length: 10 }, () => getPublicSeoSnapshot()));

      // 1 invalidation + 2 post-publish route reloads (first builds snapshot, second reuses snapshot)
      invalidateSeoSnapshotCache();
      await edgeCache.put(
        'https://www.trendkhabar.com/__tk_internal_cache/edge-gen-v1',
        new Response('g-bench-2', { status: 200 }),
      );
      await onRequest(makePagesCtx('https://www.trendkhabar.com/'));
      await onRequest(makePagesCtx('https://www.trendkhabar.com/post/story-alpha'));

      console.log(
        `  [Benchmark] Comparable Firestore HTTP reads — BEFORE (uncached): ${beforeCounters.firestoreCalls} ` +
          `(postsQueries=${beforeCounters.postsQueryCalls}, settings=${beforeCounters.settingsCalls}, media=${beforeCounters.mediaCalls}) | ` +
          `AFTER (cached/deduped): ${afterCounters.firestoreCalls} ` +
          `(postsQueries=${afterCounters.postsQueryCalls}, settings=${afterCounters.settingsCalls}, media=${afterCounters.mediaCalls})`,
      );

      assert.ok(
        afterCounters.firestoreCalls < beforeCounters.firestoreCalls,
        `Expected cached Firestore reads (${afterCounters.firestoreCalls}) to be strictly lower than uncached baseline (${beforeCounters.firestoreCalls})`,
      );
      assert.equal(afterCounters.postsQueryCalls, 3, 'Expected 1 initial snapshot + 1 cold stampede dedup + 1 post-invalidation refresh');
      assert.equal(afterCounters.mediaCalls, 2, 'Expected 1 read for img-bench-1 and 1 read for img-bench-missing (negative cached on repeat)');
    });
  } finally {
    globalThis.fetch = origFetch;
    if (origCaches === undefined) {
      delete (globalThis as { caches?: unknown }).caches;
    } else {
      (globalThis as { caches?: unknown }).caches = origCaches;
    }
    resetSeoSnapshotStateForTesting();
    clearUploadedImageCacheForTesting();
    resetWorkerSyncStateForTesting();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
