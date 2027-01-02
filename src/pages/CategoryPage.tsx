import { useEffect, useState, type CSSProperties } from 'react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { SidebarNewsletterBox } from '../components/SidebarNewsletterBox.tsx';
import { selectContextualCategoryDesks } from '../lib/internalLinking.ts';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { buildCategorySeo, buildNotFoundSeo } from '../lib/seo.ts';
import { toTitleCase } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData, Category } from '../types/news.ts';

function parsePageFromSearch(search: string): number {
  const raw = new URLSearchParams(search).get('page');
  const num = Number(raw || '1');
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
}

export function CategoryPage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const { search } = useRouter();
  const ssrData = useSsrData();
  const { getCategoryArticles } = usePublicRuntime();
  const page = parsePageFromSearch(search);

  const ssrCategory =
    ssrData?.route.kind === 'category' &&
    ssrData.route.slug === slug &&
    ssrData.route.page === page
      ? ssrData.route.data
      : undefined;

  const [category, setCategory] = useState<Category | null>(ssrCategory?.category ?? null);
  const [items, setItems] = useState<Article[]>(ssrCategory?.items ?? []);
  const [popular, setPopular] = useState<Article[]>(ssrCategory?.popular ?? []);
  const [totalPages, setTotalPages] = useState(ssrCategory?.totalPages ?? 1);
  const [total, setTotal] = useState(ssrCategory?.total ?? 0);
  const [loading, setLoading] = useState(ssrCategory === undefined);
  const [notFound, setNotFound] = useState(ssrCategory === null);

  useEffect(() => {
    if (!getCategoryArticles) return;
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'category' &&
      ssrData.route.slug === slug &&
      ssrData.route.page === page &&
      ssrData.route.data !== undefined;

    if (hasMatchingSsr && ssrCategory !== undefined) {
      if (ssrCategory === null) {
        setCategory(null);
        setItems([]);
        setPopular([]);
        setTotalPages(1);
        setTotal(0);
        setNotFound(true);
      } else {
        setCategory(ssrCategory.category);
        setItems(ssrCategory.items);
        setPopular(ssrCategory.popular);
        setTotalPages(ssrCategory.totalPages);
        setTotal(ssrCategory.total);
        setNotFound(false);
      }
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    setNotFound(false);

    getCategoryArticles({ slug, page, limit: 9 })
      .then((res) => {
        if (!active) return;
        if (!res) {
          setNotFound(true);
          return;
        }
        setCategory(res.category);
        setItems(res.items);
        setPopular(res.popular);
        setTotalPages(res.totalPages);
        setTotal(res.total);
      })
      .catch(() => {
        if (active && !hasMatchingSsr) setNotFound(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, page, getCategoryArticles, ssrData]);

  if (notFound) {
    const notFoundSeo = buildNotFoundSeo('category', slug, bootstrap?.settings, ssrData?.origin);
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-24 text-center">
        <SeoHead seo={notFoundSeo} />
        <h1 className="font-headline text-[36px] font-black text-[#17152B] mb-3">
          Section Not Found
        </h1>
        <p className="text-base text-[#777489] mb-6">
          The requested news category does not exist or has been relocated.
        </p>
        <Link
          to="/"
          className="aurora-cta-btn inline-block px-7 py-3.5 rounded-full text-xs font-bold uppercase tracking-wider"
        >
          Back to Front Page
        </Link>
      </div>
    );
  }

  const featured = page === 1 && items.length > 0 ? items[0] : null;
  const rest = featured ? items.slice(1) : items;
  const displayCategoryName = toTitleCase(category?.name || slug.replace(/-/g, ' '));
  const categorySeo = buildCategorySeo(
    {
      name: displayCategoryName,
      slug,
      description: category?.description || '',
    },
    {
      page,
      total: loading ? undefined : total,
      noIndex: !loading && total === 0,
      leadArticle: featured || items[0] || null,
      settings: bootstrap?.settings,
      origin: ssrData?.origin,
    },
  );

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead seo={categorySeo} />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
              Coverage Desk
            </div>
            <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
              {displayCategoryName}
            </h1>
            {category?.description && (
              <p className="mt-2.5 text-base sm:text-lg text-white/75 leading-relaxed max-w-2xl font-normal">
                {category.description}
              </p>
            )}
          </div>

          <span className="font-tabular text-xs font-bold uppercase tracking-wider text-white/60 bg-white/10 px-4 py-2 rounded-full border border-white/15 shrink-0">
            {total} published {total === 1 ? 'dispatch' : 'dispatches'}
          </span>
        </div>
      </section>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-10">
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 h-96 bg-black/5 rounded-3xl animate-pulse" />
            <div className="lg:col-span-4 h-96 bg-black/5 rounded-3xl animate-pulse" />
          </div>
        ) : items.length === 0 ? (
          <div className="aurora-card p-14 text-center">
            <p className="text-base text-[#777489] mb-6">
              No dispatches have been filed in this desk yet.
            </p>
            <Link
              to="/"
              className="aurora-cta-btn inline-block px-7 py-3 rounded-full text-xs font-bold uppercase tracking-wider"
            >
              Explore Front Page
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-8 space-y-10">
              {featured && <ArticleCard article={featured} variant="cover-overlay" />}

              {rest.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {rest.map((article, idx) => (
                    <ArticleCard key={article.id} article={article} variant="standard" index={idx} />
                  ))}
                </div>
              )}

              <div className="pt-4">
                <AdSlot variant="leaderboard" />
              </div>

              <PaginationNav
                page={page}
                totalPages={totalPages}
                buildHref={(p) => (p <= 1 ? `/category/${slug}` : `/category/${slug}?page=${p}`)}
              />
            </div>

            <aside className="lg:col-span-4 space-y-6">
              <div className="tk-widget-panel aurora-card p-6 shadow-md">
                <div className="flex items-center justify-between pb-3.5 border-b border-black/8 mb-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#F62970]">
                    Most Read in {category?.name || 'Section'}
                  </h2>
                </div>
                <div>
                  {popular.length === 0 ? (
                    <p className="py-4 text-xs text-[#777489]">
                      Popular stories for this desk will appear here as readership builds.
                    </p>
                  ) : (
                    popular.map((art, idx) => (
                      <ArticleCard key={art.id} article={art} variant="compact" index={idx} />
                    ))
                  )}
                </div>
              </div>

              <SidebarNewsletterBox source="homepage" settings={bootstrap?.settings} />

              <AdSlot variant="sidebar-tall" />
            </aside>
          </div>
        )}

        {(() => {
          const siblingDesks = selectContextualCategoryDesks(
            slug,
            (bootstrap?.categories || []).filter((c) => c.slug !== slug),
            [...items, ...popular],
            6,
          );
          if (siblingDesks.length === 0) return null;
          return (
            <section
              aria-labelledby="category-related-desks"
              className="mt-14 pt-10 border-t border-black/8"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
                <h2
                  id="category-related-desks"
                  className="font-headline text-xl sm:text-2xl font-extrabold text-[#17152B]"
                >
                  Related Coverage Desks on Trend Khabar
                </h2>
                <div className="flex items-center gap-4 text-xs font-bold uppercase tracking-wider">
                  <Link to="/latest" className="text-[#F62970] hover:underline">
                    Latest News Archive →
                  </Link>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {siblingDesks.map(({ category: desk, descriptiveAnchor, reason }, idx) => (
                  <Link
                    key={desk.slug}
                    to={`/category/${desk.slug}`}
                    style={{ '--tk-enter-delay': `${Math.min(idx, 6) * 55}ms` } as CSSProperties}
                    className="tk-card-enter tk-card-sheen aurora-card p-5 block group"
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#F62970]">
                      {desk.name}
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
      </div>
    </div>
  );
}
