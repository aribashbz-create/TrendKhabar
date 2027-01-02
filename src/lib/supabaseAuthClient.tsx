import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthenticatedSupabaseUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
  isAdmin: boolean;
}

interface PublicSupabaseConfig {
  configured: boolean;
  supabaseUrl: string;
  anonKey: string;
  storageBucket: string;
}

const RETURN_TO_STORAGE_KEY = 'tk_oauth_return_to';
const CALLBACK_MESSAGE_TYPE = 'SUPABASE_OAUTH_CALLBACK';

let singletonClient: SupabaseClient | null = null;
let singletonConfig: PublicSupabaseConfig | null = null;
let configPromise: Promise<PublicSupabaseConfig> | null = null;
let latestAccessToken: string | null = null;
let latestVerifiedSupabaseAdmin = false;

const inFlightCodeExchanges = new Map<string, Promise<boolean>>();
const completedCodeExchanges = new Set<string>();

export function sanitizeSafeReturnPath(raw?: string | null, fallback = '/submit-article'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) {
    return fallback;
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0].toLowerCase().replace(/\/+$/, '') || '/';
  if (
    pathOnly === '/admin' ||
    pathOnly.startsWith('/admin/') ||
    pathOnly === '/login' ||
    pathOnly.startsWith('/login/') ||
    pathOnly === '/auth' ||
    pathOnly.startsWith('/auth/')
  ) {
    return fallback;
  }
  return trimmed;
}

async function loadPublicSupabaseConfig(): Promise<PublicSupabaseConfig> {
  if (singletonConfig) return singletonConfig;
  if (configPromise) return configPromise;

  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '')
      : '';
  const envAnonKey =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim()
      : '';

  if (envUrl && envAnonKey) {
    singletonConfig = {
      configured: true,
      supabaseUrl: envUrl,
      anonKey: envAnonKey,
      storageBucket: 'article-images',
    };
    return singletonConfig;
  }

  configPromise = (async () => {
    if (typeof fetch !== 'function' || typeof window === 'undefined') {
      return { configured: false, supabaseUrl: '', anonKey: '', storageBucket: 'article-images' };
    }
    try {
      const res = await fetch('/api/auth/supabase-config', {
        method: 'GET',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        cache: 'no-store',
      });
      if (!res.ok) {
        return { configured: false, supabaseUrl: '', anonKey: '', storageBucket: 'article-images' };
      }
      const data = (await res.json()) as Partial<PublicSupabaseConfig>;
      const resolved: PublicSupabaseConfig = {
        configured: Boolean(data.configured && data.supabaseUrl && data.anonKey),
        supabaseUrl: String(data.supabaseUrl || '').trim().replace(/\/+$/, ''),
        anonKey: String(data.anonKey || '').trim(),
        storageBucket: String(data.storageBucket || 'article-images').trim(),
      };
      singletonConfig = resolved;
      return resolved;
    } catch {
      return { configured: false, supabaseUrl: '', anonKey: '', storageBucket: 'article-images' };
    } finally {
      configPromise = null;
    }
  })();

  return configPromise;
}

export async function getSupabaseBrowserClient(): Promise<{
  client: SupabaseClient | null;
  config: PublicSupabaseConfig;
}> {
  const config = await loadPublicSupabaseConfig();
  if (!config.configured) {
    return { client: null, config };
  }
  if (!singletonClient) {
    singletonClient = createClient(config.supabaseUrl, config.anonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return { client: singletonClient, config };
}

/**
 * Returns the active Supabase access token for authenticated server API calls.
 */
export async function getSupabaseAccessToken(forceRefresh = false): Promise<string | null> {
  const { client } = await getSupabaseBrowserClient();
  if (!client) return null;
  if (forceRefresh) {
    const { data, error } = await client.auth.refreshSession();
    if (error || !data.session?.access_token) {
      latestAccessToken = null;
      return null;
    }
    latestAccessToken = data.session.access_token;
    return latestAccessToken;
  }
  const { data } = await client.auth.getSession();
  latestAccessToken = data.session?.access_token || null;
  return latestAccessToken;
}

export function getCachedSupabaseAccessToken(): string | null {
  return latestAccessToken;
}

/**
 * Returns true only when the server (/api/auth/me) verified the active
 * Supabase Google session as an authorized admin. Server endpoints still
 * independently verify every request.
 */
export function isCachedSupabaseAdminActive(): boolean {
  return Boolean(latestAccessToken && latestVerifiedSupabaseAdmin);
}

/**
 * Refreshes the active Supabase session token for authenticated API requests.
 */
export async function requireSupabaseAccessToken(): Promise<string> {
  const token = await getSupabaseAccessToken(false);
  if (!token) {
    throw new Error('Please sign in with an authorized Google admin account to continue.');
  }
  return token;
}

export async function fetchWithSupabaseAuth(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const send = async (forceRefresh: boolean): Promise<Response> => {
    const token = await getSupabaseAccessToken(forceRefresh);
    if (!token) {
      throw new Error('Please sign in with Google to continue.');
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Requested-With', 'XMLHttpRequest');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(input, {
      ...init,
      credentials: init.credentials ?? 'include',
      headers,
    });
  };

  const first = await send(false);
  if (first.status !== 401) return first;
  return send(true);
}

function buildUserFromSessionFallback(session: Session): AuthenticatedSupabaseUser | null {
  const u = session.user;
  if (!u || !u.id || !u.email) return null;
  const meta = (u.user_metadata || {}) as Record<string, unknown>;
  const appMeta = (u.app_metadata || {}) as Record<string, unknown>;
  const provider = typeof appMeta.provider === 'string' ? appMeta.provider.toLowerCase() : 'google';
  const displayName =
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    u.email.split('@')[0] ||
    'Contributor';
  const avatarUrl =
    (typeof meta.avatar_url === 'string' && meta.avatar_url.trim()) ||
    (typeof meta.picture === 'string' && meta.picture.trim()) ||
    null;

  return {
    id: u.id,
    email: u.email.trim().toLowerCase(),
    displayName,
    avatarUrl,
    provider,
    isAdmin: false, // Never assume admin without server verification
  };
}

async function fetchServerVerifiedProfile(
  accessToken: string,
): Promise<{ user: AuthenticatedSupabaseUser | null; rejected?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
      cache: 'no-store',
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      const rejected = res.status === 401 || res.status === 403;
      return {
        user: null,
        rejected,
        error: data.error || 'Unable to verify your Google session.',
      };
    }
    const data = (await res.json()) as { user?: AuthenticatedSupabaseUser };
    return { user: data.user || null };
  } catch {
    return { user: null, error: 'Unable to reach authentication server.' };
  }
}

export interface SupabaseAuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: AuthenticatedSupabaseUser | null;
  accessToken: string | null;
  authError: string;
  signingIn: boolean;
  signInWithGoogle: (returnTo?: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<AuthenticatedSupabaseUser | null>;
  completeCallbackFromUrl: (search: string, hash: string) => Promise<boolean>;
  clearAuthError: () => void;
  setAuthError: (msg: string) => void;
}

const SupabaseAuthContext = createContext<SupabaseAuthContextValue | null>(null);

export function SupabaseAuthProvider({ children }: { children: ReactNode }) {
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<AuthenticatedSupabaseUser | null>(null);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const clientRef = useRef<SupabaseClient | null>(null);
  const popupRef = useRef<Window | null>(null);
  const popupTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const applySession = useCallback(async (nextSession: Session | null) => {
    latestAccessToken = nextSession?.access_token || null;
    if (!mountedRef.current) return null;
    setSession(nextSession);

    if (!nextSession?.access_token) {
      latestVerifiedSupabaseAdmin = false;
      setUser(null);
      return null;
    }

    const { user: serverUser, rejected, error } = await fetchServerVerifiedProfile(nextSession.access_token);
    if (!mountedRef.current) return serverUser;
    if (serverUser) {
      latestVerifiedSupabaseAdmin = Boolean(serverUser.isAdmin);
      setUser(serverUser);
      setAuthError('');
      return serverUser;
    }

    if (rejected) {
      latestAccessToken = null;
      latestVerifiedSupabaseAdmin = false;
      setSession(null);
      setUser(null);
      if (clientRef.current) {
        await clientRef.current.auth.signOut().catch(() => undefined);
      }
      setAuthError(error || 'Only verified Google accounts can sign in.');
      return null;
    }

    // Keep basic display profile only if server was unreachable; never grant admin client-side.
    latestVerifiedSupabaseAdmin = false;
    const fallback = buildUserFromSessionFallback(nextSession);
    setUser(fallback);
    if (error && !fallback) {
      setAuthError(error);
    }
    return fallback;
  }, []);

  const exchangeCallbackParams = useCallback(
    async (client: SupabaseClient, search: string, hash: string): Promise<boolean> => {
      const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

      const oauthErr =
        searchParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error_description') ||
        hashParams.get('error');
      if (oauthErr) {
        if (mountedRef.current) setAuthError(oauthErr);
        return false;
      }

      const code = searchParams.get('code');
      if (code) {
        if (completedCodeExchanges.has(code)) {
          const { data } = await client.auth.getSession();
          if (data.session) {
            await applySession(data.session);
            return true;
          }
          return false;
        }
        const existingPromise = inFlightCodeExchanges.get(code);
        if (existingPromise) {
          return existingPromise;
        }
        const exchangePromise = (async () => {
          try {
            const { data, error } = await client.auth.exchangeCodeForSession(code);
            if (error || !data.session) {
              const { data: existing } = await client.auth.getSession();
              if (existing.session) {
                completedCodeExchanges.add(code);
                await applySession(existing.session);
                return true;
              }
              if (mountedRef.current) {
                setAuthError(error?.message || 'Google sign-in could not be completed.');
              }
              return false;
            }
            completedCodeExchanges.add(code);
            if (completedCodeExchanges.size > 50) {
              completedCodeExchanges.clear();
              completedCodeExchanges.add(code);
            }
            await applySession(data.session);
            return true;
          } finally {
            inFlightCodeExchanges.delete(code);
          }
        })();
        inFlightCodeExchanges.set(code, exchangePromise);
        return exchangePromise;
      }

      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token');
      if (accessToken && refreshToken) {
        const { data, error } = await client.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (error || !data.session) {
          if (mountedRef.current) {
            setAuthError(error?.message || 'Google sign-in could not be completed.');
          }
          return false;
        }
        await applySession(data.session);
        return true;
      }

      const { data } = await client.auth.getSession();
      if (data.session) {
        await applySession(data.session);
        return true;
      }
      return false;
    },
    [applySession],
  );

  useEffect(() => {
    mountedRef.current = true;
    let unsubscribe: (() => void) | null = null;

    (async () => {
      const { client, config } = await getSupabaseBrowserClient();
      if (!mountedRef.current) return;
      setConfigured(config.configured);
      clientRef.current = client;

      if (!client) {
        setLoading(false);
        return;
      }

      const { data } = await client.auth.getSession();
      if (mountedRef.current) {
        await applySession(data.session);
        setLoading(false);
      }

      const listener = client.auth.onAuthStateChange((_event, nextSession) => {
        void applySession(nextSession);
      });
      unsubscribe = () => listener.data.subscription.unsubscribe();
    })();

    return () => {
      mountedRef.current = false;
      if (unsubscribe) unsubscribe();
      if (popupTimerRef.current) {
        window.clearInterval(popupTimerRef.current);
        popupTimerRef.current = null;
      }
    };
  }, [applySession]);

  const completeCallbackFromUrl = useCallback(
    async (search: string, hash: string): Promise<boolean> => {
      const { client } = await getSupabaseBrowserClient();
      if (!client) return false;
      return exchangeCallbackParams(client, search, hash);
    },
    [exchangeCallbackParams],
  );

  const signInWithGoogle = useCallback(
    async (returnTo?: string): Promise<boolean> => {
      setAuthError('');
      const safeReturnTo = sanitizeSafeReturnPath(returnTo || window.location.pathname, '/submit-article');
      try {
        sessionStorage.setItem(RETURN_TO_STORAGE_KEY, safeReturnTo);
      } catch {
        // Ignore storage errors
      }

      const { client, config } = await getSupabaseBrowserClient();
      if (!client || !config.configured) {
        setAuthError(
          'Google sign-in is temporarily unavailable. Please try again shortly.',
        );
        return false;
      }

      setSigningIn(true);
      try {
        const redirectTo = `${window.location.origin}/auth/supabase-callback`;
        const { data, error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            skipBrowserRedirect: true,
            queryParams: {
              prompt: 'select_account',
            },
          },
        });

        if (error || !data?.url) {
          setAuthError(error?.message || 'Unable to start Google sign-in.');
          setSigningIn(false);
          return false;
        }

        const inIframe = (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();

        // Top-level browser windows can redirect directly; iframe previews must use a popup
        // because Google blocks framing with X-Frame-Options.
        if (!inIframe) {
          window.location.assign(data.url);
          return true;
        }

        const width = 520;
        const height = 660;
        const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
        const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);
        const popup = window.open(
          data.url,
          'supabase_google_oauth',
          `width=${width},height=${height},left=${left},top=${top},noopener=no`,
        );

        if (!popup) {
          setAuthError('Popup was blocked by your browser. Please allow popups and try again.');
          setSigningIn(false);
          return false;
        }

        popupRef.current = popup;

        return await new Promise<boolean>((resolve) => {
          let settled = false;

          const cleanup = () => {
            window.removeEventListener('message', onMessage);
            if (popupTimerRef.current) {
              window.clearInterval(popupTimerRef.current);
              popupTimerRef.current = null;
            }
            popupRef.current = null;
            if (mountedRef.current) setSigningIn(false);
          };

          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(ok);
          };

          const onMessage = (event: MessageEvent) => {
            if (event.origin !== window.location.origin) return;
            if (popupRef.current && event.source && event.source !== popupRef.current) return;
            const payload = event.data as { type?: string; search?: string; hash?: string } | null;
            if (!payload || payload.type !== CALLBACK_MESSAGE_TYPE) return;
            void exchangeCallbackParams(
              client,
              String(payload.search || ''),
              String(payload.hash || ''),
            ).then((ok) => finish(ok));
          };

          window.addEventListener('message', onMessage);

          popupTimerRef.current = window.setInterval(() => {
            if (popup.closed) {
              void client.auth.getSession().then(async ({ data: sessionData }) => {
                if (sessionData.session) {
                  await applySession(sessionData.session);
                  finish(true);
                } else {
                  finish(false);
                }
              });
            }
          }, 400);
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
        if (mountedRef.current) {
          setAuthError(msg);
          setSigningIn(false);
        }
        return false;
      }
    },
    [applySession, exchangeCallbackParams],
  );

  const signOut = useCallback(async () => {
    setAuthError('');
    latestAccessToken = null;
    latestVerifiedSupabaseAdmin = false;
    try {
      sessionStorage.removeItem(RETURN_TO_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    const client = clientRef.current;
    if (client) {
      await client.auth.signOut().catch(() => undefined);
    }
    if (mountedRef.current) {
      setSession(null);
      setUser(null);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return null;
    const { data } = await client.auth.getSession();
    return applySession(data.session);
  }, [applySession]);

  const clearAuthError = useCallback(() => setAuthError(''), []);

  const value = useMemo<SupabaseAuthContextValue>(
    () => ({
      configured,
      loading,
      session,
      user,
      accessToken: session?.access_token || null,
      authError,
      signingIn,
      signInWithGoogle,
      signOut,
      refreshProfile,
      completeCallbackFromUrl,
      clearAuthError,
      setAuthError,
    }),
    [
      configured,
      loading,
      session,
      user,
      authError,
      signingIn,
      signInWithGoogle,
      signOut,
      refreshProfile,
      completeCallbackFromUrl,
      clearAuthError,
    ],
  );

  return (
    <SupabaseAuthContext.Provider value={value}>{children}</SupabaseAuthContext.Provider>
  );
}

export function useSupabaseAuth(): SupabaseAuthContextValue {
  const ctx = useContext(SupabaseAuthContext);
  if (!ctx) {
    throw new Error('useSupabaseAuth must be used inside <SupabaseAuthProvider>.');
  }
  return ctx;
}
