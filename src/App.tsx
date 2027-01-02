import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GoogleIntegrationsHead } from './components/GoogleIntegrationsHead.tsx';
import { isArticleRoute, PublicNewsApp } from './components/PublicNewsApp.tsx';
import { trackPublicPageView } from './lib/analyticsTracker.ts';
import {
  clearChunkReloadMarker,
  isChunkLoadError,
  tryReloadForChunkError,
} from './lib/chunkRecovery.ts';
import {
  getActiveSponsorBanners,
  getApprovedArticleComments,
  getArticleBySlug,
  getAuthorArticles,
  getCategoryArticles,
  getHomeData,
  getLatestArticles,
  getPublicBootstrap,
  getPublicTags,
  getTrendingArticles,
  incrementArticleView,
  searchPublicArticles,
  seedPublicStoreFromSsr,
} from './lib/newsStore.ts';
import { PublicRuntimeProvider, type PublicRuntimeActions } from './lib/publicRuntime.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { SsrDataProvider, type SsrPayload } from './lib/ssrContext.tsx';
import { SupabaseAuthProvider, useSupabaseAuth } from './lib/supabaseAuthClient.tsx';
import { isSupabaseOAuthCallbackUrl } from './lib/supabaseOAuthCallback.ts';
import { SupabaseOAuthCallbackPage } from './pages/SupabaseOAuthCallbackPage.tsx';
import type { BootstrapData } from './types/news.ts';

function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      const mod = await importer();
      clearChunkReloadMarker();
      return mod;
    } catch (err) {
      if (isChunkLoadError(err) && tryReloadForChunkError()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}

const AdminDashboardPage = lazyWithRetry(() =>
  import('./pages/AdminDashboardPage.tsx').then((m) => ({ default: m.AdminDashboardPage })),
);

const AdminLoginPage = lazyWithRetry(() =>
  import('./pages/AdminLoginPage.tsx').then((m) => ({ default: m.AdminLoginPage })),
);

function RouteLoadingFallback({ dark = false }: { dark?: boolean }) {
  return (
    <div
      className={`min-h-[60vh] flex items-center justify-center px-6 ${
        dark ? 'bg-[#F5F5F7] text-[#6E6E73]' : 'bg-[#F5F4FA] text-[#777489]'
      }`}
    >
      <div
        className="w-7 h-7 rounded-full border-2 border-current border-t-transparent animate-spin"
        aria-label="Loading page"
      />
    </div>
  );
}

function AppRoutes({ initialBootstrap }: { initialBootstrap: BootstrapData | null }) {
  const { pathname, search } = useRouter();
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(initialBootstrap);

  const loadBootstrap = useCallback(async (fromServer = false) => {
    try {
      const data = await getPublicBootstrap(fromServer ? { fromServer: true } : undefined);
      setBootstrap(data);
    } catch {
      // Handled gracefully by SSR payload or page components
    }
  }, []);

  const refreshBootstrapFromServer = useCallback(async () => {
    await loadBootstrap(true);
  }, [loadBootstrap]);

  useEffect(() => {
    const hasSsrBootstrap = Boolean(
      initialBootstrap?.settings && initialBootstrap.categories.length > 0,
    );
    if (!hasSsrBootstrap) {
      void loadBootstrap(false);
    }
  }, [initialBootstrap, loadBootstrap]);

  useEffect(() => {
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return;
    if (pathname === '/login' || pathname === '/auth/supabase-callback') return;
    if (
      isSupabaseOAuthCallbackUrl(
        pathname,
        search,
        typeof window !== 'undefined' ? window.location.hash : '',
      )
    ) return;
    if (isArticleRoute(pathname)) return;
    return trackPublicPageView({ path: pathname });
  }, [pathname, search]);

  if (
    pathname !== '/admin' &&
    !pathname.startsWith('/admin/') &&
    isSupabaseOAuthCallbackUrl(
      pathname,
      search,
      typeof window !== 'undefined' ? window.location.hash : '',
    )
  ) {
    return <SupabaseOAuthCallbackPage />;
  }

  const normalizedPathname = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname || '/';
  if (normalizedPathname === '/admin/login') {
    return (
      <Suspense fallback={<RouteLoadingFallback dark />}>
        <AdminLoginPage />
      </Suspense>
    );
  }

  if (normalizedPathname === '/admin' || normalizedPathname.startsWith('/admin/')) {
    return (
      <Suspense fallback={<RouteLoadingFallback dark />}>
        <AdminDashboardPage onRefreshBootstrap={refreshBootstrapFromServer} />
      </Suspense>
    );
  }

  return (
    <>
      <GoogleIntegrationsHead
        ga4MeasurementId={bootstrap?.settings?.ga4MeasurementId}
        gscVerificationTag={bootstrap?.settings?.gscVerificationTag}
        pathname={pathname}
      />
      <PublicNewsApp pathname={pathname} bootstrap={bootstrap} />
    </>
  );
}

function AppWithRuntime({ initialSsrData }: { initialSsrData: SsrPayload | null }) {
  const { user, signInWithGoogle } = useSupabaseAuth();

  const runtimeActions = useMemo<PublicRuntimeActions>(
    () => ({
      getPublicBootstrap,
      getHomeData,
      getArticleBySlug,
      getCategoryArticles,
      getAuthorArticles,
      getTrendingArticles,
      getLatestArticles,
      searchPublicArticles,
      getPublicTags,
      incrementArticleView,
      getActiveSponsorBanners,
      getApprovedArticleComments,
      trackPublicPageView,
      saveContactInquiry: async () => false,
      onAuthChange: (cb) => {
        cb(user ? { uid: user.id, emailVerified: true } : null);
        return () => {};
      },
      isArticleBookmarked: async () => false,
      toggleArticleBookmark: async () => {
        if (!user) {
          await signInWithGoogle();
          return null;
        }
        return false;
      },
      resolveRedirectSignIn: async () => undefined,
    }),
    [user, signInWithGoogle],
  );

  return (
    <PublicRuntimeProvider value={runtimeActions}>
      <RouterProvider
        initialPathname={initialSsrData?.pathname ?? '/'}
        initialSearch={initialSsrData?.search ?? ''}
      >
        <AppRoutes initialBootstrap={initialSsrData?.bootstrap ?? null} />
      </RouterProvider>
    </PublicRuntimeProvider>
  );
}

export default function App({ initialSsrData = null }: { initialSsrData?: SsrPayload | null }) {
  const lastSeededSsrRef = useRef<SsrPayload | null | undefined>(undefined);
  if (lastSeededSsrRef.current !== initialSsrData) {
    lastSeededSsrRef.current = initialSsrData;
    seedPublicStoreFromSsr(initialSsrData);
  }

  return (
    <ErrorBoundary>
      <SsrDataProvider value={initialSsrData}>
        <SupabaseAuthProvider>
          <AppWithRuntime initialSsrData={initialSsrData} />
        </SupabaseAuthProvider>
      </SsrDataProvider>
    </ErrorBoundary>
  );
}
