import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import test from 'node:test';
import { onRequest } from '../functions/[[path]].ts';
import firebaseConfig from '../firebase-applet-config.json';

const username = 'test-admin';
const password = 'test-password-only';
const sessionSecret = 'test-session-secret-that-is-at-least-32-characters';

function makeContext(path: string, init: RequestInit = {}, env: Record<string, string | undefined> = {}) {
  const request = new Request(`https://www.trendkhabar.com${path}`, init);
  return {
    request,
    env,
    next: async () => new Response('<html><head></head><body></body></html>', {
      headers: { 'Content-Type': 'text/html' },
    }),
  };
}

function loginContext(ip: string, body: unknown, env: Record<string, string | undefined>) {
  return makeContext('/api/auth/login', {
    method: 'POST',
    headers: {
      Origin: 'https://www.trendkhabar.com',
      'CF-Connecting-IP': ip,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  }, env);
}

test('Cloudflare login rejects bad credentials, missing bridge credentials, and foreign origins', async () => {
  const env = { ADMIN_USERNAME: username, ADMIN_PASSWORD: password, SESSION_SECRET: sessionSecret };
  const invalid = await onRequest(loginContext('192.0.2.11', { username, password: 'wrong' }, env));
  assert.equal(invalid.status, 401);

  const missingBridge = await onRequest(loginContext('192.0.2.12', { username, password }, env));
  assert.equal(missingBridge.status, 503);
  assert.match((await missingBridge.json() as { error: string }).error, /FIREBASE_SERVICE_ACCOUNT_JSON/);

  const crossOrigin = makeContext('/api/auth/login', {
    method: 'POST',
    headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  }, env);
  assert.equal((await onRequest(crossOrigin)).status, 403);
});

test('Cloudflare login signs a bounded Firebase admin token and a verifiable session cookie', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serviceAccount = {
    project_id: firebaseConfig.projectId,
    client_email: `test-service-account@${firebaseConfig.projectId}.iam.gserviceaccount.com`,
    private_key_id: 'test-key-id',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
  const env = {
    ADMIN_USERNAME: username,
    ADMIN_PASSWORD: password,
    SESSION_SECRET: sessionSecret,
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
  };
  const response = await onRequest(loginContext('192.0.2.13', { username, password }, env));
  assert.equal(response.status, 200);
  const data = await response.json() as { authenticated: boolean; firebaseCustomToken: string };
  assert.equal(data.authenticated, true);

  const [header, payload, signature] = data.firebaseCustomToken.split('.');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${header}.${payload}`);
  verifier.end();
  assert.equal(verifier.verify(publicKey, Buffer.from(signature || '', 'base64url')), true);
  const claims = JSON.parse(Buffer.from(payload || '', 'base64url').toString('utf8')) as Record<string, unknown>;
  assert.equal(claims.uid, `cloudflare-admin-${firebaseConfig.projectId}`);
  assert.equal(claims.email, undefined);
  assert.equal(claims.email_verified, undefined);
  assert.ok(claims.claims && typeof claims.claims === 'object');
  const customClaims = claims.claims as Record<string, unknown>;
  assert.equal(customClaims.cloudflare_admin, true);
  assert.equal(typeof customClaims.cloudflare_admin_exp, 'number');
  assert.equal(customClaims.cloudflare_admin_username, username);

  const cookie = response.headers.get('Set-Cookie') || '';
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Max-Age=28800/);

  const session = await onRequest(makeContext('/api/auth/session', {
    headers: { Cookie: cookie.split(';')[0] || '' },
  }, env));
  assert.equal(session.status, 200);
  assert.equal((await session.json() as { authenticated: boolean }).authenticated, true);

  const invalidation = await onRequest(makeContext('/api/seo/invalidate-cache', {
    method: 'POST',
    headers: { Origin: 'https://www.trendkhabar.com', Cookie: cookie.split(';')[0] || '' },
  }, env));
  assert.equal(invalidation.status, 200);

  const unauthorized = await onRequest(makeContext('/api/seo/invalidate-cache', {
    method: 'POST',
    headers: { Origin: 'https://www.trendkhabar.com' },
  }, env));
  assert.equal(unauthorized.status, 401);
});
