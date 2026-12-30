import sanitizeHtml from 'sanitize-html';
import type { SiteSettings, Tag } from '../types/news.ts';

export const PUBLIC_EDITORIAL_EMAIL = 'admin@trendkhabar.com';

export const DEFAULT_PUBLIC_AUTHOR = {
  name: 'Tariq Mahmood',
  bio: '',
  photo: '',
} as const;

export function toTitleCase(value?: string | null): string {
  const clean = normalizeSingleSpaces(value);
  if (!clean) return '';
  const minor = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs']);
  return clean
    .split(/\s+/)
    .map((word, index) => {
      if (word.toUpperCase() === word && word.length <= 4 && /^[A-Z0-9]+$/.test(word)) {
        return word;
      }
      const lower = word.toLowerCase();
      if (index > 0 && minor.has(lower)) {
        return lower;
      }
      return lower
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ''))
        .join('-');
    })
    .join(' ');
}

export function normalizeCategorySlug(rawSlug?: string | null, rawName?: string | null): string {
  const candidate = normalizeSingleSpaces(rawSlug) || normalizeSingleSpaces(rawName);
  return slugifyTag(candidate);
}

export function matchesCategorySlugOrName(
  article: { categorySlug?: string | null; categoryName?: string | null; category?: { slug?: string | null; name?: string | null } | null },
  targetSlug: string,
  targetName?: string | null,
): boolean {
  const normTarget = slugifyTag(targetSlug);
  const normTargetName = slugifyTag(targetName || '');
  const artSlug = normalizeCategorySlug(article.categorySlug || article.category?.slug, article.categoryName || article.category?.name);
  const artNameSlug = slugifyTag(article.categoryName || article.category?.name || '');
  if (normTarget && (artSlug === normTarget || artNameSlug === normTarget)) return true;
  if (normTargetName && (artSlug === normTargetName || artNameSlug === normTargetName)) return true;
  return false;
}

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
 * Formats a page <title> with single-space normalization.
 * Never truncates with "…" and never cuts a headline mid-phrase:
 * uses full headline + brand suffix when <= 60 chars, otherwise shortens the
 * brand suffix (" — TK") or drops the brand suffix completely.
 */
export function formatMetaTitle(
  rawTitle: string,
  siteName = 'Trend Khabar',
  maxLen = 60,
): string {
  const cleanSite = normalizeSingleSpaces(siteName) || 'Trend Khabar';
  const cleanTitle = normalizeSingleSpaces(rawTitle);
  if (!cleanTitle) return cleanSite;

  if (cleanTitle.toLowerCase().includes(cleanSite.toLowerCase())) {
    return cleanTitle.length <= maxLen ? cleanTitle : truncateAtWordBoundary(cleanTitle, maxLen);
  }

  const fullSuffix = ` — ${cleanSite}`;
  if (cleanTitle.length + fullSuffix.length <= maxLen) {
    return `${cleanTitle}${fullSuffix}`;
  }

  const shortBrand = cleanSite
    .split(/\s+/)
    .map((word) => word[0] || '')
    .join('')
    .toUpperCase();
  if (shortBrand && shortBrand !== cleanSite.toUpperCase()) {
    const shortSuffix = ` — ${shortBrand}`;
    if (cleanTitle.length + shortSuffix.length <= maxLen) {
      return `${cleanTitle}${shortSuffix}`;
    }
  }

  return cleanTitle.length <= maxLen ? cleanTitle : truncateAtWordBoundary(cleanTitle, maxLen);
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

export function slugifyTag(name: string, maxLen = 80): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
}

/**
 * Splits any comma-separated tag names into separate Tag entries with clean slugs.
 */
export function normalizeTagList(
  rawTagNames?: string[] | null,
  rawTagSlugs?: string[] | null,
): Tag[] {
  const names = Array.isArray(rawTagNames) ? rawTagNames : [];
  const slugs = Array.isArray(rawTagSlugs) ? rawTagSlugs : [];
  const count = Math.max(names.length, slugs.length);
  const seen = new Set<string>();
  const result: Tag[] = [];

  for (let i = 0; i < count; i += 1) {
    const rawName = normalizeSingleSpaces(names[i]);
    const rawSlug = normalizeSingleSpaces(slugs[i]);
    const source = rawName || rawSlug.replace(/-/g, ' ');
    if (!source) continue;

    const parts = source
      .split(',')
      .map((part) => normalizeSingleSpaces(part))
      .filter(Boolean);

    if (parts.length === 1 && !rawName.includes(',') && rawSlug) {
      const cleanSlug = slugifyTag(rawSlug) || slugifyTag(parts[0]);
      if (cleanSlug && !seen.has(cleanSlug)) {
        seen.add(cleanSlug);
        result.push({ id: cleanSlug, slug: cleanSlug, name: parts[0] });
      }
      continue;
    }

    for (const part of parts) {
      const cleanedName = normalizeSingleSpaces(part.replace(/^#+/, ''));
      const cleanSlug = slugifyTag(cleanedName);
      if (!cleanSlug || seen.has(cleanSlug)) continue;
      seen.add(cleanSlug);
      result.push({ id: cleanSlug, slug: cleanSlug, name: cleanedName });
    }
  }

  return result;
}

export function isGenericAdminAuthor(name?: string | null): boolean {
  const clean = normalizeSingleSpaces(name).toLowerCase();
  return (
    !clean ||
    clean === 'admin' ||
    clean === 'administrator' ||
    clean === 'trend khabar admin' ||
    clean === 'editorial desk' ||
    clean === 'staff'
  );
}

export function authorToSlug(name: string): string {
  const clean = isGenericAdminAuthor(name) ? DEFAULT_PUBLIC_AUTHOR.name : name;
  return (
    clean
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'tariq-mahmood'
  );
}

export function resolvePublicAuthor(input: {
  authorName?: string | null;
  authorBio?: string | null;
  authorPhoto?: string | null;
  categoryName?: string | null;
  settings?: Partial<SiteSettings> | null;
}): {
  name: string;
  slug: string;
  bio: string;
  photo: string;
} {
  const settingsAuthorName = normalizeSingleSpaces(input.settings?.defaultAuthorName);
  const configuredDefaultName =
    settingsAuthorName && !isGenericAdminAuthor(settingsAuthorName)
      ? settingsAuthorName
      : DEFAULT_PUBLIC_AUTHOR.name;
  const configuredDefaultBio =
    normalizeSingleSpaces(input.settings?.defaultAuthorBio) || DEFAULT_PUBLIC_AUTHOR.bio;

  const rawName = normalizeSingleSpaces(input.authorName);
  const useDefault = isGenericAdminAuthor(rawName);
  const name = useDefault ? configuredDefaultName : rawName;
  const matchesDefaultAuthor = useDefault || name.toLowerCase() === configuredDefaultName.toLowerCase();

  // Never infer credentials, experience, or a reporting beat from an author's category.
  const rawBio = normalizeSingleSpaces(input.authorBio);
  const bio = rawBio || (matchesDefaultAuthor ? configuredDefaultBio : '');
  const rawPhoto = normalizeSingleSpaces(input.authorPhoto) || normalizeSingleSpaces(input.settings?.defaultAuthorPhoto);
  const photo =
    /^https?:\/\//i.test(rawPhoto) || (rawPhoto.startsWith('/') && !rawPhoto.startsWith('//'))
      ? rawPhoto
      : '';

  return {
    name,
    slug: authorToSlug(name),
    bio,
    photo,
  };
}

/**
 * Cleans an image caption by replacing underscores with spaces, stripping file
 * extensions/camera filename patterns, and discarding pure filenames/IDs.
 */
export function cleanImageCaption(rawAlt?: string | null): string {
  let text = normalizeSingleSpaces(rawAlt);
  if (!text) return '';

  // Strip trailing file extension
  text = text.replace(/\.(?:jpe?g|png|webp|gif|avif|svg|bmp)$/i, '').trim();

  // If it still looks like a raw slug/filename with no spaces (e.g. "epstein-files_veto"), expand separators
  const hasSpaces = /\s/.test(text);
  text = text.replace(/_+/g, ' ');
  if (!hasSpaces && text.includes('-')) {
    text = text.replace(/-+/g, ' ');
  }
  text = normalizeSingleSpaces(text);

  if (!text) return '';

  const lower = text.toLowerCase();
  const isGenericOrFileId =
    /^(?:img|dsc|pxl|image|photo|pic|screenshot|screen shot|whatsapp image|capture|file|banner|cover|cover preview|thumbnail|untitled|default|media)(?:\s+\d+|\s+at\s+\d+)*$/i.test(
      lower,
    ) ||
    /^\d[\d\s.-]*$/.test(lower) ||
    /^(?:[a-f0-9]{12,}|[a-z0-9]{1,4}\d{4,})$/i.test(lower);

  if (isGenericOrFileId) return '';
  return text;
}

/**
 * Builds descriptive, human-readable image alt text without underscores or filenames.
 */
export function cleanImageAltText(
  rawAlt?: string | null,
  fallbackHeadline?: string | null,
): string {
  const caption = cleanImageCaption(rawAlt);
  const headline = normalizeSingleSpaces(fallbackHeadline);

  if (!caption) {
    return headline ? `Editorial illustration for ${headline}` : '';
  }

  if (
    caption.length < 32 &&
    headline &&
    !caption.toLowerCase().includes(headline.toLowerCase()) &&
    !headline.toLowerCase().includes(caption.toLowerCase())
  ) {
    return `${caption} — ${headline}`;
  }

  return caption;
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
  'aside',
]);

function extractAttr(attrs: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'about',
  'news', 'post', 'article', 'story', 'category', 'politics', 'world', 'sports',
  'html', 'php', 'com', 'org', 'net', 'www', 'http', 'https', 'edition', 'index',
  'page', 'watch', 'read', 'more', 'here', 'source', 'interview', 'collected',
  'reported', 'crimes', 'franchise', 'franchises', 'premier', 'league',
]);

function normalizeAlphaTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function isSameTextOrNearDuplicate(headingText: string, articleTitle: string): boolean {
  const normHeading = headingText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const normTitle = articleTitle
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normHeading || !normTitle) return false;
  if (normHeading === normTitle) return true;

  const shorter = Math.min(normHeading.length, normTitle.length);
  const longer = Math.max(normHeading.length, normTitle.length);
  if (
    shorter / longer >= 0.78 &&
    (normHeading.includes(normTitle) || normTitle.includes(normHeading))
  ) {
    return true;
  }

  return false;
}

const TRUSTED_PRIMARY_SOURCE_HOST_RE =
  /(?:^|\.)(?:gov|edu|mil|gov\.pk|gov\.uk|youtube\.com|youtu\.be|vimeo\.com|x\.com|twitter\.com|wikipedia\.org|un\.org|who\.int)$/i;

function isAutoInsertedOrIrrelevantLink(
  href: string,
  anchorInnerHtml: string,
  surroundingPlainText: string,
  articleTitle: string,
): boolean {
  const cleanHref = href.trim();
  if (!cleanHref) return true;
  if (/^mailto:/i.test(cleanHref)) return false;

  let parsed: URL;
  try {
    parsed = new URL(cleanHref, 'https://www.trendkhabar.com');
  } catch {
    return true;
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const isInternal = host === 'trendkhabar.com' || host === 'www.trendkhabar.com';

  // Preserve deliberate internal article, category, and editorial links; strip spammy search/tag keyword links or generic anchors
  if (isInternal) {
    if (
      pathname.startsWith('/tag/') ||
      pathname === '/search' ||
      pathname.startsWith('/search/')
    ) {
      return true;
    }
    const anchorPlain = stripHtmlToPlainText(anchorInnerHtml)
      .toLowerCase()
      .replace(/[.!?,;:→]+$/g, '')
      .trim();
    if (
      !anchorPlain ||
      anchorPlain === 'click here' ||
      anchorPlain === 'read more' ||
      anchorPlain === 'here' ||
      anchorPlain === 'link'
    ) {
      return true;
    }
    return false;
  }

  if (TRUSTED_PRIMARY_SOURCE_HOST_RE.test(host)) {
    return false;
  }

  const anchorText = stripHtmlToPlainText(anchorInnerHtml);
  const anchorTokens = normalizeAlphaTokens(anchorText);
  const titleTokens = new Set(normalizeAlphaTokens(articleTitle));

  const hostParts = host.replace(/^www\./, '').split('.');
  const domainBrand = hostParts.length >= 2 ? hostParts[hostParts.length - 2] : hostParts[0] || '';
  const pathWords = pathname
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
  const urlTokens = [
    ...host.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ...pathWords,
  ];

  // Keep if domain/outlet is explicitly mentioned in anchor or surrounding text (e.g., "according to Dawn")
  const contextLower = `${anchorText} ${surroundingPlainText}`.toLowerCase();
  if (domainBrand && domainBrand.length >= 3 && contextLower.includes(domainBrand)) {
    return false;
  }

  // Keep if anchor words meaningfully overlap with domain or path keywords (e.g., "PSL franchises" -> psl-t20.com)
  const anchorMatchesUrl = anchorTokens.some((tok) =>
    urlTokens.some((uTok) => uTok.includes(tok) || tok.includes(uTok)),
  );
  if (anchorMatchesUrl) {
    return false;
  }

  // External link with bare numeric ID path (e.g. /news/1971582) or off-topic slug whose keywords don't meaningfully match the article title
  const isBareNumericNewsUrl = /^\/(?:news|article|story|post)\/\d+\/?$/i.test(pathname);
  const hasDatedNewsPath = /\/\d{4}\/\d{2}\//.test(pathname);
  const matchingTitleWords = pathWords.filter((w) => titleTokens.has(w)).length;
  const requiredTitleMatches = pathWords.length >= 2 ? 2 : 1;
  const pathMatchesTitle = pathWords.length > 0 && matchingTitleWords >= requiredTitleMatches;

  if (
    isBareNumericNewsUrl ||
    (hasDatedNewsPath && !pathMatchesTitle) ||
    (pathWords.length >= 2 && !pathMatchesTitle)
  ) {
    return true;
  }

  return false;
}

/**
 * Normalizes and cleans article body HTML for both SSR and client rendering:
 * 1. Strips dangerous script/embed tags.
 * 2. Removes leading <h2> if it duplicates the article's <h1> title.
 * 3. Unwraps auto-inserted category keyword links & unrelated off-topic external links.
 * 4. Normalizes image alt text (no underscores or raw filenames) and ensures width/height/lazy attrs.
 */
export function cleanArticleBodyHtml(
  rawHtml: string,
  articleTitle = '',
  fallbackAlt = '',
): string {
  if (!rawHtml) return '';
  const normalizedFallbackAlt = cleanImageAltText(fallbackAlt, articleTitle);
  let html = sanitizeIsomorphicHtml(rawHtml, normalizedFallbackAlt);

  // Remove first H2 if it duplicates the H1 headline.
  if (articleTitle) {
    const firstH2Match = html.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    if (firstH2Match && typeof firstH2Match.index === 'number') {
      const headingPlain = stripHtmlToPlainText(firstH2Match[1]);
      if (isSameTextOrNearDuplicate(headingPlain, articleTitle)) {
        html =
          html.slice(0, firstH2Match.index) +
          html.slice(firstH2Match.index + firstH2Match[0].length);
      }
    }
  }

  // Unwrap auto-inserted / irrelevant links while preserving deliberate citations.
  html = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs, inner, offset) => {
    const href = extractAttr(attrs, 'href');
    const beforeCtx = stripHtmlToPlainText(html.slice(Math.max(0, offset - 140), offset));
    const afterCtx = stripHtmlToPlainText(
      html.slice(offset + full.length, offset + full.length + 140),
    );
    if (isAutoInsertedOrIrrelevantLink(href, inner, `${beforeCtx} ${afterCtx}`, articleTitle)) {
      return inner;
    }
    return full;
  });

  // Run the vetted parser again after link transformations so the returned HTML
  // is canonical and safe for both SSR and browser hydration.
  return sanitizeIsomorphicHtml(html, normalizedFallbackAlt);
}

/**
 * Parse and serialize article HTML with the same allowlist on the server and client.
 * No DOM, window, or browser-only APIs are used, keeping SSR and hydration deterministic.
 */
function isSafeRelativeArticleUrl(value: string): boolean {
  return (
    !value.startsWith('//') &&
    !value.startsWith(String.fromCharCode(92)) &&
    !/^[a-z][a-z0-9+.-]*:/i.test(value)
  );
}

function safeArticleLinkHref(rawHref?: string): string {
  const href = (rawHref || '').trim();
  if (!href) return '';
  if (/^https?:[/][/]/i.test(href) || /^mailto:/i.test(href)) return href;
  return isSafeRelativeArticleUrl(href) ? href : '';
}

function safeArticleImageSrc(rawSrc?: string): string {
  const src = (rawSrc || '').trim();
  if (!src) return '';
  if (/^https?:[/][/]/i.test(src)) return src;
  return isSafeRelativeArticleUrl(src) ? src : '';
}

/**
 * Sanitizes article HTML using sanitize-html's htmlparser2-based allowlist parser.
 * Only the previous article tags are retained. Links are restricted to HTTP(S),
 * mailto, or non-protocol-relative relative URLs; images are HTTP(S) or relative.
 * Images receive normalized alt text, dimensions, lazy loading, and async decoding.
 */
export function sanitizeIsomorphicHtml(rawHtml: string, fallbackAlt = ''): string {
  if (!rawHtml) return '';

  return sanitizeHtml(rawHtml, {
    allowedTags: Array.from(ALLOWED_HTML_TAGS),
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
      div: ['class', 'data-internal-links'],
      aside: ['class'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      a: ['http', 'https', 'mailto'],
      img: ['http', 'https'],
    },
    allowedSchemesAppliedToAttributes: ['href', 'src'],
    allowProtocolRelative: false,
    nonTextTags: [
      'script', 'style', 'textarea', 'option', 'iframe', 'object', 'embed',
      'svg', 'math', 'template', 'noscript', 'xmp', 'video', 'audio', 'source',
      'track', 'canvas',
    ],
    transformTags: {
      div: (_tagName, attribs) => {
        const rawClass = (attribs.class || '').trim().toLowerCase();
        const isContextualBox =
          rawClass === 'tk-contextual-links' && attribs['data-internal-links'] === 'true';
        const isCalloutBox =
          /\b(?:tk-callout|callout|tldr|key-takeaways|takeaways|summary-box|info-box|note-box)\b/.test(
            rawClass,
          );
        const outAttribs: Record<string, string> = isContextualBox
          ? { class: 'tk-contextual-links', 'data-internal-links': 'true' }
          : isCalloutBox
            ? { class: 'tk-callout' }
            : {};
        return {
          tagName: 'div',
          attribs: outAttribs,
        };
      },
      aside: (_tagName, attribs) => {
        const rawClass = (attribs.class || '').trim().toLowerCase();
        const isCalloutBox =
          /\b(?:tk-callout|callout|tldr|key-takeaways|takeaways|summary-box|info-box|note-box)\b/.test(
            rawClass,
          );
        return {
          tagName: 'aside',
          attribs: isCalloutBox ? { class: 'tk-callout' } : { class: 'tk-callout' },
        };
      },
      a: (_tagName, attribs) => {
        const href = safeArticleLinkHref(attribs.href);
        const target = attribs.target === '_blank' || attribs.target === '_self'
          ? attribs.target
          : '';
        const allowedRelTokens = new Set(['noopener', 'noreferrer', 'nofollow', 'ugc', 'sponsored']);
        const relTokens = (attribs.rel || '')
          .toLowerCase()
          .split(/\s+/)
          .filter((token) => allowedRelTokens.has(token));
        if (target === '_blank') {
          if (!relTokens.includes('noopener')) relTokens.push('noopener');
          if (!relTokens.includes('noreferrer')) relTokens.push('noreferrer');
        }
        return {
          tagName: 'a',
          attribs: {
            ...(href ? { href } : {}),
            ...(target ? { target } : {}),
            ...(relTokens.length ? { rel: relTokens.join(' ') } : {}),
          },
        };
      },
      img: (_tagName, attribs) => {
        const src = safeArticleImageSrc(attribs.src);
        const alt =
          cleanImageAltText(attribs.alt, fallbackAlt) ||
          fallbackAlt ||
          'Editorial photograph on Trend Khabar';
        const width = /^\d+$/.test(attribs.width || '') ? (attribs.width || '1200') : '1200';
        const height = /^\d+$/.test(attribs.height || '') ? (attribs.height || '675') : '675';
        return {
          tagName: 'img',
          attribs: {
            ...(src ? { src } : {}),
            alt,
            loading: 'lazy',
            decoding: 'async',
            ...(attribs.title?.trim() ? { title: attribs.title.trim() } : {}),
            width,
            height,
          },
        };
      },
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
  });
}

export const DEFAULT_SITE_SETTINGS_PUBLIC: SiteSettings = {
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
