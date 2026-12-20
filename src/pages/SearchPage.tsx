import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { useRouter } from '../lib/router.tsx';
import { formatMetaTitle, normalizeSingleSpaces } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData, Tag } from '../types/news.ts';

export function SearchPage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const { search, navigate } = useRouter();
  const ssrData = useSsrData();
  const { searchPublicArticles, getPublicTags } = usePublicRuntime();
  const params = new URLSearchParams(search);
  const initialQ = params.get('q') || '';
  const initialCat = params.get('category') || '';
  const initialTag = params.get('tag') || '';
  const rawPage = Number(params.get('page') || '1');
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const ssrSearch =
    ssrData?.route.kind === 'search' &&
    ssrData.route.q === initialQ &&
    ssrData.route.categorySlug === initialCat &&
    ssrData.route.tagSlug === initialTag &&
    ssrData.route.page === page
      ? ssrData.route
      : undefined;

  const [queryInput, setQueryInput] = useState(initialQ);
  const [selectedCat, setSelectedCat] = useState(initialCat);
  const [selectedTag, setSelectedTag] = useState(initialTag);
  const [items, setItems] = useState<Article[]>(ssrSearch?.data.items ?? []);
  const [total, setTotal] = useState(ssrSearch?.data.total ?? 0);
  const [totalPages, setTotalPages] = useState(ssrSearch?.data.totalPages ?? 1);
  const [tags, setTags] = useState<Tag[]>(ssrSearch?.tags ?? []);
  const [loading, setLoading] = useState(ssrSearch === undefined);

  useEffect(() => {
    setQueryInput(initialQ);
    setSelectedCat(initialCat);
    setSelectedTag(initialTag);
  }, [initialQ, initialCat, initialTag]);

  useEffect(() => {
    if (!getPublicTags) return;
    void getPublicTags()
      .then((res) => setTags(res))
      .catch(() => {});
  }, [getPublicTags]);

  useEffect(() => {
    if (!searchPublicArticles) return;
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'search' &&
      ssrData.route.q === initialQ &&
      ssrData.route.categorySlug === initialCat &&
      ssrData.route.tagSlug === initialTag &&
      ssrData.route.page === page;

    if (!hasMatchingSsr) setLoading(true);
    searchPublicArticles({
      q: initialQ,
      categorySlug: initialCat,
      tagSlug: initialTag,
      page,
      limit: 10,
    })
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
  }, [initialQ, initialCat, initialTag, page, searchPublicArticles, ssrData]);

  const buildSearchHref = (nextQ: string, nextCat: string, nextTag: string, nextPage = 1) => {
    const qs = new URLSearchParams();
    if (nextQ.trim()) qs.set('q', nextQ.trim());
    if (nextCat) qs.set('category', nextCat);
    if (nextTag) qs.set('tag', nextTag);
    if (nextPage > 1) qs.set('page', String(nextPage));
    return `/search${qs.toString() ? `?${qs.toString()}` : ''}`;
  };

  const applySearch = (nextQ: string, nextCat: string, nextTag: string) => {
    navigate(buildSearchHref(nextQ, nextCat, nextTag, 1));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    applySearch(queryInput, selectedCat, selectedTag);
  };

  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';
  const categories = bootstrap?.categories || [];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={formatMetaTitle(
          initialQ
            ? `Search Archive: ${initialQ}`
            : initialTag
              ? `Topic: #${initialTag.replace(/-/g, ' ')}`
              : 'Search Archive',
          siteName,
          60,
        )}
        description="Search articles, investigations, topics, categories, and tags across Trend Khabar."
        canonicalPath="/search"
        noIndex
        siteName={siteName}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1100px] mx-auto relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
            Editorial Archive
          </div>
          <h1 className="font-headline text-[36px] sm:text-[44px] font-black leading-[1.08] tracking-[-0.03em] text-white mb-6">
            Search <span className="aurora-text-gradient">Archive</span>
          </h1>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6 relative">
              <Search className="w-5 h-5 text-[#F62970] absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Keywords, headlines, topics, or journalists..."
                className="w-full bg-white/10 border border-white/20 rounded-full pl-12 pr-4 py-3 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
              />
            </div>

            <div className="md:col-span-4">
              <select
                value={selectedCat}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setSelectedCat(nextCat);
                  applySearch(queryInput, nextCat, selectedTag);
                }}
                className="w-full bg-[#1A1238] border border-white/20 rounded-full px-4 py-3 text-sm text-white focus:outline-none focus:border-[#F62970]"
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full py-3 px-4 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer"
              >
                Search
              </button>
            </div>
          </form>

          {tags.length > 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-white/70 mr-1">Trending Topics:</span>
              {tags.slice(0, 8).map((t) => {
                const active = selectedTag === t.slug;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      const next = active ? '' : t.slug;
                      setSelectedTag(next);
                      applySearch(queryInput, selectedCat, next);
                    }}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'aurora-cta-btn text-white'
                        : 'bg-white/10 text-white/80 border border-white/15 hover:bg-white/20 hover:text-white'
                    }`}
                  >
                    #{t.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-10 pt-10">
        <div className="flex items-center justify-between pb-4 border-b border-black/8 mb-6">
          <span className="text-sm font-medium text-[#777489]">
            Showing <strong className="text-[#17152B]">{items.length}</strong> of{' '}
            <strong className="text-[#17152B]">{total}</strong> articles
          </span>
          {(initialQ || initialCat || initialTag) && (
            <button
              type="button"
              onClick={() => {
                setQueryInput('');
                setSelectedCat('');
                setSelectedTag('');
                applySearch('', '', '');
              }}
              className="text-xs font-bold uppercase tracking-wider text-[#F62970] hover:underline cursor-pointer"
            >
              Clear Filters
            </button>
          )}
        </div>

        {loading ? (
          <div className="space-y-4">
            <div className="h-32 bg-black/5 rounded-2xl animate-pulse" />
            <div className="h-32 bg-black/5 rounded-2xl animate-pulse" />
          </div>
        ) : items.length === 0 ? (
          <div className="aurora-card p-14 text-center">
            <h2 className="font-headline text-2xl font-bold text-[#17152B] mb-2">
              No Articles Found
            </h2>
            <p className="text-sm text-[#777489] mb-6">
              Try adjusting your search terms or clearing the selected category filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setQueryInput('');
                setSelectedCat('');
                setSelectedTag('');
                applySearch('', '', '');
              }}
              className="aurora-cta-btn px-6 py-2.5 rounded-full text-xs font-bold uppercase tracking-wider cursor-pointer"
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((art) => (
              <ArticleCard key={art.id} article={art} variant="horizontal" />
            ))}
          </div>
        )}

        <div className="mt-6">
          <PaginationNav
            page={page}
            totalPages={totalPages}
            buildHref={(p) => buildSearchHref(initialQ, initialCat, initialTag, p)}
          />
        </div>
      </div>
    </div>
  );
}
