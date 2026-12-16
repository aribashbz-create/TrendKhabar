import { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { getAuthorArticles } from '../lib/newsStore.ts';
import { Link } from '../lib/router.tsx';
import type { Article, BootstrapData } from '../types/news.ts';

export function AuthorPage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const [page, setPage] = useState(1);
  const [authorName, setAuthorName] = useState('');
  const [items, setItems] = useState<Article[]>([]);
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
    getAuthorArticles({ slug, page, limit: 9 })
      .then((res) => {
        if (!active) return;
        if (!res) {
          setNotFound(true);
          return;
        }
        setAuthorName(res.authorName);
        setItems(res.items);
        setTotalPages(res.totalPages);
        setTotal(res.total);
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
  }, [slug, page]);

  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const canonicalPath = `/author/${slug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const displayAuthor = authorName || slug.replace(/-/g, ' ');

  if (notFound) {
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-24 text-center">
        <SeoHead
          title={`Author Not Found — ${siteName}`}
          description={`Journalist archive on ${siteName}.`}
          canonicalPath={canonicalPath}
          siteName={siteName}
          twitterSite={bootstrap?.settings?.twitterHandle}
        />
        <h1 className="font-headline text-[36px] font-black text-[#17152B] mb-3">
          Author Archive Not Found
        </h1>
        <p className="text-base text-[#777489] mb-6">
          No published dispatches match this correspondent archive yet.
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

  const authorSchema = [
    {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: canonicalUrl,
      mainEntity: {
        '@type': 'Person',
        name: displayAuthor,
        url: canonicalUrl,
        worksFor: {
          '@type': 'NewsMediaOrganization',
          name: siteName,
          url: origin,
        },
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: origin },
        { '@type': 'ListItem', position: 2, name: displayAuthor, item: canonicalUrl },
      ],
    },
  ];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={`${displayAuthor} — Journalist Archive — ${siteName}`}
        description={`Read published articles and investigative reporting by ${displayAuthor} at ${siteName}.`}
        canonicalPath={canonicalPath}
        image={items[0]?.featuredImage}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        author={displayAuthor}
        schemaData={authorSchema}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
              <UserCheck className="w-3.5 h-3.5 text-[#FF9138]" />
              <span>Newsroom Correspondent</span>
            </div>
            <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
              {displayAuthor}
            </h1>
            <p className="mt-2.5 text-base sm:text-lg text-white/75 leading-relaxed max-w-2xl font-normal">
              Published dispatches, investigations, and editorial reporting filed for {siteName}. All work adheres to our{' '}
              <Link to="/editorial-policy" className="text-[#FF9138] hover:underline font-semibold">
                Editorial Policy &amp; Verification Standards
              </Link>
              .
            </p>
          </div>

          <span className="font-tabular text-xs font-bold uppercase tracking-wider text-white/60 bg-white/10 px-4 py-2 rounded-full border border-white/15 shrink-0">
            {total} published {total === 1 ? 'dispatch' : 'dispatches'}
          </span>
        </div>
      </section>

      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-10 space-y-10">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
            <div className="h-72 bg-black/5 rounded-3xl animate-pulse" />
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
          </>
        )}
      </div>
    </div>
  );
}
