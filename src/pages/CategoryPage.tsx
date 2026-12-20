import { useEffect, useState } from 'react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import { formatMetaDescription, formatMetaTitle, normalizeSingleSpaces } from '../lib/sharedUtils.ts';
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

    if (!hasMatchingSsr) {
      setLoading(true);
      setNotFound(false);
    }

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

  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';

  if (notFound) {
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-24 text-center">
        <SeoHead
          title={formatMetaTitle('Section Not Found', siteName)}
          description="The requested news category does not exist or has been relocated."
          canonicalPath={`/category/${slug}`}
          noIndex
          siteName={siteName}
        />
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
  const origin = getCanonicalOrigin(ssrData?.origin);
  const canonicalPath = page > 1 ? `/category/${slug}?page=${page}` : `/category/${slug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const catDisplayName = category?.name || slug;
  const seoTitle = formatMetaTitle(
    page > 1 ? `${catDisplayName} News — Page ${page}` : `${catDisplayName} News`,
    siteName,
    60,
  );
  const seoDesc = formatMetaDescription(
    category?.description,
    `Latest reporting, features, and analysis from the ${catDisplayName} desk at ${siteName}.`,
    160,
  );

  const categorySchema = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: seoTitle,
      description: seoDesc,
      url: canonicalUrl,
      isPartOf: {
        '@type': 'WebSite',
        name: siteName,
        url: origin,
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: origin },
        { '@type': 'ListItem', position: 2, name: catDisplayName, item: `${origin}/category/${slug}` },
      ],
    },
  ];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={seoTitle}
        description={seoDesc}
        canonicalPath={canonicalPath}
        image={featured?.featuredImage}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        schemaData={categorySchema}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
              Coverage Desk
            </div>
            <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
              {category?.name || slug}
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
                  {rest.map((article) => (
                    <ArticleCard key={article.id} article={article} variant="standard" />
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
              <div className="aurora-card p-6 shadow-md">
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

              <AdSlot variant="sidebar-tall" />
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
