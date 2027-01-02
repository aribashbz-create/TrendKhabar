# Cloudflare Pages deployment

Use a Cloudflare Pages project with the repository root as the project directory, `dist` as the build output directory, and this build command:

```sh
bun install --frozen-lockfile && bun run build
```

The build emits `dist/_routes.json`; Pages Functions in `functions/` provide sitemap, robots, LLMs, route metadata, 404 status, and API behavior. `wrangler.toml` enables the Node.js compatibility layer required by the Firebase ID token verifier. The frozen Bun lockfile is the source of truth for dependency installation.

## Security headers

The repository sends a Content-Security-Policy in **Report-Only** mode first. Open the browser DevTools Console on the homepage, an article page, and the admin sign-in flow; review all `[Report Only]` CSP violations, then add only the legitimate host origins required by features that are actually used.

After the report-only policy is clean, switch enforcement in both `public/_headers` and `functions/[[path]].ts` by renaming `Content-Security-Policy-Report-Only` to `Content-Security-Policy`. Keep the two policies synchronized. The current policy includes `'unsafe-inline'` for scripts to preserve the existing inline GTM bootstrap; replacing it with a nonce or hash is a separate hardening step before expecting a strict CSP. The `/admin*` response also sends `X-Frame-Options: DENY`.

## Canonical host & apex domain DNS

The production Pages Function redirects `https://trendkhabar.com/*` to `https://www.trendkhabar.com/*` (308) and emits canonical URLs on the `www` host. Do not configure conflicting apex redirects or alternate canonical hosts in Cloudflare.

Both `www.trendkhabar.com` and `trendkhabar.com` (apex) **must** be added under **Cloudflare Pages → Custom domains** so Cloudflare provisions edge SSL and routes apex requests to Pages Functions. Never leave an old registrar/Namecheap URL-Forwarding A record on `@` (`trendkhabar.com`): registrar URL forwarders only listen on port 80 (`http://`) and drop port 443 (`https://`), which causes Cloudflare to return **HTTP 522 (5xx)** to Googlebot and HTTPS visitors.

The Express development server may use `APP_URL`; production Pages SEO URLs are fixed to the canonical `www` origin.

## Production variables & secrets

Set these under **Pages → Settings → Variables and Secrets** for the Cloudflare Pages project:

### Recommended: Google OAuth 2.0 (GA4 & Search Console)

- `GOOGLE_OAUTH_CLIENT_ID`: OAuth 2.0 Client ID from Google Cloud Console (Secret).
- `GOOGLE_OAUTH_CLIENT_SECRET`: OAuth 2.0 Client Secret (Secret).
- `GOOGLE_OAUTH_REFRESH_TOKEN`: Offline refresh token scoped only to `https://www.googleapis.com/auth/analytics.readonly` and `https://www.googleapis.com/auth/webmasters` (Secret).

Generate the offline refresh token locally without exposing credentials:

```sh
GOOGLE_OAUTH_CLIENT_ID="..." GOOGLE_OAUTH_CLIENT_SECRET="..." npx tsx scripts/google-oauth-setup.ts
```

This writes `.google-oauth-credentials.local.json` (Git-ignored, mode `0600`). Upload the three values to Cloudflare Pages Production Secrets, then delete the local file.

**Google Cloud OAuth prerequisites & consent screen notes:**
- Enable **Google Analytics Data API** and **Google Search Console API** in the OAuth client's Google Cloud project.
- Configure the OAuth consent screen publishing status to **In production** before issuing the final refresh token: refresh tokens for **External** apps in **Testing** mode expire after 7 days.
- Add the authorized redirect URIs required for your setup:
  - Local setup script: `http://127.0.0.1:53682/oauth2callback`
  - Production callback (if initiating server-side callback flow): `https://www.trendkhabar.com/auth/callback`
- Ensure the authorizing Google account has **Viewer** access in GA4 (`GA4_PROPERTY_ID`) and **Full** user access in Google Search Console (`GSC_SITE_URL`).

### Legacy fallback (optional)

- `GOOGLE_SERVICE_ACCOUNT_JSON`: Kept for backward compatibility if OAuth 2.0 variables are not set, and for unattended cron Firestore writes (`seo_reports/*` via `DATASTORE_SCOPE`) when no verified Firebase admin ID token is present.

### Shared runtime settings

- `GA4_PROPERTY_ID`: Numeric Google Analytics 4 Property ID (e.g. `123456789`).
- `GA4_MEASUREMENT_ID`: GA4 Measurement ID (e.g. `G-RL62MVDJCM`). Only injected if not already loaded via GTM.
- `GSC_SITE_URL`: Exact Google Search Console property ID (e.g. `sc-domain:trendkhabar.com`).
- `CRON_SECRET`: High-entropy shared secret for automated daily SEO syncs (`/api/cron/seo-sync`).
- `APP_URL`: Canonical production origin (`https://www.trendkhabar.com`).

These variables must be configured in the Cloudflare **Production** environment and a new production deployment created after saving them.

### Admin Panel Login (`/admin/login`)

Admin Panel authentication is completely separate from normal user Supabase Google OAuth login. Configure these encrypted **Secret** values under **Cloudflare Dashboard → Workers & Pages → TrendKhabar → Settings → Variables and Secrets → Production**:

- `ADMIN_USERNAME`: Administrator login username (Secret).
- `ADMIN_PASSWORD`: Strong administrator login password (Secret).
- `ADMIN_SESSION_SECRET`: High-entropy random secret (at least 16 characters; 32+ random bytes / 64 hex chars recommended) used to sign the `tk_admin_session` HMAC-SHA256 HttpOnly cookie (Secret). If `SESSION_SECRET` is already configured and suitable (16+ characters), it is reused as a fallback when `ADMIN_SESSION_SECRET` is not set.

Never place real credentials in source code, `VITE_*` variables, or `wrangler.toml`. If these secrets are missing in Production, admin login and protected `/api/admin/*` endpoints fail closed with HTTP `503`. Redeploy Production after saving or rotating these secrets.

## Supabase Google sign-in

Configure Google sign-in in **Supabase → Authentication → Sign In / Providers → Google** using the Web OAuth Client ID and Client Secret. Keep the Client Secret in Supabase only; it is not a Vite variable or a Cloudflare Pages secret. In the matching Google Cloud OAuth client, add these authorized JavaScript origins:

- `https://trendkhabar.com`
- `https://www.trendkhabar.com`

Set its authorized redirect URI to the Supabase project's provider callback, `https://nkmoxmdvkfrfqiyaeukq.supabase.co/auth/v1/callback`. This is distinct from the app's callback route.

In **Supabase → Authentication → URL Configuration**, use `https://www.trendkhabar.com` as the Site URL and allow both app callback URLs:

- `https://trendkhabar.com/auth/supabase-callback`
- `https://www.trendkhabar.com/auth/supabase-callback`

The app canonicalizes the apex host to `www`; the two callback entries also cover direct provider redirects to either configured host. Do not use `/auth/callback` for user sign-in; that route is reserved for Google Analytics and Search Console integrations. Production Pages must have `SUPABASE_URL` and `SUPABASE_ANON_KEY` configured (or their `VITE_` equivalents); the service-role key and admin allowlist remain server-only. The application accepts verified Google users for normal contributor sign-in and checks admin authorization separately.

## Automated Daily SEO Cron Trigger Worker

Because Cloudflare Pages does not run `[triggers] crons` directly, a companion Cloudflare Worker is provided in `workers/seo-cron-worker.ts` with config `wrangler.cron.toml`. It executes daily at `03:00 UTC` and calls `POST https://www.trendkhabar.com/api/cron/seo-sync` with `Authorization: Bearer $CRON_SECRET`.

To deploy the cron worker via Wrangler:
```sh
npx wrangler deploy --config wrangler.cron.toml
npx wrangler secret put CRON_SECRET --config wrangler.cron.toml
```

## Deploy verification

After deploying, check:

- `https://www.trendkhabar.com/robots.txt` returns 200 without depending on Firestore.
- `https://www.trendkhabar.com/sitemap.xml` and `/news-sitemap.xml` return valid XML.
- `https://www.trendkhabar.com/api/auth/status` reports `envConfigured: true` only after all three Production secrets are configured.
- The apex host redirects to the www host.
- `/admin` remains noindex and is excluded in robots.txt.

The GitHub Actions workflow runs the repository typecheck, ESLint, and Vite production build on pull requests. Cloudflare deployment remains a separate production action.
