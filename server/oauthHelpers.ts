import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __tkGoogleOAuthPendingStates?: Map<string, PendingStateEntry>;
};

const pendingStates = (globalStore.__tkGoogleOAuthPendingStates ??= new Map());

export const OAUTH_STATE_COOKIE_NAME = 'tk_google_oauth_state';

export function getAppUrl(env?: Record<string, string | undefined>): string {
  const fromEnv = env !== undefined ? env['APP_URL'] : process.env['APP_URL'];
  const raw = (typeof fromEnv === 'string' && fromEnv.trim()) || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getGoogleOAuthRedirectUri(
  callbackPath = '/auth/callback',
  env?: Record<string, string | undefined>,
): string {
  return `${getAppUrl(env)}${callbackPath}`;
}

export function getExpectedOrigin(env?: Record<string, string | undefined>): string {
  return new URL(getAppUrl(env)).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  env?: Record<string, string | undefined>,
): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin(env);
  } catch {
    return false;
  }
}

export function readCookieFromHeader(
  cookieHeader: string | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== name) continue;
    const value = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createPendingOAuthState(codeVerifier: string): {
  state: string;
  nonce: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumePendingOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { codeVerifier: string } | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }
  return { codeVerifier: entry.codeVerifier };
}

export function renderOAuthCallbackHtml(
  success: boolean,
  detail?: string,
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: detail || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeDetail = (detail || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const statusText = success
    ? safeDetail || 'Google OAuth authorization completed. This window will close automatically.'
    : safeDetail || 'Google OAuth authorization failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Google OAuth Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/admin';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
