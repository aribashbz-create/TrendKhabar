import type { Session } from '@supabase/supabase-js';

export const RETURN_TO_STORAGE_KEY = 'tk_oauth_return_to';
export const CALLBACK_MESSAGE_TYPE = 'SUPABASE_OAUTH_CALLBACK';

export function sanitizeSafeReturnPath(raw?: string | null, fallback = '/submit-article'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) {
    return fallback;
  }
  const parsed = new URL(trimmed, 'https://trendkhabar.invalid');
  if (
    parsed.pathname.replace(/\/+$/, '') === '/auth/supabase-callback' ||
    ['code', 'error', 'error_description', 'error_code', 'oauth_complete'].some((key) =>
      parsed.searchParams.has(key),
    )
  ) {
    return fallback;
  }
  return trimmed;
}

export function getSupabaseOAuthRedirectUrl(origin: string): string {
  return new URL('/auth/supabase-callback', origin).toString();
}

export function isSupabaseOAuthCallbackUrl(
  pathname = '',
  search = '',
  hash = '',
): boolean {
  if ((pathname || '').replace(/\/+$/, '') === '/auth/supabase-callback') return true;
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  return ['code', 'error', 'error_description', 'error_code', 'access_token', 'refresh_token', 'oauth_complete']
    .some((key) => searchParams.has(key) || hashParams.has(key));
}

export function cleanSupabaseOAuthCallbackUrl(pathname: string, search: string, hash: string): string {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  for (const key of [
    'code',
    'state',
    'error',
    'error_description',
    'error_code',
    'oauth_complete',
    'access_token',
    'refresh_token',
    'provider_token',
    'token_type',
    'expires_in',
    'expires_at',
  ]) {
    searchParams.delete(key);
  }

  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const hasHashAuthParams = ['access_token', 'refresh_token', 'error', 'error_description', 'error_code']
    .some((key) => hashParams.has(key));
  const safeHash = hasHashAuthParams ? '' : hash;
  const query = searchParams.toString();
  return `${pathname}${query ? `?${query}` : ''}${safeHash}`;
}

export function takeSafeOAuthReturnPath(
  storage: Pick<Storage, 'getItem' | 'removeItem'>,
  queryNext?: string | null,
  fallback = '/submit-article',
): string {
  let stored: string | null = null;
  try {
    stored = storage.getItem(RETURN_TO_STORAGE_KEY);
    storage.removeItem(RETURN_TO_STORAGE_KEY);
  } catch {
    // The callback can still use the query return path when storage is unavailable.
  }
  return sanitizeSafeReturnPath(queryNext || stored, fallback);
}

export interface OAuthCallbackAuth {
  exchangeCodeForSession: (code: string) => Promise<{
    data: { session: Session | null };
    error: { message: string } | null;
  }>;
  setSession: (tokens: { access_token: string; refresh_token: string }) => Promise<{
    data: { session: Session | null };
    error: { message: string } | null;
  }>;
  getSession: () => Promise<{
    data: { session: Session | null };
    error: { message: string } | null;
  }>;
}

export async function completeSupabaseOAuthCallback(
  search: string,
  hash: string,
  auth: OAuthCallbackAuth,
  applySession: (session: Session) => Promise<unknown>,
  setError: (message: string) => void,
): Promise<boolean> {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

  const oauthError =
    searchParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error_description') ||
    hashParams.get('error');
  if (oauthError) {
    setError(oauthError);
    return false;
  }

  try {
    const code = searchParams.get('code');
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token');
    const result = code
      ? await auth.exchangeCodeForSession(code)
      : accessToken && refreshToken
        ? await auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
        : await auth.getSession();

    if ('error' in result && result.error) {
      setError(result.error.message || 'Google sign-in could not be completed.');
      return false;
    }
    if (!result.data.session) {
      setError('Google sign-in could not be completed. Please try again.');
      return false;
    }
    await applySession(result.data.session);
    return true;
  } catch (error) {
    setError(error instanceof Error ? error.message : 'Google sign-in could not be completed.');
    return false;
  }
}

export function isSupabaseOAuthPopupMessage(
  event: Pick<MessageEvent, 'origin' | 'source' | 'data'>,
  expectedOrigin: string,
  expectedPopup: Window | null,
): boolean {
  if (event.origin !== expectedOrigin || !expectedPopup || event.source !== expectedPopup) return false;
  const payload = event.data as { type?: string } | null;
  return payload?.type === CALLBACK_MESSAGE_TYPE;
}

export function postSupabaseOAuthCallbackToOpener(
  opener: Pick<Window, 'postMessage'>,
  origin: string,
  search: string,
  hash: string,
): void {
  opener.postMessage({ type: CALLBACK_MESSAGE_TYPE, search, hash }, origin);
}
