export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
  createdAt?: string;
  postCount?: number;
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
  authorBio?: string;
  authorPhoto?: string;
  authorEmail?: string;
  status: 'draft' | 'published' | 'scheduled' | 'pending' | 'rejected';
  isGuestPost?: boolean;
  isUserSubmission?: boolean;
  submittedByUserId?: string | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string;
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
  defaultAuthorName?: string;
  defaultAuthorBio?: string;
  defaultAuthorPhoto?: string;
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
  activeSponsors?: SponsorBanner[];
  latestPublishedAtMs?: number;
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

export type ConnectionStatusKind =
  | 'connected'
  | 'unconfigured'
  | 'invalid_credentials'
  | 'permission_denied'
  | 'api_unavailable'
  | 'error';

export type ReportSectionStatus =
  | 'ok'
  | 'unconfigured'
  | 'invalid_credentials'
  | 'permission_denied'
  | 'api_unavailable'
  | 'not_synced'
  | 'error';

export type GoogleEnvVarName =
  | 'GOOGLE_OAUTH_CLIENT_ID'
  | 'GOOGLE_OAUTH_CLIENT_SECRET'
  | 'GOOGLE_OAUTH_REFRESH_TOKEN'
  | 'GOOGLE_SERVICE_ACCOUNT_JSON'
  | 'GA4_PROPERTY_ID'
  | 'GA4_MEASUREMENT_ID'
  | 'GSC_SITE_URL'
  | 'CRON_SECRET'
  | 'APP_URL';

export type EnvPresenceDiagnostics = Record<GoogleEnvVarName, boolean>;

export interface GoogleIntegrationHealth {
  authMode?: 'oauth' | 'service_account' | 'none';
  oauthConfigured?: boolean;
  oauthValid?: boolean;
  oauthError?: string | null;
  serviceAccountConfigured: boolean;
  serviceAccountValid?: boolean;
  serviceAccountEmail: string | null;
  serviceAccountProjectId?: string | null;
  serviceAccountError: string | null;
  ga4PropertyId: string;
  ga4PropertyIdValid?: boolean;
  ga4MeasurementId: string;
  gtmContainerId: string;
  gtmHasGa4: boolean;
  gtmDetectedIds: string[];
  ga4Status: ConnectionStatusKind;
  ga4Message: string;
  gscSiteUrl: string;
  gscSiteUrlSource?: 'env' | 'settings' | 'default';
  gscPermissionLevel?: string | null;
  gscStatus: ConnectionStatusKind;
  gscMessage: string;
  cronSecretConfigured?: boolean;
  appUrlConfigured?: boolean;
  envDiagnostics?: EnvPresenceDiagnostics;
  checkedAtMs: number;
}

export interface Ga4RealtimeSnapshot {
  status: ReportSectionStatus;
  message: string;
  activeUsers: number;
  topPages: Array<{ path: string; title: string; activeUsers: number }>;
  topCountries: Array<{ country: string; activeUsers: number }>;
  devices: Array<{ device: string; activeUsers: number }>;
  fetchedAtMs: number;
}

export interface Ga4PeriodStats {
  views: number;
  users: number;
  sessions: number;
}

export interface Ga4TrafficSnapshot {
  status: ReportSectionStatus;
  message: string;
  periods: {
    today: Ga4PeriodStats;
    last7d: Ga4PeriodStats;
    last28d: Ga4PeriodStats;
  };
  topArticles: Array<{
    path: string;
    title: string;
    views: number;
    users: number;
    avgEngagementSeconds: number;
  }>;
  sources: Array<{
    source: string;
    sessions: number;
    users: number;
    views: number;
  }>;
  countries: Array<{
    country: string;
    countryCode: string;
    users: number;
    views: number;
  }>;
  devices: Array<{
    device: string;
    users: number;
    views: number;
  }>;
  syncedAtMs: number;
}

export interface GscSearchAnalyticsSnapshot {
  status: ReportSectionStatus;
  message: string;
  totals: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  };
  daily: Array<{
    date: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  topQueries: Array<{
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  topPages: Array<{
    page: string;
    path: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  /** Search-demand intersections by exact query, landing page and country. */
  queryPageRows: Array<{
    query: string;
    page: string;
    path: string;
    country: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>;
  countries: Array<{
    country: string;
    clicks: number;
    impressions: number;
  }>;
  devices: Array<{
    device: string;
    clicks: number;
    impressions: number;
  }>;
  syncedAtMs: number;
}

export type ArticleIndexingStatusKind =
  | 'indexed'
  | 'crawled-not-indexed'
  | 'discovered-not-indexed'
  | 'errors'
  | 'pending';

export type ArticleSeoStatusLabel =
  | 'Published'
  | 'Sitemap Included'
  | 'Google Discovered'
  | 'Indexed'
  | 'Not Indexed'
  | 'Crawling Issue'
  | 'Technical SEO Issue'
  | 'Unknown'
  | 'Not Yet Verified';

export interface ArticleInspectionItem {
  slug: string;
  url: string;
  title: string;
  publishedAtMs: number;
  status: ArticleIndexingStatusKind;
  /** Verified human-readable status (never inferred solely from sitemap submission). */
  displayStatus?: ArticleSeoStatusLabel;
  inMainSitemap?: boolean;
  inNewsSitemap?: boolean;
  verdict: string;
  coverageState: string;
  lastCrawlTime: string | null;
  robotsTxtState: string;
  pageFetchState: string;
  indexingState: string;
  googleCanonical: string;
  issueSummary: string;
  inspectedAtMs: number;
}

export interface GscSitemapInfo {
  path: string;
  lastSubmitted: string | null;
  lastDownloaded: string | null;
  isPending: boolean;
  isSitemapsIndex: boolean;
  warnings: number;
  errors: number;
  submittedCount: number;
  indexedCount: number;
}

export interface SitemapSubmissionLogEntry {
  timestampMs: number;
  trigger: string;
  skippedDuplicate?: boolean;
  sitemaps: Array<{
    url: string;
    ok: boolean;
    statusCode: number;
    error?: string;
    retryable?: boolean;
  }>;
}

export interface SitemapHealthReport {
  checkedAtMs: number;
  healthy: boolean;
  mainSitemapUrl: string;
  newsSitemapUrl: string;
  mainSitemapUrlCount: number;
  newsSitemapUrlCount: number;
  duplicateCount: number;
  expiredInNewsCount: number;
  forbiddenRouteCount: number;
  robotsAllowsGooglebot: boolean;
  robotsAllowsInspectionTool: boolean;
  robotsHasSitemaps: boolean;
  issues: string[];
}

export interface PublishingWorkflowEvent {
  id: string;
  timestampMs: number;
  action: 'publish' | 'update' | 'unpublish' | 'delete' | 'scheduled_publish' | 'cron_maintenance';
  slug: string;
  title: string;
  canonicalUrl: string;
  validationValid: boolean;
  validationScore: number;
  validationErrors: string[];
  validationWarnings: string[];
  supabaseStatus: 'synced' | 'deleted' | 'skipped' | 'error';
  routeHttpStatus: 200 | 404 | 410;
  inMainSitemap: boolean;
  inNewsSitemap: boolean;
  internalLinksOk: boolean;
  gscSitemapStatus: 'submitted' | 'deduped_recent' | 'skipped' | 'queued_retry' | 'error';
  indexingStatus: ArticleSeoStatusLabel;
  message: string;
}

export interface SeoRetryTask {
  id: string;
  kind: 'gsc_sitemap_submit' | 'supabase_post_upsert' | 'supabase_post_delete' | 'sitemap_health_check';
  targetKey: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextRetryAtMs: number;
  lastAttemptAtMs: number | null;
  createdAtMs: number;
  lastError: string;
  status: 'pending' | 'completed' | 'exhausted';
}

export interface TechnicalSeoIssueItem {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  slug?: string;
  url?: string;
  message: string;
  detectedAtMs: number;
}

export interface SeoFailureAlert {
  id: string;
  severity: 'critical' | 'warning';
  code: string;
  message: string;
  slug?: string;
  createdAtMs: number;
  resolved: boolean;
}

export interface SeoWorkflowTelemetry {
  sitemapHealth: SitemapHealthReport | null;
  recentEvents: PublishingWorkflowEvent[];
  retryQueue: SeoRetryTask[];
  technicalIssues: TechnicalSeoIssueItem[];
  alerts: SeoFailureAlert[];
  lastCronRunMs: number;
  lastGscSyncMs: number;
  lastCleanupAtMs: number;
  purgedRecordsCount: number;
}

export interface SeoDashboardReport {
  syncedAtMs: number;
  health: GoogleIntegrationHealth;
  traffic: Ga4TrafficSnapshot;
  search: GscSearchAnalyticsSnapshot;
  indexing: {
    status: ReportSectionStatus;
    message: string;
    items: ArticleInspectionItem[];
    syncedAtMs: number;
  };
  sitemaps: {
    status: ReportSectionStatus;
    message: string;
    items: GscSitemapInfo[];
    recentSubmissions: SitemapSubmissionLogEntry[];
    syncedAtMs: number;
  };
  workflow?: SeoWorkflowTelemetry;
}


