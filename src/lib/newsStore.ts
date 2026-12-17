import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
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
import type {
  ActiveSessionRecord,
  AdminOverviewData,
  Article,
  BootstrapData,
  Category,
  ContactInquiry,
  HomeData,
  MediaItem,
  NavItem,
  PageVisitRecord,
  Profile,
  SiteSettings,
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

export const EDITORIAL_SHOWCASE_IMAGES = {
  summit: heroSummitImg,
  semiconductor: techSemiconductorImg,
  lahore: pakistanLahoreImg,
  finance: businessFinanceImg,
  climate: worldClimateImg,
  stadium: sportsStadiumImg,
} as const;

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

export function authorToSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'editorial-desk'
  );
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
  tagline: 'Independent Global Journalism & Trending Investigations',
  logoText: 'Trend Khabar',
  contactEmail: PUBLIC_EDITORIAL_EMAIL,
  defaultSeoTitle: 'Trend Khabar — Global News & Trending Reporting',
  defaultSeoDescription:
    'Read trending global investigations, breaking dispatches, and authoritative reporting across world affairs, technology, business, science, and culture.',
  twitterHandle: '@trendkhabar',
  commentsEnabled: false,
  newsletterHeading: 'The Morning Dispatch',
  newsletterSubheading:
    'Essential global reporting and trending investigations delivered every weekday morning.',
  tickerText:
    'Geneva Accord Sets New Sovereign AI & Clean Grid Standards · Asia-Pacific Semiconductor Foundries Reach Record Capacity · Arctic Monitoring Network Publishes 2026 Cryosphere Report',
  footerAbout:
    'An independent international newsroom dedicated to verifiable reporting, investigative depth, and clear daily coverage of global affairs.',
  socialLinksJson: JSON.stringify({
    x: 'https://x.com',
    linkedin: 'https://linkedin.com',
    youtube: 'https://youtube.com',
  }),
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: 'https://trendkhabar.com/',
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
      'International diplomacy, geopolitical shifts, and cross-border reporting from global bureaus.',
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
  viewsCount: number;
  scheduledForMs: number;
  publishedAtMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function hydrateArticle(
  id: string,
  raw: RawPostDoc,
  catLookup: Map<string, Category>,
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

  const categoryObj: Category | null = raw.categorySlug
    ? catLookup.get(raw.categorySlug) || {
        id: raw.categorySlug,
        name: raw.categoryName || raw.categorySlug,
        slug: raw.categorySlug,
        description: '',
        displayOrder: 0,
      }
    : null;

  const tags: Tag[] = (raw.tagSlugs || []).map((tSlug, idx) => ({
    id: tSlug,
    slug: tSlug,
    name: raw.tagNames?.[idx] || tSlug,
  }));

  const createdAtMs = toTimestampMs(raw.createdAt);
  const updatedAtMs = toTimestampMs(raw.updatedAt);

  return {
    id,
    title: raw.title,
    slug: raw.slug,
    excerpt: raw.excerpt,
    content: raw.content,
    featuredImage: normalizeAssetUrl(raw.featuredImage),
    featuredImageAlt: raw.featuredImageAlt,
    categoryId: raw.categorySlug || null,
    categorySlug: raw.categorySlug || '',
    categoryName: raw.categoryName || '',
    authorUid: raw.authorUid,
    authorName: raw.authorName,
    authorEmail: raw.authorEmail,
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
    seoTitle: raw.seoTitle,
    seoDescription: raw.seoDescription,
    readingTimeMinutes: raw.readingTimeMinutes || 3,
    viewsCount: raw.viewsCount || 0,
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

async function fetchCategoriesMap(): Promise<{
  list: Category[];
  map: Map<string, Category>;
}> {
  try {
    const snap = await getDocs(query(collection(db, 'categories'), limit(50)));
    const list: Category[] = snap.docs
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
    return { list, map };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'categories');
  }
}

async function fetchPublishedPosts(catMap?: Map<string, Category>): Promise<Article[]> {
  const resolvedMap = catMap || (await fetchCategoriesMap()).map;
  try {
    const snap = await getDocs(
      query(collection(db, 'posts'), where('status', '==', 'published'), limit(100)),
    );
    return snap.docs
      .map((d) => hydrateArticle(d.id, d.data() as RawPostDoc, resolvedMap))
      .sort(sortByPublishedDesc);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'posts');
  }
}

export async function getPublicBootstrap(options?: {
  fromServer?: boolean;
}): Promise<BootstrapData> {
  const settingsRef = doc(db, 'settings', 'site');

  const [settingsResult, categoriesResult, navResult] = await Promise.allSettled([
    options?.fromServer ? getDocFromServer(settingsRef) : getDoc(settingsRef),
    fetchCategoriesMap(),
    getDocs(query(collection(db, 'navigation'), limit(50))),
  ]);

  let settings: SiteSettings | null = null;
  if (settingsResult.status === 'fulfilled' && settingsResult.value.exists()) {
    const raw = settingsResult.value.data() as Partial<Omit<SiteSettings, 'id'>>;
    settings = {
      ...DEFAULT_SITE_SETTINGS,
      ...raw,
      id: settingsResult.value.id,
      contactEmail: sanitizePublicEmail(raw.contactEmail),
      ga4MeasurementId: raw.ga4MeasurementId || '',
      gscVerificationTag: raw.gscVerificationTag || '',
      gscSiteUrl: raw.gscSiteUrl || DEFAULT_SITE_SETTINGS.gscSiteUrl,
    };
  }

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
    navList = navResult.value.docs
      .map((d) => {
        const data = d.data() as Omit<NavItem, 'id'>;
        return { id: d.id, ...data };
      })
      .sort((a, b) => a.location.localeCompare(b.location) || a.displayOrder - b.displayOrder);
  }

  let breaking: Article[] = [];
  try {
    const published = await fetchPublishedPosts(catMap);
    breaking = published.filter((a) => a.isBreaking).slice(0, 5);
  } catch {
    breaking = [];
  }

  return {
    settings: settings || DEFAULT_SITE_SETTINGS,
    categories:
      categoriesList.length > 0
        ? categoriesList
        : DEFAULT_CATEGORIES_SEED.map((c) => ({ ...c, id: c.slug })),
    navigation:
      navList.length > 0
        ? navList
        : DEFAULT_NAVIGATION_SEED.map((n) => ({ ...n, isActive: true })),
    breaking,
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

export async function getCategoryArticles(opts: {
  slug: string;
  page?: number;
  limit?: number;
}) {
  const cleanSlug = opts.slug.trim().toLowerCase();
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
  const matching = published.filter((a) => a.categorySlug === cleanSlug);
  const popular = [...matching].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5);

  const pageSize = opts.limit || 9;
  const page = Math.max(1, opts.page || 1);
  const total = matching.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = matching.slice((page - 1) * pageSize, page * pageSize);

  return { category, items, popular, total, page, totalPages };
}

export async function getAuthorArticles(opts: {
  slug: string;
  page?: number;
  limit?: number;
}) {
  const cleanSlug = opts.slug.trim().toLowerCase();
  if (!cleanSlug) return null;

  const published = await fetchPublishedPosts();
  const matching = published.filter((a) => authorToSlug(a.authorName) === cleanSlug);
  if (matching.length === 0) return null;

  const authorName = matching[0].authorName || cleanSlug.replace(/-/g, ' ');
  const pageSize = opts.limit || 9;
  const page = Math.max(1, opts.page || 1);
  const total = matching.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = matching.slice((page - 1) * pageSize, page * pageSize);

  return {
    authorName,
    authorSlug: cleanSlug,
    items,
    total,
    page,
    totalPages,
  };
}

export async function getArticleBySlug(slug: string): Promise<{
  article: Article;
  related: Article[];
  trending: Article[];
  previousArticle: Article | null;
  nextArticle: Article | null;
} | null> {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug || !BLUEPRINT_LIMITS.slugPattern.test(cleanSlug)) {
    return null;
  }

  const { map: catMap } = await fetchCategoriesMap();
  let targetDoc: Article | null = null;

  try {
    const snap = await getDoc(doc(db, 'posts', cleanSlug));
    if (snap.exists()) {
      const hydrated = hydrateArticle(snap.id, snap.data() as RawPostDoc, catMap);
      if (hydrated.status === 'published') {
        targetDoc = hydrated;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `posts/${cleanSlug}`);
  }

  const published = await fetchPublishedPosts(catMap);
  if (!targetDoc) {
    targetDoc = published.find((a) => a.slug === cleanSlug) || null;
  }
  if (!targetDoc) return null;

  const related = published
    .filter((a) => a.id !== targetDoc!.id && a.categorySlug === targetDoc!.categorySlug)
    .slice(0, 4);

  const trending = published
    .filter((a) => a.isTrendingActive && a.id !== targetDoc!.id)
    .slice(0, 5);

  const currentIdx = published.findIndex((a) => a.id === targetDoc!.id);
  const previousArticle = currentIdx > 0 ? published[currentIdx - 1] : null;
  const nextArticle =
    currentIdx >= 0 && currentIdx < published.length - 1 ? published[currentIdx + 1] : null;

  return {
    article: targetDoc,
    related,
    trending,
    previousArticle,
    nextArticle,
  };
}

export async function incrementArticleView(postId: string): Promise<boolean> {
  const cleanId = postId.trim().toLowerCase();
  if (!cleanId || !BLUEPRINT_LIMITS.slugPattern.test(cleanId)) return false;

  const sessionKey = `tk_viewed_${cleanId}`;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage?.getItem(sessionKey)) {
      return false;
    }
    await updateDoc(doc(db, 'posts', cleanId), {
      viewsCount: increment(1),
    });
    if (typeof window !== 'undefined') {
      window.sessionStorage?.setItem(sessionKey, '1');
    }
    return true;
  } catch {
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

export async function getPublicTags(): Promise<Tag[]> {
  try {
    const snap = await getDocs(query(collection(db, 'tags'), limit(100)));
    return snap.docs
      .map((d) => {
        const data = d.data() as { name: string; slug: string };
        return { id: d.id, name: data.name, slug: data.slug };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tags');
  }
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

let secretAdminSessionActive = false;

export function setSecretAdminSessionActive(active: boolean) {
  secretAdminSessionActive = active;
}

export function isFirebaseAdminActive(): boolean {
  const current = auth.currentUser;
  return Boolean(current && isAuthorizedAdminUser(current));
}

export function hasActiveAdminSession(expectedUid?: string): boolean {
  if (isFirebaseAdminActive()) {
    if (expectedUid && auth.currentUser?.uid !== expectedUid) return false;
    return true;
  }
  if (secretAdminSessionActive) {
    if (expectedUid && expectedUid !== 'secret-admin') return false;
    return true;
  }
  return false;
}

async function assertFirebaseAdminWrite(): Promise<User> {
  const current = await waitForFirebaseAuthReady();
  if (!current) {
    const detail = describeAdminAuthRequirement(null);
    throw new FirebaseAdminAuthError(
      detail?.message ||
        'Cloud Firestore writes require connecting an authorized Google publisher account.',
      'auth-required',
      null,
    );
  }
  if (isAuthorizedAdminUser(current)) {
    return current;
  }
  // Support UID-based /admins/{uid} authorization from firestore.rules if explicitly provisioned
  try {
    const adminDocSnap = await getDoc(doc(db, 'admins', current.uid));
    if (adminDocSnap.exists()) {
      return current;
    }
  } catch {
    // Non-admin read falls back to descriptive email/verification check
  }
  const detail = describeAdminAuthRequirement(current);
  throw new FirebaseAdminAuthError(
    detail?.message ||
      'Cloud Firestore writes require connecting an authorized Google publisher account.',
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
  if (!hasActiveAdminSession(user.uid)) {
    throw new Error('Authorized publisher session required.');
  }
  if (!isFirebaseAdminActive()) {
    return {
      id: user.uid,
      uid: user.uid,
      email: PUBLIC_EDITORIAL_EMAIL,
      fullName: (user.displayName || 'Managing Editor').slice(
        0,
        BLUEPRINT_LIMITS.displayNameMaxLength,
      ),
      photoURL: user.photoURL || null,
      role: 'admin',
      title: 'Chief Editor & Publisher',
      bio: 'Editorial publisher at Trend Khabar.',
    };
  }

  const path = `admins/${user.uid}`;
  const ref = doc(db, 'admins', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as {
        uid: string;
        email: string;
        fullName: string;
        title: string;
        bio: string;
      };
      return {
        id: snap.id,
        uid: data.uid,
        email: data.email,
        fullName: data.fullName,
        photoURL: user.photoURL || null,
        role: 'admin',
        title: data.title,
        bio: data.bio,
      };
    }

    const initial = {
      uid: user.uid,
      email: PUBLIC_EDITORIAL_EMAIL,
      fullName: (user.displayName || 'Managing Editor').slice(
        0,
        BLUEPRINT_LIMITS.displayNameMaxLength,
      ),
      title: 'Chief Editor & Publisher',
      bio: 'Editorial publisher at Trend Khabar.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, initial);
    return {
      id: user.uid,
      uid: user.uid,
      email: initial.email,
      fullName: initial.fullName,
      photoURL: user.photoURL || null,
      role: 'admin',
      title: initial.title,
      bio: initial.bio,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAdminProfileRecord(
  user: { uid: string; photoURL?: string | null },
  input: { fullName: string; title: string; bio: string },
): Promise<Profile> {
  await assertFirebaseAdminWrite();
  const path = `admins/${user.uid}`;
  const cleanName =
    input.fullName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength) || 'Managing Editor';
  const cleanTitle = input.title.trim().slice(0, 120);
  const cleanBio = input.bio.trim().slice(0, 1000);
  try {
    await updateDoc(doc(db, 'admins', user.uid), {
      fullName: cleanName,
      title: cleanTitle,
      bio: cleanBio,
      updatedAt: serverTimestamp(),
    });
    return {
      id: user.uid,
      uid: user.uid,
      email: PUBLIC_EDITORIAL_EMAIL,
      fullName: cleanName,
      photoURL: user.photoURL || null,
      role: 'admin',
      title: cleanTitle,
      bio: cleanBio,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function seedInitialNewsroomIfNeeded(user: User, forcePostsOnly = false): Promise<boolean> {
  if (!isFirebaseAdminActive() || auth.currentUser?.uid !== user.uid) {
    return false;
  }
  const settingsRef = doc(db, 'settings', 'site');
  const settingsSnap = await getDoc(settingsRef);
  if (settingsSnap.exists() && !forcePostsOnly) {
    return false;
  }

  const batch = writeBatch(db);

  if (!settingsSnap.exists()) {
    batch.set(settingsRef, {
      siteName: DEFAULT_SITE_SETTINGS.siteName,
      tagline: DEFAULT_SITE_SETTINGS.tagline,
      logoText: DEFAULT_SITE_SETTINGS.logoText,
      contactEmail: PUBLIC_EDITORIAL_EMAIL,
      defaultSeoTitle: DEFAULT_SITE_SETTINGS.defaultSeoTitle,
      defaultSeoDescription: DEFAULT_SITE_SETTINGS.defaultSeoDescription,
      twitterHandle: DEFAULT_SITE_SETTINGS.twitterHandle,
      commentsEnabled: false,
      newsletterHeading: DEFAULT_SITE_SETTINGS.newsletterHeading,
      newsletterSubheading: DEFAULT_SITE_SETTINGS.newsletterSubheading,
      tickerText: DEFAULT_SITE_SETTINGS.tickerText,
      footerAbout: DEFAULT_SITE_SETTINGS.footerAbout,
      socialLinksJson: DEFAULT_SITE_SETTINGS.socialLinksJson,
      ga4MeasurementId: '',
      gscVerificationTag: '',
      gscSiteUrl: DEFAULT_SITE_SETTINGS.gscSiteUrl,
      updatedAt: serverTimestamp(),
    });
  }

  if (!forcePostsOnly || !(await getDoc(doc(db, 'categories', DEFAULT_CATEGORIES_SEED[0].slug))).exists()) {
    for (const cat of DEFAULT_CATEGORIES_SEED) {
      const catRef = doc(db, 'categories', cat.slug);
      if (!forcePostsOnly || !(await getDoc(catRef)).exists()) {
        batch.set(catRef, {
          name: cat.name,
          slug: cat.slug,
          description: cat.description,
          displayOrder: cat.displayOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  const tagSeed = [
    { name: 'Diplomacy', slug: 'diplomacy' },
    { name: 'AI Infrastructure', slug: 'ai-infrastructure' },
    { name: 'Global Markets', slug: 'global-markets' },
    { name: 'Clean Energy', slug: 'clean-energy' },
    { name: 'Semiconductors', slug: 'semiconductors' },
    { name: 'South Asia', slug: 'south-asia' },
    { name: 'Climate', slug: 'climate' },
    { name: 'Urban Transit', slug: 'urban-transit' },
    { name: 'Athletics', slug: 'athletics' },
    { name: 'Public Health', slug: 'public-health' },
  ];
  for (const t of tagSeed) {
    const tagRef = doc(db, 'tags', t.slug);
    if (!forcePostsOnly || !(await getDoc(tagRef)).exists()) {
      batch.set(tagRef, {
        name: t.name,
        slug: t.slug,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  for (const nav of DEFAULT_NAVIGATION_SEED) {
    const navRef = doc(db, 'navigation', nav.id);
    if (!forcePostsOnly || !(await getDoc(navRef)).exists()) {
      batch.set(navRef, {
        label: nav.label,
        href: nav.href,
        location: nav.location,
        displayOrder: nav.displayOrder,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const now = Date.now();
  const tMs = (daysAgo: number) => now - daysAgo * DAY_MS;

  const samplePosts: Omit<RawPostDoc, 'authorUid' | 'authorEmail' | 'createdAt' | 'updatedAt'>[] = [
    {
      title:
        'Geneva Accord Establishes Binding Cross-Border Standards for Sovereign Compute and Clean Grids',
      slug: 'geneva-accord-sovereign-compute-clean-grids',
      excerpt:
        'Forty-two nations signed a landmark multilateral compact linking cross-border AI data center expansion directly to verifiable renewable grid additions.',
      content: `<p>GENEVA — After nine months of technical negotiations behind closed doors, trade and energy ministers from forty-two countries formally adopted the Geneva Compute and Grid Accord on Monday morning, tying next-generation artificial intelligence infrastructure directly to measurable clean power expansion.</p>
<p>Under the binding framework, sovereign cloud operators seeking cross-border data reciprocity must certify that at least eighty percent of incremental baseload capacity is sourced from zero-carbon generation commissioned within the same regional grid.</p>
<h2>Why Grid Alignment Became Diplomatic Priority</h2>
<p>Rapid expansion of frontier training clusters has strained municipal substations across Europe, East Asia, and North America. Negotiators noted that without coordinated transmission planning, industrial electricity tariffs risked destabilizing household energy prices.</p>
<blockquote>"Compute capacity is no longer solely a software question; it is a physical infrastructure treaty involving water, copper, transmission corridors, and regional grid resilience."</blockquote>
<p>Independent auditors appointed under the Geneva secretariat will publish quarterly load-verification reports beginning in the second quarter of next year, allowing participating states to track compliance transparently.</p>`,
      featuredImage: heroSummitImg,
      featuredImageAlt: 'Delegates gathered at curved walnut tables during the Geneva summit',
      categorySlug: 'world',
      categoryName: 'World',
      tagSlugs: ['diplomacy', 'ai-infrastructure', 'clean-energy'],
      tagNames: ['Diplomacy', 'AI Infrastructure', 'Clean Energy'],
      authorName: 'Clara Lindqvist',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(1),
      trendingExpiresAtMs: tMs(1) + TEN_DAYS_MS,
      isBreaking: true,
      isFeatured: true,
      editorsChoice: true,
      seoTitle: 'Geneva Accord Ties AI Compute Expansion to Clean Grid Standards',
      seoDescription:
        'Forty-two countries adopt binding multilateral standards linking AI data centers to renewable power infrastructure.',
      readingTimeMinutes: 5,
      viewsCount: 18420,
      scheduledForMs: 0,
      publishedAtMs: tMs(1),
    },
    {
      title:
        'Sub-2nm Lithography Race Accelerates as Asian Foundries Lock In Multi-Year Equipment Orders',
      slug: 'sub-2nm-lithography-race-asian-foundries',
      excerpt:
        'High-numerical-aperture optical systems are moving from pilot cleanrooms into high-volume production lines ahead of earlier industry forecasts.',
      content: `<p>HSINCHU — Semiconductor manufacturing consortia across East Asia have accelerated capital allocations for high-numerical-aperture extreme ultraviolet lithography tools, signaling faster-than-expected readiness for sub-2-nanometer logic nodes.</p>
<p>Plant engineers interviewed inside newly commissioned cleanrooms report wafer yield stability improving ahead of baseline schedules, driven by updated metrology sensors that detect sub-atomic mask defects in real time.</p>
<h2>Supply Chain Rebalancing</h2>
<p>Precision optics suppliers in Europe and specialty chemical manufacturers in Japan have expanded dual-shift production to avoid bottlenecks in photoresists and pellicles.</p>`,
      featuredImage: techSemiconductorImg,
      featuredImageAlt:
        'Engineer inspecting a silicon wafer inside a semiconductor fabrication cleanroom',
      categorySlug: 'technology',
      categoryName: 'Technology',
      tagSlugs: ['semiconductors', 'ai-infrastructure'],
      tagNames: ['Semiconductors', 'AI Infrastructure'],
      authorName: 'Kenji Takahashi',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(2),
      trendingExpiresAtMs: tMs(2) + TEN_DAYS_MS,
      isBreaking: false,
      isFeatured: true,
      editorsChoice: true,
      seoTitle: 'Sub-2nm Semiconductor Lithography Moves Into High-Volume Production',
      seoDescription:
        'Leading semiconductor foundries accelerate high-NA EUV lithography deployment and backside power delivery.',
      readingTimeMinutes: 4,
      viewsCount: 14930,
      scheduledForMs: 0,
      publishedAtMs: tMs(2),
    },
    {
      title:
        'Lahore Launches Heritage-Integrated Electric Tram Corridor Connecting Historic Core to Tech District',
      slug: 'lahore-electric-tram-corridor-tech-district',
      excerpt:
        'A 28-kilometer dedicated light-rail spine pairs low-vibration heritage preservation with rapid transit linking university campuses and export parks.',
      content: `<p>LAHORE — Urban planners and conservation architects in Punjab unveiled the first operational segment of Lahore's electric light-rail corridor this week, designed to move 220,000 daily commuters without encroaching on centuries-old sandstone monuments.</p>
<p>Rather than constructing elevated concrete viaducts through the walled city perimeter, engineers utilized elastomeric rail dampers and subterranean utility ducts to keep ground vibrations below conservation thresholds.</p>
<h2>Linking Education and Software Corridors</h2>
<p>The line connects major public universities directly with expanding technology parks in the southern commercial belt, cutting peak-hour travel times from seventy-five minutes to twenty-four minutes.</p>`,
      featuredImage: pakistanLahoreImg,
      featuredImageAlt: 'Red sandstone Mughal arch framing Lahore urban skyline at golden hour',
      categorySlug: 'pakistan',
      categoryName: 'Pakistan',
      tagSlugs: ['south-asia', 'urban-transit', 'clean-energy'],
      tagNames: ['South Asia', 'Urban Transit', 'Clean Energy'],
      authorName: 'Zainab Qureshi',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(3),
      trendingExpiresAtMs: tMs(3) + TEN_DAYS_MS,
      isBreaking: true,
      isFeatured: true,
      editorsChoice: true,
      seoTitle: 'Lahore Unveils Heritage-Safe Electric Tram Corridor',
      seoDescription:
        'Lahore connects historic districts and modern technology parks with a low-vibration electric light-rail network.',
      readingTimeMinutes: 4,
      viewsCount: 16210,
      scheduledForMs: 0,
      publishedAtMs: tMs(3),
    },
    {
      title:
        'Central Banks Signal Measured Rate Path as Industrial Capex Outpaces Consumer Credit',
      slug: 'central-banks-rate-path-industrial-capex',
      excerpt:
        'Fixed-income strategists are recalibrating yield-curve forecasts as sovereign bond issuance meets resilient manufacturing investment.',
      content: `<p>LONDON — Institutional bond desks across London, Frankfurt, and New York spent the week digesting coordinated commentary from senior monetary policymakers pointing toward a slower, data-anchored easing cycle through the middle of next year.</p>
<p>While headline consumer goods inflation has stabilized near target ranges, capital investment in grid modernization, logistics automation, and industrial manufacturing continues to absorb long-duration credit.</p>`,
      featuredImage: businessFinanceImg,
      featuredImageAlt: 'Global financial district skyscrapers illuminated by early morning sunlight',
      categorySlug: 'business',
      categoryName: 'Business',
      tagSlugs: ['global-markets'],
      tagNames: ['Global Markets'],
      authorName: 'Marcus Vance',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(5),
      trendingExpiresAtMs: tMs(5) + TEN_DAYS_MS,
      isBreaking: false,
      isFeatured: false,
      editorsChoice: false,
      seoTitle: 'Central Banks Signal Measured Rate Path Amid Industrial Capex Boom',
      seoDescription:
        'Global bond markets adjust as manufacturing and energy infrastructure investment reshapes monetary policy expectations.',
      readingTimeMinutes: 4,
      viewsCount: 11340,
      scheduledForMs: 0,
      publishedAtMs: tMs(5),
    },
    {
      title:
        'Arctic Buoy Telemetry Reveals Deep-Water Warming Shifts Along North Atlantic Shelf',
      slug: 'arctic-buoy-telemetry-north-atlantic-shelf',
      excerpt:
        'Autonomous under-ice drifters deployed by the Svalbard marine consortium recorded unprecedented mid-depth thermal currents this autumn.',
      content: `<p>TROMSØ — Data recovered from sixty autonomous ocean-profiling drifters operating beneath winter sea ice reveals a measurable northward migration of warm Atlantic intermediate currents along the continental shelf.</p>
<p>Oceanographers aboard the research vessel Oceanus spent six weeks calibrating acoustic transponders across remote fjords, confirming that deep-layer salinity shifts are altering seasonal ice formation timelines.</p>`,
      featuredImage: worldClimateImg,
      featuredImageAlt: 'Arctic research ship and coastal station beside glacial fjords',
      categorySlug: 'environment',
      categoryName: 'Environment',
      tagSlugs: ['climate'],
      tagNames: ['Climate'],
      authorName: 'Soren Halvorsen',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(7),
      trendingExpiresAtMs: tMs(7) + TEN_DAYS_MS,
      isBreaking: false,
      isFeatured: false,
      editorsChoice: true,
      seoTitle: 'Arctic Telemetry Reveals Deep-Water Warming Along Atlantic Shelf',
      seoDescription:
        'Autonomous under-ice ocean profilers document shifting Atlantic thermal currents with broad meteorological implications.',
      readingTimeMinutes: 5,
      viewsCount: 9850,
      scheduledForMs: 0,
      publishedAtMs: tMs(7),
    },
    {
      title:
        'Championship Distance Finals Shatter Meet Records Under Rain-Slicked Stadium Lights',
      slug: 'championship-distance-finals-shatter-records',
      excerpt:
        'Tactical pacing in the men’s 5,000 meters produced three national marks and a dramatic sprint finish in wet conditions.',
      content: `<p>GLASGOW — Despite steady evening drizzle sweeping across the oval, an aggressive middle-kilometer surge transformed the championship 5,000-meter final into the fastest tactical race of the outdoor season.</p>
<p>Three contenders traded the lead through 3,600 meters before closing the final lap in fifty-three seconds flat, drawing a standing ovation from forty-eight thousand spectators.</p>`,
      featuredImage: sportsStadiumImg,
      featuredImageAlt: 'Distance runners competing under stadium floodlights in wet evening conditions',
      categorySlug: 'sports',
      categoryName: 'Sports',
      tagSlugs: ['athletics'],
      tagNames: ['Athletics'],
      authorName: 'Devon Brooks',
      status: 'published',
      isTrending: true,
      trendingStartedAtMs: tMs(8),
      trendingExpiresAtMs: tMs(8) + TEN_DAYS_MS,
      isBreaking: false,
      isFeatured: false,
      editorsChoice: false,
      seoTitle: 'Championship Distance Finals Break Records Under Floodlights',
      seoDescription:
        'Tactical pacing and modern track surfacing deliver historic times in the championship 5,000-meter final.',
      readingTimeMinutes: 3,
      viewsCount: 8790,
      scheduledForMs: 0,
      publishedAtMs: tMs(8),
    },
    {
      title:
        'Parliamentary Budget Committee Advances Multi-Year Digital Public Infrastructure Bill',
      slug: 'parliamentary-budget-digital-public-infrastructure',
      excerpt:
        'Bipartisan lawmakers backed interoperable municipal tax portals and open procurement registries aimed at cutting administrative delays.',
      content: `<p>ISLAMABAD — Lawmakers on the joint parliamentary finance committee approved draft legislation on Thursday creating a unified technical architecture for municipal licensing, land registry verification, and public procurement auditing.</p>
<p>Under the measure, provincial departments retain full administrative authority while adopting open-standard APIs so citizens and small enterprises avoid duplicate paper filings across jurisdictions.</p>`,
      featuredImage: pakistanLahoreImg,
      featuredImageAlt: 'Civic skyline view through historic archway',
      categorySlug: 'politics',
      categoryName: 'Politics',
      tagSlugs: ['south-asia'],
      tagNames: ['South Asia'],
      authorName: 'Tariq Mahmood',
      status: 'published',
      isTrending: false,
      trendingStartedAtMs: tMs(15),
      trendingExpiresAtMs: tMs(15) + TEN_DAYS_MS,
      isBreaking: false,
      isFeatured: false,
      editorsChoice: false,
      seoTitle: 'Digital Public Infrastructure Bill Advances in Parliament',
      seoDescription:
        'Lawmakers back unified procurement registries and interoperable municipal portals.',
      readingTimeMinutes: 4,
      viewsCount: 6420,
      scheduledForMs: 0,
      publishedAtMs: tMs(15),
    },
    {
      title:
        'Community Clinics Cut Diagnostic Turnaround Using Offline-Capable Portable Ultrasound',
      slug: 'community-clinics-portable-ultrasound-turnaround',
      excerpt:
        'Regional health networks deploying battery-powered imaging units report earlier maternal risk detection across rural districts.',
      content: `<p>MULTAN — Rural primary health clinics equipped with handheld ultrasound transducers and solar charging packs reduced specialist referral delays by sixty-two percent during an eighteen-month clinical evaluation.</p>
<p>Because image triage models operate locally on ruggedized tablets without continuous cellular bandwidth, midwives and general physicians can review standardized anatomical views during a single patient visit.</p>`,
      featuredImage: worldClimateImg,
      featuredImageAlt: 'Remote field station supporting regional health and climate logistics',
      categorySlug: 'health',
      categoryName: 'Health',
      tagSlugs: ['public-health', 'south-asia'],
      tagNames: ['Public Health', 'South Asia'],
      authorName: 'Dr. Ayesha Siddiqui',
      status: 'published',
      isTrending: false,
      trendingStartedAtMs: 0,
      trendingExpiresAtMs: 0,
      isBreaking: false,
      isFeatured: false,
      editorsChoice: false,
      seoTitle: 'Portable Ultrasound Units Transform Rural Clinical Triage',
      seoDescription:
        'Offline-capable imaging tools help community clinics cut maternal and diagnostic delays.',
      readingTimeMinutes: 4,
      viewsCount: 5230,
      scheduledForMs: 0,
      publishedAtMs: tMs(6),
    },
  ];

  const authorEmail = PUBLIC_EDITORIAL_EMAIL;
  for (const post of samplePosts) {
    // Never publish fictional sample stories during first-run setup.
    // The sample edition is loaded only after an administrator explicitly requests it.
    const postRef = doc(db, 'posts', post.slug);
    if (forcePostsOnly && !(await getDoc(postRef)).exists()) {
      batch.set(postRef, {
        ...post,
        authorUid: user.uid,
        authorEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch-seed');
  }
}

export async function getAdminArticles(): Promise<Article[]> {
  if (!hasActiveAdminSession()) {
    return [];
  }
  if (!isFirebaseAdminActive()) {
    return fetchPublishedPosts();
  }
  try {
    const { map: catMap } = await fetchCategoriesMap();
    const snap = await getDocs(query(collection(db, 'posts'), limit(100)));
    return snap.docs
      .map((d) => hydrateArticle(d.id, d.data() as RawPostDoc, catMap))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'posts');
  }
}

export async function getAdminOverview(): Promise<AdminOverviewData> {
  if (!hasActiveAdminSession()) {
    return {
      stats: {
        publishedCount: 0,
        draftCount: 0,
        scheduledCount: 0,
        activeTrendingCount: 0,
        expiredTrendingCount: 0,
        totalViews: 0,
        subscriberCount: 0,
        inquiryCount: 0,
      },
      mostViewed: [],
      recentActivity: [],
    };
  }
  const articles = await getAdminArticles();

  let subscriberCount = 0;
  let inquiryCount = 0;
  if (isFirebaseAdminActive()) {
    try {
      const countSnap = await getCountFromServer(collection(db, 'subscribers'));
      subscriberCount = countSnap.data().count;
    } catch {
      subscriberCount = 0;
    }

    try {
      const inqSnap = await getCountFromServer(collection(db, 'contactInquiries'));
      inquiryCount = inqSnap.data().count;
    } catch {
      inquiryCount = 0;
    }
  }

  const now = Date.now();
  const publishedCount = articles.filter((a) => a.status === 'published').length;
  const draftCount = articles.filter((a) => a.status === 'draft').length;
  const scheduledCount = articles.filter((a) => a.status === 'scheduled').length;
  const activeTrendingCount = articles.filter((a) => a.isTrendingActive).length;
  const expiredTrendingCount = articles.filter(
    (a) => !a.isTrendingActive && a.trendingExpiresAtMs > 0 && a.trendingExpiresAtMs <= now,
  ).length;
  const totalViews = articles.reduce((acc, a) => acc + (a.viewsCount || 0), 0);

  return {
    stats: {
      publishedCount,
      draftCount,
      scheduledCount,
      activeTrendingCount,
      expiredTrendingCount,
      totalViews,
      subscriberCount,
      inquiryCount,
    },
    mostViewed: [...articles].sort((a, b) => b.viewsCount - a.viewsCount).slice(0, 5),
    recentActivity: articles.slice(0, 5),
  };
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
  user: User,
  payload: PostSavePayload,
  existingArticle?: Article | null,
): Promise<string> {
  await assertFirebaseAdminWrite();
  const cleanTitle = payload.title.trim().slice(0, BLUEPRINT_LIMITS.titleMaxLength);
  if (!cleanTitle) throw new Error('Article title is required.');

  const cleanSlug = slugify(
    payload.slug?.trim() || cleanTitle,
    BLUEPRINT_LIMITS.postSlugMaxLength,
  );
  const cleanContent =
    (payload.content || '<p></p>').trim().slice(0, BLUEPRINT_LIMITS.contentMaxLength) ||
    '<p></p>';

  // Create any newly added tags first so they exist in /tags
  const tagSlugs = [...payload.tagSlugs];
  const tagNames = [...payload.tagNames];

  for (const rawName of payload.newTagNames || []) {
    const tName = rawName.trim().slice(0, BLUEPRINT_LIMITS.tagNameMaxLength);
    if (!tName) continue;
    const tSlug = slugify(tName, BLUEPRINT_LIMITS.taxonomySlugMaxLength);
    if (!tagSlugs.includes(tSlug) && tagSlugs.length < BLUEPRINT_LIMITS.maxTagsPerPost) {
      tagSlugs.push(tSlug);
      tagNames.push(tName);
      const tagRef = doc(db, 'tags', tSlug);
      const existingTag = await getDoc(tagRef);
      if (!existingTag.exists()) {
        await setDoc(tagRef, {
          name: tName,
          slug: tSlug,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  const now = Date.now();
  let trendingStartedAtMs = existingArticle?.trendingStartedAtMs || 0;
  let trendingExpiresAtMs = existingArticle?.trendingExpiresAtMs || 0;

  if (payload.isTrending) {
    if (payload.trendingStartedAt) {
      const parsed = new Date(payload.trendingStartedAt).getTime();
      if (!Number.isNaN(parsed) && parsed > 0) {
        trendingStartedAtMs = parsed;
        trendingExpiresAtMs = parsed + TEN_DAYS_MS;
      }
    } else if (!existingArticle?.isTrendingActive) {
      trendingStartedAtMs = now;
      trendingExpiresAtMs = now + TEN_DAYS_MS;
    }
  } else {
    trendingStartedAtMs = 0;
    trendingExpiresAtMs = 0;
  }

  let scheduledForMs = 0;
  if (payload.status === 'scheduled' && payload.scheduledFor) {
    const parsed = new Date(payload.scheduledFor).getTime();
    if (!Number.isNaN(parsed) && parsed > 0) scheduledForMs = parsed;
  }

  let publishedAtMs = existingArticle?.publishedAtMs || 0;
  if (payload.status === 'published' && publishedAtMs === 0) {
    publishedAtMs = now;
  }

  const normalizedFields = {
    title: cleanTitle,
    slug: cleanSlug,
    excerpt: payload.excerpt.trim().slice(0, BLUEPRINT_LIMITS.excerptMaxLength),
    content: cleanContent,
    featuredImage: payload.featuredImage.trim().slice(0, BLUEPRINT_LIMITS.urlMaxLength),
    featuredImageAlt: payload.featuredImageAlt.trim().slice(0, BLUEPRINT_LIMITS.altMaxLength),
    categorySlug: payload.categorySlug.trim().slice(0, BLUEPRINT_LIMITS.taxonomySlugMaxLength),
    categoryName: payload.categoryName.trim().slice(0, BLUEPRINT_LIMITS.categoryNameMaxLength),
    tagSlugs: tagSlugs.slice(0, BLUEPRINT_LIMITS.maxTagsPerPost),
    tagNames: tagNames.slice(0, BLUEPRINT_LIMITS.maxTagsPerPost),
    authorName:
      payload.authorName.trim().slice(0, BLUEPRINT_LIMITS.displayNameMaxLength) ||
      'Editorial Desk',
    authorEmail: PUBLIC_EDITORIAL_EMAIL,
    status: payload.status,
    isTrending: Boolean(payload.isTrending),
    trendingStartedAtMs: Math.max(0, Math.floor(trendingStartedAtMs)),
    trendingExpiresAtMs: Math.max(0, Math.floor(trendingExpiresAtMs)),
    isBreaking: Boolean(payload.isBreaking),
    isFeatured: Boolean(payload.isFeatured),
    editorsChoice: Boolean(payload.editorsChoice),
    seoTitle: payload.seoTitle.trim().slice(0, BLUEPRINT_LIMITS.seoTitleMaxLength),
    seoDescription: payload.seoDescription.trim().slice(0, BLUEPRINT_LIMITS.seoDescMaxLength),
    readingTimeMinutes: estimateReadingTimeMinutes(cleanContent),
    viewsCount: Math.max(0, Math.floor(existingArticle?.viewsCount || 0)),
    scheduledForMs: Math.max(0, Math.floor(scheduledForMs)),
    publishedAtMs: Math.max(0, Math.floor(publishedAtMs)),
  };

  if (existingArticle && existingArticle.id === cleanSlug) {
    const path = `posts/${cleanSlug}`;
    try {
      await updateDoc(doc(db, 'posts', cleanSlug), {
        ...normalizedFields,
        updatedAt: serverTimestamp(),
      });
      return cleanSlug;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  } else {
    const path = `posts/${cleanSlug}`;
    try {
      const existingCheck = await getDoc(doc(db, 'posts', cleanSlug));
      if (existingCheck.exists() && existingArticle?.id !== cleanSlug) {
        throw new Error(`An article with slug "${cleanSlug}" already exists.`);
      }
      await setDoc(doc(db, 'posts', cleanSlug), {
        ...normalizedFields,
        authorUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (existingArticle && existingArticle.id !== cleanSlug) {
        await deleteDoc(doc(db, 'posts', existingArticle.id));
      }
      return cleanSlug;
    } catch (error) {
      if (error instanceof Error && error.message.includes('already exists')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export async function deleteAdminPost(postId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  const path = `posts/${postId}`;
  try {
    await deleteDoc(doc(db, 'posts', postId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateTrendingControl(
  post: Article,
  action: 'activate' | 'extend' | 'remove',
  days = 10,
): Promise<void> {
  await assertFirebaseAdminWrite();
  const path = `posts/${post.id}`;
  const now = Date.now();
  let isTrending = true;
  let trendingStartedAtMs = post.trendingStartedAtMs || now;
  let trendingExpiresAtMs = post.trendingExpiresAtMs || now + TEN_DAYS_MS;

  if (action === 'activate') {
    trendingStartedAtMs = now;
    trendingExpiresAtMs = now + TEN_DAYS_MS;
  } else if (action === 'extend') {
    const baseMs = trendingExpiresAtMs > now ? trendingExpiresAtMs : now;
    trendingExpiresAtMs = baseMs + Math.max(1, days) * DAY_MS;
  } else {
    isTrending = false;
    trendingExpiresAtMs = now;
  }

  try {
    await updateDoc(doc(db, 'posts', post.id), {
      isTrending,
      trendingStartedAtMs: Math.max(0, Math.floor(trendingStartedAtMs)),
      trendingExpiresAtMs: Math.max(0, Math.floor(trendingExpiresAtMs)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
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
      await setDoc(doc(db, 'categories', slug), {
        name,
        slug,
        description,
        displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (editingSlug && editingSlug !== slug) {
        await deleteDoc(doc(db, 'categories', editingSlug));
      }
    }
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
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tags/${tagId}`);
  }
}

export async function getAdminNavigation(): Promise<NavItem[]> {
  try {
    const snap = await getDocs(query(collection(db, 'navigation'), limit(50)));
    return snap.docs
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
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `navigation/${item.id}`);
  }
}

export async function deleteNavItemRecord(navId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'navigation', navId));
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
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/site');
  }
}

export async function getAdminMedia(): Promise<MediaItem[]> {
  if (!isFirebaseAdminActive()) {
    return [];
  }
  try {
    const snap = await getDocs(query(collection(db, 'media'), limit(100)));
    return snap.docs
      .map((d) => {
        const data = d.data() as Omit<MediaItem, 'id' | 'createdAt'> & { createdAt?: unknown };
        return {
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
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'media');
  }
}

export async function addAdminMediaAsset(
  user: User,
  input: {
    filename: string;
    mimeType?: string;
    url: string;
    driveFileId?: string;
    altText: string;
    caption?: string;
  },
): Promise<string> {
  await assertFirebaseAdminWrite();
  const cleanUrl = input.url.trim().slice(0, 1000);
  if (!cleanUrl || !/^(https?:\/\/|\/)/i.test(cleanUrl)) {
    throw new Error('Image URL must start with https://, http://, or /.');
  }
  const id = toSafeId(`media-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const payload: Record<string, unknown> = {
    filename: input.filename.trim().slice(0, 240) || 'image.jpg',
    mimeType: (input.mimeType || 'image/jpeg').slice(0, 120),
    url: cleanUrl,
    altText: input.altText.trim().slice(0, 300),
    caption: (input.caption || '').trim().slice(0, 300),
    ownerUid: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.driveFileId) {
    payload.driveFileId = input.driveFileId.slice(0, 200);
  }

  try {
    await setDoc(doc(db, 'media', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `media/${id}`);
  }
}

export async function deleteAdminMediaAsset(mediaId: string): Promise<void> {
  await assertFirebaseAdminWrite();
  try {
    await deleteDoc(doc(db, 'media', mediaId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `media/${mediaId}`);
  }
}

export async function getAdminContactInquiries(): Promise<ContactInquiry[]> {
  if (!isFirebaseAdminActive()) {
    return [];
  }
  try {
    const snap = await getDocs(query(collection(db, 'contactInquiries'), limit(50)));
    return snap.docs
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
  const q = query(collection(db, path), limit(150));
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

export async function getAnalyticsPageVisits(maxLimit = 500): Promise<PageVisitRecord[]> {
  if (!isFirebaseAdminActive()) {
    return [];
  }
  const path = 'pageVisits';
  try {
    const snap = await getDocs(query(collection(db, path), limit(maxLimit)));
    return snap.docs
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
