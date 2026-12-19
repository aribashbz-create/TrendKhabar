import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Bookmark, Check, Clock, Copy, Flame, Share2 } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard, formatEditorialDate } from '../components/ArticleCard.tsx';
import { ArticleComments } from '../components/ArticleComments.tsx';
import { EditorialImage } from '../components/EditorialImage.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import {
  auth,
  deleteSavedBookmark,
  fetchSavedBookmarks,
  googleFirebaseSignIn,
  saveArticleBookmark,
} from '../lib/firebase.ts';
import { Link } from '../lib/router.tsx';
import { trackPublicPageView } from '../lib/analyticsTracker.ts';
import {
  authorToSlug,
  getArticleBySlug,
  getTrendingArticles,
  incrementArticleView,
} from '../lib/newsStore.ts';
import { sanitizeClientHtml } from '../lib/safeHtml.ts';
import type { Article, BootstrapData } from '../types/news.ts';

interface ArticleResponse {
  article: Article;
  related: Article[];
  trending?: Article[];
  previousArticle: Article | null;
  nextArticle: Article | null;
}

export function ArticlePage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const [data, setData] = useState<ArticleResponse | null>(null);
  const [trendingFallback, setTrendingFallback] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [copied, setCopied] = useState(false);
  const [googleUser, setGoogleUser] = useState<User | null>(auth.currentUser);
  const [bookmarked, setBookmarked] = useState(false);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [readProgress, setReadProgress] = useState(0);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setGoogleUser(u);
    });
    return unsub;
  }, []);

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
    if (!googleUser || !data?.article?.slug) {
      setBookmarked(false);
      return;
    }
    let active = true;
    void fetchSavedBookmarks(googleUser.uid)
      .then((items) => {
        if (active) {
          setBookmarked(items.some((b) => b.articleSlug === data.article.slug));
        }
      })
      .catch(() => {
        // Handled silently
      });
    return () => {
      active = false;
    };
  }, [googleUser, data?.article?.slug]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setNotFound(false);

    Promise.all([
      getArticleBySlug(slug),
      getTrendingArticles({ sort: 'newest', limit: 5 }).catch(() => ({ items: [] })),
    ])
      .then(([articleRes, trendingRes]) => {
        if (!active) return;
        if (!articleRes) {
          setNotFound(true);
          return;
        }
        setData(articleRes);
        setTrendingFallback(trendingRes.items || []);

        void incrementArticleView(articleRes.article.id).then((incremented) => {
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
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!data?.article) return;
    return trackPublicPageView({
      path: `/post/${data.article.slug}`,
      articleSlug: data.article.slug,
      articleTitle: data.article.title,
    });
  }, [data?.article?.id, data?.article?.slug, data?.article?.title]);

  const { firstHalfHtml, secondHalfHtml } = useMemo(() => {
    const cleaned = data?.article?.content ? sanitizeClientHtml(data.article.content) : '';
    if (!cleaned) return { firstHalfHtml: '', secondHalfHtml: '' };

    const marker = '</p>';
    let searchIdx = 0;
    let splitIdx = -1;
    for (let i = 0; i < 2; i++) {
      const idx = cleaned.indexOf(marker, searchIdx);
      if (idx === -1) break;
      splitIdx = idx + marker.length;
      searchIdx = splitIdx;
    }

    if (splitIdx > 0 && splitIdx < cleaned.length - 40) {
      return {
        firstHalfHtml: cleaned.slice(0, splitIdx),
        secondHalfHtml: cleaned.slice(splitIdx),
      };
    }
    return { firstHalfHtml: cleaned, secondHalfHtml: '' };
  }, [data?.article?.content]);

  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';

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

  if (notFound || !data?.article) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-24 text-center">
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

  const origin = getCanonicalOrigin();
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
    if (bookmarkBusy) return;
    setBookmarkBusy(true);
    try {
      let currentUser = auth.currentUser;
      if (!currentUser) {
        const res = await googleFirebaseSignIn();
        currentUser = res?.user ?? null;
      }
      if (!currentUser) return;
      if (bookmarked) {
        const bookmarkId = article.slug.slice(0, 128);
        await deleteSavedBookmark(currentUser.uid, bookmarkId);
        setBookmarked(false);
      } else {
        await saveArticleBookmark(currentUser.uid, {
          articleSlug: article.slug,
          articleTitle: article.title,
          categoryName: article.category?.name || 'News',
        });
        setBookmarked(true);
      }
    } catch {
      // Ignored
    } finally {
      setBookmarkBusy(false);
    }
  };

  const authorSlug = authorToSlug(article.authorName);
  const authorUrl = `${origin}/author/${authorSlug}`;
  const publishedIso = article.publishedAt || article.createdAt;

  const schemas = [
    {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: article.seoTitle || article.title,
      description: article.seoDescription || article.excerpt,
      image: article.featuredImage
        ? article.featuredImage.startsWith('http')
          ? [article.featuredImage]
          : [`${origin}${article.featuredImage}`]
        : [`${origin}/Khabar-01.png`],
      datePublished: publishedIso,
      dateModified: article.updatedAt,
      author: {
        '@type': 'Person',
        name: article.authorName,
        url: authorUrl,
      },
      publisher: {
        '@type': 'NewsMediaOrganization',
        name: siteName,
        url: origin,
        logo: {
          '@type': 'ImageObject',
          url: `${origin}/Khabar-01.png`,
        },
      },
      ...(article.category?.name ? { articleSection: article.category.name } : {}),
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': shareUrl,
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: origin },
        ...(article.category
          ? [
              {
                '@type': 'ListItem',
                position: 2,
                name: article.category.name,
                item: `${origin}/category/${article.category.slug}`,
              },
            ]
          : []),
        {
          '@type': 'ListItem',
          position: article.category ? 3 : 2,
          name: article.title,
          item: shareUrl,
        },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'NewsMediaOrganization',
      name: siteName,
      url: origin,
      logo: {
        '@type': 'ImageObject',
        url: `${origin}/Khabar-01.png`,
      },
      publishingPrinciples: `${origin}/editorial-policy`,
    },
  ];

  return (
    <article className="bg-[#F5F4FA] text-[#17152B] pb-20">
      {/* Top Aurora Reading Progress Indicator */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 z-50 h-[3.5px] bg-gradient-to-r from-[#FF9138] to-[#F62970] transition-[width] duration-150 ease-out"
        style={{ width: `${readProgress}%` }}
      />

      <SeoHead
        title={`${article.seoTitle || article.title} — ${siteName}`}
        description={article.seoDescription || article.excerpt}
        canonicalPath={canonicalPath}
        type="article"
        image={article.featuredImage}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        publishedTime={publishedIso}
        modifiedTime={article.updatedAt}
        section={article.category?.name}
        author={article.authorName}
        schemaData={schemas}
      />

      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 pt-8 sm:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Main Article Column (70%) */}
          <div className="lg:col-span-8 min-w-0">
            {/* Breadcrumb Navigation */}
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#777489] mb-4"
            >
              <Link to="/" className="hover:text-[#F62970] transition-colors">
                Home
              </Link>
              <span aria-hidden="true" className="text-black/20">/</span>
              {article.category && (
                <>
                  <Link
                    to={`/category/${article.category.slug}`}
                    className="text-[#F62970] hover:underline"
                  >
                    {article.category.name}
                  </Link>
                  <span aria-hidden="true" className="text-black/20">/</span>
                </>
              )}
              <span className="truncate font-semibold normal-case tracking-normal text-[#17152B]">
                {article.title}
              </span>
            </nav>

            {/* Kicker badges with Aurora Pulse Styling */}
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

            {/* Subtitle / Excerpt */}
            {article.excerpt && (
              <p className="text-[19px] sm:text-[21px] font-normal leading-relaxed text-[#777489] mb-6 max-w-[68ch]">
                {article.excerpt}
              </p>
            )}

            {/* Meta & Social Action Bar */}
            <div className="py-4 border-y border-black/8 mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-sm font-medium text-[#777489] space-y-1">
                <div className="text-[#17152B] font-bold text-base">
                  By{' '}
                  <Link
                    to={`/author/${authorSlug}`}
                    className="hover:text-[#F62970] hover:underline transition-colors"
                  >
                    {article.authorName}
                  </Link>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>
                    Published {formatEditorialDate(article.publishedAt || article.createdAt)}
                  </span>
                  {article.updatedAt && (
                    <>
                      <span aria-hidden="true" className="text-black/20">·</span>
                      <span>Updated {formatEditorialDate(article.updatedAt)}</span>
                    </>
                  )}
                  <span aria-hidden="true" className="text-black/20">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#17152B]">
                    <Clock className="w-3.5 h-3.5 text-[#F62970]" />
                    {article.readingTimeMinutes} min read
                  </span>
                  <span aria-hidden="true" className="text-black/20">·</span>
                  <span className="font-tabular font-semibold">
                    {article.viewsCount.toLocaleString()} reads
                  </span>
                </div>
              </div>

              {/* Action Buttons: Share, Bookmark, Copy */}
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
                  alt={article.featuredImageAlt || article.title}
                  aspectClass="aspect-[16/9]"
                  priority
                />
                {article.featuredImageAlt && (
                  <figcaption className="p-3 bg-white text-center italic text-xs text-[#777489]">
                    {article.featuredImageAlt}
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

              {/* Tags / Topics */}
              {article.tags && article.tags.length > 0 && (
                <div className="mt-12 pt-6 border-t border-black/8 flex flex-wrap items-center gap-2 text-xs font-bold text-[#777489]">
                  <span className="text-[#17152B] mr-1">Topics:</span>
                  {article.tags.map((t) => (
                    <Link
                      key={t.id}
                      to={`/search?tag=${encodeURIComponent(t.slug)}`}
                      className="px-3 py-1 rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] transition-colors"
                    >
                      #{t.name}
                    </Link>
                  ))}
                </div>
              )}

              {/* Reader Comments (moderated before appearing publicly) */}
              <ArticleComments
                postSlug={article.slug}
                postTitle={article.title}
                commentsEnabled={bootstrap?.settings?.commentsEnabled !== false}
              />

              {/* Previous / Next Story Navigation */}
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

          {/* Sticky Sidebar (30%) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-6">
            <AdSlot variant="sidebar-rect" />

            {/* Trending Desk Glass Card */}
            <div className="aurora-card p-6 shadow-md">
              <div className="flex items-center justify-between pb-3.5 border-b border-black/8 mb-3">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#F62970]">
                  <Flame className="w-4 h-4 text-[#FF9138]" />
                  <span>Trending Desk</span>
                </div>
                <Link
                  to="/trending"
                  className="text-xs font-bold uppercase tracking-wider text-[#777489] hover:text-[#F62970]"
                >
                  View All →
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

            <AdSlot variant="sidebar-tall" />
          </aside>
        </div>
      </div>

      {/* Related Articles Grid */}
      {related.length > 0 && (
        <section className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 mt-20 pt-12 border-t border-black/8">
          <div className="flex items-center justify-between mb-8">
            <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]">
              More from {article.category?.name || 'the Newsroom'}
            </h2>
            {article.category && (
              <Link
                to={`/category/${article.category.slug}`}
                className="text-xs font-bold uppercase tracking-wider text-[#F62970] hover:underline"
              >
                All {article.category.name} →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {related.map((item) => (
              <ArticleCard key={item.id} article={item} variant="standard" />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
