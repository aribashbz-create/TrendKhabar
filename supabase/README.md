# TrendKhabar Supabase parallel migration

## Current rollout mode

Supabase is being prepared as a parallel database. Firebase Firestore remains the production source of truth. Do not remove Firebase SDKs, alter Firebase Authentication or Storage, change Cloudflare production bindings, or route live traffic to Supabase until the cutover checklist is completed.

Project ref: `nkmoxmdvkfrfqiyaeukq`  
Project URL: `https://nkmoxmdvkfrfqiyaeukq.supabase.co`  
Region: `eu-west-1`  
Database: PostgreSQL 17

## Schema

`migrations/20261224074508_trendkhabar_parallel_firestore_schema.sql` creates a typed mirror for the Firestore collections described by `firebase-blueprint.json`:

- Editorial: posts, categories, tags, navigation, site_settings, sponsors, comments
- Media: media_assets, uploaded_images (metadata and existing base64 payload)
- Accounts: admin_profiles, user_profiles, user_bookmarks, newsletter_subscribers
- Submissions and reporting: contact_inquiries, newsletter_signups, active_sessions, page_visits, seo_reports

Document IDs are retained as text keys. Millisecond fields remain bigint. Existing Firebase Storage URLs are stored as-is; image files in Firebase Storage are not copied by this schema migration.

## Security posture

All mirror tables have RLS enabled. No policies or table grants are provided to `anon` or `authenticated` at this stage. The Supabase secret key must remain server-only and must never use a `VITE_` prefix or be committed to Git. Backend access must verify the existing Firebase ID token and enforce the same admin UID/email checks used by TrendKhabar before using a privileged Supabase client.

The current app continues to use Firebase. This migration does not modify production behavior.

## Environment variables (configure only when application integration is implemented)

Set server-side values in Cloudflare Pages/Functions secrets, not in browser code:

- `SUPABASE_URL=https://nkmoxmdvkfrfqiyaeukq.supabase.co`
- `SUPABASE_SECRET_KEY=<store as a Cloudflare secret; do not commit>`

A publishable key is not sufficient for privileged server writes. Do not place the secret key in source files, GitHub Actions logs, client bundles, or chat.

## Data migration gate

Do not mark data migration complete until a full Firestore export has been obtained and imported. The existing Firestore read-quota incident may prevent a REST-based export until quota access is restored. Use a verified Firestore export or controlled exporter with access to every required collection, then import in batches with upsert keyed by the original document IDs.

Required reconciliation after import:
1. Compare per-collection Firestore document counts with Supabase row counts.
2. Compare article counts by status (draft, published, scheduled).
3. Verify slugs, publication timestamps, SEO fields, categories, tags, settings, sponsor records, comments, bookmarks, and admin records.
4. Verify media URL references and uploaded-image payload checksums.
5. Run read-only verification queries and test authorization before enabling any application reads/writes.

## Production cutover gate

Do not switch application traffic until:
- the full data export/import and reconciliation pass;
- Firebase Authentication tokens are securely accepted by the server-side Supabase access layer;
- RLS and server authorization tests pass;
- public SSR, article routes, feeds, sitemaps, admin publishing, comments, bookmarks, newsletter, media delivery, analytics and scheduled tasks are verified on a preview;
- a rollback path to Firestore has been tested.

The migration branch is intentionally separate from `main`. Review and merge only after CI and preview testing.
