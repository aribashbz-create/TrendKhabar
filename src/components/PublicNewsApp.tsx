import { SiteChrome } from './SiteChrome.tsx';
import { ArticlePage } from '../pages/ArticlePage.tsx';
import { AuthorPage } from '../pages/AuthorPage.tsx';
import { CategoryPage } from '../pages/CategoryPage.tsx';
import { HomePage } from '../pages/HomePage.tsx';
import { LatestPage } from '../pages/LatestPage.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { SearchPage } from '../pages/SearchPage.tsx';
import { StaticPage } from '../pages/StaticPage.tsx';
import { TrendingPage } from '../pages/TrendingPage.tsx';
import type { BootstrapData } from '../types/news.ts';

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function isArticleRoute(pathname: string): boolean {
  return (
    pathname.startsWith('/post/') ||
    pathname.startsWith('/news/') ||
    pathname.startsWith('/article/') ||
    pathname.startsWith('/blog/')
  );
}

export function PublicNewsApp({
  pathname,
  bootstrap,
}: {
  pathname: string;
  bootstrap: BootstrapData | null;
}) {
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname || '/';
  let content = <HomePage bootstrap={bootstrap} />;

  if (cleanPath === '/' || cleanPath === '') {
    content = <HomePage bootstrap={bootstrap} />;
  } else if (cleanPath === '/latest') {
    content = <LatestPage bootstrap={bootstrap} />;
  } else if (cleanPath === '/trending') {
    content = <TrendingPage bootstrap={bootstrap} />;
  } else if (cleanPath.startsWith('/category/')) {
    const slug = safeDecodeSegment(cleanPath.replace('/category/', '').split('/')[0] || '').toLowerCase();
    content = <CategoryPage key={slug} slug={slug} bootstrap={bootstrap} />;
  } else if (cleanPath.startsWith('/author/')) {
    const slug = safeDecodeSegment(cleanPath.replace('/author/', '').split('/')[0] || '').toLowerCase();
    content = <AuthorPage key={slug} slug={slug} bootstrap={bootstrap} />;
  } else if (isArticleRoute(cleanPath)) {
    const slug = safeDecodeSegment(
      cleanPath.replace(/^\/(post|news|article|blog)\//, '').split('/')[0] || '',
    ).toLowerCase();
    content = <ArticlePage key={slug} slug={slug} bootstrap={bootstrap} />;
  } else if (cleanPath === '/search') {
    content = <SearchPage bootstrap={bootstrap} />;
  } else if (
    cleanPath === '/about' ||
    cleanPath === '/contact' ||
    cleanPath === '/privacy-policy' ||
    cleanPath === '/terms' ||
    cleanPath === '/editorial-policy' ||
    cleanPath === '/disclaimer'
  ) {
    const key = cleanPath.slice(1) as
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

  return <SiteChrome bootstrap={bootstrap}>{content}</SiteChrome>;
}
