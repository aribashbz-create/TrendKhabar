# AI Studio Execution Brief — TrendKhabar Firestore → Supabase

Execute the real work in this repository. Do not only produce a plan or claim success without live evidence. Read `docs/SUPABASE_CUTOVER_PLAN.md` first. Keep all changes on the current working branch unless the workspace policy requires a PR.

## User-approved architecture

- Current already-published legacy articles stay in Firestore during phase 1. The supplied export contains 7 published posts; do not import, rewrite, unpublish, or delete those 7 in phase 1.
- All new article drafts, edits, scheduling, publishing, unpublishing and deletes must write to Supabase only after code cutover. Never write new article records to Firestore.
- During the transitional period public reads must merge the 7 legacy Firestore published articles and new Supabase published articles. Existing URL/slugs, SSR, canonical URLs, NewsArticle JSON-LD, homepage/category/author/search/internal links, RSS, `sitemap.xml` and `news-sitemap.xml` must work. On duplicate slug, Supabase is authoritative.
- Keep Firebase Authentication and the current admin login exactly as-is. Verify Firebase ID tokens server-side. A Supabase service-role/secret key must remain server-only.
- Firebase Firestore and Storage are retired only after complete reconciliation and production cutover. Before final removal, the 7 legacy articles must be safely represented in Supabase (same content, slugs, dates, metadata and images) and verified; preserve their published URLs. Until that final migration is explicitly completed, keep their Firebase source copies untouched.

## Phase-1 import status — already completed (2026-12-28)

The non-post Firestore collections were already imported through the connected Supabase database tool. **Do not run the live import command again by default.** Verify the existing migration manifest and destination counts first; the upsert command is a repair path only if a specific table is proven short.

Verified destination counts:
- categories 12; tags 56; navigation 9; site_settings 1; media_assets 23; uploaded_images 22.
- admin_profiles 2; user_profiles 3; sponsors 1; active_sessions 463; page_visits 1,056; seo_reports 6.
- contact_inquiries, user_bookmarks, newsletter_subscribers, newsletter_signups and comments: 0 each (source export was empty).
- Total: 1,654/1,654 phase-1 records.
- The Supabase posts table remains 0. The seven existing published posts intentionally remain in Firebase.
- The migration manifest has 18 rows: 17 `imported` collection entries and one `posts` entry marked `retained_in_firestore`; summed imported_count is 1,654.
- Quarantine contains 0 records because the export had no unmapped fields or incompatible transforms.
- All 22 uploaded-image objects were inserted and have matching decoded byte sizes; all media API URL references resolve (0 broken references).
- Supabase currently has 20 public tables with RLS and 20 deny-by-default policies. Security checks returned no warning findings.
- Export file SHA-256: `042e6b6348dd0d9fce0f9dfa6586a969601dccfef1ddcc126d87a69de25dc9f3`. This SHA is recorded as a file-level value in manifest details; per-table checksum columns are not populated.

This does **not** complete the application cutover. Focus next on the Supabase-only CMS write path, merging legacy Firebase and new Supabase published reads, sitemap/RSS/SSR parity, Firebase Storage inventory/copy, and verified Cloudflare/GSC automation. Keep Firebase Auth untouched. Do not delete Firestore or Firebase Storage yet.

## Supplied export: verified facts

The reviewed file is `.firestore-export-reviewed.json` (9,179,267 bytes; SHA-256 `042e6b6348dd0d9fce0f9dfa6586a969601dccfef1ddcc126d87a69de25dc9f3`). It is a JSON object with the 18 collection arrays in `scripts/firestore-supabase-mapping.ts`.

Total documents: 1,661. Phase-1 import scope excludes only `posts`: 1,654 docs should be imported. Collection counts for phase 1:

| Collection | Count | Supabase table |
|---|---:|---|
| categories | 12 | categories |
| tags | 56 | tags |
| navigation | 9 | navigation |
| settings | 1 | site_settings |
| media | 23 | media_assets |
| uploaded_images | 22 | uploaded_images |
| contactInquiries | 0 | contact_inquiries |
| admins | 2 | admin_profiles |
| users | 3 | user_profiles |
| bookmarks | 0 | user_bookmarks |
| subscribers | 0 | newsletter_subscribers |
| newsletterSignups | 0 | newsletter_signups |
| sponsors | 1 | sponsors |
| comments | 0 | comments |
| activeSessions | 463 | active_sessions |
| pageVisits | 1,056 | page_visits |
| seo_reports | 6 | seo_reports |

Excluded intentionally in phase 1: `posts` = 7, all status `published`; retain these on Firestore now.

Independent preflight checks already run on the supplied JSON: all 18 collection keys match the source mapping; every document path matches its collection; no duplicate (collection, document ID) keys; zero source fields outside each mapping's `knownSourceFields`; all 7 posts are published; all 18 source integrity/constraint checks passed. All 22 uploaded-image base64 payloads decode successfully; declared sizes match within 4 bytes; maximum decoded image is 659,481 bytes against a 675,000-byte DB limit. Admin/user UIDs equal their document IDs; session IDs equal document IDs; device types only Mobile/Desktop; page visit dwell seconds are within 0–7,200; sponsor URL and placement satisfy live constraints; SEO report enums satisfy live constraints.

All 22 media rows pointing to `/api/media/{id}` match uploaded-image IDs. All 7 legacy posts' featured image references also resolve to one of those 22 uploaded-image IDs. One other media URL points to Google Drive; preserve it as an external URL. The JSON export is not a Firebase Storage bucket inventory: run a separate read-only Firebase Storage inventory before any Storage decommission.

Important distinction: preflight is not the migration script's dry-run and is not a live import. All 18 Supabase tables were empty at last direct inspection. No imported counts may be claimed until destination queries verify them.

## Immediate tasks — do these in order

1. Confirm `.firestore-export-reviewed.json` exists in the AI Studio workspace root. Validate the SHA-256 above. If missing, stop; do not fetch the live Firestore again unnecessarily and do not pretend the attachment is present.
2. `scripts/firestore-supabase-mapping.ts` now records `verifiedAgainstLiveSqlDdl: true`. Live Supabase `information_schema` and `pg_constraint` inspection on 2026-12-28 confirmed all 18 mapped tables/columns/types/nullability/defaults/PK/unique/CHECK constraints. Do not revert this flag unless schema has changed.
3. Preserve all source documents that cannot be fully mapped. Production Supabase now has `public.firestore_migration_quarantine` and `public.firestore_migration_manifest`, created by `supabase/migrations/20261228140000_firestore_migration_preservation_tables.sql`. Both have RLS enabled, restrictive deny policies for `anon`/`authenticated`, and `service_role` privileges; this was verified against the live database. Update `scripts/migrate-firestore-to-supabase.ts` so each record with unmapped fields, incompatible transform, or transform exception is copied idempotently into `firestore_migration_quarantine` using the original raw Firestore document JSON (not only mapped columns), source path/ID/parent, timestamps, checksum, reason, unmapped fields and incompatibility reasons. Write per-collection counts and checksums to `firestore_migration_manifest`. Only count a record as preserved after its quarantine upsert succeeds. Never silently skip, truncate, or drop a field or document. Quarantined means copied/preserved but not yet mapped into the application's table; report that separately and do not claim full application parity until resolved.
4. Phase-1 live import has already completed and been verified as 1,654/1,654 records. First verify `firestore_migration_manifest` and the target table counts listed above. Do not re-import by default. Run the CLI dry-run only to test the CLI/mapping; if and only if reconciliation shows a specific missing table/record, repair that shortfall idempotently with the existing upsert path. The 7 posts remain in Firestore intentionally.
5. Resolve every failed or incompatible record; if it cannot be mapped safely, preserve its complete raw payload in quarantine and report it. Do not change source Firebase data. Do not apply broad permissive RLS policies to make API calls work.
6. If dry-run is clean and secure runtime secrets already exist, run the idempotent live import in resumable batches. Do not put secrets in source control, browser code, `VITE_*`, prompts, output, or logs. Do not ask the user to paste secrets in chat. If secure `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` bindings are absent and no authorized Supabase connector is available to perform the same import, stop and report the missing *binding names only*; never invent values.
7. After import, verify exact IDs and per-collection destination row counts/checksums against source. Check every uploaded_images row and all 22 `/api/media/{id}` URLs for HTTP 200. Preserve the Google Drive external URL unchanged. Persist a machine-readable reconciliation manifest and final dry-run/import report (exclude PII, emails, message bodies and base64 from logs).
8. Do a separate read-only inventory of Firebase Storage objects and every URL reference in Firestore posts/media/settings/sponsors. Copy all required objects into Supabase Storage only after dry-run and object/policy validation. Verify exact object count, path, bytes, MIME type, checksum and HTTP 200; rewrite URLs only after destination validation.
9. Do not set `ENABLE_SUPABASE_PARALLEL=true` on production yet. `src/lib/newsStore.ts` `saveAdminPost()` / `deleteAdminPost()` still write to Firestore. Add authenticated server-side Supabase create/update/delete routes, change CMS to call them, and make Supabase write failures visible (no silent Firestore fallback). Preserve Firebase login. For edits to a legacy Firestore article, create a Supabase-owned replacement; never mutate the original Firestore document.
10. Update `server/seoService.ts` and both `server.ts` / `functions/[[path]].ts` runtime paths to merge legacy Firestore posts with Supabase posts for public SSR and routes. Ensure Supabase new posts appear in main + News sitemap, RSS and JSON-LD; invalidate both caches on edits/publishes. Use Cloudflare Pages environment bindings, not assumed Node `process.env`.
11. Wire publish workflow to validate -> Supabase save -> cache invalidation -> refresh route/sitemaps/RSS -> GSC sitemap submission via authorized OAuth -> record actual status. Keep 48-hour News sitemap rules, retry/backoff, deduplication and honest indexing status. Do not use Google Indexing API for ordinary news articles. Scheduled publishing must run via an authenticated cron job, not when visitors load pages.
12. Run full typecheck/lint/build/tests and a real preview lifecycle: draft -> edit -> schedule -> publish -> update -> unpublish -> delete. Test unauthorized, wrong UID/email, unverified and valid existing Firebase admin sessions. Verify new content never appears in Firestore. Test all 7 legacy pages remain HTTP 200 and render correctly until final copy-over.
13. Only once every collection, quarantine record and Storage object is reconciled and the 7 legacy published articles are copied/verified in Supabase, remove Firestore/Storage reads and writes and do the final production/sitemap/GSC checks. Then remove Firestore and Firebase Storage. Do not remove Firebase Authentication.

## Phase-1 dry-run command (posts excluded)

```bash
npm run migrate:supabase -- --source-file=.firestore-export-reviewed.json --collections=categories,tags,navigation,settings,media,uploaded_images,contactInquiries,admins,users,bookmarks,subscribers,newsletterSignups,sponsors,comments,activeSessions,pageVisits,seo_reports --dry-run --batch-size=25 --report-file=.supabase-migration-report.json
```

## Phase-1 live import command (repair path only; phase 1 already imported)

```bash
npm run migrate:supabase -- --source-file=.firestore-export-reviewed.json --collections=categories,tags,navigation,settings,media,uploaded_images,contactInquiries,admins,users,bookmarks,subscribers,newsletterSignups,sponsors,comments,activeSessions,pageVisits,seo_reports --execute --schema-verified --resume --batch-size=25 --report-file=.supabase-migration-report.json
```

Do not run the Firebase Storage migration until the separate object inventory has been reviewed. Do not import the seven existing published `posts` in phase 1. Do not delete Firebase before the final copy-over and parity gate.

## No-manual-key requirement

Check authorized connected runtime/secret-manager bindings first. Article publishing must not ask the editor to enter any key or value. Generate ordinary identifiers, slugs and timestamps in the application. A CRON secret can be generated securely by the authorized deployment process. Google OAuth consent/refresh authorization cannot be fabricated by code: reuse an already-authorized stored token, or pause that integration until the Google account has completed one-time authorization. Never report Google automation live until it has actually been verified.

## Required final status format

Report separately: source document count; mapped row import count; quarantined source-copy count; failed/unaccounted count; per-collection source/destination checksums; uploaded Storage objects inventoried/copied/verified; 7 legacy posts still in Firestore or copied; production CMS writes backend; public SSR/sitemap/RSS status; GSC submission vs actual inspection status; secret bindings available/missing (names only); Firebase decommission gate PASS/FAIL. Never label partial completion as complete.