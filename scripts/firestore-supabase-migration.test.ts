import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  COLLECTION_MAPPINGS,
  FIRESTORE_COLLECTIONS,
  decodeFirestoreDocument,
  decodeFirestoreValue,
  sanitizeMigrationError,
} from './firestore-supabase-mapping.ts';
import {
  runFirestoreToSupabaseMigration,
  type LocalExportData,
} from './migrate-firestore-to-supabase.ts';
import {
  SupabaseAdapterError,
  createSupabaseParallelAdapter,
  isSupabaseParallelEnabledValue,
  resolveSupabaseRuntimeConfig,
} from '../server/supabaseAdapter.ts';

async function runTest(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  console.log(`PASS: ${name}`);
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
          viewsCount: null, // tests defensive legacy null handling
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
    settings: [{ id: 'site', data: { siteName: 'Trend Khabar', tagline: 'News', logoText: 'TK', contactEmail: 'Admin@trendkhabar.com', defaultSeoTitle: 'TK', defaultSeoDescription: 'Desc', twitterHandle: '@tk', commentsEnabled: true, newsletterHeading: 'H', newsletterSubheading: 'S', tickerText: '', footerAbout: 'About', socialLinksJson: '{}', updatedAt: nowIso } }],
    media: [{ id: 'media-1', data: { filename: 'a.png', mimeType: 'image/png', url: 'https://example.com/a.png', altText: 'A', caption: '', ownerUid: 'admin-1', createdAt: nowIso, updatedAt: nowIso } }],
    uploaded_images: [{ id: 'img-1', data: { filename: 'a.png', mimeType: 'image/png', sizeBytes: 12, dataBase64: 'AAAAAAAAAAAAAAAA', ownerUid: 'admin-1', createdAt: nowIso, updatedAt: nowIso } }],
    contactInquiries: [{ id: 'inq-1', data: { ownerId: 'user-1', senderName: 'Reader', senderEmail: 'reader@example.com', subject: 'Hi', message: 'Hello', sentViaGmail: false, createdAt: nowIso } }],
    subscribers: [{ id: 'user-1', data: { ownerId: 'user-1', email: 'reader@example.com', createdAt: nowIso } }],
    newsletterSignups: [{ id: 'a'.repeat(64), data: { emailHash: 'a'.repeat(64), email: 'sub@example.com', source: 'homepage', createdAt: nowIso } }],
    sponsors: [{ id: 'sp-1', data: { title: 'Banner', placement: 'leaderboard', imageUrl: 'https://example.com/b.png', altText: 'Ad', targetUrl: 'https://example.com', badgeText: 'Sponsored', isActive: true, createdAt: nowIso, updatedAt: nowIso } }],
    comments: [{ id: 'cmt-1', data: { postSlug: 'published-story', postTitle: 'Published Story', authorName: 'Ali', body: 'Great report.', status: 'approved', createdAt: nowIso, updatedAt: nowIso } }],
    admins: [{ id: 'admin-1', data: { uid: 'admin-1', email: 'Admin@trendkhabar.com', fullName: 'Editor', title: 'Chief', bio: 'Bio', createdAt: nowIso, updatedAt: nowIso } }],
    users: [{ id: 'user-1', data: { uid: 'user-1', email: 'reader@example.com', displayName: 'Reader', createdAt: nowIso, updatedAt: nowIso } }],
    bookmarks: [{ id: 'published-story', parentUserId: 'user-1', data: { ownerId: 'user-1', articleSlug: 'published-story', articleTitle: 'Published Story', categoryName: 'World', createdAt: nowIso } }],
    activeSessions: [{ id: 'sess-1', data: { sessionId: 'sess-1', path: '/', articleSlug: '', articleTitle: '', country: 'Pakistan', countryCode: 'PK', city: 'Lahore', source: 'Direct', deviceType: 'Mobile', lastSeenMs: nowMs, createdAt: nowIso, updatedAt: nowIso } }],
    pageVisits: [{ id: 'pv-1', data: { sessionId: 'sess-1', path: '/post/published-story', articleSlug: 'published-story', articleTitle: 'Published Story', country: 'Pakistan', countryCode: 'PK', city: 'Lahore', source: 'Direct', deviceType: 'Mobile', dwellSeconds: 45, visitedAtMs: nowMs, createdAt: nowIso, updatedAt: nowIso } }],
    seo_reports: [{ id: 'summary', data: { reportType: 'summary', status: 'ok', syncedAtMs: nowMs, dateRange: 'last28d', message: 'OK', data: { nested: { clicks: 100, list: [1, 2, 3] } }, updatedAt: nowIso } }],
  };
}

async function main() {
  await runTest('All 18 Firestore collections map to the exact Supabase tables and conflict keys', () => {
    assert.equal(FIRESTORE_COLLECTIONS.length, 18);
    const expectedTables = [
      'posts', 'categories', 'tags', 'navigation', 'site_settings', 'media_assets',
      'uploaded_images', 'contact_inquiries', 'admin_profiles', 'user_profiles',
      'user_bookmarks', 'newsletter_subscribers', 'newsletter_signups', 'sponsors',
      'comments', 'active_sessions', 'page_visits', 'seo_reports',
    ];
    const actualTables = FIRESTORE_COLLECTIONS.map((key) => COLLECTION_MAPPINGS[key].supabaseTable);
    assert.deepEqual(actualTables, expectedTables);
    assert.equal(new Set(actualTables).size, 18);
    assert.deepEqual(COLLECTION_MAPPINGS.settings.conflictColumns, ['id']);
    assert.deepEqual(COLLECTION_MAPPINGS.newsletterSignups.conflictColumns, ['email_hash']);
    assert.deepEqual(COLLECTION_MAPPINGS.admins.conflictColumns, ['uid']);
    assert.deepEqual(COLLECTION_MAPPINGS.users.conflictColumns, ['uid']);
    assert.deepEqual(COLLECTION_MAPPINGS.bookmarks.conflictColumns, ['user_id', 'id']);
    assert.deepEqual(COLLECTION_MAPPINGS.activeSessions.conflictColumns, ['session_id']);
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

  await runTest('sanitizeMigrationError redacts bearer tokens, API keys, JWTs, emails, and base64 blobs', () => {
    const cleaned = sanitizeMigrationError(
      'Bearer secretToken123 email=alice@example.com key=AIzaSy1234567890123456789012345 jwt=eyJhbGciOi.eyJzdWIiOi.sig123 "dataBase64":"aGVsbG8="',
    );
    assert.ok(!cleaned.includes('secretToken123'));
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
        statePath: path.join(tmpDir, 'state.json'), // unused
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
    assert.equal(report.totals.sourceCount, 20);
    assert.equal(report.totals.transformedCount, 20);
    assert.equal(report.totals.importedCount, 0);
    assert.equal(report.totals.failedCount, 0);
    assert.equal(report.allReconciled, true);

    const postsRep = report.collections.find((c) => c.collection === 'posts')!;
    assert.equal(postsRep.sourceCount, 3);
    assert.deepEqual(postsRep.unmappedFieldNames, ['extraLegacyField']);
    assert.ok(postsRep.warningCount >= 1);
    const settingsRep = report.collections.find((c) => c.collection === 'settings')!;
    assert.equal(settingsRep.warningCount, 3); // missing optional SEO env keys flagged
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await runTest('Read-only Firestore export accepts an authenticated gcloud access token without service-account JSON', async () => {
    const tmpDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-firestore-gcloud-export-'));
    const exportRelativePath = path.relative(process.cwd(), path.join(tmpDir, 'firestore-export.json'));
    let firestoreQueries = 0;
    const authHeaders: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      assert.ok(url.startsWith('https://firestore.googleapis.com/v1/projects/test-project/'));
      assert.ok(url.endsWith(':runQuery'));
      firestoreQueries += 1;
      authHeaders.push(new Headers(init?.headers).get('Authorization') || '');
      return {
        ok: true,
        status: 200,
        json: async () => [],
        text: async () => '',
      } as Response;
    }) as typeof fetch;

    try {
      const report = await runFirestoreToSupabaseMigration({
        source: 'firestore',
        exportOnly: true,
        exportOut: exportRelativePath,
        dryRun: false,
        execute: false,
        schemaVerified: false,
        resume: false,
        batchSize: 20,
        pageSize: 200,
        maxRetries: 0,
        retryBaseDelayMs: 1,
        statePath: path.join(path.basename(tmpDir), 'state.json'),
        reportPath: '',
        collections: [...FIRESTORE_COLLECTIONS],
        accessToken: 'gcloud-readonly-access-token',
        firestoreProjectId: 'test-project',
        firestoreDatabaseId: '(default)',
        fetchImpl: mockFetch,
        logger: () => {},
      });
      const absoluteExportPath = path.join(process.cwd(), exportRelativePath);
      const saved = JSON.parse(fs.readFileSync(absoluteExportPath, 'utf8'));
      assert.equal(report.mode, 'dry-run');
      assert.equal(report.totals.importedCount, 0);
      assert.equal(report.totals.failedCount, 0);
      assert.equal(firestoreQueries, FIRESTORE_COLLECTIONS.length);
      assert.ok(authHeaders.every((value) => value === 'Bearer gcloud-readonly-access-token'));
      assert.deepEqual(Object.keys(saved), [...FIRESTORE_COLLECTIONS]);
      assert.equal(fs.statSync(absoluteExportPath).mode & 0o777, 0o600);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await runTest('Read-only export-only mode writes all collections to a 0600 local JSON backup without Supabase credentials', async () => {
    const tmpDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-firestore-export-'));
    const exportRelativePath = path.relative(process.cwd(), path.join(tmpDir, 'firestore-export.json'));
    const keyPair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    let tokenRequests = 0;
    let firestoreQueries = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenRequests += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'test-readonly-token' }),
          text: async () => '',
        } as Response;
      }
      assert.ok(url.startsWith('https://firestore.googleapis.com/v1/projects/test-project/'));
      assert.ok(url.endsWith(':runQuery'));
      firestoreQueries += 1;
      return {
        ok: true,
        status: 200,
        json: async () => [],
        text: async () => '',
      } as Response;
    }) as typeof fetch;

    try {
      const report = await runFirestoreToSupabaseMigration({
        source: 'firestore',
        exportOnly: true,
        exportOut: exportRelativePath,
        dryRun: false,
        execute: false,
        schemaVerified: false,
        resume: false,
        batchSize: 20,
        pageSize: 200,
        maxRetries: 0,
        retryBaseDelayMs: 1,
        statePath: path.join(path.basename(tmpDir), 'state.json'),
        reportPath: '',
        collections: [...FIRESTORE_COLLECTIONS],
        serviceAccountJson: JSON.stringify({
          client_email: 'migration-reader@test-project.iam.gserviceaccount.com',
          private_key: keyPair.privateKey,
          token_uri: 'https://oauth2.googleapis.com/token',
        }),
        firestoreProjectId: 'test-project',
        firestoreDatabaseId: '(default)',
        fetchImpl: mockFetch,
        logger: () => {},
      });
      const absoluteExportPath = path.join(process.cwd(), exportRelativePath);
      const saved = JSON.parse(fs.readFileSync(absoluteExportPath, 'utf8'));
      assert.equal(report.mode, 'dry-run');
      assert.equal(report.totals.importedCount, 0);
      assert.equal(report.totals.failedCount, 0);
      assert.equal(tokenRequests, 1);
      assert.equal(firestoreQueries, FIRESTORE_COLLECTIONS.length);
      assert.deepEqual(Object.keys(saved), [...FIRESTORE_COLLECTIONS]);
      assert.equal(fs.statSync(absoluteExportPath).mode & 0o777, 0o600);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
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

  await runTest('Execute mode retries 503/429, upserts with merge-duplicates, reconciles counts, and resumes from checkpoint', async () => {
    const tmpState = path.join(process.cwd(), `.tmp-mig-test-state-${Date.now()}.json`);
    let postAttempts = 0;
    const seenUrls: string[] = [];
    const seenPrefers: string[] = [];
    const seenSupabaseAuthHeaders: Array<{ apikey: string | null; authorization: string | null }> = [];
    try {
      const mockFetch = (async (url: string, init?: RequestInit) => {
        seenUrls.push(`${init?.method || 'GET'} ${url}`);
        const headers = (init?.headers || {}) as Record<string, string>;
        const authHeaders = new Headers(init?.headers);
        seenSupabaseAuthHeaders.push({
          apikey: authHeaders.get('apikey'),
          authorization: authHeaders.get('Authorization'),
        });
        if (headers.Prefer) seenPrefers.push(headers.Prefer);
        if (init?.method === 'POST') {
          postAttempts += 1;
          if (postAttempts === 1) {
            return new Response('temporary outage', { status: 503 });
          }
          return new Response('', { status: 201 });
        }
        if (init?.method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'content-range': '0-2/3' } });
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
          collections: ['posts'],
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'sb_secret_unit_test_key',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        buildSampleExport(),
      );
      assert.equal(report1.allReconciled, true);
      assert.equal(report1.totals.importedCount, 3);
      assert.ok(postAttempts >= 3); // 1 failed 503 + 2 successful batches
      assert.ok(seenUrls.some((u) => u.includes('POST https://example.supabase.co/rest/v1/posts?on_conflict=id')));
      assert.ok(seenPrefers.some((p) => p.includes('resolution=merge-duplicates')));
      assert.ok(
        seenSupabaseAuthHeaders.every(
          (h) => h.apikey === 'sb_secret_unit_test_key' && h.authorization === null,
        ),
        'new Supabase secret keys must be sent on apikey only',
      );

      // Resume run skips all 3 already-imported records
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
          collections: ['posts'],
          supabaseUrl: 'https://example.supabase.co',
          supabaseServiceRoleKey: 'sb_secret_unit_test_key',
          fetchImpl: mockFetch,
          logger: () => {},
        },
        buildSampleExport(),
      );
      assert.equal(postAttempts, prevPosts);
      assert.equal(report2.totals.skippedResumedCount, 3);
      assert.equal(report2.totals.importedCount, 0);
      assert.equal(report2.allReconciled, true);
    } finally {
      if (fs.existsSync(tmpState)) fs.rmSync(tmpState);
    }
  });

  await runTest('Supabase parallel adapter feature flag defaults strictly OFF and enforces auth/owner boundaries', async () => {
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
        return new Response(JSON.stringify([{ id: 'ok' }]), { status: 200 });
      }) as typeof fetch,
    });

    // Public read always enforces status=eq.published
    await activeAdapter.listPublishedPosts(10);
    assert.ok(capturedUrls[0].includes('status=eq.published'));

    // Private admin table rejects unauthenticated callers
    await assert.rejects(
      () => activeAdapter.listAdminTable(undefined, 'contact_inquiries'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );

    // Owner bookmark access rejects mismatched UID
    await assert.rejects(
      () => activeAdapter.listUserBookmarks('Bearer user-1', 'user-2'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'forbidden',
    );

    // Owner bookmark access allows matching verified UID
    const bookmarks = await activeAdapter.listUserBookmarks('Bearer user-1', 'user-1');
    assert.equal(bookmarks.length, 1);
    assert.ok(capturedUrls[capturedUrls.length - 1].includes('/user_bookmarks?'));
    assert.ok(capturedUrls[capturedUrls.length - 1].includes('owner_id=eq.user-1'));
  });

  console.log('Summary: All Firestore->Supabase migration & adapter tests passed.');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
