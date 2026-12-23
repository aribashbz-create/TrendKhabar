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
  auth,
  fetchSavedBookmarks,
  googleFirebaseSignIn,
  initWorkspaceAuth,
  resolveGoogleRedirectSignIn,
  saveArticleBookmark,
  deleteSavedBookmark,
} from './lib/firebase.ts';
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
  saveContactInquiryRecord,
  searchPublicArticles,
  seedPublicStoreFromSsr,
} from './lib/newsStore.ts';
import { PublicRuntimeProvider, type PublicRuntimeActions } from './lib/publicRuntime.tsx';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { SsrDataProvider, type SsrPayload } from './lib/ssrContext.tsx';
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
  const { pathname } = useRouter();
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
    void resolveGoogleRedirectSignIn();
    const hasSsrBootstrap = Boolean(
      initialBootstrap?.settings && initialBootstrap.categories.length > 0,
    );
    if (!hasSsrBootstrap) {
      void loadBootstrap(false);
    }
  }, [initialBootstrap, loadBootstrap]);

  useEffect(() => {
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return;
    if (isArticleRoute(pathname)) return;
    return trackPublicPageView({ path: pathname });
  }, [pathname]);

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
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

export default function App({ initialSsrData = null }: { initialSsrData?: SsrPayload | null }) {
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
      saveContactInquiry: async (input) => {
        const current = auth.currentUser;
        if (!current) return false;
        await saveContactInquiryRecord(current, {
          ...input,
          sentViaGmail: false,
        });
        return true;
      },
      onAuthChange: (cb) =>
        initWorkspaceAuth(
          (user) => cb({ uid: user.uid, emailVerified: Boolean(user.emailVerified) }),
          () => cb(null),
        ),
      isArticleBookmarked: async (uid, slug) => {
        const items = await fetchSavedBookmarks(uid);
        return items.some((b) => b.articleSlug === slug);
      },
      toggleArticleBookmark: async (input) => {
        let currentUser = auth.currentUser;
        if (!currentUser) {
          const signInRes = await googleFirebaseSignIn();
          if (!signInRes) return null;
          currentUser = signInRes.user;
        }
        if (input.currentlyBookmarked) {
          await deleteSavedBookmark(currentUser.uid, input.slug);
          return false;
        }
        await saveArticleBookmark(currentUser.uid, {
          articleSlug: input.slug,
          articleTitle: input.title,
          categoryName: input.categoryName,
        });
        return true;
      },
      resolveRedirectSignIn: async () => {
        await resolveGoogleRedirectSignIn();
      },
    }),
    [],
  );

  const lastSeededSsrRef = useRef<SsrPayload | null | undefined>(undefined);
  if (lastSeededSsrRef.current !== initialSsrData) {
    lastSeededSsrRef.current = initialSsrData;
    seedPublicStoreFromSsr(initialSsrData);
  }

  return (
    <ErrorBoundary>
      <SsrDataProvider value={initialSsrData}>
        <PublicRuntimeProvider value={runtimeActions}>
          <RouterProvider
            initialPathname={initialSsrData?.pathname ?? '/'}
            initialSearch={initialSsrData?.search ?? ''}
          >
            <AppRoutes initialBootstrap={initialSsrData?.bootstrap ?? null} />
          </RouterProvider>
        </PublicRuntimeProvider>
      </SsrDataProvider>
    </ErrorBoundary>
  );
}
