import {
  normalizeSingleSpaces,
  PUBLIC_EDITORIAL_EMAIL,
  resolvePublicAuthor,
  stripHtmlToPlainText,
  toTitleCase,
  truncateAtWordBoundary,
} from './sharedUtils.ts';
import type { Article, Category, SiteSettings } from '../types/news.ts';

export const PRODUCTION_CANONICAL_ORIGIN = 'https://www.trendkhabar.com';
export const DEFAULT_OG_IMAGE_PATH = '/Khabar-01.png';
export const SEO_TITLE_MIN_LENGTH = 50;
export const SEO_TITLE_MAX_LENGTH = 60;
export const SEO_DESC_MIN_LENGTH = 150;
export const SEO_DESC_MAX_LENGTH = 160;

export type TrendingSortOption = 'newest' | 'most_viewed' | 'editors_choice';
export type StaticPageSlug =
  | 'about'
  | 'contact'
  | 'privacy-policy'
  | 'terms'
  | 'editorial-policy'
  | 'disclaimer'
  | 'submit-article';

export interface SeoMetadata {
  title: string;
  description: string;
  canonicalPath: string;
  canonicalUrl: string;
  ogType: 'website' | 'article';
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  ogUrl: string;
  ogSiteName: string;
  twitterCard: 'summary_large_image';
  twitterTitle: string;
  twitterDescription: string;
  twitterImage: string;
  twitterSite?: string;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  author?: string;
  tags?: string[];
  noIndex?: boolean;
  robotsContent?: string;
  schemaData?: Record<string, unknown> | Record<string, unknown>[];
}

export function getCanonicalOrigin(_fallbackOrigin?: string): string {
  return PRODUCTION_CANONICAL_ORIGIN;
}

export function normalizeCanonicalPath(rawPath: string): string {
  const trimmed = (rawPath || '/').trim() || '/';
  const [pathOnly = '/', searchOnly = ''] = trimmed.split('?');
  const ensuredLeading = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
  const cleanPath =
    ensuredLeading.length > 1 ? ensuredLeading.replace(/\/+$/, '') || '/' : '/';
  return searchOnly ? `${cleanPath}?${searchOnly}` : cleanPath;
}

export function resolveSeoImageUrl(
  rawUrl?: string | null,
  origin = PRODUCTION_CANONICAL_ORIGIN,
): string {
  const cleanOrigin = origin.replace(/\/+$/, '') || PRODUCTION_CANONICAL_ORIGIN;
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || /^(?:data|blob):/i.test(trimmed)) {
    return `${cleanOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `${cleanOrigin}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function stripTrailingSeparators(text: string): string {
  return text.replace(/[\s,.;:!?—–-]+$/, '').trim();
}

const DANGLING_END_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

function trimHeadlineToFit(text: string, minLen: number, maxLen: number): string {
  const clean = normalizeSingleSpaces(text);
  if (clean.length <= maxLen) return clean;

  let sliced = truncateAtWordBoundary(clean, maxLen);
  sliced = stripTrailingSeparators(sliced);

  // Drop trailing weak function words if doing so keeps us within [minLen, maxLen]
  const words = sliced.split(' ');
  while (words.length > 2) {
    const last = (words[words.length - 1] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!DANGLING_END_WORDS.has(last)) break;
    const candidate = stripTrailingSeparators(words.slice(0, -1).join(' '));
    if (candidate.length >= minLen) {
      words.pop();
      sliced = candidate;
    } else {
      break;
    }
  }

  return sliced;
}

function getShortBrand(siteName: string): string {
  const initials = siteName
    .split(/\s+/)
    .map((word) => word[0] || '')
    .join('')
    .toUpperCase();
  if (initials && initials.length >= 2 && initials.length <= 4 && initials !== siteName.toUpperCase()) {
    return initials;
  }
  return 'TK';
}

/**
 * Optimizes a page <title> so it:
 * - keeps the primary keyword / headline at the front
 * - stays strictly within [50, 60] characters whenever possible
 * - avoids mid-word cuts and duplicate brand suffixes
 */
export function optimizeSeoTitle(
  rawTitle: string,
  options?: {
    siteName?: string;
    qualifiers?: string[];
    minLen?: number;
    maxLen?: number;
  },
): string {
  const minLen = options?.minLen ?? SEO_TITLE_MIN_LENGTH;
  const maxLen = options?.maxLen ?? SEO_TITLE_MAX_LENGTH;
  const cleanSite = normalizeSingleSpaces(options?.siteName) || 'Trend Khabar';
  const shortBrand = getShortBrand(cleanSite);
  const cleanTitle = normalizeSingleSpaces(rawTitle) || cleanSite;

  const isWithinTarget = (val: string) => val.length >= minLen && val.length <= maxLen;

  const hasSiteName = cleanTitle.toLowerCase().includes(cleanSite.toLowerCase());
  const customQualifiers = (options?.qualifiers || [])
    .map((q) => normalizeSingleSpaces(q))
    .filter(Boolean);

  const fallbackQualifiers = [
    'Latest News & Analysis',
    'Global News & Reports',
    'Breaking News & Updates',
    'News & Special Reports',
    'Verified News Coverage',
    'News & Analysis',
    'Global Reports',
    'News Updates',
    'Daily Desk',
  ];
  const allQualifiers = [...customQualifiers, ...fallbackQualifiers];

  // If title already includes the brand name (e.g. "About Trend Khabar" or custom SEO title)
  if (hasSiteName) {
    if (isWithinTarget(cleanTitle)) return cleanTitle;

    // Detect trailing brand suffix ("— Trend Khabar" or "| Trend Khabar") so we
    // never chop inside the brand name or append qualifiers after the brand.
    const suffixMatch = cleanTitle.match(/^(.*?)\s*(?:—|\|)\s*(.+)$/);
    const hasTrailingBrand = Boolean(
      suffixMatch &&
        suffixMatch[2].trim().toLowerCase() === cleanSite.toLowerCase() &&
        suffixMatch[1].trim().length > 0,
    );
    const titleStem = hasTrailingBrand ? normalizeSingleSpaces(suffixMatch![1]) : '';
    const brandSuffix = ` — ${cleanSite}`;

    if (cleanTitle.length < minLen) {
      if (hasTrailingBrand) {
        for (const q of allQualifiers) {
          if (titleStem.toLowerCase().includes(q.toLowerCase())) continue;
          const c1 = `${titleStem}: ${q}${brandSuffix}`;
          if (isWithinTarget(c1)) return c1;
          const c2 = `${titleStem} (${q})${brandSuffix}`;
          if (isWithinTarget(c2)) return c2;
        }
        const availStem = maxLen - brandSuffix.length;
        if (availStem >= 12) {
          for (const q of allQualifiers) {
            if (titleStem.toLowerCase().includes(q.toLowerCase())) continue;
            const expanded = `${titleStem}: ${q}`;
            if (expanded.length > availStem) {
              const fittedStem = trimHeadlineToFit(
                expanded,
                Math.max(12, minLen - brandSuffix.length),
                availStem,
              );
              const candidate = `${fittedStem}${brandSuffix}`;
              if (isWithinTarget(candidate)) return candidate;
            }
          }
        }
      }
      for (const q of allQualifiers) {
        const c1 = `${cleanTitle}: ${q}`;
        if (isWithinTarget(c1)) return c1;
        const c2 = `${cleanTitle} — ${q}`;
        if (isWithinTarget(c2)) return c2;
      }
      const paddedBrand = hasTrailingBrand
        ? `${titleStem} — Pakistan & Global News${brandSuffix}`
        : `${cleanTitle} — Global News, Verified Reporting & Analysis`;
      const cutBrandPad = hasTrailingBrand && paddedBrand.length > maxLen
        ? `${trimHeadlineToFit(`${titleStem} — Pakistan & Global News`, Math.max(12, minLen - brandSuffix.length), maxLen - brandSuffix.length)}${brandSuffix}`
        : trimHeadlineToFit(paddedBrand, minLen, maxLen);
      if (isWithinTarget(cutBrandPad)) return cutBrandPad;
      if (cleanTitle.length >= 20 && cleanTitle.length <= maxLen) return cleanTitle;
    }

    if (hasTrailingBrand && cleanTitle.length > maxLen) {
      const availStem = maxLen - brandSuffix.length;
      if (availStem >= 12) {
        const cutStem = trimHeadlineToFit(
          titleStem,
          Math.max(12, minLen - brandSuffix.length),
          availStem,
        );
        const preserved = `${cutStem}${brandSuffix}`;
        if (preserved.length <= maxLen) return preserved;
      }
    }

    const cutBrand = trimHeadlineToFit(cleanTitle, minLen, maxLen);
    if (isWithinTarget(cutBrand)) return cutBrand;
  }

  // Standard case: primary title first, brand suffix added cleanly
  const directWithFullBrand = `${cleanTitle} — ${cleanSite}`;
  if (isWithinTarget(directWithFullBrand)) return directWithFullBrand;

  const directPipeBrand = `${cleanTitle} | ${cleanSite}`;
  if (isWithinTarget(directPipeBrand)) return directPipeBrand;

  // Headline itself already sits neatly in 50–60 chars
  if (isWithinTarget(cleanTitle)) return cleanTitle;

  // Short title (< 50 chars even with brand): enrich with contextual qualifiers
  if (cleanTitle.length < minLen) {
    // Check short brand suffix first if title is 45..49 chars
    const withShort = `${cleanTitle} | ${shortBrand}`;
    if (isWithinTarget(withShort)) return withShort;

    for (const q of allQualifiers) {
      if (cleanTitle.toLowerCase().includes(q.toLowerCase())) continue;
      const candidates = [
        `${cleanTitle}: ${q} — ${cleanSite}`,
        `${cleanTitle} — ${q} | ${cleanSite}`,
        `${cleanTitle} (${q}) — ${cleanSite}`,
        `${cleanTitle} — ${q}`,
        `${cleanTitle}: ${q} | ${shortBrand}`,
      ];
      for (const c of candidates) {
        if (isWithinTarget(c)) return c;
      }
    }

    // Precision fit if none of the exact phrase combinations landed in [50, 60]
    for (const q of allQualifiers) {
      const candidate = `${cleanTitle}: ${q} — ${cleanSite}`;
      if (candidate.length > maxLen) {
        const trimmed = trimHeadlineToFit(candidate, minLen, maxLen);
        if (isWithinTarget(trimmed)) return trimmed;
      }
    }

    const richTemplates = [
      `${cleanTitle}: Global News, Analysis & Special Reports — ${cleanSite}`,
      `${cleanTitle} — Breaking Global News, Reports & Analysis — ${cleanSite}`,
      `${cleanTitle} — Verified Global News, Desk Reports & Updates — ${cleanSite}`,
    ];
    for (const tmpl of richTemplates) {
      if (isWithinTarget(tmpl)) return tmpl;
      if (tmpl.length > maxLen) {
        const cut = trimHeadlineToFit(tmpl, minLen, maxLen);
        if (isWithinTarget(cut)) return cut;
      }
    }
    return richTemplates[richTemplates.length - 1].slice(0, maxLen).trim();
  }

  // Long title (> 60 chars): trim at clean word boundary preserving primary keywords at the front
  const trimmedHeadline = trimHeadlineToFit(cleanTitle, minLen, maxLen);
  if (isWithinTarget(trimmedHeadline)) return trimmedHeadline;

  // If word-boundary trim dropped slightly under 50 (e.g. long trailing word), pair with qualifier or brand
  if (trimmedHeadline.length < minLen) {
    const withFull = `${trimmedHeadline} — ${cleanSite}`;
    if (isWithinTarget(withFull)) return withFull;

    const withShort = `${trimmedHeadline} | ${shortBrand}`;
    if (isWithinTarget(withShort)) return withShort;

    for (const q of allQualifiers) {
      const withQ = `${trimmedHeadline}: ${q}`;
      if (isWithinTarget(withQ)) return withQ;
      const withQFull = `${trimmedHeadline}: ${q} | ${shortBrand}`;
      if (isWithinTarget(withQFull)) return withQFull;
    }

    const paddedFallback = `${trimmedHeadline} — ${cleanSite} Global News & Reports`;
    const paddedCut = trimHeadlineToFit(paddedFallback, minLen, maxLen);
    if (isWithinTarget(paddedCut)) return paddedCut;

    // Last resort: use up to maxLen-1 + ellipsis at word boundary or hard slice
    const tightSlice = stripTrailingSeparators(truncateAtWordBoundary(cleanTitle, maxLen - 1));
    if (tightSlice.length >= minLen - 1 && tightSlice.length <= maxLen - 1) {
      return `${tightSlice}…`;
    }
    return `${cleanTitle.slice(0, maxLen - 1).trim()}…`;
  }

  return trimmedHeadline.slice(0, maxLen).trim();
}

function ensureSentencePunctuation(text: string): string {
  const clean = normalizeSingleSpaces(text);
  if (!clean) return '';
  if (/[.!?]$/.test(clean)) return clean;
  return `${clean.replace(/[,;:\-—]+$/, '').trim()}.`;
}

/**
 * Optimizes a meta description to land strictly within [150, 160] characters
 * using real page/article content and contextual additions (never generic boilerplate).
 */
export function optimizeSeoDescription(
  primaryText?: string | null,
  options?: {
    secondaryText?: string | null;
    contextAdditions?: string[];
    minLen?: number;
    maxLen?: number;
  },
): string {
  const minLen = options?.minLen ?? SEO_DESC_MIN_LENGTH;
  const maxLen = options?.maxLen ?? SEO_DESC_MAX_LENGTH;

  let combined = normalizeSingleSpaces(stripHtmlToPlainText(primaryText || ''));
  const secondary = normalizeSingleSpaces(stripHtmlToPlainText(options?.secondaryText || ''));

  if (secondary) {
    if (!combined) {
      combined = secondary;
    } else if (
      !combined.toLowerCase().includes(secondary.slice(0, 32).toLowerCase()) &&
      combined.length < minLen
    ) {
      combined = `${ensureSentencePunctuation(combined)} ${secondary}`;
    }
  }

  const additions = (options?.contextAdditions || [])
    .map((item) => normalizeSingleSpaces(stripHtmlToPlainText(item)))
    .filter(Boolean);

  for (const addition of additions) {
    if (combined.length >= minLen) break;
    if (combined.toLowerCase().includes(addition.toLowerCase())) continue;
    combined = combined ? `${ensureSentencePunctuation(combined)} ${addition}` : addition;
  }

  if (!combined) {
    combined = additions.join(' ');
  }

  if (combined.length >= minLen && combined.length <= maxLen) {
    return combined;
  }

  if (combined.length > maxLen) {
    // Prefer ending cleanly on an existing sentence boundary within [150, 160]
    const headWindow = combined.slice(0, maxLen + 1);
    let bestSentenceEnd = -1;
    for (let i = minLen - 1; i < Math.min(headWindow.length, maxLen); i += 1) {
      const ch = headWindow[i];
      if ((ch === '.' || ch === '!' || ch === '?') && (i + 1 === headWindow.length || headWindow[i + 1] === ' ')) {
        bestSentenceEnd = i + 1;
      }
    }
    if (bestSentenceEnd >= minLen && bestSentenceEnd <= maxLen) {
      return combined.slice(0, bestSentenceEnd).trim();
    }

    // Otherwise trim cleanly at word boundary within [minLen, maxLen]
    let cut = truncateAtWordBoundary(combined, maxLen - 1);
    cut = stripTrailingSeparators(cut);
    const words = cut.split(' ');
    while (words.length > 5) {
      const last = (words[words.length - 1] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!DANGLING_END_WORDS.has(last)) break;
      const shorter = stripTrailingSeparators(words.slice(0, -1).join(' '));
      if (shorter.length >= minLen - 1) {
        words.pop();
        cut = shorter;
      } else {
        break;
      }
    }

    if (cut.length >= minLen && cut.length <= maxLen && /[.!?]$/.test(cut)) {
      return cut;
    }
    if (cut.length + 1 >= minLen && cut.length + 1 <= maxLen) {
      return `${cut}…`;
    }

    const hardWordSlice = stripTrailingSeparators(truncateAtWordBoundary(combined, maxLen));
    if (hardWordSlice.length >= minLen && hardWordSlice.length <= maxLen) {
      return hardWordSlice;
    }
    return `${combined.slice(0, maxLen - 1).trim()}…`;
  }

  // If still slightly below minLen after provided contextAdditions, pad cleanly with editorial context
  const extraTail =
    'Read complete verified reporting, key context, and primary-source dispatches from independent journalists at Trend Khabar.';
  let padded = combined ? `${ensureSentencePunctuation(combined)} ${extraTail}` : extraTail;
  if (padded.length < minLen) {
    padded = `${ensureSentencePunctuation(padded)} Explore breaking updates and global coverage online.`;
  }
  if (padded.length >= minLen && padded.length <= maxLen) return padded;

  const trimmedPad = stripTrailingSeparators(truncateAtWordBoundary(padded, maxLen - 1));
  if (trimmedPad.length + 1 >= minLen && trimmedPad.length + 1 <= maxLen) {
    return `${trimmedPad}…`;
  }
  if (trimmedPad.length >= minLen && trimmedPad.length <= maxLen) {
    return trimmedPad;
  }
  return `${padded.slice(0, maxLen - 1).trim()}…`;
}

function buildSocialSameAs(settings?: Partial<SiteSettings> | null): string[] {
  if (!settings?.socialLinksJson) return [];
  try {
    const parsed = JSON.parse(settings.socialLinksJson) as Record<string, unknown>;
    return Object.values(parsed)
      .filter((v): v is string => typeof v === 'string')
      .map((v) => {
        try {
          const u = new URL(v.trim());
          if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
          const pathOnly = u.pathname.replace(/\/+$/, '');
          if (!pathOnly && !u.search) return '';
          return u.toString();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function buildOrgSchema(
  siteName: string,
  origin: string,
  description: string,
  settings?: Partial<SiteSettings> | null,
): Record<string, unknown> {
  const sameAs = buildSocialSameAs(settings);
  const rawEmail = normalizeSingleSpaces(settings?.contactEmail).toLowerCase();
  const email = rawEmail && rawEmail !== 'aribashbz@gmail.com' ? rawEmail : PUBLIC_EDITORIAL_EMAIL;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${origin}/#organization`,
    name: siteName,
    url: origin,
    description,
    email,
    logo: {
      '@type': 'ImageObject',
      url: `${origin}${DEFAULT_OG_IMAGE_PATH}`,
      width: 1200,
      height: 321,
    },
    publishingPrinciples: `${origin}/editorial-policy`,
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}

function finalizeMetadata(input: {
  title: string;
  description: string;
  canonicalPath: string;
  ogType: 'website' | 'article';
  image?: string | null;
  siteName: string;
  origin: string;
  twitterSite?: string | null;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  author?: string;
  tags?: string[];
  noIndex?: boolean;
  robotsContent?: string;
  schemaData?: Record<string, unknown> | Record<string, unknown>[];
}): SeoMetadata {
  const canonicalPath = normalizeCanonicalPath(input.canonicalPath);
  const canonicalUrl = `${input.origin}${canonicalPath}`;
  const ogImage = resolveSeoImageUrl(input.image, input.origin);
  const twitterHandle = normalizeSingleSpaces(input.twitterSite);

  return {
    title: input.title,
    description: input.description,
    canonicalPath,
    canonicalUrl,
    ogType: input.ogType,
    ogTitle: input.title,
    ogDescription: input.description,
    ogImage,
    ogUrl: canonicalUrl,
    ogSiteName: input.siteName,
    twitterCard: 'summary_large_image',
    twitterTitle: input.title,
    twitterDescription: input.description,
    twitterImage: ogImage,
    ...(twitterHandle ? { twitterSite: twitterHandle } : {}),
    ...(input.publishedTime ? { publishedTime: input.publishedTime } : {}),
    ...(input.modifiedTime ? { modifiedTime: input.modifiedTime } : {}),
    ...(input.section ? { section: input.section } : {}),
    ...(input.author ? { author: input.author } : {}),
    ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
    ...(input.noIndex ? { noIndex: true } : {}),
    ...(input.robotsContent ? { robotsContent: input.robotsContent } : {}),
    ...(input.schemaData ? { schemaData: input.schemaData } : {}),
  };
}

const LEGACY_HOME_TITLE = 'Trend Khabar — Global News & Trending Reporting';
const LEGACY_HOME_DESC =
  'Read trending global investigations, breaking dispatches, and authoritative reporting across world affairs, technology, business, science, and culture.';

export function buildHomeSeo(
  settings?: Partial<SiteSettings> | null,
  heroArticle?: Pick<Article, 'featuredImage'> | null,
  fallbackOrigin?: string,
): SeoMetadata {
  const origin = getCanonicalOrigin(fallbackOrigin);
  const siteName = normalizeSingleSpaces(settings?.siteName) || 'Trend Khabar';
  const rawDefaultTitle = normalizeSingleSpaces(settings?.defaultSeoTitle);
  const rawDefaultDesc = normalizeSingleSpaces(settings?.defaultSeoDescription);

  const preferredTitle =
    !rawDefaultTitle ||
    rawDefaultTitle === LEGACY_HOME_TITLE ||
    rawDefaultTitle === `Pakistan News, Economy, Policy & Global Trends — ${siteName}`
      ? `Pakistan News, Policy & Global Trends — ${siteName}`
      : rawDefaultTitle;

  const title = optimizeSeoTitle(preferredTitle, {
    siteName,
    qualifiers: ['Pakistan & Global News', 'Economy & Policy', 'Technology Trends'],
  });

  const preferredDesc =
    !rawDefaultDesc || rawDefaultDesc === LEGACY_HOME_DESC
      ? `Independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends with clear sourcing on ${siteName}.`
      : rawDefaultDesc;

  const description = optimizeSeoDescription(preferredDesc, {
    contextAdditions: [
      `Follow Pakistan policy guides, market updates, and major international news on ${siteName}.`,
    ],
  });

  const orgSchema = buildOrgSchema(siteName, origin, description, settings);
  const websiteSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${origin}/#website`,
    name: siteName,
    url: origin,
    publisher: { '@id': `${origin}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: `${origin}/search?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  return finalizeMetadata({
    title,
    description,
    canonicalPath: '/',
    ogType: 'website',
    image: heroArticle?.featuredImage,
    siteName,
    origin,
    twitterSite: settings?.twitterHandle,
    schemaData: [orgSchema, websiteSchema],
  });
}

export interface ArticleSeoInput {
  title: string;
  slug: string;
  excerpt?: string;
  content?: string;
  featuredImage?: string;
  categorySlug?: string;
  categoryName?: string;
  authorName?: string;
  authorBio?: string;
  authorPhoto?: string;
  seoTitle?: string;
  seoDescription?: string;
  publishedAt?: string | null;
  publishedAtMs?: number;
  updatedAt?: string;
  createdAt?: string;
  tags?: Array<{ name: string; slug?: string }>;
  tagNames?: string[];
}

export function buildArticleSeo(
  article: ArticleSeoInput,
  settings?: Partial<SiteSettings> | null,
  options?: {
    origin?: string;
    disambiguateQualifier?: string;
  },
): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(settings?.siteName) || 'Trend Khabar';
  const categoryName = normalizeSingleSpaces(article.categoryName);
  const baseTitle = normalizeSingleSpaces(article.seoTitle || article.title);
  const disambig = normalizeSingleSpaces(options?.disambiguateQualifier);

  let effectiveBaseTitle = baseTitle;
  if (disambig && !baseTitle.toLowerCase().includes(disambig.toLowerCase())) {
    const suffix = `: ${disambig}`;
    if (baseTitle.length + suffix.length <= SEO_TITLE_MAX_LENGTH) {
      effectiveBaseTitle = `${baseTitle}${suffix}`;
    } else if (SEO_TITLE_MAX_LENGTH - suffix.length >= 16) {
      const prefixMin = Math.max(12, SEO_TITLE_MIN_LENGTH - suffix.length);
      const prefixMax = SEO_TITLE_MAX_LENGTH - suffix.length;
      const trimmedPrefix = trimHeadlineToFit(baseTitle, prefixMin, prefixMax);
      effectiveBaseTitle = `${trimmedPrefix}${suffix}`;
    }
  }

  const qualifiers = [
    ...(disambig ? [disambig] : []),
    ...(categoryName
      ? [
          `${categoryName} News`,
          `${categoryName} Report`,
          `${categoryName} Analysis`,
          categoryName,
        ]
      : []),
    'News Report',
    'In-Depth Analysis',
    'Verified Dispatch',
  ];

  const title = optimizeSeoTitle(effectiveBaseTitle, {
    siteName,
    qualifiers,
  });

  const plainBody = normalizeSingleSpaces(stripHtmlToPlainText(article.content || ''));
  const resolvedAuthor = resolvePublicAuthor({
    authorName: article.authorName,
    authorBio: article.authorBio,
    authorPhoto: article.authorPhoto,
    categoryName,
    settings,
  });
  const tagList = (
    article.tags?.map((t) => normalizeSingleSpaces(t.name)) ||
    article.tagNames?.map((t) => normalizeSingleSpaces(t)) ||
    []
  ).filter(Boolean);

  const primaryDesc = normalizeSingleSpaces(article.seoDescription || article.excerpt);
  const dynamicContext: string[] = [];
  if (categoryName && tagList.length > 0) {
    dynamicContext.push(
      `Read ${categoryName.toLowerCase()} reporting covering ${tagList.slice(0, 3).join(', ')} by ${resolvedAuthor.name} on ${siteName}.`,
    );
  } else if (categoryName) {
    dynamicContext.push(
      `Read verified ${categoryName.toLowerCase()} news and analysis by ${resolvedAuthor.name} on ${siteName}.`,
    );
  } else {
    dynamicContext.push(
      `Read full verified reporting and primary-source context by ${resolvedAuthor.name} on ${siteName}.`,
    );
  }
  dynamicContext.push(
    `Full story "${article.title}" with key developments and editorial context on ${siteName}.`,
  );

  const description = optimizeSeoDescription(primaryDesc || plainBody, {
    secondaryText: primaryDesc ? plainBody : undefined,
    contextAdditions: dynamicContext,
  });

  const canonicalPath = `/post/${encodeURIComponent(article.slug.trim().toLowerCase())}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const ogImage = resolveSeoImageUrl(article.featuredImage, origin);

  const rawPubIso = article.publishedAt || article.createdAt || '';
  const parsedPubMs = Date.parse(rawPubIso);
  const publishedTime =
    Number.isFinite(parsedPubMs) && parsedPubMs > 0
      ? new Date(parsedPubMs).toISOString()
      : new Date(article.publishedAtMs || Date.now()).toISOString();

  const rawModIso = article.updatedAt || publishedTime;
  const parsedModMs = Date.parse(rawModIso);
  const modifiedTime =
    Number.isFinite(parsedModMs) && parsedModMs > 0
      ? new Date(parsedModMs).toISOString()
      : publishedTime;

  const newsArticleSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: normalizeSingleSpaces(article.seoTitle || article.title),
    description,
    image: [ogImage],
    datePublished: publishedTime,
    dateModified: modifiedTime,
    inLanguage: 'en',
    isAccessibleForFree: true,
    author: {
      '@type': 'Person',
      '@id': `${origin}/author/${resolvedAuthor.slug}#person`,
      name: resolvedAuthor.name,
      url: `${origin}/author/${resolvedAuthor.slug}`,
      description: resolvedAuthor.bio,
      worksFor: { '@id': `${origin}/#organization` },
      ...(resolvedAuthor.photo ? { image: resolveSeoImageUrl(resolvedAuthor.photo, origin) } : {}),
    },
    publisher: { '@id': `${origin}/#organization` },
    ...(categoryName ? { articleSection: categoryName } : {}),
    ...(tagList.length > 0 ? { keywords: tagList.join(', ') } : {}),
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
  };

  const breadcrumbItems: Record<string, unknown>[] = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
  ];
  if (article.categorySlug) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 2,
      name: categoryName || article.categorySlug,
      item: `${origin}/category/${article.categorySlug}`,
    });
  }
  breadcrumbItems.push({
    '@type': 'ListItem',
    position: article.categorySlug ? 3 : 2,
    name: normalizeSingleSpaces(article.title),
    item: canonicalUrl,
  });

  const breadcrumbSchema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  const orgSchema = buildOrgSchema(
    siteName,
    origin,
    optimizeSeoDescription(settings?.defaultSeoDescription, {
      contextAdditions: [
        `Independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends on ${siteName}.`,
      ],
    }),
    settings,
  );

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'article',
    image: article.featuredImage,
    siteName,
    origin,
    twitterSite: settings?.twitterHandle,
    publishedTime,
    modifiedTime,
    section: categoryName || undefined,
    author: resolvedAuthor.name,
    tags: tagList,
    schemaData: [newsArticleSchema, breadcrumbSchema, orgSchema],
  });
}

const CATEGORY_META_DESCRIPTIONS: Record<string, string> = {
  world:
    'Major international news, diplomacy, geopolitical shifts, and global economic developments analyzed with clear context.',
  pakistan:
    'Pakistan news covering national policy, taxes, energy, solar regulations, economy, governance, and public-interest guides.',
  politics:
    'Political developments, parliamentary policy, elections, and regulatory decisions across Pakistan and major global capitals.',
  business:
    'Business and economy reporting on markets, trade, inflation, taxation, energy costs, and consumer finance trends.',
  technology:
    'Technology news covering AI tools, software, cybersecurity, digital infrastructure, smartphones, and consumer tech guides.',
  science:
    'Science reporting covering space exploration, research breakthroughs, physics, and evidence-based explainers.',
  sports:
    'Sports coverage featuring Pakistan cricket, international tournaments, football highlights, schedules, and match analysis.',
  entertainment:
    'Entertainment news spanning cinema, streaming releases, television, music, and cultural trends.',
  health:
    'Public health updates, medical guidance, nutrition research, and healthcare policy developments.',
  lifestyle:
    'Practical lifestyle guides, consumer advice, urban living, travel, and cultural features.',
  education:
    'Education policy, scholarships, university admissions, exam updates, and skills development reporting.',
  environment:
    'Climate change, renewable energy, solar policy, smog monitoring, water resources, and sustainability reporting.',
};

export function buildCategorySeo(
  category: Pick<Category, 'name' | 'slug' | 'description'>,
  options?: {
    page?: number;
    total?: number;
    noIndex?: boolean;
    leadArticle?: Pick<Article, 'title' | 'featuredImage'> | null;
    settings?: Partial<SiteSettings> | null;
    origin?: string;
  },
): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(options?.settings?.siteName) || 'Trend Khabar';
  const page = Math.max(1, options?.page || 1);
  const catSlug = category.slug.trim().toLowerCase();
  const catName = toTitleCase(category.name || catSlug.replace(/-/g, ' ')) || catSlug;
  const canonicalPath = page > 1 ? `/category/${catSlug}?page=${page}` : `/category/${catSlug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const isEmpty = options?.noIndex === true || (typeof options?.total === 'number' && options.total === 0);

  const rawTitle =
    page > 1
      ? `${catName} News & Reports — Page ${page} | ${siteName}`
      : `${catName} News & Reports — ${siteName}`;

  const title = optimizeSeoTitle(rawTitle, {
    siteName,
    qualifiers:
      page > 1
        ? [`Page ${page} Archive`, `${catName} Reports`]
        : ['Latest Updates', 'Reports & Guides'],
  });

  const uniqueCatDesc =
    CATEGORY_META_DESCRIPTIONS[catSlug] ||
    normalizeSingleSpaces(category.description) ||
    `Read ${catName} news, policy explainers, and in-depth reports on ${siteName}.`;
  const leadHeadline = normalizeSingleSpaces(options?.leadArticle?.title);
  const pageContext =
    page > 1
      ? `Browse page ${page} of the ${catName} news archive on ${siteName}. ${uniqueCatDesc}`
      : uniqueCatDesc;

  const description = optimizeSeoDescription(pageContext, {
    secondaryText: page > 1 ? normalizeSingleSpaces(category.description) : undefined,
    contextAdditions: [
      leadHeadline ? `Featured story: ${leadHeadline}.` : '',
      `Updated ${catName.toLowerCase()} coverage on ${siteName}.`,
    ],
  });

  const schemaData = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: canonicalUrl,
      isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: catName, item: `${origin}/category/${catSlug}` },
      ],
    },
  ];

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'website',
    image: options?.leadArticle?.featuredImage,
    siteName,
    origin,
    twitterSite: options?.settings?.twitterHandle,
    noIndex: isEmpty,
    robotsContent: isEmpty ? 'noindex, follow' : undefined,
    schemaData,
  });
}

export function buildAuthorSeo(
  author: {
    name: string;
    slug: string;
    bio?: string;
    photo?: string;
    jobTitle?: string;
    sameAs?: string[];
  },
  options?: {
    page?: number;
    total?: number;
    leadArticle?: Pick<Article, 'title' | 'featuredImage'> | null;
    settings?: Partial<SiteSettings> | null;
    origin?: string;
  },
): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(options?.settings?.siteName) || 'Trend Khabar';
  const page = Math.max(1, options?.page || 1);
  const authorName = normalizeSingleSpaces(author.name) || 'Correspondent';
  const canonicalPath = page > 1 ? `/author/${author.slug}?page=${page}` : `/author/${author.slug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;

  const rawTitle =
    page > 1
      ? `${authorName} Articles — Page ${page} | ${siteName}`
      : `${authorName}: Articles & Investigations — ${siteName}`;

  const title = optimizeSeoTitle(rawTitle, {
    siteName,
    qualifiers:
      page > 1
        ? [`Page ${page} Archive`, 'Correspondent Reports']
        : ['Correspondent Archive', 'Articles & Reports', 'Verified Reporting'],
  });

  const leadHeadline = normalizeSingleSpaces(options?.leadArticle?.title);
  const pageTail =
    page > 1
      ? `Browse page ${page} of published dispatches, analysis, and verified investigations by ${authorName} on ${siteName}.`
      : `Read verified articles, breaking reports, and investigative dispatches by ${authorName} on ${siteName}.`;

  const description = optimizeSeoDescription(
    page > 1 ? pageTail : normalizeSingleSpaces(author.bio),
    {
      secondaryText: page > 1 ? normalizeSingleSpaces(author.bio) : pageTail,
      contextAdditions: [
        leadHeadline ? `Recent reporting includes ${leadHeadline}.` : '',
        `Explore the complete journalist archive for ${authorName} at ${siteName}.`,
      ],
    },
  );

  const authorUrl = `${origin}/author/${author.slug}`;
  const authorId = `${authorUrl}#person`;
  const authorJobTitle = normalizeSingleSpaces(author.jobTitle);
  const authorSameAs = Array.isArray(author.sameAs)
    ? author.sameAs.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
    : [];
  const personEntity: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': authorId,
    name: authorName,
    url: authorUrl,
    description: normalizeSingleSpaces(author.bio) || description,
    ...(author.photo ? { image: resolveSeoImageUrl(author.photo, origin) } : {}),
    ...(authorJobTitle ? { jobTitle: authorJobTitle } : {}),
    ...(authorSameAs.length > 0 ? { sameAs: authorSameAs } : {}),
    worksFor: { '@id': `${origin}/#organization` },
  };
  const schemaData = [
    personEntity,
    {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      '@id': canonicalUrl,
      url: canonicalUrl,
      mainEntity: { '@id': authorId },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: authorName, item: `${origin}/author/${author.slug}` },
      ],
    },
  ];

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'website',
    image: options?.leadArticle?.featuredImage,
    siteName,
    origin,
    twitterSite: options?.settings?.twitterHandle,
    author: authorName,
    schemaData,
  });
}

export function buildLatestSeo(options?: {
  page?: number;
  total?: number;
  leadArticle?: Pick<Article, 'title' | 'featuredImage'> | null;
  settings?: Partial<SiteSettings> | null;
  origin?: string;
}): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(options?.settings?.siteName) || 'Trend Khabar';
  const page = Math.max(1, options?.page || 1);
  const canonicalPath = page > 1 ? `/latest?page=${page}` : '/latest';
  const canonicalUrl = `${origin}${canonicalPath}`;

  const rawTitle =
    page > 1
      ? `Latest Global News Archive — Page ${page} | ${siteName}`
      : `Latest News, Breaking Stories & Dispatches — ${siteName}`;

  const title = optimizeSeoTitle(rawTitle, {
    siteName,
    qualifiers: page > 1 ? [`Page ${page}`, 'News Archive'] : ['Breaking Dispatches', 'Global News'],
  });

  const description = optimizeSeoDescription(
    page > 1
      ? `Browse page ${page} of ${siteName}'s chronological news archive featuring verified dispatches, policy analysis, and global investigations.`
      : `Read the latest global news dispatches, breaking headlines, and verified investigative reports published chronologically across every ${siteName} desk.`,
    {
      contextAdditions: [
        options?.leadArticle?.title ? `Top story: ${normalizeSingleSpaces(options.leadArticle.title)}.` : '',
        `Stay informed with real-time reporting across world affairs, business, technology, and culture.`,
      ],
    },
  );

  const schemaData = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: canonicalUrl,
      isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: 'Latest News', item: `${origin}/latest` },
      ],
    },
  ];

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'website',
    image: options?.leadArticle?.featuredImage,
    siteName,
    origin,
    twitterSite: options?.settings?.twitterHandle,
    schemaData,
  });
}

export function buildTrendingSeo(options?: {
  sort?: TrendingSortOption;
  page?: number;
  total?: number;
  leadArticle?: Pick<Article, 'title' | 'featuredImage'> | null;
  settings?: Partial<SiteSettings> | null;
  origin?: string;
}): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(options?.settings?.siteName) || 'Trend Khabar';
  const sort: TrendingSortOption = options?.sort || 'newest';
  const page = Math.max(1, options?.page || 1);

  const qs = new URLSearchParams();
  if (sort !== 'newest') qs.set('sort', sort);
  if (page > 1) qs.set('page', String(page));
  const canonicalPath = `/trending${qs.toString() ? `?${qs.toString()}` : ''}`;

  const rawTitleBySort: Record<TrendingSortOption, string> = {
    newest:
      page > 1
        ? `Trending News Archive — Page ${page} | ${siteName}`
        : `Trending Global News & Top Investigations — ${siteName}`,
    most_viewed:
      page > 1
        ? `Most Read Trending News — Page ${page} | ${siteName}`
        : `Most Read Trending News & Top Stories — ${siteName}`,
    editors_choice:
      page > 1
        ? `Editor's Choice Trending — Page ${page} | ${siteName}`
        : `Editor's Choice Trending Investigations — ${siteName}`,
  };

  const title = optimizeSeoTitle(rawTitleBySort[sort], {
    siteName,
    qualifiers: [`Page ${page}`, '10-Day Cycle', 'Top Investigations'],
  });

  const baseDescBySort: Record<TrendingSortOption, string> = {
    newest:
      page > 1
        ? `Browse page ${page} of trending global news stories, breaking dispatches, and active 10-day investigations curated by ${siteName} editors.`
        : `Discover active trending news stories, breaking global investigations, and high-impact dispatches curated for a rolling 10-day window on ${siteName}.`,
    most_viewed:
      page > 1
        ? `Explore page ${page} of the most read trending news reports ranked by reader engagement across ${siteName}'s rolling 10-day showcase.`
        : `Explore the most read trending news reports and top global investigations ranked by reader engagement during our rolling 10-day cycle on ${siteName}.`,
    editors_choice:
      page > 1
        ? `Browse page ${page} of Editor's Choice trending investigations selected by ${siteName} journalists for depth, accuracy, and impact.`
        : `Read Editor's Choice trending investigations and standout global reporting selected by ${siteName} editors for depth, verification, and public impact.`,
  };

  const description = optimizeSeoDescription(baseDescBySort[sort], {
    contextAdditions: [
      options?.leadArticle?.title ? `Lead dispatch: ${normalizeSingleSpaces(options.leadArticle.title)}.` : '',
      `Verified reporting across world affairs, technology, policy, and markets on ${siteName}.`,
    ],
  });

  const schemaData = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: `${origin}${canonicalPath}`,
      isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
    },
    buildOrgSchema(siteName, origin, description, options?.settings),
  ];

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'website',
    image: options?.leadArticle?.featuredImage,
    siteName,
    origin,
    twitterSite: options?.settings?.twitterHandle,
    schemaData,
  });
}

export function buildSearchSeo(options?: {
  q?: string;
  categorySlug?: string;
  categoryName?: string;
  tagSlug?: string;
  page?: number;
  total?: number;
  settings?: Partial<SiteSettings> | null;
  origin?: string;
}): SeoMetadata {
  const origin = getCanonicalOrigin(options?.origin);
  const siteName = normalizeSingleSpaces(options?.settings?.siteName) || 'Trend Khabar';
  const q = normalizeSingleSpaces(options?.q);
  const catLabel = normalizeSingleSpaces(options?.categoryName || options?.categorySlug?.replace(/-/g, ' '));
  const tagLabel = normalizeSingleSpaces(options?.tagSlug?.replace(/-/g, ' '));
  const page = Math.max(1, options?.page || 1);

  let rawTitle = `Search Global News & Investigative Archive — ${siteName}`;
  if (q) {
    rawTitle = page > 1 ? `Search "${q}" — Page ${page} | ${siteName}` : `Search Results for "${q}" — ${siteName}`;
  } else if (tagLabel) {
    rawTitle =
      page > 1
        ? `#${tagLabel} Topic News — Page ${page} | ${siteName}`
        : `#${tagLabel} News, Topics & Investigations — ${siteName}`;
  } else if (catLabel) {
    rawTitle =
      page > 1
        ? `${catLabel} Archive Search — Page ${page} | ${siteName}`
        : `Search ${catLabel} News & Reports — ${siteName}`;
  } else if (page > 1) {
    rawTitle = `Search News Archive — Page ${page} | ${siteName}`;
  }

  const title = optimizeSeoTitle(rawTitle, {
    siteName,
    qualifiers: ['News Archive', 'Topics & Reports', 'Verified Dispatches'],
  });

  const filterSummary = [
    q ? `query "${q}"` : '',
    catLabel ? `the ${catLabel} desk` : '',
    tagLabel ? `topic #${tagLabel}` : '',
  ]
    .filter(Boolean)
    .join(' in ');

  const baseDesc = filterSummary
    ? `Search ${siteName}'s verified newsroom archive for ${filterSummary}${page > 1 ? ` (page ${page})` : ''}, spanning investigative reporting, global affairs, business, and technology.`
    : `Search ${siteName}'s complete newsroom archive by keyword, topic tag, journalist, or coverage desk to locate verified global news and investigations.`;

  const description = optimizeSeoDescription(baseDesc, {
    contextAdditions: [
      typeof options?.total === 'number'
        ? `${options.total} matching editorial dispatches available to explore on ${siteName}.`
        : '',
      `Discover primary-source dispatches and policy reporting on ${siteName}.`,
    ],
  });

  return finalizeMetadata({
    title,
    description,
    canonicalPath: '/search',
    ogType: 'website',
    siteName,
    origin,
    twitterSite: options?.settings?.twitterHandle,
    noIndex: true,
    robotsContent: 'noindex, follow',
    schemaData: [buildOrgSchema(siteName, origin, description, options?.settings)],
  });
}

export function buildStaticPageSeo(
  pageKey: StaticPageSlug,
  settings?: Partial<SiteSettings> | null,
  fallbackOrigin?: string,
): SeoMetadata {
  const origin = getCanonicalOrigin(fallbackOrigin);
  const siteName = normalizeSingleSpaces(settings?.siteName) || 'Trend Khabar';
  const rawContact = normalizeSingleSpaces(settings?.contactEmail).toLowerCase();
  const contactEmail =
    rawContact && rawContact !== 'aribashbz@gmail.com' ? rawContact : PUBLIC_EDITORIAL_EMAIL;

  const specs: Record<
    StaticPageSlug,
    { rawTitle: string; rawDescription: string; qualifiers: string[] }
  > = {
    about: {
      rawTitle: `About ${siteName} — Independent Digital Newsroom`,
      rawDescription: `Learn about ${siteName}, an independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends.`,
      qualifiers: ['About Us', 'Editorial Mission'],
    },
    'editorial-policy': {
      rawTitle: `Editorial Policy, Fact-Checking & Standards — ${siteName}`,
      rawDescription: `Read ${siteName}'s editorial policy covering primary-source verification, attribution rules, newsroom independence, and transparent article corrections.`,
      qualifiers: ['Journalism Standards', 'Verification Charter'],
    },
    contact: {
      rawTitle: `Contact ${siteName} Newsroom, Tips & Corrections Desk`,
      rawDescription: `Contact the ${siteName} newsroom at ${contactEmail} for breaking news tips, factual corrections, press inquiries, and editorial syndication requests.`,
      qualifiers: ['Editorial Desk', 'Press & Corrections'],
    },
    'privacy-policy': {
      rawTitle: `Privacy Policy, Cookies & Data Protection — ${siteName}`,
      rawDescription: `Review how ${siteName} protects visitor privacy, manages essential cookies, handles aggregate readership metrics, and respects advertising consent choices.`,
      qualifiers: ['Privacy & Consent', 'Data Policy'],
    },
    terms: {
      rawTitle: `Terms & Conditions, Licensing & Usage Rules — ${siteName}`,
      rawDescription: `Read the ${siteName} terms and conditions governing copyright, fair-use attribution, archival access, and permitted use of published news reports.`,
      qualifiers: ['Legal Terms', 'Licensing Rules'],
    },
    disclaimer: {
      rawTitle: `Editorial Disclaimer & Informational Scope — ${siteName}`,
      rawDescription: `Understand the informational scope, external reference policies, and editorial disclaimers governing news, market, and policy reporting on ${siteName}.`,
      qualifiers: ['Informational Notice', 'Editorial Scope'],
    },
    'submit-article': {
      rawTitle: `Submit a Guest Article — ${siteName}`,
      rawDescription: `Contribute original news reports or well-sourced explainers to ${siteName}. No login required; minimum 500 words and editorial quality guidelines apply.`,
      qualifiers: ['Guest Contributor', 'Submit Article'],
    },
  };

  const spec = specs[pageKey];
  const title = optimizeSeoTitle(spec.rawTitle, {
    siteName,
    qualifiers: spec.qualifiers,
  });
  const description = optimizeSeoDescription(spec.rawDescription, {
    contextAdditions: [
      `Official ${pageKey.replace(/-/g, ' ')} information published by ${siteName}.`,
    ],
  });

  const canonicalPath = `/${pageKey}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const orgSchema = buildOrgSchema(siteName, origin, description, settings);

  const schemaData =
    pageKey === 'contact'
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'ContactPage',
            url: canonicalUrl,
            name: title,
            description,
            mainEntity: orgSchema,
          },
        ]
      : pageKey === 'about' || pageKey === 'editorial-policy'
        ? [orgSchema]
        : [
            {
              '@context': 'https://schema.org',
              '@type': 'WebPage',
              url: canonicalUrl,
              name: title,
              description,
              isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
            },
          ];

  return finalizeMetadata({
    title,
    description,
    canonicalPath,
    ogType: 'website',
    siteName,
    origin,
    twitterSite: settings?.twitterHandle,
    schemaData,
  });
}

export function buildNotFoundSeo(
  kind: 'page' | 'article' | 'category' | 'author' = 'page',
  slug = '',
  settings?: Partial<SiteSettings> | null,
  fallbackOrigin?: string,
): SeoMetadata {
  const origin = getCanonicalOrigin(fallbackOrigin);
  const siteName = normalizeSingleSpaces(settings?.siteName) || 'Trend Khabar';
  const cleanSlug = normalizeSingleSpaces(slug).toLowerCase();

  const configs = {
    page: {
      rawTitle: `Page Not Found (404) — Browse Global News | ${siteName}`,
      rawDescription: `The requested news report, coverage desk, or archive page could not be located on ${siteName}. Explore trending stories, breaking news, or search our index.`,
      canonicalPath: '/404',
    },
    article: {
      rawTitle: `Story Not Found — Explore Latest Reporting | ${siteName}`,
      rawDescription: `The requested news dispatch${cleanSlug ? ` (${cleanSlug})` : ''} may have been relocated or is under editorial review. Browse latest verified reporting on ${siteName}.`,
      canonicalPath: cleanSlug ? `/post/${cleanSlug}` : '/404',
    },
    category: {
      rawTitle: `News Section Not Found — Browse All Desks | ${siteName}`,
      rawDescription: `The requested coverage desk${cleanSlug ? ` (${cleanSlug})` : ''} does not exist or has moved. Discover world, politics, business, technology, and science news on ${siteName}.`,
      canonicalPath: cleanSlug ? `/category/${cleanSlug}` : '/404',
    },
    author: {
      rawTitle: `Author Archive Not Found — Newsroom Index | ${siteName}`,
      rawDescription: `No published dispatches were found for this correspondent archive${cleanSlug ? ` (${cleanSlug})` : ''} on ${siteName}. Return to the front page or browse trending news.`,
      canonicalPath: cleanSlug ? `/author/${cleanSlug}` : '/404',
    },
  };

  const cfg = configs[kind];
  const title = optimizeSeoTitle(cfg.rawTitle, {
    siteName,
    qualifiers: ['Archive Notice', 'Global News'],
  });
  const description = optimizeSeoDescription(cfg.rawDescription, {
    contextAdditions: [
      `Visit the ${siteName} homepage or search archive for verified dispatches.`,
    ],
  });

  return finalizeMetadata({
    title,
    description,
    canonicalPath: cfg.canonicalPath,
    ogType: 'website',
    siteName,
    origin,
    twitterSite: settings?.twitterHandle,
    noIndex: true,
    robotsContent: 'noindex, follow',
    schemaData: [buildOrgSchema(siteName, origin, description, settings)],
  });
}

export function buildAdminSeo(sectionTitle: string, rawDescription: string): SeoMetadata {
  const origin = PRODUCTION_CANONICAL_ORIGIN;
  const siteName = 'Trend Khabar';
  const title = optimizeSeoTitle(sectionTitle, {
    siteName,
    qualifiers: ['Publisher Console', 'Newsroom Admin', 'CMS Workspace'],
  });
  const description = optimizeSeoDescription(rawDescription, {
    contextAdditions: [
      `Manage published dispatches, coverage desks, analytics, and newsroom settings in the ${siteName} publisher administration workspace.`,
    ],
  });

  return finalizeMetadata({
    title,
    description,
    canonicalPath: '/admin',
    ogType: 'website',
    siteName,
    origin,
    noIndex: true,
    robotsContent: 'noindex, nofollow',
  });
}
