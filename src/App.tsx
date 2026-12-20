import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { GoogleIntegrationsHead } from './components/GoogleIntegrationsHead.tsx';
import { SiteChrome } from './components/SiteChrome.tsx';
import { trackPublicPageView } from './lib/analyticsTracker.ts';
import {
  clearChunkReloadMarker,
  isChunkLoadError,
  tryReloadForChunkError,
} from './lib/chunkRecovery.ts';
import { resolveGoogleRedirectSignIn } from './lib/firebase.ts';
import { getPublicBootstrap } from './lib/newsStore.ts';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { ArticlePage } from './pages/ArticlePage.tsx';
import { AuthorPage } from './pages/AuthorPage.tsx';
import { CategoryPage } from './pages/CategoryPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { StaticPage } from './pages/StaticPage.tsx';
import { TrendingPage } from './pages/TrendingPage.tsx';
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
      <div className="w-7 h-7 rounded-full border-2 border-current border-t-transparent animate-spin" aria-label="Loading page" />
    </div>
  );
}

function isArticleRoute(pathname: string): boolean {
  return (
    pathname.startsWith('/post/') ||
    pathname.startsWith('/news/') ||
    pathname.startsWith('/article/') ||
    pathname.startsWith('/blog/')
  );
}

function AppRoutes() {
  const { pathname } = useRouter();
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);

  const loadBootstrap = useCallback(async (fromServer = false) => {
    try {
      const data = await getPublicBootstrap(fromServer ? { fromServer: true } : undefined);
      setBootstrap(data);
    } catch {
      // Handled gracefully by page components
    }
  }, []);

  const refreshBootstrapFromServer = useCallback(async () => {
    await loadBootstrap(true);
  }, [loadBootstrap]);

  useEffect(() => {
    void resolveGoogleRedirectSignIn();
    void loadBootstrap(false);
  }, [loadBootstrap]);

  useEffect(() => {
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return;
    if (isArticleRoute(pathname)) return;
    return trackPublicPageView({ path: pathname });
  }, [pathname]);

  const headIntegrations = (
    <GoogleIntegrationsHead
      ga4MeasurementId={bootstrap?.settings?.ga4MeasurementId}
      gscVerificationTag={bootstrap?.settings?.gscVerificationTag}
      pathname={pathname}
    />
  );

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return (
      <>
        {headIntegrations}
        <Suspense fallback={<RouteLoadingFallback dark />}>
          <AdminDashboardPage onRefreshBootstrap={refreshBootstrapFromServer} />
        </Suspense>
      </>
    );
  }

  let content = <HomePage bootstrap={bootstrap} />;

  if (pathname === '/' || pathname === '') {
    content = <HomePage bootstrap={bootstrap} />;
  } else if (pathname === '/trending') {
    content = <TrendingPage bootstrap={bootstrap} />;
  } else if (pathname.startsWith('/category/')) {
    const slug = decodeURIComponent(pathname.replace('/category/', '').split('/')[0]);
    content = <CategoryPage slug={slug} bootstrap={bootstrap} />;
  } else if (pathname.startsWith('/author/')) {
    const slug = decodeURIComponent(pathname.replace('/author/', '').split('/')[0]);
    content = <AuthorPage slug={slug} bootstrap={bootstrap} />;
  } else if (isArticleRoute(pathname)) {
    const slug = decodeURIComponent(
      pathname.replace(/^\/(post|news|article|blog)\//, '').split('/')[0],
    );
    content = <ArticlePage slug={slug} bootstrap={bootstrap} />;
  } else if (pathname === '/search') {
    content = <SearchPage bootstrap={bootstrap} />;
  } else if (
    pathname === '/about' ||
    pathname === '/contact' ||
    pathname === '/privacy-policy' ||
    pathname === '/terms' ||
    pathname === '/editorial-policy' ||
    pathname === '/disclaimer'
  ) {
    const key = pathname.slice(1) as
      | 'about'
      | 'contact'
      | 'privacy-policy'
      | 'terms'
      | 'editorial-policy'
      | 'disclaimer';
    content = <StaticPage pageKey={key} bootstrap={bootstrap} />;
  } else {
    content = <NotFoundPage bootstrap={bootstrap} />;
  }

  return (
    <>
      {headIntegrations}
      <SiteChrome bootstrap={bootstrap}>
        <Suspense fallback={<RouteLoadingFallback />}>{content}</Suspense>
      </SiteChrome>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RouterProvider>
        <AppRoutes />
      </RouterProvider>
    </ErrorBoundary>
  );
}
