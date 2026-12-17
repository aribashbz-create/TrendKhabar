# Cloudflare Pages deployment

Use a Cloudflare Pages project with the repository root as the project directory, `dist` as the build output directory, and this build command:

```sh
npm install --legacy-peer-deps && npm run build
```

The build emits `dist/_routes.json`; Pages Functions in `functions/` provide sitemap, robots, LLMs, route metadata, 404 status, and API behavior. `wrangler.toml` enables the Node.js compatibility layer required by the Firebase ID token verifier.

## Canonical host & apex domain DNS

The production Pages Function redirects `https://trendkhabar.com/*` to `https://www.trendkhabar.com/*` (308) and emits canonical URLs on the `www` host. Do not configure conflicting apex redirects or alternate canonical hosts in Cloudflare.

Both `www.trendkhabar.com` and `trendkhabar.com` (apex) **must** be added under **Cloudflare Pages → Custom domains** so Cloudflare provisions edge SSL and routes apex requests to Pages Functions. Never leave an old registrar/Namecheap URL-Forwarding A record on `@` (`trendkhabar.com`): registrar URL forwarders only listen on port 80 (`http://`) and drop port 443 (`https://`), which causes Cloudflare to return **HTTP 522 (5xx)** to Googlebot and HTTPS visitors.

The Express development server may use `APP_URL`; production Pages SEO URLs are fixed to the canonical `www` origin.

## Production and preview variables

Set these under **Pages → Settings → Variables and Secrets** for the relevant environment:

- `ADMIN_USERNAME`: admin login username.
- `ADMIN_PASSWORD`: admin login password (Secret).
- `SESSION_SECRET`: a unique cryptographically random secret of at least 32 characters (Secret).

These variables must be configured in the Cloudflare **Production** environment and a new production deployment must be created after saving them. Google AI Studio Secrets and GitHub repository variables do not automatically become Cloudflare Pages runtime variables.

No Firebase service-account credential is required by these Functions. Firebase client configuration in `firebase-applet-config.json` is public web client configuration; Firestore and Authentication continue to enforce their Firebase rules. Configure the deployed hostname in Firebase Authentication's authorized domains.

## Authentication rate limiting

The application validates same-origin requests, bounds login request bodies, compares credentials without early string exits, and uses an HttpOnly session cookie. These controls are not a substitute for a persistent rate limiter. Configure a Cloudflare WAF rate-limiting rule for `POST /api/auth/login` (for example, a conservative per-IP threshold with a temporary block) and review logs for abuse. Do not implement an isolate-memory counter as if it were durable; Pages isolates can be recreated.

## Scheduled publishing

The CMS stores scheduled status and scheduled timestamps, but this Pages project currently has no scheduled worker/cron publisher. A scheduled article does not automatically become public at its scheduled time. Publish it manually, or add a separately deployed scheduled Worker with an authenticated Firestore publishing path before relying on automation.

## Deploy verification

After deploying, check:

- `https://www.trendkhabar.com/robots.txt` returns 200 without depending on Firestore.
- `https://www.trendkhabar.com/sitemap.xml` and `/news-sitemap.xml` return valid XML.
- `https://www.trendkhabar.com/api/auth/status` reports `envConfigured: true` only after all three Production secrets are configured.
- The apex host redirects to the www host.
- `/admin` remains noindex and is excluded in robots.txt.

The GitHub Actions workflow runs the repository typecheck, ESLint, and Vite production build on pull requests. Cloudflare deployment remains a separate production action.
