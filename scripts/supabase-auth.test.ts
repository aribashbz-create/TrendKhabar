import assert from 'node:assert/strict';
import { onRequest } from '../functions/[[path]].ts';
import { sanitizeSafeReturnPath } from '../src/lib/supabaseAuthClient.tsx';
import {
  resolvePublicSupabaseConfigPayload,
  verifySupabaseUserFromHeader,
  type ServerEnvMap,
} from '../server/supabaseAuth.ts';

const env: ServerEnvMap = {
  SUPABASE_URL: 'https://trendkhabar-auth-test.supabase.co',
  SUPABASE_ANON_KEY: 'public-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'server-only-service-role-key',
  AUTHORIZED_ADMIN_EMAILS: 'editor@example.com',
};

const googleUser = {
  id: 'd65a2171-81e5-4661-92bc-35ccf049f377',
  email: 'reader@example.com',
  email_confirmed_at: '2027-01-01T00:00:00.000Z',
  app_metadata: { provider: 'google', providers: ['google'] },
  user_metadata: { full_name: 'Reader' },
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function main() {
  const publicConfig = await resolvePublicSupabaseConfigPayload(env);
  assert.deepEqual(publicConfig, {
    configured: true,
    supabaseUrl: 'https://trendkhabar-auth-test.supabase.co',
    anonKey: 'public-anon-key',
    storageBucket: 'article-images',
    authProvider: 'google',
  });
  assert.equal(JSON.stringify(publicConfig).includes('server-only-service-role-key'), false);
  assert.equal(JSON.stringify(publicConfig).includes('AUTHORIZED_ADMIN_EMAILS'), false);
  console.log('PASS: public Supabase config excludes server-only credentials and admin settings');

  let authUser = googleUser;
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    if (url.pathname === '/auth/v1/user') return jsonResponse(authUser);
    if (url.pathname === '/rest/v1/admin_role_allowlist') return jsonResponse([]);
    return new Response('Unexpected auth test request', { status: 404 });
  };
  const verify = (email = 'reader@example.com') =>
    verifySupabaseUserFromHeader('Bearer header.payload.signature', {
      env: { ...env, AUTHORIZED_ADMIN_EMAILS: email === 'editor@example.com' ? email : '' },
      fetchImpl,
      skipCache: true,
    });

  const ordinaryUser = await verify();
  assert.equal(ordinaryUser?.email, 'reader@example.com');
  assert.equal(ordinaryUser?.isGoogleUser, true);
  assert.equal(ordinaryUser?.isAdmin, false);
  console.log('PASS: verified non-admin Google user is accepted without admin privileges');

  authUser = { ...googleUser, email: 'editor@example.com' };
  const adminUser = await verify('editor@example.com');
  assert.equal(adminUser?.isGoogleUser, true);
  assert.equal(adminUser?.isAdmin, true);
  console.log('PASS: configured admin remains separately authorized');

  authUser = {
    ...googleUser,
    app_metadata: { provider: 'email', providers: ['email'] },
  };
  assert.equal(await verify(), null);

  authUser = {
    ...googleUser,
    email_confirmed_at: '',
  };
  assert.equal(await verify(), null);
  console.log('PASS: non-Google and unverified sessions are rejected');

  assert.equal(sanitizeSafeReturnPath('/submit-article'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/post/sample-story'), '/post/sample-story');
  assert.equal(sanitizeSafeReturnPath('//evil.com'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/admin'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/admin/login'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/login'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/auth/callback'), '/submit-article');
  assert.equal(sanitizeSafeReturnPath('/auth/supabase-callback'), '/submit-article');
  console.log('PASS: sanitizeSafeReturnPath blocks open redirects, /admin, /login, and /auth/ routes');

  const callbackRes = await onRequest({
    request: new Request('https://www.trendkhabar.com/auth/supabase-callback?code=pkce-test-code'),
    env: {},
    next: async () => new Response('miss', { status: 404 }),
  });
  assert.equal(callbackRes.status, 200);
  assert.equal(callbackRes.headers.get('Cache-Control'), 'no-store');
  assert.equal(callbackRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  const callbackBody = await callbackRes.text();
  assert.ok(callbackBody.includes('SUPABASE_OAUTH_CALLBACK'));
  assert.ok(callbackBody.includes('/login?'));
  assert.ok(callbackBody.includes("pathOnly !== '/admin'"));
  console.log('PASS: /auth/supabase-callback handles PKCE callback with no-store, noindex, and safe redirect target');

  const ga4CallbackRes = await onRequest({
    request: new Request('https://www.trendkhabar.com/auth/callback?code=ga4-test-code'),
    env: {},
    next: async () => new Response('ga4-spa-fallback', { status: 200, headers: { 'Content-Type': 'text/html' } }),
  });
  const ga4Body = await ga4CallbackRes.text();
  assert.equal(ga4Body.includes('SUPABASE_OAUTH_CALLBACK'), false);
  console.log('PASS: /auth/callback remains separate from Supabase user OAuth callback');

  const origFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    authUser = { ...googleUser, email: 'editor@example.com' };
    const adminApiRes = await onRequest({
      request: new Request('https://www.trendkhabar.com/api/admin/posts', {
        headers: { Authorization: 'Bearer header.payload.signature' },
      }),
      env: {
        ...env,
        ADMIN_USERNAME: 'cf-admin',
        ADMIN_PASSWORD: 'cf-password-strong-123',
        ADMIN_SESSION_SECRET: 'cf-session-secret-at-least-32-chars!!',
      },
      next: async () => new Response('miss', { status: 404 }),
    });
    assert.equal(adminApiRes.status, 401);
    console.log('PASS: Supabase Google session cannot access /api/admin/* even for allowlisted email');
  } finally {
    globalThis.fetch = origFetch;
  }
}

main().catch((error) => {
  console.error('FAIL:', error);
  process.exitCode = 1;
});
