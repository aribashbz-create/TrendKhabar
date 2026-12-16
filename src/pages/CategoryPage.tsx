import { useEffect, useState } from 'react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import { getCategoryArticles } from '../lib/newsStore.ts';
import { Link } from '../lib/router.tsx';
import type { Article, BootstrapData, Category } from '../types/news.ts';

export function CategoryPage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<Category | null>(null);
  const [items, setItems] = useState<Article[]>([]);
  const [popular, setPopular] = useState<Article[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [slug]);

  useEffect(() => {
    let active = true;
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
        if (active) setNotFound(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, page]);

  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';

  if (notFound) {
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-24 text-center">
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
  const origin = getCanonicalOrigin();
  const canonicalPath = `/category/${slug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const catDisplayName = category?.name || slug;
  const categorySchema = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${catDisplayName} News — ${siteName}`,
      description:
        category?.description ||
        `Latest reporting, features, and analysis from the ${catDisplayName} desk.`,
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
        { '@type': 'ListItem', position: 2, name: catDisplayName, item: canonicalUrl },
      ],
    },
  ];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={`${catDisplayName} News — ${siteName}`}
        description={
          category?.description ||
          `Latest reporting, features, and analysis from the ${catDisplayName} desk.`
        }
        canonicalPath={canonicalPath}
        image={featured?.featuredImage}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        schemaData={categorySchema}
      />

      {/* Aurora Category Hero Banner */}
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

      {/* Category Feed Content */}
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

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="pt-8 border-t border-black/8 flex flex-wrap items-center justify-between gap-4">
                  <span className="text-sm font-medium text-[#777489]">
                    Page <strong className="text-[#17152B]">{page}</strong> of{' '}
                    <strong className="text-[#17152B]">{totalPages}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] disabled:opacity-40 cursor-pointer shadow-xs"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] disabled:opacity-40 cursor-pointer shadow-xs"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Sidebar */}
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
