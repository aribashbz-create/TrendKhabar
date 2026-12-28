import assert from 'node:assert/strict';
import {
  ADMIN_READABLE_TABLES,
  SUPABASE_TABLES,
  SupabaseAdapterError,
  buildSupabaseApiKeyHeaders,
  createSupabaseParallelAdapter,
  resolveSupabaseStatusPayload,
  syncPostToSupabase,
  syncSeoReportToSupabase,
  transformPostToSupabaseRow,
  type AdminReadableSupabaseTable,
} from '../server/supabaseAdapter.ts';
import { COLLECTION_MAPPINGS, FIRESTORE_COLLECTIONS } from './firestore-supabase-mapping.ts';

type RoleKind = 'anon' | 'service_role';

interface SimulatedStore {
  tables: Record<string, Record<string, unknown>[]>;
  storage: Map<string, { contentType: string; bytes: Uint8Array }>;
}

const PRIVATE_TABLES = new Set<string>([
  'media_assets',
  'contact_inquiries',
  'admin_profiles',
  'user_profiles',
  'user_bookmarks',
  'newsletter_subscribers',
  'newsletter_signups',
  'active_sessions',
  'page_visits',
  'seo_reports',
]);

const PUBLIC_TABLES = new Set<string>([
  'posts',
  'categories',
  'tags',
  'navigation',
  'site_settings',
  'uploaded_images',
  'sponsors',
  'comments',
]);

async function runTest(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  console.log(`PASS: ${name}`);
}

function buildSeedStore(): SimulatedStore {
  const nowIso = '2026-12-28T10:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  return {
    tables: {
      posts: [
        {
          id: 'pub-1',
          title: 'Published Diplomacy Story',
          slug: 'published-diplomacy-story',
          excerpt: 'Summary',
          content: '<p>Published body</p>',
          featured_image: '/api/media/img-1',
          featured_image_alt: 'Summit photo',
          category_slug: 'world',
          category_name: 'World',
          tag_slugs: ['diplomacy'],
          tag_names: ['Diplomacy'],
          author_uid: 'admin-1',
          author_name: 'Rehman',
          author_bio: 'Editor',
          author_photo: null,
          author_email: 'Admin@trendkhabar.com',
          status: 'published',
          is_trending: true,
          trending_started_at_ms: nowMs,
          trending_expires_at_ms: nowMs + 86_400_000,
          is_breaking: false,
          is_featured: true,
          editors_choice: false,
          seo_title: 'Published Diplomacy Story',
          seo_description: 'Summary',
          reading_time_minutes: 3,
          views_count: 150,
          scheduled_for_ms: 0,
          published_at_ms: nowMs - 1_000,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 'pub-2',
          title: 'Newer Published Tech Story',
          slug: 'newer-published-tech-story',
          excerpt: 'Tech summary',
          content: '<p>Tech body</p>',
          featured_image: '/api/media/img-2',
          featured_image_alt: 'Fab photo',
          category_slug: 'tech',
          category_name: 'Technology',
          tag_slugs: ['ai'],
          tag_names: ['AI'],
          author_uid: 'admin-1',
          author_name: 'Rehman',
          author_bio: 'Editor',
          author_photo: null,
          author_email: 'Admin@trendkhabar.com',
          status: 'published',
          is_trending: false,
          trending_started_at_ms: 0,
          trending_expires_at_ms: 0,
          is_breaking: false,
          is_featured: false,
          editors_choice: true,
          seo_title: 'Newer Published Tech Story',
          seo_description: 'Tech summary',
          reading_time_minutes: 4,
          views_count: 320,
          scheduled_for_ms: 0,
          published_at_ms: nowMs,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 'draft-1',
          title: 'Confidential Draft Story',
          slug: 'confidential-draft-story',
          excerpt: 'Draft',
          content: '<p>Unpublished</p>',
          featured_image: '',
          featured_image_alt: '',
          category_slug: 'world',
          category_name: 'World',
          tag_slugs: [],
          tag_names: [],
          author_uid: 'admin-1',
          author_name: 'Rehman',
          author_bio: null,
          author_photo: null,
          author_email: 'Admin@trendkhabar.com',
          status: 'draft',
          is_trending: false,
          trending_started_at_ms: 0,
          trending_expires_at_ms: 0,
          is_breaking: false,
          is_featured: false,
          editors_choice: false,
          seo_title: '',
          seo_description: '',
          reading_time_minutes: 1,
          views_count: 0,
          scheduled_for_ms: 0,
          published_at_ms: 0,
          created_at: nowIso,
          updated_at: nowIso,
        },
        {
          id: 'sched-1',
          title: 'Scheduled Future Story',
          slug: 'scheduled-future-story',
          excerpt: 'Scheduled',
          content: '<p>Future</p>',
          featured_image: '',
          featured_image_alt: '',
          category_slug: 'business',
          category_name: 'Business',
          tag_slugs: [],
          tag_names: [],
          author_uid: 'admin-1',
          author_name: 'Rehman',
          author_bio: null,
          author_photo: null,
          author_email: 'Admin@trendkhabar.com',
          status: 'scheduled',
          is_trending: false,
          trending_started_at_ms: 0,
          trending_expires_at_ms: 0,
          is_breaking: false,
          is_featured: false,
          editors_choice: false,
          seo_title: '',
          seo_description: '',
          reading_time_minutes: 2,
          views_count: 0,
          scheduled_for_ms: nowMs + 86_400_000,
          published_at_ms: 0,
          created_at: nowIso,
          updated_at: nowIso,
        },
      ],
      categories: [
        { id: 'tech', name: 'Technology', slug: 'tech', description: 'Tech', display_order: 2, created_at: nowIso, updated_at: nowIso },
        { id: 'world', name: 'World', slug: 'world', description: 'World', display_order: 1, created_at: nowIso, updated_at: nowIso },
      ],
      tags: [
        { id: 'ai', name: 'AI', slug: 'ai', created_at: nowIso, updated_at: nowIso },
        { id: 'diplomacy', name: 'Diplomacy', slug: 'diplomacy', created_at: nowIso, updated_at: nowIso },
      ],
      navigation: [
        { id: 'nav-1', label: 'World', href: '/category/world', location: 'header', display_order: 1, is_active: true, created_at: nowIso, updated_at: nowIso },
        { id: 'nav-hidden', label: 'Hidden', href: '/hidden', location: 'header', display_order: 2, is_active: false, created_at: nowIso, updated_at: nowIso },
      ],
      site_settings: [
        { id: 'site', site_name: 'Trend Khabar', tagline: 'News', logo_text: 'TK', contact_email: 'Admin@trendkhabar.com', default_seo_title: 'TK', default_seo_description: 'Desc', twitter_handle: '@tk', comments_enabled: true, newsletter_heading: 'H', newsletter_subheading: 'S', ticker_text: '', footer_about: 'About', social_links_json: '{}', updated_at: nowIso },
      ],
      media_assets: [
        { id: 'media-1', filename: 'hero.webp', mime_type: 'image/webp', url: 'https://example.supabase.co/storage/v1/object/public/media/hero.webp', alt_text: 'Hero', caption: '', owner_uid: 'admin-1', created_at: nowIso, updated_at: nowIso },
      ],
      uploaded_images: [
        { id: 'img-1', filename: 'a.png', mime_type: 'image/png', size_bytes: 4, data_base64: 'AAAA', owner_uid: 'admin-1', created_at: nowIso, updated_at: nowIso },
      ],
      contact_inquiries: [
        { id: 'inq-1', owner_id: 'user-1', sender_name: 'Reader', sender_email: 'reader@example.com', subject: 'Hello', message: 'Private message', sent_via_gmail: false, created_at: nowIso },
      ],
      admin_profiles: [
        { uid: 'admin-1', email: 'Admin@trendkhabar.com', full_name: 'Chief Editor', title: 'Editor', bio: 'Bio', created_at: nowIso, updated_at: nowIso },
      ],
      user_profiles: [
        { uid: 'user-1', email: 'reader@example.com', display_name: 'Reader One', created_at: nowIso, updated_at: nowIso },
        { uid: 'user-2', email: 'other@example.com', display_name: 'Reader Two', created_at: nowIso, updated_at: nowIso },
      ],
      user_bookmarks: [
        { user_id: 'user-1', id: 'published-diplomacy-story', owner_id: 'user-1', article_slug: 'published-diplomacy-story', article_title: 'Published Diplomacy Story', category_name: 'World', created_at: nowIso },
        { user_id: 'user-2', id: 'newer-published-tech-story', owner_id: 'user-2', article_slug: 'newer-published-tech-story', article_title: 'Newer Published Tech Story', category_name: 'Technology', created_at: nowIso },
      ],
      newsletter_subscribers: [
        { id: 'user-1', owner_id: 'user-1', email: 'reader@example.com', created_at: nowIso },
      ],
      newsletter_signups: [
        { email_hash: 'a'.repeat(64), email: 'sub@example.com', source: 'homepage', created_at: nowIso },
      ],
      sponsors: [
        { id: 'sp-active', title: 'Active Sponsor', placement: 'leaderboard', image_url: 'https://example.com/ad.png', alt_text: 'Ad', target_url: 'https://example.com', badge_text: 'Sponsored', is_active: true, created_at: nowIso, updated_at: nowIso },
        { id: 'sp-inactive', title: 'Paused Sponsor', placement: 'sidebar-rect', image_url: 'https://example.com/ad2.png', alt_text: 'Ad2', target_url: 'https://example.com', badge_text: 'Sponsored', is_active: false, created_at: nowIso, updated_at: nowIso },
      ],
      comments: [
        { id: 'cmt-approved', post_slug: 'published-diplomacy-story', post_title: 'Published Diplomacy Story', author_name: 'Ali', body: 'Insightful!', status: 'approved', created_at: nowIso, updated_at: nowIso },
        { id: 'cmt-pending', post_slug: 'published-diplomacy-story', post_title: 'Published Diplomacy Story', author_name: 'Pending User', body: 'Needs review', status: 'pending', created_at: nowIso, updated_at: nowIso },
        { id: 'cmt-rejected', post_slug: 'published-diplomacy-story', post_title: 'Published Diplomacy Story', author_name: 'Spammer', body: 'Spam', status: 'rejected', created_at: nowIso, updated_at: nowIso },
      ],
      active_sessions: [
        { session_id: 'sess-1', path: '/', article_slug: '', article_title: '', country: 'Pakistan', country_code: 'PK', city: 'Lahore', source: 'Direct', device_type: 'Mobile', last_seen_ms: nowMs, created_at: nowIso, updated_at: nowIso },
      ],
      page_visits: [
        { id: 'pv-1', session_id: 'sess-1', path: '/post/published-diplomacy-story', article_slug: 'published-diplomacy-story', article_title: 'Published Diplomacy Story', country: 'Pakistan', country_code: 'PK', city: 'Lahore', source: 'Direct', device_type: 'Mobile', dwell_seconds: 30, visited_at_ms: nowMs, created_at: nowIso, updated_at: nowIso },
      ],
      seo_reports: [
        { id: 'summary', report_type: 'summary', status: 'ok', synced_at_ms: nowMs, date_range: 'last28d', message: 'Healthy', data: { clicks: 120 }, updated_at: nowIso },
      ],
    },
    storage: new Map([
      ['article-images/seed.webp', { contentType: 'image/webp', bytes: new Uint8Array([1, 2, 3, 4]) }],
    ]),
  };
}

function createSimulatedSupabaseFetch(
  store: SimulatedStore,
  options: { anonKey: string; serviceKeys: Set<string>; seenHeaders?: Array<Record<string, string>> },
): typeof fetch {
  function resolveRole(init?: RequestInit): RoleKind | 'invalid' {
    const hdrs = new Headers(init?.headers || {});
    const rawMap: Record<string, string> = {};
    hdrs.forEach((v, k) => {
      rawMap[k.toLowerCase()] = v;
    });
    options.seenHeaders?.push(rawMap);

    const apikey = rawMap['apikey'] || '';
    const auth = rawMap['authorization'] || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

    if (options.serviceKeys.has(apikey)) {
      if (apikey.startsWith('sb_secret_') && bearer) {
        // PostgREST rejects non-JWT sb_secret_* when sent inside Authorization: Bearer
        return 'invalid';
      }
      if (!apikey.startsWith('sb_secret_') && bearer !== apikey) {
        return 'invalid';
      }
      return 'service_role';
    }
    if (apikey === options.anonKey && (!bearer || bearer === options.anonKey)) {
      return 'anon';
    }
    return 'invalid';
  }

  function applyRlsSelect(role: RoleKind, table: string, rows: Record<string, unknown>[]): { status: number; rows: Record<string, unknown>[] } {
    if (role === 'service_role') return { status: 200, rows };
    if (PRIVATE_TABLES.has(table)) {
      return { status: 200, rows: [] };
    }
    if (table === 'posts') {
      return { status: 200, rows: rows.filter((r) => r.status === 'published') };
    }
    if (table === 'navigation') {
      return { status: 200, rows: rows.filter((r) => r.is_active === true) };
    }
    if (table === 'sponsors') {
      return { status: 200, rows: rows.filter((r) => r.is_active === true) };
    }
    if (table === 'comments') {
      return { status: 200, rows: rows.filter((r) => r.status === 'approved') };
    }
    return { status: 200, rows };
  }

  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl);
    const method = (init?.method || 'GET').toUpperCase();

    // Storage public GET/HEAD bypasses API key header requirement for public bucket `media`
    const publicStorageMatch = url.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
    if (publicStorageMatch && (method === 'GET' || method === 'HEAD')) {
      const bucket = decodeURIComponent(publicStorageMatch[1]);
      const objPath = decodeURIComponent(publicStorageMatch[2]);
      if (bucket !== 'media') return new Response('Bucket not found', { status: 404 });
      const obj = store.storage.get(objPath);
      if (!obj) return new Response('Object not found', { status: 404 });
      return new Response(method === 'HEAD' ? null : (obj.bytes as BodyInit), {
        status: 200,
        headers: { 'Content-Type': obj.contentType, 'Content-Length': String(obj.bytes.byteLength) },
      });
    }

    const role = resolveRole(init);
    if (role === 'invalid') {
      return new Response(JSON.stringify({ message: 'Invalid API key or JWT' }), { status: 401 });
    }

    // Storage authenticated/service mutations
    const storageObjMatch = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (storageObjMatch) {
      const bucket = decodeURIComponent(storageObjMatch[1]);
      const objPath = decodeURIComponent(storageObjMatch[2]);
      if (bucket !== 'media') return new Response('Bucket not found', { status: 404 });
      if (role !== 'service_role') {
        return new Response(JSON.stringify({ error: 'new row violates row-level security policy' }), { status: 403 });
      }
      if (method === 'POST' || method === 'PUT') {
        const hdrs = new Headers(init?.headers || {});
        const contentType = hdrs.get('Content-Type') || 'application/octet-stream';
        const body = init?.body;
        const bytes =
          body instanceof Uint8Array
            ? body
            : typeof body === 'string'
              ? new TextEncoder().encode(body)
              : new Uint8Array(await new Response(body as BodyInit).arrayBuffer());
        store.storage.set(objPath, { contentType, bytes });
        return new Response(JSON.stringify({ Key: `${bucket}/${objPath}` }), { status: 200 });
      }
      if (method === 'DELETE') {
        const existed = store.storage.delete(objPath);
        return new Response(JSON.stringify({ deleted: existed }), { status: existed ? 200 : 404 });
      }
      return new Response('Method not allowed', { status: 405 });
    }

    // PostgREST /rest/v1/<table>
    const restMatch = url.pathname.match(/^\/rest\/v1\/([a-z0-9_]+)$/);
    if (!restMatch) {
      return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
    }
    const table = restMatch[1];
    if (!(table in store.tables)) {
      return new Response(JSON.stringify({ message: `relation "public.${table}" does not exist` }), { status: 404 });
    }

    if (method === 'GET' || method === 'HEAD') {
      const rls = applyRlsSelect(role, table, store.tables[table]);
      let rows = [...rls.rows];

      for (const [param, value] of url.searchParams.entries()) {
        if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(param)) continue;
        if (value.startsWith('eq.')) {
          const expected = value.slice(3);
          rows = rows.filter((row) => String(row[param]) === expected);
        }
      }

      const orderParam = url.searchParams.get('order');
      if (orderParam) {
        const [col, dir] = orderParam.split('.');
        rows.sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          const cmp =
            typeof av === 'number' && typeof bv === 'number'
              ? av - bv
              : String(av ?? '').localeCompare(String(bv ?? ''));
          return dir === 'desc' ? -cmp : cmp;
        });
      }

      const limitParam = url.searchParams.get('limit');
      if (limitParam && /^\d+$/.test(limitParam)) {
        rows = rows.slice(0, Number(limitParam));
      }

      const selectParam = url.searchParams.get('select');
      if (selectParam && selectParam !== '*') {
        const cols = selectParam.split(',').map((c) => c.trim()).filter(Boolean);
        rows = rows.map((row) => {
          const projected: Record<string, unknown> = {};
          for (const col of cols) projected[col] = row[col];
          return projected;
        });
      }

      const headers = {
        'Content-Type': 'application/json',
        'content-range': rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '*/0',
      };
      return new Response(method === 'HEAD' ? null : JSON.stringify(rows), { status: 200, headers });
    }

    // Mutations: require service_role under RLS
    if (role !== 'service_role') {
      return new Response(JSON.stringify({ message: 'new row violates row-level security policy for table' }), { status: 403 });
    }

    if (method === 'POST') {
      const payload = JSON.parse(String(init?.body || '[]')) as Record<string, unknown>[];
      const list = Array.isArray(payload) ? payload : [payload];
      const conflictCols = (url.searchParams.get('on_conflict') || 'id').split(',').map((c) => c.trim());
      for (const row of list) {
        const idx = store.tables[table].findIndex((existing) =>
          conflictCols.every((col) => String(existing[col]) === String(row[col])),
        );
        if (idx >= 0) {
          store.tables[table][idx] = { ...store.tables[table][idx], ...row };
        } else {
          store.tables[table].push(row);
        }
      }
      return new Response(null, { status: 201 });
    }

    if (method === 'DELETE') {
      const orParam = url.searchParams.get('or');
      if (orParam && table === 'posts') {
        const idMatch = orParam.match(/id\.eq\.([^,)]+)/);
        const slugMatch = orParam.match(/slug\.eq\.([^,)]+)/);
        store.tables.posts = store.tables.posts.filter(
          (p) => !(p.id === idMatch?.[1] || p.slug === slugMatch?.[1]),
        );
        return new Response(null, { status: 204 });
      }
      for (const [param, value] of url.searchParams.entries()) {
        if (value.startsWith('eq.')) {
          const target = value.slice(3);
          store.tables[table] = store.tables[table].filter((r) => String(r[param]) !== target);
        }
      }
      return new Response(null, { status: 204 });
    }

    return new Response('Method not allowed', { status: 405 });
  }) as typeof fetch;
}

async function runSimulatedIntegrationSuite(): Promise<void> {
  const anonKey = 'sb_publishable_test_anon_key';
  const legacyServiceKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.service';
  const modernSecretKey = 'sb_secret_test_opaque_secret_key';

  await runTest('All 18 Supabase tables are registered, mapped, and classified public vs private', () => {
    assert.equal(SUPABASE_TABLES.length, 18);
    assert.equal(FIRESTORE_COLLECTIONS.length, 18);
    const covered = new Set([...PUBLIC_TABLES, ...PRIVATE_TABLES]);
    assert.deepEqual([...covered].sort(), [...SUPABASE_TABLES].sort());
    for (const key of FIRESTORE_COLLECTIONS) {
      const spec = COLLECTION_MAPPINGS[key];
      assert.ok(SUPABASE_TABLES.includes(spec.supabaseTable as (typeof SUPABASE_TABLES)[number]));
    }
    assert.equal(ADMIN_READABLE_TABLES.size, 10);
  });

  await runTest('API key builder rejects sb_publishable_ keys and formats sb_secret_ vs legacy JWT headers', () => {
    assert.throws(
      () => buildSupabaseApiKeyHeaders(anonKey),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unconfigured',
    );
    assert.throws(
      () => buildSupabaseApiKeyHeaders(''),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unconfigured',
    );
    assert.deepEqual(buildSupabaseApiKeyHeaders(modernSecretKey), {
      apikey: modernSecretKey,
    });
    assert.deepEqual(buildSupabaseApiKeyHeaders(legacyServiceKey), {
      apikey: legacyServiceKey,
      Authorization: `Bearer ${legacyServiceKey}`,
    });
  });

  await runTest('RLS enforces public scoping and blocks private tables & writes for anon callers', async () => {
    const store = buildSeedStore();
    const simFetch = createSimulatedSupabaseFetch(store, {
      anonKey,
      serviceKeys: new Set([legacyServiceKey, modernSecretKey]),
    });

    // Private tables must yield 0 rows to anon
    for (const privTable of PRIVATE_TABLES) {
      const res = await simFetch(`https://example.supabase.co/rest/v1/${privTable}?select=*`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      });
      assert.equal(res.status, 200);
      const rows = (await res.json()) as unknown[];
      assert.equal(rows.length, 0, `Anon must not read rows from private table ${privTable}`);
    }

    // Public tables with RLS row filters must hide drafts, scheduled, inactive, and pending/rejected rows
    const postsRes = await simFetch('https://example.supabase.co/rest/v1/posts?select=id,status', {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    const pubPosts = (await postsRes.json()) as Array<{ id: string; status: string }>;
    assert.deepEqual(pubPosts.map((p) => p.id), ['pub-1', 'pub-2']);

    const navRes = await simFetch('https://example.supabase.co/rest/v1/navigation?select=id,is_active', {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    const pubNav = (await navRes.json()) as Array<{ id: string }>;
    assert.deepEqual(pubNav.map((n) => n.id), ['nav-1']);

    const sponsorsRes = await simFetch('https://example.supabase.co/rest/v1/sponsors?select=id,is_active', {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    const pubSponsors = (await sponsorsRes.json()) as Array<{ id: string }>;
    assert.deepEqual(pubSponsors.map((s) => s.id), ['sp-active']);

    const commentsRes = await simFetch('https://example.supabase.co/rest/v1/comments?select=id,status', {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    });
    const pubComments = (await commentsRes.json()) as Array<{ id: string }>;
    assert.deepEqual(pubComments.map((c) => c.id), ['cmt-approved']);

    // Anon mutations on protected tables must fail with 403
    for (const protectedTable of ['posts', 'categories', 'tags', 'navigation', 'site_settings', 'sponsors', 'admin_profiles', 'seo_reports', 'user_bookmarks']) {
      const insertRes = await simFetch(`https://example.supabase.co/rest/v1/${protectedTable}`, {
        method: 'POST',
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([{ id: 'hijack' }]),
      });
      assert.equal(insertRes.status, 403, `Anon insert on ${protectedTable} must be denied`);

      const deleteRes = await simFetch(`https://example.supabase.co/rest/v1/${protectedTable}?id=eq.pub-1`, {
        method: 'DELETE',
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      });
      assert.equal(deleteRes.status, 403, `Anon delete on ${protectedTable} must be denied`);
    }
  });

  await runTest('Data queries across all public, owner-scoped, and admin endpoints return accurate filtered results', async () => {
    const store = buildSeedStore();
    const seenHeaders: Array<Record<string, string>> = [];
    const simFetch = createSimulatedSupabaseFetch(store, {
      anonKey,
      serviceKeys: new Set([legacyServiceKey, modernSecretKey]),
      seenHeaders,
    });

    const adapter = createSupabaseParallelAdapter({
      env: {
        ENABLE_SUPABASE_PARALLEL: 'true',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: modernSecretKey,
        SUPABASE_STORAGE_BUCKET: 'media',
      },
      fetchImpl: simFetch,
      verifyAdmin: async (hdr) => (hdr === 'Bearer admin-ok' ? { uid: 'admin-1', email: 'Admin@trendkhabar.com' } : null),
      verifyUser: async (hdr) => {
        if (hdr === 'Bearer user-1') return { uid: 'user-1', email: 'reader@example.com', emailVerified: true, isAnonymous: false };
        if (hdr === 'Bearer anon-user') return { uid: 'anon-1', email: '', emailVerified: false, isAnonymous: true };
        if (hdr === 'Bearer unverified-user') return { uid: 'u-unv', email: 'x@example.com', emailVerified: false, isAnonymous: false };
        return null;
      },
    });

    const status = await resolveSupabaseStatusPayload({
      ENABLE_SUPABASE_PARALLEL: 'true',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: modernSecretKey,
    });
    assert.equal(status.activeBackend, 'supabase-parallel');

    // Public posts ordering & draft exclusion
    const pubPosts = await adapter.listPublishedPosts(10);
    assert.deepEqual(pubPosts.map((p) => p.id), ['pub-2', 'pub-1']);
    assert.equal(await adapter.getPublishedPostBySlug('confidential-draft-story'), null);
    assert.equal((await adapter.getPublishedPostBySlug('published-diplomacy-story'))?.id, 'pub-1');

    // Public settings, taxonomy, navigation, sponsors, comments, uploaded_images
    assert.equal((await adapter.getPublicSiteSettings())?.site_name, 'Trend Khabar');
    assert.deepEqual((await adapter.listPublicCategories()).map((c) => c.id), ['world', 'tech']);
    assert.deepEqual((await adapter.listPublicTags()).map((t) => t.id), ['ai', 'diplomacy']);
    assert.deepEqual((await adapter.listPublicNavigation()).map((n) => n.id), ['nav-1']);
    assert.deepEqual((await adapter.listActiveSponsors()).map((s) => s.id), ['sp-active']);
    const approvedComments = await adapter.listApprovedCommentsByPostSlug('published-diplomacy-story');
    assert.deepEqual(approvedComments.map((c) => c.id), ['cmt-approved']);
    assert.equal((await adapter.getUploadedImageById('img-1'))?.mimeType, 'image/png');

    // Verify sb_secret_ never sends Authorization Bearer to Supabase
    assert.ok(seenHeaders.length > 0);
    for (const h of seenHeaders) {
      if (h['apikey'] === modernSecretKey) {
        assert.equal(h['authorization'], undefined, 'sb_secret_ must not send Authorization header');
      }
    }

    // Owner isolation & auth checks
    await assert.rejects(
      () => adapter.listUserBookmarks('Bearer anon-user', 'anon-1'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );
    await assert.rejects(
      () => adapter.getUserProfile('Bearer unverified-user', 'u-unv'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );
    await assert.rejects(
      () => adapter.listUserBookmarks('Bearer user-1', 'user-2'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'forbidden',
    );
    const u1Bookmarks = await adapter.listUserBookmarks('Bearer user-1', 'user-1');
    assert.equal(u1Bookmarks.length, 1);
    assert.equal(u1Bookmarks[0].user_id, 'user-1');

    // Admin access to all 10 ADMIN_READABLE_TABLES & all posts (including drafts/scheduled)
    const adminPosts = await adapter.listAdminPosts('Bearer admin-ok');
    assert.equal(adminPosts.length, 4);
    for (const table of ADMIN_READABLE_TABLES) {
      const rows = await adapter.listAdminTable('Bearer admin-ok', table as AdminReadableSupabaseTable);
      assert.equal(rows.length, store.tables[table].length, `Expected rows for admin table ${table}`);
    }
    await assert.rejects(
      () => adapter.listAdminTable('Bearer user-1', 'contact_inquiries'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'unauthorized',
    );
    await assert.rejects(
      () => adapter.listAdminTable('Bearer admin-ok', 'not_a_table' as AdminReadableSupabaseTable),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'invalid_input',
    );
  });

  await runTest('Admin CRUD, syncPostToSupabase, syncSeoReportToSupabase, Storage RLS & input validation work end-to-end', async () => {
    const store = buildSeedStore();
    const simFetch = createSimulatedSupabaseFetch(store, {
      anonKey,
      serviceKeys: new Set([legacyServiceKey, modernSecretKey]),
    });

    const env = {
      ENABLE_SUPABASE_PARALLEL: 'true',
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: legacyServiceKey,
      SUPABASE_STORAGE_BUCKET: 'media',
    };
    const adapter = createSupabaseParallelAdapter({
      env,
      fetchImpl: simFetch,
      verifyAdmin: async (hdr) => (hdr === 'Bearer admin-ok' ? { uid: 'admin-1', email: 'Admin@trendkhabar.com' } : null),
    });

    // Reject PostgREST filter injection in slugs/ids
    await assert.rejects(
      () => adapter.getPublishedPostBySlug('bad,id.neq.1'),
      (err: unknown) => err instanceof SupabaseAdapterError && err.code === 'invalid_input',
    );

    // Upsert -> publish -> update -> delete lifecycle
    const draftPayload = transformPostToSupabaseRow({
      id: 'int-test-1',
      title: 'Integration Test Draft',
      slug: 'int-test-1',
      status: 'draft',
      content: '<p>Draft</p>',
    });
    assert.equal(draftPayload.status, 'draft');

    const upsertRes = await adapter.upsertPost('Bearer admin-ok', {
      id: 'int-test-1',
      title: 'Integration Test Published',
      slug: 'int-test-1',
      status: 'published',
      content: '<p>Live</p>',
      publishedAtMs: Date.now(),
    });
    assert.equal(upsertRes.status, 'synced');
    assert.equal((await adapter.getPublishedPostBySlug('int-test-1'))?.title, 'Integration Test Published');

    const syncOutcome = await syncPostToSupabase({
      env,
      fetchImpl: simFetch,
      authHeader: 'Bearer admin-ok',
      verifyAdmin: async (hdr) => (hdr === 'Bearer admin-ok' ? { uid: 'admin-1', email: 'Admin@trendkhabar.com' } : null),
      action: 'upsert',
      postId: 'int-test-2',
      postData: {
        id: 'int-test-2',
        title: 'Synced Story',
        slug: 'int-test-2',
        status: 'published',
        publishedAtMs: Date.now(),
      },
    });
    assert.equal(syncOutcome.status, 'synced');

    const seoOutcome = await syncSeoReportToSupabase({
      env,
      fetchImpl: simFetch,
      reportId: 'integration_check',
      reportType: 'summary',
      status: 'ok',
      syncedAtMs: Date.now(),
      message: 'Verified',
    });
    assert.equal(seoOutcome.status, 'synced');

    await adapter.deletePost('Bearer admin-ok', 'int-test-1');
    assert.equal(await adapter.getPublishedPostBySlug('int-test-1'), null);

    // Storage RLS: anon upload/delete rejected, public read allowed, admin upload/delete allowed
    const anonUpload = await simFetch('https://example.supabase.co/storage/v1/object/media/test/hack.png', {
      method: 'POST',
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}`, 'Content-Type': 'image/png' },
      body: new Uint8Array([1, 2, 3]),
    });
    assert.equal(anonUpload.status, 403);

    const publicRead = await simFetch('https://example.supabase.co/storage/v1/object/public/media/article-images/seed.webp');
    assert.equal(publicRead.status, 200);

    const uploaded = await adapter.uploadStorageObject(
      'Bearer admin-ok',
      'article-images/integration.png',
      new Uint8Array([137, 80, 78, 71]),
      'image/png',
    );
    assert.ok(uploaded.publicUrl.endsWith('/storage/v1/object/public/media/article-images/integration.png'));
    const fetchedUploaded = await simFetch(uploaded.publicUrl);
    assert.equal(fetchedUploaded.status, 200);
    await adapter.deleteStorageObject('Bearer admin-ok', 'article-images/integration.png');
    const deletedRead = await simFetch(uploaded.publicUrl);
    assert.equal(deletedRead.status, 404);
  });
}

async function runLiveIntegrationSuite(
  supabaseUrl: string,
  serviceRoleKey: string,
  anonKey: string,
): Promise<void> {
  const baseUrl = new URL(supabaseUrl).origin;
  const serviceHeaders = buildSupabaseApiKeyHeaders(serviceRoleKey);
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || 'media').trim() || 'media';

  await runTest('LIVE: All 18 Supabase tables exist and accept service-role queries', async () => {
    for (const table of SUPABASE_TABLES) {
      const res = await fetch(`${baseUrl}/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`, {
        method: 'GET',
        headers: { ...serviceHeaders, Accept: 'application/json', Prefer: 'count=exact' },
      });
      assert.equal(res.status, 200, `Live table "${table}" check failed with HTTP ${res.status}`);
    }
  });

  if (anonKey) {
    await runTest('LIVE RLS: Anon key cannot read private tables, leak drafts/pending rows, or write protected tables', async () => {
      const anonHeaders = {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Accept: 'application/json',
      };

      for (const privTable of PRIVATE_TABLES) {
        const res = await fetch(`${baseUrl}/rest/v1/${encodeURIComponent(privTable)}?select=*&limit=5`, {
          headers: anonHeaders,
        });
        assert.ok(
          res.status === 401 || res.status === 403 || res.status === 200,
          `Unexpected HTTP ${res.status} on ${privTable}`,
        );
        if (res.status === 200) {
          const rows = (await res.json()) as unknown[];
          assert.equal(rows.length, 0, `Anon key read ${rows.length} row(s) from private table ${privTable}!`);
        }
      }

      const postsRes = await fetch(`${baseUrl}/rest/v1/posts?select=id,status&limit=50`, { headers: anonHeaders });
      assert.equal(postsRes.status, 200);
      const posts = (await postsRes.json()) as Array<{ id: string; status: string }>;
      assert.equal(posts.some((p) => p.status !== 'published'), false, 'RLS leaked non-published post to anon!');

      const commentsRes = await fetch(`${baseUrl}/rest/v1/comments?select=id,status&limit=50`, { headers: anonHeaders });
      if (commentsRes.status === 200) {
        const comments = (await commentsRes.json()) as Array<{ id: string; status: string }>;
        assert.equal(comments.some((c) => c.status !== 'approved'), false, 'RLS leaked unapproved comment to anon!');
      }

      const sponsorsRes = await fetch(`${baseUrl}/rest/v1/sponsors?select=id,is_active&limit=50`, { headers: anonHeaders });
      if (sponsorsRes.status === 200) {
        const sponsors = (await sponsorsRes.json()) as Array<{ id: string; is_active: boolean }>;
        assert.equal(sponsors.some((s) => s.is_active !== true), false, 'RLS leaked inactive sponsor to anon!');
      }

      const anonWriteRes = await fetch(`${baseUrl}/rest/v1/posts`, {
        method: 'POST',
        headers: { ...anonHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify([{ id: `__rls_probe_${Date.now()}`, title: 'Probe', slug: `rls-probe-${Date.now()}` }]),
      });
      assert.ok(anonWriteRes.status === 401 || anonWriteRes.status === 403, `Anon write to posts must be blocked, got ${anonWriteRes.status}`);
    });
  }

  await runTest('LIVE CRUD & Storage: Isolated adapter queries, draft/publish visibility, and cleanup', async () => {
    const uniqueId = `tk-int-${Date.now()}`;
    const env = {
      ENABLE_SUPABASE_PARALLEL: 'true',
      SUPABASE_URL: baseUrl,
      SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
      SUPABASE_STORAGE_BUCKET: bucket,
    };
    const adapter = createSupabaseParallelAdapter({
      env,
      verifyAdmin: async (hdr) => (hdr === 'Bearer __live_test_admin__' ? { uid: 'live-test-admin', email: 'Admin@trendkhabar.com' } : null),
    });

    try {
      await adapter.upsertPost('Bearer __live_test_admin__', {
        id: uniqueId,
        title: 'Live Integration Test Draft',
        slug: uniqueId,
        status: 'draft',
        content: '<p>Draft verification</p>',
      });
      assert.equal(await adapter.getPublishedPostBySlug(uniqueId), null, 'Draft must not appear in getPublishedPostBySlug');

      await adapter.upsertPost('Bearer __live_test_admin__', {
        id: uniqueId,
        title: 'Live Integration Test Published',
        slug: uniqueId,
        status: 'published',
        content: '<p>Live verification</p>',
        publishedAtMs: Date.now(),
      });
      const fetched = await adapter.getPublishedPostBySlug(uniqueId);
      assert.equal(fetched?.id, uniqueId);

      const objPath = `__integration_tests/${uniqueId}.png`;
      const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const uploadRes = await adapter.uploadStorageObject('Bearer __live_test_admin__', objPath, pngBytes, 'image/png');
      const getObjRes = await fetch(uploadRes.publicUrl);
      assert.equal(getObjRes.status, 200);
      await adapter.deleteStorageObject('Bearer __live_test_admin__', objPath);
    } finally {
      await adapter.deletePost('Bearer __live_test_admin__', uniqueId).catch(() => {});
    }
  });
}

async function main() {
  const requireLive = process.argv.includes('--require-live');
  await runSimulatedIntegrationSuite();

  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();

  if (supabaseUrl && serviceRoleKey) {
    await runLiveIntegrationSuite(supabaseUrl, serviceRoleKey, anonKey);
    console.log('Summary: Simulated AND live Supabase integration tests passed.');
    return;
  }

  if (requireLive) {
    throw new Error('Live Supabase integration test requested (--require-live), but SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set.');
  }

  console.log('SKIPPED (live): Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_ANON_KEY to also run live PostgreSQL/RLS/Storage checks.');
  console.log('Summary: Simulated Supabase tables, RLS policies, and data query integration suite passed.');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
