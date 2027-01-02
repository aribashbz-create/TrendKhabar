import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  COLLECTION_MAPPINGS,
  FIRESTORE_COLLECTIONS,
  MAX_UPLOADED_IMAGE_BYTES,
  decodeFirestoreDocument,
  decodeFirestoreValue,
  sanitizeMigrationError,
  type PlainFirestoreDoc,
} from './firestore-supabase-mapping.ts';
import {
  runFirestoreToSupabaseMigration,
  type LocalExportData,
} from './migrate-firestore-to-supabase.ts';
import {
  SUPABASE_TABLES,
  SupabaseAdapterError,
  createSupabaseParallelAdapter,
  isSupabaseParallelEnabledValue,
  resolveSupabaseRuntimeConfig,
  verifyFirebaseIdTokenFromHeader,
} from '../server/supabaseAdapter.ts';
import {
  extractFirebaseStorageObjectPath,
  isSafeObjectPath,
  runFirebaseStorageToSupabaseMigration,
} from './migrate-firebase-storage-to-supabase.ts';
import { onRequest } from '../functions/[[path]].ts';

async function runTest(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  console.log(`PASS: ${name}`);
}

function toBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes).toString('base64url');
}

async function createTestJwtSigner() {
  const pair = await globalThis.crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = (await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey & { kid?: string };
  publicJwk.kid = 'test-kid-1';

  const signJwt = async (
    payload: Record<string, unknown>,
    headerOverride?: Record<string, unknown>,
    tamperSig = false,
  ): Promise<string> => {
    const header = { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1', ...(headerOverride || {}) };
    const unsigned = `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}`;
    const sigBuf = await globalThis.crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      new TextEncoder().encode(unsigned),
    );
    const sigBytes = new Uint8Array(sigBuf);
    if (tamperSig) sigBytes[0] = sigBytes[0] ^ 0xff;
    return `${unsigned}.${toBase64Url(sigBytes)}`;
  };

  const getJwks = async () => new Map([['test-kid-1', publicJwk]]);
  return { signJwt, getJwks };
}

function buildSampleExport(): LocalExportData {
  const nowIso = '2026-12-27T12:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  return {
    posts: [
      {
        id: 'published-story',
        data: {
          title: 'Published Story',
          slug: 'published-story',
          excerpt: 'Summary',
          content: '<p>Full text</p>',
          featuredImage: '/api/media/img-1',
          featuredImageAlt: 'Alt',
          categorySlug: 'world',
          categoryName: 'World',
          tagSlugs: ['global', 'policy'],
          tagNames: ['Global', 'Policy'],
          authorUid: 'admin-1',
          authorName: 'Rehman',
          authorEmail: 'Admin@trendkhabar.com',
          status: 'published',
          isTrending: true,
          trendingStartedAtMs: nowMs,
          trendingExpiresAtMs: nowMs + 864000000,
          isBreaking: false,
          isFeatured: true,
          editorsChoice: false,
          seoTitle: 'SEO Title',
          seoDescription: 'SEO Desc',
          readingTimeMinutes: 3,
          viewsCount: 42,
          scheduledForMs: 0,
          publishedAtMs: nowMs,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
      {
        id: 'draft-story',
        data: {
          title: 'Draft Story',
          slug: 'draft-story',
          excerpt: '',
          content: '<p>WIP</p>',
          featuredImage: '',
          featuredImageAlt: '',
          categorySlug: 'tech',
          categoryName: 'Technology',
          tagSlugs: [],
          tagNames: [],
          authorUid: 'admin-1',
          authorName: 'Rehman',
          authorEmail: 'Admin@trendkhabar.com',
          status: 'draft',
          isTrending: false,
          trendingStartedAtMs: 0,
          trendingExpiresAtMs: 0,
          isBreaking: false,
          isFeatured: false,
          editorsChoice: false,
          seoTitle: '',
          seoDescription: '',
          readingTimeMinutes: 1,
          viewsCount: null, // legacy null handling check
          scheduledForMs: 0,
          publishedAtMs: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
          extraLegacyField: 'preserved-warning',
        },
      },
      {
        id: 'scheduled-story',
        data: {
          title: 'Scheduled Story',
          slug: 'scheduled-story',
          excerpt: 'Soon',
          content: '<p>Coming soon</p>',
          featuredImage: '',
          featuredImageAlt: '',
          categorySlug: 'business',
          categoryName: 'Business',
          tagSlugs: [],
          tagNames: [],
          authorUid: 'admin-1',
          authorName: 'Rehman',
          authorEmail: 'Admin@trendkhabar.com',
          status: 'scheduled',
          isTrending: false,
          trendingStartedAtMs: 0,
          trendingExpiresAtMs: 0,
          isBreaking: false,
          isFeatured: false,
          editorsChoice: false,
          seoTitle: '',
          seoDescription: '',
          readingTimeMinutes: 2,
          viewsCount: 0,
          scheduledForMs: nowMs + 86400000,
          publishedAtMs: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
    ],
    categories: [{ id: 'world', data: { name: 'World', slug: 'world', description: 'World news', displayOrder: 1, createdAt: nowIso, updatedAt: nowIso } }],
    tags: [{ id: 'global', data: { name: 'Global', slug: 'global', createdAt: nowIso, updatedAt: nowIso } }],
    navigation: [{ id: 'nav-h-1', data: { label: 'World', href: '/category/world', location: 'header', displayOrder: 1, isActive: true, createdAt: nowIso, updatedAt: nowIso } }],
    settings: [{ id: 'site', data: { siteName: 'Trend Khabar', tagline: 'News', logoText: 'TK', contactEmail: 'Admin@trendkhabar.com', defaultSeoTitle: 'TK', defaultSeoDescription: 'Desc', twitterHandle: '@tk', commentsEnabled: true, newsletterHeading: 'H', newsletterSubheading: 'S', tickerText: '', footerAbout: 'About', socialLinksJson: '{"x":"https://x.com/tk"}', updatedAt: nowIso } }],
    media: [{ id: 'media-1', data: { filename: 'a.png', mimeType: 'image/png', url: 'https://example.com/a.png', altText: 'A', caption: '', ownerUid: 'admin-1', createdAt: nowIso, updatedAt: nowIso } }],
    uploaded_images: [{ id: 'img-1', data: { filename: 'a.png', mimeType: 'image/png', sizeBytes: 12, dataBase64: 'AAAAAAAAAAAAAAAA', ownerUid: 'admin-1', createdAt: nowIso, updatedAt: nowIso } }],
    contactInquiries: [{ id: 'inq-1', data: { ownerId: 'user-1', senderName: 'Reader', senderEmail: 'reader@example.com', subject: 'Hi', message: 'Hello', sentViaGmail: false, createdAt: nowIso } }],
    admins: [{ id: 'admin-1', data: { uid: 'admin-1', email: 'Admin@trendkhabar.com', fullName: 'Editor', title: 'Chief', bio: 'Bio', createdAt: nowIso, updatedAt: nowIso } }],
    users: [{ id: 'user-1', data: { uid: 'user-1', email: 'reader@example.com', displayName: 'Reader', createdAt: nowIso, updatedAt: nowIso } }],
    bookmarks: [{ id: 'published-story', parentUserId: 'user-1', data: { ownerId: 'user-1', articleSlug: 'published-story', articleTitle: 'Published Story', categoryName: 'World', createdAt: nowIso } }],
    subscribers: [{ id: 'user-1', data: { ownerId: 'user-1', email: 'reader@example.com', createdAt: nowIso } }],
    newsletterSignups: [{ id: 'a'.repeat(64), data: { emailHash: 'a'.repeat(64), email: 'sub@example.com', source: 'homepage', createdAt: nowIso } }],
    sponsors: [{ id: 'sp-1', data: { title: 'Banner', placement: 'leaderboard', imageUrl: 'https://example.com/b.png', altText: 'Ad', targetUrl: 'https://example.com', badgeText: 'Sponsored', isActive: true, createdAt: nowIso, updatedAt: nowIso } }],
    comments: [{ id: 'cmt-1', data: { postSlug: 'published-story', postTitle: 'Published Story', authorName: 'Ali', body: 'Great report.', status: 'approved', createdAt: nowIso, updatedAt: nowIso } }],
    activeSessions: [{ id: 'sess-1', data: { sessionId: 'sess-1', path: '/', articleSlug: '', articleTitle: '', country: 'Pakistan', countryCode: 'PK', city: 'Lahore', source: 'Direct', deviceType: 'Mobile', lastSeenMs: nowMs, createdAt: nowIso, updatedAt: nowIso } }],
    pageVisits: [{ id: 'pv-1', data: { sessionId: 'sess-1', path: '/post/published-story', articleSlug: 'published-story', articleTitle: 'Published Story', country: 'Pakistan', countryCode: 'PK', city: 'Lahore', source: 'Direct', deviceType: 'Mobile', dwellSeconds: 45, visitedAtMs: nowMs, createdAt: nowIso, updatedAt: nowIso } }],
    seo_reports: [{ id: 'summary', data: { reportType: 'summary', status: 'ok', syncedAtMs: nowMs, dateRange: 'last28d', message: 'OK', data: { nested: { clicks: 100, list: [1, 2, 3] } }, updatedAt: nowIso } }],
  };
}

function buildSafeSampleExport(): LocalExportData {
  const sample = buildSampleExport();
  for (const post of sample.posts || []) {
    const data = post.data as Record<string, unknown>;
    delete data.extraLegacyField;
    if (data.viewsCount === null || data.viewsCount === undefined) {
      data.viewsCount = 0;
    }
  }
  return sample;
}

async function main() {
  await runTest('All 18 Firestore collections map to exact Supabase tables and primary/conflict keys', () => {
    assert.equal(FIRESTORE_COLLECTIONS.length, 18);
    const expected: Record<string, { table: string; pk: string[] }> = {
      posts: { table: 'posts', pk: ['id'] },
      categories: { table: 'categories', pk: ['id'] },
      tags: { table: 'tags', pk: ['id'] },
      navigation: { table: 'navigation', pk: ['id'] },
      settings: { table: 'site_settings', pk: ['id'] },
      media: { table: 'media_assets', pk: ['id'] },
      uploaded_images: { table: 'uploaded_images', pk: ['id'] },
      contactInquiries: { table: 'contact_inquiries', pk: ['id'] },
      admins: { table: 'admin_profiles', pk: ['uid'] },
      users: { table: 'user_profiles', pk: ['uid'] },
      bookmarks: { table: 'user_bookmarks', pk: ['user_id', 'id'] },
      subscribers: { table: 'newsletter_subscribers', pk: ['id'] },
      newsletterSignups: { table: 'newsletter_signups', pk: ['email_hash'] },
      sponsors: { table: 'sponsors', pk: ['id'] },
      comments: { table: 'comments', pk: ['id'] },
      activeSessions: { table: 'active_sessions', pk: ['session_id'] },
      pageVisits: { table: 'page_visits', pk: ['id'] },
      seo_reports: { table: 'seo_reports', pk: ['id'] },
    };

    const seenTables = new Set<string>();
    for (const key of FIRESTORE_COLLECTIONS) {
      const spec = COLLECTION_MAPPINGS[key];
      const exp = expected[key];
      assert.ok(exp, `Missing expected entry for ${key}`);
      assert.equal(spec.supabaseTable, exp.table, `Wrong table for ${key}`);
      assert.deepEqual([...spec.conflictColumns], exp.pk, `Wrong conflict key for ${key}`);
      assert.ok(!seenTables.has(spec.supabaseTable), `Duplicate table ${spec.supabaseTable}`);
      seenTables.add(spec.supabaseTable);
    }
    assert.deepEqual([...SUPABASE_TABLES].sort(), Array.from(seenTables).sort());
  });

  await runTest('Special field checks: social_links_json, uploaded_images 675KB cap, user_bookmarks keys, and enums', () => {
    // site_settings.social_links_json accepts object, preserves valid JSON, flags invalid JSON and wrong id
    const validObjRes = COLLECTION_MAPPINGS.settings.transform({
      id: 'site',
      data: { socialLinksJson: { x: 'https://x.com/tk' } },
    });
    assert.equal(validObjRes.row.social_links_json, '{"x":"https://x.com/tk"}');
    assert.equal(validObjRes.incompatibleReasons.length, 0);

    const badSettingsRes = COLLECTION_MAPPINGS.settings.transform({
      id: 'wrong-id',
      data: { socialLinksJson: '{broken' },
    });
    assert.equal(badSettingsRes.incompatibleReasons.length, 2);

    // uploaded_images never truncates and flags >675000 byte payloads
    const bigB64 = 'A'.repeat(MAX_UPLOADED_IMAGE_BYTES * 2);
    const bigImgRes = COLLECTION_MAPPINGS.uploaded_images.transform({
      id: 'big-img',
      data: { mimeType: 'image/png', sizeBytes: MAX_UPLOADED_IMAGE_BYTES + 1, dataBase64: bigB64 },
    });
    assert.equal((bigImgRes.row.data_base64 as string).length, bigB64.length);
    assert.ok(bigImgRes.incompatibleReasons.length >= 2);

    // user_bookmarks sets both user_id and owner_id to Firebase UID and preserves id
    const bmRes = COLLECTION_MAPPINGS.bookmarks.transform({
      id: 'orig-bm-id',
      parentUserId: 'uid-abc',
      data: { ownerId: 'uid-abc', articleSlug: 'story-1', articleTitle: 'Story 1', categoryName: 'World' },
    });
    assert.equal(bmRes.row.user_id, 'uid-abc');
    assert.equal(bmRes.row.owner_id, 'uid-abc');
    assert.equal(bmRes.row.id, 'orig-bm-id');
    assert.equal(bmRes.incompatibleReasons.length, 0);

    // Enum violations flagged cleanly instead of silently coerced
    assert.ok(COLLECTION_MAPPINGS.sponsors.transform({ id: 's', data: { placement: 'popup', targetUrl: 'http://insecure.example' } }).incompatibleReasons.length === 2);
    assert.ok(COLLECTION_MAPPINGS.comments.transform({ id: 'c', data: { status: 'deleted' } }).incompatibleReasons.length === 1);
    assert.ok(COLLECTION_MAPPINGS.activeSessions.transform({ id: 'a', data: { deviceType: 'Smartwatch' } }).incompatibleReasons.length === 1);
    assert.ok(COLLECTION_MAPPINGS.newsletterSignups.transform({ id: 'bad', data: { source: 'unknown', emailHash: 'not-a-hash' } }).incompatibleReasons.length === 2);
  });

  await runTest('decodeFirestoreValue and decodeFirestoreDocument preserve nested maps, arrays, ints, and subcollection parent UID', () => {
    assert.equal(decodeFirestoreValue({ integerValue: '42' }), 42);
    assert.equal(decodeFirestoreValue({ doubleValue: 3.14 }), 3.14);
    assert.equal(decodeFirestoreValue({ booleanValue: true }), true);
    assert.equal(decodeFirestoreValue({ nullValue: null }), null);
    assert.deepEqual(
      decodeFirestoreValue({
        mapValue: {
          fields: {
            tags: { arrayValue: { values: [{ stringValue: 'a' }, { stringValue: 'b' }] } },
            nested: { mapValue: { fields: { count: { integerValue: '7' } } } },
          },
        },
      }),
      { tags: ['a', 'b'], nested: { count: 7 } },
    );

    const decoded = decodeFirestoreDocument({
      name: 'projects/test/databases/db/documents/users/u123/bookmarks/my-post',
      fields: {
        ownerId: { stringValue: 'u123' },
        articleSlug: { stringValue: 'my-post' },
      },
    });
    assert.equal(decoded.id, 'my-post');
    assert.equal(decoded.parentUserId, 'u123');
    assert.equal(decoded.data.ownerId, 'u123');
  });

  await runTest('sanitizeMigrationError redacts bearer tokens, Supabase keys, Google API keys, JWTs, emails, and base64 blobs', () => {
    const cleaned = sanitizeMigrationError(
      'Bearer secretToken123 sb_secret_abcDEF123 sb_publishable_xyz789 email=alice@example.com key=AIzaSy1234567890123456789012345 jwt=eyJhbGciOi.eyJzdWIiOi.sig123 "data_base64":"aGVsbG8="',
    );
    assert.ok(!cleaned.includes('secretToken123'));
    assert.ok(!cleaned.includes('sb_secret_'));
    assert.ok(!cleaned.includes('sb_publishable_'));
    assert.ok(!cleaned.includes('alice@example.com'));
    assert.ok(!cleaned.includes('AIzaSy'));
    assert.ok(!cleaned.includes('eyJhbGciOi'));
    assert.ok(!cleaned.includes('aGVsbG8='));
  });

  await runTest('Dry-run validates all 18 collections, detects unmapped fields & warnings, and performs zero Supabase writes', async () => {
    let fetchCalled = false;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-mig-'));
    const report = await runFirestoreToSupabaseMigration(
      {
        source: 'file',
        dryRun: true,
        execute: false,
        schemaVerified: false,
        resume: false,
        batchSize: 2,
        pageSize: 50,
        maxRetries: 1,
        retryBaseDelayMs: 1,
        statePath: path.join(tmpDir, 'state.json'),
        reportPath: '',
        collections: [...FIRESTORE_COLLECTIONS],
        fetchImpl: (async () => {
          fetchCalled = true;
          throw new Error('Should never call fetch in dry-run!');
        }) as typeof fetch,
        logger: () => {},
      },
      buildSampleExport(),
    );
    assert.equal(fetchCalled, false);
    assert.equal(report.mode, 'dry-run');
    assert.equal(report.supabaseProjectRef, 'nkmoxmdvkfrfqiyaeukq');
    assert.equal(report.totals.sourceCount, 20);
    assert.equal(report.totals.transformedCount, 20);
    assert.equal(report.totals.importedCount, 0);
    assert.equal(report.totals.incompatibleCount, 0);
    assert.equal(report.totals.failedCount, 0);
    assert.equal(report.allReconciled, false, 'unmapped fields must block migration reconciliation');

    const postsRep = report.collections.find((c) => c.collection === 'posts')!;
    assert.deepEqual(postsRep.unmappedFieldNames, ['extraLegacyField']);
    const bmRep = report.collections.find((c) => c.collection === 'bookmarks')!;
    assert.equal(bmRep.supabaseTable, 'user_bookmarks');
    assert.deepEqual([...bmRep.conflictColumns], ['user_id', 'id']);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await runTest('Safety gate refuses --execute without --schema-verified', async () => {
    await assert.rejects(
      () =>
        runFirestoreToSupabaseMigration(
          {
            source: 'file',
            dryRun: false,
            execute: true,
            schemaVerified: false,
            resume: false,
            batchSize: 10,
            pageSize: 50,
            maxRetries: 0,
            retryBaseDelayMs: 1,
            statePath: '',
            reportPath: '',
            collections: ['tags'],
            supabaseUrl: 'https://example.supabase.co',
            supabaseServiceRoleKey: 'test-key',
            logger: () => {},
          },
          buildSampleExport(),
        ),
      /schema-verified/i,
    );
  });

  await runTest('Execute preflight blocks all writes when source fields need review', async () => {
    let fetchCalled = false;
    await assert.rejects(
      () =>
        runFirestoreToSupabaseMigration(
          {
            source: 'file',
            dryRun: false,
            execute: true,
            schemaVerified: true,
            resume: false,
            batchSize: 10,
            pageSize: 50,
            maxRetries: 0,
            retryBaseDelayMs: 1,
            statePath: '',
            reportPath: '',
            collections: ['posts'],
            supabaseUrl: 'https://example.supabase.co',
            supabaseServiceRoleKey: 'test-key',
            fetchImpl: (async () => {
              fetchCalled = true;
              return new Response('', { status: 201 });
            }) as typeof fetch,
            logger: () => {},
          },
          buildSampleExport(),
        ),
      /preflight blocked/i,
    );
    assert.equal(fetchCalled, false, 'preflight must finish before any Supabase request');
  });

  await runTest('Execute preflight blocks writes when an existing Supabase article mismatches Firestore', async () => {
    const source = buildSafeSampleExport();
    const firstPost = source.posts?.[0] as PlainFirestoreDoc | undefined;
    assert.ok(firstPost);
    const expectedRow = COLLECTION_MAPPINGS.posts.transform(firstPost).row;
    let writes = 0;
    await assert.rejects(
      () =>
        runFirestoreToSupabaseMigration(
          {
            source: 'file',
            dryRun: false,
            execute: true,
            schemaVerified: true,
            resume: false,
            batchSize: 10,
            pageSize: 50,
            maxRetries: 0,
            retryBaseDelayMs: 1,
            statePath: '',
            reportPath: '',
            collections: ['posts'],
            supabaseUrl: 'https://example.supabase.co',
            supabaseServiceRoleKey: 'test-key',
            fetchImpl: (async (url: string, init?: RequestInit) => {
              if (init?.method === 'POST') writes += 1;
              if (url.includes('/rest/v1/posts?')) {
                return new Response(
                  JSON.stringify([{ ...expectedRow, title: 'Different existing title' }]),
                  { status: 200, headers: { 'Content-Type': 'application/json' } },
                );
              }
              return new Response(null, {
                status: 200,
                headers: { 'content-range': '0-0/1' },
              });
            }) as typeof fetch,
            logger: () => {},
          },
          source,
        ),
      /existing post record\(s\) differ/i,
    );
    assert.equal(writes, 0, 'existing data mismatch must be detected before any upsert');
  });

  await runTest('Execute mode retries 503, uses exact conflict keys (user_bookmarks: user_id,id), reconciles, and resumes', async () => {
    const tmpState = path.join(process.cwd(), `.tmp-mig-test-state-${Date.now()}.json`);
    let postAttempts = 0;
    const supabasePosts = new Map<string, Record<string, unknown>>();
    const seenUrls: string[] = [];
    const seenPrefers: string[] = [];
    try {
      const mockFetch = (async (url: string, init?: RequestInit) => {
        seenUrls.push(`${init?.method || 'GET'} ${url}`);
        const headers = (init?.headers || {}) as Record<string, string>;
        if (headers.Prefer) seenPrefers.push(headers.Prefer);
        if (init?.method === 'POST') {
          postAttempts += 1;
          if (postAttempts === 1) {
            return new Response('temporary outage', { status: 503 });
          }
          if (url.includes('/rest/v1/posts?')) {
            const rows = JSON.parse(String(init.body || '[]')) as Record<string, unknown>[];
            for (const row of rows) {
              supabasePosts.set(String(row.id), row);
            }
          }
          return new Response('', { status: 201 });
        }
        if (init?.method === 'GET' && url.includes('/rest/v1/posts?')) {
          return new Response(JSON.stringify(Array.from(supabasePosts.values())), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (init?.method === 'HEAD') {
          const isBookmarks = url.includes('/user_bookmarks?');
          return new Response(null, { status: 200, headers: { 'content-range': isBookmarks ? '0-0/1' : '0-2/3' } });
        }
        return new Response('[]', { status: 200 });
      }) as typeof fetch;

      const report1 = await runFirestoreToSupabaseMigration(
        {
          source: 'file',
          dryRun: false,
          execute: true,
          schemaVerified: true,
          resume: true,
          batchSize: 2,
          pageSize: 50,
          maxRetries: 2,
          retryBaseDelayMs: 1,
          statePath: tmpState,
          reportPath: '',
          collections: ['posts', 'bookmarks'],
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'test-service-key',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        buildSafeSampleExport(),
      );
      assert.equal(report1.allReconciled, true);
      assert.equal(report1.totals.importedCount, 4);
      assert.ok(seenUrls.some((u) => u.includes('POST https://example.supabase.co/rest/v1/posts?on_conflict=id')));
      assert.ok(seenUrls.some((u) => u.includes('POST https://example.supabase.co/rest/v1/user_bookmarks?on_conflict=user_id,id')));
      assert.ok(seenPrefers.some((p) => p.includes('resolution=merge-duplicates')));

      const prevPosts = postAttempts;
      const report2 = await runFirestoreToSupabaseMigration(
        {
          source: 'file',
          dryRun: false,
          execute: true,
          schemaVerified: true,
          resume: true,
          batchSize: 2,
          pageSize: 50,
          maxRetries: 1,
          retryBaseDelayMs: 1,
          statePath: tmpState,
          reportPath: '',
          collections: ['posts', 'bookmarks'],
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'test-service-key',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        buildSafeSampleExport(),
      );
      assert.equal(postAttempts, prevPosts);
      assert.equal(report2.totals.skippedResumedCount, 4);
      assert.equal(report2.allReconciled, true);
    } finally {
      if (fs.existsSync(tmpState)) fs.rmSync(tmpState);
    }
  });

  await runTest('Firebase ID token verifier validates RS256 signature, issuer, audience, exp, iat, and UID', async () => {
    const { signJwt, getJwks } = await createTestJwtSigner();
    const nowSec = Math.floor(Date.now() / 1000);
    const projectId = 'focused-theorem-b6t0w';
    const basePayload = {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'userUid_12345',
      email: 'Reader@Example.com',
      email_verified: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
      firebase: { sign_in_provider: 'google.com' },
    };

    const validToken = await signJwt(basePayload);
    const verified = await verifyFirebaseIdTokenFromHeader(`Bearer ${validToken}`, {
      projectId,
      nowMs: nowSec * 1000,
      getJwks,
    });
    assert.deepEqual(verified, {
      uid: 'userUid_12345',
      email: 'reader@example.com',
      emailVerified: true,
      isAnonymous: false,
    });

    const tampered = await signJwt(basePayload, {}, true);
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${tampered}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const wrongIss = await signJwt({ ...basePayload, iss: 'https://evil.example.com' });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${wrongIss}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const wrongAud = await signJwt({ ...basePayload, aud: 'other-project' });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${wrongAud}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const expired = await signJwt({ ...basePayload, exp: nowSec - 5 });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${expired}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const futureIat = await signJwt({ ...basePayload, iat: nowSec + 999 });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${futureIat}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const badSub = await signJwt({ ...basePayload, sub: '../admin' });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${badSub}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);

    const badAlg = await signJwt(basePayload, { alg: 'HS256' });
    assert.equal(await verifyFirebaseIdTokenFromHeader(`Bearer ${badAlg}`, { projectId, nowMs: nowSec * 1000, getJwks }), null);
  });

  await runTest('Supabase parallel adapter defaults strictly OFF and enforces public scoping, owner, and admin boundaries', async () => {
    assert.equal(isSupabaseParallelEnabledValue(undefined), false);
    assert.equal(isSupabaseParallelEnabledValue(''), false);
    assert.equal(isSupabaseParallelEnabledValue('false'), false);
    assert.equal(isSupabaseParallelEnabledValue('true'), true);
    assert.equal(isSupabaseParallelEnabledValue('1'), true);

    const offCfg = await resolveSupabaseRuntimeConfig({});
    assert.equal(offCfg.enabled, false);
    assert.equal(offCfg.configured, false);

    const disabledAdapter = createSupabaseParallelAdapter({ env: {} });
    await assert.rejects(
      () => disabledAdapter.listPublishedPosts(),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'disabled',
    );

    const capturedUrls: string[] = [];
    const activeAdapter = createSupabaseParallelAdapter({
      env: {
        ENABLE_SUPABASE_PARALLEL: 'true',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      },
      verifyAdmin: async (hdr) => (hdr === 'Bearer admin-ok' ? { uid: 'admin-1', email: 'a@b.com' } : null),
      verifyUser: async (hdr) =>
        hdr === 'Bearer user-1'
          ? { uid: 'user-1', email: 'u@b.com', emailVerified: true, isAnonymous: false }
          : null,
      fetchImpl: (async (url: string) => {
        capturedUrls.push(url);
        return new Response(JSON.stringify([{ id: 'ok', mime_type: 'image/png', data_base64: 'AAAA', size_bytes: 3 }]), { status: 200 });
      }) as typeof fetch,
    });

    await activeAdapter.listPublishedPosts(10);
    assert.ok(capturedUrls.at(-1)!.includes('/posts?') && capturedUrls.at(-1)!.includes('status=eq.published'));

    await activeAdapter.getPublicSiteSettings();
    assert.ok(capturedUrls.at(-1)!.includes('/site_settings?') && capturedUrls.at(-1)!.includes('id=eq.site'));

    await activeAdapter.listApprovedCommentsByPostSlug('published-story');
    assert.ok(capturedUrls.at(-1)!.includes('/comments?') && capturedUrls.at(-1)!.includes('status=eq.approved'));

    await activeAdapter.listActiveSponsors();
    assert.ok(capturedUrls.at(-1)!.includes('/sponsors?') && capturedUrls.at(-1)!.includes('is_active=eq.true'));

    // Private admin table rejects unauthenticated callers
    await assert.rejects(
      () => activeAdapter.listAdminTable(undefined, 'contact_inquiries'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );

    // Owner checks on user_bookmarks & user_profiles
    await assert.rejects(
      () => activeAdapter.listUserBookmarks('Bearer user-1', 'user-2'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'forbidden',
    );
    await activeAdapter.listUserBookmarks('Bearer user-1', 'user-1');
    assert.ok(capturedUrls.at(-1)!.includes('/user_bookmarks?') && capturedUrls.at(-1)!.includes('user_id=eq.user-1'));

    await assert.rejects(
      () => activeAdapter.getUserProfile('Bearer user-1', 'user-2'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'forbidden',
    );
    await activeAdapter.getUserProfile('Bearer user-1', 'user-1');
    assert.ok(capturedUrls.at(-1)!.includes('/user_profiles?') && capturedUrls.at(-1)!.includes('uid=eq.user-1'));

    // Admin profile check
    await assert.rejects(
      () => activeAdapter.getAdminProfile('Bearer admin-ok', 'other-admin'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'forbidden',
    );
    await activeAdapter.getAdminProfile('Bearer admin-ok', 'admin-1');
    assert.ok(capturedUrls.at(-1)!.includes('/admin_profiles?') && capturedUrls.at(-1)!.includes('uid=eq.admin-1'));
  });

  await runTest('Cloudflare Pages parallel Supabase routes reject unauthenticated access and invalid tables', async () => {
    const makeCtx = (url: string) => ({
      request: new Request(url, { method: 'GET' }),
      env: {},
      next: async () => new Response('miss', { status: 404 }),
    });

    const statusRes = await onRequest(makeCtx('https://www.trendkhabar.com/api/admin/supabase/status'));
    assert.equal(statusRes.status, 401);

    const postsRes = await onRequest(makeCtx('https://www.trendkhabar.com/api/admin/supabase/posts'));
    assert.equal(postsRes.status, 401);

    const badTableRes = await onRequest(makeCtx('https://www.trendkhabar.com/api/admin/supabase/table/not_allowed'));
    assert.equal(badTableRes.status, 400);

    const bookmarksRes = await onRequest(makeCtx('https://www.trendkhabar.com/api/user/supabase/bookmarks'));
    assert.equal(bookmarksRes.status, 401);
  });

  await runTest('Firebase Storage -> Supabase Storage migration validates paths, dry-run refs, safety gate, retry, upsert, and resume', async () => {
    const bucket = 'focused-theorem-b6t0w.firebasestorage.app';
    assert.equal(isSafeObjectPath('article-images/photo-1.webp'), true);
    assert.equal(isSafeObjectPath('../etc/passwd'), false);
    assert.equal(isSafeObjectPath('/leading/slash.png'), false);
    assert.equal(
      extractFirebaseStorageObjectPath(
        `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/article-images%2Fphoto-1.webp?alt=media&token=secret-tok`,
        bucket,
      ),
      'article-images/photo-1.webp',
    );
    assert.equal(
      extractFirebaseStorageObjectPath(
        `https://storage.googleapis.com/${bucket}/banners/ad.png`,
        bucket,
      ),
      'banners/ad.png',
    );
    assert.equal(
      extractFirebaseStorageObjectPath('https://firebasestorage.googleapis.com/v0/b/other-bucket/o/a.png?alt=media', bucket),
      null,
    );

    const manifest = [
      { name: 'article-images/photo-1.webp', contentType: 'image/webp', sizeBytes: 4 },
    ];
    const refs = {
      posts: [
        {
          id: 'story-1',
          data: {
            featuredImage: `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/article-images%2Fphoto-1.webp?alt=media&token=tok`,
          },
        },
        {
          id: 'story-2',
          data: {
            featuredImage: `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/missing%2Fghost.webp?alt=media`,
          },
        },
      ],
    };

    // Dry-run performs zero network writes and flags unmatched reference
    let dryFetchCalled = false;
    const dryReport = await runFirebaseStorageToSupabaseMigration(
      {
        source: 'manifest',
        dryRun: true,
        execute: false,
        bucketVerified: false,
        resume: false,
        maxRetries: 0,
        retryBaseDelayMs: 1,
        statePath: '',
        reportPath: '',
        firebaseBucket: bucket,
        supabaseBucket: 'media',
        fetchImpl: (async () => {
          dryFetchCalled = true;
          throw new Error('Should not fetch in storage dry-run');
        }) as typeof fetch,
        logger: () => {},
      },
      manifest,
      refs,
    );
    assert.equal(dryFetchCalled, false);
    assert.equal(dryReport.totals.listedObjects, 1);
    assert.equal(dryReport.totals.urlReferencesFound, 2);
    assert.equal(dryReport.totals.unmatchedReferences, 1);
    assert.equal(dryReport.allReconciled, false);
    assert.ok(dryReport.urlRewriteMap[0].supabasePublicUrl.endsWith('/storage/v1/object/public/media/article-images/photo-1.webp'));

    // Safety gate blocks execute without --bucket-verified
    await assert.rejects(
      () =>
        runFirebaseStorageToSupabaseMigration(
          {
            source: 'manifest',
            dryRun: false,
            execute: true,
            bucketVerified: false,
            resume: false,
            maxRetries: 0,
            retryBaseDelayMs: 1,
            statePath: '',
            reportPath: '',
            firebaseBucket: bucket,
            supabaseUrl: 'https://example.supabase.co',
            supabaseServiceRoleKey: 'srv-key',
            supabaseBucket: 'media',
            logger: () => {},
          },
          manifest,
        ),
      /bucket-verified/i,
    );

    // Execute mode with retry (503 -> 200), HEAD verification, and resume
    const tmpState = path.join(process.cwd(), `.tmp-storage-mig-state-${Date.now()}.json`);
    const tmpObj = path.join(process.cwd(), `.tmp-storage-obj-${Date.now()}.webp`);
    fs.writeFileSync(tmpObj, Buffer.from([1, 2, 3, 4]));
    let uploadAttempts = 0;
    try {
      const mockFetch = (async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          uploadAttempts += 1;
          if (uploadAttempts === 1) return new Response('retry', { status: 503 });
          assert.equal((init.headers as Record<string, string>)['x-upsert'], 'true');
          return new Response('{}', { status: 200 });
        }
        if (init?.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-length': '4' } });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch;

      const execReport = await runFirebaseStorageToSupabaseMigration(
        {
          source: 'manifest',
          dryRun: false,
          execute: true,
          bucketVerified: true,
          resume: true,
          maxRetries: 2,
          retryBaseDelayMs: 1,
          statePath: tmpState,
          reportPath: '',
          firebaseBucket: bucket,
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'srv-key',
          supabaseBucket: 'media',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        [{ name: 'article-images/photo-1.webp', contentType: 'image/webp', sizeBytes: 4, localPath: path.basename(tmpObj) }],
        { posts: [refs.posts[0]] },
      );
      assert.equal(execReport.allReconciled, true);
      assert.equal(execReport.totals.uploadedObjects, 1);
      assert.equal(execReport.totals.verifiedObjects, 1);
      assert.equal(uploadAttempts, 2);

      // Resume skips already-uploaded object
      const prevAttempts = uploadAttempts;
      const resumeReport = await runFirebaseStorageToSupabaseMigration(
        {
          source: 'manifest',
          dryRun: false,
          execute: true,
          bucketVerified: true,
          resume: true,
          maxRetries: 0,
          retryBaseDelayMs: 1,
          statePath: tmpState,
          reportPath: '',
          firebaseBucket: bucket,
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'srv-key',
          supabaseBucket: 'media',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        [{ name: 'article-images/photo-1.webp', contentType: 'image/webp', sizeBytes: 4, localPath: path.basename(tmpObj) }],
      );
      assert.equal(uploadAttempts, prevAttempts);
      assert.equal(resumeReport.totals.skippedResumed, 1);
      assert.equal(resumeReport.allReconciled, true);
    } finally {
      if (fs.existsSync(tmpState)) fs.rmSync(tmpState);
      if (fs.existsSync(tmpObj)) fs.rmSync(tmpObj);
    }
  });

  await runTest('Supabase adapter Storage helpers enforce admin auth, path safety, and MIME checks', async () => {
    const calls: string[] = [];
    const adapter = createSupabaseParallelAdapter({
      env: {
        ENABLE_SUPABASE_PARALLEL: 'true',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
        SUPABASE_STORAGE_BUCKET: 'media',
      },
      verifyAdmin: async (hdr) => (hdr === 'Bearer admin-ok' ? { uid: 'admin-1', email: 'a@b.com' } : null),
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method || 'GET'} ${url}`);
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });

    await assert.rejects(
      () => adapter.uploadStorageObject(undefined, 'a.webp', new Uint8Array([1, 2]), 'image/webp'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );
    await assert.rejects(
      () => adapter.uploadStorageObject('Bearer admin-ok', '../evil.webp', new Uint8Array([1, 2]), 'image/webp'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'invalid_input',
    );
    await assert.rejects(
      () => adapter.uploadStorageObject('Bearer admin-ok', 'a.html', new Uint8Array([1, 2]), 'text/html'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'invalid_input',
    );

    const uploaded = await adapter.uploadStorageObject(
      'Bearer admin-ok',
      'article-images/pic.webp',
      new Uint8Array([1, 2, 3]),
      'image/webp',
    );
    assert.equal(uploaded.publicUrl, 'https://example.supabase.co/storage/v1/object/public/media/article-images/pic.webp');
    assert.ok(calls.some((c) => c === 'POST https://example.supabase.co/storage/v1/object/media/article-images/pic.webp'));

    await adapter.deleteStorageObject('Bearer admin-ok', 'article-images/pic.webp');
    assert.ok(calls.some((c) => c === 'DELETE https://example.supabase.co/storage/v1/object/media/article-images/pic.webp'));

    const pubUrl = await adapter.getStoragePublicUrl('article-images/pic.webp');
    assert.equal(pubUrl, 'https://example.supabase.co/storage/v1/object/public/media/article-images/pic.webp');
  });

  console.log('Summary: All Firestore->Supabase DB, Storage, token, auth & route tests passed.');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
