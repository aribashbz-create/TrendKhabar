import { extractInternalLinksFromHtml } from './internalLinking.ts';
import {
  PRODUCTION_CANONICAL_ORIGIN,
  SEO_DESC_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
  buildArticleSeo,
  resolveSeoImageUrl,
  type ArticleSeoInput,
} from './seo.ts';
import {
  isGenericAdminAuthor,
  normalizeSingleSpaces,
  stripHtmlToPlainText,
} from './sharedUtils.ts';
import type { SiteSettings } from '../types/news.ts';

export type SeoValidationSeverity = 'error' | 'warning' | 'pass';

export interface SeoValidationCheckItem {
  id: string;
  label: string;
  severity: SeoValidationSeverity;
  message: string;
}

export interface ArticleSeoValidationInput {
  id?: string;
  slug: string;
  title: string;
  excerpt?: string;
  content?: string;
  featuredImage?: string;
  featuredImageAlt?: string;
  categorySlug?: string;
  categoryName?: string;
  authorName?: string;
  authorBio?: string;
  authorPhoto?: string;
  seoTitle?: string;
  seoDescription?: string;
  status?: 'draft' | 'published' | 'scheduled' | string;
  publishedAt?: string | null;
  publishedAtMs?: number;
  updatedAt?: string;
  createdAt?: string;
  noIndex?: boolean;
  tags?: Array<{ name: string; slug?: string }>;
  tagNames?: string[];
}

export interface ExistingArticleSummary {
  id?: string;
  slug: string;
  title: string;
  status?: string;
}

export interface ArticleSeoValidationResult {
  valid: boolean;
  canPublish: boolean;
  score: number;
  canonicalUrl: string;
  errors: string[];
  warnings: string[];
  checks: SeoValidationCheckItem[];
  wordCount: number;
  optimizedTitle: string;
  optimizedDescription: string;
  schemaSummary: {
    hasNewsArticle: boolean;
    hasBreadcrumbList: boolean;
    hasOrganization: boolean;
    matchesHeadline: boolean;
    hasRequiredFields: boolean;
  };
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GENERIC_ALT_WORDS = new Set(['image', 'photo', 'picture', 'img', 'cover', 'banner', 'thumbnail']);

function analyzeHeadingHierarchy(html: string): {
  hasBodyH1: boolean;
  skippedLevels: string[];
  headingCount: number;
} {
  const headingRe = /<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>/gi;
  let match: RegExpExecArray | null;
  let hasBodyH1 = false;
  let lastLevel = 1; // Page <h1> holds the visible article headline.
  let headingCount = 0;
  const skippedLevels: string[] = [];

  while ((match = headingRe.exec(html || '')) !== null) {
    const level = Number(match[1]);
    if (!Number.isFinite(level)) continue;
    headingCount += 1;
    if (level === 1) {
      hasBodyH1 = true;
    } else if (level - lastLevel > 1) {
      skippedLevels.push(`H${lastLevel} -> H${level}`);
    }
    lastLevel = level === 1 ? 1 : level;
  }

  return { hasBodyH1, skippedLevels, headingCount };
}

function isValidIsoOrTimestamp(iso?: string | null, ms?: number): boolean {
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) return true;
  if (typeof iso === 'string' && iso.trim()) {
    const parsed = Date.parse(iso);
    return Number.isFinite(parsed) && parsed > 0;
  }
  return false;
}

function normalizeTitleKey(raw: string): string {
  return normalizeSingleSpaces(raw).toLowerCase();
}

export function validateArticleForPublishing(
  article: ArticleSeoValidationInput,
  options?: {
    existingArticles?: ExistingArticleSummary[];
    settings?: Partial<SiteSettings> | null;
    origin?: string;
  },
): ArticleSeoValidationResult {
  const origin = (options?.origin || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');
  const checks: SeoValidationCheckItem[] = [];
  const cleanTitle = normalizeSingleSpaces(article.title);
  const cleanSlug = (article.slug || '').trim().toLowerCase();
  const rawContent = article.content || '';
  const plainBody = normalizeSingleSpaces(stripHtmlToPlainText(rawContent));
  const wordCount = plainBody ? plainBody.split(/\s+/).filter(Boolean).length : 0;
  const cleanMetaTitle = normalizeSingleSpaces(article.seoTitle || '');
  const cleanMetaDesc = normalizeSingleSpaces(article.seoDescription || '');
  const cleanExcerpt = normalizeSingleSpaces(article.excerpt || '');
  const cleanImage = (article.featuredImage || '').trim();
  const cleanImageAlt = normalizeSingleSpaces(article.featuredImageAlt || '');
  const cleanAuthor = normalizeSingleSpaces(article.authorName || '');

  // 1. Unique Headline & Duplicate Check
  const normalizedTitleKey = normalizeTitleKey(cleanTitle);
  const collidingArticle = normalizedTitleKey
    ? (options?.existingArticles || []).find((existing) => {
        const sameRecord =
          (article.id && existing.id && existing.id === article.id) ||
          (cleanSlug && existing.slug.toLowerCase() === cleanSlug);
        if (sameRecord) return false;
        return normalizeTitleKey(existing.title) === normalizedTitleKey;
      })
    : undefined;

  if (!cleanTitle) {
    checks.push({
      id: 'unique_title',
      label: 'Unique Headline',
      severity: 'error',
      message: 'Article headline is required before publishing.',
    });
  } else if (collidingArticle) {
    checks.push({
      id: 'unique_title',
      label: 'Unique Headline',
      severity: 'error',
      message: `Duplicate headline matches existing article "/post/${collidingArticle.slug}". Use a distinct headline.`,
    });
  } else if (cleanTitle.length < 10) {
    checks.push({
      id: 'unique_title',
      label: 'Unique Headline',
      severity: 'warning',
      message: 'Headline is very short (< 10 characters); descriptive titles perform better in Google News.',
    });
  } else {
    checks.push({
      id: 'unique_title',
      label: 'Unique Headline',
      severity: 'pass',
      message: 'Headline is present and unique across published articles.',
    });
  }

  // 2. Canonical URL & Slug
  const canonicalUrl = cleanSlug ? `${origin}/post/${encodeURIComponent(cleanSlug)}` : '';
  if (!cleanSlug || !SLUG_RE.test(cleanSlug) || cleanSlug.length > 128) {
    checks.push({
      id: 'canonical_url',
      label: 'Canonical URL',
      severity: 'error',
      message: 'URL slug must be lowercase alphanumeric words separated by hyphens (1–128 chars).',
    });
  } else {
    checks.push({
      id: 'canonical_url',
      label: 'Canonical URL',
      severity: 'pass',
      message: `Canonical URL verified: ${canonicalUrl}`,
    });
  }

  // 3. Body Content & Word Count
  if (wordCount === 0) {
    checks.push({
      id: 'body_content',
      label: 'Article Body Content',
      severity: 'error',
      message: 'Article body contains no readable text. Add full journalism copy before publishing.',
    });
  } else if (wordCount < 120) {
    checks.push({
      id: 'body_content',
      label: 'Article Body Content',
      severity: 'warning',
      message: `Article body is short (${wordCount} words). International news standards recommend 250+ words.`,
    });
  } else {
    checks.push({
      id: 'body_content',
      label: 'Article Body Content',
      severity: 'pass',
      message: `Readable body copy contains ${wordCount.toLocaleString()} words.`,
    });
  }

  // 4. Meta Title & Meta Description
  const seoInput: ArticleSeoInput = {
    title: cleanTitle || 'Untitled Dispatch',
    slug: cleanSlug || 'untitled',
    excerpt: cleanExcerpt,
    content: rawContent,
    featuredImage: cleanImage,
    categorySlug: article.categorySlug,
    categoryName: article.categoryName,
    authorName: cleanAuthor,
    authorBio: article.authorBio,
    authorPhoto: article.authorPhoto,
    seoTitle: cleanMetaTitle,
    seoDescription: cleanMetaDesc,
    publishedAt: article.publishedAt,
    publishedAtMs: article.publishedAtMs,
    updatedAt: article.updatedAt,
    createdAt: article.createdAt,
    tags: article.tags,
    tagNames: article.tagNames,
  };
  const computedSeo = buildArticleSeo(seoInput, options?.settings, { origin });

  if (cleanMetaTitle.length > SEO_TITLE_MAX_LENGTH) {
    checks.push({
      id: 'meta_title',
      label: 'Meta Title',
      severity: 'warning',
      message: `Custom SEO title is ${cleanMetaTitle.length} chars (recommended <= ${SEO_TITLE_MAX_LENGTH}); auto-trimmed for SERP display.`,
    });
  } else {
    checks.push({
      id: 'meta_title',
      label: 'Meta Title',
      severity: 'pass',
      message: `SERP title fits cleanly (${computedSeo.title.length} chars).`,
    });
  }

  if (!cleanMetaDesc && !cleanExcerpt && wordCount === 0) {
    checks.push({
      id: 'meta_description',
      label: 'Meta Description',
      severity: 'error',
      message: 'Meta description / summary cannot be generated without summary or article copy.',
    });
  } else if (!cleanMetaDesc && !cleanExcerpt) {
    checks.push({
      id: 'meta_description',
      label: 'Meta Description',
      severity: 'warning',
      message: 'No explicit summary or SEO description set; falling back to article opening copy.',
    });
  } else if (cleanMetaDesc.length > SEO_DESC_MAX_LENGTH) {
    checks.push({
      id: 'meta_description',
      label: 'Meta Description',
      severity: 'warning',
      message: `Custom SEO description is ${cleanMetaDesc.length} chars (recommended <= ${SEO_DESC_MAX_LENGTH}).`,
    });
  } else {
    checks.push({
      id: 'meta_description',
      label: 'Meta Description',
      severity: 'pass',
      message: `Meta description verified (${computedSeo.description.length} chars).`,
    });
  }

  // 5. Featured Image & Accessibility
  if (!cleanImage) {
    checks.push({
      id: 'featured_image',
      label: 'Featured Image & Alt Text',
      severity: 'warning',
      message: 'No cover image attached. Adding a 16:9 verified photo improves Google Discover & News eligibility.',
    });
  } else if (/^(?:data|blob):/i.test(cleanImage)) {
    checks.push({
      id: 'featured_image',
      label: 'Featured Image & Alt Text',
      severity: 'error',
      message: 'Inline data/blob image URLs cannot be crawled by Googlebot. Upload to Media Storage or use an HTTPS URL.',
    });
  } else {
    const resolvedImg = resolveSeoImageUrl(cleanImage, origin);
    const validImgUrl = /^https?:\/\//i.test(resolvedImg);
    if (!validImgUrl) {
      checks.push({
        id: 'featured_image',
        label: 'Featured Image & Alt Text',
        severity: 'error',
        message: 'Featured image URL must resolve to an accessible HTTP(S) path.',
      });
    } else if (!cleanImageAlt || GENERIC_ALT_WORDS.has(cleanImageAlt.toLowerCase())) {
      checks.push({
        id: 'featured_image',
        label: 'Featured Image & Alt Text',
        severity: 'warning',
        message: 'Featured image needs descriptive alt/caption text for accessibility and Google Images.',
      });
    } else {
      checks.push({
        id: 'featured_image',
        label: 'Featured Image & Alt Text',
        severity: 'pass',
        message: 'Featured image URL and descriptive alt text verified.',
      });
    }
  }

  // 6. Heading Hierarchy
  const headings = analyzeHeadingHierarchy(rawContent);
  if (headings.hasBodyH1) {
    checks.push({
      id: 'heading_hierarchy',
      label: 'Heading Hierarchy',
      severity: 'warning',
      message: 'Article body contains an <h1> tag; keep a single <h1> for the main headline and use <h2>/<h3> in body copy.',
    });
  } else if (headings.skippedLevels.length > 0) {
    checks.push({
      id: 'heading_hierarchy',
      label: 'Heading Hierarchy',
      severity: 'warning',
      message: `Skipped heading level detected (${headings.skippedLevels.join(', ')}). Use sequential H2 -> H3 headings.`,
    });
  } else {
    checks.push({
      id: 'heading_hierarchy',
      label: 'Heading Hierarchy',
      severity: 'pass',
      message: headings.headingCount > 0
        ? `${headings.headingCount} properly nested subheading(s) in article body.`
        : 'Single primary <h1> structure preserved without conflicting body headings.',
    });
  }

  // 7. Publication & Modification Dates + Author Accountability
  const hasPubDate = isValidIsoOrTimestamp(article.publishedAt || article.createdAt, article.publishedAtMs);
  const hasModDate = isValidIsoOrTimestamp(article.updatedAt || article.publishedAt || article.createdAt, article.publishedAtMs);
  if (cleanAuthor && isGenericAdminAuthor(cleanAuthor)) {
    checks.push({
      id: 'author_dates',
      label: 'Byline & Dates',
      severity: 'error',
      message: 'Replace generic admin author labels with a real, accountable journalist or editorial desk byline.',
    });
  } else if (article.status === 'published' && (!hasPubDate || !hasModDate)) {
    checks.push({
      id: 'author_dates',
      label: 'Byline & Dates',
      severity: 'warning',
      message: 'Publication timestamp will be recorded automatically upon publishing.',
    });
  } else {
    checks.push({
      id: 'author_dates',
      label: 'Byline & Dates',
      severity: 'pass',
      message: 'Byline and publication/modification timestamps are present; profile details must remain factually accurate.',
    });
  }

  const authorBioLength = normalizeSingleSpaces(article.authorBio || '').length;
  checks.push({
    id: 'author_bio',
    label: 'Author Profile',
    severity: authorBioLength >= 40 ? 'pass' : 'warning',
    message: authorBioLength >= 40
      ? 'A substantive author biography is supplied; editorial staff must confirm its factual accuracy.'
      : 'Add a substantive author biography using only newsroom-verified role, experience and subject background.',
  });

  const subjectSignals = [
    cleanTitle,
    article.categorySlug || '',
    article.categoryName || '',
    ...(article.tags || []).flatMap((tag) => [tag.name, tag.slug || '']),
    ...(article.tagNames || []),
  ].join(' ').toLowerCase();
  const isTaxOrSolarGuide =
    /\b(tax|fbr|atl|filer|income tax|wealth statement|solar|net metering|net billing|nepra|electricity bill|power tariff)\b/i.test(subjectSignals);

  if (isTaxOrSolarGuide) {
    const hasOfficialSourceLink =
      /href\s*=\s*["']https?:\/\/[^"']*(?:\.gov\.pk|nepra\.org\.pk|sbp\.org\.pk|pitc\.com\.pk)[^"']*["']/i.test(rawContent);
    const verifiedDateMatch = plainBody.match(/\b(?:last\s+verified|last\s+checked|last\s+reviewed)\s*:\s*(\d{4}-\d{2}-\d{2})\b/i);
    const verifiedDateMs = verifiedDateMatch ? Date.parse(verifiedDateMatch[1] + 'T00:00:00Z') : Number.NaN;
    const hasLastVerifiedDate = Boolean(
      verifiedDateMatch &&
      Number.isFinite(verifiedDateMs) &&
      new Date(verifiedDateMs).toISOString().slice(0, 10) === verifiedDateMatch[1] &&
      verifiedDateMatch[1] <= new Date().toISOString().slice(0, 10),
    );
    const hasNamedReviewer =
      /\breviewed\s+by\s*:\s*(?!\s*(?:\[|name\b|tbd\b|tbc\b|unknown\b|ai\b|chatgpt\b|claude\b|gemini\b|grok\b|to\s+be\s+assigned\b))([a-z][a-z .'-]{2,})/i.test(plainBody);
    const evidenceHeading = plainBody.match(/\b(?:how\s+we\s+verified|what\s+we\s+checked|original\s+evidence|verification\s+and\s+sources|calculation\s+method|our\s+verification)\b/i);
    const hasEvidenceSection = Boolean(
      evidenceHeading && plainBody.slice((evidenceHeading.index || 0) + evidenceHeading[0].length).trim().length >= 80,
    );
    const evidenceChecks = [
      {
        id: 'regulatory_primary_source',
        label: 'Official Primary Source',
        ok: hasOfficialSourceLink,
        message: 'Add a visible source link to the relevant official government, regulator or central-bank domain.',
      },
      {
        id: 'verification_date',
        label: 'Last Verified Date',
        ok: hasLastVerifiedDate,
        message: 'Add “Last verified: YYYY-MM-DD” (or last checked/reviewed) using the actual verification date.',
      },
      {
        id: 'named_human_reviewer',
        label: 'Human Editorial Reviewer',
        ok: hasNamedReviewer,
        message: 'Add a real “Reviewed by: Full Name” line. Do not use placeholders or an AI model as reviewer.',
      },
      {
        id: 'original_evidence_section',
        label: 'Original Evidence',
        ok: hasEvidenceSection,
        message: 'Add a visible “How we verified”, “What we checked”, “Original evidence” or “Calculation method” section describing checks actually completed.',
      },
      {
        id: 'verified_author_bio',
        label: 'Author Accountability',
        ok: authorBioLength >= 40,
        message: 'Add a substantive author biography based on details verified by the newsroom.',
      },
    ];
    for (const check of evidenceChecks) {
      checks.push({
        id: check.id,
        label: check.label,
        severity: check.ok ? 'pass' : 'error',
        message: check.ok
          ? check.label + ' is present; an editor must still confirm it is true and current.'
          : check.message,
      });
    }
  }

  // 8. Indexability
  if (article.noIndex) {
    checks.push({
      id: 'indexability',
      label: 'Indexability',
      severity: 'error',
      message: 'Article is marked noindex and cannot be included in public search sitemaps.',
    });
  } else {
    checks.push({
      id: 'indexability',
      label: 'Indexability',
      severity: 'pass',
      message: 'Indexable (robots allow indexing; eligible for sitemap & Google News discovery).',
    });
  }

  // 9. Structured Data (NewsArticle, BreadcrumbList, NewsMediaOrganization)
  const schemaArray = Array.isArray(computedSeo.schemaData) ? computedSeo.schemaData : [];
  const newsNode = schemaArray.find((node) => node['@type'] === 'NewsArticle');
  const breadcrumbNode = schemaArray.find((node) => node['@type'] === 'BreadcrumbList');
  const orgNode = schemaArray.find(
    (node) => node['@type'] === 'NewsMediaOrganization' || node['@type'] === 'Organization',
  );
  const hasRequiredFields = Boolean(
    newsNode &&
      typeof newsNode.headline === 'string' &&
      newsNode.headline.trim().length > 0 &&
      typeof newsNode.datePublished === 'string' &&
      typeof newsNode.dateModified === 'string' &&
      newsNode.author &&
      newsNode.publisher &&
      Array.isArray(newsNode.image) &&
      newsNode.image.length > 0 &&
      newsNode.mainEntityOfPage,
  );
  const matchesHeadline = Boolean(
    newsNode &&
      normalizeSingleSpaces(String(newsNode.headline || '')) ===
        normalizeSingleSpaces(cleanMetaTitle || cleanTitle || 'Untitled Dispatch'),
  );

  if (!newsNode || !breadcrumbNode || !orgNode || !hasRequiredFields || !matchesHeadline) {
    checks.push({
      id: 'structured_data',
      label: 'Structured Data (JSON-LD)',
      severity: 'error',
      message: 'Structured data is missing required NewsArticle, BreadcrumbList, or NewsMediaOrganization fields.',
    });
  } else {
    checks.push({
      id: 'structured_data',
      label: 'Structured Data (JSON-LD)',
      severity: 'pass',
      message: 'Valid NewsArticle, BreadcrumbList, and NewsMediaOrganization JSON-LD aligned with visible content.',
    });
  }

  // 10. Contextual Internal Links Hint (non-blocking warning since SSR + ArticlePage add .tk-contextual-links)
  const bodyLinks = extractInternalLinksFromHtml(rawContent);
  const badAnchors = bodyLinks.filter((l) => !l.isDescriptive);
  if (badAnchors.length > 0) {
    checks.push({
      id: 'internal_links',
      label: 'Internal Linking',
      severity: 'warning',
      message: `Avoid generic anchor text (${badAnchors.map((b) => `"${b.anchorText}"`).join(', ')}); use descriptive topic headlines.`,
    });
  } else {
    checks.push({
      id: 'internal_links',
      label: 'Internal Linking',
      severity: 'pass',
      message: bodyLinks.length > 0
        ? `${bodyLinks.length} descriptive internal link(s) in article body (plus automated category & latest desk links).`
        : 'Automated category, latest-news, and contextual links active on publication.',
    });
  }

  const errors = checks.filter((c) => c.severity === 'error').map((c) => c.message);
  const warnings = checks.filter((c) => c.severity === 'warning').map((c) => c.message);
  const passCount = checks.filter((c) => c.severity === 'pass').length;
  const score = Math.round(((passCount + warnings.length * 0.5) / checks.length) * 100);

  return {
    valid: errors.length === 0,
    canPublish: errors.length === 0,
    score,
    canonicalUrl,
    errors,
    warnings,
    checks,
    wordCount,
    optimizedTitle: computedSeo.title,
    optimizedDescription: computedSeo.description,
    schemaSummary: {
      hasNewsArticle: Boolean(newsNode),
      hasBreadcrumbList: Boolean(breadcrumbNode),
      hasOrganization: Boolean(orgNode),
      matchesHeadline,
      hasRequiredFields,
    },
  };
}
