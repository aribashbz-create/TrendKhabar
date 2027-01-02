import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import { useRouter, Link } from '../lib/router.tsx';
import { sanitizeSafeReturnPath, useSupabaseAuth } from '../lib/supabaseAuthClient.tsx';
import type { BootstrapData } from '../types/news.ts';

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function LoginPage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const { search, navigate } = useRouter();
  const {
    configured,
    loading,
    user,
    authError,
    signingIn,
    signInWithGoogle,
    completeCallbackFromUrl,
  } = useSupabaseAuth();
  const [handlingCallback, setHandlingCallback] = useState(false);
  const processedCallbackKeyRef = useRef<string | null>(null);

  const nextPath = useMemo(() => {
    const params = new URLSearchParams(search || '');
    return sanitizeSafeReturnPath(params.get('next'), '/submit-article');
  }, [search]);

  useEffect(() => {
    const rawHash = typeof window !== 'undefined' ? window.location.hash || '' : '';
    const params = new URLSearchParams(search || '');
    const hashParams = new URLSearchParams(rawHash.startsWith('#') ? rawHash.slice(1) : rawHash);
    const hasCallbackSignal = Boolean(
      params.get('oauth_complete') === '1' ||
        params.get('code') ||
        params.get('error') ||
        params.get('error_description') ||
        hashParams.get('access_token') ||
        hashParams.get('error') ||
        hashParams.get('error_description'),
    );
    if (!hasCallbackSignal) return;

    const callbackKey = `${search || ''}#${rawHash}`;
    if (processedCallbackKeyRef.current === callbackKey) return;
    processedCallbackKeyRef.current = callbackKey;

    setHandlingCallback(true);
    void completeCallbackFromUrl(search || '', rawHash).finally(() => {
      if (typeof window !== 'undefined') {
        const cleanedParams = new URLSearchParams();
        const safeNext = params.get('next');
        if (safeNext) cleanedParams.set('next', sanitizeSafeReturnPath(safeNext, '/submit-article'));
        const qs = cleanedParams.toString();
        window.history.replaceState({}, '', `/login${qs ? `?${qs}` : ''}`);
      }
      setHandlingCallback(false);
    });
  }, [search, completeCallbackFromUrl]);

  useEffect(() => {
    if (!loading && !handlingCallback && user) {
      navigate(nextPath, { replace: true });
    }
  }, [loading, handlingCallback, user, nextPath, navigate]);

  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';

  return (
    <div className="max-w-lg mx-auto px-4 sm:px-6 py-16 bg-[#FFFFFF]">
      <SeoHead
        seo={{
          title: `Sign In — ${siteName}`,
          description: `Sign in with Google to access ${siteName} contributor tools.`,
          canonicalPath: '/login',
          canonicalUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}/login`,
          noIndex: true,
          robotsContent: 'noindex, nofollow',
          ogType: 'website',
          ogTitle: `Sign In — ${siteName}`,
          ogDescription: `Sign in with Google to access ${siteName} contributor tools.`,
          ogImage: '',
          ogUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}/login`,
          ogSiteName: siteName,
          twitterCard: 'summary_large_image',
          twitterTitle: `Sign In — ${siteName}`,
          twitterDescription: `Sign in with Google to access ${siteName} contributor tools.`,
          twitterImage: '',
        }}
      />

      <div className="aurora-card p-8 sm:p-10 text-center space-y-6">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-[#F62970]/10 text-[#F62970] flex items-center justify-center">
          <ShieldCheck className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="font-headline text-[28px] sm:text-[32px] font-black tracking-[-0.02em] text-[#17152B]">
            Sign in to {siteName}
          </h1>
          <p className="text-[15px] text-[#777489] leading-relaxed">
            Use your Google account to submit articles and track editorial review status.
            Your email address is kept private and never displayed publicly.
          </p>
        </div>

        {authError && (
          <div
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-left text-xs font-medium text-rose-700 flex items-start gap-2"
            role="alert"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        {!loading && !configured && !authError && (
          <div
            className="rounded-2xl border border-black/10 bg-[#F5F4FA] px-4 py-3 text-left text-xs text-[#777489]"
            role="status"
          >
            Google sign-in is temporarily unavailable. Please try again shortly.
          </div>
        )}

        <div className="pt-1">
          <button
            type="button"
            disabled={loading || signingIn || handlingCallback || !configured}
            onClick={() => void signInWithGoogle(nextPath)}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-3 px-6 py-3 rounded-full border border-black/15 bg-white hover:bg-[#F5F4FA] text-[15px] font-semibold text-[#17152B] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading || signingIn || handlingCallback ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Connecting to Google...</span>
              </>
            ) : (
              <>
                <GoogleMark />
                <span>Continue with Google</span>
              </>
            )}
          </button>
        </div>

        <p className="text-[11px] text-[#777489]">
          Google sign-in is the only supported authentication method.
        </p>

        <div className="pt-3 border-t border-black/8">
          <Link to="/" className="text-xs font-semibold text-[#F62970] hover:underline">
            Back to {siteName}
          </Link>
        </div>
      </div>
    </div>
  );
}
