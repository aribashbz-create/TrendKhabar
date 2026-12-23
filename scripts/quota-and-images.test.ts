/**
 * Unit tests for Firestore quota cooldowns, /api/media LRU caching & deduplication,
 * pagination guardrails, and safe image URL/fallback rendering logic.
 *
 * Uses mocked fetch only — zero live Firestore reads or writes.
 * Run with: npx tsx scripts/quota-and-images.test.ts
 */
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FirestoreQuotaError,
  clearUploadedImageCacheForTesting,
  fetchUploadedImageDoc,
  getPublicSiteSettingsCached,
  getSeoQuotaRetryAfterSeconds,
  invalidateSeoSnapshotCache,
  resetSeoSnapshotStateForTesting,
} from '../server/seoService.ts';
import {
  consumePendingOAuthState,
  createPendingOAuthState,
} from '../server/oauthHelpers.ts';
import { EditorialImage } from '../src/components/EditorialImage.tsx';
import {
  resetChunkRecoveryForTesting,
  stripChunkReloadParam,
  tryReloadForChunkError,
} from '../src/lib/chunkRecovery.ts';
import { normalizeAssetUrl } from '../src/lib/sharedUtils.ts';

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    clearUploadedImageCacheForTesting();
    resetSeoSnapshotStateForTesting();
    resetChunkRecoveryForTesting();
    await fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error('  ', err instanceof Error ? err.stack || err.message : err);
  }
}

async function main() {
  const origFetch = globalThis.fetch;
  try {
    await runTest('fetchUploadedImageDoc caches valid responses and deduplicates concurrent requests', async () => {
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return new Response(
          JSON.stringify({
            fields: {
              mimeType: { stringValue: 'image/webp' },
              dataBase64: { stringValue: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const [a, b, c] = await Promise.all([
        fetchUploadedImageDoc('img-test-cache-1'),
        fetchUploadedImageDoc('img-test-cache-1'),
        fetchUploadedImageDoc('img-test-cache-1'),
      ]);
      assert.equal(fetchCalls, 1, 'Concurrent requests must deduplicate to 1 Firestore read');
      assert.equal(a?.mimeType, 'image/webp');
      assert.equal(b?.dataBase64, a?.dataBase64);
      assert.equal(c?.dataBase64, a?.dataBase64);

      const d = await fetchUploadedImageDoc('img-test-cache-1');
      assert.equal(fetchCalls, 1, 'Cached repeat request must make 0 additional Firestore reads');
      assert.equal(d?.mimeType, 'image/webp');
    });

    await runTest('fetchUploadedImageDoc enters daily quota cooldown on 429 and does not retry repeatedly', async () => {
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return new Response(
          JSON.stringify({
            error: {
              status: 'RESOURCE_EXHAUSTED',
              message: "Quota exceeded for quota metric 'Free daily read units per project (free tier.)'.",
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      };

      await assert.rejects(
        () => fetchUploadedImageDoc('img-quota-test-1'),
        (err: unknown) => err instanceof FirestoreQuotaError,
      );
      assert.equal(fetchCalls, 1);
      assert.ok(getSeoQuotaRetryAfterSeconds() >= 3600, 'Daily quota cooldown should last at least 1 hour');

      // Invalidate snapshot cache and ensure cooldown is still respected without extra Firestore fetches
      invalidateSeoSnapshotCache();
      await assert.rejects(
        () => fetchUploadedImageDoc('img-quota-test-2'),
        (err: unknown) => err instanceof FirestoreQuotaError,
      );
      assert.equal(fetchCalls, 1, 'Cooldown must prevent further Firestore reads after 429');
    });

    await runTest('OAuth pending state enforces single-use CSRF nonce matching', () => {
      const { state, nonce } = createPendingOAuthState('pkce-verifier-123');
      assert.equal(consumePendingOAuthState(state, 'wrong-nonce'), null);
      // Consumed on first lookup — replay must fail
      assert.equal(consumePendingOAuthState(state, nonce), null);

      const second = createPendingOAuthState('pkce-verifier-456');
      const consumed = consumePendingOAuthState(second.state, second.nonce);
      assert.deepEqual(consumed, { codeVerifier: 'pkce-verifier-456' });
      assert.equal(consumePendingOAuthState(second.state, second.nonce), null);
    });

    await runTest('EditorialImage preserves valid Storage URLs and renders safe fallback when missing', () => {
      const storageUrl = 'https://firebasestorage.googleapis.com/v0/b/example/o/article-images%2Fphoto.jpg?alt=media';
      assert.equal(normalizeAssetUrl(storageUrl), storageUrl);
      assert.equal(normalizeAssetUrl('/api/media/img-123'), '/api/media/img-123');
      assert.equal(normalizeAssetUrl(''), '');

      const validHtml = renderToStaticMarkup(
        createElement(EditorialImage, {
          src: storageUrl,
          alt: 'Valid news photo',
          width: 80,
          height: 64,
          compact: true,
        }),
      );
      assert.ok(validHtml.includes(storageUrl.replace(/&/g, '&amp;')));
      assert.ok(validHtml.includes('referrerPolicy="no-referrer"') || validHtml.includes('referrerpolicy="no-referrer"'));

      const missingHtml = renderToStaticMarkup(
        createElement(EditorialImage, {
          src: '',
          alt: 'Fallback headline',
          width: 80,
          height: 64,
          compact: true,
        }),
      );
      assert.equal(missingHtml.includes('<img'), false);
      assert.ok(missingHtml.includes('Fallback headline'));
    });

    await runTest('fetchUploadedImageDoc rejects malformed IDs without calling Firestore', async () => {
      let called = false;
      globalThis.fetch = async () => {
        called = true;
        return new Response('', { status: 404 });
      };
      assert.equal(await fetchUploadedImageDoc('../secret'), null);
      assert.equal(await fetchUploadedImageDoc('BAD_ID!'), null);
      assert.equal(called, false);
    });

    await runTest('fetchUploadedImageDoc negative-caches 404 responses to avoid repeated Firestore reads', async () => {
      let fetchCalls = 0;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return new Response('', { status: 404 });
      };
      assert.equal(await fetchUploadedImageDoc('missing-media-id-1'), null);
      assert.equal(await fetchUploadedImageDoc('missing-media-id-1'), null);
      assert.equal(await fetchUploadedImageDoc('missing-media-id-1'), null);
      assert.equal(fetchCalls, 1, 'Repeated requests for a 404 media ID must hit negative cache');
    });

    await runTest('getPublicSiteSettingsCached reads only settings/site and caches repeat calls', async () => {
      const requestedUrls: string[] = [];
      globalThis.fetch = async (input) => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            fields: {
              siteName: { stringValue: 'Trend Khabar' },
              ga4MeasurementId: { stringValue: 'G-TEST1234' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };

      const first = await getPublicSiteSettingsCached();
      const second = await getPublicSiteSettingsCached();
      assert.equal(first?.ga4MeasurementId, 'G-TEST1234');
      assert.equal(second?.siteName, 'Trend Khabar');
      assert.equal(requestedUrls.length, 1, 'Second settings lookup must hit cache');
      assert.ok(requestedUrls[0].includes('/documents/settings/site'), 'Must read only settings/site');
      assert.equal(requestedUrls[0].includes(':runQuery'), false, 'Must never scan posts collection');
    });

    await runTest('chunkRecovery prevents reload loops even when sessionStorage throws and URL param is stripped', () => {
      const origWindow = (globalThis as { window?: unknown }).window;
      let replaceCalls = 0;
      let replacedUrl = 'https://www.trendkhabar.com/latest?_tk_reload=1700000000';
      const fakeWindow = {
        location: {
          get href() {
            return replacedUrl;
          },
          replace(next: string) {
            replaceCalls += 1;
            replacedUrl = next;
          },
          reload() {
            replaceCalls += 1;
          },
        },
        history: {
          state: null,
          replaceState(_state: unknown, _title: string, cleaned: string) {
            replacedUrl = `https://www.trendkhabar.com${cleaned}`;
          },
        },
        get sessionStorage() {
          throw new Error('SecurityError: sessionStorage blocked');
        },
      };
      (globalThis as { window?: unknown }).window = fakeWindow;
      try {
        // Case 1: Page loaded after a chunk reload (_tk_reload present and stripped in main.tsx)
        stripChunkReloadParam();
        assert.equal(replacedUrl, 'https://www.trendkhabar.com/latest');
        assert.equal(tryReloadForChunkError(), false, 'Must not reload again after stripping _tk_reload');
        assert.equal(replaceCalls, 0);

        // Case 2: Fresh load without _tk_reload allows at most 1 automatic reload even when storage throws
        resetChunkRecoveryForTesting();
        replacedUrl = 'https://www.trendkhabar.com/latest';
        assert.equal(tryReloadForChunkError(), true);
        assert.equal(tryReloadForChunkError(), false, 'Second chunk error must not trigger another reload');
        assert.equal(replaceCalls, 1);
      } finally {
        if (origWindow === undefined) {
          delete (globalThis as { window?: unknown }).window;
        } else {
          (globalThis as { window?: unknown }).window = origWindow;
        }
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    clearUploadedImageCacheForTesting();
    resetSeoSnapshotStateForTesting();
    resetChunkRecoveryForTesting();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
