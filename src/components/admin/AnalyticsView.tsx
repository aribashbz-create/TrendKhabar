import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSearch,
  Globe,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { validateArticleForPublishing } from '../../lib/articleSeoValidation.ts';
import {
  checkCanonicalArticleAvailability,
  type ArticleAvailabilityResult,
} from '../../lib/articleAvailability.ts';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase.ts';
import { PRODUCTION_CANONICAL_ORIGIN } from '../../lib/seo.ts';
import type {
  Article,
  ArticleInspectionItem,
  ArticleSeoStatusLabel,
  SeoDashboardReport,
} from '../../types/news.ts';

interface AnalyticsViewProps {
  articles: Article[];
  seoReport?: SeoDashboardReport | null;
  onSyncGoogleSeo?: () => Promise<void>;
  onRunHealthCheck?: () => Promise<void>;
  onRetryPendingTasks?: () => Promise<void>;
  seoBusyAction?: string;
}

interface ArticleViewRow {
  id: string;
  title: string;
  viewsCount: number;
}

const NEWS_SITEMAP_WINDOW_MS = 48 * 60 * 60 * 1000;

function normalizeViewCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return 0;
}

function sortRows(rows: ArticleViewRow[]): ArticleViewRow[] {
  return [...rows].sort((a, b) => {
    if (b.viewsCount !== a.viewsCount) return b.viewsCount - a.viewsCount;
    return a.title.localeCompare(b.title);
  });
}

function formatDateTime(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'Never recorded';
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function resolveArticleDisplayStatus(
  _article: Article,
  inspection: ArticleInspectionItem | undefined,
): ArticleSeoStatusLabel {
  if (inspection?.displayStatus && inspection.displayStatus !== 'Sitemap Included') {
    return inspection.displayStatus;
  }
  if (inspection) {
    if (inspection.status === 'indexed') return 'Indexed';
    if (inspection.status === 'discovered-not-indexed') return 'Google Discovered';
    if (inspection.status === 'crawled-not-indexed') return 'Not Indexed';
    if (inspection.status === 'errors') {
      const text = `${inspection.issueSummary || ''} ${inspection.coverageState || ''}`.toLowerCase();
      if (/robots|fetch|redirect|server|5xx|4xx|crawl/.test(text)) {
        return 'Crawling Issue';
      }
      return 'Technical SEO Issue';
    }
    return 'Not Yet Verified';
  }
  return 'Not Yet Verified';
}

function availabilityBadgeStyle(result?: ArticleAvailabilityResult): string {
  if (result?.state === 'available') {
    return 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]';
  }
  if (result?.state === 'critical') {
    return 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]';
  }
  return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
}

function statusBadgeStyle(label: ArticleSeoStatusLabel): string {
  switch (label) {
    case 'Indexed':
      return 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]';
    case 'Google Discovered':
      return 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]';
    case 'Sitemap Included':
    case 'Published':
      return 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]';
    case 'Not Indexed':
      return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
    case 'Crawling Issue':
    case 'Technical SEO Issue':
      return 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]';
    default:
      return 'bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]';
  }
}

export function AnalyticsView({
  articles,
  seoReport,
  onSyncGoogleSeo,
  onRunHealthCheck,
  onRetryPendingTasks,
  seoBusyAction = '',
}: AnalyticsViewProps) {
  const [liveRows, setLiveRows] = useState<ArticleViewRow[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [seoSearch, setSeoSearch] = useState('');
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [nowMs] = useState(() => Date.now());
  const [availabilityBySlug, setAvailabilityBySlug] = useState<
    Record<string, ArticleAvailabilityResult>
  >({});
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [availabilityProgress, setAvailabilityProgress] = useState<{ completed: number; total: number } | null>(null);

  useEffect(() => {
    const postsRef = collection(db, 'posts');
    const publishedQuery = query(
      postsRef,
      where('status', '==', 'published'),
      limit(500),
    );

    const unsubscribe = onSnapshot(
      publishedQuery,
      (snapshot) => {
        const nextRows: ArticleViewRow[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data() as {
            title?: unknown;
            viewsCount?: unknown;
          };
          const title =
            typeof data.title === 'string' && data.title.trim()
              ? data.title.trim()
              : docSnap.id;
          return {
            id: docSnap.id,
            title,
            viewsCount: normalizeViewCount(data.viewsCount),
          };
        });
        setLiveRows(sortRows(nextRows));
        setLoadError('');
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'posts');
        } catch (wrapped) {
          setLoadError(
            wrapped instanceof Error
              ? wrapped.message
              : 'Unable to load article view counts.',
          );
        }
      },
    );

    return () => {
      unsubscribe();
    };
  }, []);

  const fallbackRows = useMemo<ArticleViewRow[]>(() => {
    const published = articles.filter((a) => a.status === 'published');
    return sortRows(
      published.map((a) => ({
        id: a.id,
        title: a.title,
        viewsCount: normalizeViewCount(a.viewsCount),
      })),
    );
  }, [articles]);

  const rows = useMemo<ArticleViewRow[]>(() => {
    if (!liveRows) return fallbackRows;
    const byId = new Map<string, ArticleViewRow>();
    for (const row of fallbackRows) {
      byId.set(row.id.toLowerCase(), row);
    }
    for (const live of liveRows) {
      const key = live.id.toLowerCase();
      const existing = byId.get(key);
      if (existing) {
        byId.set(key, {
          id: existing.id,
          title: existing.title || live.title,
          viewsCount: Math.max(existing.viewsCount, live.viewsCount),
        });
      } else {
        byId.set(key, live);
      }
    }
    return sortRows(Array.from(byId.values()));
  }, [liveRows, fallbackRows]);
  const publishedArticles = useMemo(
    () =>
      articles
        .filter((a) => a.status === 'published')
        .sort((a, b) => (b.publishedAtMs || 0) - (a.publishedAtMs || 0)),
    [articles],
  );
  const totalArticles = Math.max(rows.length, publishedArticles.length);

  const inspectionBySlug = useMemo(() => {
    const map = new Map<string, ArticleInspectionItem>();
    for (const item of seoReport?.indexing?.items || []) {
      map.set(item.slug, item);
    }
    return map;
  }, [seoReport]);

  const searchPageBySlug = useMemo(() => {
    const map = new Map<string, { clicks: number; impressions: number; position: number }>();
    for (const row of seoReport?.search?.topPages || []) {
      const m = row.page.match(/\/post\/([^/?#]+)/i);
      if (m?.[1]) {
        map.set(decodeURIComponent(m[1]).toLowerCase(), {
          clicks: row.clicks,
          impressions: row.impressions,
          position: row.position,
        });
      }
    }
    return map;
  }, [seoReport]);

  const articleSeoStatuses = useMemo(() => {
    return publishedArticles.map((art) => {
      const slug = art.slug.toLowerCase();
      const inspection = inspectionBySlug.get(art.slug) || inspectionBySlug.get(slug);
      const pubMs =
        art.publishedAtMs > 0
          ? art.publishedAtMs
          : Date.parse(art.publishedAt || art.createdAt || '') || 0;
      const inNewsWindow = pubMs > 0 && nowMs - pubMs <= NEWS_SITEMAP_WINDOW_MS && pubMs <= nowMs;
      const inMainSitemap = inspection?.inMainSitemap ?? true;
      const inNewsSitemap = inspection?.inNewsSitemap ?? inNewsWindow;
      const displayStatus = resolveArticleDisplayStatus(art, inspection);
      const isVerifiedIndexed =
        inspection?.status === 'indexed' || displayStatus === 'Indexed';
      const searchPerf = searchPageBySlug.get(slug);

      return {
        article: art,
        canonicalUrl: `${PRODUCTION_CANONICAL_ORIGIN}/post/${encodeURIComponent(art.slug)}`,
        inspection,
        inMainSitemap,
        inNewsSitemap,
        displayStatus,
        availability: availabilityBySlug[slug],
        isVerifiedIndexed,
        searchPerf,
      };
    });
  }, [publishedArticles, inspectionBySlug, searchPageBySlug, nowMs, availabilityBySlug]);

  const checkPublishedArticleAvailability = async () => {
    if (availabilityBusy || articleSeoStatuses.length === 0) return;
    setAvailabilityBusy(true);
    setAvailabilityProgress({ completed: 0, total: articleSeoStatuses.length });
    let nextIndex = 0;
    let completed = 0;
    const workers = Array.from(
      { length: Math.min(4, articleSeoStatuses.length) },
      async () => {
        while (nextIndex < articleSeoStatuses.length) {
          const item = articleSeoStatuses[nextIndex++];
          const result = await checkCanonicalArticleAvailability(
            item.canonicalUrl,
            item.article.title,
          );
          setAvailabilityBySlug((current) => ({
            ...current,
            [item.article.slug.toLowerCase()]: result,
          }));
          completed += 1;
          setAvailabilityProgress({ completed, total: articleSeoStatuses.length });
        }
      },
    );
    try {
      await Promise.all(workers);
    } finally {
      setAvailabilityBusy(false);
      setAvailabilityProgress(null);
    }
  };

  const sitemapIncludedCount =
    seoReport?.workflow?.sitemapHealth?.mainSitemapUrlCount ??
    articleSeoStatuses.filter((item) => item.inMainSitemap).length;

  const verifiedIndexedCount = articleSeoStatuses.filter((item) => item.isVerifiedIndexed).length;
  const notIndexedOrUnknownCount = Math.max(0, publishedArticles.length - verifiedIndexedCount);

  const filteredSeoArticles = useMemo(() => {
    const q = seoSearch.trim().toLowerCase();
    if (!q) return articleSeoStatuses;
    return articleSeoStatuses.filter(
      (item) =>
        item.article.title.toLowerCase().includes(q) ||
        item.article.slug.toLowerCase().includes(q) ||
        item.displayStatus.toLowerCase().includes(q),
    );
  }, [articleSeoStatuses, seoSearch]);

  const selectedArticleStatus = useMemo(() => {
    if (!articleSeoStatuses.length) return null;
    if (selectedSlug) {
      const found = articleSeoStatuses.find((item) => item.article.slug === selectedSlug);
      if (found) return found;
    }
    return articleSeoStatuses[0];
  }, [articleSeoStatuses, selectedSlug]);

  const selectedArticleValidation = useMemo(() => {
    if (!selectedArticleStatus) return null;
    const art = selectedArticleStatus.article;
    return validateArticleForPublishing(
      {
        id: art.id,
        title: art.title,
        slug: art.slug,
        excerpt: art.excerpt,
        content: art.content,
        featuredImage: art.featuredImage,
        featuredImageAlt: art.featuredImageAlt,
        categorySlug: art.categorySlug,
        categoryName: art.categoryName || art.category?.name || '',
        authorName: art.authorName,
        authorBio: art.authorBio,
        seoTitle: art.seoTitle,
        seoDescription: art.seoDescription,
        status: art.status,
        publishedAt: art.publishedAt,
        publishedAtMs: art.publishedAtMs,
        updatedAt: art.updatedAt,
        createdAt: art.createdAt,
        tags: art.tags,
      },
      {
        existingArticles: publishedArticles.map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          status: p.status,
        })),
      },
    );
  }, [selectedArticleStatus, publishedArticles]);

  const workflow = seoReport?.workflow;
  const activeAlerts = (workflow?.alerts || []).filter((a) => !a.resolved);
  const technicalIssues = workflow?.technicalIssues || [];
  const retryQueue = workflow?.retryQueue || [];
  const recentEvents = workflow?.recentEvents || [];
  const sitemapHealth = workflow?.sitemapHealth;
  const lastGscSyncMs = workflow?.lastGscSyncMs || seoReport?.syncedAtMs || 0;

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="pb-3 border-b border-[#E5E5EA] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#1D1D1F]">
            Analytics &amp; SEO
          </h2>
          <p className="text-sm text-[#6E6E73] mt-0.5">
            Automated publishing SEO pipeline, Google Search Console indexing monitor, and article views.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRunHealthCheck && (
            <button
              type="button"
              disabled={Boolean(seoBusyAction)}
              onClick={() => void onRunHealthCheck()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4 text-[#0071E3]" />
              <span>{seoBusyAction === 'health' ? 'Checking...' : 'Check Sitemaps'}</span>
            </button>
          )}
          {onRetryPendingTasks && retryQueue.length > 0 && (
            <button
              type="button"
              disabled={Boolean(seoBusyAction)}
              onClick={() => void onRetryPendingTasks()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4" />
              <span>
                {seoBusyAction === 'retry'
                  ? 'Retrying...'
                  : `Retry Queue (${retryQueue.length})`}
              </span>
            </button>
          )}
          {onSyncGoogleSeo && (
            <button
              type="button"
              disabled={Boolean(seoBusyAction)}
              onClick={() => void onSyncGoogleSeo()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${seoBusyAction === 'sync' ? 'animate-spin' : ''}`}
              />
              <span>
                {seoBusyAction === 'sync' ? 'Syncing Search Console...' : 'Sync Search Console'}
              </span>
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm font-medium text-[#DC2626] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {activeAlerts.length > 0 && (
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#991B1B]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>SEO Failure Alerts ({activeAlerts.length})</span>
          </div>
          <ul className="space-y-1.5 text-xs text-[#7F1D1D]">
            {activeAlerts.slice(0, 5).map((alert) => (
              <li key={alert.id} className="flex items-start justify-between gap-3">
                <span>
                  <strong>{alert.code}</strong>
                  {alert.slug ? ` (${alert.slug})` : ''}: {alert.message}
                </span>
                <span className="shrink-0 font-tabular text-[#991B1B]/80">
                  {formatDateTime(alert.createdAtMs)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* SEO & Publishing Summary KPIs (Strict Honesty: Verified-Only Indexed Count) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-medium text-[#6E6E73]">Total Articles</div>
          <div className="text-[30px] font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight">
            {totalArticles.toLocaleString('en-US')}
          </div>
          <div className="text-[13px] text-[#6E6E73] mt-1">
            Published on the website
          </div>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-medium text-[#6E6E73]">Included in Sitemap</div>
          <div className="text-[30px] font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight">
            {sitemapIncludedCount.toLocaleString('en-US')}
          </div>
          <div className="text-[13px] text-[#6E6E73] mt-1">
            {sitemapHealth
              ? `${sitemapHealth.newsSitemapUrlCount.toLocaleString('en-US')} in 48h News Sitemap`
              : `${articleSeoStatuses.filter((a) => a.inNewsSitemap).length} in 48h News window`}
          </div>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-medium text-[#6E6E73]">Indexed (Verified Only)</div>
          <div className="text-[30px] font-tabular font-bold text-[#15803D] mt-2 leading-tight">
            {verifiedIndexedCount.toLocaleString('en-US')}
          </div>
          <div className="text-[13px] text-[#6E6E73] mt-1">
            {seoReport?.indexing?.status === 'ok'
              ? 'Confirmed via Search Console API'
              : 'Sync Search Console to inspect URLs'}
          </div>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-medium text-[#6E6E73]">Not Indexed / Unknown</div>
          <div className="text-[30px] font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight">
            {notIndexedOrUnknownCount.toLocaleString('en-US')}
          </div>
          <div className="text-[13px] text-[#6E6E73] mt-1">
            Awaiting Google crawl or inspection
          </div>
        </div>
      </div>

      <section className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1D1D1F]">Search Demand: Query × Page × Country</h3>
            <p className="mt-1 text-xs text-[#6E6E73]">
              Search Console’s last 28-day query/page/country intersections. Refresh an existing URL when it already serves the intent; create a new page only when the intent is not covered.
            </p>
          </div>
          <span className="text-xs text-[#6E6E73]">
            {seoReport?.search?.status === 'ok' ? `${seoReport.search.queryPageRows.length.toLocaleString('en-US')} rows` : 'Awaiting GSC connection'}
          </span>
        </div>
        {seoReport?.search?.status !== 'ok' ? (
          <p className="rounded-xl bg-[#F5F5F7] p-3 text-sm text-[#6E6E73]">
            Search Console data is not currently available. Connect or sync the verified GSC property to prioritise existing pages and new topics from observed demand.
          </p>
        ) : seoReport.search.queryPageRows.length === 0 ? (
          <p className="rounded-xl bg-[#F5F5F7] p-3 text-sm text-[#6E6E73]">
            No query × page × country rows were returned for this date range. This is not proof that the site has no search demand.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="text-[#6E6E73] border-b border-[#E5E5EA]">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Search Query</th>
                  <th className="py-2 pr-3 font-semibold">Landing Page</th>
                  <th className="py-2 pr-3 font-semibold">Country</th>
                  <th className="py-2 pr-3 text-right font-semibold">Impressions</th>
                  <th className="py-2 pr-3 text-right font-semibold">Clicks</th>
                  <th className="py-2 pr-3 text-right font-semibold">CTR</th>
                  <th className="py-2 text-right font-semibold">Avg. Position</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2]">
                {seoReport.search.queryPageRows.slice(0, 50).map((row, index) => (
                  <tr key={`${row.query}-${row.page}-${row.country}-${index}`} className="align-top">
                    <td className="py-2.5 pr-3 max-w-[220px] text-[#1D1D1F] font-medium">{row.query}</td>
                    <td className="py-2.5 pr-3 max-w-[260px]">
                      <a href={row.page} target="_blank" rel="noreferrer" className="text-[#0071E3] hover:underline break-all">
                        {row.path || row.page}
                      </a>
                    </td>
                    <td className="py-2.5 pr-3 text-[#6E6E73]">{row.country}</td>
                    <td className="py-2.5 pr-3 text-right font-tabular">{row.impressions.toLocaleString('en-US')}</td>
                    <td className="py-2.5 pr-3 text-right font-tabular">{row.clicks.toLocaleString('en-US')}</td>
                    <td className="py-2.5 pr-3 text-right font-tabular">{row.ctr.toFixed(2)}%</td>
                    <td className="py-2.5 text-right font-tabular">{row.position.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {seoReport?.search?.status === 'ok' && seoReport.search.topQueries.length > 0 && (
          <div className="border-t border-[#E5E5EA] pt-4 space-y-2">
            <h4 className="text-sm font-semibold text-[#1D1D1F]">Top queries for new-topic discovery</h4>
            <p className="text-xs text-[#6E6E73]">
              Use these real searches to shortlist new intents, then compare them with the query/page rows above before creating a new URL.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-xs">
                <thead className="text-[#6E6E73] border-b border-[#E5E5EA]">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Query</th>
                    <th className="py-2 pr-3 text-right font-semibold">Impressions</th>
                    <th className="py-2 pr-3 text-right font-semibold">Clicks</th>
                    <th className="py-2 pr-3 text-right font-semibold">CTR</th>
                    <th className="py-2 text-right font-semibold">Avg. Position</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F0F2]">
                  {seoReport.search.topQueries.slice(0, 40).map((row, index) => (
                    <tr key={`${row.query}-${index}`}>
                      <td className="py-2 pr-3 text-[#1D1D1F] font-medium">{row.query}</td>
                      <td className="py-2 pr-3 text-right font-tabular">{row.impressions.toLocaleString('en-US')}</td>
                      <td className="py-2 pr-3 text-right font-tabular">{row.clicks.toLocaleString('en-US')}</td>
                      <td className="py-2 pr-3 text-right font-tabular">{row.ctr.toFixed(2)}%</td>
                      <td className="py-2 text-right font-tabular">{row.position.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Sitemap Health & Search Console Sync Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0071E3]" />
              <span>Sitemap &amp; Crawlability Health</span>
            </h3>
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                !sitemapHealth || sitemapHealth.healthy
                  ? 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]'
                  : 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]'
              }`}
            >
              {!sitemapHealth
                ? 'Active'
                : sitemapHealth.healthy
                  ? 'Healthy'
                  : `${sitemapHealth.issues.length} Issue(s)`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <div className="text-[#6E6E73]">Main Sitemap (/sitemap.xml)</div>
              <div className="text-sm font-semibold text-[#1D1D1F] font-tabular mt-1">
                {sitemapHealth
                  ? `${sitemapHealth.mainSitemapUrlCount} canonical URLs`
                  : `${publishedArticles.length} published URLs`}
              </div>
              <div className="text-[#6E6E73] mt-0.5">
                {sitemapHealth
                  ? sitemapHealth.duplicateCount === 0
                    ? 'Zero duplicate canonicals'
                    : `${sitemapHealth.duplicateCount} duplicate(s) found`
                  : 'Auto-updates on publish/delete'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <div className="text-[#6E6E73]">News Sitemap (/news-sitemap.xml)</div>
              <div className="text-sm font-semibold text-[#1D1D1F] font-tabular mt-1">
                {sitemapHealth
                  ? `${sitemapHealth.newsSitemapUrlCount} URLs (48h window)`
                  : `${articleSeoStatuses.filter((a) => a.inNewsSitemap).length} recent URLs`}
              </div>
              <div className="text-[#6E6E73] mt-0.5">
                {sitemapHealth
                  ? sitemapHealth.expiredInNewsCount === 0
                    ? 'Strict <= 48h freshness enforced'
                    : `${sitemapHealth.expiredInNewsCount} stale URL issue`
                  : 'Pub: Trend Khabar (en)'}
              </div>
            </div>
          </div>

          <div className="text-xs text-[#6E6E73] space-y-1.5 pt-1 border-t border-[#E5E5EA]">
            <div className="flex items-center justify-between gap-2">
              <span>Last Search Console Sync:</span>
              <span className="font-medium text-[#1D1D1F] font-tabular">
                {formatDateTime(lastGscSyncMs)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Last Scheduled Cron Run:</span>
              <span className="font-medium text-[#1D1D1F] font-tabular">
                {formatDateTime(workflow?.lastCronRunMs)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Search Console API Connection:</span>
              <span className="font-medium text-[#1D1D1F]">
                {seoReport?.health?.gscStatus === 'connected'
                  ? `Connected (${seoReport.health.gscSiteUrl})`
                  : seoReport?.health?.gscMessage || 'Pending status check'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>robots.txt Crawler Access:</span>
              <span className="font-medium text-[#1D1D1F]">
                {sitemapHealth
                  ? sitemapHealth.robotsAllowsGooglebot && sitemapHealth.robotsAllowsInspectionTool
                    ? 'Googlebot & Google-InspectionTool allowed'
                    : 'Check robots.txt crawler rules'
                  : 'Googlebot & Google-InspectionTool allowed'}
              </span>
            </div>
          </div>

          {seoReport?.sitemaps?.items && seoReport.sitemaps.items.length > 0 && (
            <div className="pt-2 border-t border-[#E5E5EA] space-y-1.5">
              <div className="text-xs font-semibold text-[#1D1D1F]">
                Search Console Sitemaps Status
              </div>
              {seoReport.sitemaps.items.map((sm) => (
                <div
                  key={sm.path}
                  className="flex items-center justify-between gap-2 text-xs bg-[#F5F5F7] px-3 py-2 rounded-lg"
                >
                  <span className="truncate font-tabular text-[#1D1D1F]">{sm.path}</span>
                  <span className="shrink-0 font-tabular text-[#6E6E73]">
                    {sm.submittedCount ?? '—'} submitted · {sm.errors} err
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Publishing SEO Activity & Technical Issues */}
        <div className="lg:col-span-6 bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#0071E3]" />
              <span>Recent Publishing SEO Activity</span>
            </h3>
            <span className="text-xs text-[#6E6E73] font-tabular">
              {recentEvents.length} recorded
            </span>
          </div>

          {recentEvents.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#86868B] border border-dashed border-[#E5E5EA] rounded-xl">
              Publish or update an article to record automated workflow executions here.
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {recentEvents.slice(0, 12).map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/60 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1D1D1F] truncate">
                      <span className="uppercase text-[#0071E3] mr-1.5">{ev.action}</span>
                      {ev.slug}
                    </span>
                    <span className="shrink-0 font-tabular text-[#6E6E73]">
                      HTTP {ev.routeHttpStatus} · GSC: {ev.gscSitemapStatus}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[#6E6E73]">
                    <span>
                      Main: {ev.inMainSitemap ? 'Yes' : 'No'} · 48h News:{' '}
                      {ev.inNewsSitemap ? 'Yes' : 'No'} · Supabase: {ev.supabaseStatus}
                    </span>
                    <span className="font-tabular">{formatDateTime(ev.timestampMs)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {technicalIssues.length > 0 && (
            <div className="pt-2 border-t border-[#E5E5EA] space-y-1.5">
              <div className="text-xs font-semibold text-[#DC2626]">
                Technical SEO Warnings &amp; Errors ({technicalIssues.length})
              </div>
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {technicalIssues.slice(0, 6).map((issue) => (
                  <div
                    key={issue.id}
                    className={`text-xs px-2.5 py-1.5 rounded-lg border ${
                      issue.severity === 'error'
                        ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                        : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                    }`}
                  >
                    <strong>{issue.code}:</strong> {issue.message}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Individual Article SEO Status View */}
      <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E5EA] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
              <FileSearch className="w-4 h-4 text-[#0071E3]" />
              <span>Individual Article SEO &amp; Indexing Status</span>
            </h3>
            <p className="text-xs text-[#6E6E73] mt-0.5">
              Sitemap membership, live canonical availability, and Google Search Console verification are separate checks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void checkPublishedArticleAvailability()}
              disabled={availabilityBusy || articleSeoStatuses.length === 0}
              className="min-h-[36px] rounded-xl border border-[#0071E3] bg-white px-3 py-1.5 text-sm font-medium text-[#0071E3] disabled:opacity-50"
            >
              {availabilityBusy && availabilityProgress
                ? `Checking ${availabilityProgress.completed}/${availabilityProgress.total}...`
                : 'Check Live Availability'}
            </button>
            <input
              type="search"
              value={seoSearch}
              onChange={(e) => setSeoSearch(e.target.value)}
              placeholder="Filter articles by headline, slug, or status..."
              className="min-h-[36px] rounded-xl border border-[#D2D2D7] bg-white px-3 py-1.5 text-sm text-[#1D1D1F] w-full sm:w-72 focus:outline-none focus:border-[#0071E3]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-7 overflow-x-auto border-b lg:border-b-0 lg:border-r border-[#E5E5EA] max-h-[420px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#F5F5F7] border-b border-[#E5E5EA] text-xs font-medium text-[#6E6E73] uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4">Article</th>
                  <th className="py-2.5 px-3">Sitemaps</th>
                  <th className="py-2.5 px-3">Availability</th>
                  <th className="py-2.5 px-4 text-right">Search Console</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5EA] text-sm">
                {filteredSeoArticles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 px-4 text-center text-[#86868B]">
                      No matching published articles found.
                    </td>
                  </tr>
                ) : (
                  filteredSeoArticles.map((item) => {
                    const active = selectedArticleStatus?.article.slug === item.article.slug;
                    return (
                      <tr
                        key={item.article.id}
                        onClick={() => setSelectedSlug(item.article.slug)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-[#EFF6FF]' : 'hover:bg-[#F5F5F7]/70'
                        }`}
                      >
                        <td className="py-3 px-4 max-w-xs">
                          <div className="font-medium text-[#1D1D1F] truncate">
                            {item.article.title}
                          </div>
                          <div className="text-xs text-[#6E6E73] font-tabular truncate">
                            /post/{item.article.slug}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap font-tabular text-[#424245]">
                          {item.inMainSitemap ? 'Main' : '—'}
                          {item.inNewsSitemap ? ' + 48h News' : ''}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${availabilityBadgeStyle(
                              item.availability,
                            )}`}
                          >
                            {item.availability?.state === 'available'
                              ? `HTTP ${item.availability.httpStatus}`
                              : item.availability?.state === 'critical'
                                ? 'Critical'
                                : 'Not checked'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeStyle(
                              item.displayStatus,
                            )}`}
                          >
                            {item.displayStatus}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 p-5 space-y-4 bg-[#FAFAFA]">
            {!selectedArticleStatus ? (
              <div className="text-sm text-[#86868B] py-10 text-center">
                Select a published article to inspect its SEO details.
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${statusBadgeStyle(
                        selectedArticleStatus.displayStatus,
                      )}`}
                    >
                      {selectedArticleStatus.displayStatus}
                    </span>
                    <a
                      href={selectedArticleStatus.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] hover:underline"
                    >
                      <span>Open Canonical URL</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <h4 className="text-sm font-semibold text-[#1D1D1F] leading-snug pt-1">
                    {selectedArticleStatus.article.title}
                  </h4>
                  <p className="text-xs font-tabular text-[#6E6E73] break-all">
                    {selectedArticleStatus.canonicalUrl}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-white border border-[#E5E5EA]">
                    <div className="text-[#6E6E73]">Main Sitemap</div>
                    <div className="font-semibold text-[#1D1D1F] mt-0.5">
                      {selectedArticleStatus.inMainSitemap ? 'Included' : 'Excluded'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white border border-[#E5E5EA]">
                    <div className="text-[#6E6E73]">News Sitemap (48h)</div>
                    <div className="font-semibold text-[#1D1D1F] mt-0.5">
                      {selectedArticleStatus.inNewsSitemap ? 'Active (< 48h)' : 'Expired (> 48h)'}
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-white border border-[#E5E5EA] text-xs space-y-1">
                  <div className="font-semibold text-[#1D1D1F]">Live Canonical Availability</div>
                  <div
                    className={
                      selectedArticleStatus.availability?.state === 'critical'
                        ? 'text-[#DC2626]'
                        : selectedArticleStatus.availability?.state === 'available'
                          ? 'text-[#15803D]'
                          : 'text-[#6E6E73]'
                    }
                  >
                    {selectedArticleStatus.availability?.message ||
                      'Not checked. Sitemap membership does not verify the canonical URL response.'}
                  </div>
                  {selectedArticleStatus.availability && (
                    <div className="text-[#6E6E73]">
                      Checked {formatDateTime(selectedArticleStatus.availability.checkedAtMs)}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white border border-[#E5E5EA] text-xs space-y-1.5">
                  <div className="font-semibold text-[#1D1D1F]">Search Console URL Inspection</div>
                  {selectedArticleStatus.inspection ? (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6E6E73]">Verdict:</span>
                        <span className="font-medium text-[#1D1D1F]">
                          {selectedArticleStatus.inspection.verdict || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6E6E73]">Coverage:</span>
                        <span className="font-medium text-[#1D1D1F] text-right">
                          {selectedArticleStatus.inspection.coverageState || '—'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#6E6E73]">Last Crawl:</span>
                        <span className="font-medium text-[#1D1D1F] font-tabular">
                          {selectedArticleStatus.inspection.lastCrawlTime
                            ? formatDateTime(Date.parse(selectedArticleStatus.inspection.lastCrawlTime))
                            : 'Not yet crawled'}
                        </span>
                      </div>
                      {selectedArticleStatus.inspection.issueSummary && (
                        <div className="text-[#DC2626] pt-1">
                          Issue: {selectedArticleStatus.inspection.issueSummary}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-[#6E6E73]">
                      Not yet verified via Google Search Console URL Inspection API. Sitemap inclusion does not imply confirmed indexing.
                    </div>
                  )}
                  {selectedArticleStatus.searchPerf && (
                    <div className="pt-1.5 border-t border-[#E5E5EA] flex justify-between gap-2 text-[#424245]">
                      <span>28d Clicks: {selectedArticleStatus.searchPerf.clicks}</span>
                      <span>Impressions: {selectedArticleStatus.searchPerf.impressions}</span>
                      <span>Pos: #{selectedArticleStatus.searchPerf.position.toFixed(1)}</span>
                    </div>
                  )}
                </div>

                {selectedArticleValidation && (
                  <div className="p-3 rounded-xl bg-white border border-[#E5E5EA] text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#1D1D1F]">
                        Metadata &amp; Structured Data Audit
                      </span>
                      <span className="font-tabular font-semibold text-[#0071E3]">
                        {selectedArticleValidation.score}%
                      </span>
                    </div>
                    <div className="space-y-1">
                      {selectedArticleValidation.checks.slice(0, 6).map((chk) => (
                        <div key={chk.id} className="flex items-center gap-1.5 text-[#424245]">
                          {chk.severity === 'pass' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                          )}
                          <span className="truncate">
                            <strong>{chk.label}:</strong> {chk.message}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Preserved Real-Time Article Views Table */}
      <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E5EA]">
          <h3 className="text-base font-semibold text-[#1D1D1F]">
            Article Views
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-xs font-medium text-[#6E6E73] uppercase tracking-wider">
                <th className="py-3 px-5">Article Title</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">
                  Total Views
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5EA] text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={2}
                    className="py-10 px-5 text-center text-[#86868B]"
                  >
                    No published articles found.
                  </td>
                </tr>
              ) : (
                rows.map((article) => (
                  <tr
                    key={article.id}
                    className="hover:bg-[#F5F5F7]/60 transition-colors"
                  >
                    <td className="py-3.5 px-5 font-medium text-[#1D1D1F]">
                      {article.title}
                    </td>
                    <td className="py-3.5 px-5 text-right font-tabular font-semibold text-[#1D1D1F] whitespace-nowrap">
                      {article.viewsCount.toLocaleString('en-US')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
