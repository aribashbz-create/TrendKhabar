import { SiteChrome } from './SiteChrome.tsx';
import { ArticlePage } from '../pages/ArticlePage.tsx';
import { AuthorPage } from '../pages/AuthorPage.tsx';
import { CategoryPage } from '../pages/CategoryPage.tsx';
import { HomePage } from '../pages/HomePage.tsx';
import { LatestPage } from '../pages/LatestPage.tsx';
import { LoginPage } from '../pages/LoginPage.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { SearchPage } from '../pages/SearchPage.tsx';
import { StaticPage } from '../pages/StaticPage.tsx';
import { SubmitArticlePage } from '../pages/SubmitArticlePage.tsx';
import { TrendingPage } from '../pages/TrendingPage.tsx';
import type { BootstrapData } from '../types/news.ts';

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const ARTICLE_ROUTE_PREFIX_RE =
  /^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\//i;
const ARTICLE_ROUTE_SLUG_RE =
  /^\/(?:post|posts|news|article|articles|blog|story|stories|dispatch|dispatches)\/([^/]+)/i;

export function isArticleRoute(pathname: string): boolean {
  return ARTICLE_ROUTE_PREFIX_RE.test(pathname);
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
    const slugMatch = cleanPath.match(ARTICLE_ROUTE_SLUG_RE);
    const slug = safeDecodeSegment(slugMatch?.[1] || '').toLowerCase();
    content = <ArticlePage key={slug} slug={slug} bootstrap={bootstrap} />;
  } else if (cleanPath === '/search') {
    content = <SearchPage bootstrap={bootstrap} />;
  } else if (cleanPath === '/login') {
    content = <LoginPage bootstrap={bootstrap} />;
  } else if (cleanPath === '/submit-article') {
    content = <SubmitArticlePage bootstrap={bootstrap} />;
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
