# TrendKhabar — Supabase cutover execution plan

## Target architecture

- Supabase PostgreSQL becomes the sole source of truth for all new article drafts, edits, schedules, publish/unpublish/delete operations, and subsequently all migrated application data.
- Articles already published at the initial cutover remain readable from the existing Firestore database during transition. The public catalogue, article routes, SSR, main sitemap, News sitemap, RSS, search, categories, and author pages must merge legacy Firestore articles with Supabase articles. If a slug exists in both systems, the latest Supabase record is authoritative.
- New article writes go to Supabase only. Do not create, update, or delete Firestore post documents for new work. Firebase Authentication remains in place for the existing admin login; server endpoints verify Firebase ID tokens and use a server-only Supabase secret key.
- Firebase Firestore and Firebase Storage can be decommissioned only after a complete export/import/reconciliation proves every required document, field, subcollection, storage object, and referenced media URL has been copied and production reads no longer depend on them. Do not delete Firebase Auth as part of a database-only cutover.

## Required implementation sequence

1. Read the actual repository state and live Supabase schema before changing code. Preserve current login and current published article URLs.
2. Repair the Supabase migration utilities against live information_schema metadata. For every Firestore collection, record source count, transformed count, imported count, failed count, skipped count, unknown fields, and a stable per-record checksum. Unknown/unmapped fields or unsupported documents must be preserved in a quarantine/raw-payload table for later transformation; never drop them silently. Include user subcollections and nested fields.
3. Run one quota-conscious read-only Firestore export and a Firebase Storage inventory. Run dry-runs first. Migrate every supported document and storage object idempotently in resumable batches. Keep source Firebase data untouched.
4. Apply exact media URL rewrites in migrated rows. Verify every referenced Supabase Storage object exists, has the correct MIME type/size, and returns HTTP 200. Preserve paths and metadata.
5. Cut the CMS article write path over to authenticated server endpoints. Firebase ID token verification must happen server-side; the Supabase secret key must never enter browser bundles, VITE variables, logs, source control, or client responses. Drafts and scheduled articles must remain private. Failed Supabase writes must fail the CMS save; do not silently fall back to Firestore.
6. Update public reads to merge legacy Firestore published articles and Supabase published articles. Prefer the Supabase version for duplicate slugs. Include Supabase-only articles in SSR HTML, article routes, category/author pages, RSS, sitemap.xml, news-sitemap.xml (48-hour window), internal links, and route existence checks. Sitemap lastmod and JSON-LD dateModified must reflect Supabase updates.
7. Keep publication SEO automation event-driven: validate article -> save/publish -> invalidate cache -> refresh SSR/sitemaps/RSS -> submit sitemap to Google Search Console through authorized OAuth -> record truthful submission/inspection status. Never claim indexed just because a sitemap was submitted. Keep the existing scheduled maintenance cron, retry/backoff and deduplication.
8. Test a full create -> draft -> edit -> schedule -> publish -> update -> unpublish -> delete lifecycle against Supabase, plus legacy Firebase article rendering and sitemap parity. Test unauthenticated, wrong Firebase UID/email, unverified, and valid admin requests. Confirm no new article writes appear in Firestore.
9. After every collection and storage object is reconciled with zero unexplained failures, switch off Firestore/Storage reads and writes, verify production and Google indexing surfaces again, then decommission Firestore and Firebase Storage. Keep Firebase Authentication unless a separate, explicit login-provider migration is approved.

## Secrets and zero-manual-entry requirement

Use the connected platform secret manager or authorized runtime bindings only. Do not ask for secrets in chat and do not commit them. The application can generate non-secret IDs, slugs, timestamps, and a random CRON_SECRET automatically, but it cannot manufacture Google OAuth authorization or cloud-provider credentials. If the connected environment has no authorized secret-manager access, stop at that gate and report only the names of missing secret bindings. Do not invent values or claim the automation is live.

## Phase-1 import completed and verified — 2026-12-28

The reviewed Firestore export's non-post collections were copied into Supabase PostgreSQL through the connected Supabase database tool in idempotent batches. The source Firebase data was not changed.

| Supabase table | Source documents | Verified destination rows |
|---|---:|---:|
| categories | 12 | 12 |
| tags | 56 | 56 |
| navigation | 9 | 9 |
| site_settings | 1 | 1 |
| media_assets | 23 | 23 |
| uploaded_images | 22 | 22 |
| contact_inquiries | 0 | 0 |
| admin_profiles | 2 | 2 |
| user_profiles | 3 | 3 |
| user_bookmarks | 0 | 0 |
| newsletter_subscribers | 0 | 0 |
| newsletter_signups | 0 | 0 |
| sponsors | 1 | 1 |
| comments | 0 | 0 |
| active_sessions | 463 | 463 |
| page_visits | 1,056 | 1,056 |
| seo_reports | 6 | 6 |
| **Total phase-1 imported** | **1,654** | **1,654** |

- The other 7 source documents are the already-published `posts`; the Supabase `posts` table remains empty and all seven legacy articles remain in Firebase for phase 1.
- Migration manifest has 18 rows: 17 collection entries with status `imported` (including the three zero-document collections), plus `posts` marked `retained_in_firestore`. Summed imported_count is 1,654.
- `firestore_migration_quarantine` currently has 0 rows. This is expected: the reviewed export had zero unmapped fields and zero transform/constraint failures. The quarantine table is ready for any later incompatible records.
- All 22 uploaded-image base64 payloads were imported; destination decoded sizes match the source declared sizes (0 mismatches). All 22 media `/api/media/{id}` references resolve to an imported uploaded-image row (0 broken references).
- The original export file SHA-256 is recorded in each manifest detail: `042e6b6348dd0d9fce0f9dfa6586a969601dccfef1ddcc126d87a69de25dc9f3`. Per-collection source/target checksum columns remain null; only the file-level checksum and exact destination row counts are recorded. Do not describe this as per-row checksum reconciliation.
- RLS is enabled on all 20 public tables (18 application tables plus the quarantine and manifest tables); 20 deny-by-default policies are present for `anon` and `authenticated`. Supabase Security Issues reported no warning findings.

## Remaining cutover gates

- `src/lib/newsStore.ts` `saveAdminPost()` / `deleteAdminPost()` still use Firestore. Supabase-only new article draft/edit/schedule/publish routes are not yet implemented.
- Public SSR/catalogue/article/sitemap/RSS reads still need the deliberate merge of legacy Firebase published articles with Supabase published articles, Supabase winning on duplicate slug.
- The supplied JSON export is not a Firebase Storage bucket inventory. A separate read-only bucket inventory, object copy and HTTP 200 verification remain required.
- Google Search Console OAuth runtime bindings and deployed Cloudflare cron execution have not been verified in this step. Do not claim automatic crawling/indexing is live yet.
- No Firebase Firestore or Storage data was deleted. Firebase Authentication must remain unchanged.
- GitHub PR #45 CI run 203 completed successfully for the current PR head; the PR remains draft pending the application cutover work.

## Verified Firestore export inventory — 2026-12-28

The file `.firestore-export-reviewed.json` was found in the connected Library, materialized and parsed successfully. It is a 9,179,267-byte JSON object with all 18 expected collection keys. Whole-file SHA-256:

`042e6b6348dd0d9fce0f9dfa6586a969601dccfef1ddcc126d87a69de25dc9f3`

| Firestore collection | Documents | Migration instruction |
|---|---:|---|
| posts | 7 | Leave these published legacy articles in Firestore in phase 1. |
| categories | 12 | Import to categories |
| tags | 56 | Import to tags |
| navigation | 9 | Import to navigation |
| settings | 1 | Import to site_settings |
| media | 23 | Import to media_assets |
| uploaded_images | 22 | Import full base64 payloads to uploaded_images |
| contactInquiries | 0 | Empty |
| admins | 2 | Import to admin_profiles |
| users | 3 | Import to user_profiles |
| bookmarks | 0 | Empty |
| subscribers | 0 | Empty |
| newsletterSignups | 0 | Empty |
| sponsors | 1 | Import to sponsors |
| comments | 0 | Empty |
| activeSessions | 463 | Import to active_sessions |
| pageVisits | 1,056 | Import to page_visits |
| seo_reports | 6 | Import to seo_reports |
| **Total** | **1,661** | **1,654 in phase-1 import scope; 7 legacy posts intentionally retained** |

Preflight verification of the export (not a live import): all 18 collection keys match the mapping; every document path matches its collection; no duplicate (collection, document ID) keys; zero source fields outside `knownSourceFields`; all 7 existing posts have status `published`; all 18 integrity/constraint checks passed. The 22 base64 images decode successfully, all declared sizes match within the migration's 4-byte tolerance, and the largest decoded image is 659,481 bytes (within the 675,000-byte table limit). All 2 admin UIDs and 3 user UIDs match their Firestore document IDs. All session IDs match document IDs; device types are only Mobile/Desktop; page-visit dwell times are within 0–7,200 seconds; sponsor URL/placement and SEO report enums meet the live CHECK constraints.

The 22 media metadata records that point to `/api/media/{id}` all reference one of the 22 `uploaded_images` documents. Each of the 7 legacy articles' featured-image references also resolves to an exported uploaded-image ID. One other media record points to Google Drive; preserve that external URL and do not rewrite it as a Supabase Storage URL without verifying the source object.

The export does **not** constitute a Firebase Storage bucket inventory. A separate read-only inventory of the Firebase Storage bucket is still required before Firebase Storage can be retired.

## Phase-1 migration command

In the authorized AI Studio repository workspace, place the reviewed export at the repository root as `.firestore-export-reviewed.json` and run a dry-run against every collection except `posts`:

```bash
npm run migrate:supabase -- --source-file=.firestore-export-reviewed.json --collections=categories,tags,navigation,settings,media,uploaded_images,contactInquiries,admins,users,bookmarks,subscribers,newsletterSignups,sponsors,comments,activeSessions,pageVisits,seo_reports --dry-run --batch-size=25 --report-file=.supabase-migration-report.json
```

Expected source count is 1,654. The live phase-1 copy has now completed through the connected Supabase database tool, with 1,654/1,654 destination rows verified. The repository CLI was not used for that copy. Use this dry-run command only when validating the CLI/mapping itself; do not assume it has run. The live Supabase schema alignment was checked against all 18 public tables on 2026-12-28 and the mapping flag is now marked verified.

Phase-1 import is already complete. Do not re-run this live command unless a destination reconciliation identifies missing rows. It is idempotent and may be used to repair a verified shortfall only when the secure runtime bindings are present:

```bash
npm run migrate:supabase -- --source-file=.firestore-export-reviewed.json --collections=categories,tags,navigation,settings,media,uploaded_images,contactInquiries,admins,users,bookmarks,subscribers,newsletterSignups,sponsors,comments,activeSessions,pageVisits,seo_reports --execute --schema-verified --resume --batch-size=25 --report-file=.supabase-migration-report.json
```

Do not migrate `posts` in phase 1. Do not run the Firebase Storage migration until the separate bucket inventory and object-reference audit are complete. Do not set `ENABLE_SUPABASE_PARALLEL=true` in production until the CMS write path no longer writes new/edited articles to Firestore and the public SSR/sitemap reads support the deliberate Firestore + Supabase merge.

