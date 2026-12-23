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
import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { onRequest } from '../functions/[[path]].ts';
import {
  FirestoreQuotaError,
  clearUploadedImageCacheForTesting,
  getCachedSsrHtml,
  getPublicSeoSnapshot,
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
import { PublicNewsApp } from '../src/components/PublicNewsApp.tsx';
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
    next: async () =>
      new Response(SAMPLE_SHELL_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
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
      assert.ok((firstHome.headers.get('Cache-Control') || '').includes('s-maxage=60'));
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
