import { normalizeSingleSpaces, stripHtmlToPlainText } from './sharedUtils.ts';
import type { Article, Category, NavItem } from '../types/news.ts';

export const NON_DESCRIPTIVE_ANCHOR_TEXTS = new Set([
  'click here',
  'read more',
  'read story',
  'read full story',
  'more',
  'here',
  'link',
  'this',
  'this article',
  'this link',
  'learn more',
  'view more',
  'see more',
  'continue reading',
  'source',
  'website',
]);

export const RELATED_CATEGORY_CLUSTERS: Record<string, string[]> = {
  world: ['politics', 'pakistan', 'environment', 'business'],
  pakistan: ['world', 'politics', 'business', 'sports', 'education'],
  politics: ['world', 'pakistan', 'business', 'environment'],
  business: ['technology', 'world', 'pakistan', 'politics'],
  technology: ['business', 'science', 'education', 'health'],
  science: ['technology', 'environment', 'health', 'education'],
  sports: ['entertainment', 'pakistan', 'lifestyle'],
  entertainment: ['sports', 'lifestyle', 'technology'],
  health: ['science', 'lifestyle', 'environment'],
  lifestyle: ['entertainment', 'health', 'sports'],
  education: ['technology', 'science', 'pakistan', 'politics'],
  environment: ['science', 'world', 'politics', 'health'],
};

const STOP_WORDS = new Set([
  'about', 'after', 'also', 'amid', 'among', 'another', 'around', 'because', 'before',
  'between', 'could', 'during', 'every', 'first', 'from', 'have', 'into', 'just',
  'like', 'more', 'most', 'much', 'must', 'news', 'over', 'said', 'says', 'same',
  'should', 'since', 'some', 'such', 'than', 'that', 'their', 'them', 'then',
  'there', 'these', 'they', 'this', 'those', 'through', 'under', 'until', 'very',
  'were', 'what', 'when', 'where', 'which', 'while', 'with', 'would', 'your',
  'trend', 'khabar', 'report', 'reports', 'story', 'article', 'global', 'latest',
]);

export interface ExtractedInternalLink {
  href: string;
  pathname: string;
  anchorText: string;
  isDescriptive: boolean;
}

export interface SuggestedInternalLink {
  sourceArticleSlug: string;
  sourceArticleTitle: string;
  targetUrl: string;
  targetTitle: string;
  targetType: 'article' | 'category';
  anchorText: string;
  contextualSentenceHtml: string;
  reason: string;
  relevanceScore: number;
}

export interface ArticleLinkAudit {
  slug: string;
  title: string;
  categorySlug: string;
  incomingArticleLinks: number;
  outgoingArticleLinksInBody: number;
  outgoingCategoryLinksInBody: number;
  guaranteedRelatedCount: number;
  meetsMinimumThreeRelatedLinks: boolean;
  nonDescriptiveAnchors: Array<{ href: string; anchorText: string }>;
}

export interface CategoryLinkAudit {
  slug: string;
  name: string;
  url: string;
  publishedArticleCount: number;
  inHeaderNav: boolean;
  inHomeOrFooter: boolean;
  incomingArticleBodyLinks: number;
  isContextualOrphan: boolean;
}

export interface InternalLinkingReport {
  generatedAtIso: string;
  totalPublishedArticles: number;
  totalCategories: number;
  orphanArticlesInBodyGraph: Array<{ slug: string; title: string; url: string; categorySlug: string }>;
  orphanCategoriesInEditorialGraph: CategoryLinkAudit[];
  articlesWithFewerThanThreeBodyRelatedLinks: ArticleLinkAudit[];
  genericAnchorIssues: Array<{
    sourceSlug: string;
    sourceTitle: string;
    href: string;
    anchorText: string;
  }>;
  articleAudits: ArticleLinkAudit[];
  categoryAudits: CategoryLinkAudit[];
  suggestedLinks: SuggestedInternalLink[];
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractKeywords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return new Set(words);
}

export function isDescriptiveAnchorText(anchorText: string): boolean {
  const clean = normalizeSingleSpaces(anchorText).toLowerCase().replace(/[.!?,;:→]+$/g, '').trim();
  if (!clean || clean.length < 3) return false;
  if (NON_DESCRIPTIVE_ANCHOR_TEXTS.has(clean)) return false;
  if (/^https?:\/\//i.test(clean)) return false;
  return true;
}

export function extractInternalLinksFromHtml(html: string): ExtractedInternalLink[] {
  if (!html) return [];
  const results: ExtractedInternalLink[] = [];
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const innerHtml = match[2] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim();
    if (!href || href.startsWith('#') || /^mailto:/i.test(href) || /^tel:/i.test(href)) continue;

    let parsed: URL;
    try {
      parsed = new URL(href, 'https://www.trendkhabar.com');
    } catch {
      continue;
    }
    const host = parsed.hostname.toLowerCase();
    const isInternal =
      href.startsWith('/') || host === 'trendkhabar.com' || host === 'www.trendkhabar.com';
    if (!isInternal) continue;

    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname || '/';
    const anchorText = normalizeSingleSpaces(stripHtmlToPlainText(innerHtml));
    results.push({
      href,
      pathname: pathname.toLowerCase(),
      anchorText,
      isDescriptive: isDescriptiveAnchorText(anchorText),
    });
  }
  return results;
}

/**
 * Returns only genuinely related articles, in a stable order:
 *   1. Same-category articles, ranked by tags, keyword overlap, then recency.
 *   2. Cross-category articles only when they share a topic tag or at least
 *      two meaningful keywords with the current article.
 * Never pads the section with unrelated recent posts just to reach a count.
 * Deterministic across SSR and client hydration.
 */
function scoreRelatedCandidate(source: Article, candidate: Article): number {
  const sourceCatSlug = (source.categorySlug || source.category?.slug || '').trim().toLowerCase();
  const sourceCatName = (source.categoryName || source.category?.name || '').trim().toLowerCase();
  const candCatSlug = (candidate.categorySlug || candidate.category?.slug || '').trim().toLowerCase();
  const candCatName = (candidate.categoryName || candidate.category?.name || '').trim().toLowerCase();
  let score = 0;
  if (
    (sourceCatSlug && candCatSlug && candCatSlug === sourceCatSlug) ||
    (sourceCatName && candCatName && candCatName === sourceCatName)
  ) {
    score += 40;
  }
  const sourceTags = new Set(source.tags.map((t) => t.slug.toLowerCase()));
  if (sourceTags.size > 0) {
    const sharedTags = candidate.tags.filter((t) => sourceTags.has(t.slug.toLowerCase())).length;
    score += sharedTags * 15;
  }
  const sourceKw = extractKeywords(`${source.title} ${source.excerpt}`);
  const candKw = extractKeywords(`${candidate.title} ${candidate.excerpt}`);
  let kwOverlap = 0;
  for (const w of candKw) {
    if (sourceKw.has(w)) kwOverlap += 1;
  }
  score += Math.min(20, kwOverlap * 4);
  return score;
}

export function buildGuaranteedRelatedArticles(
  target: Article,
  published: Article[],
  minCount = 3,
  maxCount = 4,
): Article[] {
  const candidates = published.filter((a) => a.id !== target.id && a.slug !== target.slug);
  if (candidates.length === 0) return [];

  const targetCatSlug = (target.categorySlug || target.category?.slug || '').trim().toLowerCase();
  const targetCatName = (target.categoryName || target.category?.name || '').trim().toLowerCase();
  const targetTags = new Set(target.tags.map((t) => t.slug.toLowerCase()));
  const targetKw = extractKeywords(`${target.title} ${target.excerpt}`);

  const computeRelevance = (candidate: Article) => {
    const candCatSlug = (candidate.categorySlug || candidate.category?.slug || '').trim().toLowerCase();
    const candCatName = (candidate.categoryName || candidate.category?.name || '').trim().toLowerCase();
    const isSameCategory = Boolean(
      (targetCatSlug && candCatSlug && candCatSlug === targetCatSlug) ||
        (targetCatName && candCatName && candCatName === targetCatName),
    );
    const sharedTags =
      targetTags.size > 0
        ? candidate.tags.filter((t) => targetTags.has(t.slug.toLowerCase())).length
        : 0;
    const candKw = extractKeywords(`${candidate.title} ${candidate.excerpt}`);
    let kwOverlap = 0;
    for (const w of candKw) {
      if (targetKw.has(w)) kwOverlap += 1;
    }
    return {
      article: candidate,
      isSameCategory,
      sharedTags,
      kwOverlap,
      score: sharedTags * 15 + Math.min(20, kwOverlap * 4),
    };
  };

  const sortBucket = (
    list: ReturnType<typeof computeRelevance>[],
  ): Article[] =>
    list
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.article.publishedAtMs - a.article.publishedAtMs;
      })
      .map((entry) => entry.article);

  const scored = candidates.map(computeRelevance);
  const sameCategory = sortBucket(scored.filter((s) => s.isSameCategory));
  const desiredMax = Math.max(minCount, maxCount);

  if (sameCategory.length >= desiredMax) {
    return sameCategory.slice(0, desiredMax);
  }

  const result: Article[] = [...sameCategory];
  const seenIds = new Set(result.map((a) => a.id));

  if (result.length < minCount) {
    const matchingTags = sortBucket(
      scored.filter((s) => !s.isSameCategory && s.sharedTags > 0 && !seenIds.has(s.article.id)),
    );
    for (const art of matchingTags) {
      result.push(art);
      seenIds.add(art.id);
      if (result.length >= desiredMax) break;
    }
  }

  if (result.length < minCount) {
    const relevantCrossCategory = sortBucket(
      scored.filter(
        (s) =>
          !s.isSameCategory &&
          !seenIds.has(s.article.id) &&
          (s.sharedTags > 0 || s.kwOverlap >= 2),
      ),
    );
    for (const art of relevantCrossCategory) {
      result.push(art);
      seenIds.add(art.id);
      if (result.length >= desiredMax) break;
    }
  }

  return result.slice(0, desiredMax);
}

/**
 * Selects up to `limit` related active category desks for an article page.
 * Empty categories (0 published posts) are strictly excluded to prevent thin-page crawl waste.
 */
export function selectContextualCategoryDesks(
  currentCategorySlug: string,
  allCategories: Category[],
  allPublished: Article[],
  limit = 4,
): Array<{ category: Category; descriptiveAnchor: string; reason: string }> {
  if (allCategories.length === 0) return [];

  const articleCountByCategory = new Map<string, number>();
  for (const art of allPublished) {
    const slug = (art.categorySlug || art.category?.slug || '').trim().toLowerCase();
    if (slug) {
      articleCountByCategory.set(slug, (articleCountByCategory.get(slug) || 0) + 1);
    }
  }

  const activeCategories = allCategories.filter((cat) => {
    if (typeof cat.postCount === 'number') {
      return cat.postCount > 0;
    }
    return (articleCountByCategory.get(cat.slug.toLowerCase()) || 0) > 0;
  });

  if (activeCategories.length === 0) return [];

  const neighbors = RELATED_CATEGORY_CLUSTERS[currentCategorySlug] || [];
  const ranked = activeCategories
    .map((cat) => {
      const nIdx = neighbors.indexOf(cat.slug);
      let score = 0;
      if (cat.slug === currentCategorySlug) score += 25;
      if (nIdx !== -1) score += 20 - nIdx * 3;
      score += Math.max(0, 12 - (cat.displayOrder || 0));
      return { category: cat, score };
    })
    .sort((a, b) => b.score - a.score || a.category.displayOrder - b.category.displayOrder)
    .slice(0, limit);

  return ranked.map(({ category }) => ({
    category,
    descriptiveAnchor: `${category.name} news coverage and desk reports`,
    reason: `Related reporting from the ${category.name} coverage desk.`,
  }));
}

function buildDescriptiveCategoryAnchor(cat: Category): string {
  const cleanName = normalizeSingleSpaces(cat.name);
  switch (cat.slug) {
    case 'world':
      return 'global affairs and international diplomacy coverage';
    case 'pakistan':
      return 'Pakistan national policy and economic reporting';
    case 'politics':
      return 'parliamentary governance and public policy coverage';
    case 'business':
      return 'international markets and corporate strategy coverage';
    case 'technology':
      return 'technology infrastructure and cybersecurity reporting';
    case 'science':
      return 'scientific research and aerospace reporting';
    case 'sports':
      return 'international cricket and major sports coverage';
    case 'entertainment':
      return 'cinema, culture, and visual arts coverage';
    case 'health':
      return 'public health and medical research coverage';
    case 'lifestyle':
      return 'culture, design, and urban living features';
    case 'education':
      return 'higher education and academic policy coverage';
    case 'environment':
      return 'climate science and sustainability reporting';
    default:
      return `${cleanName} desk reporting and special coverage`;
  }
}

/**
 * Generates contextual internal links HTML to embed smoothly inside article prose
 * when the article lacks >= 3 in-body internal links. Preserves existing manual links
 * and uses descriptive, non-generic anchor text.
 */
export function buildContextualProseLinksHtml(
  article: Article,
  allPublished: Article[],
  allCategories: Category[],
): string {
  const existingInternal = extractInternalLinksFromHtml(article.content || '');
  const existingPaths = new Set(existingInternal.map((l) => l.pathname));
  const relatedArticles = buildGuaranteedRelatedArticles(article, allPublished, 3, 4).filter(
    (rel) => !existingPaths.has(`/post/${rel.slug.toLowerCase()}`),
  );

  const rankedDesks = selectContextualCategoryDesks(
    article.categorySlug,
    allCategories,
    allPublished,
    Math.max(allCategories.length, 3),
  );
  const unlinkedDesks = rankedDesks.filter(
    (item) => !existingPaths.has(`/category/${item.category.slug.toLowerCase()}`),
  );
  const targetDeskCount = Math.min(3, rankedDesks.length);
  const selectedDesks = (
    unlinkedDesks.length >= targetDeskCount
      ? unlinkedDesks
      : [
          ...unlinkedDesks,
          ...rankedDesks.filter(
            (item) => !unlinkedDesks.some((u) => u.category.slug === item.category.slug),
          ),
        ]
  ).slice(0, targetDeskCount);

  if (relatedArticles.length === 0 && selectedDesks.length === 0) {
    return '';
  }

  const lines: string[] = [];
  if (relatedArticles.length > 0) {
    const linkFragments = relatedArticles.map((rel) => {
      const catLabel = rel.category?.name || rel.categoryName || 'Newsroom';
      return `<li><a href="/post/${escapeHtmlAttr(rel.slug)}">${escapeHtmlText(rel.title)}</a> (${escapeHtmlText(catLabel)})</li>`;
    });
    lines.push(`<ul>${linkFragments.join('')}</ul>`);
  }

  if (selectedDesks.length > 0) {
    const deskAnchors = selectedDesks.map(
      ({ category }) =>
        `<a href="/category/${escapeHtmlAttr(category.slug)}">${escapeHtmlText(buildDescriptiveCategoryAnchor(category))}</a>`,
    );
    const joinedDesks =
      deskAnchors.length === 1
        ? deskAnchors[0]
        : deskAnchors.length === 2
          ? `${deskAnchors[0]} and ${deskAnchors[1]}`
          : `${deskAnchors.slice(0, -1).join(', ')}, and ${deskAnchors[deskAnchors.length - 1]}`;
    lines.push(
      `<p>Continue following developing stories across our ${joinedDesks}, or browse our <a href="/latest">latest published dispatches</a>.</p>`,
    );
  }

  return [
    '<div class="tk-contextual-links" data-internal-links="true">',
    '<h3>Related Coverage &amp; Editorial Desks</h3>',
    ...lines,
    '</div>',
  ].join('');
}

export function appendContextualLinksToBodyHtml(
  cleanedHtml: string,
  article: Article,
  allPublished: Article[],
  allCategories: Category[],
): string {
  if (!cleanedHtml) return '';
  if (cleanedHtml.includes('class="tk-contextual-links"')) {
    return cleanedHtml;
  }

  const existingInternal = extractInternalLinksFromHtml(cleanedHtml);
  const existingPostLinks = existingInternal.filter((l) => l.pathname.startsWith('/post/'));
  const existingCategoryLinks = existingInternal.filter((l) =>
    l.pathname.startsWith('/category/'),
  );
  if (existingPostLinks.length >= 3 && existingCategoryLinks.length >= 2) {
    return cleanedHtml;
  }

  const block = buildContextualProseLinksHtml(article, allPublished, allCategories);
  if (!block) return cleanedHtml;
  return `${cleanedHtml}\n${block}`;
}

/**
 * Full internal linking analyzer for Trend Khabar news articles and category pages.
 * Evaluates both stored raw article prose and rendered site architecture to identify:
 * - Orphan articles & orphan/underlinked category pages
 * - Articles lacking >= 3 related-article links
 * - Non-descriptive anchor text ("click here", "read more", etc.)
 * - Concrete contextual link suggestions
 */
export function analyzeInternalLinking(input: {
  posts: Article[];
  categories: Category[];
  navigation?: NavItem[];
  siteOrigin?: string;
}): InternalLinkingReport {
  const posts = input.posts.filter((p) => p.status === 'published');
  const categories = input.categories;
  const navigation = input.navigation || [];
  const origin = (input.siteOrigin || 'https://www.trendkhabar.com').replace(/\/+$/, '');

  const headerHrefs = new Set(
    navigation
      .filter((n) => n.location === 'header' && n.isActive)
      .map((n) => n.href.toLowerCase().replace(/\/+$/, '')),
  );

  const incomingArticleBodyCount = new Map<string, number>();
  const incomingCategoryBodyCount = new Map<string, number>();
  const genericAnchorIssues: InternalLinkingReport['genericAnchorIssues'] = [];
  const articleAudits: ArticleLinkAudit[] = [];

  for (const post of posts) {
    const links = extractInternalLinksFromHtml(post.content || '');
    const postLinks = links.filter((l) => l.pathname.startsWith('/post/'));
    const catLinks = links.filter((l) => l.pathname.startsWith('/category/'));

    for (const pl of postLinks) {
      const targetSlug = pl.pathname.replace(/^\/post\//, '').split('/')[0] || '';
      if (targetSlug && targetSlug !== post.slug) {
        incomingArticleBodyCount.set(
          targetSlug,
          (incomingArticleBodyCount.get(targetSlug) || 0) + 1,
        );
      }
    }

    for (const cl of catLinks) {
      const catSlug = cl.pathname.replace(/^\/category\//, '').split('/')[0] || '';
      if (catSlug) {
        incomingCategoryBodyCount.set(
          catSlug,
          (incomingCategoryBodyCount.get(catSlug) || 0) + 1,
        );
      }
    }

    const badAnchors = links
      .filter((l) => !l.isDescriptive)
      .map((l) => ({ href: l.href, anchorText: l.anchorText }));
    for (const bad of badAnchors) {
      genericAnchorIssues.push({
        sourceSlug: post.slug,
        sourceTitle: post.title,
        href: bad.href,
        anchorText: bad.anchorText || '(empty anchor)',
      });
    }

    const guaranteedRelated = buildGuaranteedRelatedArticles(post, posts, 3, 4);

    articleAudits.push({
      slug: post.slug,
      title: post.title,
      categorySlug: post.categorySlug,
      incomingArticleLinks: 0, // filled in second pass
      outgoingArticleLinksInBody: postLinks.length,
      outgoingCategoryLinksInBody: catLinks.length,
      guaranteedRelatedCount: guaranteedRelated.length,
      meetsMinimumThreeRelatedLinks: postLinks.length >= 3,
      nonDescriptiveAnchors: badAnchors,
    });
  }

  for (const audit of articleAudits) {
    audit.incomingArticleLinks = incomingArticleBodyCount.get(audit.slug) || 0;
  }

  const orphanArticlesInBodyGraph = articleAudits
    .filter((a) => a.incomingArticleLinks === 0)
    .map((a) => ({
      slug: a.slug,
      title: a.title,
      url: `${origin}/post/${a.slug}`,
      categorySlug: a.categorySlug,
    }));

  const categoryAudits: CategoryLinkAudit[] = categories.map((cat) => {
    const count = posts.filter((p) => p.categorySlug === cat.slug).length;
    const inHeaderNav = headerHrefs.has(`/category/${cat.slug}`);
    const incomingArticleBodyLinks = incomingCategoryBodyCount.get(cat.slug) || 0;
    const isContextualOrphan =
      incomingArticleBodyLinks === 0 && (!inHeaderNav || count === 0);
    return {
      slug: cat.slug,
      name: cat.name,
      url: `${origin}/category/${cat.slug}`,
      publishedArticleCount: count,
      inHeaderNav,
      inHomeOrFooter: true,
      incomingArticleBodyLinks,
      isContextualOrphan,
    };
  });

  const orphanCategoriesInEditorialGraph = categoryAudits.filter((c) => c.isContextualOrphan);
  const articlesWithFewerThanThreeBodyRelatedLinks = articleAudits.filter(
    (a) => !a.meetsMinimumThreeRelatedLinks,
  );

  // Build concrete suggested internal links for orphan articles, orphan categories, and <3 related link articles
  const suggestedLinks: SuggestedInternalLink[] = [];
  const seenPairs = new Set<string>();

  for (const source of posts) {
    const existingPaths = new Set(
      extractInternalLinksFromHtml(source.content || '').map((l) => l.pathname),
    );

    // 1) Suggest sibling / orphan articles
    const related = buildGuaranteedRelatedArticles(source, posts, 3, 4);
    for (const target of related) {
      const targetPath = `/post/${target.slug}`;
      const pairKey = `${source.slug}->${targetPath}`;
      if (existingPaths.has(targetPath) || seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const isTargetOrphan = (incomingArticleBodyCount.get(target.slug) || 0) === 0;
      const anchorText = target.title;
      suggestedLinks.push({
        sourceArticleSlug: source.slug,
        sourceArticleTitle: source.title,
        targetUrl: targetPath,
        targetTitle: target.title,
        targetType: 'article',
        anchorText,
        contextualSentenceHtml: `<p>Related dispatch: <a href="${escapeHtmlAttr(targetPath)}">${escapeHtmlText(anchorText)}</a>.</p>`,
        reason: isTargetOrphan
          ? 'Eliminates in-body orphan status for target article and increases in-article related links toward the >=3 target.'
          : 'Strengthens topical cluster depth and meets the >=3 related-article internal linking benchmark.',
        relevanceScore: scoreRelatedCandidate(source, target) + (isTargetOrphan ? 15 : 0),
      });
    }

    // 2) Suggest relevant / orphan category pages
    const desks = selectContextualCategoryDesks(source.categorySlug, categories, posts, 4);
    for (const { category } of desks) {
      const targetPath = `/category/${category.slug}`;
      const pairKey = `${source.slug}->${targetPath}`;
      if (existingPaths.has(targetPath) || seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);

      const anchorText = buildDescriptiveCategoryAnchor(category);
      const isCatOrphan =
        (incomingCategoryBodyCount.get(category.slug) || 0) === 0 &&
        !headerHrefs.has(targetPath);

      suggestedLinks.push({
        sourceArticleSlug: source.slug,
        sourceArticleTitle: source.title,
        targetUrl: targetPath,
        targetTitle: `${category.name} Category Hub`,
        targetType: 'category',
        anchorText,
        contextualSentenceHtml: `<p>Explore additional <a href="${escapeHtmlAttr(targetPath)}">${escapeHtmlText(anchorText)}</a> on Trend Khabar.</p>`,
        reason: isCatOrphan
          ? `Adds contextual in-article internal link to underlinked "${category.name}" category page.`
          : `Connects readers to the primary "${category.name}" coverage desk.`,
        relevanceScore: isCatOrphan ? 35 : 18,
      });
    }
  }

  suggestedLinks.sort((a, b) => b.relevanceScore - a.relevanceScore);

  return {
    generatedAtIso: new Date().toISOString(),
    totalPublishedArticles: posts.length,
    totalCategories: categories.length,
    orphanArticlesInBodyGraph,
    orphanCategoriesInEditorialGraph,
    articlesWithFewerThanThreeBodyRelatedLinks,
    genericAnchorIssues,
    articleAudits,
    categoryAudits,
    suggestedLinks,
  };
}
