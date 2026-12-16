import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  FlaskConical,
  Globe,
  Monitor,
  RefreshCw,
  Search,
  Settings2,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import {
  extractGscVerificationContent,
  normalizeGa4MeasurementId,
} from '../GoogleIntegrationsHead.tsx';
import { DottedWorldMap } from './DottedWorldMap.tsx';
import { GoogleSeoSettingsModal } from './GoogleSeoSettingsModal.tsx';
import { recordTestAnalyticsVisit } from '../../lib/analyticsTracker.ts';
import { getWorkspaceAccessToken } from '../../lib/firebase.ts';
import {
  getAdminSettings,
  getAnalyticsPageVisits,
  subscribeLiveSessions,
} from '../../lib/newsStore.ts';
import { Link } from '../../lib/router.tsx';
import { fetchSearchConsoleOverview } from '../../lib/searchConsoleClient.ts';
import type {
  ActiveSessionRecord,
  Article,
  PageVisitRecord,
  SearchConsoleOverview,
  SiteSettings,
} from '../../types/news.ts';

interface AnalyticsViewProps {
  articles: Article[];
  onEditArticle?: (article: Article) => void;
  onRefreshBootstrap: () => Promise<void>;
  onRefreshArticles?: () => Promise<void>;
}

const ACTIVE_WINDOW_MS = 90_000;

function formatDwellSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function formatAgo(lastSeenMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - lastSeenMs) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  return `${Math.floor(diffSec / 60)}m ago`;
}

export function AnalyticsView({
  articles,
  onEditArticle,
  onRefreshBootstrap,
  onRefreshArticles,
}: AnalyticsViewProps) {
  const [liveSessionsRaw, setLiveSessionsRaw] = useState<ActiveSessionRecord[]>([]);
  const [pageVisits, setPageVisits] = useState<PageVisitRecord[]>([]);
  const [loadingVisits, setLoadingVisits] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [searchConsole, setSearchConsole] = useState<SearchConsoleOverview | null>(null);
  const [loadingGsc, setLoadingGsc] = useState(false);

  const [seoModalOpen, setSeoModalOpen] = useState(false);
  const [geoMode, setGeoMode] = useState<'countries' | 'cities'>('countries');
  const [geoSortBy, setGeoSortBy] = useState<'visits' | 'share' | 'name'>('visits');
  const [geoSortDir, setGeoSortDir] = useState<'asc' | 'desc'>('desc');

  const [simulatingVisit, setSimulatingVisit] = useState(false);
  const [simFeedback, setSimFeedback] = useState('');
  const [analyticsError, setAnalyticsError] = useState('');

  const loadAnalyticsSnapshot = useCallback(async () => {
    setLoadingVisits(true);
    setAnalyticsError('');
    try {
      const [visits, settings] = await Promise.all([
        getAnalyticsPageVisits(500),
        getAdminSettings(),
      ]);
      setPageVisits(visits);
      setSiteSettings(settings);

      setLoadingGsc(true);
      const gsc = await fetchSearchConsoleOverview(
        settings.gscSiteUrl || '',
        getWorkspaceAccessToken(),
      );
      setSearchConsole(gsc);
    } catch (err) {
      setAnalyticsError(
        err instanceof Error ? err.message : 'Unable to load analytics records.',
      );
    } finally {
      setLoadingVisits(false);
      setLoadingGsc(false);
    }
  }, []);

  useEffect(() => {
    void loadAnalyticsSnapshot();
  }, [loadAnalyticsSnapshot]);

  useEffect(() => {
    const unsub = subscribeLiveSessions(
      (sessions) => {
        setLiveSessionsRaw(sessions);
      },
      (err) => {
        setAnalyticsError(err.message);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeSessions = useMemo(
    () =>
      liveSessionsRaw.filter(
        (s) => s.lastSeenMs > 0 && nowMs - s.lastSeenMs <= ACTIVE_WINDOW_MS,
      ),
    [liveSessionsRaw, nowMs],
  );

  const totalLoggedVisits = pageVisits.length;

  const countryBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { country: string; countryCode: string; visits: number }
    >();
    for (const v of pageVisits) {
      const code = (v.countryCode || 'XX').toUpperCase();
      const key = `${code}:${v.country || 'Unknown'}`;
      const prev = map.get(key) || {
        country: v.country || 'Unknown',
        countryCode: code,
        visits: 0,
      };
      prev.visits += 1;
      map.set(key, prev);
    }
    return Array.from(map.values()).map((item) => ({
      ...item,
      sharePct: totalLoggedVisits > 0 ? (item.visits / totalLoggedVisits) * 100 : 0,
    }));
  }, [pageVisits, totalLoggedVisits]);

  const cityBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { city: string; country: string; countryCode: string; visits: number }
    >();
    for (const v of pageVisits) {
      const city = v.city || 'Unknown';
      const country = v.country || 'Unknown';
      const code = (v.countryCode || 'XX').toUpperCase();
      const key = `${city}:${code}`;
      const prev = map.get(key) || { city, country, countryCode: code, visits: 0 };
      prev.visits += 1;
      map.set(key, prev);
    }
    return Array.from(map.values()).map((item) => ({
      ...item,
      sharePct: totalLoggedVisits > 0 ? (item.visits / totalLoggedVisits) * 100 : 0,
    }));
  }, [pageVisits, totalLoggedVisits]);

  const sortedGeoRows = useMemo(() => {
    const dir = geoSortDir === 'asc' ? 1 : -1;
    if (geoMode === 'countries') {
      return [...countryBreakdown].sort((a, b) => {
        if (geoSortBy === 'name') return a.country.localeCompare(b.country) * dir;
        if (geoSortBy === 'share') return (a.sharePct - b.sharePct) * dir;
        return (a.visits - b.visits) * dir;
      });
    }
    return [...cityBreakdown].sort((a, b) => {
      if (geoSortBy === 'name') return a.city.localeCompare(b.city) * dir;
      if (geoSortBy === 'share') return (a.sharePct - b.sharePct) * dir;
      return (a.visits - b.visits) * dir;
    });
  }, [geoMode, geoSortBy, geoSortDir, countryBreakdown, cityBreakdown]);

  const trafficSources = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of pageVisits) {
      const src = v.source || 'Direct';
      map.set(src, (map.get(src) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([source, count]) => ({
        source,
        count,
        pct: totalLoggedVisits > 0 ? (count / totalLoggedVisits) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [pageVisits, totalLoggedVisits]);

  const deviceSplit = useMemo(() => {
    let mobile = 0;
    let desktop = 0;
    for (const v of pageVisits) {
      if (v.deviceType === 'Mobile') mobile += 1;
      else desktop += 1;
    }
    return {
      mobile,
      desktop,
      mobilePct: totalLoggedVisits > 0 ? (mobile / totalLoggedVisits) * 100 : 0,
      desktopPct: totalLoggedVisits > 0 ? (desktop / totalLoggedVisits) * 100 : 0,
    };
  }, [pageVisits, totalLoggedVisits]);

  const articleMetricsMap = useMemo(() => {
    const liveReadersBySlug = new Map<string, number>();
    for (const s of activeSessions) {
      if (!s.articleSlug) continue;
      liveReadersBySlug.set(
        s.articleSlug,
        (liveReadersBySlug.get(s.articleSlug) || 0) + 1,
      );
    }

    const dwellBySlug = new Map<string, { sum: number; count: number }>();
    const sourceBySlug = new Map<string, Map<string, number>>();
    for (const v of pageVisits) {
      if (!v.articleSlug) continue;
      if (v.dwellSeconds > 0) {
        const cur = dwellBySlug.get(v.articleSlug) || { sum: 0, count: 0 };
        cur.sum += v.dwellSeconds;
        cur.count += 1;
        dwellBySlug.set(v.articleSlug, cur);
      }
      const srcMap = sourceBySlug.get(v.articleSlug) || new Map<string, number>();
      const srcName = v.source || 'Direct';
      srcMap.set(srcName, (srcMap.get(srcName) || 0) + 1);
      sourceBySlug.set(v.articleSlug, srcMap);
    }

    const topSourceBySlug = new Map<string, string>();
    for (const [slug, srcMap] of sourceBySlug.entries()) {
      const top = Array.from(srcMap.entries()).sort((a, b) => b[1] - a[1])[0];
      if (top) topSourceBySlug.set(slug, top[0]);
    }

    return { liveReadersBySlug, dwellBySlug, topSourceBySlug };
  }, [activeSessions, pageVisits]);

  const topArticles = useMemo(
    () =>
      [...articles]
        .filter((a) => a.status === 'published')
        .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0))
        .slice(0, 10),
    [articles],
  );

  const toggleGeoSort = (col: 'visits' | 'share' | 'name') => {
    if (geoSortBy === col) {
      setGeoSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setGeoSortBy(col);
      setGeoSortDir(col === 'name' ? 'asc' : 'desc');
    }
  };

  const handleSimulateTestVisit = async () => {
    if (simulatingVisit) return;
    setSimulatingVisit(true);
    setSimFeedback('');
    setAnalyticsError('');
    try {
      const targetArticle = topArticles[0] || articles[0];
      const presets = [
        { country: 'Pakistan', countryCode: 'PK', city: 'Lahore', source: 'Google Search', deviceType: 'Mobile' as const },
        { country: 'United States', countryCode: 'US', city: 'New York', source: 'Direct', deviceType: 'Desktop' as const },
        { country: 'United Kingdom', countryCode: 'GB', city: 'London', source: 'X', deviceType: 'Desktop' as const },
        { country: 'United Arab Emirates', countryCode: 'AE', city: 'Dubai', source: 'WhatsApp', deviceType: 'Mobile' as const },
      ];
      const chosen = presets[Math.floor(Math.random() * presets.length)];
      await recordTestAnalyticsVisit({
        path: targetArticle ? `/post/${targetArticle.slug}` : '/',
        articleSlug: targetArticle?.slug || '',
        articleTitle: targetArticle?.title || 'Front Page',
        country: chosen.country,
        countryCode: chosen.countryCode,
        city: chosen.city,
        source: chosen.source,
        deviceType: chosen.deviceType,
        dwellSeconds: 118,
        incrementArticleViews: Boolean(targetArticle && targetArticle.status === 'published'),
      });
      await loadAnalyticsSnapshot();
      await onRefreshArticles?.();
      setSimFeedback(
        `Recorded test visit from ${chosen.city}, ${chosen.country} via ${chosen.source}.`,
      );
    } catch (err) {
      setAnalyticsError(
        err instanceof Error ? err.message : 'Unable to record test visit.',
      );
    } finally {
      setSimulatingVisit(false);
    }
  };

  const ga4ActiveId = normalizeGa4MeasurementId(siteSettings?.ga4MeasurementId);
  const gscMetaToken = extractGscVerificationContent(siteSettings?.gscVerificationTag);

  return (
    <div className="space-y-8 max-w-6xl">
      {/* Clean Header Bar */}
      <div className="pb-4 border-b border-[#E5DFD5] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-serif-headline text-2xl sm:text-3xl font-bold text-[#141210] flex items-center gap-2.5">
            <TrendingUp className="w-6 h-6 text-[#6a24d2]" />
            <span>Analytics &amp; SEO</span>
          </h2>
          <p className="text-sm text-[#57534E] mt-1">
            Real-time readers, geographic reach, article engagement, and Google Search integration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={simulatingVisit}
            onClick={() => void handleSimulateTestVisit()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] text-[#141210] cursor-pointer disabled:opacity-50"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#6a24d2]" />
            <span>{simulatingVisit ? 'Recording...' : 'Record Test Visit'}</span>
          </button>

          <button
            type="button"
            disabled={loadingVisits}
            onClick={() => void loadAnalyticsSnapshot()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#141210] text-[#44403C] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingVisits ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setSeoModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>SEO &amp; Google Settings</span>
          </button>
        </div>
      </div>

      {analyticsError && (
        <div className="bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-medium text-[#881337]">
          {analyticsError}
        </div>
      )}

      {simFeedback && (
        <div className="bg-white border border-[#E5DFD5] border-t-2 border-t-emerald-600 px-4 py-3 text-xs font-medium text-[#141210] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{simFeedback}</span>
        </div>
      )}

      {/* SECTION 1: LIVE TRAFFIC */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-[#57534E]">
            1. Live Traffic
          </h3>
          <span className="text-[11px] text-[#57534E] font-tabular">
            90-second active heartbeat window
          </span>
        </div>

        <div className="bg-white border border-[#E5DFD5] border-t-2 border-t-emerald-600">
          <div className="p-5 border-b border-[#E5DFD5] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <span className="relative flex h-3 w-3 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
              </span>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E]">
                  Active Users Right Now
                </div>
                <div className="text-3xl font-bold font-tabular text-[#141210] leading-tight">
                  {activeSessions.length}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-xs text-[#57534E] font-tabular">
              <div>
                <span className="block text-[11px] uppercase tracking-wider">Reading Articles</span>
                <span className="text-sm font-bold text-[#141210]">
                  {activeSessions.filter((s) => Boolean(s.articleSlug)).length}
                </span>
              </div>
              <div>
                <span className="block text-[11px] uppercase tracking-wider">Mobile / Desktop</span>
                <span className="text-sm font-bold text-[#141210]">
                  {activeSessions.filter((s) => s.deviceType === 'Mobile').length} /{' '}
                  {activeSessions.filter((s) => s.deviceType === 'Desktop').length}
                </span>
              </div>
            </div>
          </div>

          {activeSessions.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#57534E]">
              No active visitors on the public site in the last 90 seconds. Open any public story or click &ldquo;Record Test Visit&rdquo; to verify live tracking.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF9F7] border-b border-[#E5DFD5] text-[#57534E]">
                  <tr>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Currently Reading</th>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Location</th>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Source</th>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Device</th>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider text-right">Ping</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD5]">
                  {activeSessions.slice(0, 12).map((sess) => (
                    <tr key={sess.id} className="hover:bg-[#FAF9F7]">
                      <td className="py-2.5 px-4 max-w-md">
                        {sess.articleSlug ? (
                          <Link
                            to={`/post/${sess.articleSlug}`}
                            className="font-semibold text-[#141210] hover:text-[#6a24d2] block truncate"
                          >
                            {sess.articleTitle || sess.articleSlug}
                          </Link>
                        ) : (
                          <Link
                            to={sess.path || '/'}
                            className="font-semibold text-[#141210] hover:text-[#6a24d2] block truncate"
                          >
                            {sess.path === '/' ? 'Front Page (/)' : sess.path}
                          </Link>
                        )}
                        <span className="text-[11px] font-tabular text-[#57534E]">
                          {sess.path}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-[#44403C] whitespace-nowrap">
                        {sess.city}, {sess.country}
                      </td>
                      <td className="py-2.5 px-4 text-[#44403C] whitespace-nowrap">
                        {sess.source}
                      </td>
                      <td className="py-2.5 px-4 text-[#44403C] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          {sess.deviceType === 'Mobile' ? (
                            <Smartphone className="w-3.5 h-3.5 text-[#6a24d2]" />
                          ) : (
                            <Monitor className="w-3.5 h-3.5 text-[#6a24d2]" />
                          )}
                          {sess.deviceType}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-tabular text-emerald-700 font-semibold whitespace-nowrap">
                        {formatAgo(sess.lastSeenMs, nowMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* SECTION 2: AUDIENCE & LOCATIONS */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-[#57534E]">
            2. Audience &amp; Locations
          </h3>
          <span className="text-[11px] text-[#57534E] font-tabular">
            Based on {totalLoggedVisits.toLocaleString()} logged public visits
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-7">
            <DottedWorldMap
              countries={countryBreakdown}
              totalVisits={totalLoggedVisits}
            />
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E5DFD5] flex flex-col">
            <div className="px-4 py-3.5 border-b border-[#E5DFD5] flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
                Top {geoMode === 'countries' ? 'Countries' : 'Cities'}
              </h4>
              <div className="inline-flex border border-[#E5DFD5]">
                <button
                  type="button"
                  onClick={() => setGeoMode('countries')}
                  className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    geoMode === 'countries'
                      ? 'bg-[#6a24d2] text-white'
                      : 'bg-white text-[#57534E] hover:text-[#141210]'
                  }`}
                >
                  Countries
                </button>
                <button
                  type="button"
                  onClick={() => setGeoMode('cities')}
                  className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    geoMode === 'cities'
                      ? 'bg-[#6a24d2] text-white'
                      : 'bg-white text-[#57534E] hover:text-[#141210]'
                  }`}
                >
                  Cities
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-x-auto max-h-[340px] overflow-y-auto">
              {sortedGeoRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#57534E]">
                  No geographic visits logged yet.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FAF9F7] border-b border-[#E5DFD5] text-[#57534E] sticky top-0">
                    <tr>
                      <th className="py-2.5 px-4 font-bold uppercase tracking-wider">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('name')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#141210]"
                        >
                          <span>{geoMode === 'countries' ? 'Country' : 'City'}</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-3 font-bold uppercase tracking-wider text-right">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('visits')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#141210]"
                        >
                          <span>Visits</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-4 font-bold uppercase tracking-wider text-right">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('share')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#141210]"
                        >
                          <span>Share</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5DFD5]">
                    {sortedGeoRows.slice(0, 12).map((row) => {
                      const label =
                        geoMode === 'countries'
                          ? `${row.country} (${row.countryCode})`
                          : `${'city' in row ? row.city : ''}, ${row.countryCode}`;
                      return (
                        <tr key={label} className="hover:bg-[#FAF9F7]">
                          <td className="py-2.5 px-4 font-medium text-[#141210] truncate max-w-[170px]">
                            {label}
                          </td>
                          <td className="py-2.5 px-3 text-right font-tabular font-semibold text-[#141210]">
                            {row.visits.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-tabular text-[#57534E]">
                            {row.sharePct.toFixed(1)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* Traffic Sources + Device Split */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white border border-[#E5DFD5] p-5 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-[#E5DFD5]">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#141210]">
                Traffic Sources
              </h4>
              <span className="text-[11px] text-[#57534E] font-tabular">Referrer &amp; UTM</span>
            </div>
            {trafficSources.length === 0 ? (
              <p className="text-xs text-[#57534E] py-2">No traffic sources recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {trafficSources.map((src) => (
                  <div key={src.source} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#141210]">{src.source}</span>
                      <span className="font-tabular text-[#57534E]">
                        {src.count.toLocaleString()} ({src.pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[#E5DFD5]">
                      <div
                        className="h-full bg-[#6a24d2]"
                        style={{ width: `${Math.max(4, src.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E5DFD5] p-5 space-y-3">
            <div className="flex items-center justify-between pb-2.5 border-b border-[#E5DFD5]">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#141210]">
                Device Breakdown
              </h4>
              <span className="text-[11px] text-[#57534E] font-tabular">Mobile vs Desktop</span>
            </div>
            {totalLoggedVisits === 0 ? (
              <p className="text-xs text-[#57534E] py-2">No device telemetry recorded yet.</p>
            ) : (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#141210]">
                      <MobileIcon />
                      Mobile
                    </span>
                    <span className="font-tabular text-[#57534E]">
                      {deviceSplit.mobile.toLocaleString()} ({deviceSplit.mobilePct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#E5DFD5]">
                    <div
                      className="h-full bg-[#6a24d2]"
                      style={{ width: `${deviceSplit.mobile > 0 ? Math.max(4, deviceSplit.mobilePct) : 0}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#141210]">
                      <Monitor className="w-3.5 h-3.5 text-[#6a24d2]" />
                      Desktop
                    </span>
                    <span className="font-tabular text-[#57534E]">
                      {deviceSplit.desktop.toLocaleString()} ({deviceSplit.desktopPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-[#E5DFD5]">
                    <div
                      className="h-full bg-[#141210]"
                      style={{ width: `${deviceSplit.desktop > 0 ? Math.max(4, deviceSplit.desktopPct) : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* SECTION 3: TOP PERFORMING ARTICLES */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-[#57534E]">
            3. Top Performing Articles
          </h3>
          <span className="text-[11px] text-[#57534E] font-tabular">
            Ranked by verified total views
          </span>
        </div>

        <div className="bg-white border border-[#E5DFD5] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAF9F7] border-b border-[#E5DFD5] text-[#57534E]">
              <tr>
                <th className="py-3 px-4 font-bold uppercase tracking-wider">Article</th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                  Total Views
                </th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                  Live Readers
                </th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                  Avg Read Time
                </th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider">
                  Top Source
                </th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD5]">
              {topArticles.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#57534E]">
                    No published articles recorded yet.
                  </td>
                </tr>
              ) : (
                topArticles.map((art) => {
                  const liveReaders =
                    articleMetricsMap.liveReadersBySlug.get(art.slug) || 0;
                  const dwellStat = articleMetricsMap.dwellBySlug.get(art.slug);
                  const avgDwell =
                    dwellStat && dwellStat.count > 0
                      ? dwellStat.sum / dwellStat.count
                      : null;
                  const topSource =
                    articleMetricsMap.topSourceBySlug.get(art.slug) || '—';

                  return (
                    <tr key={art.id} className="hover:bg-[#FAF9F7]">
                      <td className="py-3 px-4 max-w-sm">
                        <Link
                          to={`/post/${art.slug}`}
                          className="font-bold text-[#141210] hover:text-[#6a24d2] block truncate"
                        >
                          {art.title}
                        </Link>
                        <div className="text-[11px] text-[#57534E]">
                          {art.categoryName || 'News'} · /post/{art.slug}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-tabular font-bold text-[#141210] whitespace-nowrap">
                        {(art.viewsCount || 0).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-tabular whitespace-nowrap">
                        {liveReaders > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" />
                            {liveReaders}
                          </span>
                        ) : (
                          <span className="text-[#A8A29E]">0</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-tabular text-[#44403C] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 justify-end">
                          <Clock className="w-3 h-3 text-[#57534E]" />
                          {formatDwellSeconds(avgDwell)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#44403C] whitespace-nowrap">
                        {topSource}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Link
                            to={`/post/${art.slug}`}
                            className="p-1.5 text-[#57534E] hover:text-[#6a24d2] border border-[#E5DFD5] bg-white"
                            ariaLabel={`Open ${art.title}`}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                          {onEditArticle && (
                            <button
                              type="button"
                              onClick={() => onEditArticle(art)}
                              className="p-1.5 text-[#57534E] hover:text-[#141210] border border-[#E5DFD5] bg-white cursor-pointer"
                              aria-label={`Edit ${art.title}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 4: GOOGLE SEO (SEARCH CONSOLE) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-[#57534E]">
            4. Google SEO (Search Console &amp; GA4)
          </h3>
          <button
            type="button"
            onClick={() => setSeoModalOpen(true)}
            className="text-xs font-semibold text-[#6a24d2] hover:underline cursor-pointer"
          >
            Configure GA4 &amp; Search Console →
          </button>
        </div>

        {/* Integration Status Banner */}
        <div className="bg-white border border-[#E5DFD5] p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="border border-[#E5DFD5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E]">
              GA4 Tracking Tag
            </div>
            <div className="text-sm font-bold font-tabular text-[#141210] mt-1">
              {ga4ActiveId ? ga4ActiveId : 'Not configured'}
            </div>
            <div className="text-[11px] text-[#57534E] mt-0.5">
              {ga4ActiveId
                ? 'Active in live site <head>'
                : 'Add G-XXXXXXXXXX in SEO & Google Settings'}
            </div>
          </div>

          <div className="border border-[#E5DFD5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E]">
              Site Verification Meta Tag
            </div>
            <div className="text-sm font-bold font-tabular text-[#141210] mt-1 truncate">
              {gscMetaToken ? 'Active in <head>' : 'Not configured'}
            </div>
            <div className="text-[11px] text-[#57534E] mt-0.5 truncate font-tabular">
              {gscMetaToken
                ? `Token: ${gscMetaToken}`
                : 'Paste google-site-verification tag in Settings'}
            </div>
          </div>

          <div className="border border-[#E5DFD5] p-3.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E]">
              Search Console API Status
            </div>
            <div className="text-sm font-bold text-[#141210] mt-1 truncate">
              {loadingGsc
                ? 'Checking Search Console...'
                : searchConsole?.status === 'linked'
                  ? 'Connected (28-day window)'
                  : searchConsole?.status === 'needs_auth'
                    ? 'Authorization Required'
                    : searchConsole?.status === 'error'
                      ? 'Connection Error'
                      : 'Not Linked'}
            </div>
            <div className="text-[11px] text-[#57534E] mt-0.5 truncate">
              {searchConsole?.siteUrl
                ? searchConsole.siteUrl
                : 'Set Property URL in SEO & Google Settings'}
            </div>
          </div>
        </div>

        {/* 4 Search Console KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              label: 'Total Clicks',
              value:
                searchConsole?.status === 'linked'
                  ? searchConsole.totalClicks.toLocaleString()
                  : '—',
            },
            {
              label: 'Total Impressions',
              value:
                searchConsole?.status === 'linked'
                  ? searchConsole.totalImpressions.toLocaleString()
                  : '—',
            },
            {
              label: 'Average CTR',
              value:
                searchConsole?.status === 'linked'
                  ? `${(searchConsole.averageCtr * 100).toFixed(2)}%`
                  : '—',
            },
            {
              label: 'Average Position',
              value:
                searchConsole?.status === 'linked' && searchConsole.averagePosition > 0
                  ? searchConsole.averagePosition.toFixed(1)
                  : '—',
            },
          ].map((metric) => (
            <div
              key={metric.label}
              className="bg-white border border-[#E5DFD5] p-4 border-t-2 border-t-[#141210]"
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E]">
                {metric.label}
              </div>
              <div className="text-2xl font-bold font-tabular text-[#141210] mt-1">
                {metric.value}
              </div>
            </div>
          ))}
        </div>

        {/* Honest Connect / Empty State when Search Console API is not yet linked */}
        {searchConsole && searchConsole.status !== 'linked' && (
          <div className="bg-white border border-[#E5DFD5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Search className="w-5 h-5 text-[#6a24d2] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-bold text-[#141210]">
                  {searchConsole.status === 'unlinked'
                    ? 'Connect Google Search Console to view Search Keywords & Impressions'
                    : searchConsole.status === 'needs_auth'
                      ? 'Search Console Property Linked — OAuth Scope Required'
                      : 'Search Console Sync Notice'}
                </div>
                <p className="text-xs text-[#57534E] max-w-2xl">
                  {searchConsole.errorMessage ||
                    'Add your Search Console verification meta tag and Property URL in SEO & Google Settings. Real keyword clicks, impressions, and average position will appear here once authorized.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSeoModalOpen(true)}
              className="px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Connect Search Console
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Top Search Keywords */}
          <div className="lg:col-span-5 bg-white border border-[#E5DFD5] overflow-x-auto">
            <div className="px-4 py-3.5 border-b border-[#E5DFD5] flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#141210]">
                Top Search Keywords
              </h4>
              <span className="text-[11px] text-[#57534E]">Search Console</span>
            </div>
            {searchConsole?.status === 'linked' && searchConsole.topKeywords.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF9F7] border-b border-[#E5DFD5] text-[#57534E]">
                  <tr>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Query</th>
                    <th className="py-2.5 px-3 font-bold uppercase tracking-wider text-right">Clicks</th>
                    <th className="py-2.5 px-3 font-bold uppercase tracking-wider text-right">Impr.</th>
                    <th className="py-2.5 px-4 font-bold uppercase tracking-wider text-right">Pos.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD5]">
                  {searchConsole.topKeywords.map((kw) => (
                    <tr key={kw.query} className="hover:bg-[#FAF9F7]">
                      <td className="py-2.5 px-4 font-medium text-[#141210] truncate max-w-[160px]">
                        {kw.query}
                      </td>
                      <td className="py-2.5 px-3 text-right font-tabular font-semibold">
                        {kw.clicks.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-tabular text-[#57534E]">
                        {kw.impressions.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-tabular text-[#57534E]">
                        {kw.position.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-8 text-center text-xs text-[#57534E]">
                No Search Console keyword data synced yet. Link a verified Search Console property to populate top queries.
              </div>
            )}
          </div>

          {/* Article Indexing & SEO Status */}
          <div className="lg:col-span-7 bg-white border border-[#E5DFD5] overflow-x-auto">
            <div className="px-4 py-3.5 border-b border-[#E5DFD5] flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#141210] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#6a24d2]" />
                <span>Article Indexing &amp; SEO Status</span>
              </h4>
              <span className="text-[11px] text-[#57534E] font-tabular">
                {topArticles.length} published URLs
              </span>
            </div>

            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF9F7] border-b border-[#E5DFD5] text-[#57534E]">
                <tr>
                  <th className="py-2.5 px-4 font-bold uppercase tracking-wider">Canonical URL</th>
                  <th className="py-2.5 px-3 font-bold uppercase tracking-wider">Meta Tags</th>
                  <th className="py-2.5 px-4 font-bold uppercase tracking-wider text-right">
                    Indexing / GSC
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD5]">
                {topArticles.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-[#57534E]">
                      No published articles available.
                    </td>
                  </tr>
                ) : (
                  topArticles.slice(0, 8).map((art) => {
                    const pathKey = `/post/${art.slug}`;
                    const gscRow = searchConsole?.pageMetrics[pathKey];
                    const hasSeoMeta = Boolean(art.seoTitle && art.seoDescription);
                    return (
                      <tr key={art.id} className="hover:bg-[#FAF9F7]">
                        <td className="py-2.5 px-4 max-w-[230px]">
                          <Link
                            to={pathKey}
                            className="font-medium text-[#141210] hover:text-[#6a24d2] block truncate"
                          >
                            {art.title}
                          </Link>
                          <span className="text-[11px] font-tabular text-[#57534E] block truncate">
                            {pathKey}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {hasSeoMeta ? (
                            <span className="text-emerald-700 font-semibold">Complete</span>
                          ) : (
                            <span className="text-amber-700 font-semibold">Needs Meta</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-tabular whitespace-nowrap">
                          {gscRow ? (
                            <span className="text-[#141210] font-semibold">
                              Indexed · {gscRow.clicks} clicks · #{gscRow.position.toFixed(1)}
                            </span>
                          ) : searchConsole?.status === 'linked' ? (
                            <span className="text-[#57534E]">Not in 28d GSC data</span>
                          ) : (
                            <span className="text-[#57534E]">Awaiting GSC link</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <GoogleSeoSettingsModal
        open={seoModalOpen}
        onClose={() => setSeoModalOpen(false)}
        onRefreshBootstrap={onRefreshBootstrap}
        onSaved={() => {
          void loadAnalyticsSnapshot();
        }}
      />
    </div>
  );
}

function MobileIcon() {
  return <Smartphone className="w-3.5 h-3.5 text-[#6a24d2]" />;
}
