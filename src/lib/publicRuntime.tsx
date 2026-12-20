import { createContext, useContext, type ReactNode } from 'react';
import type { ArticleComment, BootstrapData, HomeData, SponsorBanner, Tag } from '../types/news.ts';
import type {
  ArticleDetailData,
  AuthorDetailData,
  CategoryDetailData,
  PaginatedArticlesData,
} from './ssrContext.tsx';

export interface PublicAuthUser {
  uid: string;
  emailVerified: boolean;
}

export interface PublicRuntimeActions {
  getPublicBootstrap?: (options?: { fromServer?: boolean }) => Promise<BootstrapData>;
  getHomeData?: () => Promise<HomeData>;
  getArticleBySlug?: (slug: string) => Promise<ArticleDetailData | null>;
  getCategoryArticles?: (opts: {
    slug: string;
    page?: number;
    limit?: number;
  }) => Promise<CategoryDetailData | null>;
  getAuthorArticles?: (opts: {
    slug: string;
    page?: number;
    limit?: number;
  }) => Promise<AuthorDetailData | null>;
  getTrendingArticles?: (opts: {
    sort?: 'newest' | 'most_viewed' | 'editors_choice';
    page?: number;
    limit?: number;
  }) => Promise<PaginatedArticlesData>;
  getLatestArticles?: (opts: { page?: number; limit?: number }) => Promise<PaginatedArticlesData>;
  searchPublicArticles?: (opts: {
    q?: string;
    categorySlug?: string;
    tagSlug?: string;
    page?: number;
    limit?: number;
  }) => Promise<PaginatedArticlesData>;
  getPublicTags?: () => Promise<Tag[]>;
  incrementArticleView?: (postId: string) => Promise<boolean>;
  getActiveSponsorBanners?: () => Promise<SponsorBanner[]>;
  getApprovedArticleComments?: (postSlug: string) => Promise<ArticleComment[]>;
  trackPublicPageView?: (input: {
    path: string;
    articleSlug?: string;
    articleTitle?: string;
  }) => () => void;
  saveContactInquiry?: (input: {
    senderName: string;
    senderEmail: string;
    subject: string;
    message: string;
  }) => Promise<boolean>;
  onAuthChange?: (cb: (user: PublicAuthUser | null) => void) => () => void;
  isArticleBookmarked?: (uid: string, slug: string) => Promise<boolean>;
  toggleArticleBookmark?: (input: {
    slug: string;
    title: string;
    categoryName: string;
    currentlyBookmarked: boolean;
  }) => Promise<boolean | null>;
  resolveRedirectSignIn?: () => Promise<void>;
}

const PublicRuntimeContext = createContext<PublicRuntimeActions>({});

export function PublicRuntimeProvider({
  value,
  children,
}: {
  value: PublicRuntimeActions;
  children: ReactNode;
}) {
  return <PublicRuntimeContext.Provider value={value}>{children}</PublicRuntimeContext.Provider>;
}

export function usePublicRuntime(): PublicRuntimeActions {
  return useContext(PublicRuntimeContext);
}
