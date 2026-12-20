import { createContext, useContext, type ReactNode } from 'react';
import type { Article, BootstrapData, Category, HomeData, Tag } from '../types/news.ts';

export interface ArticleDetailData {
  article: Article;
  related: Article[];
  trending: Article[];
  previousArticle: Article | null;
  nextArticle: Article | null;
}

export interface CategoryDetailData {
  category: Category;
  items: Article[];
  popular: Article[];
  total: number;
  page: number;
  totalPages: number;
}

export interface AuthorDetailData {
  authorName: string;
  authorSlug: string;
  authorBio: string;
  authorPhoto: string;
  items: Article[];
  total: number;
  page: number;
  totalPages: number;
}

export interface PaginatedArticlesData {
  items: Article[];
  total: number;
  page: number;
  totalPages: number;
}

export type SsrRouteData =
  | { kind: 'home'; data: HomeData }
  | { kind: 'article'; slug: string; data: ArticleDetailData | null }
  | { kind: 'category'; slug: string; page: number; data: CategoryDetailData | null }
  | { kind: 'author'; slug: string; page: number; data: AuthorDetailData | null }
  | {
      kind: 'trending';
      sort: 'newest' | 'most_viewed' | 'editors_choice';
      page: number;
      data: PaginatedArticlesData;
    }
  | { kind: 'latest'; page: number; data: PaginatedArticlesData }
  | {
      kind: 'search';
      q: string;
      categorySlug: string;
      tagSlug: string;
      page: number;
      data: PaginatedArticlesData;
      tags: Tag[];
    }
  | { kind: 'static'; pageKey: string }
  | { kind: 'not-found' };

export interface SsrPayload {
  pathname: string;
  search: string;
  nowMs: number;
  origin: string;
  bootstrap: BootstrapData;
  route: SsrRouteData;
  ga4MeasurementId?: string;
  gtmHasGa4?: boolean;
}

const SsrDataContext = createContext<SsrPayload | null>(null);

export function SsrDataProvider({
  value,
  children,
}: {
  value: SsrPayload | null;
  children: ReactNode;
}) {
  return <SsrDataContext.Provider value={value}>{children}</SsrDataContext.Provider>;
}

export function useSsrData(): SsrPayload | null {
  return useContext(SsrDataContext);
}

export function readClientSsrPayload(): SsrPayload | null {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('__TK_SSR_DATA__');
  if (!el || !el.textContent) return null;
  try {
    return JSON.parse(el.textContent) as SsrPayload;
  } catch {
    return null;
  }
}
