import { useEffect, useState } from 'react';
import { UserCheck } from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { PaginationNav } from '../components/PaginationNav.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import {
  formatMetaDescription,
  formatMetaTitle,
  normalizeSingleSpaces,
  resolvePublicAuthor,
} from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { Article, BootstrapData } from '../types/news.ts';

function parsePageFromSearch(search: string): number {
  const raw = new URLSearchParams(search).get('page');
  const num = Number(raw || '1');
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
}

export function AuthorPage({
  slug,
  bootstrap,
}: {
  slug: string;
  bootstrap: BootstrapData | null;
}) {
  const { search } = useRouter();
  const ssrData = useSsrData();
  const { getAuthorArticles } = usePublicRuntime();
  const page = parsePageFromSearch(search);

  const ssrAuthor =
    ssrData?.route.kind === 'author' &&
    ssrData.route.slug === slug &&
    ssrData.route.page === page
      ? ssrData.route.data
      : undefined;

  const [authorName, setAuthorName] = useState(ssrAuthor?.authorName ?? '');
  const [authorBio, setAuthorBio] = useState(ssrAuthor?.authorBio ?? '');
  const [authorPhoto, setAuthorPhoto] = useState(ssrAuthor?.authorPhoto ?? '');
  const [items, setItems] = useState<Article[]>(ssrAuthor?.items ?? []);
  const [totalPages, setTotalPages] = useState(ssrAuthor?.totalPages ?? 1);
  const [total, setTotal] = useState(ssrAuthor?.total ?? 0);
  const [loading, setLoading] = useState(ssrAuthor === undefined);
  const [notFound, setNotFound] = useState(ssrAuthor === null);

  useEffect(() => {
    if (!getAuthorArticles) return;
    let active = true;
    const hasMatchingSsr =
      ssrData?.route.kind === 'author' &&
      ssrData.route.slug === slug &&
      ssrData.route.page === page &&
      ssrData.route.data !== undefined;

    if (!hasMatchingSsr) {
      setLoading(true);
      setNotFound(false);
    }

    getAuthorArticles({ slug, page, limit: 9 })
      .then((res) => {
        if (!active) return;
        if (!res) {
          setNotFound(true);
          return;
        }
        setAuthorName(res.authorName);
        setAuthorBio(res.authorBio || '');
        setAuthorPhoto(res.authorPhoto || '');
        setItems(res.items);
        setTotalPages(res.totalPages);
        setTotal(res.total);
      })
      .catch(() => {
        if (active && !hasMatchingSsr) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, page, getAuthorArticles, ssrData]);

  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';
  const origin = getCanonicalOrigin(ssrData?.origin);
  const canonicalPath = page > 1 ? `/author/${slug}?page=${page}` : `/author/${slug}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const resolvedAuthor = resolvePublicAuthor({
    authorName: authorName || items[0]?.authorName || slug.replace(/-/g, ' '),
    authorBio: authorBio || items[0]?.authorBio,
    authorPhoto: authorPhoto || items[0]?.authorPhoto,
    categoryName: items[0]?.category?.name,
    settings: bootstrap?.settings,
  });
  const displayAuthor = resolvedAuthor.name;
  const displayBio = resolvedAuthor.bio;
  const displayPhoto = resolvedAuthor.photo;
  const resolvedPhotoUrl = displayPhoto.startsWith('http') ? displayPhoto : `${origin}${displayPhoto}`;

  if (notFound) {
    return (
      <div className="max-w-[1400px] mx-auto px-4 py-24 text-center">
        <SeoHead
          title={formatMetaTitle('Author Archive Not Found', siteName)}
          description={`No published articles were found for this author archive on ${siteName}.`}
          canonicalPath={`/author/${slug}`}
          noIndex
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
        url: `${origin}/author/${slug}`,
        description: displayBio,
        image: resolvedPhotoUrl,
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
        { '@type': 'ListItem', position: 2, name: displayAuthor, item: `${origin}/author/${slug}` },
      ],
    },
  ];

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] pb-20">
      <SeoHead
        title={formatMetaTitle(`Articles by ${displayAuthor}`, siteName, 60)}
        description={formatMetaDescription(
          displayBio,
          `Published articles and investigations attributed to ${displayAuthor} at ${siteName}.`,
          160,
        )}
        canonicalPath={canonicalPath}
        image={displayPhoto}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        author={displayAuthor}
        schemaData={authorSchema}
      />

      <section className="aurora-hero-backdrop text-white pt-12 pb-14 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[1400px] mx-auto relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
            <img
              src={displayPhoto}
              alt={displayAuthor}
              width={84}
              height={84}
              loading="eager"
              decoding="async"
              className="w-20 h-20 sm:w-[84px] sm:h-[84px] rounded-full object-cover border-2 border-white/25 shadow-lg shrink-0"
            />
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-3 backdrop-blur-md border border-white/15">
                <UserCheck className="w-3.5 h-3.5 text-[#FF9138]" />
                <span>Author Archive</span>
              </div>
              <h1 className="font-headline text-[36px] sm:text-[48px] font-black leading-[1.08] tracking-[-0.03em] text-white">
                {displayAuthor}
              </h1>
              <p className="mt-2.5 text-base sm:text-lg text-white/75 leading-relaxed max-w-2xl font-normal">
                {displayBio}{' '}
                <Link to="/editorial-policy" className="text-[#FF9138] hover:underline font-semibold">
                  Editorial Policy &amp; Verification Standards
                </Link>
                .
              </p>
            </div>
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

            <PaginationNav
              page={page}
              totalPages={totalPages}
              buildHref={(p) => (p <= 1 ? `/author/${slug}` : `/author/${slug}?page=${p}`)}
            />
          </>
        )}
      </div>
    </div>
  );
}
