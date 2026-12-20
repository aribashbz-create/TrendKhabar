import type { SiteSettings } from '../types/news.ts';

export const PUBLIC_EDITORIAL_EMAIL = 'Admin@trendkhabar.com';

export function normalizeSingleSpaces(value?: string | null): string {
  if (!value) return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateAtWordBoundary(text: string, maxLen: number): string {
  const clean = normalizeSingleSpaces(text);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastSpace).replace(/[.,;:!?—-]+$/, '').trim();
  }
  return sliced.replace(/[.,;:!?—-]+$/, '').trim();
}

/**
 * Formats a page <title> with single-space normalization and strict max 60 char limit.
 */
export function formatMetaTitle(
  rawTitle: string,
  siteName = 'Trend Khabar',
  maxLen = 60,
): string {
  const cleanSite = normalizeSingleSpaces(siteName) || 'Trend Khabar';
  const cleanTitle = normalizeSingleSpaces(rawTitle);
  if (!cleanTitle) return truncateAtWordBoundary(cleanSite, maxLen);

  // If rawTitle already mentions the site brand, normalize and enforce maxLen without duplicating it
  if (cleanTitle.toLowerCase().includes(cleanSite.toLowerCase())) {
    if (cleanTitle.length <= maxLen) return cleanTitle;
    return `${truncateAtWordBoundary(cleanTitle, maxLen - 1)}…`;
  }

  const suffix = ` — ${cleanSite}`;
  if (cleanTitle.length + suffix.length <= maxLen) {
    return `${cleanTitle}${suffix}`;
  }

  const budget = maxLen - suffix.length;
  if (budget >= 22) {
    return `${truncateAtWordBoundary(cleanTitle, budget - 1)}…${suffix}`;
  }
  if (cleanTitle.length <= maxLen) return cleanTitle;
  return `${truncateAtWordBoundary(cleanTitle, maxLen - 1)}…`;
}

/**
 * Formats a meta description with single-space normalization and strict max 160 char limit.
 */
export function formatMetaDescription(
  rawDesc?: string | null,
  fallback = '',
  maxLen = 160,
): string {
  const candidate = normalizeSingleSpaces(rawDesc) || normalizeSingleSpaces(fallback);
  if (!candidate) return '';
  if (candidate.length <= maxLen) return candidate;
  return `${truncateAtWordBoundary(candidate, maxLen - 1)}…`;
}

export function sanitizePublicEmail(email?: string | null): string {
  if (!email) return PUBLIC_EDITORIAL_EMAIL;
  const trimmed = normalizeSingleSpaces(email);
  if (trimmed.toLowerCase() === 'admin@trendkhabar.com') {
    return PUBLIC_EDITORIAL_EMAIL;
  }
  return trimmed || PUBLIC_EDITORIAL_EMAIL;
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

export function formatEditorialDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatEditorialFullDate(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function normalizeAssetUrl(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim();
}

export function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function estimateReadingTimeMinutes(html: string): number {
  const plain = stripHtmlToPlainText(html);
  const words = plain ? plain.split(/\s+/).length : 0;
  return Math.min(120, Math.max(1, Math.round(words / 210)));
}

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'div',
  'span',
  'h2',
  'h3',
  'h4',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'hr',
  'br',
]);

const DROP_CONTENT_TAG_RE =
  /<(script|style|iframe|object|embed|svg|math|template|noscript|video|audio|source|track|canvas)\b[^>]*>[\s\S]*?<\/\1>|<(script|style|iframe|object|embed|svg|math|template|noscript|video|audio|source|track|canvas)\b[^>]*\/?>/gi;

const VOID_TAGS = new Set(['img', 'br', 'hr']);

function extractAttr(attrs: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function escapeAttrVal(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Deterministic, zero-DOM isomorphic HTML sanitizer so server-rendered HTML and
 * client-hydrated HTML match 100% identically with zero hydration mismatches.
 * Also adds lazy loading and decoding hints to inline article body images.
 */
export function sanitizeIsomorphicHtml(rawHtml: string, fallbackAlt = ''): string {
  if (!rawHtml) return '';
  const withoutDangerousBlocks = rawHtml.replace(DROP_CONTENT_TAG_RE, '');

  return withoutDangerousBlocks.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g, (full, slash, rawTag, rawAttrs) => {
    const tag = String(rawTag).toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(tag)) {
      return '';
    }
    if (slash) {
      return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
    }
    if (tag === 'br' || tag === 'hr') {
      return `<${tag} />`;
    }
    if (tag === 'a') {
      const href = extractAttr(rawAttrs, 'href');
      const target = extractAttr(rawAttrs, 'target');
      const rel = extractAttr(rawAttrs, 'rel');
      const parts: string[] = [];
      if (href && /^(https?:\/\/|mailto:|\/)/i.test(href)) {
        parts.push(`href="${escapeAttrVal(href)}"`);
      }
      if (target === '_blank' || target === '_self') {
        parts.push(`target="${target}"`);
      }
      if (rel) {
        parts.push(`rel="${escapeAttrVal(rel)}"`);
      } else if (target === '_blank') {
        parts.push('rel="noopener noreferrer"');
      }
      return parts.length > 0 ? `<a ${parts.join(' ')}>` : '<a>';
    }
    if (tag === 'img') {
      const src = extractAttr(rawAttrs, 'src');
      if (!src || !/^(https?:\/\/|\/)/i.test(src)) {
        return '';
      }
      const alt = extractAttr(rawAttrs, 'alt') || fallbackAlt;
      const title = extractAttr(rawAttrs, 'title');
      const width = extractAttr(rawAttrs, 'width');
      const height = extractAttr(rawAttrs, 'height');
      const parts: string[] = [
        `src="${escapeAttrVal(src)}"`,
        `alt="${escapeAttrVal(alt)}"`,
        'loading="lazy"',
        'decoding="async"',
      ];
      if (title) parts.push(`title="${escapeAttrVal(title)}"`);
      parts.push(`width="${/^\d+$/.test(width) ? width : '1200'}"`);
      parts.push(`height="${/^\d+$/.test(height) ? height : '675'}"`);
      return `<img ${parts.join(' ')} />`;
    }
    return `<${tag}>`;
  });
}

export const DEFAULT_SITE_SETTINGS_PUBLIC: SiteSettings = {
  id: 'site',
  siteName: 'Trend Khabar',
  tagline: 'Independent Global Journalism & Trending Reporting',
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
  tickerText: '',
  footerAbout:
    'An independent international newsroom dedicated to verifiable reporting, investigative depth, and clear daily coverage of global affairs.',
  socialLinksJson: JSON.stringify({
    x: 'https://x.com',
    linkedin: 'https://linkedin.com',
    youtube: 'https://youtube.com',
  }),
  ga4MeasurementId: '',
  gscVerificationTag: '',
  gscSiteUrl: 'https://www.trendkhabar.com/',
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

export const DEFAULT_NAVIGATION_SEED: {
  id: string;
  label: string;
  href: string;
  location: 'header' | 'footer';
  displayOrder: number;
  isActive: boolean;
}[] = [
  { id: 'nav-h-1', label: 'Trending', href: '/trending', location: 'header', displayOrder: 1, isActive: true },
  { id: 'nav-h-2', label: 'World', href: '/category/world', location: 'header', displayOrder: 2, isActive: true },
  { id: 'nav-h-3', label: 'Pakistan', href: '/category/pakistan', location: 'header', displayOrder: 3, isActive: true },
  { id: 'nav-h-4', label: 'Business', href: '/category/business', location: 'header', displayOrder: 4, isActive: true },
  { id: 'nav-h-5', label: 'Technology', href: '/category/technology', location: 'header', displayOrder: 5, isActive: true },
  { id: 'nav-f-1', label: 'About Us', href: '/about', location: 'footer', displayOrder: 1, isActive: true },
  { id: 'nav-f-2', label: 'Editorial Policy', href: '/editorial-policy', location: 'footer', displayOrder: 2, isActive: true },
  { id: 'nav-f-3', label: 'Contact Us', href: '/contact', location: 'footer', displayOrder: 3, isActive: true },
  { id: 'nav-f-4', label: 'Privacy Policy', href: '/privacy-policy', location: 'footer', displayOrder: 4, isActive: true },
  { id: 'nav-f-5', label: 'Terms & Conditions', href: '/terms', location: 'footer', displayOrder: 5, isActive: true },
  { id: 'nav-f-6', label: 'Disclaimer', href: '/disclaimer', location: 'footer', displayOrder: 6, isActive: true },
];
