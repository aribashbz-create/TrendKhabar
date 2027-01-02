import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { onRequest } from '../functions/[[path]].ts';
import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_TTL_SECONDS,
  clearRevokedAdminSessionsForTest,
  resetAdminLoginRateLimitsForTest,
  signAdminSessionToken,
  verifyAdminSessionToken,
} from '../server/adminAuth.ts';

const ORIGIN = 'https://www.trendkhabar.com';
const SUPA_URL = 'https://nkmoxmdvkfrfqiyaeukq.supabase.co';
const TEST_ADMIN_USER = 'tk-editor-root';
const TEST_ADMIN_PASS = 'Str0ng!Adm1n#Pass2027';
const TEST_SESSION_SECRET = 'cf-admin-hmac-signing-secret-for-tests-only-987654321';

const configuredEnv = {
  ADMIN_USERNAME: TEST_ADMIN_USER,
  ADMIN_PASSWORD: TEST_ADMIN_PASS,
  ADMIN_SESSION_SECRET: TEST_SESSION_SECRET,
  SUPABASE_URL: SUPA_URL,
  SUPABASE_ANON_KEY: 'test-public-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-server-only',
};

function makeCtx(request: Request, env: Record<string, unknown> = configuredEnv) {
  return {
    request,
    env: env as Record<string, string | { get: () => Promise<string> } | undefined>,
    next: async () =>
      new Response('<html><head></head><body>ok</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  };
}

function extractCookieToken(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const match = setCookieHeader.match(new RegExp(`(?:^|,\\s*)${ADMIN_SESSION_COOKIE_NAME}=([^;]+)`));
  assert.ok(match?.[1], `Expected ${ADMIN_SESSION_COOKIE_NAME} cookie value`);
  return match[1];
}

function makeLoginRequest(body: Record<string, unknown>, extraHeaders?: HeadersInit): Request {
  return new Request(`${ORIGIN}/api/admin/auth/login`, {
    method: 'POST',
    headers: {
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'CF-Connecting-IP': '203.0.113.10',
      ...(extraHeaders || {}),
    },
    body: JSON.stringify(body),
  });
}

let passed = 0;

async function runTest(name: string, fn: () => Promise<void>) {
  clearRevokedAdminSessionsForTest();
  resetAdminLoginRateLimitsForTest();
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function main() {
  const origFetch = globalThis.fetch;

  try {
    // 1. Correct admin username and password authenticate successfully
    await runTest('1. Correct admin username and password authenticate with HttpOnly Secure SameSite=Strict cookie', async () => {
      const res = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS })),
      );
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('Set-Cookie') || '';
      assert.ok(setCookie.includes(`${ADMIN_SESSION_COOKIE_NAME}=`));
      assert.ok(/HttpOnly/i.test(setCookie));
      assert.ok(/Secure/i.test(setCookie));
      assert.ok(/SameSite=Strict/i.test(setCookie));
      assert.ok(setCookie.includes(`Max-Age=${ADMIN_SESSION_TTL_SECONDS}`));

      const body = (await res.json()) as { ok: boolean; authenticated: boolean; admin: { username: string; role: string } };
      assert.equal(body.ok, true);
      assert.equal(body.authenticated, true);
      assert.equal(body.admin.username, TEST_ADMIN_USER);
      assert.equal(body.admin.role, 'admin');
      assert.equal(JSON.stringify(body).includes(TEST_ADMIN_PASS), false);
      assert.equal(JSON.stringify(body).includes(TEST_SESSION_SECRET), false);

      // Session endpoint recognizes the cookie
      const token = extractCookieToken(setCookie);
      const sessionRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/session`, {
            method: 'GET',
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
          }),
        ),
      );
      assert.equal(sessionRes.status, 200);
      const sessionJson = (await sessionRes.json()) as { authenticated: boolean; configured: boolean };
      assert.equal(sessionJson.authenticated, true);
      assert.equal(sessionJson.configured, true);
    });

    // 2. Incorrect username is rejected
    await runTest('2. Incorrect admin username is rejected with 401 and no cookie', async () => {
      const res = await onRequest(
        makeCtx(makeLoginRequest({ username: 'wrong-user', password: TEST_ADMIN_PASS })),
      );
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('Set-Cookie'), null);
      const body = (await res.json()) as { error: string };
      assert.equal(body.error, 'Invalid admin username or password.');
    });

    // 3. Incorrect password is rejected
    await runTest('3. Incorrect admin password is rejected with 401 and no cookie', async () => {
      const res = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: 'wrong-password' })),
      );
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('Set-Cookie'), null);
      const body = (await res.json()) as { error: string };
      assert.equal(body.error, 'Invalid admin username or password.');
    });

    // 4. Missing Cloudflare secrets fail securely (closed)
    await runTest('4. Missing or weak Cloudflare secrets fail closed with 503', async () => {
      const missingPassEnv = {
        ADMIN_USERNAME: TEST_ADMIN_USER,
        ADMIN_SESSION_SECRET: TEST_SESSION_SECRET,
      };
      const loginRes = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS }), missingPassEnv),
      );
      assert.equal(loginRes.status, 503);

      const missingSecretEnv = {
        ADMIN_USERNAME: TEST_ADMIN_USER,
        ADMIN_PASSWORD: TEST_ADMIN_PASS,
      };
      const sessionRes = await onRequest(
        makeCtx(new Request(`${ORIGIN}/api/admin/auth/session`), missingSecretEnv),
      );
      assert.equal(sessionRes.status, 503);

      const shortSecretEnv = {
        ADMIN_USERNAME: TEST_ADMIN_USER,
        ADMIN_PASSWORD: TEST_ADMIN_PASS,
        SESSION_SECRET: 'too-short',
      };
      const shortRes = await onRequest(
        makeCtx(new Request(`${ORIGIN}/api/admin/posts`), shortSecretEnv),
      );
      assert.equal(shortRes.status, 503);

      // Existing SESSION_SECRET fallback works when ADMIN_SESSION_SECRET is not set
      const fallbackSecretEnv = {
        ADMIN_USERNAME: TEST_ADMIN_USER,
        ADMIN_PASSWORD: TEST_ADMIN_PASS,
        SESSION_SECRET: TEST_SESSION_SECRET,
      };
      const fallbackLogin = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS }), fallbackSecretEnv),
      );
      assert.equal(fallbackLogin.status, 200);
    });

    // 5. Missing session cookie is rejected by protected admin APIs (even with Bearer token or isAdmin header)
    await runTest('5. Missing session cookie is rejected even if Bearer token or isAdmin header is sent', async () => {
      const forgedBearerRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/posts`, {
            method: 'GET',
            headers: {
              Authorization: 'Bearer fake.supabase.admin.jwt',
              'X-Is-Admin': 'true',
            },
          }),
        ),
      );
      assert.equal(forgedBearerRes.status, 401);

      const csrfRes = await onRequest(
        makeCtx(
          makeLoginRequest(
            { username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS },
            { Origin: 'https://evil.example.com' },
          ),
        ),
      );
      assert.equal(csrfRes.status, 403);
    });

    // 6. Tampered session is rejected
    await runTest('6. Tampered session cookie payload or signature is rejected', async () => {
      const { token } = await signAdminSessionToken(TEST_ADMIN_USER, TEST_SESSION_SECRET);
      const [payloadB64, sigB64] = token.split('.');
      const tamperedPayload = Buffer.from(
        JSON.stringify({
          sub: 'attacker',
          role: 'admin',
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
          jti: 'tampered-jti',
        }),
      ).toString('base64url');
      const tamperedToken = `${tamperedPayload}.${sigB64}`;
      const tamperedSig = `${payloadB64}.${sigB64.slice(0, -1)}${sigB64.endsWith('A') ? 'B' : 'A'}`;

      const res1 = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/posts`, {
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${tamperedToken}` },
          }),
        ),
      );
      assert.equal(res1.status, 401);

      const res2 = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/session`, {
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${tamperedSig}` },
          }),
        ),
      );
      assert.equal(res2.status, 401);

      assert.equal(await verifyAdminSessionToken(tamperedToken, TEST_SESSION_SECRET), null);
    });

    // 7. Expired session is rejected
    await runTest('7. Expired session cookie is rejected', async () => {
      const pastMs = Date.now() - (ADMIN_SESSION_TTL_SECONDS + 120) * 1000;
      const { token } = await signAdminSessionToken(TEST_ADMIN_USER, TEST_SESSION_SECRET, {
        nowMs: pastMs,
        ttlSeconds: 3600,
      });
      const res = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/session`, {
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
          }),
        ),
      );
      assert.equal(res.status, 401);
      const postsRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/posts`, {
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
          }),
        ),
      );
      assert.equal(postsRes.status, 401);
    });

    // 8. Admin logout invalidates the session
    await runTest('8. Admin logout clears cookie and immediately invalidates replayed session token', async () => {
      const loginRes = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS })),
      );
      const token = extractCookieToken(loginRes.headers.get('Set-Cookie'));

      const logoutRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/logout`, {
            method: 'POST',
            headers: {
              Origin: ORIGIN,
              'X-Requested-With': 'XMLHttpRequest',
              Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`,
            },
          }),
        ),
      );
      assert.equal(logoutRes.status, 200);
      const clearCookie = logoutRes.headers.get('Set-Cookie') || '';
      assert.ok(clearCookie.includes(`${ADMIN_SESSION_COOKIE_NAME}=;`));
      assert.ok(clearCookie.includes('Max-Age=0'));
      assert.ok(/HttpOnly/i.test(clearCookie));
      assert.ok(/SameSite=Strict/i.test(clearCookie));

      // Replay old cookie after logout -> rejected!
      const replayRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/session`, {
            method: 'GET',
            headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
          }),
        ),
      );
      assert.equal(replayRes.status, 401);
    });

    // 9 & 10. Normal user Google login continues working & stays active after admin logout
    await runTest('9 & 10. Normal user Supabase Google auth keeps working and is unaffected by admin logout', async () => {
      const fakeUserJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature';
      globalThis.fetch = (async (input) => {
        const url = String(input);
        if (url.includes('/auth/v1/user')) {
          return new Response(
            JSON.stringify({
              id: '550e8400-e29b-41d4-a716-446655440000',
              email: 'reader@example.com',
              email_confirmed_at: '2027-01-01T00:00:00.000Z',
              app_metadata: { provider: 'google', providers: ['google'] },
              user_metadata: { full_name: 'Normal Reader' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/rest/v1/posts')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      // Normal user authenticates via /api/auth/me
      const beforeRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/auth/me`, {
            headers: { Authorization: `Bearer ${fakeUserJwt}` },
          }),
        ),
      );
      assert.equal(beforeRes.status, 200);
      const beforeUser = (await beforeRes.json()) as { user: { email: string; provider: string; isAdmin: boolean } };
      assert.equal(beforeUser.user.provider, 'google');
      assert.equal(beforeUser.user.isAdmin, false);

      // Admin logs in and logs out
      const adminLogin = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS })),
      );
      const adminToken = extractCookieToken(adminLogin.headers.get('Set-Cookie'));
      const adminLogout = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/auth/logout`, {
            method: 'POST',
            headers: {
              Origin: ORIGIN,
              'X-Requested-With': 'XMLHttpRequest',
              Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${adminToken}`,
            },
          }),
        ),
      );
      assert.equal(adminLogout.status, 200);
      const clearedCookie = adminLogout.headers.get('Set-Cookie') || '';
      assert.equal(clearedCookie.includes('sb-'), false);

      // Normal user Google session still works after admin logout
      const afterRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/auth/me`, {
            headers: { Authorization: `Bearer ${fakeUserJwt}` },
          }),
        ),
      );
      assert.equal(afterRes.status, 200);

      // Normal user submissions endpoint still works
      const subsRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/submissions/mine`, {
            headers: { Authorization: `Bearer ${fakeUserJwt}` },
          }),
        ),
      );
      assert.equal(subsRes.status, 200);
    });

    // 11. Unauthenticated users cannot access ANY admin API
    await runTest('11. Unauthenticated requests are rejected across all protected admin endpoints', async () => {
      const routes: Array<[string, string]> = [
        ['GET', '/api/admin/auth/session'],
        ['GET', '/api/admin/posts'],
        ['POST', '/api/admin/posts'],
        ['POST', '/api/admin/posts/test-slug/trending'],
        ['DELETE', '/api/admin/posts/test-slug'],
        ['GET', '/api/admin/media'],
        ['POST', '/api/admin/media'],
        ['POST', '/api/admin/media/upload'],
        ['DELETE', '/api/admin/media/test-id'],
        ['GET', '/api/admin/seo/health'],
        ['GET', '/api/admin/seo-reports'],
        ['POST', '/api/admin/seo-reports/sync'],
        ['POST', '/api/admin/seo/publish-workflow'],
        ['POST', '/api/admin/seo/health-check'],
        ['POST', '/api/admin/seo/retry-tasks'],
        ['GET', '/api/admin/ga4/realtime'],
        ['GET', '/api/admin/ga4/traffic'],
        ['POST', '/api/admin/gsc/submit-sitemaps'],
        ['POST', '/api/seo/invalidate-cache'],
        ['POST', '/api/admin/submissions/sub-1/approve'],
        ['POST', '/api/admin/submissions/sub-1/reject'],
        ['GET', '/api/admin/supabase/status'],
        ['GET', '/api/admin/supabase/posts'],
        ['GET', '/api/admin/supabase/table/posts'],
        ['GET', '/api/admin/supabase/table/not_allowed'],
      ];

      for (const [method, pathname] of routes) {
        const headers: Record<string, string> = {};
        if (method !== 'GET') {
          headers.Origin = ORIGIN;
          headers['X-Requested-With'] = 'XMLHttpRequest';
          headers['Content-Type'] = 'application/json';
        }
        const res = await onRequest(
          makeCtx(
            new Request(`${ORIGIN}${pathname}`, {
              method,
              headers,
              body: method === 'POST' ? '{}' : undefined,
            }),
          ),
        );
        assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${pathname}, got ${res.status}`);
      }
    });

    // 12. Existing admin dashboard API features work with valid Cloudflare admin session cookie
    await runTest('12. Admin posts, submissions approve, and supabase status succeed with valid Cloudflare admin session cookie', async () => {
      globalThis.fetch = (async (input, init) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();
        if (url.includes('/rest/v1/posts') && method === 'GET') {
          return new Response(
            JSON.stringify([
              { id: 'post-1', slug: 'post-1', title: 'Live Story', status: 'published' },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/rest/v1/posts') && method === 'PATCH') {
          const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          assert.equal(parsedBody.reviewed_by_user_id, null, 'Cloudflare admin ID must map to null UUID');
          return new Response(
            JSON.stringify([{ id: 'sub-1', slug: 'approved-story', status: 'published' }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }) as typeof fetch;

      const loginRes = await onRequest(
        makeCtx(makeLoginRequest({ username: TEST_ADMIN_USER, password: TEST_ADMIN_PASS })),
      );
      const token = extractCookieToken(loginRes.headers.get('Set-Cookie'));
      const cookie = `${ADMIN_SESSION_COOKIE_NAME}=${token}`;

      const postsRes = await onRequest(
        makeCtx(new Request(`${ORIGIN}/api/admin/posts`, { headers: { Cookie: cookie } })),
      );
      assert.equal(postsRes.status, 200);
      const postsJson = (await postsRes.json()) as { rows: Array<{ slug: string }> };
      assert.equal(postsJson.rows[0]?.slug, 'post-1');

      const statusRes = await onRequest(
        makeCtx(new Request(`${ORIGIN}/api/admin/supabase/status`, { headers: { Cookie: cookie } })),
      );
      assert.equal(statusRes.status, 200);

      const approveRes = await onRequest(
        makeCtx(
          new Request(`${ORIGIN}/api/admin/submissions/sub-1/approve`, {
            method: 'POST',
            headers: {
              Origin: ORIGIN,
              'X-Requested-With': 'XMLHttpRequest',
              Cookie: cookie,
            },
          }),
        ),
      );
      assert.equal(approveRes.status, 200);
      const approveJson = (await approveRes.json()) as { ok: boolean; row: { status: string } };
      assert.equal(approveJson.ok, true);
      assert.equal(approveJson.row.status, 'published');

      // Security check: built frontend bundle never leaks admin secret variable names
      const assetsDir = path.resolve('dist/assets');
      if (fs.existsSync(assetsDir)) {
        for (const file of fs.readdirSync(assetsDir)) {
          if (!file.endsWith('.js')) continue;
          const code = fs.readFileSync(path.join(assetsDir, file), 'utf8');
          assert.equal(code.includes('ADMIN_PASSWORD'), false, `Bundle ${file} leaked ADMIN_PASSWORD`);
          assert.equal(code.includes('ADMIN_SESSION_SECRET'), false, `Bundle ${file} leaked ADMIN_SESSION_SECRET`);
          assert.equal(code.includes('ADMIN_USERNAME'), false, `Bundle ${file} leaked ADMIN_USERNAME`);
        }
      }
    });

    console.log(`\nALL ${passed} ADMIN AUTH TESTS PASSED`);
  } finally {
    globalThis.fetch = origFetch;
  }
}

void main();
