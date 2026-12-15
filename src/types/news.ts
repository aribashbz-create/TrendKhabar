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
    publishedCount: number;
    draftCount: number;
    scheduledCount: number;
    activeTrendingCount: number;
    expiredTrendingCount: number;
    totalViews: number;
    subscriberCount: number;
    inquiryCount: number;
  };
  mostViewed: Article[];
  recentActivity: Article[];
}
