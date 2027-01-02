import assert from 'node:assert/strict';
import type { Session } from '@supabase/supabase-js';
import { onRequest } from '../functions/[[path]].ts';
import {
  cleanSupabaseOAuthCallbackUrl,
  completeSupabaseOAuthCallback,
  getSupabaseOAuthRedirectUrl,
  isSupabaseOAuthCallbackUrl,
  isSupabaseOAuthPopupMessage,
  postSupabaseOAuthCallbackToOpener,
  RETURN_TO_STORAGE_KEY,
  takeSafeOAuthReturnPath,
} from '../src/lib/supabaseOAuthCallback.ts';

const callbackSession: Session = {
  access_token: 'test-access-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 1_893_456_000,
  refresh_token: 'test-refresh-token',
  user: {
    id: 'd65a2171-81e5-4661-92bc-35ccf049f377',
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2027-01-01T00:00:00.000Z',
  },
};

async function main() {
  assert.equal(
    getSupabaseOAuthRedirectUrl('https://www.trendkhabar.com'),
    'https://www.trendkhabar.com/auth/supabase-callback',
  );
  assert.equal(
    getSupabaseOAuthRedirectUrl('https://trendkhabar.com'),
    'https://trendkhabar.com/auth/supabase-callback',
  );
  assert.equal(getSupabaseOAuthRedirectUrl('http://localhost:3000'), 'http://localhost:3000/auth/supabase-callback');
  assert.equal(isSupabaseOAuthCallbackUrl('/auth/supabase-callback', '', ''), true);
  assert.equal(isSupabaseOAuthCallbackUrl('/', '?code=oauth-code', ''), true);
  assert.equal(
    cleanSupabaseOAuthCallbackUrl('/auth/supabase-callback', '?code=secret&state=state&next=%2Fsubmit-article', ''),
    '/auth/supabase-callback?next=%2Fsubmit-article',
  );
  assert.equal(cleanSupabaseOAuthCallbackUrl('/', '?access_token=secret&refresh_token=secret', ''), '/');
  assert.equal(cleanSupabaseOAuthCallbackUrl('/', '', '#access_token=secret&refresh_token=secret'), '/');

  const callbackPage = await onRequest({
    request: new Request('https://www.trendkhabar.com/auth/supabase-callback?code=oauth-code'),
    env: {},
    next: async () =>
      new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  });
  assert.equal(callbackPage.status, 200);
  assert.match(await callbackPage.text(), /id="root"/);
  assert.equal(callbackPage.headers.get('Cache-Control'), 'no-store, private');
  console.log('PASS: callback route, production-origin redirects, and URL cleanup');

  const storedValues = new Map([[RETURN_TO_STORAGE_KEY, '/submit-article?draft=1']]);
  const storage = {
    getItem: (key: string) => storedValues.get(key) || null,
    removeItem: (key: string) => { storedValues.delete(key); },
  };
  assert.equal(takeSafeOAuthReturnPath(storage), '/submit-article?draft=1');
  assert.equal(storedValues.has(RETURN_TO_STORAGE_KEY), false);
  assert.equal(takeSafeOAuthReturnPath(storage, '//evil.example/path'), '/submit-article');
  assert.equal(takeSafeOAuthReturnPath(storage, '/auth/supabase-callback'), '/submit-article');
  console.log('PASS: safe return navigation rejects external and callback-loop destinations');

  let exchangedCode = '';
  let appliedSession: Session | null = null;
  let callbackError = '';
  const callbackAuth = {
    exchangeCodeForSession: async (code: string) => {
      exchangedCode = code;
      return { data: { session: callbackSession }, error: null };
    },
    setSession: async () => ({ data: { session: callbackSession }, error: null }),
    getSession: async () => ({ data: { session: null }, error: null }),
  };
  const applyCallbackSession = async (session: Session) => { appliedSession = session; };
  const setCallbackError = (message: string) => { callbackError = message; };

  assert.equal(
    await completeSupabaseOAuthCallback(
      '?code=direct-code',
      '',
      callbackAuth,
      applyCallbackSession,
      setCallbackError,
    ),
    true,
  );
  assert.equal(exchangedCode, 'direct-code');
  assert.equal(appliedSession, callbackSession);
  console.log('PASS: direct PKCE callback exchanges code and applies session');

  callbackError = '';
  assert.equal(
    await completeSupabaseOAuthCallback(
      '?code=expired-code',
      '',
      {
        ...callbackAuth,
        exchangeCodeForSession: async () => ({
          data: { session: null },
          error: { message: 'PKCE code verifier not found or expired' },
        }),
      },
      applyCallbackSession,
      setCallbackError,
    ),
    false,
  );
  assert.match(callbackError, /expired/);
  console.log('PASS: invalid or expired PKCE callback fails explicitly');

  let popupMessage: unknown;
  const popup = { postMessage: (message: unknown) => { popupMessage = message; } };
  postSupabaseOAuthCallbackToOpener(popup, 'https://www.trendkhabar.com', '?code=popup-code', '');
  assert.deepEqual(popupMessage, {
    type: 'SUPABASE_OAUTH_CALLBACK',
    search: '?code=popup-code',
    hash: '',
  });
  const popupWindow = {} as Window;
  assert.equal(
    isSupabaseOAuthPopupMessage(
      { origin: 'https://www.trendkhabar.com', source: popupWindow, data: popupMessage },
      'https://www.trendkhabar.com',
      popupWindow,
    ),
    true,
  );
  assert.equal(
    isSupabaseOAuthPopupMessage(
      { origin: 'https://attacker.example', source: popupWindow, data: popupMessage },
      'https://www.trendkhabar.com',
      popupWindow,
    ),
    false,
  );
  assert.equal(
    await completeSupabaseOAuthCallback(
      (popupMessage as { search: string }).search,
      (popupMessage as { hash: string }).hash,
      callbackAuth,
      applyCallbackSession,
      setCallbackError,
    ),
    true,
  );
  assert.equal(exchangedCode, 'popup-code');
  console.log('PASS: popup callback validates origin/source and exchanges code in opener');
}

main().catch((error) => {
  console.error('FAIL:', error);
  process.exitCode = 1;
});
