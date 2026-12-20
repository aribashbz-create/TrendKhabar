import { useEffect, useState } from 'react';
import { Newspaper } from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import { formatMetaDescription, formatMetaTitle, normalizeSingleSpaces } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData } from '../types/news.ts';

function parsePageFromSearch(search: string): number {
  const raw = new URLSearchParams(search).get('page');
  const num = Number(raw || '1');
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
}

export function LatestPage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const { search } = useRouter();
  const ssrData = useSsrData();
  const { getLatestArticles } = usePublicRuntime();
  const page = parsePageFromSearch(search);

  const ssrLatest =
    ssrData?.route.kind === 'latest' && ssrData.route.page === page
      ? ssrData.route.data
      : undefined;

  const [items, setItems] = useState<Article[]>(ssrLatest?.items ?? []);
  const [total, setTotal] = useState(ssrLatest?.total ?? 0);
  const [totalPages, setTotalPages] = useState(ssrLatest?.totalPages ?? 1);
  const [loading, setLoading] = useState(ssrLatest === undefined);

  useEffect(() => {
    if (!getLatestArticles) return;
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'latest' && ssrData.route.page === page;
    if (!hasMatchingSsr) setLoading(true);

    getLatestArticles({ page, limit: 24 })
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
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
  }, [page, getLatestArticles, ssrData]);

  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';
  const origin = getCanonicalOrigin(ssrData?.origin);
  const canonicalPath = page > 1 ? `/latest?page=${page}` : '/latest';
  const seoTitle = formatMetaTitle(
    page > 1 ? `Latest News Archive — Page ${page}` : 'Latest News & Dispatches',
    siteName,
    60,
  );
  const seoDesc = formatMetaDescription(
    `Browse all published news dispatches, investigations, and analysis chronologically on ${siteName}.`,
    '',
    160,
  );

  const schemaData = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: seoTitle,
      description: seoDesc,
      url: `${origin}${canonicalPath}`,
      isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: origin },
        { '@type': 'ListItem', position: 2, name: 'Latest News', item: `${origin}/latest` },
      ],
    },
  ];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={seoTitle}
        description={seoDesc}
        canonicalPath={canonicalPath}
        image={items[0]?.featuredImage}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        schemaData={schemaData}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
              <Newspaper className="w-3.5 h-3.5 text-[#FF9138]" />
              <span>Chronological Newsroom Index</span>
            </div>
            <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
              Latest <span className="aurora-text-gradient">Dispatches</span>
            </h1>
            <p className="mt-2.5 text-base sm:text-lg text-white/75 leading-relaxed max-w-2xl font-normal">
              Every verified article published by our newsroom, ordered chronologically from newest to oldest.
            </p>
          </div>

          <span className="font-tabular text-xs font-bold uppercase tracking-wider text-white/60 bg-white/10 px-4 py-2 rounded-full border border-white/15 shrink-0">
            {total} published {total === 1 ? 'article' : 'articles'}
          </span>
        </div>
      </section>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-10 space-y-10">
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
          </div>
        ) : items.length === 0 ? (
          <div className="aurora-card p-14 text-center">
            <p className="text-base text-[#777489] mb-6">
              No published dispatches are available in the archive yet.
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {items.map((article) => (
                <ArticleCard key={article.id} article={article} variant="standard" />
              ))}
            </div>

            <div className="pt-4">
              <AdSlot variant="leaderboard" />
            </div>

            <PaginationNav
              page={page}
              totalPages={totalPages}
              totalItems={total}
              buildHref={(p) => (p <= 1 ? '/latest' : `/latest?page=${p}`)}
            />
          </>
        )}
      </div>
    </div>
  );
}
