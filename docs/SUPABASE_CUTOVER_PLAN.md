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

## Current blockers verified on 2026-12-28

- Supabase project schema exists (18 public tables); all 18 were empty at last inspection.
- RLS is enabled on all 18 tables. A restrictive deny-by-default policy is now installed for anon/authenticated roles on every table; verified Firebase-authenticated server routes must use server-side Supabase credentials.
- The repo contains a Firestore -> Supabase migration utility and Firebase Storage migration utility, but the reviewed export file was not found in the conversation or Library files.
- No Supabase Edge Functions are deployed. Cloudflare cron and Google OAuth/GSC automation require authorized runtime bindings before they can run against production.
- No Firestore or Storage data has been claimed as migrated. Source Firebase data must remain untouched until reconciliation is complete.