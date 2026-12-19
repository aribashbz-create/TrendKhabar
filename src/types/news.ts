export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
  createdAt?: string;
}

export interface Tag {
  id: string;
  name: string;
  slug: string;
}

export interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categoryId: string | null;
  categorySlug: string;
  categoryName: string;
  authorUid?: string;
  authorName: string;
  authorEmail?: string;
  status: 'draft' | 'published' | 'scheduled';
  isTrending: boolean;
  isTrendingActive: boolean;
  trendingStartedAt: string | null;
  trendingExpiresAt: string | null;
  trendingStartedAtMs: number;
  trendingExpiresAtMs: number;
  trendingRemainingDays: number;
  trendingRemainingHours: number;
  isBreaking: boolean;
  isFeatured: boolean;
  editorsChoice: boolean;
  seoTitle: string;
  seoDescription: string;
  readingTimeMinutes: number;
  viewsCount: number;
  hasViewData: boolean;
  scheduledFor: string | null;
  scheduledForMs: number;
  publishedAt: string | null;
  publishedAtMs: number;
  updatedAt: string;
  createdAt: string;
  category: Category | null;
  tags: Tag[];
}

export interface SiteSettings {
  id: string;
  siteName: string;
  tagline: string;
  logoText: string;
  contactEmail: string;
  defaultSeoTitle: string;
  defaultSeoDescription: string;
  twitterHandle: string;
  commentsEnabled: boolean;
  newsletterHeading: string;
  newsletterSubheading: string;
  tickerText: string;
  footerAbout: string;
  socialLinksJson: string;
  ga4MeasurementId?: string;
  gscVerificationTag?: string;
  gscSiteUrl?: string;
}

export interface NavItem {
  id: string;
  label: string;
  href: string;
  location: 'header' | 'footer';
  displayOrder: number;
  isActive: boolean;
}

export interface MediaItem {
  id: string;
  filename: string;
  mimeType: string;
  url: string;
  driveFileId?: string;
  altText: string;
  caption: string;
  ownerUid: string;
  createdAt: string;
}

export interface ContactInquiry {
  id: string;
  ownerId: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  message: string;
  sentViaGmail: boolean;
  createdAt: string;
}

export interface Profile {
  id: string;
  uid: string;
  email: string;
  fullName: string;
  photoURL?: string | null;
  role: 'admin' | 'visitor';
  title: string;
  bio: string;
}

export interface BootstrapData {
  settings: SiteSettings | null;
  navigation: NavItem[];
  categories: Category[];
  breaking: Article[];
}

export interface HomeData {
  heroArticle: Article | null;
  secondaryFeatured: Article[];
  trending: Article[];
  latest: Article[];
  popular: Article[];
  techBusiness: Article[];
  worldNews: Article[];
  pakistanNews: Article[];
  entertainmentSports: Article[];
}

export interface AdminOverviewData {
  stats: {
    totalArticlesCount: number;
    publishedCount: number;
    draftCount: number | null;
    scheduledCount: number | null;
    activeTrendingCount: number;
    expiredTrendingCount: number;
    totalViews: number;
    articlesWithViewDataCount: number;
    articlesWithoutViewDataCount: number;
    subscriberCount: number | null;
    inquiryCount: number | null;
  };
  availability: {
    articlesLoaded: boolean;
    privatePostsAvailable: boolean;
    subscribersAvailable: boolean;
    inquiriesAvailable: boolean;
  };
  mostViewed: Article[];
  recentActivity: Article[];
}

export interface ActiveSessionRecord {
  id: string;
  sessionId: string;
  path: string;
  articleSlug: string;
  articleTitle: string;
  country: string;
  countryCode: string;
  city: string;
  source: string;
  deviceType: 'Mobile' | 'Desktop';
  lastSeenMs: number;
}

export interface PageVisitRecord {
  id: string;
  sessionId: string;
  path: string;
  articleSlug: string;
  articleTitle: string;
  country: string;
  countryCode: string;
  city: string;
  source: string;
  deviceType: 'Mobile' | 'Desktop';
  dwellSeconds: number;
  visitedAtMs: number;
}

export interface SearchConsoleKeyword {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchConsoleOverview {
  status: 'linked' | 'unlinked' | 'needs_auth' | 'error';
  siteUrl: string;
  totalClicks: number;
  totalImpressions: number;
  averageCtr: number;
  averagePosition: number;
  topKeywords: SearchConsoleKeyword[];
  pageMetrics: Record<
    string,
    { clicks: number; impressions: number; ctr: number; position: number }
  >;
  errorMessage?: string;
}

export type SponsorPlacement =
  | 'top-banner'
  | 'leaderboard'
  | 'sidebar-rect'
  | 'sidebar-tall'
  | 'in-article';

export interface SponsorBanner {
  id: string;
  title: string;
  placement: SponsorPlacement;
  imageUrl: string;
  altText: string;
  targetUrl: string;
  badgeText: string;
  isActive: boolean;
  advertiserName?: string;
  durationDays?: number;
  startAtMs?: number;
  endAtMs?: number;
  priority?: number;
  notes?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type CommentStatus = 'pending' | 'approved' | 'rejected';

export interface ArticleComment {
  id: string;
  postSlug: string;
  postTitle: string;
  authorName: string;
  body: string;
  status: CommentStatus;
  createdAt: string | null;
  updatedAt: string | null;
}
