import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { SiteChrome } from './components/SiteChrome.tsx';
import { getPublicBootstrap } from './lib/newsStore.ts';
import { RouterProvider, useRouter } from './lib/router.tsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.tsx';
import { ArticlePage } from './pages/ArticlePage.tsx';
import { CategoryPage } from './pages/CategoryPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { StaticPage } from './pages/StaticPage.tsx';
import { TrendingPage } from './pages/TrendingPage.tsx';
import type { BootstrapData } from './types/news.ts';

function AppRoutes() {
  const { pathname } = useRouter();
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await getPublicBootstrap();
      setBootstrap(data);
    } catch {
      // Handled gracefully by page components
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return <AdminDashboardPage onRefreshBootstrap={loadBootstrap} />;
  }

  let content = <HomePage bootstrap={bootstrap} />;

  if (pathname === '/' || pathname === '') {
    content = <HomePage bootstrap={bootstrap} />;
  } else if (pathname === '/trending') {
    content = <TrendingPage bootstrap={bootstrap} />;
  } else if (pathname.startsWith('/category/')) {
    const slug = decodeURIComponent(pathname.replace('/category/', '').split('/')[0]);
    content = <CategoryPage slug={slug} bootstrap={bootstrap} />;
  } else if (
    pathname.startsWith('/post/') ||
    pathname.startsWith('/news/') ||
    pathname.startsWith('/article/') ||
    pathname.startsWith('/blog/')
  ) {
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
  }

  return <SiteChrome bootstrap={bootstrap}>{content}</SiteChrome>;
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
