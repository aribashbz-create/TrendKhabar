import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import heroSummitImg from '../assets/images/hero_summit_diplomacy_1797251527904.jpg';
import techSemiconductorImg from '../assets/images/tech_semiconductor_fab_1797251526307.jpg';
import pakistanLahoreImg from '../assets/images/pakistan_lahore_architecture_1797251526079.jpg';
import businessFinanceImg from '../assets/images/business_financial_district_1797251527536.jpg';
import worldClimateImg from '../assets/images/world_climate_glacier_1797251527784.jpg';
import sportsStadiumImg from '../assets/images/sports_stadium_night_1797251526665.jpg';
import {
  auth,
  BLUEPRINT_LIMITS,
  checkIsAuthorizedFirebaseAdmin,
  db,
  describeAdminAuthRequirement,
  FirebaseAdminAuthError,
  handleFirestoreError,
  isAuthorizedAdminUser,
  OperationType,
  PUBLIC_EDITORIAL_EMAIL,
  sanitizePublicEmail,
  toTimestampMs,
  waitForFirebaseAuthReady,
} from './firebase.ts';
import {
  authorToSlug,
  cleanArticleBodyHtml,
  cleanImageCaption,
  DEFAULT_PUBLIC_AUTHOR,
  isGenericAdminAuthor,
  matchesCategorySlugOrName,
  normalizeCategorySlug,
  normalizeSingleSpaces,
  normalizeTagList,
  resolvePublicAuthor,
  toTitleCase,
} from './sharedUtils.ts';
import {
  appendContextualLinksToBodyHtml,
  buildGuaranteedRelatedArticles,
} from './internalLinking.ts';
import { fetchWithAdminAuth } from './indexingClient.ts';
import {
  isCachedSupabaseAdminActive,
  requireSupabaseAccessToken,
} from './supabaseAuthClient.tsx';
import type { ArticleDetailData, SsrPayload } from './ssrContext.tsx';
import type {
  ActiveSessionRecord,
  AdminOverviewData,
  Article,
  ArticleComment,
  BootstrapData,
  Category,
  CommentStatus,
  ContactInquiry,
  HomeData,
  MediaItem,
  NavItem,
  PageVisitRecord,
  Profile,
  SiteSettings,
  SponsorBanner,
  SponsorPlacement,
  Tag,
} from '../types/news.ts';

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const BUNDLED_ASSET_MAP: Record<string, string> = {
  '/src/assets/images/hero_summit_diplomacy_1797251527904.jpg': heroSummitImg,
  '/src/assets/images/tech_semiconductor_fab_1797251526307.jpg': techSemiconductorImg,
  '/src/assets/images/pakistan_lahore_architecture_1797251526079.jpg': pakistanLahoreImg,
  '/src/assets/images/business_financial_district_1797251527536.jpg': businessFinanceImg,
  '/src/assets/images/world_climate_glacier_1797251527784.jpg': worldClimateImg,
  '/src/assets/images/sports_stadium_night_1797251526665.jpg': sportsStadiumImg,
};

export function normalizeAssetUrl(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  return BUNDLED_ASSET_MAP[trimmed] || trimmed;
}

export function slugify(input: string, maxLen = 128): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return cleaned || `dispatch-${Date.now()}`;
}

export { authorToSlug };

export function countReadableWords(value: string): number {
  const text = value
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text
    .split(' ')
    .filter((word) => /[A-Za-z0-9\u00C0-\u024F\u0600-\u06FF]/.test(word))
    .length;
}

export function estimateReadingTimeMinutes(html: string): number {
  const plain = html.replace(/<[^>]+>/g, ' ').trim();
  const words = plain ? plain.split(/\s+/).length : 0;
  return Math.min(120, Math.max(1, Math.round(words / 210)));
}

function toSafeId(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, BLUEPRINT_LIMITS.idMaxLength) || `id-${Date.now()}`
  );
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  id: 'site',
  siteName: 'Trend Khabar',
  tagline: 'Pakistan Affairs, Economy, Policy, Technology & Global Trends',
  logoText: 'Trend Khabar',
  contactEmail: PUBLIC_EDITORIAL_EMAIL,
  defaultSeoTitle: 'Pakistan News, Policy & Global Trends — Trend Khabar',
  defaultSeoDescription:
    'Independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends with primary-source context on Trend Khabar.',
  twitterHandle: '',
  commentsEnabled: false,
  newsletterHeading: 'The Morning Dispatch',
  newsletterSubheading:
    'Key Pakistan policy, economy, technology, and global trend briefings delivered when major stories break.',
  tickerText: '',
  footerAbout:
    'An independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends with clear sourcing and practical context.',
  socialLinksJson: '{}',
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: 'https://www.trendkhabar.com/',
  defaultAuthorName: DEFAULT_PUBLIC_AUTHOR.name,
  defaultAuthorBio: DEFAULT_PUBLIC_AUTHOR.bio,
  defaultAuthorPhoto: DEFAULT_PUBLIC_AUTHOR.photo,
};

export const DEFAULT_CATEGORIES_SEED: {
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
}[] = [
  {
    name: 'World',
    slug: 'world',
    description:
      'Major international developments, diplomacy, trade, and geopolitical trends analyzed for readers.',
    displayOrder: 1,
  },
  {
    name: 'Pakistan',
    slug: 'pakistan',
    description:
      'National policy, regional economics, civic infrastructure, and cultural dispatches across Pakistan.',
    displayOrder: 2,
  },
  {
    name: 'Politics',
    slug: 'politics',
    description:
      'Parliamentary affairs, public governance, policy analysis, and elections worldwide.',
    displayOrder: 3,
  },
  {
    name: 'Business',
    slug: 'business',
    description: 'Capital markets, supply chains, trade corridors, and corporate strategy.',
    displayOrder: 4,
  },
  {
    name: 'Technology',
    slug: 'technology',
    description:
      'Semiconductors, sovereign AI infrastructure, cybersecurity, and hardware engineering.',
    displayOrder: 5,
  },
  {
    name: 'Science',
    slug: 'science',
    description:
      'Peer-reviewed discoveries, aerospace research, physics, and planetary monitoring.',
    displayOrder: 6,
  },
  {
    name: 'Sports',
    slug: 'sports',
    description:
      'International championships, athletics, cricket, football, and sports analytics.',
    displayOrder: 7,
  },
  {
    name: 'Entertainment',
    slug: 'entertainment',
    description:
      'Cinema, architecture, literary criticism, music, and contemporary visual arts.',
    displayOrder: 8,
  },
  {
    name: 'Health',
    slug: 'health',
    description:
      'Public health systems, medical breakthroughs, nutrition, and clinical research.',
    displayOrder: 9,
  },
  {
    name: 'Lifestyle',
    slug: 'lifestyle',
    description: 'Urban living, culinary heritage, design, and long-form cultural essays.',
    displayOrder: 10,
  },
  {
    name: 'Education',
    slug: 'education',
    description:
      'Higher education policy, vocational training, research universities, and literacy.',
    displayOrder: 11,
  },
  {
    name: 'Environment',
    slug: 'environment',
    description:
      'Climate science, renewable grids, biodiversity conservation, and water security.',
    displayOrder: 12,
  },
];

const DEFAULT_NAVIGATION_SEED: {
  id: string;
  label: string;
  href: string;
  location: 'header' | 'footer';
  displayOrder: number;
}[] = [
  { id: 'nav-h-1', label: 'Trending', href: '/trending', location: 'header', displayOrder: 1 },
  { id: 'nav-h-2', label: 'World', href: '/category/world', location: 'header', displayOrder: 2 },
  { id: 'nav-h-3', label: 'Pakistan', href: '/category/pakistan', location: 'header', displayOrder: 3 },
  { id: 'nav-h-4', label: 'Business', href: '/category/business', location: 'header', displayOrder: 4 },
  { id: 'nav-h-5', label: 'Technology', href: '/category/technology', location: 'header', displayOrder: 5 },
  { id: 'nav-f-1', label: 'About Us', href: '/about', location: 'footer', displayOrder: 1 },
  { id: 'nav-f-2', label: 'Editorial Policy', href: '/editorial-policy', location: 'footer', displayOrder: 2 },
  { id: 'nav-f-3', label: 'Contact Us', href: '/contact', location: 'footer', displayOrder: 3 },
  { id: 'nav-f-4', label: 'Privacy Policy', href: '/privacy-policy', location: 'footer', displayOrder: 4 },
  { id: 'nav-f-5', label: 'Terms & Conditions', href: '/terms', location: 'footer', displayOrder: 5 },
  { id: 'nav-f-6', label: 'Disclaimer', href: '/disclaimer', location: 'footer', displayOrder: 6 },
];

interface RawPostDoc {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categorySlug: string;
  categoryName: string;
  tagSlugs: string[];
  tagNames: string[];
  authorUid: string;
  authorName: string;
  authorEmail: string;
  authorBio?: string;
  authorPhoto?: string;
  status: 'draft' | 'published' | 'scheduled';
  isTrending: boolean;
  trendingStartedAtMs: number;
  trendingExpiresAtMs: number;
  isBreaking: boolean;
  isFeatured: boolean;
  editorsChoice: boolean;
  seoTitle: string;
  seoDescription: string;
  readingTimeMinutes: number;
  viewsCount?: number | null;
  scheduledForMs: number;
  publishedAtMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const FIRESTORE_BATCH_PAGE_SIZE = 200;

export async function collectPaginatedDocs<TDoc>(
  fetchPage: (cursor: TDoc | null, pageSize: number) => Promise<TDoc[]>,
  pageSize = FIRESTORE_BATCH_PAGE_SIZE,
): Promise<TDoc[]> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const all: TDoc[] = [];
  let cursor: TDoc | null = null;
  while (true) {
    const batch = await fetchPage(cursor, safePageSize);
    if (batch.length === 0) break;
    all.push(...batch);
    if (batch.length < safePageSize) break;
    cursor = batch[batch.length - 1];
  }
  return all;
}

async function fetchAllDocs(
  path: string,
  constraints: QueryConstraint[] = [],
  pageSize = FIRESTORE_BATCH_PAGE_SIZE,
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  return collectPaginatedDocs(async (cursor, size) => {
    const q = cursor
      ? query(
          collection(db, path),
          ...constraints,
          orderBy(documentId()),
          startAfter(cursor),
          limit(size),
        )
      : query(
          collection(db, path),
          ...constraints,
          orderBy(documentId()),
          limit(size),
        );
    const snap = await getDocs(q);
    return snap.docs;
  }, pageSize);
}

function hydrateArticle(
  id: string,
  raw: RawPostDoc,
  catLookup: Map<string, Category>,
  settings?: Partial<SiteSettings> | null,
): Article {
  const now = Date.now();
  const expiresMs = raw.trendingExpiresAtMs || 0;
  const startedMs = raw.trendingStartedAtMs || 0;
  const isTrendingActive = Boolean(
    raw.isTrending && raw.status === 'published' && expiresMs > now,
  );
  const diffMs = Math.max(0, expiresMs - now);
  const remainingHours = isTrendingActive ? Math.ceil(diffMs / (60 * 60 * 1000)) : 0;
  const remainingDays = isTrendingActive ? Math.ceil(diffMs / DAY_MS) : 0;

  const normalizedCatSlug = normalizeCategorySlug(raw.categorySlug, raw.categoryName);
  const categoryObj: Category | null = normalizedCatSlug
    ? catLookup.get(normalizedCatSlug) || {
        id: normalizedCatSlug,
        name: toTitleCase(raw.categoryName || normalizedCatSlug.replace(/-/g, ' ')),
        slug: normalizedCatSlug,
        description: '',
        displayOrder: 0,
      }
    : null;

  const tags: Tag[] = normalizeTagList(raw.tagNames, raw.tagSlugs);

  const createdAtMs = toTimestampMs(raw.createdAt);
  const updatedAtMs = toTimestampMs(raw.updatedAt);

  const hasViewData =
    typeof raw.viewsCount === 'number' &&
    Number.isFinite(raw.viewsCount) &&
    raw.viewsCount >= 0;

  const resolvedAuthor = resolvePublicAuthor({
    authorName: raw.authorName,
    authorBio: raw.authorBio,
    authorPhoto: raw.authorPhoto || '',
    categoryName: raw.categoryName || categoryObj?.name,
    settings,
  });

  return {
    id,
    title: normalizeSingleSpaces(raw.title),
    slug: raw.slug,
    excerpt: raw.excerpt,
    content: raw.content,
    featuredImage: normalizeAssetUrl(raw.featuredImage),
    featuredImageAlt: cleanImageCaption(raw.featuredImageAlt),
    categoryId: normalizedCatSlug || null,
    categorySlug: normalizedCatSlug,
    categoryName: toTitleCase(normalizeSingleSpaces(raw.categoryName || categoryObj?.name || '')),
    authorUid: raw.authorUid,
    authorName: resolvedAuthor.name,
    authorEmail: raw.authorEmail,
    authorBio: resolvedAuthor.bio,
    authorPhoto: resolvedAuthor.photo,
    status: raw.status,
    isTrending: raw.isTrending,
    isTrendingActive,
    trendingStartedAt: startedMs > 0 ? new Date(startedMs).toISOString() : null,
    trendingExpiresAt: expiresMs > 0 ? new Date(expiresMs).toISOString() : null,
    trendingStartedAtMs: startedMs,
    trendingExpiresAtMs: expiresMs,
    trendingRemainingDays: remainingDays,
    trendingRemainingHours: remainingHours,
    isBreaking: raw.isBreaking,
    isFeatured: raw.isFeatured,
    editorsChoice: raw.editorsChoice,
    seoTitle: normalizeSingleSpaces(raw.seoTitle),
    seoDescription: normalizeSingleSpaces(raw.seoDescription),
    readingTimeMinutes: raw.readingTimeMinutes || 3,
    viewsCount: hasViewData ? Math.floor(raw.viewsCount as number) : 0,
    hasViewData,
    scheduledFor: raw.scheduledForMs > 0 ? new Date(raw.scheduledForMs).toISOString() : null,
    scheduledForMs: raw.scheduledForMs || 0,
    publishedAt: raw.publishedAtMs > 0 ? new Date(raw.publishedAtMs).toISOString() : null,
    publishedAtMs: raw.publishedAtMs || createdAtMs,
    updatedAt: new Date(updatedAtMs).toISOString(),
    createdAt: new Date(createdAtMs).toISOString(),
    category: categoryObj,
    tags,
  };
}

function sortByPublishedDesc(a: Article, b: Article): number {
  return (b.publishedAtMs || 0) - (a.publishedAtMs || 0);
}

const PUBLIC_READ_CACHE_TTL_MS = 60_000;

interface TimedCache<T> {
  value: T;
  fetchedAtMs: number;
}

let cachedCategories: TimedCache<{ list: Category[]; map: Map<string, Category> }> | null = null;
let inFlightCategories: Promise<{ list: Category[]; map: Map<string, Category> }> | null = null;

let cachedSiteSettings: TimedCache<SiteSettings> | null = null;
let inFlightSiteSettings: Promise<SiteSettings> | null = null;

let cachedNavigationDocs: TimedCache<QueryDocumentSnapshot<DocumentData>[]> | null = null;
let inFlightNavigationDocs: Promise<QueryDocumentSnapshot<DocumentData>[]> | null = null;

let cachedPublishedPosts: TimedCache<Article[]> | null = null;
let inFlightPublishedPosts: Promise<Article[]> | null = null;

let cachedTags: TimedCache<Tag[]> | null = null;
let inFlightTags: Promise<Tag[]> | null = null;

const MAX_CACHED_ARTICLE_DETAILS = 24;
const cachedArticleDetails = new Map<string, TimedCache<ArticleDetailData>>();
const inFlightArticleBySlug = new Map<string, Promise<ArticleDetailData | null>>();

const MAX_CACHED_ARTICLE_COMMENTS = 40;
const cachedArticleComments = new Map<string, TimedCache<ArticleComment[]>>();
const inFlightArticleComments = new Map<string, Promise<ArticleComment[]>>();

function isClientQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = String((error as { code?: unknown }).code || '').toLowerCase();
  const message = String((error as { message?: unknown }).message || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    message.includes('resource_exhausted') ||
    message.includes('quota exceeded') ||
    message.includes('(429)')
  );
}

function invalidateCategoriesCache(): void {
  cachedCategories = null;
  inFlightCategories = null;
  cachedArticleDetails.clear();
}

function invalidateSiteSettingsCache(): void {
  cachedSiteSettings = null;
  inFlightSiteSettings = null;
  cachedArticleDetails.clear();
}

function invalidateNavigationCache(): void {
  cachedNavigationDocs = null;
  inFlightNavigationDocs = null;
}

function invalidateTagsCache(): void {
  cachedTags = null;
  inFlightTags = null;
}

export function invalidatePublishedPostsCache(): void {
  cachedPublishedPosts = null;
  inFlightPublishedPosts = null;
  cachedArticleDetails.clear();
  inFlightArticleBySlug.clear();
}

export function invalidateArticleCommentsCache(postSlug?: string): void {
  if (postSlug) {
    const clean = postSlug.trim().toLowerCase();
    if (clean) {
      cachedArticleComments.delete(clean);
      inFlightArticleComments.delete(clean);
      return;
    }
  }
  cachedArticleComments.clear();
  inFlightArticleComments.clear();
}

export function clearPublicStoreCachesForTesting(): void {
  invalidateCategoriesCache();
  invalidateSiteSettingsCache();
  invalidateNavigationCache();
  invalidateTagsCache();
  invalidatePublishedPostsCache();
  invalidateActiveSponsorsCache();
  invalidateArticleCommentsCache();
}

export function seedPublicStoreFromSsr(ssrData: SsrPayload | null | undefined): void {
  if (typeof window === 'undefined' || !ssrData?.bootstrap) return;
  const seededAt = Number.isFinite(ssrData.nowMs) && ssrData.nowMs > 0 ? ssrData.nowMs : Date.now();
  if (Date.now() - seededAt >= PUBLIC_READ_CACHE_TTL_MS) return;

  if (!cachedSiteSettings && ssrData.bootstrap.settings) {
    cachedSiteSettings = {
      value: ssrData.bootstrap.settings,
      fetchedAtMs: seededAt,
    };
  }
  if (!cachedCategories && Array.isArray(ssrData.bootstrap.categories) && ssrData.bootstrap.categories.length > 0) {
    const list = ssrData.bootstrap.categories;
    cachedCategories = {
      value: {
        list,
        map: new Map(list.map((cat) => [cat.slug, cat])),
      },
      fetchedAtMs: seededAt,
    };
  }
  if (!cachedActiveSponsors && Array.isArray(ssrData.bootstrap.activeSponsors)) {
    cachedActiveSponsors = {
      items: ssrData.bootstrap.activeSponsors,
      fetchedAtMs: seededAt,
    };
  }
  if (ssrData.route?.kind === 'article' && ssrData.route.data) {
    const cleanSlug = ssrData.route.slug.trim().toLowerCase();
    if (cleanSlug && !cachedArticleDetails.has(cleanSlug)) {
      cachedArticleDetails.set(cleanSlug, {
        value: ssrData.route.data,
        fetchedAtMs: seededAt,
      });
    }
  }
  if (ssrData.route?.kind === 'search' && Array.isArray(ssrData.route.tags) && !cachedTags) {
    cachedTags = {
      value: ssrData.route.tags,
      fetchedAtMs: seededAt,
    };
  }
}

async function fetchCategoriesMap(forceRefresh = false): Promise<{
  list: Category[];
  map: Map<string, Category>;
}> {
  const now = Date.now();
  if (!forceRefresh && cachedCategories && now - cachedCategories.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cachedCategories.value;
  }
  if (!forceRefresh && inFlightCategories) {
    return inFlightCategories;
  }
  const promise = (async () => {
    try {
      const docs = await fetchAllDocs('categories');
      const list: Category[] = docs
        .map((d) => {
          const data = d.data() as {
            name: string;
            slug: string;
            description: string;
            displayOrder: number;
            createdAt?: unknown;
          };
          return {
            id: d.id,
            name: data.name,
            slug: data.slug,
            description: data.description || '',
            displayOrder: Number(data.displayOrder || 0),
            createdAt: new Date(toTimestampMs(data.createdAt)).toISOString(),
          };
        })
        .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));

      const map = new Map(list.map((c) => [c.slug, c]));
      const value = { list, map };
      cachedCategories = { value, fetchedAtMs: Date.now() };
      return value;
    } catch (error) {
      if (isClientQuotaError(error) && cachedCategories) {
        return cachedCategories.value;
      }
      handleFirestoreError(error, OperationType.LIST, 'categories');
    }
  })().finally(() => {
    if (inFlightCategories === promise) {
      inFlightCategories = null;
    }
  });
  inFlightCategories = promise;
  return promise;
}

async function fetchSiteSettingsSafe(fromServer = false): Promise<SiteSettings> {
  const now = Date.now();
  if (!fromServer && cachedSiteSettings && now - cachedSiteSettings.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cachedSiteSettings.value;
  }
  if (!fromServer && inFlightSiteSettings) {
    return inFlightSiteSettings;
  }
  const promise = (async () => {
    try {
      const settingsRef = doc(db, 'settings', 'site');
      const snap = fromServer ? await getDocFromServer(settingsRef) : await getDoc(settingsRef);
      if (snap.exists()) {
        const raw = snap.data() as Partial<Omit<SiteSettings, 'id'>>;
        const value: SiteSettings = {
          ...DEFAULT_SITE_SETTINGS,
          ...raw,
          id: snap.id,
          siteName: normalizeSingleSpaces(raw.siteName) || DEFAULT_SITE_SETTINGS.siteName,
          logoText: normalizeSingleSpaces(raw.logoText) || DEFAULT_SITE_SETTINGS.logoText,
          tagline: normalizeSingleSpaces(raw.tagline) || DEFAULT_SITE_SETTINGS.tagline,
          defaultSeoTitle: normalizeSingleSpaces(raw.defaultSeoTitle) || DEFAULT_SITE_SETTINGS.defaultSeoTitle,
          defaultSeoDescription:
            normalizeSingleSpaces(raw.defaultSeoDescription) ||
            DEFAULT_SITE_SETTINGS.defaultSeoDescription,
          contactEmail: sanitizePublicEmail(raw.contactEmail),
          ga4MeasurementId: raw.ga4MeasurementId || '',
          gscVerificationTag: raw.gscVerificationTag || '',
          gscSiteUrl: raw.gscSiteUrl || DEFAULT_SITE_SETTINGS.gscSiteUrl,
          defaultAuthorName:
            normalizeSingleSpaces(raw.defaultAuthorName) || DEFAULT_SITE_SETTINGS.defaultAuthorName,
          defaultAuthorBio:
            normalizeSingleSpaces(raw.defaultAuthorBio) || DEFAULT_SITE_SETTINGS.defaultAuthorBio,
          defaultAuthorPhoto: '',
        };
        cachedSiteSettings = { value, fetchedAtMs: Date.now() };
        return value;
      }
    } catch {
      if (cachedSiteSettings) {
        return cachedSiteSettings.value;
      }
    }
    return DEFAULT_SITE_SETTINGS;
  })().finally(() => {
    if (inFlightSiteSettings === promise) {
      inFlightSiteSettings = null;
    }
  });
  inFlightSiteSettings = promise;
  return promise;
}

async function fetchNavigationDocs(forceRefresh = false): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const now = Date.now();
  if (!forceRefresh && cachedNavigationDocs && now - cachedNavigationDocs.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cachedNavigationDocs.value;
  }
  if (!forceRefresh && inFlightNavigationDocs) {
    return inFlightNavigationDocs;
  }
  const promise = (async () => {
    try {
      const docs = await fetchAllDocs('navigation');
      cachedNavigationDocs = { value: docs, fetchedAtMs: Date.now() };
      return docs;
    } catch (error) {
      if (isClientQuotaError(error) && cachedNavigationDocs) {
        return cachedNavigationDocs.value;
      }
      throw error;
    }
  })().finally(() => {
    if (inFlightNavigationDocs === promise) {
      inFlightNavigationDocs = null;
    }
  });
  inFlightNavigationDocs = promise;
  return promise;
}

function isBrowserHttpRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    /^https?:$/i.test(window.location?.protocol || '')
  );
}

export function mapSupabasePostRowToArticle(
  row: Record<string, unknown>,
  catLookup: Map<string, Category>,
  settings?: Partial<SiteSettings> | null,
): Article | null {
  const rawSlug = typeof row.slug === 'string' ? row.slug : typeof row.id === 'string' ? row.id : '';
  const cleanSlug = rawSlug.trim().toLowerCase();
  if (!cleanSlug) return null;

  const rawStatus = typeof row.status === 'string' ? row.status.trim().toLowerCase() : 'draft';
  const status: Article['status'] =
    rawStatus === 'published' ||
    rawStatus === 'scheduled' ||
    rawStatus === 'pending' ||
    rawStatus === 'rejected'
      ? rawStatus
      : 'draft';

  const now = Date.now();
  const startedMs = Math.max(0, Math.floor(Number(row.trending_started_at_ms || 0)));
  const expiresMs = Math.max(0, Math.floor(Number(row.trending_expires_at_ms || 0)));
  const isTrending = Boolean(row.is_trending);
  const isTrendingActive = Boolean(isTrending && status === 'published' && expiresMs > now);
  const diffMs = Math.max(0, expiresMs - now);

  const categorySlug = typeof row.category_slug === 'string' ? row.category_slug.trim().toLowerCase() : '';
  const categoryName = normalizeSingleSpaces(typeof row.category_name === 'string' ? row.category_name : '');
  const categoryObj: Category | null = categorySlug
    ? catLookup.get(categorySlug) || {
        id: categorySlug,
        name: categoryName || categorySlug,
        slug: categorySlug,
        description: '',
        displayOrder: 0,
      }
    : null;

  const tagSlugs = Array.isArray(row.tag_slugs)
    ? row.tag_slugs.map((v) => String(v || '').trim()).filter(Boolean)
    : [];
  const tagNames = Array.isArray(row.tag_names)
    ? row.tag_names.map((v) => String(v || '').trim()).filter(Boolean)
    : [];
  const tags = normalizeTagList(tagNames, tagSlugs);

  const resolvedAuthor = resolvePublicAuthor({
    authorName: typeof row.author_name === 'string' ? row.author_name : '',
    authorBio: typeof row.author_bio === 'string' ? row.author_bio : '',
    authorPhoto: typeof row.author_photo === 'string' ? row.author_photo : '',
    categoryName: categoryName || categoryObj?.name,
    settings,
  });

  const createdAtIso =
    typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at))
      ? new Date(Date.parse(row.created_at)).toISOString()
      : new Date().toISOString();
  const updatedAtIso =
    typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at))
      ? new Date(Date.parse(row.updated_at)).toISOString()
      : createdAtIso;
  const createdMs = Date.parse(createdAtIso) || now;

  const publishedAtMs = Math.max(0, Math.floor(Number(row.published_at_ms || 0)));
  const scheduledForMs = Math.max(0, Math.floor(Number(row.scheduled_for_ms || 0)));
  const rawViews = row.views_count;
  const hasViewData =
    typeof rawViews === 'number' && Number.isFinite(rawViews) && rawViews >= 0;

  return {
    id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : cleanSlug,
    title: normalizeSingleSpaces(typeof row.title === 'string' ? row.title : ''),
    slug: cleanSlug,
    excerpt: typeof row.excerpt === 'string' ? row.excerpt : '',
    content: typeof row.content === 'string' ? row.content : '',
    featuredImage: normalizeAssetUrl(typeof row.featured_image === 'string' ? row.featured_image : ''),
    featuredImageAlt: cleanImageCaption(typeof row.featured_image_alt === 'string' ? row.featured_image_alt : ''),
    categoryId: categorySlug || null,
    categorySlug,
    categoryName,
    authorUid: typeof row.author_uid === 'string' ? row.author_uid : '',
    authorName: resolvedAuthor.name,
    authorEmail: typeof row.author_email === 'string' ? row.author_email : PUBLIC_EDITORIAL_EMAIL,
    authorBio: resolvedAuthor.bio,
    authorPhoto: resolvedAuthor.photo,
    status,
    isUserSubmission: Boolean(row.is_user_submission),
    isGuestPost: Boolean(row.is_user_submission),
    submittedByUserId: typeof row.submitted_by_user_id === 'string' ? row.submitted_by_user_id : null,
    submittedAt: typeof row.submitted_at === 'string' ? row.submitted_at : null,
    reviewedAt: typeof row.reviewed_at === 'string' ? row.reviewed_at : null,
    rejectionReason: typeof row.rejection_reason === 'string' ? row.rejection_reason : '',
    isTrending,
    isTrendingActive,
    trendingStartedAt: startedMs > 0 ? new Date(startedMs).toISOString() : null,
    trendingExpiresAt: expiresMs > 0 ? new Date(expiresMs).toISOString() : null,
    trendingStartedAtMs: startedMs,
    trendingExpiresAtMs: expiresMs,
    trendingRemainingDays: isTrendingActive ? Math.ceil(diffMs / DAY_MS) : 0,
    trendingRemainingHours: isTrendingActive ? Math.ceil(diffMs / (60 * 60 * 1000)) : 0,
    isBreaking: Boolean(row.is_breaking),
    isFeatured: Boolean(row.is_featured),
    editorsChoice: Boolean(row.editors_choice),
    seoTitle: normalizeSingleSpaces(typeof row.seo_title === 'string' ? row.seo_title : ''),
    seoDescription: normalizeSingleSpaces(typeof row.seo_description === 'string' ? row.seo_description : ''),
    readingTimeMinutes: Math.max(1, Math.floor(Number(row.reading_time_minutes || 3))),
    viewsCount: hasViewData ? Math.floor(rawViews as number) : 0,
    hasViewData,
    scheduledFor: scheduledForMs > 0 ? new Date(scheduledForMs).toISOString() : null,
    scheduledForMs,
    publishedAt: publishedAtMs > 0 ? new Date(publishedAtMs).toISOString() : null,
    publishedAtMs: publishedAtMs || createdMs,
    updatedAt: updatedAtIso,
    createdAt: createdAtIso,
    category: categoryObj,
    tags,
  };
}

function hydrateServerArticle(
  item: Article,
  catMap: Map<string, Category>,
  now: number,
): Article {
  const expiresMs = item.trendingExpiresAtMs || 0;
  const isTrendingActive = Boolean(item.isTrending && item.status === 'published' && expiresMs > now);
  const diffMs = Math.max(0, expiresMs - now);
  const resolvedCategory = item.categorySlug ? catMap.get(item.categorySlug) || item.category : item.category;
  return {
    ...item,
    featuredImage: normalizeAssetUrl(item.featuredImage),
    category: resolvedCategory,
    isTrendingActive,
    trendingRemainingDays: isTrendingActive ? Math.ceil(diffMs / DAY_MS) : 0,
    trendingRemainingHours: isTrendingActive ? Math.ceil(diffMs / (60 * 60 * 1000)) : 0,
  };
}

async function fetchPublishedPosts(
  catMap?: Map<string, Category>,
  settings?: Partial<SiteSettings> | null,
  forceRefresh = false,
): Promise<Article[]> {
  const now = Date.now();
  if (!forceRefresh && cachedPublishedPosts && now - cachedPublishedPosts.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cachedPublishedPosts.value;
  }
  if (!forceRefresh && inFlightPublishedPosts) {
    return inFlightPublishedPosts;
  }
  const promise = (async () => {
    const [resolvedMap, resolvedSettings] = await Promise.all([
      catMap ? Promise.resolve(catMap) : fetchCategoriesMap(forceRefresh).then((r) => r.map).catch(() => new Map<string, Category>()),
      settings ? Promise.resolve(settings) : fetchSiteSettingsSafe(forceRefresh),
    ]);

    if (isBrowserHttpRuntime()) {
      try {
        const res = await fetch('/api/public/posts', {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (res.ok) {
          const payload = (await res.json().catch(() => null)) as { articles?: Article[] } | null;
          if (payload && Array.isArray(payload.articles)) {
            const currentNow = Date.now();
            const items = payload.articles
              .filter((a) => !a.status || a.status === 'published')
              .map((a) => hydrateServerArticle(a, resolvedMap, currentNow))
              .sort(sortByPublishedDesc);
            cachedPublishedPosts = { value: items, fetchedAtMs: currentNow };
            return items;
          }
        }
      } catch {
        // Fall through to read-only Firestore fallback when API is unreachable
      }
    }

    try {
      const docs = await fetchAllDocs('posts', [where('status', '==', 'published')]);
      const items = docs
        .map((d) => hydrateArticle(d.id, d.data() as RawPostDoc, resolvedMap, resolvedSettings))
        .sort(sortByPublishedDesc);
      cachedPublishedPosts = { value: items, fetchedAtMs: Date.now() };
      return items;
    } catch (error) {
      if (isClientQuotaError(error) && cachedPublishedPosts) {
        return cachedPublishedPosts.value;
      }
      handleFirestoreError(error, OperationType.LIST, 'posts');
    }
  })().finally(() => {
    if (inFlightPublishedPosts === promise) {
      inFlightPublishedPosts = null;
    }
  });
  inFlightPublishedPosts = promise;
  return promise;
}

export async function getPublicBootstrap(options?: {
  fromServer?: boolean;
}): Promise<BootstrapData> {
  const forceRefresh = Boolean(options?.fromServer);
  const [settingsResult, categoriesResult, navResult, sponsorsResult] = await Promise.allSettled([
    fetchSiteSettingsSafe(forceRefresh),
    fetchCategoriesMap(forceRefresh),
    fetchNavigationDocs(forceRefresh),
    getActiveSponsorBanners(),
  ]);

  const settings =
    settingsResult.status === 'fulfilled' ? settingsResult.value : DEFAULT_SITE_SETTINGS;

  const categoriesList =
    categoriesResult.status === 'fulfilled' ? categoriesResult.value.list : [];
  const catMap =
    categoriesResult.status === 'fulfilled'
      ? categoriesResult.value.map
      : new Map(
          DEFAULT_CATEGORIES_SEED.map((c) => [c.slug, { ...c, id: c.slug } as Category]),
        );

  let navList: NavItem[] = [];
  if (navResult.status === 'fulfilled') {
    navList = navResult.value
      .map((d) => {
        const data = d.data() as Omit<NavItem, 'id'>;
        return { id: d.id, ...data };
      })
      .filter((n) => !/^\/admin(?:\/|$)/i.test((n.href || '').trim()))
      .sort((a, b) => a.location.localeCompare(b.location) || a.displayOrder - b.displayOrder);
  }

  let breaking: Article[] = [];
  let published: Article[] = [];
  try {
    published = await fetchPublishedPosts(catMap, settings, forceRefresh);
    breaking = published.filter((a) => a.isBreaking).slice(0, 5);
  } catch {
    breaking = [];
    published = [];
  }

  const baseCategories =
    categoriesList.length > 0
      ? categoriesList
      : DEFAULT_CATEGORIES_SEED.map((c) => ({ ...c, id: c.slug }));

  const activeCategories = baseCategories
    .map((cat) => {
      const slug = normalizeCategorySlug(cat.slug, cat.name);
      const count = published.filter((a) => matchesCategorySlugOrName(a, slug, cat.name)).length;
      return { ...cat, slug, name: toTitleCase(cat.name || slug.replace(/-/g, ' ')), postCount: count };
    })
    .filter((cat) => (cat.postCount || 0) > 0);
  const activeCatSlugs = new Set(activeCategories.map((c) => c.slug));

  const baseNavigation =
    navList.length > 0
      ? navList
      : DEFAULT_NAVIGATION_SEED.map((n) => ({ ...n, isActive: true }));
  const filteredNavigation = baseNavigation.filter((n) => {
    const href = (n.href || '').trim();
    if (/^\/admin(?:\/|$)/i.test(href)) return false;
    const catMatch = href.match(/^\/category\/([^/?#]+)/i);
    if (catMatch) {
      const catSlug = normalizeCategorySlug(decodeURIComponent(catMatch[1]));
      if (!activeCatSlugs.has(catSlug)) return false;
    }
    return true;
  });

  const activeSponsors =
    sponsorsResult.status === 'fulfilled' ? sponsorsResult.value : [];
  const latestPublishedAtMs = published.reduce(
    (max, a) => Math.max(max, a.publishedAtMs || 0),
    0,
  );

  return {
    settings,
    categories: activeCategories,
    navigation: filteredNavigation,
    breaking,
    activeSponsors,
    latestPublishedAtMs,
  };
}

export async function getHomeData(): Promise<HomeData> {
  const published = await fetchPublishedPosts();
  if (published.length === 0) {
    return {
      heroArticle: null,
      secondaryFeatured: [],
      trending: [],
      latest: [],
      popular: [],
      techBusiness: [],
      worldNews: [],
      pakistanNews: [],
      entertainmentSports: [],
    };
  }

  const heroArticle = published.find((a) => a.isFeatured) || published[0] || null;
  const secondaryFeatured = published
    .filter((a) => a.id !== heroArticle?.id && (a.isFeatured || a.editorsChoice))
    .slice(0, 3);

  const trending = published
    .filter((a) => a.isTrendingActive)
    .sort((a, b) => b.trendingStartedAtMs - a.trendingStartedAtMs || sortByPublishedDesc(a, b));

  const latest = published.slice(0, 12);
  const popular = [...published].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 6);

  const bySlugs = (slugs: string[], max: number) =>
    published.filter((a) => slugs.includes(a.categorySlug)).slice(0, max);

  return {
    heroArticle,
    secondaryFeatured,
    trending,
    latest,
    popular,
    techBusiness: bySlugs(['technology', 'business'], 4),
    worldNews: bySlugs(['world', 'politics', 'environment'], 4),
    pakistanNews: bySlugs(['pakistan'], 4),
    entertainmentSports: bySlugs(['entertainment', 'sports', 'lifestyle'], 4),
  };
}

export async function getTrendingArticles(opts: {
  sort?: 'newest' | 'most_viewed' | 'editors_choice';
  page?: number;
  limit?: number;
}) {
  const published = await fetchPublishedPosts();
  let activeTrending = published.filter((a) => a.isTrendingActive);

  if (opts.sort === 'most_viewed') {
    activeTrending = [...activeTrending].sort((a, b) => b.viewsCount - a.viewsCount);
  } else if (opts.sort === 'editors_choice') {
    const picks = activeTrending.filter((a) => a.editorsChoice);
    activeTrending = picks.length > 0 ? picks : activeTrending;
  } else {
    activeTrending = [...activeTrending].sort(
      (a, b) => b.trendingStartedAtMs - a.trendingStartedAtMs || sortByPublishedDesc(a, b),
    );
  }

  const pageSize = opts.limit || 10;
  const page = Math.max(1, opts.page || 1);
  const total = activeTrending.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = activeTrending.slice((page - 1) * pageSize, page * pageSize);

  return { items, total, page, totalPages };
}

export async function getLatestArticles(opts?: {
  page?: number;
  limit?: number;
}) {
  const published = await fetchPublishedPosts();
  const pageSize = opts?.limit || 24;
  const page = Math.max(1, opts?.page || 1);
  const total = published.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = published.slice((page - 1) * pageSize, page * pageSize);

  return { items, total, page, totalPages };
}

export async function getCategoryArticles(opts: {
  slug: string;
  page?: number;
  limit?: number;
}) {
  const cleanSlug = normalizeCategorySlug(opts.slug);
  const { map: catMap } = await fetchCategoriesMap();
  let category: Category | null = catMap.get(cleanSlug) || null;

  if (!category) {
    const fallback = DEFAULT_CATEGORIES_SEED.find((c) => c.slug === cleanSlug);
    if (fallback) {
      category = { id: fallback.slug, ...fallback };
    }
  }

  if (!category) return null;

  const published = await fetchPublishedPosts(catMap);
  const matching = published.filter((a) =>
    matchesCategorySlugOrName(a, category!.slug, category!.name),
  );
  const popular = [...matching].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5);

  const pageSize = opts.limit || 9;
  const page = Math.max(1, opts.page || 1);
  const total = matching.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = matching.slice((page - 1) * pageSize, page * pageSize);

  return {
    category: { ...category, name: toTitleCase(category.name), postCount: total },
    items,
    popular,
    total,
    page,
    totalPages,
  };
}

export async function getAuthorArticles(opts: {
  slug: string;
  page?: number;
  limit?: number;
}) {
  const cleanSlug = opts.slug.trim().toLowerCase();
  if (!cleanSlug) return null;

  const settings = await fetchSiteSettingsSafe(false);
  const published = await fetchPublishedPosts(undefined, settings);
  const targetAuthorSlug =
    cleanSlug === 'admin'
      ? authorToSlug(settings.defaultAuthorName || DEFAULT_PUBLIC_AUTHOR.name)
      : cleanSlug;
  const matching = published.filter((a) => authorToSlug(a.authorName) === targetAuthorSlug);
  if (matching.length === 0) return null;

  const resolvedAuthor = resolvePublicAuthor({
    authorName: matching[0].authorName,
    authorBio: matching[0].authorBio,
    authorPhoto: matching[0].authorPhoto || '',
    categoryName: matching[0].category?.name,
    settings,
  });
  const pageSize = opts.limit || 9;
  const page = Math.max(1, opts.page || 1);
  const total = matching.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = matching.slice((page - 1) * pageSize, page * pageSize);

  return {
    authorName: resolvedAuthor.name,
    authorSlug: resolvedAuthor.slug,
    authorBio: resolvedAuthor.bio,
    authorPhoto: resolvedAuthor.photo,
    items,
    total,
    page,
    totalPages,
  };
}

export async function getArticleBySlug(slug: string): Promise<ArticleDetailData | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug || !BLUEPRINT_LIMITS.slugPattern.test(cleanSlug)) {
    return null;
  }

  const now = Date.now();
  const cachedDetail = cachedArticleDetails.get(cleanSlug);
  if (cachedDetail && now - cachedDetail.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    cachedArticleDetails.delete(cleanSlug);
    cachedArticleDetails.set(cleanSlug, cachedDetail);
    return cachedDetail.value;
  }

  const existingInFlight = inFlightArticleBySlug.get(cleanSlug);
  if (existingInFlight) {
    return existingInFlight;
  }

  const loadPromise = (async (): Promise<ArticleDetailData | null> => {
    const [{ list: catList, map: catMap }, settings] = await Promise.all([
      fetchCategoriesMap(),
      fetchSiteSettingsSafe(false),
    ]);

    const published = await fetchPublishedPosts(catMap, settings);
    let targetDoc: Article | null = published.find((a) => a.slug === cleanSlug) || null;

    let serverConfirmedMissing = false;
    if ((!targetDoc || !targetDoc.content.trim()) && isBrowserHttpRuntime()) {
      try {
        const res = await fetch(`/api/public/posts/${encodeURIComponent(cleanSlug)}`, {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (res.ok) {
          const data = (await res.json().catch(() => null)) as { article?: Article } | null;
          if (data?.article && (!data.article.status || data.article.status === 'published')) {
            targetDoc = hydrateServerArticle(data.article, catMap, Date.now());
          }
        } else if (res.status === 404) {
          const contentType = (res.headers?.get('content-type') || '').toLowerCase();
          if (!contentType.includes('text/html')) {
            targetDoc = null;
            serverConfirmedMissing = true;
          }
        }
      } catch {
        // Ignore network error and use cached/fallback lookup
      }
    }

    if (!targetDoc && !serverConfirmedMissing) {
      try {
        const snap = await getDoc(doc(db, 'posts', cleanSlug));
        if (snap.exists()) {
          const hydrated = hydrateArticle(snap.id, snap.data() as RawPostDoc, catMap, settings);
          if (hydrated.status === 'published') {
            targetDoc = hydrated;
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `posts/${cleanSlug}`);
      }
    }

    if (!targetDoc) return null;

    const effectiveCategories =
      catList.length > 0 ? catList : DEFAULT_CATEGORIES_SEED.map((c) => ({ ...c, id: c.slug }));

    const enrichedTarget: Article = {
      ...targetDoc,
      content: appendContextualLinksToBodyHtml(
        targetDoc.content,
        targetDoc,
        published,
        effectiveCategories,
      ),
    };

    const related = buildGuaranteedRelatedArticles(enrichedTarget, published, 3, 4);

    const trending = published
      .filter((a) => a.isTrendingActive && a.id !== targetDoc.id)
      .slice(0, 5);

    const currentIdx = published.findIndex((a) => a.id === targetDoc.id);
    const previousArticle = currentIdx > 0 ? published[currentIdx - 1] : null;
    const nextArticle =
      currentIdx >= 0 && currentIdx < published.length - 1 ? published[currentIdx + 1] : null;

    const detail: ArticleDetailData = {
      article: enrichedTarget,
      related,
      trending,
      previousArticle,
      nextArticle,
    };

    while (cachedArticleDetails.size >= MAX_CACHED_ARTICLE_DETAILS) {
      const oldestKey = cachedArticleDetails.keys().next().value;
      if (!oldestKey) break;
      cachedArticleDetails.delete(oldestKey);
    }
    cachedArticleDetails.set(cleanSlug, { value: detail, fetchedAtMs: Date.now() });
    return detail;
  })().finally(() => {
    if (inFlightArticleBySlug.get(cleanSlug) === loadPromise) {
      inFlightArticleBySlug.delete(cleanSlug);
    }
  });

  inFlightArticleBySlug.set(cleanSlug, loadPromise);
  return loadPromise;
}

const inFlightOrViewedPostIds = new Set<string>();

export async function incrementArticleView(
  postId: string,
  options?: {
    hasViewed?: (key: string) => boolean;
    markViewed?: (key: string) => void;
    unmarkViewed?: (key: string) => void;
    incrementRemote?: (id: string) => Promise<void>;
  },
): Promise<boolean> {
  const cleanId = postId.trim().toLowerCase();
  if (!cleanId || !BLUEPRINT_LIMITS.slugPattern.test(cleanId)) return false;

  const sessionKey = `tk_viewed_${cleanId}`;
  const hasSessionViewed = () => {
    if (inFlightOrViewedPostIds.has(cleanId)) return true;
    if (options?.hasViewed) return options.hasViewed(sessionKey);
    try {
      return typeof window !== 'undefined' && Boolean(window.sessionStorage?.getItem(sessionKey));
    } catch {
      return false;
    }
  };
  const markSessionViewed = () => {
    inFlightOrViewedPostIds.add(cleanId);
    if (options?.markViewed) {
      options.markViewed(sessionKey);
      return;
    }
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage?.setItem(sessionKey, '1');
      }
    } catch {
      // Storage disabled; in-memory Set still protects current session
    }
  };
  const rollbackSessionViewed = () => {
    inFlightOrViewedPostIds.delete(cleanId);
    if (options?.unmarkViewed) {
      options.unmarkViewed(sessionKey);
      return;
    }
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage?.removeItem(sessionKey);
      }
    } catch {
      // Ignore storage rollback failures
    }
  };

  if (hasSessionViewed()) {
    return false;
  }

  // Mark synchronously before awaiting network write to prevent StrictMode or double-mount double-counting
  markSessionViewed();
  try {
    if (options?.incrementRemote) {
      await options.incrementRemote(cleanId);
    } else if (isBrowserHttpRuntime()) {
      const res = await fetch(`/api/public/posts/${encodeURIComponent(cleanId)}/view`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        if (res.status === 404) {
          // Legacy Firestore-only published post fallback (never fails silently if missing)
          await updateDoc(doc(db, 'posts', cleanId), {
            viewsCount: increment(1),
          });
        } else {
          throw new Error(`View counter failed (HTTP ${res.status}).`);
        }
      }
    } else {
      await updateDoc(doc(db, 'posts', cleanId), {
        viewsCount: increment(1),
      });
    }
    return true;
  } catch {
    rollbackSessionViewed();
    return false;
  }
}

export async function searchPublicArticles(opts: {
  q?: string;
  categorySlug?: string;
  tagSlug?: string;
  page?: number;
  limit?: number;
}) {
  const published = await fetchPublishedPosts();
  const qLower = (opts.q || '').trim().toLowerCase();
  const catFilter = (opts.categorySlug || '').trim().toLowerCase();
  const tagFilter = (opts.tagSlug || '').trim().toLowerCase();

  const filtered = published.filter((a) => {
    if (catFilter && a.categorySlug !== catFilter) return false;
    if (tagFilter && !a.tags.some((t) => t.slug === tagFilter)) return false;
    if (qLower) {
      const hay = `${a.title} ${a.excerpt} ${a.authorName} ${a.categoryName} ${a.tags
        .map((t) => t.name)
        .join(' ')}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const pageSize = opts.limit || 10;
  const page = Math.max(1, opts.page || 1);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = filtered.slice((page - 1) * pageSize, page * pageSize);

  return { items, total, page, totalPages };
}

export async function getPublicTags(forceRefresh = false): Promise<Tag[]> {
  const now = Date.now();
  if (!forceRefresh && cachedTags && now - cachedTags.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cachedTags.value;
  }
  if (!forceRefresh && inFlightTags) {
    return inFlightTags;
  }
  const promise = (async () => {
    try {
      const docs = await fetchAllDocs('tags');
      const items = docs
        .map((d) => {
          const data = d.data() as { name: string; slug: string };
          return { id: d.id, name: data.name, slug: data.slug };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      cachedTags = { value: items, fetchedAtMs: Date.now() };
      return items;
    } catch (error) {
      if (isClientQuotaError(error) && cachedTags) {
        return cachedTags.value;
      }
      handleFirestoreError(error, OperationType.LIST, 'tags');
    }
  })().finally(() => {
    if (inFlightTags === promise) {
      inFlightTags = null;
    }
  });
  inFlightTags = promise;
  return promise;
}

export async function subscribeNewsletter(user: User, emailInput: string): Promise<void> {
  const cleanEmail = emailInput.trim().slice(0, BLUEPRINT_LIMITS.emailMaxLength);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  const path = `subscribers/${user.uid}`;
  try {
    const existing = await getDoc(doc(db, 'subscribers', user.uid));
    if (existing.exists()) return;
    await setDoc(doc(db, 'subscribers', user.uid), {
      ownerId: user.uid,
      email: cleanEmail,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveContactInquiryRecord(
  user: User,
  input: {
    senderName: string;
    senderEmail: string;
    subject: string;
    message: string;
    sentViaGmail: boolean;
  },
): Promise<string> {
  const inquiryId = toSafeId(`inq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const path = `contactInquiries/${inquiryId}`;
  try {
    await setDoc(doc(db, 'contactInquiries', inquiryId), {
      ownerId: user.uid,
      senderName: input.senderName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength) || 'Reader',
      senderEmail: input.senderEmail.trim().slice(0, BLUEPRINT_LIMITS.emailMaxLength),
      subject: input.subject.trim().slice(0, BLUEPRINT_LIMITS.inquirySubjectMaxLength),
      message: input.message.trim().slice(0, BLUEPRINT_LIMITS.inquiryMessageMaxLength),
      sentViaGmail: Boolean(input.sentViaGmail),
      createdAt: serverTimestamp(),
    });
    return inquiryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// ADMIN FIRESTORE OPERATIONS
// ============================================================================

export function isFirebaseAdminActive(): boolean {
  const current = auth.currentUser;
  if (!current) return false;
  return isAuthorizedAdminUser(current);
}

export function hasActiveAdminSession(expectedUid?: string): boolean {
  if (isCachedSupabaseAdminActive()) {
    return true;
  }
  const current = auth.currentUser;
  if (!current || !isAuthorizedAdminUser(current)) return false;
  if (expectedUid && current.uid !== expectedUid) return false;
  return true;
}

async function assertFirebaseAdminWrite(): Promise<User> {
  const current = await waitForFirebaseAuthReady();
  if (!current) {
    const detail = describeAdminAuthRequirement(null);
    throw new FirebaseAdminAuthError(
      detail?.message ||
        'Cloud Firestore writes require signing in with an authorized admin account.',
      'auth-required',
      null,
    );
  }

  // Firebase Auth's in-memory emailVerified flag can be newer than the
  // email_verified claim in the ID token sent to Firestore. Reload the user
  // and force-refresh the ID token before any Admin read/write request.
  try {
    await current.reload();
    await current.getIdToken(true);
  } catch {
    throw new FirebaseAdminAuthError(
      'Unable to refresh the Admin authentication token. Please sign out and sign in again, then retry.',
      'auth-required',
      current.email || null,
    );
  }

  if (await checkIsAuthorizedFirebaseAdmin(current)) {
    return current;
  }
  const detail = describeAdminAuthRequirement(current);
  throw new FirebaseAdminAuthError(
    detail?.message ||
      'Cloud Firestore writes require signing in with an authorized admin account.',
    detail?.code || 'unauthorized-account',
    detail?.signedInEmail || current.email || null,
  );
}

export async function getOrCreateAdminProfile(user: {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  photoURL?: string | null;
}): Promise<Profile> {
  // Supabase Google Auth is the sole login system; when Firebase Auth is not
  // active, return a clean editorial profile derived from the verified admin session.
  if (!isFirebaseAdminActive()) {
    await requireSupabaseAccessToken();
    const rawName = (user.displayName || '').trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength);
    const fullName = !rawName || isGenericAdminAuthor(rawName) ? DEFAULT_PUBLIC_AUTHOR.name : rawName;
    return {
      id: user.uid,
      uid: user.uid,
      email: PUBLIC_EDITORIAL_EMAIL,
      fullName,
      photoURL: user.photoURL || null,
      role: 'admin',
      title: 'Managing Editor',
      bio: DEFAULT_PUBLIC_AUTHOR.bio,
    };
  }

  // Refresh the Firebase ID token before touching admins/{uid}; this ensures
  // Firestore receives the current email_verified claim, not a stale token.
  const adminUser = await assertFirebaseAdminWrite();
  if (adminUser.uid !== user.uid) {
    throw new FirebaseAdminAuthError(
      'The requested Admin profile does not match the active authenticated account.',
      'unauthorized-account',
      user.email || null,
    );
  }

  const path = `admins/${adminUser.uid}`;
  const ref = doc(db, 'admins', adminUser.uid);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (snap.exists()) {
    const data = snap.data() as {
      uid: string;
      email: string;
      fullName: string;
      title: string;
      bio: string;
      photoURL?: string;
    };
    const resolvedName =
      data.fullName && !isGenericAdminAuthor(data.fullName)
        ? data.fullName
        : DEFAULT_PUBLIC_AUTHOR.name;
    return {
      id: snap.id,
      uid: data.uid,
      email: data.email,
      fullName: resolvedName,
      photoURL: '',
      role: 'admin',
      title: data.title,
      bio: data.bio || DEFAULT_PUBLIC_AUTHOR.bio,
    };
  }

  const initialName =
    adminUser.displayName && !isGenericAdminAuthor(adminUser.displayName)
      ? adminUser.displayName
      : DEFAULT_PUBLIC_AUTHOR.name;
  const initial = {
    uid: adminUser.uid,
    email: PUBLIC_EDITORIAL_EMAIL,
    fullName: initialName.slice(0, BLUEPRINT_LIMITS.displayNameMaxLength),
    title: 'Senior Editor & Publisher',
    bio: DEFAULT_PUBLIC_AUTHOR.bio,
    photoURL: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, initial);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: adminUser.uid,
    uid: adminUser.uid,
    email: initial.email,
    fullName: initial.fullName,
    photoURL: initial.photoURL,
    role: 'admin',
    title: initial.title,
    bio: initial.bio,
  };
}
export async function updateAdminProfileRecord(
  user: { uid: string; photoURL?: string | null },
  input: { fullName: string; title: string; bio: string; photoURL?: string },
): Promise<Profile> {
  await assertFirebaseAdminWrite();
  const path = `admins/${user.uid}`;
  const rawName = input.fullName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength);
  const cleanName = isGenericAdminAuthor(rawName) ? DEFAULT_PUBLIC_AUTHOR.name : rawName;
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanBio = input.bio.trim().slice(0, 1000) || DEFAULT_PUBLIC_AUTHOR.bio;
  const cleanPhotoUrl = '';
  try {
    await updateDoc(doc(db, 'admins', user.uid), {
      fullName: cleanName,
      title: cleanTitle,
      bio: cleanBio,
      photoURL: cleanPhotoUrl,
      updatedAt: serverTimestamp(),
    });
    return {
      id: user.uid,
      uid: user.uid,
      email: PUBLIC_EDITORIAL_EMAIL,
      fullName: cleanName,
      photoURL: null,
      role: 'admin',
      title: cleanTitle,
      bio: cleanBio,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getAdminArticles(): Promise<Article[]> {
  if (!hasActiveAdminSession()) {
    return [];
  }
  const hasFirestoreAdmin = isFirebaseAdminActive();
  const [{ map: catMap }, settings] = await Promise.all([
    fetchCategoriesMap().catch(() => ({ map: new Map<string, Category>() })),
    fetchSiteSettingsSafe(false),
  ]);

  const [supabaseRes, firestoreRes] = await Promise.allSettled([
    isBrowserHttpRuntime()
      ? fetchWithAdminAuth('/api/admin/posts?limit=500', { method: 'GET' })
      : Promise.resolve(null),
    hasFirestoreAdmin ? fetchAllDocs('posts') : Promise.resolve([]),
  ]);

  const mergedBySlug = new Map<string, Article>();
  let anySourceSucceeded = false;

  if (firestoreRes.status === 'fulfilled') {
    anySourceSucceeded = true;
    for (const d of firestoreRes.value) {
      const hydrated = hydrateArticle(d.id, d.data() as RawPostDoc, catMap, settings);
      const key = (hydrated.slug || hydrated.id).trim().toLowerCase();
      if (key) mergedBySlug.set(key, hydrated);
    }
  }

  let supabaseError: Error | null = null;
  if (supabaseRes.status === 'fulfilled' && supabaseRes.value) {
    const resp = supabaseRes.value;
    if (resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as {
        configured?: boolean;
        rows?: Record<string, unknown>[];
      };
      if (Array.isArray(data.rows)) {
        anySourceSucceeded = true;
        for (const row of data.rows) {
          const mapped = mapSupabasePostRowToArticle(row, catMap, settings);
          if (!mapped) continue;
          const key = (mapped.slug || mapped.id).trim().toLowerCase();
          if (key) mergedBySlug.set(key, mapped);
        }
      }
    } else if (resp.status !== 404) {
      const contentType = (resp.headers?.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html')) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        supabaseError = new Error(errData.error || `Failed to load Supabase articles (HTTP ${resp.status}).`);
      }
    }
  } else if (supabaseRes.status === 'rejected') {
    supabaseError =
      supabaseRes.reason instanceof Error
        ? supabaseRes.reason
        : new Error('Unable to reach Supabase articles endpoint.');
  }

  if (supabaseError && firestoreRes.status !== 'fulfilled') {
    throw supabaseError;
  }
  if (!anySourceSucceeded) {
    if (firestoreRes.status === 'rejected') {
      handleFirestoreError(firestoreRes.reason, OperationType.LIST, 'posts');
    }
  }
  if (supabaseError) {
    throw supabaseError;
  }

  return Array.from(mergedBySlug.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
}

export function buildAdminOverviewFromArticles(
  articles: Article[],
  options: {
    privatePostsAvailable: boolean;
    subscriberCount: number | null;
    inquiryCount: number | null;
    nowMs?: number;
  },
): AdminOverviewData {
  const now = options.nowMs ?? Date.now();
  const publishedArticles = articles.filter((a) => a.status === 'published');
  const publishedCount = publishedArticles.length;
  const draftCount = options.privatePostsAvailable
    ? articles.filter((a) => a.status === 'draft').length
    : null;
  const scheduledCount = options.privatePostsAvailable
    ? articles.filter((a) => a.status === 'scheduled').length
    : null;
  const activeTrendingCount = articles.filter((a) => a.isTrendingActive).length;
  const expiredTrendingCount = articles.filter(
    (a) => !a.isTrendingActive && a.trendingExpiresAtMs > 0 && a.trendingExpiresAtMs <= now,
  ).length;
  const articlesWithViewDataCount = articles.filter((a) => a.hasViewData).length;
  const articlesWithoutViewDataCount = articles.length - articlesWithViewDataCount;
  const totalViews = articles.reduce(
    (acc, a) => acc + (a.hasViewData ? a.viewsCount : 0),
    0,
  );

  return {
    stats: {
      totalArticlesCount: articles.length,
      publishedCount,
      draftCount,
      scheduledCount,
      activeTrendingCount,
      expiredTrendingCount,
      totalViews,
      articlesWithViewDataCount,
      articlesWithoutViewDataCount,
      subscriberCount: options.subscriberCount,
      inquiryCount: options.inquiryCount,
    },
    availability: {
      articlesLoaded: true,
      privatePostsAvailable: options.privatePostsAvailable,
      subscribersAvailable: options.subscriberCount !== null,
      inquiriesAvailable: options.inquiryCount !== null,
    },
    mostViewed: [...publishedArticles]
      .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0))
      .slice(0, 5),
    recentActivity: articles.slice(0, 5),
  };
}

export async function getAdminOverview(preloadedArticles?: Article[]): Promise<AdminOverviewData> {
  if (!hasActiveAdminSession()) {
    return {
      stats: {
        totalArticlesCount: 0,
        publishedCount: 0,
        draftCount: null,
        scheduledCount: null,
        activeTrendingCount: 0,
        expiredTrendingCount: 0,
        totalViews: 0,
        articlesWithViewDataCount: 0,
        articlesWithoutViewDataCount: 0,
        subscriberCount: null,
        inquiryCount: null,
      },
      availability: {
        articlesLoaded: false,
        privatePostsAvailable: false,
        subscribersAvailable: false,
        inquiriesAvailable: false,
      },
      mostViewed: [],
      recentActivity: [],
    };
  }
  const articles = preloadedArticles ?? (await getAdminArticles());
  const privatePostsAvailable = hasActiveAdminSession();
  const hasFirestoreAdmin = isFirebaseAdminActive();

  let subscriberCount: number | null = null;
  let inquiryCount: number | null = null;
  if (hasFirestoreAdmin) {
    try {
      const [verifiedSnap, emailOnlySnap] = await Promise.allSettled([
        getCountFromServer(collection(db, 'subscribers')),
        getCountFromServer(collection(db, 'newsletterSignups')),
      ]);
      const verifiedCount =
        verifiedSnap.status === 'fulfilled' ? verifiedSnap.value.data().count : null;
      const emailOnlyCount =
        emailOnlySnap.status === 'fulfilled' ? emailOnlySnap.value.data().count : null;
      if (verifiedCount === null && emailOnlyCount === null) {
        subscriberCount = null;
      } else {
        subscriberCount = (verifiedCount ?? 0) + (emailOnlyCount ?? 0);
      }
    } catch {
      subscriberCount = null;
    }

    try {
      const inqSnap = await getCountFromServer(collection(db, 'contactInquiries'));
      inquiryCount = inqSnap.data().count;
    } catch {
      inquiryCount = null;
    }
  }

  return buildAdminOverviewFromArticles(articles, {
    privatePostsAvailable,
    subscriberCount,
    inquiryCount,
  });
}

export interface PostSavePayload {
  title: string;
  slug?: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categorySlug: string;
  categoryName: string;
  tagSlugs: string[];
  tagNames: string[];
  newTagNames?: string[];
  authorName: string;
  authorBio?: string;
  authorPhoto?: string;
  status: 'draft' | 'published' | 'scheduled';
  isTrending: boolean;
  trendingStartedAt?: string | null;
  isBreaking: boolean;
  isFeatured: boolean;
  editorsChoice: boolean;
  seoTitle: string;
  seoDescription: string;
  scheduledFor?: string | null;
}

export async function saveAdminPost(
  _user: User | { id?: string; uid?: string; isAdmin?: boolean },
  payload: PostSavePayload,
  existingArticle?: Article | null,
): Promise<string> {
  await requireSupabaseAccessToken();
  const cleanTitle = payload.title.trim().slice(0, BLUEPRINT_LIMITS.titleMaxLength);
  if (!cleanTitle) throw new Error('Article title is required.');

  const cleanSlug = slugify(
    payload.slug?.trim() || cleanTitle,
    BLUEPRINT_LIMITS.postSlugMaxLength,
  );
  const rawContent = (payload.content || '').trim();
  if (payload.status !== 'draft' && countReadableWords(rawContent) === 0) {
    throw new Error('Add readable article text before publishing or scheduling. An image alone is not an article body.');
  }

  const rawAuthorName = payload.authorName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength);
  const cleanAuthorName = isGenericAdminAuthor(rawAuthorName)
    ? DEFAULT_PUBLIC_AUTHOR.name
    : rawAuthorName;
  const cleanAlt = (
    cleanImageCaption(payload.featuredImageAlt) ||
    payload.featuredImageAlt.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim()
  ).slice(0, BLUEPRINT_LIMITS.altMaxLength);

  const response = await fetchWithAdminAuth('/api/admin/posts', {
    method: 'POST',
    body: JSON.stringify({
      id: cleanSlug,
      originalId: existingArticle?.id || '',
      title: cleanTitle,
      slug: cleanSlug,
      excerpt: payload.excerpt.trim().slice(0, BLUEPRINT_LIMITS.excerptMaxLength),
      content: rawContent.slice(0, BLUEPRINT_LIMITS.contentMaxLength),
      featuredImage: payload.featuredImage.trim().slice(0, BLUEPRINT_LIMITS.urlMaxLength),
      featuredImageAlt: cleanAlt,
      categorySlug: payload.categorySlug.trim().slice(0, BLUEPRINT_LIMITS.taxonomySlugMaxLength),
      categoryName: payload.categoryName.trim().slice(0, BLUEPRINT_LIMITS.categoryNameMaxLength),
      tagSlugs: payload.tagSlugs.slice(0, BLUEPRINT_LIMITS.maxTagsPerPost),
      tagNames: payload.tagNames.slice(0, BLUEPRINT_LIMITS.maxTagsPerPost),
      newTagNames: payload.newTagNames || [],
      authorName: cleanAuthorName,
      authorBio: (payload.authorBio || '').trim().slice(0, BLUEPRINT_LIMITS.authorBioMaxLength),
      authorPhoto: (payload.authorPhoto || '').trim().slice(0, BLUEPRINT_LIMITS.urlMaxLength),
      status: payload.status,
      isTrending: Boolean(payload.isTrending),
      trendingStartedAt: payload.trendingStartedAt ?? null,
      trendingStartedAtMs: existingArticle?.trendingStartedAtMs || 0,
      trendingExpiresAtMs: existingArticle?.trendingExpiresAtMs || 0,
      isBreaking: Boolean(payload.isBreaking),
      isFeatured: Boolean(payload.isFeatured),
      editorsChoice: Boolean(payload.editorsChoice),
      seoTitle: payload.seoTitle.trim().slice(0, BLUEPRINT_LIMITS.seoTitleMaxLength),
      seoDescription: payload.seoDescription.trim().slice(0, BLUEPRINT_LIMITS.seoDescMaxLength),
      scheduledFor: payload.scheduledFor ?? null,
      publishedAtMs: existingArticle?.publishedAtMs || 0,
      viewsCount: existingArticle?.viewsCount || 0,
      createdAt: existingArticle?.createdAt || null,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    slug?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || `Unable to save article in Supabase (HTTP ${response.status}).`);
  }

  invalidatePublishedPostsCache();
  if (payload.newTagNames && payload.newTagNames.length > 0) {
    invalidateTagsCache();
  }
  return data.slug || cleanSlug;
}

export async function deleteAdminPost(postId: string): Promise<void> {
  await requireSupabaseAccessToken();
  const cleanId = postId.trim();
  if (!cleanId) throw new Error('Article ID is required.');
  const response = await fetchWithAdminAuth(`/api/admin/posts/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Unable to delete article from Supabase (HTTP ${response.status}).`);
  }
  invalidatePublishedPostsCache();
}

export async function updateTrendingControl(
  post: Article,
  action: 'activate' | 'extend' | 'remove',
  days = 10,
): Promise<void> {
  await requireSupabaseAccessToken();
  const response = await fetchWithAdminAuth(
    `/api/admin/posts/${encodeURIComponent(post.id)}/trending`,
    {
      method: 'POST',
      body: JSON.stringify({
        action,
        days,
        existingPostFallback: {
          id: post.id,
          title: post.title,
          slug: post.slug,
          excerpt: post.excerpt,
          content: post.content,
          featuredImage: post.featuredImage,
          featuredImageAlt: post.featuredImageAlt,
          categorySlug: post.categorySlug,
          categoryName: post.categoryName,
          tagSlugs: post.tags.map((t) => t.slug),
          tagNames: post.tags.map((t) => t.name),
          authorName: post.authorName,
          authorBio: post.authorBio,
          status: post.status,
          isTrending: post.isTrending,
          trendingStartedAtMs: post.trendingStartedAtMs,
          trendingExpiresAtMs: post.trendingExpiresAtMs,
          isBreaking: post.isBreaking,
          isFeatured: post.isFeatured,
          editorsChoice: post.editorsChoice,
          seoTitle: post.seoTitle,
          seoDescription: post.seoDescription,
          scheduledForMs: post.scheduledForMs,
          publishedAtMs: post.publishedAtMs,
          viewsCount: post.viewsCount,
          createdAt: post.createdAt,
        },
      }),
    },
  );
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Unable to update trending status (HTTP ${response.status}).`);
  }
  invalidatePublishedPostsCache();
}

export async function getAdminCategories(): Promise<Category[]> {
  return (await fetchCategoriesMap()).list;
}

export async function saveCategory(
  input: { name: string; slug?: string; description: string; displayOrder: number },
  editingSlug?: string | null,
): Promise<void> {
  await assertFirebaseAdminWrite();
  const name = input.name.trim().slice(0, BLUEPRINT_LIMITS.categoryNameMaxLength);
  if (!name) throw new Error('Category name is required.');
  const slug = slugify(input.slug || name, BLUEPRINT_LIMITS.taxonomySlugMaxLength);
  const description = input.description.trim().slice(0, 400);
  const displayOrder = Math.min(1000, Math.max(0, Math.floor(input.displayOrder || 0)));

  const path = `categories/${slug}`;
  try {
    if (editingSlug && editingSlug === slug) {
      await updateDoc(doc(db, 'categories', slug), {
        name,
        slug,
        description,
        displayOrder,
        updatedAt: serverTimestamp(),
      });
    } else {
      const targetSnap = await getDoc(doc(db, 'categories', slug));
      if (targetSnap.exists()) {
        throw new Error(`A category with slug "${slug}" already exists.`);
      }
      const batch = writeBatch(db);
      batch.set(doc(db, 'categories', slug), {
        name,
        slug,
        description,
        displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (editingSlug && editingSlug !== slug) {
        batch.delete(doc(db, 'categories', editingSlug));
      }
      await batch.commit();
    }
    invalidateCategoriesCache();
    invalidatePublishedPostsCache();
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCategoryRecord(categoryId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
    invalidateCategoriesCache();
    invalidatePublishedPostsCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
  }
}

export async function createTagRecord(nameInput: string): Promise<void> {
  await assertFirebaseAdminWrite();
  const name = nameInput.trim().slice(0, BLUEPRINT_LIMITS.tagNameMaxLength);
  if (!name) throw new Error('Tag name is required.');
  const slug = slugify(name, BLUEPRINT_LIMITS.taxonomySlugMaxLength);
  try {
    const existingTag = await getDoc(doc(db, 'tags', slug));
    if (existingTag.exists()) {
      throw new Error(`Tag "${name}" (${slug}) already exists.`);
    }
    await setDoc(doc(db, 'tags', slug), {
      name,
      slug,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    invalidateTagsCache();
  } catch (error) {
    if (error instanceof Error && error.message.includes('already exists')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `tags/${slug}`);
  }
}

export async function deleteTagRecord(tagId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'tags', tagId));
    invalidateTagsCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tags/${tagId}`);
  }
}

export async function getAdminNavigation(): Promise<NavItem[]> {
  try {
    const docs = await fetchAllDocs('navigation');
    return docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<NavItem, 'id'>) }))
      .sort((a, b) => a.location.localeCompare(b.location) || a.displayOrder - b.displayOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'navigation');
  }
}

export async function createNavItemRecord(input: {
  label: string;
  href: string;
  location: 'header' | 'footer';
  displayOrder: number;
}): Promise<void> {
  await assertFirebaseAdminWrite();
  const cleanLabel = input.label.trim().slice(0, 80);
  const cleanHref = input.href.trim().slice(0, 240);
  if (!cleanLabel) throw new Error('Navigation label is required.');
  if (!cleanHref || !/^(\/|https?:\/\/|#)/i.test(cleanHref)) {
    throw new Error('Destination path must start with /, http://, https://, or #.');
  }
  const id = toSafeId(`nav-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  try {
    await setDoc(doc(db, 'navigation', id), {
      label: cleanLabel,
      href: cleanHref,
      location: input.location,
      displayOrder: Math.min(1000, Math.max(0, Math.floor(input.displayOrder || 0))),
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    invalidateNavigationCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `navigation/${id}`);
  }
}

export async function toggleNavItemActive(item: NavItem): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await updateDoc(doc(db, 'navigation', item.id), {
      isActive: !item.isActive,
      updatedAt: serverTimestamp(),
    });
    invalidateNavigationCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `navigation/${item.id}`);
  }
}

export async function deleteNavItemRecord(navId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'navigation', navId));
    invalidateNavigationCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `navigation/${navId}`);
  }
}

export async function getAdminSettings(options?: {
  fromServer?: boolean;
}): Promise<SiteSettings> {
  try {
    const settingsRef = doc(db, 'settings', 'site');
    const snap = options?.fromServer
      ? await getDocFromServer(settingsRef)
      : await getDoc(settingsRef);
    if (snap.exists()) {
      const data = snap.data() as Partial<Omit<SiteSettings, 'id'>>;
      return {
        ...DEFAULT_SITE_SETTINGS,
        ...data,
        id: snap.id,
        contactEmail: sanitizePublicEmail(data.contactEmail),
        ga4MeasurementId: data.ga4MeasurementId || '',
        gscVerificationTag: data.gscVerificationTag || '',
        gscSiteUrl: data.gscSiteUrl || DEFAULT_SITE_SETTINGS.gscSiteUrl,
      };
    }
    return DEFAULT_SITE_SETTINGS;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'settings/site');
  }
}

export async function saveAdminSettings(settings: SiteSettings): Promise<void> {
  await assertFirebaseAdminWrite();
  const cleanEmail = sanitizePublicEmail(settings.contactEmail?.trim() || '').slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid editorial contact email address.');
  }

  try {
    await setDoc(doc(db, 'settings', 'site'), {
      siteName: (settings.siteName || '').trim().slice(0, 120) || DEFAULT_SITE_SETTINGS.siteName,
      tagline: (settings.tagline || '').trim().slice(0, 240),
      logoText: (settings.logoText || '').trim().slice(0, 80) || DEFAULT_SITE_SETTINGS.logoText,
      contactEmail: cleanEmail,
      defaultSeoTitle: (settings.defaultSeoTitle || '').trim().slice(0, 160),
      defaultSeoDescription: (settings.defaultSeoDescription || '').trim().slice(0, 320),
      twitterHandle: (settings.twitterHandle || '').trim().slice(0, 80),
      commentsEnabled: Boolean(settings.commentsEnabled),
      newsletterHeading: (settings.newsletterHeading || '').trim().slice(0, 160),
      newsletterSubheading: (settings.newsletterSubheading || '').trim().slice(0, 320),
      tickerText: (settings.tickerText || '').trim().slice(0, 400),
      footerAbout: (settings.footerAbout || '').trim().slice(0, 500),
      socialLinksJson: (settings.socialLinksJson || '').trim().slice(0, 1000) || '{}',
      ga4MeasurementId: (settings.ga4MeasurementId || '')
        .trim()
        .slice(0, BLUEPRINT_LIMITS.ga4IdMaxLength),
      gscVerificationTag: (settings.gscVerificationTag || '')
        .trim()
        .slice(0, BLUEPRINT_LIMITS.gscTagMaxLength),
      gscSiteUrl:
        (settings.gscSiteUrl || '')
          .trim()
          .slice(0, BLUEPRINT_LIMITS.gscSiteUrlMaxLength) ||
        DEFAULT_SITE_SETTINGS.gscSiteUrl,
      defaultAuthorName:
        (settings.defaultAuthorName || '')
          .trim()
          .slice(0, BLUEPRINT_LIMITS.displayNameMaxLength) ||
        DEFAULT_PUBLIC_AUTHOR.name,
      defaultAuthorBio: (settings.defaultAuthorBio || '')
        .trim()
        .slice(0, BLUEPRINT_LIMITS.authorBioMaxLength),
      defaultAuthorPhoto: '',
      updatedAt: serverTimestamp(),
    });
    invalidateSiteSettingsCache();
    invalidatePublishedPostsCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/site');
  }
}

export async function getAdminMedia(): Promise<MediaItem[]> {
  if (!hasActiveAdminSession()) {
    return [];
  }
  const hasFirestoreAdmin = isFirebaseAdminActive();
  const [supaRes, firestoreRes] = await Promise.allSettled([
    isBrowserHttpRuntime()
      ? fetchWithAdminAuth('/api/admin/media?limit=250', { method: 'GET' })
      : Promise.resolve(null),
    hasFirestoreAdmin ? fetchAllDocs('media') : Promise.resolve([]),
  ]);

  const byKey = new Map<string, MediaItem>();
  let anySucceeded = false;

  if (firestoreRes.status === 'fulfilled') {
    anySucceeded = true;
    for (const d of firestoreRes.value) {
      const data = d.data() as Omit<MediaItem, 'id' | 'createdAt'> & { createdAt?: unknown };
      const item: MediaItem = {
        id: d.id,
        filename: data.filename,
        mimeType: data.mimeType,
        url: data.url,
        driveFileId: data.driveFileId,
        altText: data.altText,
        caption: data.caption,
        ownerUid: data.ownerUid,
        createdAt: new Date(toTimestampMs(data.createdAt)).toISOString(),
      };
      byKey.set(item.url || item.id, item);
    }
  }

  if (supaRes.status === 'fulfilled' && supaRes.value && supaRes.value.ok) {
    const data = (await supaRes.value.json().catch(() => ({}))) as {
      rows?: Array<Record<string, unknown>>;
    };
    if (Array.isArray(data.rows)) {
      anySucceeded = true;
      for (const row of data.rows) {
        const url = typeof row.url === 'string' ? row.url : '';
        const id = typeof row.id === 'string' ? row.id : url;
        if (!id || !url) continue;
        byKey.set(url || id, {
          id,
          filename: typeof row.filename === 'string' ? row.filename : 'image.jpg',
          mimeType: typeof row.mime_type === 'string' ? row.mime_type : 'image/jpeg',
          url,
          altText: typeof row.alt_text === 'string' ? row.alt_text : '',
          caption: typeof row.caption === 'string' ? row.caption : '',
          ownerUid: typeof row.owner_uid === 'string' ? row.owner_uid : '',
          createdAt:
            typeof row.created_at === 'string'
              ? row.created_at
              : new Date().toISOString(),
        });
      }
    }
  }

  if (!anySucceeded && firestoreRes.status === 'rejected') {
    handleFirestoreError(firestoreRes.reason, OperationType.LIST, 'media');
  }

  return Array.from(byKey.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function addAdminMediaAsset(
  _user: User | { id?: string; uid?: string; isAdmin?: boolean },
  input: {
    filename: string;
    mimeType?: string;
    url: string;
    driveFileId?: string;
    altText: string;
    caption?: string;
  },
): Promise<string> {
  await requireSupabaseAccessToken();
  const cleanUrl = input.url.trim().slice(0, 1000);
  if (!cleanUrl || !/^(https?:\/\/|\/)/i.test(cleanUrl)) {
    throw new Error('Image URL must start with https://, http://, or /.');
  }

  const response = await fetchWithAdminAuth('/api/admin/media', {
    method: 'POST',
    body: JSON.stringify({
      filename: input.filename.trim().slice(0, 240) || 'image.jpg',
      mimeType: (input.mimeType?.trim() || 'image/jpeg').slice(0, 120),
      url: cleanUrl,
      altText: input.altText.trim().slice(0, 300),
      caption: (input.caption || '').trim().slice(0, 300),
    }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    error?: string;
  };
  if (!response.ok || !data.id) {
    throw new Error(data.error || `Unable to save media asset to Supabase (HTTP ${response.status}).`);
  }
  return data.id;
}

export async function deleteAdminMediaAsset(mediaId: string): Promise<void> {
  await requireSupabaseAccessToken();
  const response = await fetchWithAdminAuth(`/api/admin/media/${encodeURIComponent(mediaId)}`, {
    method: 'DELETE',
  });
  const data = (await response.json().catch(() => ({}))) as {
    deletedAssetRow?: boolean;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || `Unable to delete media asset (HTTP ${response.status}).`);
  }
  // If this asset existed only in legacy Firestore media metadata, remove the legacy entry cleanly.
  if (!data.deletedAssetRow) {
    await deleteDoc(doc(db, 'media', mediaId)).catch(() => {});
  }
}

export async function getAdminContactInquiries(): Promise<ContactInquiry[]> {
  if (!isFirebaseAdminActive()) {
    return [];
  }
  try {
    const docs = await fetchAllDocs('contactInquiries');
    return docs
      .map((d) => {
        const data = d.data() as Omit<ContactInquiry, 'id' | 'createdAt'> & {
          createdAt?: unknown;
        };
        return {
          id: d.id,
          ownerId: data.ownerId,
          senderName: data.senderName,
          senderEmail: data.senderEmail,
          subject: data.subject,
          message: data.message,
          sentViaGmail: data.sentViaGmail,
          createdAt: new Date(toTimestampMs(data.createdAt)).toISOString(),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'contactInquiries');
  }
}

export async function deleteAdminContactInquiry(inquiryId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'contactInquiries', inquiryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `contactInquiries/${inquiryId}`);
  }
}

export function subscribeLiveSessions(
  onData: (sessions: ActiveSessionRecord[]) => void,
  onError?: (err: Error) => void,
): () => void {
  if (!isFirebaseAdminActive()) {
    onData([]);
    return () => {};
  }
  const path = 'activeSessions';
  const q = query(collection(db, path), orderBy('lastSeenMs', 'desc'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const items: ActiveSessionRecord[] = snap.docs
        .map((d) => {
          const data = d.data() as Omit<ActiveSessionRecord, 'id'>;
          return {
            id: d.id,
            sessionId: data.sessionId || d.id,
            path: data.path || '/',
            articleSlug: data.articleSlug || '',
            articleTitle: data.articleTitle || '',
            country: data.country || 'Unknown',
            countryCode: data.countryCode || 'XX',
            city: data.city || 'Unknown',
            source: data.source || 'Direct',
            deviceType: data.deviceType === 'Mobile' ? ('Mobile' as const) : ('Desktop' as const),
            lastSeenMs: Number(data.lastSeenMs || 0),
          };
        })
        .sort((a, b) => b.lastSeenMs - a.lastSeenMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error('Failed to subscribe to live sessions.'));
      }
    },
  );
}

export async function getAnalyticsPageVisits(): Promise<PageVisitRecord[]> {
  if (!isFirebaseAdminActive()) {
    return [];
  }
  const path = 'pageVisits';
  try {
    const docs = await fetchAllDocs(path, [], 500);
    return docs
      .map((d) => {
        const data = d.data() as Omit<PageVisitRecord, 'id'>;
        return {
          id: d.id,
          sessionId: data.sessionId || '',
          path: data.path || '/',
          articleSlug: data.articleSlug || '',
          articleTitle: data.articleTitle || '',
          country: data.country || 'Unknown',
          countryCode: data.countryCode || 'XX',
          city: data.city || 'Unknown',
          source: data.source || 'Direct',
          deviceType: data.deviceType === 'Mobile' ? ('Mobile' as const) : ('Desktop' as const),
          dwellSeconds: Number(data.dwellSeconds || 0),
          visitedAtMs: Number(data.visitedAtMs || 0),
        };
      })
      .sort((a, b) => b.visitedAtMs - a.visitedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ============================================================================
// DIRECT SPONSOR BANNERS
// ============================================================================
let cachedActiveSponsors: { items: SponsorBanner[]; fetchedAtMs: number } | null = null;
let inFlightActiveSponsors: Promise<SponsorBanner[]> | null = null;
const SPONSOR_CACHE_TTL_MS = 60_000;

export function invalidateActiveSponsorsCache(): void {
  cachedActiveSponsors = null;
  inFlightActiveSponsors = null;
}

function mapSponsorDoc(id: string, data: DocumentData): SponsorBanner {
  const placementRaw = String(data.placement || 'leaderboard');
  const placement: SponsorPlacement =
    placementRaw === 'top-banner' ||
    placementRaw === 'sidebar-rect' ||
    placementRaw === 'sidebar-tall' ||
    placementRaw === 'in-article'
      ? placementRaw
      : 'leaderboard';
  const durationRaw = Number(data.durationDays);
  const startRaw = Number(data.startAtMs);
  const endRaw = Number(data.endAtMs);
  const priorityRaw = Number(data.priority);
  return {
    id,
    title: String(data.title || '').trim(),
    placement,
    imageUrl: String(data.imageUrl || '').trim(),
    altText: String(data.altText || '').trim(),
    targetUrl: String(data.targetUrl || '').trim(),
    badgeText: String(data.badgeText || 'Sponsored').trim() || 'Sponsored',
    isActive: Boolean(data.isActive),
    advertiserName: data.advertiserName ? String(data.advertiserName).trim() : '',
    durationDays: Number.isFinite(durationRaw) && durationRaw >= 0 ? Math.round(durationRaw) : 0,
    startAtMs: Number.isFinite(startRaw) && startRaw > 0 ? Math.round(startRaw) : 0,
    endAtMs: Number.isFinite(endRaw) && endRaw > 0 ? Math.round(endRaw) : 0,
    priority:
      Number.isFinite(priorityRaw) && priorityRaw >= 1 && priorityRaw <= 100
        ? Math.round(priorityRaw)
        : 50,
    notes: data.notes ? String(data.notes).trim() : '',
    createdAt: data.createdAt ? new Date(toTimestampMs(data.createdAt)).toISOString() : null,
    updatedAt: data.updatedAt ? new Date(toTimestampMs(data.updatedAt)).toISOString() : null,
  };
}

export function isSponsorBannerLiveNow(banner: SponsorBanner, nowMs = Date.now()): boolean {
  if (!banner.isActive) return false;
  if (banner.startAtMs && banner.startAtMs > nowMs) return false;
  if (banner.endAtMs && banner.endAtMs < nowMs) return false;
  return true;
}

export async function getActiveSponsorBanners(): Promise<SponsorBanner[]> {
  const nowMs = Date.now();
  if (cachedActiveSponsors && nowMs - cachedActiveSponsors.fetchedAtMs < SPONSOR_CACHE_TTL_MS) {
    return cachedActiveSponsors.items.filter((item) => isSponsorBannerLiveNow(item, nowMs));
  }
  if (inFlightActiveSponsors) {
    return inFlightActiveSponsors;
  }
  const promise = (async () => {
    try {
      const snap = await getDocs(
        query(collection(db, 'sponsors'), where('isActive', '==', true), limit(40)),
      );
      const fetchedAt = Date.now();
      const items = snap.docs
        .map((d) => mapSponsorDoc(d.id, d.data()))
        .filter((s) => Boolean(/^(https?:\/\/|\/)/i.test(s.imageUrl) && s.targetUrl.startsWith('https://')))
        .sort((a, b) => {
          const prioDiff = (b.priority ?? 50) - (a.priority ?? 50);
          if (prioDiff !== 0) return prioDiff;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        });
      cachedActiveSponsors = { items, fetchedAtMs: fetchedAt };
      return items.filter((item) => isSponsorBannerLiveNow(item, fetchedAt));
    } catch {
      return [];
    }
  })().finally(() => {
    if (inFlightActiveSponsors === promise) {
      inFlightActiveSponsors = null;
    }
  });
  inFlightActiveSponsors = promise;
  return promise;
}

export async function getAdminSponsorBanners(): Promise<SponsorBanner[]> {
  if (!isFirebaseAdminActive()) return [];
  const path = 'sponsors';
  try {
    const docs = await fetchAllDocs(path, [], 100);
    return docs
      .map((d) => mapSponsorDoc(d.id, d.data()))
      .sort((a, b) => {
        const prioDiff = (b.priority ?? 50) - (a.priority ?? 50);
        if (prioDiff !== 0) return prioDiff;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSponsorBanner(
  input: {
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
  },
  existingId?: string | null,
): Promise<string> {
  await assertFirebaseAdminWrite();
  const title = input.title.trim().slice(0, 120);
  const imageUrl = input.imageUrl.trim().slice(0, 1000);
  const altText = input.altText.trim().slice(0, 240);
  const targetUrl = input.targetUrl.trim().slice(0, 1000);
  const badgeText = (input.badgeText.trim() || 'Sponsored').slice(0, 32);
  const advertiserName = (input.advertiserName || '').trim().slice(0, 120);
  const notes = (input.notes || '').trim().slice(0, 500);
  const durationDays = Math.min(3650, Math.max(0, Math.round(Number(input.durationDays) || 0)));
  const startAtMs = Math.max(0, Math.round(Number(input.startAtMs) || 0));
  const endAtMs = Math.max(0, Math.round(Number(input.endAtMs) || 0));
  const priority = Math.min(100, Math.max(1, Math.round(Number(input.priority) || 50)));

  if (!title) throw new Error('Campaign title is required.');
  if (!imageUrl || !/^(https?:\/\/|\/)/i.test(imageUrl)) {
    throw new Error('Banner image must be uploaded or use an https://, http://, or / path.');
  }
  if (!/^https:\/\/.+/.test(targetUrl)) {
    throw new Error('Redirect / destination URL must start with https://');
  }
  if (startAtMs > 0 && endAtMs > 0 && endAtMs <= startAtMs) {
    throw new Error('End date must be after the start date.');
  }

  const sponsorId = existingId || toSafeId(`sp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const ref = doc(db, 'sponsors', sponsorId);
  const path = `sponsors/${sponsorId}`;

  const payload = {
    title,
    placement: input.placement,
    imageUrl,
    altText,
    targetUrl,
    badgeText,
    isActive: Boolean(input.isActive),
    advertiserName,
    durationDays,
    startAtMs,
    endAtMs,
    priority,
    notes,
  };

  try {
    if (existingId) {
      const existingSnap = await getDoc(ref);
      await updateDoc(ref, {
        ...payload,
        createdAt: existingSnap.data()?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    invalidateActiveSponsorsCache();
    return sponsorId;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteSponsorBannerRecord(sponsorId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  const path = `sponsors/${sponsorId}`;
  try {
    await deleteDoc(doc(db, 'sponsors', sponsorId));
    invalidateActiveSponsorsCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// READER COMMENTS & MODERATION
// ============================================================================
function mapCommentDoc(id: string, data: DocumentData): ArticleComment {
  const statusRaw = String(data.status || 'pending');
  const status: CommentStatus =
    statusRaw === 'approved' || statusRaw === 'rejected' ? statusRaw : 'pending';
  return {
    id,
    postSlug: String(data.postSlug || '').trim(),
    postTitle: String(data.postTitle || '').trim(),
    authorName: String(data.authorName || '').trim(),
    body: String(data.body || '').trim(),
    status,
    createdAt: data.createdAt ? new Date(toTimestampMs(data.createdAt)).toISOString() : null,
    updatedAt: data.updatedAt ? new Date(toTimestampMs(data.updatedAt)).toISOString() : null,
  };
}

export async function getApprovedArticleComments(postSlug: string): Promise<ArticleComment[]> {
  const cleanSlug = postSlug.trim().toLowerCase();
  if (!cleanSlug) return [];

  const now = Date.now();
  const cached = cachedArticleComments.get(cleanSlug);
  if (cached && now - cached.fetchedAtMs < PUBLIC_READ_CACHE_TTL_MS) {
    return cached.value;
  }

  const pending = inFlightArticleComments.get(cleanSlug);
  if (pending) {
    return pending;
  }

  const promise = (async () => {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'comments'),
          where('status', '==', 'approved'),
          where('postSlug', '==', cleanSlug),
          limit(100),
        ),
      );
      const items = snap.docs
        .map((d) => mapCommentDoc(d.id, d.data()))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      if (cachedArticleComments.has(cleanSlug)) {
        cachedArticleComments.delete(cleanSlug);
      } else if (cachedArticleComments.size >= MAX_CACHED_ARTICLE_COMMENTS) {
        const oldestKey = cachedArticleComments.keys().next().value;
        if (oldestKey) cachedArticleComments.delete(oldestKey);
      }
      cachedArticleComments.set(cleanSlug, { value: items, fetchedAtMs: Date.now() });
      return items;
    } catch (error) {
      if (isClientQuotaError(error) && cached) {
        return cached.value;
      }
      return [];
    }
  })().finally(() => {
    if (inFlightArticleComments.get(cleanSlug) === promise) {
      inFlightArticleComments.delete(cleanSlug);
    }
  });

  inFlightArticleComments.set(cleanSlug, promise);
  return promise;
}

export async function getAdminComments(): Promise<ArticleComment[]> {
  if (!isFirebaseAdminActive()) return [];
  const path = 'comments';
  try {
    const docs = await fetchAllDocs(path, [], 250);
    return docs
      .map((d) => mapCommentDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function moderateArticleComment(
  comment: ArticleComment,
  nextStatus: CommentStatus,
): Promise<void> {
  await assertFirebaseAdminWrite();
  const path = `comments/${comment.id}`;
  try {
    await updateDoc(doc(db, 'comments', comment.id), {
      postSlug: comment.postSlug,
      postTitle: comment.postTitle,
      authorName: comment.authorName,
      body: comment.body,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    invalidateArticleCommentsCache(comment.postSlug);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteArticleCommentRecord(commentId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  const path = `comments/${commentId}`;
  try {
    await deleteDoc(doc(db, 'comments', commentId));
    invalidateArticleCommentsCache();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
