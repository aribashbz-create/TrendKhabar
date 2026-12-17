# Cloudflare Pages deployment

Use a Cloudflare Pages project with the repository root as the project directory, `dist` as the build output directory, and this build command:

```sh
npm install --legacy-peer-deps && npm run build
```

The build emits `dist/_routes.json`; Pages Functions in `functions/` provide sitemap, robots, LLMs, route metadata, 404 status, and API behavior. `wrangler.toml` enables the Node.js compatibility layer required by the Firebase ID token verifier.

Set these values under **Pages → Settings → Variables and Secrets** for production and preview environments:

- `APP_URL`: the actual HTTPS Pages URL assigned to the project (for example, `https://<project>.pages.dev`). Leave it unset until Cloudflare assigns the project URL. Set it to the purchased custom origin only after that domain is configured.
- `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `SESSION_SECRET`: secrets for the optional environment credential login. Use a long random session secret. Firebase Authentication admin sign-in remains available; configure the deployed Pages hostname in Firebase Authentication's authorized domains.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: a server-only Firebase service-account JSON secret. It is required to mint a short-lived Firebase custom token for the Cloudflare username/password login so Firestore rules can authorize those writes. Never place this value in a frontend variable or a committed `.env` file.

The custom-token flow uses the `cloudflare_admin` and `cloudflare_admin_exp` claims. Deploy the repository's `firestore.rules` to the configured Firebase project before enabling this login; the rules accept only a live, signed Cloudflare admin claim and retain the existing Google administrator checks.

The Firebase service account is required only for the server-side custom-token signing flow used by Cloudflare username/password login. Keep `FIREBASE_SERVICE_ACCOUNT_JSON` as a Cloudflare Pages secret (not a `VITE_` variable and never in committed files). The public Firebase client configuration in `firebase-applet-config.json` remains safe for browser use. Deploy `firestore.rules` to the exact Firebase project configured by that public client config before enabling Cloudflare credential login.
