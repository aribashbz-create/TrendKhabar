# TrendKhabar: Complete Supabase Cutover — AI Studio Execution Brief
Date: 2026-12-28
Repository: https://github.com/aribashbz-create/TrendKhabar
Supabase project ref: nkmoxmdvkfrfqiyaeukq
Production: https://www.trendkhabar.com

## Non-negotiable safety rules
1. DO NOT delete, modify, or migrate away the 7 currently published legacy articles from Firestore in this phase. They must remain visible at their existing URLs.
2. Keep Firebase Authentication exactly as it is. Do not change providers, UID/email allowlist, verification checks, or sign-in UI.
3. Keep all Supabase RLS enabled and deny-by-default. Never create broad anon/authenticated write policies and never expose SUPABASE_SERVICE_ROLE_KEY / sb_secret_* in browser code, VITE variables, logs, responses, or source control.
4. No silent fallback for new article writes. If Supabase is unavailable or not configured, fail the save clearly; NEVER write new drafts/articles to Firestore.
5. Do not remove Firestore or Firebase Storage until the final retirement gate below has passed. No destructive Firebase operations in this task.
6. Keep all changes in a new branch and draft PR. Do not merge or deploy without successful tests and review.
7. Read existing code, schema and current live data before editing. Avoid overwriting newer AI Studio edits: synchronize main first and inspect diff.

## Live verified database state (2026-12-28)
- Supabase project status ACTIVE_HEALTHY, region eu-west-1, PostgreSQL 17.
- 20 public tables exist, all have RLS enabled.
- 1,654 migrated records: categories 12, tags 56, navigation 9, site_settings 1, media_assets 23, uploaded_images 22, admin_profiles 2, user_profiles 3, sponsors 1, active_sessions 463, page_visits 1,056, seo_reports 6; empty application collections remain empty.
- posts table: 0 rows. Exactly 7 legacy published posts stay in Firebase.
- firestore_migration_manifest: 18 collection entries; firestore_migration_quarantine: 0 rows.
- Security advisor found no findings.
- Last verified CI run #207 on commit e5ce5503d5007283ed8bc40c67d44eb17cc40cf7 succeeded.
- Project has no Supabase Edge Functions. Use existing Cloudflare Pages Functions/server-side bindings, not an Edge Function requiring manual key injection.
- Existing Supabase adapter is server-only and expects ENABLE_SUPABASE_PARALLEL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or modern sb_secret server key), SUPABASE_STORAGE_BUCKET. It supports server-side Firebase ID token verification and Supabase post upsert/delete helpers.
- Existing .env.example names additional GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN, CRON_SECRET, APP_URL and GSC_SITE_URL. Never assume deployed bindings exist; query runtime health endpoints and Cloudflare binding configuration. Do not output secret values.

## Required architecture
A. New article data:
- All create, save draft, edit, schedule, publish, unpublish, delete operations MUST be Supabase-only.
- Admin browser sends Firebase ID token to server endpoint. Server verifies Firebase ID token, UID, email, email_verified against exact existing admin allowlist, then writes through server-only Supabase adapter/service key.
- Keep current admin UI/login unchanged.
- Existing Firestore data should not receive any post writes after cutover. Add regression test proving new article create/edit/delete do not call Firestore.
- A Supabase save error must be shown to editor and leave data unchanged.

B. Public article reads:
- Merge Firestore legacy published articles and Supabase published articles.
- Only read published articles from both sources on public requests; never leak draft/scheduled posts.
- Supabase version wins if same slug exists in both stores.
- Update caches, SSR, homepage/category/author/search/trending/article detail route, route-existence, previous/next/related links, RSS, sitemap.xml and news-sitemap.xml (48 hour rules). All new articles must be crawlable and indexable.
- Existing 7 Firebase posts continue rendering until validated retirement.
- Avoid browser queries to Supabase secret endpoints; use server-side public read endpoints or carefully scoped read-only server fetches. RLS must remain secure.

C. Storage:
- Perform read-only Firebase Storage bucket inventory: object paths, sizes, MIME, metadata, references, totals.
- Copy all referenced and required objects into Supabase Storage using server-only key; preserve stable URLs/paths, content type, cache headers and metadata.
- Verify each object count, bytes, MIME, and HTTP 200. Rewrite DB references only after target object is verified and URL is live. Preserve any external Google Drive URLs unless independently verified and intentionally retained.
- Do not delete source bucket until final retirement gate is fulfilled.

D. SEO automation:
- Publication event pipeline: validate SEO/article -> Supabase write/publish -> invalidate Cloudflare caches -> regenerate/purge SSR snapshots -> refresh main sitemap, Google News sitemap (only eligible last 48h stories) and RSS -> submit sitemap to Google Search Console using already-authorized OAuth -> persist truthful result/status and retry transient failures.
- Never claim a URL is indexed based solely on sitemap submission. Distinguish sitemap submitted, URL discovered/crawled, and indexed status.
- Existing /api/admin/seo/publish-workflow and GSC OAuth routes may be reused but must be wired into new Supabase write path and tested in production.
- Scheduled cron must be live and authenticated using Cloudflare Worker secret binding; use Cloudflare Pages bindings and Wrangler deployment. Do not ask editor to enter secrets for each article.

## Zero-manual-entry requirement
The article editor must not require a key, value, token, ID, or API setting on each save/publish. Runtime credentials are one-time platform bindings. Inspect actual Cloudflare Pages/Workers configuration and existing Google OAuth authorization. Reuse any existing valid values securely without exposing them. If missing, do not invent a credential or pretend automation is working. Provide a precise report naming missing binding NAMES ONLY. AI Studio must not ask for secrets in source files or chat; only request the single unavoidable one-time platform authorization step where absent.

## Implementation sequence
1. Sync branch from latest main. Re-read files and table schema.
2. Inspect adapter APIs, mapping, payload fields and existing route patterns.
3. Implement Supabase CRUD endpoints and update client save/delete methods. Keep User type/login checks.
4. Implement server-side public Supabase reads and merge with legacy Firestore; ensure no new Firebase writes.
5. Wire publishing SEO pipeline to successful Supabase commit; protect status updates and retry.
6. Implement tests: all authorization negative cases, write lifecycle draft/edit/schedule/publish/unpublish/delete, Supabase failure, Firestore no-new-writes, duplicate slug authority, public no draft leakage, SSR/sitemap/RSS parity.
7. Complete storage inventory and migration report; do not delete Firebase assets.
8. Inspect deploy bindings and production health without displaying secrets.
9. Run npm run typecheck, npm run lint, npm run build and all relevant tests. Open draft PR; wait for CI; do not merge/deploy automatically.
10. Report implementation, test results, exact missing binding names, residual risks.

## Firebase retirement gate (separate explicit phase)
Firebase Firestore and Storage may be completely removed only when:
- All 7 legacy posts are copied to Supabase with exact content, slug, canonical URL, author, SEO metadata, images and timestamps.
- Every collection, subcollection, field and record reconciled with zero unexplained quarantine/failed records; include per-record or stable checksum comparison.
- Every Firebase Storage object inventoried and copied with byte/MIME/URL HTTP 200 verification.
- Production SSR/public pages, sitemap.xml, news-sitemap.xml, RSS, search, admin create/edit/schedule/publish/delete lifecycle pass entirely via Supabase.
- Search Console submissions, crawl visibility and index coverage are verified honestly.
- Firebase reads/writes are absent from production runtime and logs for a monitored window, and rollback snapshot exists.
- Firebase Authentication remains enabled unless a separately approved login migration is completed.
Only after those checks and an explicit final review may Firestore and Storage be decommissioned. Preserve Firebase Auth.
