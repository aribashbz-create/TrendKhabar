# Trend Khabar media storage setup

The Admin Panel supports image sources from Google Drive, a local device, and a direct image URL. Local uploads are stored in Firebase Cloud Storage and are publicly readable because they are used in public blog pages.

## Deploy Storage security rules

From the repository root, with the Firebase CLI authenticated to the Trend Khabar Firebase project:

```bash
firebase deploy --only storage --project focused-theorem-b6t0w
```

The repository's `firebase.json` points Storage to `storage.rules`. Only the two verified publisher accounts already allowlisted by the application can upload or delete files. Uploads are limited to JPG, PNG, WebP, and GIF files up to 8 MB. Public read is limited to the `article-images` path.

The Cloudflare Pages deployment does not deploy Firebase Storage rules. This Firebase rules deployment is separate from the website build.

## Google Drive Picker project setup

In Google Cloud Console for Firebase project `focused-theorem-b6t0w`:

1. Enable **Google Picker API** and **Google Drive API**.
2. Confirm the Firebase browser API key is allowed to call Google Picker API.
3. Restrict that browser key by HTTP referrer to the production site and preview hosts used for testing:
   - `https://www.trendkhabar.com/*`
   - `https://*.trendkhabar.pages.dev/*`
4. In the OAuth client used by Firebase Authentication, ensure the production origin is listed under Authorized JavaScript origins:
   - `https://www.trendkhabar.com`

The Picker builder supplies the browser API key and Firebase Cloud project number and uses the existing `drive.file` OAuth scope.

## After setup

1. Deploy the latest Cloudflare Pages Production build from `main`.
2. Deploy Firebase Storage rules using the command above.
3. In Admin → Posts / News → New Article, test each source:
   - Google Drive: select a photo and confirm the public-reader permission.
   - Upload from device: upload a JPG/PNG/WebP/GIF no larger than 8 MB.
   - Image URL: paste a direct image URL.
4. Save a draft and reopen it to confirm the cover image persists.
