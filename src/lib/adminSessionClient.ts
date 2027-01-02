/**
 * Cookie-based Admin API client helpers.
 *
 * Uses the HttpOnly `tk_admin_session` cookie automatically sent by the browser
 * via same-origin credentials. Never stores passwords or session tokens in
 * localStorage, sessionStorage, or JavaScript variables. Never reads or clears
 * normal user Supabase Google OAuth sessions.
 */

let cachedAdminSessionActive = false;

export function setCachedAdminSessionActive(active: boolean): void {
  cachedAdminSessionActive = Boolean(active);
}

export function isCachedAdminSessionActive(): boolean {
  return cachedAdminSessionActive;
}

export function buildAdminRequestHeaders(initHeaders?: HeadersInit): Headers {
  const headers = new Headers(initHeaders);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

export async function fetchWithAdminSession(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    cache: init.cache ?? 'no-store',
    headers,
  });
}
