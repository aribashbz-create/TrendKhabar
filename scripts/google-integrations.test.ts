/**
 * Integration tests for TrendKhabar Google Analytics 4, Search Console,
 * service-account validation, OAuth JWT signing, and Cloudflare env bindings.
 *
 * Uses ephemeral WebCrypto RSA keys generated at runtime — zero real secrets.
 * Run with: npx tsx scripts/google-integrations.test.ts
 */
import assert from 'node:assert/strict';
import {
  GOOGLE_OAUTH_SCOPES,
  buildGoogleOAuthAuthorizationUrl,
  checkGoogleConnectionsHealth,
  clearGoogleTokenCacheForTesting,
  exchangeGoogleOAuthCode,
  fetchGa4RealtimeSnapshot,
  fetchGa4TrafficSnapshot,
  fetchGscSearchAnalyticsSnapshot,
  fetchGscSitemapsStatus,
  generateOAuthStateToken,
  generatePkcePair,
  getEnvPresenceDiagnostics,
  getGoogleOAuthRefreshAccessToken,
  inspectRecentArticlesInGsc,
  isValidGa4PropertyId,
  loadCachedSeoReport,
  parseServiceAccountJson,
  resolveGoogleEnvConfig,
  resolveRuntimeEnvMap,
  submitSitemapsToGsc,
  validateAndImportServiceAccountKey,
} from '../server/googleAnalyticsGsc.ts';
import { resetSeoSnapshotStateForTesting } from '../server/seoService.ts';
import { onRequest } from '../functions/[[path]].ts';
import firebaseConfig from '../firebase-applet-config.json';
import { classifyGscSubmissionFailure } from '../src/lib/indexingClient.ts';

function arrayBufferToPem(buf: ArrayBuffer, label: string): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

async function generateEphemeralServiceAccountJson(options?: {
  escapedNewlines?: boolean;
  projectId?: string;
  clientEmail?: string;
}): Promise<{ json: string; email: string; projectId: string; rawPem: string }> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const rawPem = arrayBufferToPem(pkcs8, 'PRIVATE KEY');
  const email = options?.clientEmail ?? 'tk-audit-test@demo-project.iam.gserviceaccount.com';
  const projectId = options?.projectId ?? 'demo-trendkhabar-project';
  const privateKeyField = options?.escapedNewlines ? rawPem.replace(/\n/g, '\\n') : rawPem;
  const json = JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: email,
    private_key: privateKeyField,
  });
  return { json, email, projectId, rawPem };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    clearGoogleTokenCacheForTesting();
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
  const saFixture = await generateEphemeralServiceAccountJson({ escapedNewlines: true });
  const saCrlfFixture = await generateEphemeralServiceAccountJson();
  const sentinelCronSecret = 'super-secret-cron-value-do-not-leak';
  const sentinelAccessToken = 'ya29.mock-access-token-do-not-leak';

  const fullMockEnv = {
    GOOGLE_SERVICE_ACCOUNT_JSON: saFixture.json,
    GA4_PROPERTY_ID: '123456789',
    GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
    GSC_SITE_URL: 'sc-domain:trendkhabar.com',
    CRON_SECRET: sentinelCronSecret,
    APP_URL: 'https://www.trendkhabar.com',
  };

  try {
    // 1. Cloudflare env isolation vs process.env
    await runTest('Cloudflare env binding does NOT fall back to process.env when env object is passed', () => {
      const prevSa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
      const prevProp = process.env.GA4_PROPERTY_ID;
      const prevCron = process.env.CRON_SECRET;
      try {
        process.env.GOOGLE_SERVICE_ACCOUNT_JSON = saFixture.json;
        process.env.GA4_PROPERTY_ID = '999888777';
        process.env.CRON_SECRET = sentinelCronSecret;

        const emptyCloudflareEnv = {};
        const diag = getEnvPresenceDiagnostics(emptyCloudflareEnv);
        assert.deepEqual(diag, {
          GOOGLE_OAUTH_CLIENT_ID: false,
          GOOGLE_OAUTH_CLIENT_SECRET: false,
          GOOGLE_OAUTH_REFRESH_TOKEN: false,
          GOOGLE_SERVICE_ACCOUNT_JSON: false,
          GA4_PROPERTY_ID: false,
          GA4_MEASUREMENT_ID: false,
          GSC_SITE_URL: false,
          CRON_SECRET: false,
          APP_URL: false,
        });

        const cfg = resolveGoogleEnvConfig(emptyCloudflareEnv);
        assert.equal(cfg.serviceAccountRaw, '');
        assert.equal(cfg.ga4PropertyId, '');
        assert.equal(cfg.cronSecret, '');
        assert.equal(cfg.gscSiteUrlSource, 'default');
      } finally {
        if (prevSa === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
        else process.env.GOOGLE_SERVICE_ACCOUNT_JSON = prevSa;
        if (prevProp === undefined) delete process.env.GA4_PROPERTY_ID;
        else process.env.GA4_PROPERTY_ID = prevProp;
        if (prevCron === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = prevCron;
      }
    });

    // 2. Missing secrets & safe diagnostics
    await runTest('Missing secrets return unconfigured and never expose secret values', async () => {
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        throw new Error(`Unexpected fetch in missing-secrets test: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth({});
      assert.equal(health.serviceAccountConfigured, false);
      assert.equal(health.serviceAccountValid, false);
      assert.equal(health.ga4Status, 'unconfigured');
      assert.equal(health.gscStatus, 'unconfigured');
      assert.equal(health.cronSecretConfigured, false);
      assert.equal(health.appUrlConfigured, false);
      assert.equal(health.envDiagnostics?.GOOGLE_SERVICE_ACCOUNT_JSON, false);

      const rt = await fetchGa4RealtimeSnapshot({});
      assert.equal(rt.status, 'unconfigured');
      const tr = await fetchGa4TrafficSnapshot({});
      assert.equal(tr.status, 'unconfigured');
      const sc = await fetchGscSearchAnalyticsSnapshot({});
      assert.equal(sc.status, 'unconfigured');
    });

    // 3. Service account JSON validation edge cases
    await runTest('parseServiceAccountJson rejects malformed JSON, missing fields, and bad base64', async () => {
      assert.throws(() => parseServiceAccountJson(''), /not configured/i);
      assert.throws(() => parseServiceAccountJson('{bad json'), /not valid JSON/i);
      assert.throws(() => parseServiceAccountJson('[]'), /JSON object/i);
      assert.throws(
        () => parseServiceAccountJson(JSON.stringify({ project_id: 'p', private_key: 'x' })),
        /client_email/i,
      );
      assert.throws(
        () => parseServiceAccountJson(JSON.stringify({ client_email: 'a@b.com', private_key: 'x' })),
        /project_id/i,
      );
      assert.throws(
        () =>
          parseServiceAccountJson(
            JSON.stringify({
              client_email: 'a@b.com',
              project_id: 'p',
              private_key: 'not-a-pem',
            }),
          ),
        /private_key/i,
      );
      assert.throws(
        () =>
          parseServiceAccountJson(
            JSON.stringify({
              client_email: 'a@b.com',
              project_id: 'p',
              private_key: '-----BEGIN PRIVATE KEY-----\n%%%INVALID_BASE64%%%\n-----END PRIVATE KEY-----',
            }),
          ),
        /invalid base64/i,
      );

      // Valid base64 but corrupt PKCS#8 DER bytes fails importKey
      const badDerSa = parseServiceAccountJson(
        JSON.stringify({
          client_email: 'a@b.com',
          project_id: 'p',
          private_key: `-----BEGIN PRIVATE KEY-----\n${btoa('not-valid-pkcs8-der-bytes')}\n-----END PRIVATE KEY-----`,
        }),
      );
      await assert.rejects(() => validateAndImportServiceAccountKey(badDerSa), /PKCS#8/i);
    });

    // 4. Escaped newline & CRLF normalization + WebCrypto import
    await runTest('Private key newline normalization and WebCrypto PKCS#8 import succeed', async () => {
      const parsedEscaped = parseServiceAccountJson(saFixture.json);
      assert.equal(parsedEscaped.projectId, saFixture.projectId);
      assert.equal(parsedEscaped.clientEmail, saFixture.email);
      const cryptoKey1 = await validateAndImportServiceAccountKey(parsedEscaped);
      assert.equal(cryptoKey1.algorithm.name, 'RSASSA-PKCS1-v1_5');

      const crlfJson = JSON.stringify({
        project_id: saCrlfFixture.projectId,
        client_email: saCrlfFixture.email,
        private_key: saCrlfFixture.rawPem.replace(/\n/g, '\r\n'),
      });
      const parsedCrlf = parseServiceAccountJson(crlfJson);
      const cryptoKey2 = await validateAndImportServiceAccountKey(parsedCrlf);
      assert.equal(cryptoKey2.algorithm.name, 'RSASSA-PKCS1-v1_5');
    });

    // 5. Invalid credentials health status (not misreported as unconfigured)
    await runTest('Corrupt service account reports invalid_credentials instead of unconfigured', async () => {
      globalThis.fetch = async (input) => {
        if (String(input).includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        throw new Error(`Unexpected fetch: ${String(input)}`);
      };
      const health = await checkGoogleConnectionsHealth({
        ...fullMockEnv,
        GOOGLE_SERVICE_ACCOUNT_JSON: '{broken-json',
      });
      assert.equal(health.serviceAccountConfigured, true);
      assert.equal(health.serviceAccountValid, false);
      assert.equal(health.ga4Status, 'invalid_credentials');
      assert.equal(health.gscStatus, 'invalid_credentials');
    });

    // 6. Numeric GA4_PROPERTY_ID enforcement
    await runTest('GA4_PROPERTY_ID rejects Measurement ID and non-numeric strings', async () => {
      assert.equal(isValidGa4PropertyId('123456789'), true);
      assert.equal(isValidGa4PropertyId('G-RL62MVDJCM'), false);
      assert.equal(isValidGa4PropertyId('abc123'), false);

      globalThis.fetch = async (input) => {
        if (String(input).includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        throw new Error(`Should not call Google API with invalid GA4_PROPERTY_ID: ${String(input)}`);
      };

      const rtMeasurement = await fetchGa4RealtimeSnapshot({
        ...fullMockEnv,
        GA4_PROPERTY_ID: 'G-RL62MVDJCM',
      });
      assert.equal(rtMeasurement.status, 'error');
      assert.match(rtMeasurement.message, /Measurement ID/i);

      const trAlpha = await fetchGa4TrafficSnapshot({
        ...fullMockEnv,
        GA4_PROPERTY_ID: 'properties/not-a-number',
      });
      assert.equal(trAlpha.status, 'error');
      assert.match(trAlpha.message, /digits only/i);
    });

    // 7. Permission denied (403), disabled API, and API unavailable (503)
    await runTest('Handles 403 permission denied, disabled API, GSC siteRestrictedUser, and 404 mismatch accurately', async () => {
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) return new Response('', { status: 404 });
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse(
            { error: { message: 'User does not have sufficient permissions for this property.' } },
            403,
          );
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteRestrictedUser' }, 200);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth(fullMockEnv);
      assert.equal(health.ga4Status, 'permission_denied');
      assert.match(health.ga4Message, /Viewer/i);
      assert.equal(health.gscStatus, 'permission_denied');
      assert.equal(health.gscPermissionLevel, 'siteRestrictedUser');
      assert.match(health.gscMessage, /Full user/i);

      // Ensure no secret value leaks anywhere in the serialized health payload
      const serialized = JSON.stringify(health);
      assert.equal(serialized.includes('BEGIN PRIVATE KEY'), false);
      assert.equal(serialized.includes(sentinelAccessToken), false);
      assert.equal(serialized.includes(sentinelCronSecret), false);

      // Test disabled API detection
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse(
            { error: { message: 'Google Analytics Data API has not been used in project demo-trendkhabar-project before or it is disabled.' } },
            403,
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const disabledRt = await fetchGa4RealtimeSnapshot(fullMockEnv);
      assert.equal(disabledRt.status, 'permission_denied');
      assert.match(disabledRt.message, /not enabled/i);

      // Test 404 property URL mismatch on GSC
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes('searchconsole.googleapis.com')) {
          return makeJsonResponse({ error: { message: 'Site not found.' } }, 404);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const notFoundGsc = await fetchGscSearchAnalyticsSnapshot(fullMockEnv);
      assert.equal(notFoundGsc.status, 'error');
      assert.match(notFoundGsc.message, /not found or unverified/i);
    });

    // 8. Successful mocked GA4 Realtime, Traffic, GSC Search Analytics (CTR math!), and Health
    await runTest('Successful mocked GA4 and GSC responses return accurate metrics and CTR percentages', async () => {
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('/* G-RL62MVDJCM */', { status: 200 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes(':runRealtimeReport')) {
          const bodyStr = String(init?.body || '');
          if (bodyStr.includes('unifiedScreenName')) {
            return makeJsonResponse({
              rows: [{ dimensionValues: [{ value: 'Breaking Story' }], metricValues: [{ value: '7' }] }],
            });
          }
          if (bodyStr.includes('country')) {
            return makeJsonResponse({
              rows: [{ dimensionValues: [{ value: 'Pakistan' }], metricValues: [{ value: '5' }] }],
            });
          }
          if (bodyStr.includes('deviceCategory')) {
            return makeJsonResponse({
              rows: [{ dimensionValues: [{ value: 'mobile' }], metricValues: [{ value: '6' }] }],
            });
          }
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '9' }] }] });
        }
        if (url.includes(':batchRunReports')) {
          const bodyStr = String(init?.body || '');
          if (bodyStr.includes('pagePath')) {
            return makeJsonResponse({
              reports: [
                {
                  rows: [
                    {
                      dimensionValues: [{ value: '/post/sample' }, { value: 'Sample Post' }],
                      metricValues: [{ value: '120' }, { value: '80' }, { value: '4800' }],
                    },
                  ],
                },
                {
                  rows: [
                    {
                      dimensionValues: [{ value: 'google' }, { value: 'organic' }],
                      metricValues: [{ value: '60' }, { value: '55' }, { value: '90' }],
                    },
                  ],
                },
                {
                  rows: [
                    {
                      dimensionValues: [{ value: 'Pakistan' }, { value: 'PK' }],
                      metricValues: [{ value: '70' }, { value: '110' }],
                    },
                  ],
                },
                {
                  rows: [
                    {
                      dimensionValues: [{ value: 'mobile' }],
                      metricValues: [{ value: '65' }, { value: '100' }],
                    },
                  ],
                },
              ],
            });
          }
          return makeJsonResponse({
            reports: [
              { rows: [{ metricValues: [{ value: '20' }, { value: '15' }, { value: '18' }] }] },
              { rows: [{ metricValues: [{ value: '150' }, { value: '95' }, { value: '110' }] }] },
              { rows: [{ metricValues: [{ value: '500' }, { value: '320' }, { value: '380' }] }] },
            ],
          });
        }
        if (url.includes('searchAnalytics/query')) {
          const bodyStr = String(init?.body || '');
          if (bodyStr.includes('"date"')) {
            return makeJsonResponse({
              rows: [
                { keys: ['2026-12-20'], clicks: 30, impressions: 600, ctr: 0.05, position: 8.0 },
                { keys: ['2026-12-21'], clicks: 20, impressions: 400, ctr: 0.05, position: 12.0 },
                { keys: ['2026-12-22'], clicks: 0, impressions: 0, ctr: 0, position: 50.0 },
              ],
            });
          }
          if (bodyStr.includes('"query"')) {
            return makeJsonResponse({
              rows: [{ keys: ['trend khabar'], clicks: 25, impressions: 250, ctr: 0.1, position: 3.2 }],
            });
          }
          return makeJsonResponse({ rows: [] });
        }
        if (url.endsWith('/sitemaps')) {
          return makeJsonResponse({
            sitemap: [
              {
                path: 'https://www.trendkhabar.com/sitemap.xml',
                isPending: false,
                warnings: '0',
                errors: '0',
                contents: [{ type: 'web', submitted: '28', indexed: '12' }],
              },
            ],
          });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteFullUser' }, 200);
        }
        if (url.includes('firestore.googleapis.com')) {
          return new Response('', { status: 404 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth(fullMockEnv);
      assert.equal(health.ga4Status, 'connected');
      assert.equal(health.gscStatus, 'connected');
      assert.equal(health.gscPermissionLevel, 'siteFullUser');
      assert.equal(health.serviceAccountValid, true);
      assert.equal(health.ga4PropertyIdValid, true);
      assert.equal(health.gtmHasGa4, true);
      assert.deepEqual(health.envDiagnostics, {
        GOOGLE_OAUTH_CLIENT_ID: false,
        GOOGLE_OAUTH_CLIENT_SECRET: false,
        GOOGLE_OAUTH_REFRESH_TOKEN: false,
        GOOGLE_SERVICE_ACCOUNT_JSON: true,
        GA4_PROPERTY_ID: true,
        GA4_MEASUREMENT_ID: true,
        GSC_SITE_URL: true,
        CRON_SECRET: true,
        APP_URL: true,
      });

      const rt = await fetchGa4RealtimeSnapshot(fullMockEnv);
      assert.equal(rt.status, 'ok');
      assert.equal(rt.activeUsers, 9);
      assert.equal(rt.topPages[0].title, 'Breaking Story');
      assert.equal(rt.topCountries[0].country, 'Pakistan');

      const tr = await fetchGa4TrafficSnapshot(fullMockEnv);
      assert.equal(tr.status, 'ok');
      assert.equal(tr.periods.last28d.views, 500);
      assert.equal(tr.periods.last28d.users, 320);
      assert.equal(tr.periods.last28d.sessions, 380);
      assert.equal(tr.topArticles[0].avgEngagementSeconds, 60);

      const gsc = await fetchGscSearchAnalyticsSnapshot(fullMockEnv);
      assert.equal(gsc.status, 'ok');
      assert.equal(gsc.totals.clicks, 50);
      assert.equal(gsc.totals.impressions, 1000);
      assert.equal(gsc.totals.ctr, 5); // 5.00%, NOT 0.05 or 500!
      assert.equal(gsc.totals.position, 9.6); // (8*600 + 12*400) / 1000 = 9.6 (zero-imp day ignored!)

      const sitemaps = await fetchGscSitemapsStatus(fullMockEnv);
      assert.equal(sitemaps.status, 'ok');
      assert.equal(sitemaps.items[0].submittedCount, 28);
      assert.equal(sitemaps.items[0].indexedCount, 12);

      // Verify loadCachedSeoReport returns not_synced & syncedAtMs: 0 instead of fake ok/now
      const cached = await loadCachedSeoReport({ env: fullMockEnv });
      assert.equal(cached.syncedAtMs, 0);
      assert.equal(cached.traffic.status, 'not_synced');
      assert.equal(cached.search.status, 'not_synced');
      assert.equal(cached.indexing.status, 'not_synced');
      assert.equal(cached.sitemaps.status, 'not_synced');
    });

    // 10. Partial breakdown failure surfaces warning in GA4 & GSC messages
    await runTest('Partial breakdown failures are surfaced in status messages', async () => {
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes('searchAnalytics/query')) {
          const bodyStr = String(init?.body || '');
          if (bodyStr.includes('"date"')) {
            return makeJsonResponse({ rows: [{ keys: ['2026-12-21'], clicks: 5, impressions: 100, ctr: 0.05, position: 7 }] });
          }
          return makeJsonResponse({ error: { message: 'backendError' } }, 500);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const gsc = await fetchGscSearchAnalyticsSnapshot(fullMockEnv);
      assert.equal(gsc.status, 'ok');
      assert.match(gsc.message, /unavailable breakdowns/i);
    });

    // 11. submitSitemapsToGsc + classifyGscSubmissionFailure error classifications
    await runTest('submitSitemapsToGsc and classifyGscSubmissionFailure distinguish 401, 403, 404, 429, 5xx, network, and OAuth outages', async () => {
      const origin = 'https://www.trendkhabar.com';

      const unconfigured = await submitSitemapsToGsc(origin, 'test-unconfigured', {});
      assert.equal(unconfigured.sitemaps.every((s) => !s.ok && s.statusCode === 0 && s.retryable === false), true);
      assert.equal(classifyGscSubmissionFailure(unconfigured).gscStatus, 'unconfigured');

      const invalidSa = await submitSitemapsToGsc(origin, 'test-bad-sa', {
        ...fullMockEnv,
        GOOGLE_SERVICE_ACCOUNT_JSON: '{invalid-json',
      });
      assert.equal(invalidSa.sitemaps.every((s) => !s.ok && s.statusCode === 0 && s.retryable === false), true);
      assert.equal(classifyGscSubmissionFailure(invalidSa).gscStatus, 'auth_error');

      const statusCases: Array<{
        label: string;
        httpStatus?: number;
        throwNetwork?: boolean;
        oauthStatus?: number;
        expectedStatusCode: number;
        expectedRetryable: boolean;
        expectedOutcome: ReturnType<typeof classifyGscSubmissionFailure>['gscStatus'];
      }> = [
        { label: '401', httpStatus: 401, expectedStatusCode: 401, expectedRetryable: false, expectedOutcome: 'auth_error' },
        { label: '403', httpStatus: 403, expectedStatusCode: 403, expectedRetryable: false, expectedOutcome: 'auth_error' },
        { label: '404', httpStatus: 404, expectedStatusCode: 404, expectedRetryable: false, expectedOutcome: 'error' },
        { label: '429', httpStatus: 429, expectedStatusCode: 429, expectedRetryable: true, expectedOutcome: 'rate_limited' },
        { label: '503', httpStatus: 503, expectedStatusCode: 503, expectedRetryable: true, expectedOutcome: 'api_unavailable' },
        { label: 'network', throwNetwork: true, expectedStatusCode: 0, expectedRetryable: true, expectedOutcome: 'api_unavailable' },
        { label: 'oauth-503', oauthStatus: 503, expectedStatusCode: 503, expectedRetryable: true, expectedOutcome: 'api_unavailable' },
        { label: 'oauth-400', oauthStatus: 400, expectedStatusCode: 400, expectedRetryable: false, expectedOutcome: 'auth_error' },
      ];

      for (const tc of statusCases) {
        clearGoogleTokenCacheForTesting();
        globalThis.fetch = async (input) => {
          const url = String(input);
          if (url.includes('oauth2.googleapis.com/token')) {
            if (tc.oauthStatus) {
              return makeJsonResponse({ error: 'oauth_failure', error_description: `OAuth ${tc.oauthStatus}` }, tc.oauthStatus);
            }
            return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
          }
          if (url.includes('/sitemaps/')) {
            if (tc.throwNetwork) {
              throw new TypeError('fetch failed');
            }
            return makeJsonResponse({ error: { message: `Mock HTTP ${tc.httpStatus}` } }, tc.httpStatus || 500);
          }
          throw new Error(`Unexpected fetch (${tc.label}): ${url}`);
        };

        const entry = await submitSitemapsToGsc(origin, `test-${tc.label}`, fullMockEnv);
        assert.equal(entry.sitemaps.length, 2, `${tc.label}: expected 2 sitemaps`);
        for (const item of entry.sitemaps) {
          assert.equal(item.ok, false, `${tc.label}: expected ok=false`);
          assert.equal(item.statusCode, tc.expectedStatusCode, `${tc.label}: unexpected statusCode`);
          assert.equal(item.retryable, tc.expectedRetryable, `${tc.label}: unexpected retryable`);
        }
        const classified = classifyGscSubmissionFailure(entry);
        assert.equal(classified.gscStatus, tc.expectedOutcome, `${tc.label}: unexpected gscStatus`);
      }
    });

    // 12. fetchGscSitemapsStatus error classifications
    await runTest('fetchGscSitemapsStatus accurately classifies 401, 403, 404, 429, 5xx, network, and invalid JSON', async () => {
      const badSa = await fetchGscSitemapsStatus({
        ...fullMockEnv,
        GOOGLE_SERVICE_ACCOUNT_JSON: '{bad-json',
      });
      assert.equal(badSa.status, 'invalid_credentials');

      const cases: Array<{
        label: string;
        httpStatus?: number;
        throwNetwork?: boolean;
        oauthStatus?: number;
        expectedStatus: string;
      }> = [
        { label: '401', httpStatus: 401, expectedStatus: 'invalid_credentials' },
        { label: '403', httpStatus: 403, expectedStatus: 'permission_denied' },
        { label: '404', httpStatus: 404, expectedStatus: 'error' },
        { label: '429', httpStatus: 429, expectedStatus: 'api_unavailable' },
        { label: '503', httpStatus: 503, expectedStatus: 'api_unavailable' },
        { label: 'network', throwNetwork: true, expectedStatus: 'api_unavailable' },
        { label: 'oauth-401', oauthStatus: 401, expectedStatus: 'invalid_credentials' },
        { label: 'oauth-503', oauthStatus: 503, expectedStatus: 'api_unavailable' },
      ];

      for (const tc of cases) {
        clearGoogleTokenCacheForTesting();
        globalThis.fetch = async (input) => {
          const url = String(input);
          if (url.includes('oauth2.googleapis.com/token')) {
            if (tc.oauthStatus) {
              return makeJsonResponse({ error: 'oauth_failure', error_description: `OAuth ${tc.oauthStatus}` }, tc.oauthStatus);
            }
            return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
          }
          if (url.endsWith('/sitemaps')) {
            if (tc.throwNetwork) {
              throw new TypeError('fetch failed');
            }
            return makeJsonResponse({ error: { message: `Mock HTTP ${tc.httpStatus}` } }, tc.httpStatus || 500);
          }
          throw new Error(`Unexpected fetch (${tc.label}): ${url}`);
        };

        const result = await fetchGscSitemapsStatus(fullMockEnv);
        assert.equal(result.status, tc.expectedStatus, `${tc.label}: unexpected status`);
      }
    });

    // 13. inspectRecentArticlesInGsc error classifications
    await runTest('inspectRecentArticlesInGsc accurately classifies 401, 403, 404, 429, 5xx, network, and invalid JSON', async () => {
      const recentArticles = [
        { slug: 'recent-story-one', title: 'Recent Story One', publishedAtMs: Date.now() - 3_600_000 },
      ];
      const origin = 'https://www.trendkhabar.com';

      const badSa = await inspectRecentArticlesInGsc(recentArticles, origin, {
        ...fullMockEnv,
        GOOGLE_SERVICE_ACCOUNT_JSON: '{bad-json',
      });
      assert.equal(badSa.status, 'invalid_credentials');

      const cases: Array<{
        label: string;
        httpStatus?: number;
        throwNetwork?: boolean;
        oauthStatus?: number;
        expectedStatus: string;
        expectItems: boolean;
      }> = [
        { label: '401', httpStatus: 401, expectedStatus: 'invalid_credentials', expectItems: false },
        { label: '403', httpStatus: 403, expectedStatus: 'permission_denied', expectItems: false },
        { label: '404', httpStatus: 404, expectedStatus: 'error', expectItems: true },
        { label: '429', httpStatus: 429, expectedStatus: 'api_unavailable', expectItems: true },
        { label: '503', httpStatus: 503, expectedStatus: 'api_unavailable', expectItems: true },
        { label: 'network', throwNetwork: true, expectedStatus: 'api_unavailable', expectItems: true },
        { label: 'oauth-401', oauthStatus: 401, expectedStatus: 'invalid_credentials', expectItems: false },
        { label: 'oauth-503', oauthStatus: 503, expectedStatus: 'api_unavailable', expectItems: false },
      ];

      for (const tc of cases) {
        clearGoogleTokenCacheForTesting();
        globalThis.fetch = async (input) => {
          const url = String(input);
          if (url.includes('oauth2.googleapis.com/token')) {
            if (tc.oauthStatus) {
              return makeJsonResponse({ error: 'oauth_failure', error_description: `OAuth ${tc.oauthStatus}` }, tc.oauthStatus);
            }
            return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
          }
          if (url.includes('urlInspection/index:inspect')) {
            if (tc.throwNetwork) {
              throw new TypeError('fetch failed');
            }
            return makeJsonResponse({ error: { message: `Mock HTTP ${tc.httpStatus}` } }, tc.httpStatus || 500);
          }
          throw new Error(`Unexpected fetch (${tc.label}): ${url}`);
        };

        const result = await inspectRecentArticlesInGsc(recentArticles, origin, fullMockEnv);
        assert.equal(result.status, tc.expectedStatus, `${tc.label}: unexpected status`);
        assert.equal(result.items.length > 0, tc.expectItems, `${tc.label}: unexpected items length`);
      }

      // Also verify a successful inspection response still classifies properly
      clearGoogleTokenCacheForTesting();
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: sentinelAccessToken, expires_in: 3600 });
        }
        if (url.includes('urlInspection/index:inspect')) {
          return makeJsonResponse({
            inspectionResult: {
              indexStatusResult: {
                verdict: 'PASS',
                coverageState: 'Submitted and indexed',
                pageFetchState: 'SUCCESSFUL',
                robotsTxtState: 'ALLOWED',
              },
            },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };
      const okResult = await inspectRecentArticlesInGsc(recentArticles, origin, fullMockEnv);
      assert.equal(okResult.status, 'ok');
      assert.equal(okResult.items.length, 1);
      assert.equal(okResult.items[0].status, 'indexed');
    });

    // OAuth 2.0 tests
    await runTest('OAuth 2.0 authorization URL includes PKCE S256, state, offline access, consent prompt, and exact minimal scopes', async () => {
      const pkce = await generatePkcePair();
      const state = generateOAuthStateToken();
      assert.ok(pkce.codeVerifier.length >= 43);
      assert.ok(pkce.codeChallenge.length >= 43);
      assert.equal(pkce.codeChallengeMethod, 'S256');
      assert.ok(state.length >= 32);

      const url = new URL(
        buildGoogleOAuthAuthorizationUrl({
          clientId: 'mock-client-id.apps.googleusercontent.com',
          redirectUri: 'https://www.trendkhabar.com/auth/callback',
          state,
          codeChallenge: pkce.codeChallenge,
        }),
      );
      assert.equal(url.origin, 'https://accounts.google.com');
      assert.equal(url.searchParams.get('client_id'), 'mock-client-id.apps.googleusercontent.com');
      assert.equal(url.searchParams.get('redirect_uri'), 'https://www.trendkhabar.com/auth/callback');
      assert.equal(url.searchParams.get('response_type'), 'code');
      assert.equal(url.searchParams.get('access_type'), 'offline');
      assert.equal(url.searchParams.get('prompt'), 'consent');
      assert.equal(url.searchParams.get('state'), state);
      assert.equal(url.searchParams.get('code_challenge'), pkce.codeChallenge);
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(url.searchParams.get('scope'), GOOGLE_OAUTH_SCOPES.join(' '));
      assert.equal(url.searchParams.get('scope')?.includes('datastore'), false);
    });

    await runTest('OAuth 2.0 code exchange posts PKCE code_verifier and returns offline refresh_token', async () => {
      let seenBody = '';
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        assert.equal(url, 'https://oauth2.googleapis.com/token');
        seenBody = String(init?.body || '');
        return makeJsonResponse({
          access_token: 'ya29.mock-code-access-token',
          refresh_token: '1//mock-refresh-token',
          expires_in: 3600,
          scope: GOOGLE_OAUTH_SCOPES.join(' '),
        });
      };

      const res = await exchangeGoogleOAuthCode({
        clientId: 'mock-client-id',
        clientSecret: 'mock-client-secret',
        code: '4/mock-auth-code',
        redirectUri: 'http://127.0.0.1:53682/oauth2callback',
        codeVerifier: 'mock-code-verifier',
      });
      const params = new URLSearchParams(seenBody);
      assert.equal(params.get('grant_type'), 'authorization_code');
      assert.equal(params.get('client_id'), 'mock-client-id');
      assert.equal(params.get('client_secret'), 'mock-client-secret');
      assert.equal(params.get('code'), '4/mock-auth-code');
      assert.equal(params.get('code_verifier'), 'mock-code-verifier');
      assert.equal(res.accessToken, 'ya29.mock-code-access-token');
      assert.equal(res.refreshToken, '1//mock-refresh-token');
    });

    await runTest('OAuth 2.0 refresh token exchange caches access token and never exposes secrets in health output', async () => {
      const oauthEnv = {
        GOOGLE_OAUTH_CLIENT_ID: 'mock-oauth-client-id',
        GOOGLE_OAUTH_CLIENT_SECRET: 'super-secret-oauth-client-secret',
        GOOGLE_OAUTH_REFRESH_TOKEN: '1//super-secret-refresh-token',
        GA4_PROPERTY_ID: '123456789',
        GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
        CRON_SECRET: sentinelCronSecret,
        APP_URL: 'https://www.trendkhabar.com',
      };
      let tokenCalls = 0;
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          tokenCalls += 1;
          return makeJsonResponse({ access_token: 'ya29.oauth-cached-token', expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '7' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteFullUser' });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth(oauthEnv);
      assert.equal(health.authMode, 'oauth');
      assert.equal(health.oauthConfigured, true);
      assert.equal(health.oauthValid, true);
      assert.equal(health.ga4Status, 'connected');
      assert.equal(health.gscStatus, 'connected');
      assert.equal(tokenCalls, 1, 'Expected GA4 and GSC health checks to reuse cached OAuth access token');

      const serialized = JSON.stringify(health);
      assert.equal(serialized.includes('super-secret-oauth-client-secret'), false);
      assert.equal(serialized.includes('super-secret-refresh-token'), false);
      assert.equal(serialized.includes('ya29.oauth-cached-token'), false);

      // Submit sitemaps works with OAuth 2.0
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('/sitemaps/')) return new Response(null, { status: 204 });
        throw new Error(`Unexpected fetch during sitemap submit: ${url}`);
      };
      const submitRes = await submitSitemapsToGsc('https://www.trendkhabar.com', 'test-oauth', oauthEnv);
      assert.ok(submitRes.sitemaps.every((s) => s.ok));
    });

    await runTest('OAuth 2.0 invalid_grant / revoked refresh token surfaces clear invalid_credentials error', async () => {
      globalThis.fetch = async () =>
        makeJsonResponse({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);

      await assert.rejects(
        () =>
          getGoogleOAuthRefreshAccessToken({
            clientId: 'mock-id',
            clientSecret: 'mock-secret',
            refreshToken: '1//revoked-token',
          }),
        (err: unknown) =>
          err instanceof Error &&
          err.message.includes('invalid_grant') ||
          (err instanceof Error && /expired or revoked/i.test(err.message)),
      );
    });

    await runTest('Partial OAuth config fails cleanly without falling into silent undefined state', async () => {
      globalThis.fetch = async (input) => {
        if (String(input).includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        throw new Error(`Unexpected fetch: ${String(input)}`);
      };
      const health = await checkGoogleConnectionsHealth({
        GOOGLE_OAUTH_CLIENT_ID: 'only-client-id',
        GA4_PROPERTY_ID: '123456789',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
      });
      assert.equal(health.authMode, 'none');
      assert.equal(health.oauthConfigured, false);
      assert.equal(health.ga4Status, 'invalid_credentials');
      assert.equal(health.gscStatus, 'invalid_credentials');
      assert.match(health.oauthError || '', /GOOGLE_OAUTH_CLIENT_SECRET/);
    });

    await runTest('OAuth 2.0 does NOT authorize Firestore write fallback (strict separation from DATASTORE_SCOPE)', async () => {
      const seenUrls: string[] = [];
      globalThis.fetch = async (input) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: 'ya29.oauth-only-token', expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '1' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteFullUser' });
        }
        return new Response('{}', { status: 200 });
      };
      // Without verified Firebase ID token and without legacy service account JSON,
      // loadCachedSeoReport must NOT call Firestore using OAuth analytics/webmasters token.
      const report = await loadCachedSeoReport({
        env: {
          GOOGLE_OAUTH_CLIENT_ID: 'mock-id',
          GOOGLE_OAUTH_CLIENT_SECRET: 'mock-secret',
          GOOGLE_OAUTH_REFRESH_TOKEN: '1//mock-refresh',
          GA4_PROPERTY_ID: '123456789',
          GSC_SITE_URL: 'sc-domain:trendkhabar.com',
        },
      });
      assert.equal(report.health.authMode, 'oauth');
      assert.equal(
        seenUrls.some((u) => u.includes('firestore.googleapis.com')),
        false,
        'OAuth analytics/webmasters token must never be sent to Firestore REST API',
      );
    });

    await runTest('All 3 OAuth secrets override legacy Service Account and fail honestly without silent fallback', async () => {
      const brokenOAuthEnv = {
        GOOGLE_OAUTH_CLIENT_ID: 'mock-oauth-client-id',
        GOOGLE_OAUTH_CLIENT_SECRET: 'mock-oauth-client-secret',
        GOOGLE_OAUTH_REFRESH_TOKEN: '1//revoked-refresh-token',
        GOOGLE_SERVICE_ACCOUNT_JSON: saFixture.json,
        GA4_PROPERTY_ID: '570769384',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
      };
      let tokenCalls = 0;
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          tokenCalls += 1;
          return makeJsonResponse({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
        }
        throw new Error(`Should not call GA4/GSC/SA when OAuth refresh fails: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth(brokenOAuthEnv);
      assert.equal(health.authMode, 'oauth');
      assert.equal(health.oauthConfigured, true);
      assert.equal(health.oauthValid, false);
      assert.equal(health.ga4Status, 'invalid_credentials');
      assert.equal(health.gscStatus, 'invalid_credentials');
      assert.match(health.oauthError || '', /Google OAuth token refresh failed \(400\)/);
      assert.equal(tokenCalls, 1, 'Expected single upfront OAuth refresh check without redundant retries in health');
    });

    await runTest('Service account invalid_grant: account not found sets serviceAccountValid=false with clear Service Account message', async () => {
      const partialOAuthWithBrokenSaEnv = {
        GOOGLE_OAUTH_REFRESH_TOKEN: '1//orphan-refresh-token',
        GOOGLE_SERVICE_ACCOUNT_JSON: saFixture.json,
        GA4_PROPERTY_ID: '570769384',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
      };
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ error: 'invalid_grant', error_description: 'Invalid grant: account not found' }, 400);
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth(partialOAuthWithBrokenSaEnv);
      assert.equal(health.authMode, 'service_account');
      assert.equal(health.oauthConfigured, false);
      assert.equal(health.oauthValid, false);
      assert.match(health.oauthError || '', /GOOGLE_OAUTH_CLIENT_ID/);
      assert.match(health.oauthError || '', /GOOGLE_OAUTH_CLIENT_SECRET/);
      assert.equal(health.serviceAccountValid, false);
      assert.match(health.serviceAccountError || '', /Google Service Account token exchange failed \(400\)/);
      assert.match(health.serviceAccountError || '', /account not found/i);
      assert.equal(health.ga4Status, 'invalid_credentials');
      assert.equal(health.gscStatus, 'invalid_credentials');
    });

    await runTest('OAuth token cache respects clientSecret changes and evicts stale tokens on 401', async () => {
      let seenSecrets: string[] = [];
      let failWith401 = false;
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          const params = new URLSearchParams(String(init?.body || ''));
          const secret = params.get('client_secret') || '';
          seenSecrets.push(secret);
          return makeJsonResponse({ access_token: `ya29.token-for-${secret}`, expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          if (failWith401) {
            return makeJsonResponse({ error: { message: 'Invalid Credentials' } }, 401);
          }
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '3' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          if (failWith401) {
            return makeJsonResponse({ error: { message: 'Invalid Credentials' } }, 401);
          }
          return makeJsonResponse({ permissionLevel: 'siteFullUser' });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const env1 = {
        GOOGLE_OAUTH_CLIENT_ID: 'client-id-rotate',
        GOOGLE_OAUTH_CLIENT_SECRET: 'secret-v1',
        GOOGLE_OAUTH_REFRESH_TOKEN: '1//refresh-rotate',
        GA4_PROPERTY_ID: '570769384',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
      };
      const env2 = {
        ...env1,
        GOOGLE_OAUTH_CLIENT_SECRET: 'secret-v2',
      };

      const h1 = await checkGoogleConnectionsHealth(env1);
      assert.equal(h1.oauthValid, true);
      const h2 = await checkGoogleConnectionsHealth(env2);
      assert.equal(h2.oauthValid, true);
      assert.deepEqual(seenSecrets, ['secret-v1', 'secret-v2']);

      // Subsequent 401 must mark oauthValid=false and evict cached token
      failWith401 = true;
      const h3 = await checkGoogleConnectionsHealth(env2);
      assert.equal(h3.oauthValid, false);
      assert.equal(h3.ga4Status, 'invalid_credentials');
      assert.equal(h3.gscStatus, 'invalid_credentials');

      failWith401 = false;
      seenSecrets = [];
      const h4 = await checkGoogleConnectionsHealth(env2);
      assert.equal(h4.oauthValid, true);
      assert.deepEqual(seenSecrets, ['secret-v2'], 'Expected evicted OAuth token to refresh after 401');
    });

    await runTest('loadCachedSeoReport replaces stale Firestore error docs with live health status', async () => {
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: 'ya29.fresh-oauth-token', expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '5' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteFullUser' });
        }
        if (url.includes('firestore.googleapis.com')) {
          return makeJsonResponse({
            fields: {
              data: {
                mapValue: {
                  fields: {
                    status: { stringValue: 'invalid_credentials' },
                    message: { stringValue: 'Google OAuth token exchange failed (400): invalid_grant: account not found' },
                  },
                },
              },
            },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const report = await loadCachedSeoReport({
        adminBearerHeader: 'Bearer mock-verified-admin-token',
        adminBearerIsVerified: true,
        env: {
          GOOGLE_OAUTH_CLIENT_ID: 'mock-id',
          GOOGLE_OAUTH_CLIENT_SECRET: 'mock-secret',
          GOOGLE_OAUTH_REFRESH_TOKEN: '1//mock-refresh',
          GA4_PROPERTY_ID: '570769384',
          GSC_SITE_URL: 'sc-domain:trendkhabar.com',
        },
      });
      assert.equal(report.health.ga4Status, 'connected');
      assert.equal(report.health.gscStatus, 'connected');
      assert.equal(report.traffic.status, 'not_synced');
      assert.equal(report.search.status, 'not_synced');
      assert.equal(report.indexing.status, 'not_synced');
      assert.equal(report.sitemaps.status, 'not_synced');
      assert.doesNotMatch(report.traffic.message, /account not found/i);
    });

    await runTest('Cloudflare Pages onRequest forwards context.env (including Secrets Store .get() bindings) to /api/admin/seo/health without process.env fallback', async () => {
      const adminKeys = await crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['sign', 'verify'],
      );
      const publicJwk = (await crypto.subtle.exportKey('jwk', adminKeys.publicKey)) as JsonWebKey & { kid?: string };
      publicJwk.kid = 'test-admin-kid';
      const nowSec = Math.floor(Date.now() / 1000);
      const toB64Url = (obj: unknown) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const headerB64 = toB64Url({ alg: 'RS256', typ: 'JWT', kid: 'test-admin-kid' });
      const payloadB64 = toB64Url({
        aud: firebaseConfig.projectId,
        iss: `https://securetoken.google.com/${firebaseConfig.projectId}`,
        sub: '7FQlZKTEnKUhwy4xnqveyflAJx32',
        email: 'aribashbz@gmail.com',
        email_verified: true,
        iat: nowSec - 10,
        exp: nowSec + 3600,
      });
      const sigBuf = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        adminKeys.privateKey,
        new TextEncoder().encode(`${headerB64}.${payloadB64}`),
      );
      let sigBin = '';
      for (const b of new Uint8Array(sigBuf)) sigBin += String.fromCharCode(b);
      const sigB64 = btoa(sigBin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const adminJwt = `${headerB64}.${payloadB64}.${sigB64}`;

      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.includes('/auth/v1/user')) {
          return makeJsonResponse({
            id: 'd65a2171-81e5-4661-92bc-35ccf049f377',
            email: 'aribashbz@gmail.com',
            email_confirmed_at: '2027-01-01T00:00:00.000Z',
            app_metadata: { provider: 'google', providers: ['google'] },
            user_metadata: { full_name: 'TrendKhabar Admin' },
          });
        }
        if (url.includes('/rest/v1/admin_role_allowlist')) {
          return makeJsonResponse([
            { email: 'aribashbz@gmail.com', role: 'admin', is_active: true },
          ]);
        }
        if (url.includes('securetoken@system.gserviceaccount.com')) {
          return makeJsonResponse({ keys: [publicJwk] });
        }
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('firestore.googleapis.com')) {
          return new Response('Not found', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          return makeJsonResponse({ access_token: 'ya29.cf-pages-oauth-token', expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '12' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteOwner' });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const prevClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
      try {
        process.env.GOOGLE_OAUTH_CLIENT_ID = 'should-not-leak-from-process-env';
        const { signAdminSessionToken, ADMIN_SESSION_COOKIE_NAME } = await import('../server/adminAuth.ts');
        const testAdminSecret = 'cf-admin-session-secret-for-google-test-123456';
        const { token: adminCookieToken } = await signAdminSessionToken('test-admin', testAdminSecret);
        const cfRes = await onRequest({
          request: new Request('https://www.trendkhabar.com/api/admin/seo/health', {
            method: 'GET',
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${adminCookieToken}` },
          }),
          env: {
            ADMIN_USERNAME: 'test-admin',
            ADMIN_PASSWORD: 'test-admin-password',
            ADMIN_SESSION_SECRET: testAdminSecret,
            SUPABASE_URL: 'https://nkmoxmdvkfrfqiyaeukq.supabase.co',
            SUPABASE_ANON_KEY: 'test-public-anon-key',
            GOOGLE_OAUTH_CLIENT_ID: { get: async () => 'cf-secrets-store-client-id' },
            GOOGLE_OAUTH_CLIENT_SECRET: { get: async () => 'cf-secrets-store-client-secret' },
            GOOGLE_OAUTH_REFRESH_TOKEN: '1//cf-pages-refresh-token',
            GA4_PROPERTY_ID: '570769384',
            GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
            GSC_SITE_URL: 'sc-domain:trendkhabar.com',
            APP_URL: 'https://www.trendkhabar.com',
            CRON_SECRET: sentinelCronSecret,
          },
          next: async () => new Response('Not found', { status: 404 }),
        });
        assert.equal(cfRes.status, 200);
        const body = (await cfRes.json()) as {
          authMode?: string;
          oauthConfigured?: boolean;
          oauthValid?: boolean;
          ga4Status?: string;
          gscStatus?: string;
          envDiagnostics?: Record<string, boolean>;
        };
        assert.equal(body.authMode, 'oauth');
        assert.equal(body.oauthConfigured, true);
        assert.equal(body.oauthValid, true);
        assert.equal(body.ga4Status, 'connected');
        assert.equal(body.gscStatus, 'connected');
        assert.equal(body.envDiagnostics?.GOOGLE_OAUTH_CLIENT_ID, true);
        assert.equal(body.envDiagnostics?.GOOGLE_OAUTH_CLIENT_SECRET, true);
        assert.equal(body.envDiagnostics?.GOOGLE_OAUTH_REFRESH_TOKEN, true);
      } finally {
        if (prevClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
        else process.env.GOOGLE_OAUTH_CLIENT_ID = prevClientId;
      }
    });

    await runTest('resolveRuntimeEnvMap reads native string Pages secrets directly and never invokes .get() on non-Google or array bindings', async () => {
      let kvGetCalls = 0;
      let secretStoreGetCalls = 0;
      const mixedEnv = {
        GOOGLE_OAUTH_CLIENT_ID: '  native-pages-client-id  ',
        GOOGLE_OAUTH_CLIENT_SECRET: {
          get: async () => {
            secretStoreGetCalls += 1;
            return '  secrets-store-secret  ';
          },
        },
        GOOGLE_OAUTH_REFRESH_TOKEN: ['not-a-secrets-store-binding'] as unknown as string,
        GA4_PROPERTY_ID: '570769384',
        GA4_MEASUREMENT_ID: ' G-RL62MVDJCM ',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
        APP_URL: 'https://www.trendkhabar.com',
        CRON_SECRET: `  ${sentinelCronSecret}  `,
        // Simulate a Cloudflare KV namespace or other non-Google binding that exposes .get(key)
        TRENDKHABAR_KV: {
          get: async () => {
            kvGetCalls += 1;
            throw new Error('Non-Google binding .get() must never be called');
          },
        },
      };

      const resolved = await resolveRuntimeEnvMap(mixedEnv as unknown as Record<string, string | { get: () => Promise<string> }>);
      assert.ok(resolved);
      assert.equal(resolved.GOOGLE_OAUTH_CLIENT_ID, 'native-pages-client-id');
      assert.equal(resolved.GOOGLE_OAUTH_CLIENT_SECRET, 'secrets-store-secret');
      assert.equal(resolved.GOOGLE_OAUTH_REFRESH_TOKEN, undefined);
      assert.equal(resolved.GA4_PROPERTY_ID, '570769384');
      assert.equal(resolved.GA4_MEASUREMENT_ID, 'G-RL62MVDJCM');
      assert.equal(resolved.CRON_SECRET, sentinelCronSecret);
      assert.equal(secretStoreGetCalls, 1);
      assert.equal(kvGetCalls, 0);
      assert.equal('TRENDKHABAR_KV' in resolved, false);

      // Verify array binding is ignored safely even with a custom .get property attached
      const arrayWithGet = Object.assign(['ignored'], {
        get: async () => {
          throw new Error('Array binding .get() must never be called');
        },
      });
      const arrayResolved = await resolveRuntimeEnvMap({
        GOOGLE_OAUTH_CLIENT_ID: arrayWithGet as unknown as string,
      });
      assert.ok(arrayResolved);
      assert.equal(arrayResolved.GOOGLE_OAUTH_CLIENT_ID, undefined);
    });

    await runTest('Native string OAuth secrets take priority over GOOGLE_SERVICE_ACCOUNT_JSON', async () => {
      const tokenGrants: string[] = [];
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.includes('googletagmanager.com/gtm.js')) {
          return new Response('', { status: 404 });
        }
        if (url.includes('oauth2.googleapis.com/token')) {
          const params = new URLSearchParams(String(init?.body || ''));
          tokenGrants.push(params.get('grant_type') || '');
          return makeJsonResponse({ access_token: 'ya29.native-oauth-priority', expires_in: 3600 });
        }
        if (url.includes('analyticsdata.googleapis.com')) {
          return makeJsonResponse({ rows: [{ metricValues: [{ value: '8' }] }] });
        }
        if (url.includes('webmasters/v3/sites/')) {
          return makeJsonResponse({ permissionLevel: 'siteFullUser' });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      };

      const health = await checkGoogleConnectionsHealth({
        GOOGLE_OAUTH_CLIENT_ID: 'native-string-client-id',
        GOOGLE_OAUTH_CLIENT_SECRET: 'native-string-client-secret',
        GOOGLE_OAUTH_REFRESH_TOKEN: '1//native-string-refresh-token',
        GOOGLE_SERVICE_ACCOUNT_JSON: saFixture.json,
        GA4_PROPERTY_ID: '570769384',
        GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
        GSC_SITE_URL: 'sc-domain:trendkhabar.com',
        APP_URL: 'https://www.trendkhabar.com',
      });
      assert.equal(health.authMode, 'oauth');
      assert.equal(health.oauthConfigured, true);
      assert.equal(health.oauthValid, true);
      assert.equal(health.ga4Status, 'connected');
      assert.equal(health.gscStatus, 'connected');
      assert.deepEqual(tokenGrants, ['refresh_token']);
    });

    await runTest('Production routes (/, /post/:slug, /robots.txt, /sitemap.xml, /news-sitemap.xml) remain healthy and never read Google secret bindings', async () => {
      resetSeoSnapshotStateForTesting();
      const articleSlug = 'regression-audit-published-story';
      const articleTitle = 'Regression Audit Verified Published Story';
      const pubMs = Date.now() - 2 * 3_600_000;
      const shellHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Trend Khabar</title>
    <meta name="description" content="Default description" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

      let secretGetterCalls = 0;
      const trapSecret = {
        get: async () => {
          secretGetterCalls += 1;
          throw new Error('Google secret binding must not be accessed on public/SEO routes');
        },
      };
      const publicRouteEnv = {
        GOOGLE_OAUTH_CLIENT_ID: trapSecret,
        GOOGLE_OAUTH_CLIENT_SECRET: trapSecret,
        GOOGLE_OAUTH_REFRESH_TOKEN: trapSecret,
        GOOGLE_SERVICE_ACCOUNT_JSON: trapSecret,
        CRON_SECRET: trapSecret,
        GA4_MEASUREMENT_ID: 'G-RL62MVDJCM',
        APP_URL: 'https://www.trendkhabar.com',
      };

      const prevCaches = (globalThis as { caches?: unknown }).caches;
      const edgeStore = new Map<string, Response>();
      (globalThis as { caches?: unknown }).caches = {
        default: {
          match: async (req: Request | string) => {
            const hit = edgeStore.get(typeof req === 'string' ? req : req.url);
            return hit ? hit.clone() : undefined;
          },
          put: async (req: Request | string, res: Response) => {
            edgeStore.set(typeof req === 'string' ? req : req.url, res.clone());
          },
          delete: async (req: Request | string) => edgeStore.delete(typeof req === 'string' ? req : req.url),
        },
      };

      try {
        globalThis.fetch = async (input, init) => {
          const url = String(input);
          if (url.includes('firestore.googleapis.com') && url.includes('/documents/settings/site')) {
            return makeJsonResponse({
              fields: {
                siteName: { stringValue: 'Trend Khabar' },
                defaultAuthorName: { stringValue: 'Tariq Mahmood' },
              },
            });
          }
          if (url.includes('firestore.googleapis.com') && url.includes(':runQuery')) {
            const body = init?.body ? JSON.parse(String(init.body)) : {};
            const col = body?.structuredQuery?.from?.[0]?.collectionId;
            if (col === 'posts') {
              return makeJsonResponse([
                {
                  document: {
                    name: `projects/${firebaseConfig.projectId}/databases/testdb/documents/posts/${articleSlug}`,
                    fields: {
                      title: { stringValue: articleTitle },
                      slug: { stringValue: articleSlug },
                      excerpt: { stringValue: 'Regression audit published story excerpt.' },
                      content: { stringValue: '<p>Verified regression audit reporting body.</p>' },
                      status: { stringValue: 'published' },
                      categorySlug: { stringValue: 'world' },
                      categoryName: { stringValue: 'World' },
                      featuredImage: {
                        stringValue: 'https://firebasestorage.googleapis.com/v0/b/focused-theorem-b6t0w.firebasestorage.app/o/article-images%2Fphoto-1.webp?alt=media&token=abc-123',
                      },
                      featuredImageAlt: { stringValue: 'Regression story image' },
                      authorName: { stringValue: 'Tariq Mahmood' },
                      isTrending: { booleanValue: true },
                      publishedAtMs: { integerValue: String(pubMs) },
                      updatedAtMs: { integerValue: String(pubMs) },
                    },
                  },
                },
              ]);
            }
            if (col === 'categories') {
              return makeJsonResponse([
                {
                  document: {
                    name: `projects/${firebaseConfig.projectId}/databases/testdb/documents/categories/world`,
                    fields: {
                      name: { stringValue: 'World' },
                      slug: { stringValue: 'world' },
                      description: { stringValue: 'World news coverage.' },
                      displayOrder: { integerValue: '1' },
                    },
                  },
                },
              ]);
            }
            return makeJsonResponse([]);
          }
          throw new Error(`Unexpected fetch on public/SEO route: ${url}`);
        };

        const runRoute = (path: string) =>
          onRequest({
            request: new Request(`https://www.trendkhabar.com${path}`, { method: 'GET' }),
            env: publicRouteEnv as unknown as Record<string, string | { get: () => Promise<string> }>,
            next: async () =>
              new Response(shellHtml, {
                status: 200,
                headers: { 'Content-Type': 'text/html; charset=utf-8' },
              }),
          });

        // Homepage
        const homeRes = await runRoute('/');
        assert.equal(homeRes.status, 200);
        const homeHtml = await homeRes.text();
        assert.match(homeHtml, /<link rel="canonical" href="https:\/\/www\.trendkhabar\.com\/"/);
        assert.match(homeHtml, /Regression Audit Verified Published Story/);

        // Published article
        const articleRes = await runRoute(`/post/${articleSlug}`);
        assert.equal(articleRes.status, 200);
        const articleHtml = await articleRes.text();
        assert.match(articleHtml, new RegExp(articleTitle));
        assert.match(
          articleHtml,
          new RegExp(`<link rel="canonical" href="https://www\\.trendkhabar\\.com/post/${articleSlug}"`),
        );
        assert.match(articleHtml, /"@type":"NewsArticle"/);

        // /robots.txt
        const robotsRes = await runRoute('/robots.txt');
        assert.equal(robotsRes.status, 200);
        assert.match(robotsRes.headers.get('Content-Type') || '', /text\/plain/);
        assert.match(robotsRes.headers.get('Cache-Control') || '', /no-store/);
        const robotsTxt = await robotsRes.text();
        assert.match(robotsTxt, /Sitemap:\s*https:\/\/www\.trendkhabar\.com\/sitemap\.xml/i);

        // /sitemap.xml
        const sitemapRes = await runRoute('/sitemap.xml');
        assert.equal(sitemapRes.status, 200);
        assert.match(sitemapRes.headers.get('Content-Type') || '', /application\/xml/);
        const sitemapXml = await sitemapRes.text();
        assert.match(sitemapXml, /<urlset[\s>]/);
        assert.match(sitemapXml, /<loc>https:\/\/www\.trendkhabar\.com\/<\/loc>/);
        assert.match(sitemapXml, new RegExp(`<loc>https://www\\.trendkhabar\\.com/post/${articleSlug}</loc>`));

        // /news-sitemap.xml
        const newsSitemapRes = await runRoute('/news-sitemap.xml');
        assert.equal(newsSitemapRes.status, 200);
        assert.match(newsSitemapRes.headers.get('Content-Type') || '', /application\/xml/);
        const newsSitemapXml = await newsSitemapRes.text();
        assert.match(newsSitemapXml, /<urlset[\s>]/);
        assert.match(newsSitemapXml, /<news:news>/);
        assert.match(newsSitemapXml, new RegExp(`<loc>https://www\\.trendkhabar\\.com/post/${articleSlug}</loc>`));

        assert.equal(secretGetterCalls, 0, 'Public and SEO routes must never invoke Google secret bindings');
      } finally {
        resetSeoSnapshotStateForTesting();
        if (prevCaches === undefined) {
          delete (globalThis as { caches?: unknown }).caches;
        } else {
          (globalThis as { caches?: unknown }).caches = prevCaches;
        }
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    clearGoogleTokenCacheForTesting();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

void main();
