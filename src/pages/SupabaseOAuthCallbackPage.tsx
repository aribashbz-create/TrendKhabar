import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import { useRouter } from '../lib/router.tsx';
import {
  cleanSupabaseOAuthCallbackUrl,
  isSupabaseOAuthCallbackUrl,
  postSupabaseOAuthCallbackToOpener,
  takeSafeOAuthReturnPath,
} from '../lib/supabaseOAuthCallback.ts';
import { useSupabaseAuth } from '../lib/supabaseAuthClient.tsx';

export function SupabaseOAuthCallbackPage() {
  const { navigate } = useRouter();
  const { completeCallbackFromUrl, setAuthError } = useSupabaseAuth();
  const started = useRef(false);
  const [status, setStatus] = useState('Completing Google sign-in...');

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const { pathname, search, hash, origin } = window.location;
    if (!isSupabaseOAuthCallbackUrl(pathname, search, hash)) {
      setAuthError('Google sign-in callback is missing its authorization response.');
      navigate('/login');
      return;
    }

    const cleanUrl = cleanSupabaseOAuthCallbackUrl(pathname, search, hash);
    if (window.opener && !window.opener.closed) {
      window.history.replaceState(window.history.state, '', cleanUrl);
      postSupabaseOAuthCallbackToOpener(window.opener, origin, search, hash);
      setStatus('Sign-in complete. This window can be closed.');
      window.close();
      return;
    }

    const params = new URLSearchParams(search);
    const returnTo = takeSafeOAuthReturnPath(
      window.sessionStorage,
      params.get('next'),
      '/submit-article',
    );

    void completeCallbackFromUrl(search, hash)
      .then((completed) => {
        window.history.replaceState(window.history.state, '', cleanUrl);
        if (completed) {
          navigate(returnTo);
          return;
        }
        setStatus('Google sign-in could not be completed. Please sign in again.');
        navigate(`/login?next=${encodeURIComponent(returnTo)}`);
      })
      .catch((error: unknown) => {
        window.history.replaceState(window.history.state, '', cleanUrl);
        setAuthError(error instanceof Error ? error.message : 'Google sign-in could not be completed.');
        navigate(`/login?next=${encodeURIComponent(returnTo)}`);
      });
  }, [completeCallbackFromUrl, navigate, setAuthError]);

  return (
    <main className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
      <SeoHead
        seo={{
          title: 'Completing Sign In — Trend Khabar',
          description: 'Completing Google sign-in.',
          canonicalPath: '/auth/supabase-callback',
          canonicalUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/supabase-callback`,
          noIndex: true,
          robotsContent: 'noindex, nofollow',
          ogType: 'website',
          ogTitle: 'Completing Sign In — Trend Khabar',
          ogDescription: 'Completing Google sign-in.',
          ogImage: '',
          ogUrl: `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/supabase-callback`,
          ogSiteName: 'Trend Khabar',
          twitterCard: 'summary_large_image',
          twitterTitle: 'Completing Sign In — Trend Khabar',
          twitterDescription: 'Completing Google sign-in.',
          twitterImage: '',
        }}
      />
      <Loader2 className="h-7 w-7 animate-spin text-[#F62970]" aria-hidden="true" />
      <p role="status" className="text-sm font-medium text-[#777489]">{status}</p>
    </main>
  );
}
