import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, Check, Clock, Copy, Flame, Share2 } from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard, formatEditorialDate } from '../components/ArticleCard.tsx';
import { ArticleComments } from '../components/ArticleComments.tsx';
import { EditorialImage } from '../components/EditorialImage.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { SidebarNewsletterBox } from '../components/SidebarNewsletterBox.tsx';
import { selectContextualCategoryDesks } from '../lib/internalLinking.ts';
import { usePublicRuntime, type PublicAuthUser } from '../lib/publicRuntime.tsx';
import { Link } from '../lib/router.tsx';
import { sanitizeClientHtml } from '../lib/safeHtml.ts';
import { buildArticleSeo, buildNotFoundSeo, getCanonicalOrigin } from '../lib/seo.ts';
import {
  cleanImageAltText,
  cleanImageCaption,
  normalizeSingleSpaces,
  resolvePublicAuthor,
} from '../lib/sharedUtils.ts';
import { useSsrData, type ArticleDetailData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData } from '../types/news.ts';

export function ArticlePage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const ssrData = useSsrData();
  const runtime = usePublicRuntime();
  const ssrArticle =
    ssrData?.route.kind === 'article' && ssrData.route.slug === slug ? ssrData.route.data : undefined;

  const [data, setData] = useState<ArticleDetailData | null>(ssrArticle ?? null);
  const [trendingFallback, setTrendingFallback] = useState<Article[]>([]);
  const [loading, setLoading] = useState(ssrArticle === undefined);
  const [notFound, setNotFound] = useState(ssrArticle === null);
  const [loadError, setLoadError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const [authUser, setAuthUser] = useState<PublicAuthUser | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [readProgress, setReadProgress] = useState(0);

  useEffect(() => {
    if (!runtime.onAuthChange) return;
    return runtime.onAuthChange((u) => {
      setAuthUser(u);
    });
  }, [runtime]);

  useEffect(() => {
    const handleScroll = () => {
      if (typeof window === 'undefined') return;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
      setReadProgress(pct);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [slug]);

  useEffect(() => {
    if (!authUser || !data?.article?.slug || !runtime.isArticleBookmarked) {
      setBookmarked(false);
      return;
    }
    let active = true;
    void runtime
      .isArticleBookmarked(authUser.uid, data.article.slug)
      .then((found) => {
        if (active) setBookmarked(found);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authUser, data?.article?.slug, runtime]);

  useEffect(() => {
    if (!runtime.getArticleBySlug) {
      if (ssrArticle === undefined) {
        setLoading(false);
        setLoadError('The story service is not ready. Please retry in a moment.');
      }
      return;
    }
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'article' && ssrData.route.slug === slug && ssrData.route.data !== undefined;

    if (hasMatchingSsr) {
      const ssrArticleId =
        ssrData?.route.kind === 'article' ? ssrData.route.data?.article?.id : undefined;
      if (ssrArticleId && runtime.incrementArticleView) {
        void runtime.incrementArticleView(ssrArticleId).then((incremented) => {
          if (!active || !incremented) return;
          setData((prev) =>
            prev && prev.article.id === ssrArticleId
              ? {
                  ...prev,
                  article: {
                    ...prev.article,
                    viewsCount: prev.article.viewsCount + 1,
                  },
                }
              : prev,
          );
        });
      }
      return () => {
        active = false;
      };
    }

    setLoading(true);
    setNotFound(false);
    setLoadError('');

    Promise.all([
      runtime.getArticleBySlug(slug),
      runtime.getTrendingArticles
        ? runtime.getTrendingArticles({ sort: 'newest', limit: 5 }).catch(() => ({
            items: [],
            total: 0,
            page: 1,
            totalPages: 1,
          }))
        : Promise.resolve({ items: [], total: 0, page: 1, totalPages: 1 }),
    ])
      .then(([articleRes, trendingRes]) => {
        if (!active) return;
        if (!articleRes) {
          setNotFound(true);
          setData(null);
          return;
        }
        setData(articleRes);
        setTrendingFallback(trendingRes.items || []);

        if (runtime.incrementArticleView) {
          void runtime.incrementArticleView(articleRes.article.id).then((incremented) => {
            if (!active || !incremented) return;
            setData((prev) =>
              prev && prev.article.id === articleRes.article.id
                ? {
                    ...prev,
                    article: {
                      ...prev.article,
                      viewsCount: prev.article.viewsCount + 1,
                    },
                  }
                : prev,
            );
          });
        }
      })
      .catch(() => {
        if (active && !hasMatchingSsr) {
          // A failed Firestore/network request is not proof that the article is missing.
          // Keep transient service failures out of the public 404 state.
          setData(null);
          setNotFound(false);
          setLoadError('We could not load this story right now. Check your connection and try again.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, runtime, ssrData, retryCount]);

  useEffect(() => {
    if (!data?.article) return;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('tk:article-view', {
          detail: {
            slug: data.article.slug,
            category: data.article.categoryName || data.article.category?.name || '',
            author: data.article.authorName || '',
            publishedDate: data.article.publishedAt || data.article.createdAt || '',
          },
        }),
      );
    }
    if (!runtime.trackPublicPageView) return;
    return runtime.trackPublicPageView({
      path: `/post/${data.article.slug}`,
      articleSlug: data.article.slug,
      articleTitle: data.article.title,
    });
  }, [
    data?.article?.id,
    data?.article?.slug,
    data?.article?.title,
    data?.article?.categoryName,
    data?.article?.category?.name,
    data?.article?.authorName,
    data?.article?.publishedAt,
    data?.article?.createdAt,
    runtime,
  ]);

  const { firstHalfHtml, secondHalfHtml } = useMemo(() => {
    const cleaned = data?.article?.content
      ? sanitizeClientHtml(data.article.content, data.article.title, data.article.featuredImageAlt)
      : '';
    if (!cleaned) return { firstHalfHtml: '', secondHalfHtml: '' };

    const marker = '</p>';
    const contextualStart = cleaned.indexOf('<div class="tk-contextual-links"');
    const searchLimit = contextualStart >= 0 ? contextualStart : cleaned.length;
    let searchIdx = 0;
    let splitIdx = -1;
    for (let i = 0; i < 2; i++) {
      const idx = cleaned.indexOf(marker, searchIdx);
      if (idx === -1 || idx + marker.length > searchLimit) break;
      splitIdx = idx + marker.length;
      searchIdx = splitIdx;
    }

    if (splitIdx > 0 && splitIdx < cleaned.length - 40 && splitIdx <= searchLimit) {
      return {
        firstHalfHtml: cleaned.slice(0, splitIdx),
        secondHalfHtml: cleaned.slice(splitIdx),
      };
    }
    return { firstHalfHtml: cleaned, secondHalfHtml: '' };
  }, [data?.article?.content, data?.article?.featuredImageAlt, data?.article?.title]);

  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';

  if (loading) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-8 space-y-6">
          <div className="h-6 w-36 bg-black/5 rounded-full animate-pulse" />
          <div className="h-16 w-full bg-black/5 rounded-2xl animate-pulse" />
          <div className="aspect-[16/9] bg-black/5 rounded-3xl animate-pulse" />
          <div className="h-64 bg-black/5 rounded-2xl animate-pulse" />
        </div>
        <div className="lg:col-span-4 space-y-6">
          <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (loadError) {
    const unavailableSeo = buildNotFoundSeo('article', slug, bootstrap?.settings, ssrData?.origin);
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center" aria-live="polite">
        <SeoHead seo={unavailableSeo} />
        <p className="text-xs font-bold uppercase tracking-widest text-[#F62970] mb-3">
          Temporary Service Issue
        </p>
        <h1 className="font-headline text-[36px] font-black text-[#17152B] mb-3">
          Story Temporarily Unavailable
        </h1>
        <p className="text-[17px] text-[#777489] mb-7">
          The story could not be retrieved. This is not a missing-page result; please retry shortly.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              setLoadError('');
              setLoading(true);
              setRetryCount((count) => count + 1);
            }}
            className="aurora-cta-btn inline-block px-7 py-3.5 rounded-full text-xs font-bold uppercase tracking-wider"
          >
            Try Again
          </button>
          <Link
            to="/"
            className="inline-block px-7 py-3.5 rounded-full text-xs font-bold uppercase tracking-wider border border-black/10 text-[#17152B]"
          >
            Return to Front Page
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !data?.article) {
    const notFoundSeo = buildNotFoundSeo('article', slug, bootstrap?.settings, ssrData?.origin);
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center">
        <SeoHead seo={notFoundSeo} />
        <h1 className="font-headline text-[36px] font-black text-[#17152B] mb-3">
          Story Not Found
        </h1>
        <p className="text-[17px] text-[#777489] mb-6">
          This dispatch may have been relocated or is currently undergoing editorial review.
        </p>
        <Link
          to="/"
          className="aurora-cta-btn inline-block px-7 py-3.5 rounded-full text-xs font-bold uppercase tracking-wider"
        >
          Return to Front Page
        </Link>
      </div>
    );
  }

  const { article, related, previousArticle, nextArticle } = data;
  const sidebarTrending = (data.trending && data.trending.length > 0 ? data.trending : trendingFallback)
    .filter((t) => t.id !== article.id)
    .slice(0, 5);

  const origin = getCanonicalOrigin(ssrData?.origin);
  const canonicalPath = `/post/${article.slug}`;
  const shareUrl = `${origin}${canonicalPath}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Handled silently
    }
  };

  const handleToggleBookmark = async () => {
    if (bookmarkBusy || !runtime.toggleArticleBookmark) return;
    setBookmarkBusy(true);
    try {
      const next = await runtime.toggleArticleBookmark({
        slug: article.slug,
        title: article.title,
        categoryName: article.category?.name || 'News',
        currentlyBookmarked: bookmarked,
      });
      if (typeof next === 'boolean') {
        setBookmarked(next);
      }
    } catch {
      // Ignored
    } finally {
      setBookmarkBusy(false);
    }
  };

  const resolvedAuthor = resolvePublicAuthor({
    authorName: article.authorName,
    authorBio: article.authorBio,
    authorPhoto: article.authorPhoto || '',
    categoryName: article.category?.name,
    settings: bootstrap?.settings,
  });
  const cleanAuthorName = resolvedAuthor.name;
  const authorSlug = resolvedAuthor.slug;
  const authorBio = resolvedAuthor.bio;
  const resolvedImageAlt = cleanImageAltText(article.featuredImageAlt, article.title);
  const resolvedImageCaption = cleanImageCaption(article.featuredImageAlt);
  const articleSeo = buildArticleSeo(
    {
      title: article.title,
      slug: article.slug,
      excerpt: article.excerpt,
      content: article.content,
      featuredImage: article.featuredImage,
      categorySlug: article.category?.slug || article.categorySlug,
      categoryName: article.category?.name || article.categoryName,
      authorName: article.authorName,
      authorBio: article.authorBio,
      authorPhoto: article.authorPhoto || '',
      seoTitle: article.seoTitle,
      seoDescription: article.seoDescription,
      publishedAt: article.publishedAt,
      publishedAtMs: article.publishedAtMs,
      updatedAt: article.updatedAt,
      createdAt: article.createdAt,
      tags: article.tags,
    },
    bootstrap?.settings,
    { origin: ssrData?.origin },
  );
  const publishedIso = articleSeo.publishedTime || new Date().toISOString();

  const hasSameCategoryRelated = related.some(
    (item) => article.category?.slug && item.categorySlug === article.category.slug,
  );

  return (
    <article className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 z-50 h-[3.5px] bg-gradient-to-r from-[#FF9138] to-[#F62970] transition-[width] duration-150 ease-out"
        style={{ width: `${readProgress}%` }}
      />

      <SeoHead seo={articleSeo} />

      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 pt-8 sm:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-8 min-w-0">
            {/* Breadcrumb Navigation */}
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#777489] mb-4"
            >
              <Link to="/" className="hover:text-[#F62970] transition-colors">
                Home
              </Link>
              {article.category && (
                <>
                  <span aria-hidden="true" className="text-black/20">/</span>
                  <Link
                    to={`/category/${article.category.slug}`}
                    className="text-[#F62970] hover:underline"
                  >
                    {article.category.name}
                  </Link>
                </>
              )}
            </nav>

            {/* Kicker badges */}
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-bold mb-4">
              {article.category && (
                <Link
                  to={`/category/${article.category.slug}`}
                  className="px-3.5 py-1 rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] uppercase tracking-wider shadow-xs transition-colors"
                >
                  {article.category.name}
                </Link>
              )}
              {article.isTrendingActive && (
                <Link
                  to="/trending"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F62970] text-white font-bold text-xs shadow-sm shadow-[#F62970]/30"
                >
                  <Flame className="w-3.5 h-3.5" />
                  <span>Trending · {article.trendingRemainingDays}d left</span>
                </Link>
              )}
              {article.isBreaking && (
                <span className="px-3 py-1 rounded-full bg-gradient-to-r from-[#E11D48] to-[#F62970] text-white font-bold text-xs uppercase tracking-wider">
                  Breaking News
                </span>
              )}
            </div>

            {/* H1 Headline */}
            <h1 className="font-headline text-[34px] sm:text-[44px] lg:text-[48px] font-black leading-[1.12] tracking-[-0.03em] text-[#17152B] mb-5">
              {article.title}
            </h1>

            {/* Excerpt */}
            {article.excerpt && (
              <p className="text-[19px] sm:text-[21px] font-normal leading-relaxed text-[#777489] mb-6 max-w-[68ch]">
                {article.excerpt}
              </p>
            )}

            {/* Meta & Social Action Bar */}
            <div className="py-4 border-y border-black/8 mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0 text-sm font-medium text-[#777489]">
                  <div className="text-[#17152B] font-bold text-base">
                    By{' '}
                    <Link
                      to={`/author/${authorSlug}`}
                      className="hover:text-[#F62970] hover:underline transition-colors"
                    >
                      {cleanAuthorName}
                    </Link>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span>
                      Published{' '}
                      <time dateTime={publishedIso}>
                        {formatEditorialDate(publishedIso)}
                      </time>
                    </span>
                    {article.updatedAt && (
                      <>
                        <span aria-hidden="true" className="text-black/20">·</span>
                        <span>
                          Updated{' '}
                          <time dateTime={article.updatedAt}>
                            {formatEditorialDate(article.updatedAt)}
                          </time>
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-black/20">·</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#17152B]">
                      <Clock className="w-3.5 h-3.5 text-[#F62970]" />
                      {article.readingTimeMinutes} min read
                    </span>
                    {article.viewsCount >= 500 && (
                      <>
                        <span aria-hidden="true" className="text-black/20">·</span>
                        <span className="font-tabular font-semibold">
                          {article.viewsCount.toLocaleString('en-US')} reads
                        </span>
                      </>
                    )}
                  </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(article.title)}&url=${encodeURIComponent(shareUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] shadow-xs transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5 text-[#F62970]" />
                  <span>Share</span>
                </a>
                <a
                  href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 text-xs font-bold rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] shadow-xs transition-colors"
                >
                  LinkedIn
                </a>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] shadow-xs transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span className="text-emerald-600">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#F62970]" />
                      <span>Copy link</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={bookmarkBusy}
                  onClick={() => void handleToggleBookmark()}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-full border shadow-xs transition-colors cursor-pointer disabled:opacity-50 ${
                    bookmarked
                      ? 'bg-[#F62970] border-[#F62970] text-white shadow-md shadow-[#F62970]/30'
                      : 'bg-white border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970]'
                  }`}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${bookmarked ? 'text-white' : 'text-[#F62970]'}`} />
                  <span>{bookmarked ? 'Saved' : 'Save'}</span>
                </button>
              </div>
            </div>

            {/* Featured Image */}
            {article.featuredImage && (
              <figure className="mb-10 rounded-3xl overflow-hidden shadow-lg border border-black/6">
                <EditorialImage
                  src={article.featuredImage}
                  alt={resolvedImageAlt}
                  aspectClass="aspect-[16/9]"
                  width={1200}
                  height={675}
                  priority
                />
                {resolvedImageCaption && (
                  <figcaption className="p-3 bg-white text-center italic text-xs text-[#777489]">
                    {resolvedImageCaption}
                  </figcaption>
                )}
              </figure>
            )}

            {/* Article Prose Body */}
            <div className="max-w-[68ch]">
              <div
                className="editorial-prose editorial-dropcap"
                dangerouslySetInnerHTML={{ __html: firstHalfHtml }}
              />

              {secondHalfHtml && <AdSlot variant="in-article" />}

              {secondHalfHtml && (
                <div
                  className="editorial-prose"
                  dangerouslySetInnerHTML={{ __html: secondHalfHtml }}
                />
              )}

              {article.tags && article.tags.length > 0 && (
                <div className="mt-12 pt-6 border-t border-black/8 flex flex-wrap items-center gap-2.5 text-xs font-semibold text-[#777489]">
                  <span className="text-[#17152B] font-bold mr-0.5">Topics:</span>
                  {article.tags.map((t) => {
                    const cleanTag = t.name.replace(/^#+/, '').trim();
                    if (!cleanTag) return null;
                    return (
                      <Link
                        key={t.id}
                        to={`/search?tag=${encodeURIComponent(t.slug)}`}
                        className="inline-flex items-center px-3 py-1.5 rounded-full bg-white border border-black/10 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] transition-colors whitespace-nowrap"
                      >
                        #{cleanTag}
                      </Link>
                    );
                  })}
                </div>
              )}

              <section
                aria-label="About the author"
                className="tk-card-enter tk-card-sheen aurora-card p-5 sm:p-6 mt-10"
              >
                <div className="flex items-start gap-4">
                  {resolvedAuthor.photo && (
                    <img
                      src={resolvedAuthor.photo}
                      alt={`${cleanAuthorName} profile`}
                      className="w-16 h-16 rounded-full object-cover shrink-0"
                      loading="lazy"
                    />
                  )}
                  <div className="min-w-0 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#F62970]">
                    About the Author
                  </div>
                  <h2 className="font-headline text-lg font-extrabold text-[#17152B]">
                    <Link to={`/author/${authorSlug}`} className="hover:text-[#F62970] hover:underline transition-colors">
                      {cleanAuthorName}
                    </Link>
                  </h2>
                  <p className="text-sm text-[#777489] leading-relaxed">
                    {authorBio || 'Contributor biography has not been supplied by the newsroom yet.'}
                  </p>
                </div>
                </div>
              </section>

              <ArticleComments
                postSlug={article.slug}
                postTitle={article.title}
                commentsEnabled={bootstrap?.settings?.commentsEnabled !== false}
              />

              {(previousArticle || nextArticle) && (
                <nav
                  aria-label="Article Pagination"
                  className="mt-12 py-6 border-y border-black/8 grid grid-cols-1 sm:grid-cols-2 gap-6"
                >
                  <div>
                    {previousArticle && (
                      <Link to={`/post/${previousArticle.slug}`} className="group block aurora-card p-4">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#F62970] mb-1">
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Previous Story
                        </span>
                        <span className="font-headline block text-base font-bold text-[#17152B] group-hover:text-[#F62970] transition-colors line-clamp-2">
                          {previousArticle.title}
                        </span>
                      </Link>
                    )}
                  </div>
                  <div className="sm:text-right">
                    {nextArticle && (
                      <Link to={`/post/${nextArticle.slug}`} className="group block aurora-card p-4 sm:text-right">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#F62970] mb-1 sm:justify-end">
                          Next Story
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                        <span className="font-headline block text-base font-bold text-[#17152B] group-hover:text-[#F62970] transition-colors line-clamp-2">
                          {nextArticle.title}
                        </span>
                      </Link>
                    )}
                  </div>
                </nav>
              )}
            </div>
          </div>

          <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-6">
            <AdSlot variant="sidebar-rect" />

            <div className="tk-widget-panel aurora-card p-6 shadow-md">
              <div className="flex items-center justify-between pb-3.5 border-b border-black/8 mb-3">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#F62970]">
                  <Flame className="w-4 h-4 text-[#FF9138]" />
                  <span>Trending Desk</span>
                </div>
                <Link
                  to="/trending"
                  className="text-xs font-bold uppercase tracking-wider text-[#777489] hover:text-[#F62970]"
                >
                  Trending Index →
                </Link>
              </div>

              <div>
                {sidebarTrending.length === 0 ? (
                  <p className="py-4 text-xs text-[#777489]">
                    Explore the latest stories on our Trending Desk.
                  </p>
                ) : (
                  sidebarTrending.map((item, idx) => (
                    <ArticleCard
                      key={item.id}
                      article={item}
                      variant="compact"
                      index={idx}
                      showTrendingCountdown
                    />
                  ))
                )}
              </div>
            </div>

            <SidebarNewsletterBox source="article" settings={bootstrap?.settings} />

            <AdSlot variant="sidebar-tall" />
          </aside>
        </div>
      </div>

      {/* Related Articles Grid */}
      {related.length > 0 && (
        <section
          aria-labelledby="related-articles-heading"
          className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 mt-20 pt-12 border-t border-black/8"
        >
          <div className="flex items-center justify-between mb-8">
            <h2
              id="related-articles-heading"
              className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]"
            >
              {hasSameCategoryRelated && article.category?.name
                ? `Related Articles — ${article.category.name}`
                : 'Related Articles'}
            </h2>
            {article.category && (
              <Link
                to={`/category/${article.category.slug}`}
                className="text-xs font-bold uppercase tracking-wider text-[#F62970] hover:underline"
              >
                All {article.category.name} Coverage →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {related.map((item, idx) => (
              <ArticleCard key={item.id} article={item} variant="standard" index={idx} />
            ))}
          </div>
        </section>
      )}

      {/* Contextual Editorial Desks Cross-Linking Section */}
      {(() => {
        const deskLinks = selectContextualCategoryDesks(
          article.categorySlug || article.category?.slug || '',
          bootstrap?.categories || [],
          [article, ...related, ...sidebarTrending],
          4,
        );
        if (deskLinks.length === 0) return null;
        return (
          <section
            aria-labelledby="editorial-desks-heading"
            className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 mt-14 pt-10 border-t border-black/8"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
              <h2
                id="editorial-desks-heading"
                className="font-headline text-xl sm:text-2xl font-extrabold text-[#17152B]"
              >
                Explore Related Editorial Desks
              </h2>
              <Link
                to="/latest"
                className="text-xs font-bold uppercase tracking-wider text-[#F62970] hover:underline"
              >
                Latest News Dispatches →
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {deskLinks.map(({ category: deskCat, descriptiveAnchor, reason }, idx) => (
                <Link
                  key={deskCat.slug}
                  to={`/category/${deskCat.slug}`}
                  style={{ '--tk-enter-delay': `${Math.min(idx, 6) * 55}ms` } as CSSProperties}
                  className="tk-card-enter tk-card-sheen aurora-card p-5 block group"
                >
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#F62970]">
                    {deskCat.name} Desk
                  </span>
                  <h3 className="font-headline text-base font-bold text-[#17152B] group-hover:text-[#F62970] transition-colors mt-1 mb-1.5">
                    {descriptiveAnchor}
                  </h3>
                  <p className="text-xs text-[#777489] leading-relaxed line-clamp-2">{reason}</p>
                </Link>
              ))}
            </div>
          </section>
        );
      })()}
    </article>
  );
}
