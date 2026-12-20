import { useEffect, useState } from 'react';
import { Clock, Flame } from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { formatMetaTitle, normalizeSingleSpaces } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData } from '../types/news.ts';

type SortOption = 'newest' | 'most_viewed' | 'editors_choice';

function parseTrendingParams(search: string): { sort: SortOption; page: number } {
  const params = new URLSearchParams(search);
  const rawSort = params.get('sort');
  const sort: SortOption =
    rawSort === 'most_viewed' || rawSort === 'editors_choice' ? rawSort : 'newest';
  const rawPage = Number(params.get('page') || '1');
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  return { sort, page };
}

export function TrendingPage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const { search } = useRouter();
  const ssrData = useSsrData();
  const { getTrendingArticles } = usePublicRuntime();
  const { sort, page } = parseTrendingParams(search);

  const ssrTrending =
    ssrData?.route.kind === 'trending' &&
    ssrData.route.sort === sort &&
    ssrData.route.page === page
      ? ssrData.route.data
      : undefined;

  const [items, setItems] = useState<Article[]>(ssrTrending?.items ?? []);
  const [total, setTotal] = useState(ssrTrending?.total ?? 0);
  const [totalPages, setTotalPages] = useState(ssrTrending?.totalPages ?? 1);
  const [loading, setLoading] = useState(ssrTrending === undefined);
  const [showCountdown, setShowCountdown] = useState(true);

  useEffect(() => {
    if (!getTrendingArticles) return;
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'trending' &&
      ssrData.route.sort === sort &&
      ssrData.route.page === page;

    if (!hasMatchingSsr) {
      setLoading(true);
    }
    getTrendingArticles({ sort, page, limit: 10 })
      .then((res) => {
        if (active) {
          setItems(res.items);
          setTotal(res.total);
          setTotalPages(res.totalPages);
        }
      })
      .catch(() => {
        if (active && !hasMatchingSsr) {
          setItems([]);
          setTotal(0);
          setTotalPages(1);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sort, page, getTrendingArticles, ssrData]);

  const leadStory = page === 1 && items.length > 0 ? items[0] : null;
  const gridStories = leadStory ? items.slice(1) : items;
  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';

  const buildHref = (targetPage: number, targetSort: SortOption = sort) => {
    const qs = new URLSearchParams();
    if (targetSort !== 'newest') qs.set('sort', targetSort);
    if (targetPage > 1) qs.set('page', String(targetPage));
    const qStr = qs.toString();
    return `/trending${qStr ? `?${qStr}` : ''}`;
  };

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={formatMetaTitle(page > 1 ? `Trending News — Page ${page}` : 'Trending News', siteName, 60)}
        description="Active trending investigations and high-impact dispatches curated for a rolling 10-day editorial window."
        canonicalPath={page > 1 ? `/trending?page=${page}` : '/trending'}
        image={leadStory?.featuredImage}
        siteName={siteName}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-16 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F62970]/20 border border-[#F62970]/40 text-[#F62970] text-xs font-bold uppercase tracking-wider mb-3">
              <Flame className="w-3.5 h-3.5 text-[#FF9138]" />
              <span>Rolling 10-Day Editorial Cycle</span>
            </div>
            <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
              Trending <span className="aurora-text-gradient">Atelier</span>
            </h1>
            <p className="mt-2.5 text-[17px] text-white/75 leading-relaxed max-w-2xl font-normal">
              Every story below holds active Trending momentum for ten days from editorial activation, before transitioning into its permanent desk archive.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center glass-panel-dark p-1 rounded-full">
              {(
                [
                  { id: 'newest', label: 'Newest' },
                  { id: 'most_viewed', label: 'Most Viewed' },
                  { id: 'editors_choice', label: "Editor's Choice" },
                ] as const
              ).map((opt) => (
                <Link
                  key={opt.id}
                  to={buildHref(1, opt.id)}
                  className={`px-4 py-2 rounded-full text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
                    sort === opt.id
                      ? 'aurora-cta-btn text-white shadow-sm'
                      : 'text-white/70 hover:text-white'
                  }`}
                >
                  {opt.label}
                </Link>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowCountdown((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold uppercase tracking-wider rounded-full glass-pill-dark text-white hover:bg-white/15 cursor-pointer transition-colors"
            >
              <Clock className="w-3.5 h-3.5 text-[#F62970]" />
              <span>{showCountdown ? 'Hide Window' : 'Show Window'}</span>
            </button>
          </div>
        </div>
      </section>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-10">
        {loading ? (
          <div className="space-y-8">
            <div className="aspect-[16/7] bg-black/5 rounded-3xl animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="h-64 bg-black/5 rounded-2xl animate-pulse" />
              <div className="h-64 bg-black/5 rounded-2xl animate-pulse" />
              <div className="h-64 bg-black/5 rounded-2xl animate-pulse" />
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="aurora-card p-14 text-center">
            <h2 className="font-headline text-2xl font-bold text-[#17152B] mb-2">
              No Active Trending Stories
            </h2>
            <p className="text-sm text-[#777489] mb-6 max-w-lg mx-auto">
              All previous trending dispatches have completed their 10-day window and remain archived in their respective desks.
            </p>
            <Link
              to="/"
              className="aurora-cta-btn inline-block px-7 py-3 rounded-full text-xs font-bold uppercase tracking-wider"
            >
              Return to Front Page
            </Link>
          </div>
        ) : (
          <>
            {leadStory && (
              <div className="mb-12">
                <ArticleCard
                  article={leadStory}
                  variant="cover-overlay"
                  showTrendingCountdown={showCountdown}
                />
              </div>
            )}

            <div className="my-10">
              <AdSlot variant="leaderboard" />
            </div>

            {gridStories.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2">
                {gridStories.map((article) => (
                  <ArticleCard
                    key={article.id}
                    article={article}
                    variant="standard"
                    showTrendingCountdown={showCountdown}
                  />
                ))}
              </div>
            )}

            <div className="mt-6">
              <PaginationNav
                page={page}
                totalPages={totalPages}
                totalItems={total}
                buildHref={(p) => buildHref(p)}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
