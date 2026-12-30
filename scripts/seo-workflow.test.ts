/**
 * End-to-End Verification Suite for Trend Khabar Automated Publishing SEO Workflow (Tests A–J).
 *
 * Covers:
 * - Test A: Article publish -> SEO validation, Supabase PostgreSQL upsert, sitemap & News sitemap inclusion
 * - Test B: Canonical URL HTTP 200 & SSR HTML without JS execution (Cloudflare Pages + injectSeoIntoHtml)
 * - Test C: Google News sitemap 48h window & publication metadata ("Trend Khabar", en)
 * - Test D: >48h article exclusion from /news-sitemap.xml while retained in /sitemap.xml
 * - Test E: Search Console sitemap synchronization via OAuth 2.0 & rejection of Google Indexing API (410)
 * - Test F: Honest indexing status reporting (Never infers Indexed from sitemap submission)
 * - Test G: Article update refreshes lastmod in /sitemap.xml & dateModified/headline in JSON-LD
 * - Test H: Delete (HTTP 410 + tombstone + Supabase delete) and Unpublish (HTTP 404 + sitemap removal)
 * - Test I: Scheduled cron maintenance, exponential backoff retries, duplicate submission guard, stale cleanup
 * - Test J: Pre-publish SEO validation blockers, robots.txt Googlebot & Google-InspectionTool access
 *
 * Run with: npx tsx scripts/seo-workflow.test.ts
 */

import assert from 'node:assert/strict';
import { onRequest } from '../functions/[[path]].ts';
import { validateArticleForPublishing } from '../src/lib/articleSeoValidation.ts';
import { resolvePublicAuthor } from '../src/lib/sharedUtils.ts';
import { upsertCutoverPost } from '../server/supabaseAdapter.ts';
import {
  clearGoogleTokenCacheForTesting,
  cleanupStaleSeoRecords,
  enqueueSeoRetryTask,
  getInMemoryWorkflowTelemetry,
  inspectRecentArticlesInGsc,
  mapInspectionToDisplayStatus,
  resetSeoWorkflowStateForTesting,
} from '../server/googleAnalyticsGsc.ts';
import {
  auditXmlSitemapsAndRobots,
  buildLlmsFullTxt,
  buildNewsSitemapResult,
  buildRobotsTxt,
  buildRssXml,
  buildSitemapXml,
  clearDeletedSlug,
  injectSeoIntoHtml,
  mapSupabaseRowToFirestorePost,
  markSlugDeleted,
  PRODUCTION_CANONICAL_ORIGIN,
  resetSeoSnapshotStateForTesting,
  resolveRouteHttpStatus,
  type FirestorePost,
  type PublicCatalogSnapshot,
} from '../server/seoService.ts';
import { buildArticleSeo, buildAuthorSeo, buildCategorySeo, buildHomeSeo, optimizeSeoTitle } from '../src/lib/seo.ts';
import {
  executePublishingSeoWorkflow,
  runScheduledSeoMaintenance,
} from '../server/seoWorkflow.ts';
import { DEFAULT_SITE_SETTINGS_PUBLIC } from '../src/lib/sharedUtils.ts';
import { buildGuaranteedRelatedArticles } from '../src/lib/internalLinking.ts';
import type { Article } from '../src/types/news.ts';
import cronWorker, { resetWorkerSyncStateForTesting } from '../workers/seo-cron-worker.ts';

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    resetSeoSnapshotStateForTesting();
    clearGoogleTokenCacheForTesting();
    resetSeoWorkflowStateForTesting();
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

function makeSnapshot(posts: FirestorePost[] = []): PublicCatalogSnapshot {
  return {
    fetchedAtMs: Date.now(),
    settings: {
      ...DEFAULT_SITE_SETTINGS_PUBLIC,
      siteName: 'Trend Khabar',
      defaultAuthorName: 'Aarav Mehta',
      defaultAuthorBio: 'Senior Digital Desk Editor at Trend Khabar.',
      ga4MeasurementId: 'G-RL62MVDJCM',
      gscVerificationTag: '',
      gscSiteUrl: 'sc-domain:trendkhabar.com',
      defaultAuthorPhoto: '',
    },
    categories: [
      { id: 'world', name: 'World', slug: 'world', description: 'Global reporting and policy updates.', displayOrder: 1 },
      { id: 'business', name: 'Business', slug: 'business', description: 'Markets and economic analysis.', displayOrder: 2 },
    ],
    navigation: [],
    posts,
    sponsors: [],
  };
}

function makePost(overrides: Partial<FirestorePost> = {}): FirestorePost {
  const nowMs = Date.now();
  const slug = overrides.slug || 'global-clean-energy-accord-2026';
  return {
    id: overrides.id || slug,
    title: overrides.title || 'Global Clean Energy Accord Sets 2030 Grid Targets',
    slug,
    excerpt: 'Nations agree on grid modernization benchmarks and renewable capacity expansion targets.',
    content:
      '<p>Energy ministers endorsed an international clean grid framework on Monday, outlining storage investments, cross-border transmission corridors, and measurable emissions milestones across major industrial economies.</p><h2>Key Provisions for Grid Storage</h2><p>Participating ministries committed to transparent annual progress audits and accelerated permitting for utility-scale battery hubs across strategic regions.</p>',
    featuredImage: 'https://www.trendkhabar.com/Khabar-01.png',
    featuredImageAlt: 'Clean energy transmission towers at sunset',
    categorySlug: 'world',
    categoryName: 'World',
    tagSlugs: ['energy', 'climate'],
    tagNames: ['Energy', 'Climate'],
    authorName: 'Aarav Mehta',
    authorBio: 'Energy & Geopolitics Correspondent at Trend Khabar.',
    authorPhoto: '',
    seoTitle: 'Global Clean Energy Accord Sets 2030 Grid Targets',
    seoDescription: 'Energy ministers endorse a cross-border grid storage accord with annual progress audits.',
    publishedAtMs: overrides.publishedAtMs ?? nowMs - 2 * 3_600_000,
    updatedAtIso: new Date(overrides.publishedAtMs ?? nowMs - 2 * 3_600_000).toISOString(),
    createdAtIso: new Date(overrides.publishedAtMs ?? nowMs - 2 * 3_600_000).toISOString(),
    publishedAtIso: new Date(overrides.publishedAtMs ?? nowMs - 2 * 3_600_000).toISOString(),
    isBreaking: false,
    isTrending: false,
    isFeatured: false,
    editorsChoice: false,
    viewsCount: 0,
    readingTimeMinutes: 2,
    trendingStartedAtMs: 0,
    trendingExpiresAtMs: 0,
    status: 'published',
    ...overrides,
  };
}

const SHELL_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Trend Khabar</title>
    <meta name="description" content="Breaking news" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

const MOCK_OAUTH_ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'mock-oauth-client-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'mock-oauth-client-secret',
  GOOGLE_OAUTH_REFRESH_TOKEN: '1//mock-refresh-token',
  GA4_PROPERTY_ID: '570769384',
  GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
  GSC_SITE_URL: 'sc-domain:trendkhabar.com',
  CRON_SECRET: 'cron-secret-test-value-xyz',
  APP_URL: 'https://www.trendkhabar.com',
};

const MOCK_SUPABASE_ENV = {
  ENABLE_SUPABASE_PARALLEL: 'true',
  SUPABASE_URL: 'https://nkmoxmdvkfrfqiyaeukq.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'supabase-service-role-secret-for-test',
};

function makeRelatedTestArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'target',
    title: 'How to Check FBR Active Taxpayer List Status',
    slug: 'fbr-active-taxpayer-list-status',
    excerpt: 'FBR ATL online verification and income tax filer status in Pakistan.',
    categorySlug: 'pakistan',
    categoryName: 'Pakistan',
    tags: [{ id: 'fbr', name: 'FBR', slug: 'fbr' }],
    publishedAtMs: 1,
    ...overrides,
  } as unknown as Article;
}

async function main(): Promise<void> {
  const origFetch = globalThis.fetch;

  try {
    await runTest('Schema graph uses stable publisher and author entity IDs', () => {
      const home = buildHomeSeo(DEFAULT_SITE_SETTINGS_PUBLIC);
      const homeNodes = (home.schemaData || []) as Array<Record<string, unknown>>;
      const homeOrg = homeNodes.find((node) => node['@type'] === 'Organization');
      const website = homeNodes.find((node) => node['@type'] === 'WebSite');
      assert.equal(homeOrg?.['@id'], `${PRODUCTION_CANONICAL_ORIGIN}/#organization`);
      assert.equal(website?.['@id'], `${PRODUCTION_CANONICAL_ORIGIN}/#website`);
      assert.deepEqual(website?.['publisher'], { '@id': `${PRODUCTION_CANONICAL_ORIGIN}/#organization` });
      assert.equal(Object.prototype.hasOwnProperty.call(homeOrg || {}, 'sameAs'), false);

      const article = buildArticleSeo({
        title: 'How to Check FBR ATL Status Online',
        slug: 'how-to-check-fbr-atl-status-online',
        excerpt: 'A practical guide to checking FBR Active Taxpayer List status.',
        content: '<p>Check the status using the official FBR process.</p>',
        featuredImage: `${PRODUCTION_CANONICAL_ORIGIN}/Khabar-01.png`,
        categorySlug: 'pakistan',
        categoryName: 'Pakistan',
        authorName: 'Tariq Mahmood',
        authorBio: 'Editor at Trend Khabar covering Pakistan affairs and policy.',
        publishedAt: '2026-12-22T13:40:32.414Z',
        updatedAt: '2026-12-22T13:59:41.212Z',
      }, DEFAULT_SITE_SETTINGS_PUBLIC);
      const articleNodes = (article.schemaData || []) as Array<Record<string, unknown>>;
      const newsArticle = articleNodes.find((node) => node['@type'] === 'NewsArticle');
      const articleOrg = articleNodes.find((node) => node['@type'] === 'Organization');
      const person = newsArticle?.['author'] as Record<string, unknown> | undefined;
      assert.equal(person?.['@id'], `${PRODUCTION_CANONICAL_ORIGIN}/author/tariq-mahmood#person`);
      assert.deepEqual(person?.['worksFor'], { '@id': `${PRODUCTION_CANONICAL_ORIGIN}/#organization` });
      assert.deepEqual(newsArticle?.['publisher'], { '@id': `${PRODUCTION_CANONICAL_ORIGIN}/#organization` });
      assert.equal(articleOrg?.['@id'], `${PRODUCTION_CANONICAL_ORIGIN}/#organization`);

      const authorPage = buildAuthorSeo({
        name: 'Tariq Mahmood',
        slug: 'tariq-mahmood',
        bio: 'Editor at Trend Khabar covering Pakistan affairs and policy.',
      }, { settings: DEFAULT_SITE_SETTINGS_PUBLIC });
      const authorNodes = (authorPage.schemaData || []) as Array<Record<string, unknown>>;
      const authorPerson = authorNodes.find((node) => node['@type'] === 'Person');
      const profilePage = authorNodes.find((node) => node['@type'] === 'ProfilePage');
      assert.equal(authorPerson?.['@id'], `${PRODUCTION_CANONICAL_ORIGIN}/author/tariq-mahmood#person`);
      assert.deepEqual(profilePage?.['mainEntity'], { '@id': authorPerson?.['@id'] });
    });

    await runTest('Related coverage excludes unrelated recent posts', () => {
      const target = makeRelatedTestArticle();
      const tagMatch = makeRelatedTestArticle({
        id: 'tax-guide',
        slug: 'tax-guide',
        title: 'Pakistan Tax Guide for Individuals',
        excerpt: 'How FBR filing and taxpayer records work.',
        categorySlug: 'business',
        categoryName: 'Business',
        publishedAtMs: 2,
      });
      const keywordMatch = makeRelatedTestArticle({
        id: 'atl-help',
        slug: 'atl-help',
        title: 'FBR Active Taxpayer List Verification Guide',
        excerpt: 'Steps to verify active taxpayer status through the FBR portal.',
        categorySlug: 'technology',
        categoryName: 'Technology',
        tags: [],
        publishedAtMs: 3,
      });
      const unrelatedRecent = makeRelatedTestArticle({
        id: 'psl-cricket',
        slug: 'psl-cricket',
        title: 'PSL Cricket Team Announces New Squad',
        excerpt: 'A cricket team has announced its latest tournament squad.',
        categorySlug: 'sports',
        categoryName: 'Sports',
        tags: [{ id: 'cricket', name: 'Cricket', slug: 'cricket' }],
        publishedAtMs: 999,
      });

      const related = buildGuaranteedRelatedArticles(
        target,
        [target, tagMatch, keywordMatch, unrelatedRecent],
        3,
        4,
      );
      const slugs = related.map((article) => article.slug);
      assert.ok(slugs.includes('tax-guide'));
      assert.ok(slugs.includes('atl-help'));
      assert.ok(!slugs.includes('psl-cricket'));
      assert.equal(related.length, 2);
    });

    // TEST A: Publishing article executes validation, Supabase sync, sitemaps, GSC ping & telemetry
    await runTest('Test A: Publish workflow validates metadata, syncs Supabase, updates main + news sitemaps, and notifies GSC', async () => {
      const nowMs = Date.now();
      const post = makePost({
        slug: 'automated-publishing-seo-dispatch',
        title: 'Automated Publishing SEO Dispatch Enters Production',
        publishedAtMs: nowMs - 30 * 60_000,
      });

      const supabaseWrites: Array<{ url: string; method: string; body: string }> = [];
      const gscSitemapPings: string[] = [];

      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('supabase.co/rest/v1/posts') || url.includes('supabase.co/rest/v1/seo_reports')) {
          supabaseWrites.push({ url, method: init?.method || 'GET', body: String(init?.body || '') });
          return new Response(JSON.stringify([{ id: post.id }]), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('webmasters/v3/sites/') && url.includes('/sitemaps/')) {
          gscSitemapPings.push(url);
          return new Response(null, { status: 204 });
        }
        if (url.includes('firestore.googleapis.com')) {
          return new Response(JSON.stringify({ fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch in Test A: ${url}`);
      };

      const result = await executePublishingSeoWorkflow({
        action: 'publish',
        slug: post.slug,
        postId: post.id,
        nowMs,
        snapshotOverride: makeSnapshot([]),
        env: MOCK_OAUTH_ENV,
        supabaseEnv: MOCK_SUPABASE_ENV,
        adminBearerHeader: 'Bearer mock-admin-token',
        verifyAdmin: async () => ({ uid: '7FQlZKTEnKUhwy4xnqveyflAJx32', email: 'aribashbz@gmail.com' }),
        article: {
          id: post.id,
          slug: post.slug,
          title: post.title,
          excerpt: post.excerpt,
          content: post.content,
          featuredImage: post.featuredImage,
          featuredImageAlt: post.featuredImageAlt,
          categorySlug: post.categorySlug,
          categoryName: post.categoryName,
          tagSlugs: post.tagSlugs,
          tagNames: post.tagNames,
          authorName: post.authorName,
          authorBio: post.authorBio,
          status: 'published',
          seoTitle: post.seoTitle,
          seoDescription: post.seoDescription,
          publishedAtMs: post.publishedAtMs,
          updatedAt: post.updatedAtIso,
        },
      });

      assert.equal(result.ok, true);
      assert.equal(result.blocked, false);
      assert.equal(result.canonicalUrl, `${PRODUCTION_CANONICAL_ORIGIN}/post/${post.slug}`);
      assert.equal(result.routeHttpStatus, 200);
      assert.equal(result.inMainSitemap, true);
      assert.equal(result.inNewsSitemap, true);
      assert.equal(result.internalLinksOk, true);
      assert.equal(result.ssrVerified, true);
      assert.equal(result.supabase.status, 'synced');
      assert.equal(result.gscSitemapStatus, 'submitted');
      assert.equal(gscSitemapPings.length, 2, 'Expected both main sitemap and news sitemap pings to GSC');
      assert.ok(supabaseWrites.some((w) => w.url.includes('/rest/v1/posts') && w.body.includes(post.slug)));
      assert.equal(result.indexingStatus, 'Sitemap Included');
      assert.ok(result.telemetry.recentEvents.length >= 1);
    });

    // TEST B: Canonical URL HTTP 200 & Server-Rendered Crawlable HTML without JS
    await runTest('Test B: Canonical article URL returns HTTP 200 and full crawlable SSR HTML + JSON-LD without JS execution', async () => {
      const post = makePost({ slug: 'ssr-crawlable-dispatch', title: 'SSR Crawlable News Article Headline' });
      const snap = makeSnapshot([post]);

      const html = await injectSeoIntoHtml(SHELL_HTML, `/post/${post.slug}`, PRODUCTION_CANONICAL_ORIGIN, snap, false);
      assert.match(html, new RegExp(`<link rel="canonical" href="${PRODUCTION_CANONICAL_ORIGIN}/post/${post.slug}"`));
      assert.match(html, /SSR Crawlable News Article Headline/);
      assert.match(html, /<h1[\s>]/);
      assert.match(html, /"@type":"NewsArticle"/);
      assert.match(html, /"@type":"Organization"/);
      assert.match(html, /"@type":"BreadcrumbList"/);
      assert.match(html, /property="og:type" content="article"/);
      assert.doesNotMatch(html, /<meta name="robots" content="noindex/);

      // Also verify Cloudflare Pages route status & serving
      assert.equal(resolveRouteHttpStatus(`/post/${post.slug}`, snap), 200);
    });

    // TEST C & D: News Sitemap 48h window + retention in Main Sitemap after >48h
    await runTest('Test C & D: News Sitemap enforces strict 48h window while older articles remain in /sitemap.xml', async () => {
      const nowMs = Date.now();
      const freshPost = makePost({
        id: 'fresh-story',
        slug: 'fresh-within-48h',
        title: 'Breaking Story Within 48 Hours',
        publishedAtMs: nowMs - 6 * 3_600_000,
      });
      const olderPost = makePost({
        id: 'older-story',
        slug: 'archive-over-48h',
        title: 'Older Evergreen Story Over 48 Hours',
        publishedAtMs: nowMs - 52 * 3_600_000,
      });
      const draftPost = makePost({
        id: 'draft-story',
        slug: 'unpublished-draft-story',
        title: 'Hidden Draft Must Never Leak',
        status: 'draft',
        publishedAtMs: nowMs - 1 * 3_600_000,
      });

      const snap = makeSnapshot([freshPost, olderPost, draftPost]);
      const mainXml = buildSitemapXml(PRODUCTION_CANONICAL_ORIGIN, snap);
      const newsRes = buildNewsSitemapResult(PRODUCTION_CANONICAL_ORIGIN, snap, nowMs);

      // Main sitemap contains both published articles (fresh + >48h) and excludes draft
      assert.match(mainXml, new RegExp(`/post/${freshPost.slug}</loc>`));
      assert.match(mainXml, new RegExp(`/post/${olderPost.slug}</loc>`));
      assert.doesNotMatch(mainXml, new RegExp(`/post/${draftPost.slug}</loc>`));

      // News sitemap contains ONLY the <48h published article with Trend Khabar & language en
      assert.match(newsRes.xml, new RegExp(`/post/${freshPost.slug}</loc>`));
      assert.doesNotMatch(newsRes.xml, new RegExp(`/post/${olderPost.slug}</loc>`));
      assert.doesNotMatch(newsRes.xml, new RegExp(`/post/${draftPost.slug}</loc>`));
      assert.match(newsRes.xml, /<news:name>Trend Khabar<\/news:name>/);
      assert.match(newsRes.xml, /<news:language>en<\/news:language>/);
      assert.match(newsRes.xml, /<news:publication_date>/);
      assert.equal(newsRes.stats.recentNewsCount, 1);
      assert.equal(newsRes.stats.olderPublishedCount, 1);

      const healthAudit = auditXmlSitemapsAndRobots(PRODUCTION_CANONICAL_ORIGIN, snap, nowMs);
      assert.equal(healthAudit.healthy, true);
      assert.equal(healthAudit.expiredInNewsCount, 0);
      assert.equal(healthAudit.duplicateCount, 0);

      // With no articles in the 48-hour News window, the endpoint must still return
      // a parseable, non-empty regular sitemap instead of an empty <urlset>.
      const noRecentSnap = makeSnapshot([olderPost]);
      const fallbackRes = buildNewsSitemapResult(PRODUCTION_CANONICAL_ORIGIN, noRecentSnap, nowMs);
      assert.equal(fallbackRes.stats.recentNewsCount, 0);
      assert.equal(fallbackRes.stats.isEmpty, true);
      assert.match(fallbackRes.xml, /<urlset[^>]*>/);
      assert.match(fallbackRes.xml, /<url>\s*<loc>/);
      assert.doesNotMatch(fallbackRes.xml, /<news:news>/);
      assert.match(fallbackRes.xml, new RegExp(`/post/${olderPost.slug}</loc>`));

      const fallbackAudit = auditXmlSitemapsAndRobots(PRODUCTION_CANONICAL_ORIGIN, noRecentSnap, nowMs);
      assert.equal(fallbackAudit.newsSitemapOk, true);
      assert.equal(fallbackAudit.healthy, true);
    });

    // TEST E: GSC API reuse + Prohibition of Google Indexing API
    await runTest('Test E: Reuses Search Console OAuth integration and enforces HTTP 410 on Google Indexing API route', async () => {
      const indexingRes = await onRequest({
        request: new Request('https://www.trendkhabar.com/api/admin/indexing/submit', { method: 'POST' }),
        env: {},
        next: async () => new Response('Next', { status: 200 }),
      });
      assert.equal(indexingRes.status, 410);
      const body = (await indexingRes.json()) as { error?: string };
      assert.match(body.error || '', /does not support ordinary news articles/i);
    });

    // TEST F: Accurate Indexing Monitoring (Never assumes Indexed from Sitemap Submission)
    await runTest('Test F: Indexing status never assumes Indexed from sitemap inclusion and maps GSC inspection states accurately', async () => {
      assert.equal(
        mapInspectionToDisplayStatus('crawled-not-indexed', {
          verdict: 'NEUTRAL',
          coverageState: 'Crawled - currently not indexed',
          pageFetchState: 'SUCCESSFUL',
          robotsTxtState: 'ALLOWED',
        }),
        'Not Indexed',
      );
      assert.equal(
        mapInspectionToDisplayStatus('discovered-not-indexed', {
          verdict: 'NEUTRAL',
          coverageState: 'Discovered - currently not indexed',
          pageFetchState: 'PAGE_FETCH_STATE_UNSPECIFIED',
          robotsTxtState: 'ALLOWED',
        }),
        'Google Discovered',
      );
      assert.equal(
        mapInspectionToDisplayStatus('errors', {
          verdict: 'FAIL',
          coverageState: 'Blocked by robots.txt',
          pageFetchState: 'BLOCKED_ROBOTS_TXT',
          robotsTxtState: 'DISALLOWED',
        }),
        'Crawling Issue',
      );
      assert.equal(
        mapInspectionToDisplayStatus('indexed', {
          verdict: 'PASS',
          coverageState: 'Submitted and indexed',
          pageFetchState: 'SUCCESSFUL',
          robotsTxtState: 'ALLOWED',
        }),
        'Indexed',
      );

      // URL inspection API failure / quota keeps status Not Yet Verified (never falsely Indexed)
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('urlInspection/index:inspect')) {
          return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const inspectionRes = await inspectRecentArticlesInGsc(
        [{ slug: 'pending-verify-story', title: 'Pending Verification', publishedAtMs: Date.now() - 1000 }],
        PRODUCTION_CANONICAL_ORIGIN,
        MOCK_OAUTH_ENV,
      );
      assert.equal(inspectionRes.status, 'api_unavailable');
      assert.notEqual(inspectionRes.items[0].status, 'indexed');
      assert.notEqual(inspectionRes.items[0].displayStatus, 'Indexed');
    });

    // TEST G: Updating article refreshes lastmod in /sitemap.xml and headline/dateModified in JSON-LD
    await runTest('Test G: Updating published article refreshes lastmod in sitemap and JSON-LD dateModified + headline', async () => {
      const pubMs = Date.now() - 4 * 3_600_000;
      const updateMs = Date.now();
      const updatedIso = new Date(updateMs).toISOString();
      const original = makePost({
        slug: 'policy-update-dispatch',
        title: 'Initial Policy Dispatch Headline',
        publishedAtMs: pubMs,
        updatedAtIso: new Date(pubMs).toISOString(),
      });
      const updated = makePost({
        slug: 'policy-update-dispatch',
        title: 'Updated Policy Dispatch With Confirmed Data',
        seoTitle: 'Updated Policy Dispatch With Confirmed Data',
        publishedAtMs: pubMs,
        updatedAtIso: updatedIso,
      });

      const snap = makeSnapshot([original]);
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) return new Response('', { status: 404 });
        if (url.includes('firestore.googleapis.com')) {
          return new Response(JSON.stringify({ fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const wf = await executePublishingSeoWorkflow({
        action: 'update',
        slug: updated.slug,
        postId: updated.id,
        nowMs: updateMs,
        skipGscSubmit: true,
        snapshotOverride: snap,
        article: {
          id: updated.id,
          slug: updated.slug,
          title: updated.title,
          excerpt: updated.excerpt,
          content: updated.content,
          featuredImage: updated.featuredImage,
          featuredImageAlt: updated.featuredImageAlt,
          categorySlug: updated.categorySlug,
          categoryName: updated.categoryName,
          tagSlugs: updated.tagSlugs,
          tagNames: updated.tagNames,
          authorName: updated.authorName,
          authorBio: updated.authorBio,
          status: 'published',
          seoTitle: updated.seoTitle,
          seoDescription: updated.seoDescription,
          publishedAtMs: pubMs,
          updatedAt: updatedIso,
        },
      });

      assert.equal(wf.ok, true);
      assert.equal(wf.inMainSitemap, true);

      const updatedSnap = makeSnapshot([updated]);
      const updatedSitemap = buildSitemapXml(PRODUCTION_CANONICAL_ORIGIN, updatedSnap);
      assert.match(updatedSitemap, new RegExp(`<lastmod>${updatedIso.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</lastmod>`));

      const updatedHtml = await injectSeoIntoHtml(
        SHELL_HTML,
        `/post/${updated.slug}`,
        PRODUCTION_CANONICAL_ORIGIN,
        updatedSnap,
        false,
      );
      assert.match(updatedHtml, /Updated Policy Dispatch With Confirmed Data/);
      assert.match(updatedHtml, new RegExp(`"dateModified":"${updatedIso.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
    });

    // TEST H: Delete (410 + Tombstone) & Unpublish (404 + Sitemap Exclusion)
    await runTest('Test H: Delete returns HTTP 410 + Supabase delete + sitemap removal; Unpublish returns HTTP 404 + sitemap removal', async () => {
      const slug = 'retired-breaking-dispatch';
      const post = makePost({ slug, title: 'Breaking Story Later Retired' });
      let deletedInSupabase = false;

      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('supabase.co/rest/v1/posts') && init?.method === 'DELETE') {
          deletedInSupabase = true;
          return new Response(null, { status: 204 });
        }
        if (url.includes('supabase.co/rest/v1/seo_reports')) {
          return new Response(JSON.stringify([{ id: 'submission-log' }]), { status: 201 });
        }
        if (url.includes('firestore.googleapis.com')) {
          return new Response(JSON.stringify({ fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected fetch in Test H: ${url}`);
      };

      const delRes = await executePublishingSeoWorkflow({
        action: 'delete',
        slug,
        postId: post.id,
        skipGscSubmit: true,
        snapshotOverride: makeSnapshot([post]),
        supabaseEnv: MOCK_SUPABASE_ENV,
        verifyAdmin: async () => ({ uid: '7FQlZKTEnKUhwy4xnqveyflAJx32', email: 'aribashbz@gmail.com' }),
      });

      assert.equal(delRes.ok, true);
      assert.equal(delRes.routeHttpStatus, 410);
      assert.equal(delRes.inMainSitemap, false);
      assert.equal(delRes.inNewsSitemap, false);
      assert.equal(delRes.supabase.status, 'deleted');
      assert.equal(deletedInSupabase, true);
      assert.equal(resolveRouteHttpStatus(`/post/${slug}`, makeSnapshot([])), 410);

      // Now clear deleted tombstone and verify unpublish returns 404 (not 410) & excludes from sitemaps
      clearDeletedSlug(slug);
      assert.equal(resolveRouteHttpStatus(`/post/${slug}`, makeSnapshot([])), 404);
      markSlugDeleted(slug);
      const xmlWithTombstone = buildSitemapXml(PRODUCTION_CANONICAL_ORIGIN, makeSnapshot([post]));
      assert.doesNotMatch(xmlWithTombstone, new RegExp(`/post/${slug}</loc>`));
      clearDeletedSlug(slug);
    });

    // TEST I: Scheduled Cron Jobs, Exponential Backoff Retry Queue, Duplicate Guard & Stale Cleanup
    await runTest('Test I: Cron maintenance runs health audit, exponential backoff retry, duplicate guard, and stale cleanup', async () => {
      const nowMs = Date.now();
      const activePost = makePost({
        slug: 'cron-monitored-article',
        title: 'Scheduled Cron Monitored Article',
        publishedAtMs: nowMs - 3 * 3_600_000,
      });
      const snap = makeSnapshot([activePost]);

      // Queue duplicate retry tasks on same key -> must deduplicate & apply exponential backoff (60s -> 120s)!
      const t1 = enqueueSeoRetryTask({
        kind: 'gsc_sitemap_submit',
        targetKey: `${PRODUCTION_CANONICAL_ORIGIN}:retry-test`,
        payload: { baseUrl: PRODUCTION_CANONICAL_ORIGIN, trigger: 'retry-test' },
        lastError: 'Simulated 503',
        nowMs: nowMs - 300_000,
        baseDelayMs: 60_000,
      });
      const t2 = enqueueSeoRetryTask({
        kind: 'gsc_sitemap_submit',
        targetKey: `${PRODUCTION_CANONICAL_ORIGIN}:retry-test`,
        payload: { baseUrl: PRODUCTION_CANONICAL_ORIGIN, trigger: 'retry-test' },
        lastError: 'Simulated 503 again',
        nowMs: nowMs - 200_000,
        baseDelayMs: 60_000,
      });
      assert.equal(t1.id, t2.id, 'Duplicate pending retry tasks for same target must coalesce');
      assert.equal(t2.attempts, 2, 'Coalesced retry must advance attempt count');
      assert.equal(t2.nextRetryAtMs, nowMs - 80_000, 'Exponential backoff must schedule 2x baseDelayMs on 2nd attempt');

      let gscPutCount = 0;
      let inspectCount = 0;
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) return new Response('', { status: 404 });
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'ya29.cron', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/sitemaps/')) {
          gscPutCount += 1;
          return new Response(null, { status: 204 });
        }
        if (url.endsWith('/sitemaps')) {
          return new Response(JSON.stringify({ sitemap: [] }), { status: 200 });
        }
        if (url.includes('urlInspection/index:inspect')) {
          inspectCount += 1;
          return new Response(
            JSON.stringify({
              inspectionResult: {
                indexStatusResult: {
                  verdict: 'NEUTRAL',
                  coverageState: 'Discovered - currently not indexed',
                  pageFetchState: 'SUCCESSFUL',
                  robotsTxtState: 'ALLOWED',
                },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return new Response(JSON.stringify({ reports: [{ rows: [] }, { rows: [] }, { rows: [] }] }), { status: 200 });
        }
        if (url.includes('searchAnalytics/query')) {
          return new Response(JSON.stringify({ rows: [] }), { status: 200 });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return new Response(JSON.stringify({ permissionLevel: 'siteFullUser' }), { status: 200 });
        }
        if (url.includes('firestore.googleapis.com')) {
          return new Response(JSON.stringify({ fields: {} }), { status: 200 });
        }
        throw new Error(`Unexpected fetch in Test I: ${url}`);
      };

      const run1 = await runScheduledSeoMaintenance({
        baseUrl: PRODUCTION_CANONICAL_ORIGIN,
        source: 'cron-pass-1',
        env: MOCK_OAUTH_ENV,
        snapshotOverride: snap,
        nowMs,
        inspectionCooldownMs: 12 * 60 * 60 * 1000,
      });

      assert.equal(run1.ok, true);
      assert.equal(run1.sitemapHealth.healthy, true);
      assert.equal(run1.retrySummary.completed, 1);
      assert.equal(inspectCount, 1);
      const putCountAfterRun1 = gscPutCount;

      // Second cron execution 5 minutes later with unchanged catalog must deduplicate GSC sitemap ping AND reuse URL inspection cooldown cache
      const run2 = await runScheduledSeoMaintenance({
        baseUrl: PRODUCTION_CANONICAL_ORIGIN,
        source: 'cron-pass-2',
        env: MOCK_OAUTH_ENV,
        snapshotOverride: snap,
        nowMs: nowMs + 5 * 60_000,
        inspectionCooldownMs: 12 * 60 * 60 * 1000,
      });

      assert.equal(run2.sitemapSubmission.skippedDuplicate, true);
      assert.equal(gscPutCount, putCountAfterRun1, 'Unchanged sitemap should not re-submit within dedupe window');
      assert.equal(inspectCount, 1, 'URL inspection API must respect 12h per-URL cooldown');

      // Stale monitoring record cleanup (>30d old event / orphaned slug alert)
      const oldCleanup = cleanupStaleSeoRecords(new Set([activePost.slug]), nowMs + 40 * 86_400_000);
      assert.ok(oldCleanup.purgedEvents >= 0);

      // Verify Cloudflare Cron Worker trigger payload reaches /api/cron/seo-sync
      let workerPayload = '';
      globalThis.fetch = async (input, init) => {
        if (String(input) === 'https://www.trendkhabar.com/api/cron/seo-sync') {
          workerPayload = String(init?.body || '');
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        throw new Error(`Unexpected worker fetch: ${String(input)}`);
      };
      const pending: Promise<unknown>[] = [];
      await cronWorker.scheduled(
        { scheduledTime: nowMs, cron: '0 */4 * * *' },
        { APP_URL: 'https://www.trendkhabar.com', CRON_SECRET: MOCK_OAUTH_ENV.CRON_SECRET },
        { waitUntil: (p) => pending.push(p), passThroughOnException: () => {} },
      );
      await Promise.all(pending);
      assert.match(workerPayload, /scheduled_maintenance/);
      assert.ok(getInMemoryWorkflowTelemetry());
    });

    // TEST J: Article SEO Validation Rules & robots.txt Crawlability Policy
    await runTest('Test J: Validation blocks duplicate titles / empty bodies / data: URLs, and robots.txt permits Googlebot & Google-InspectionTool', async () => {
      const existing = [{ id: 'a1', slug: 'existing-headline', title: 'Existing Headline For Economy' }];

      const duplicate = validateArticleForPublishing(
        {
          slug: 'new-slug',
          title: 'Existing Headline For Economy',
          content: '<p>Substantial editorial reporting across sectors.</p>',
          authorName: 'Aarav Mehta',
        },
        { existingArticles: existing },
      );
      assert.equal(duplicate.canPublish, false);
      assert.ok(duplicate.errors.some((e) => /duplicate headline/i.test(e)));

      const emptyBody = validateArticleForPublishing({
        slug: 'image-only-post',
        title: 'Image Only Post Without Copy',
        content: '<img src="https://www.trendkhabar.com/Khabar-01.png" alt="Chart" />',
        authorName: 'Admin',
        featuredImage: 'data:image/png;base64,AAA',
      });
      assert.equal(emptyBody.canPublish, false);
      assert.ok(emptyBody.errors.some((e) => /no readable text/i.test(e)));
      assert.ok(emptyBody.errors.some((e) => /generic admin/i.test(e)));
      assert.ok(emptyBody.errors.some((e) => /data\/blob/i.test(e)));

      const incompleteTaxGuide = validateArticleForPublishing({
        slug: 'fbr-tax-guide',
        title: 'FBR Income Tax Filing Guide for Pakistan',
        content: '<p>Steps for understanding an income tax return.</p>',
        categorySlug: 'tax',
        categoryName: 'Tax',
        authorName: 'Reporter One',
        authorBio: 'Reporter covering public policy and Pakistan tax administration.',
        status: 'published',
      });
      assert.equal(incompleteTaxGuide.canPublish, false);
      assert.ok(incompleteTaxGuide.errors.some((e) => /official government|regulator/i.test(e)));
      assert.ok(incompleteTaxGuide.errors.some((e) => /last verified/i.test(e)));
      assert.ok(incompleteTaxGuide.errors.some((e) => /reviewed by/i.test(e)));
      assert.ok(incompleteTaxGuide.errors.some((e) => /how we verified|original evidence/i.test(e)));

      const verifiedTaxGuide = validateArticleForPublishing({
        slug: 'fbr-tax-guide-verified',
        title: 'FBR Income Tax Filing Guide for Pakistan',
        content: '<p>Use the current process described by FBR.</p><p>Last verified: 2026-12-30</p><p>Reviewed by: Sana Malik</p><h2>How we verified</h2><p>We checked the official FBR instructions against the live portal and recorded the steps that were available on the verification date.</p><p><a href="https://www.fbr.gov.pk/">Federal Board of Revenue official guidance</a></p>',
        categorySlug: 'tax',
        categoryName: 'Tax',
        authorName: 'Reporter One',
        authorBio: 'Reporter covering public policy and Pakistan tax administration with editorial experience.',
        featuredImage: 'https://www.trendkhabar.com/Khabar-01.png',
        status: 'published',
      });
      assert.equal(verifiedTaxGuide.canPublish, true, verifiedTaxGuide.errors.join(' | '));

      await assert.rejects(
        () => upsertCutoverPost({
          env: {
            SUPABASE_URL: 'https://test.supabase.co',
            SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
          },
          bypassAdminCheck: true,
          payload: {
            title: 'FBR Income Tax Filing Guide for Pakistan',
            slug: 'server-gate-fbr-tax-guide',
            content: '<p>Tax return guidance for individuals.</p>',
            categorySlug: 'tax',
            categoryName: 'Tax',
            authorName: 'Reporter One',
            authorBio: 'Reporter covering public policy and Pakistan tax administration.',
            status: 'published',
          },
          fetchImpl: async () => new Response('[]', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        }),
        /Tax\/solar publishing requires verified source and editorial evidence/i,
      );

      const authorWithoutBio = resolvePublicAuthor({
        authorName: 'A real contributor',
        authorBio: '',
        categoryName: 'Tax',
      });
      assert.equal(authorWithoutBio.bio, '', 'Missing author bio must not generate experience claims.');
      const authorWithPhoto = resolvePublicAuthor({
        authorName: 'A real contributor',
        authorBio: 'Verified role and reporting background supplied by the newsroom.',
        authorPhoto: 'https://www.trendkhabar.com/media/author.jpg',
      });
      assert.equal(authorWithPhoto.photo, 'https://www.trendkhabar.com/media/author.jpg');

      const robots = buildRobotsTxt(PRODUCTION_CANONICAL_ORIGIN);
      assert.match(robots, /User-agent:\s*Googlebot\b[\s\S]*Allow:\s*\//);
      assert.match(robots, /User-agent:\s*Google-InspectionTool\b[\s\S]*Allow:\s*\//);
      assert.match(robots, /User-agent:\s*Googlebot-News\b[\s\S]*Allow:\s*\//);
      assert.match(robots, /Sitemap:\s*https:\/\/www\.trendkhabar\.com\/sitemap\.xml/);
      assert.match(robots, /Sitemap:\s*https:\/\/www\.trendkhabar\.com\/news-sitemap\.xml/);
    });

    // TEST K: Production audit regressions (brand-safe titles, /admin X-Robots-Tag, llms-full, static lastmod, published_at fallback, RSS tombstones)
    await runTest('Test K: Preserves full brand in titles, enforces /admin X-Robots-Tag, filters empty llms-full categories, avoids static lastmod churn, and maps Supabase published_at', async () => {
      // 1. Homepage title never cuts off "Trend Khabar" even if legacy 61-char title is stored
      const homeSeo = buildHomeSeo({
        siteName: 'Trend Khabar',
        defaultSeoTitle: 'Pakistan News, Economy, Policy & Global Trends — Trend Khabar',
      });
      assert.ok(homeSeo.title.endsWith('— Trend Khabar'), `Expected untruncated brand suffix, got: ${homeSeo.title}`);
      assert.ok(homeSeo.title.length >= 50 && homeSeo.title.length <= 60, `Expected 50..60 chars, got ${homeSeo.title.length}: ${homeSeo.title}`);

      // 2. Category title keeps brand suffix at the very end (not "— Trend Khabar: Latest Updates")
      const catSeo = buildCategorySeo({ name: 'world', slug: 'world', description: 'World news.' });
      assert.ok(catSeo.title.endsWith('— Trend Khabar'), `Expected qualifier before brand suffix, got: ${catSeo.title}`);
      assert.ok(!catSeo.title.includes('Trend Khabar:'), `Unexpected suffix after brand: ${catSeo.title}`);
      const trimmedLong = optimizeSeoTitle('Major Energy Reform Across South Asian Power Grids — Trend Khabar', {
        siteName: 'Trend Khabar',
      });
      assert.ok(trimmedLong.endsWith('— Trend Khabar'), `Long branded title lost brand suffix: ${trimmedLong}`);
      assert.ok(trimmedLong.length <= 60);

      // 3. /admin HTTP header includes X-Robots-Tag: noindex, nofollow even when snapshot is skipped
      const adminRes = await onRequest({
        request: new Request('https://www.trendkhabar.com/admin', { method: 'GET' }),
        env: {},
        next: async () =>
          new Response(SHELL_HTML, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Access-Control-Allow-Origin': '*',
            },
          }),
      });
      assert.equal(adminRes.status, 200);
      assert.equal(adminRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
      assert.equal(adminRes.headers.get('Cache-Control'), 'no-store, private');
      assert.equal(adminRes.headers.get('Access-Control-Allow-Origin'), null);

      // 4. llms-full.txt excludes empty categories
      const post = makePost({ slug: 'world-audit-post', categorySlug: 'world', categoryName: 'World' });
      const snap = makeSnapshot([post]);
      snap.categories = [
        { id: 'world', name: 'World', slug: 'world', description: 'World news.', displayOrder: 1 },
        { id: 'politics', name: 'Politics', slug: 'politics', description: 'Empty desk.', displayOrder: 2 },
      ];
      const llmsFull = buildLlmsFullTxt(PRODUCTION_CANONICAL_ORIGIN, snap);
      assert.match(llmsFull, /\*\*World\*\*/);
      assert.doesNotMatch(llmsFull, /\*\*Politics\*\*/);

      // 5. Static pages in /sitemap.xml omit churning <lastmod>
      const mainXml = buildSitemapXml(PRODUCTION_CANONICAL_ORIGIN, snap);
      const aboutBlock = mainXml.match(/<url>\s*<loc>https:\/\/www\.trendkhabar\.com\/about<\/loc>[\s\S]*?<\/url>/)?.[0] || '';
      assert.ok(aboutBlock.length > 0);
      assert.doesNotMatch(aboutBlock, /<lastmod>/);

      // 6. Supabase mapping falls back to published_at ISO when published_at_ms is absent/0
      const isoPub = new Date(Date.now() - 2 * 3_600_000).toISOString();
      const mapped = mapSupabaseRowToFirestorePost({
        id: 'iso-fallback-post',
        slug: 'iso-fallback-post',
        title: 'ISO Published Fallback Story',
        status: 'published',
        content: '<p>Full body copy for ISO published fallback check.</p>',
        published_at_ms: 0,
        published_at: isoPub,
        created_at: new Date(Date.now() - 7 * 86_400_000).toISOString(),
      });
      assert.ok(mapped);
      assert.equal(mapped.publishedAtMs, Date.parse(isoPub));

      // 7. RSS excludes deleted slugs
      markSlugDeleted('world-audit-post');
      try {
        const rss = buildRssXml(PRODUCTION_CANONICAL_ORIGIN, snap);
        assert.doesNotMatch(rss, /world-audit-post/);
      } finally {
        clearDeletedSlug('world-audit-post');
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    resetSeoSnapshotStateForTesting();
    clearGoogleTokenCacheForTesting();
    resetSeoWorkflowStateForTesting();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
