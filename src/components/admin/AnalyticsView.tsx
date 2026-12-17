import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Globe,
  LineChart,
  Monitor,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  XCircle,
} from 'lucide-react';
import {
  extractGscVerificationContent,
  normalizeGa4MeasurementId,
} from '../GoogleIntegrationsHead.tsx';
import { DottedWorldMap } from './DottedWorldMap.tsx';
import { IndexingServiceAccountBox } from './IndexingServiceAccountBox.tsx';
import {
  formatFirestoreAdminError,
  getWorkspaceAccessToken,
  googleFirebaseSignIn,
} from '../../lib/firebase.ts';
import {
  runGa4DiagnosticEvent,
  type Ga4DiagnosticReport,
} from '../../lib/ga4Diagnostics.ts';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import {
  DEFAULT_SITE_SETTINGS,
  getAdminSettings,
  getAnalyticsPageVisits,
  saveAdminSettings,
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
  hasGoogleAdmin?: boolean;
  connectedGoogleEmail?: string | null;
  connectingGoogle?: boolean;
  onConnectGoogle?: () => Promise<void>;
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
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  return `${Math.floor(diffSec / 60)}m ago`;
}

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] font-tabular text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

export function AnalyticsView({
  articles,
  onEditArticle,
  onRefreshBootstrap,
  hasGoogleAdmin = false,
  connectedGoogleEmail = null,
  connectingGoogle = false,
  onConnectGoogle,
}: AnalyticsViewProps) {
  const [liveSessionsRaw, setLiveSessionsRaw] = useState<ActiveSessionRecord[]>([]);
  const [liveSessionsLoaded, setLiveSessionsLoaded] = useState(false);
  const [liveSessionsError, setLiveSessionsError] = useState('');
  const [pageVisits, setPageVisits] = useState<PageVisitRecord[]>([]);
  const [visitsLoaded, setVisitsLoaded] = useState(false);
  const [visitsError, setVisitsError] = useState('');
  const [loadingVisits, setLoadingVisits] = useState(true);
  const [showAllTopArticles, setShowAllTopArticles] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [ga4Input, setGa4Input] = useState('');
  const [gscTagInput, setGscTagInput] = useState('');
  const [gscUrlInput, setGscUrlInput] = useState('');
  const [savingSeo, setSavingSeo] = useState(false);
  const [seoSaved, setSeoSaved] = useState(false);
  const [seoError, setSeoError] = useState('');
  const [seoNeedsGoogleAuth, setSeoNeedsGoogleAuth] = useState(false);
  const [localConnectingGoogle, setLocalConnectingGoogle] = useState(false);
  const [testingGa4, setTestingGa4] = useState(false);
  const [ga4Report, setGa4Report] = useState<Ga4DiagnosticReport | null>(null);

  const [searchConsole, setSearchConsole] = useState<SearchConsoleOverview | null>(null);
  const [loadingGsc, setLoadingGsc] = useState(false);

  const [geoMode, setGeoMode] = useState<'countries' | 'cities'>('countries');
  const [geoSortBy, setGeoSortBy] = useState<'visits' | 'share' | 'name'>('visits');
  const [geoSortDir, setGeoSortDir] = useState<'asc' | 'desc'>('desc');
  const [analyticsError, setAnalyticsError] = useState('');

  const loadAnalyticsSnapshot = useCallback(async () => {
    setLoadingVisits(true);
    setAnalyticsError('');
    setVisitsError('');
    try {
      const visitsPromise = hasGoogleAdmin
        ? getAnalyticsPageVisits()
        : Promise.resolve<PageVisitRecord[] | null>(null);

      const [visitsResult, settingsResult] = await Promise.allSettled([
        visitsPromise,
        getAdminSettings({ fromServer: true }).catch(() => getAdminSettings()),
      ]);

      if (visitsResult.status === 'fulfilled') {
        if (visitsResult.value === null) {
          setPageVisits([]);
          setVisitsLoaded(false);
        } else {
          setPageVisits(visitsResult.value);
          setVisitsLoaded(true);
        }
      } else {
        const msg = formatFirestoreAdminError(visitsResult.reason).message;
        setVisitsError(msg);
        setAnalyticsError(msg);
        setVisitsLoaded(false);
      }

      if (settingsResult.status === 'fulfilled') {
        const settings = settingsResult.value;
        const resolvedGscUrl = settings.gscSiteUrl || DEFAULT_SITE_SETTINGS.gscSiteUrl || 'https://trendkhabar.com/';
        setSiteSettings(settings);
        setGa4Input(settings.ga4MeasurementId || '');
        setGscTagInput(settings.gscVerificationTag || '');
        setGscUrlInput(resolvedGscUrl);

        setLoadingGsc(true);
        const gsc = await fetchSearchConsoleOverview(
          resolvedGscUrl,
          getWorkspaceAccessToken(),
        );
        setSearchConsole(gsc);
      } else {
        setSeoError(formatFirestoreAdminError(settingsResult.reason).message);
      }
    } catch (err) {
      const msg = formatFirestoreAdminError(err).message;
      setVisitsError(msg);
      setAnalyticsError(msg);
      setVisitsLoaded(false);
    } finally {
      setLoadingVisits(false);
      setLoadingGsc(false);
    }
  }, [hasGoogleAdmin]);

  useEffect(() => {
    void loadAnalyticsSnapshot();
  }, [loadAnalyticsSnapshot]);

  useEffect(() => {
    if (hasGoogleAdmin) {
      setSeoNeedsGoogleAuth(false);
      setSeoError('');
    }
  }, [hasGoogleAdmin]);

  useEffect(() => {
    if (!hasGoogleAdmin) {
      setLiveSessionsRaw([]);
      setLiveSessionsLoaded(false);
      setLiveSessionsError('');
      return;
    }
    setLiveSessionsError('');
    const unsub = subscribeLiveSessions(
      (sessions) => {
        setLiveSessionsRaw(sessions);
        setLiveSessionsLoaded(true);
        setLiveSessionsError('');
      },
      (err) => {
        setLiveSessionsError(err.message);
        setLiveSessionsLoaded(false);
        setAnalyticsError(err.message);
      },
    );
    return () => unsub();
  }, [hasGoogleAdmin]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const liveUnavailable = !hasGoogleAdmin || Boolean(liveSessionsError);
  const visitsUnavailable = !hasGoogleAdmin || Boolean(visitsError);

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

  const publishedArticlesSorted = useMemo(
    () =>
      [...articles]
        .filter((a) => a.status === 'published')
        .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0)),
    [articles],
  );

  const totalPublishedArticleViews = useMemo(
    () =>
      publishedArticlesSorted.reduce(
        (sum, art) => sum + (art.hasViewData ? art.viewsCount : 0),
        0,
      ),
    [publishedArticlesSorted],
  );

  const topArticles = useMemo(
    () =>
      showAllTopArticles
        ? publishedArticlesSorted
        : publishedArticlesSorted.slice(0, 10),
    [publishedArticlesSorted, showAllTopArticles],
  );

  const toggleGeoSort = (col: 'visits' | 'share' | 'name') => {
    if (geoSortBy === col) {
      setGeoSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setGeoSortBy(col);
      setGeoSortDir(col === 'name' ? 'asc' : 'desc');
    }
  };

  const handleConnectGoogleInline = async () => {
    setLocalConnectingGoogle(true);
    setSeoError('');
    try {
      if (onConnectGoogle) {
        await onConnectGoogle();
      } else {
        await googleFirebaseSignIn();
      }
      setSeoNeedsGoogleAuth(false);
    } catch (err) {
      setSeoError(formatFirestoreAdminError(err).message);
      setSeoNeedsGoogleAuth(true);
    } finally {
      setLocalConnectingGoogle(false);
    }
  };

  const handleSaveGoogleSeo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteSettings) return;
    setSeoError('');
    setSeoNeedsGoogleAuth(false);
    setSeoSaved(false);

    const trimmedGa4 = ga4Input.trim();
    const parsedGa4 = normalizeGa4MeasurementId(trimmedGa4);
    const trimmedGscTag = gscTagInput.trim();
    const parsedGscToken = extractGscVerificationContent(trimmedGscTag);
    const cleanUrl = gscUrlInput.trim() || 'https://trendkhabar.com/';

    if (trimmedGa4 && !parsedGa4) {
      setSeoError('GA4 Measurement ID should follow the format G-XXXXXXXXXX.');
      return;
    }
    if (trimmedGscTag && !parsedGscToken) {
      setSeoError(
        'Enter a valid Google Search Console verification tag or token, or leave it empty if verified via DNS.',
      );
      return;
    }
    if (!/^(https?:\/\/.+|sc-domain:.+)$/i.test(cleanUrl)) {
      setSeoError('Site URL must start with https://, http://, or sc-domain:.');
      return;
    }

    setSavingSeo(true);
    try {
      const next: SiteSettings = {
        ...siteSettings,
        ga4MeasurementId: parsedGa4,
        gscVerificationTag: trimmedGscTag,
        gscSiteUrl: cleanUrl,
      };
      await saveAdminSettings(next);
      const persisted = await getAdminSettings({ fromServer: true }).catch(() => next);
      setSiteSettings(persisted);
      setGa4Input(persisted.ga4MeasurementId || '');
      setGscTagInput(persisted.gscVerificationTag || '');
      setGscUrlInput(persisted.gscSiteUrl || 'https://trendkhabar.com/');
      await invalidateSeoCache();
      await onRefreshBootstrap();
      setSeoSaved(true);
      void loadAnalyticsSnapshot();
      window.setTimeout(() => setSeoSaved(false), 3000);
    } catch (err) {
      const formatted = formatFirestoreAdminError(err);
      setSeoError(formatted.message);
      setSeoNeedsGoogleAuth(formatted.needsGoogleAuth);
    } finally {
      setSavingSeo(false);
    }
  };

  const handleRunGa4Diagnostic = async () => {
    setTestingGa4(true);
    try {
      const report = await runGa4DiagnosticEvent({
        savedMeasurementId: siteSettings?.ga4MeasurementId,
        draftMeasurementId: ga4Input,
        eventName: 'tk_admin_diagnostic',
      });
      setGa4Report(report);
    } finally {
      setTestingGa4(false);
    }
  };

  return (
    <div className="space-y-8">
      {analyticsError && (
        <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-2xl px-5 py-4 text-[15px] font-medium text-[#DC2626]">
          {analyticsError}
        </div>
      )}

      {/* LIVE TRAFFIC */}
      <section className="space-y-4">
        <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
          <div className="p-6 border-b border-[#E5E5EA] flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <span className="relative flex h-3.5 w-3.5 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#16A34A] opacity-60" />
                <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-[#16A34A]" />
              </span>
              <div>
                <div className="text-sm font-medium text-[#6E6E73]">
                  Live Visitors Right Now
                </div>
                <div className="text-[32px] font-bold font-tabular text-[#1D1D1F] leading-tight">
                  {liveUnavailable ? (
                    <span className="text-xl text-[#6E6E73]">Data unavailable</span>
                  ) : !liveSessionsLoaded ? (
                    <span className="text-xl text-[#6E6E73]">Loading...</span>
                  ) : (
                    activeSessions.length.toLocaleString()
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-8 font-tabular">
              <div>
                <span className="block text-sm text-[#6E6E73]">Reading Articles</span>
                <span className="text-xl font-semibold text-[#1D1D1F]">
                  {liveUnavailable
                    ? 'Data unavailable'
                    : !liveSessionsLoaded
                      ? '—'
                      : activeSessions.filter((s) => Boolean(s.articleSlug)).length.toLocaleString()}
                </span>
              </div>
              <div>
                <span className="block text-sm text-[#6E6E73]">Mobile / Desktop</span>
                <span className="text-xl font-semibold text-[#1D1D1F]">
                  {liveUnavailable
                    ? 'Data unavailable'
                    : !liveSessionsLoaded
                      ? '—'
                      : `${activeSessions.filter((s) => s.deviceType === 'Mobile').length.toLocaleString()} / ${activeSessions.filter((s) => s.deviceType === 'Desktop').length.toLocaleString()}`}
                </span>
              </div>
              <button
                type="button"
                disabled={loadingVisits}
                onClick={() => void loadAnalyticsSnapshot()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${loadingVisits ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {liveUnavailable ? (
            <div className="p-8 text-center text-[15px] text-[#6E6E73]">
              {!hasGoogleAdmin
                ? 'Live visitor telemetry is unavailable until an authorized Google publisher account is connected.'
                : `Data unavailable: ${liveSessionsError}`}
            </div>
          ) : !liveSessionsLoaded ? (
            <div className="p-8 text-center text-[15px] text-[#6E6E73]">
              Loading live reader telemetry from Firestore...
            </div>
          ) : activeSessions.length === 0 ? (
            <div className="p-8 text-center text-[15px] text-[#6E6E73]">
              No active visitors right now. Live reader activity appears here automatically.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
                  <tr>
                    <th className="py-3.5 px-5">Currently Reading</th>
                    <th className="py-3.5 px-4">Location</th>
                    <th className="py-3.5 px-4">Source</th>
                    <th className="py-3.5 px-4">Device</th>
                    <th className="py-3.5 px-5 text-right">Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
                  {activeSessions.slice(0, 10).map((sess) => (
                    <tr key={sess.id} className="hover:bg-[#F5F5F7]/60">
                      <td className="py-3.5 px-5 max-w-md">
                        <Link
                          to={sess.articleSlug ? `/post/${sess.articleSlug}` : sess.path || '/'}
                          className="font-medium text-[#1D1D1F] hover:text-[#0071E3] block truncate"
                        >
                          {sess.articleSlug
                            ? sess.articleTitle || sess.articleSlug
                            : sess.path === '/'
                              ? 'Homepage (/)'
                              : sess.path}
                        </Link>
                      </td>
                      <td className="py-3.5 px-4 text-[#6E6E73] whitespace-nowrap">
                        {sess.city}, {sess.country}
                      </td>
                      <td className="py-3.5 px-4 text-[#6E6E73] whitespace-nowrap">
                        {sess.source}
                      </td>
                      <td className="py-3.5 px-4 text-[#1D1D1F] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          {sess.deviceType === 'Mobile' ? (
                            <Smartphone className="w-4 h-4 text-[#0071E3]" />
                          ) : (
                            <Monitor className="w-4 h-4 text-[#0071E3]" />
                          )}
                          <span>{sess.deviceType}</span>
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right font-tabular text-[#15803D] font-medium whitespace-nowrap">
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

      {/* AUDIENCE LOCATIONS & SOURCES */}
      <section className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7">
            <DottedWorldMap
              countries={countryBreakdown}
              totalVisits={totalLoggedVisits}
              dataUnavailable={visitsUnavailable}
            />
          </div>

          <div className="lg:col-span-5 bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E5EA] flex items-center justify-between gap-3">
              <h3 className="text-xl font-semibold text-[#1D1D1F]">
                Top {geoMode === 'countries' ? 'Countries' : 'Cities'}
              </h3>
              <div className="inline-flex bg-[#F5F5F7] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setGeoMode('countries')}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium cursor-pointer ${
                    geoMode === 'countries'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Countries
                </button>
                <button
                  type="button"
                  onClick={() => setGeoMode('cities')}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium cursor-pointer ${
                    geoMode === 'cities'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Cities
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-x-auto max-h-[340px] overflow-y-auto">
              {visitsUnavailable ? (
                <div className="p-8 text-center text-[15px] text-[#6E6E73]">
                  Data unavailable. {!hasGoogleAdmin ? 'Connect an authorized Google publisher account to read location visits.' : visitsError}
                </div>
              ) : loadingVisits && !visitsLoaded ? (
                <div className="p-8 text-center text-[15px] text-[#6E6E73]">
                  Loading visitor locations...
                </div>
              ) : sortedGeoRows.length === 0 ? (
                <div className="p-8 text-center text-[15px] text-[#6E6E73]">
                  No location visits recorded yet.
                </div>
              ) : (
                <table className="w-full text-left">
                  <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73] sticky top-0">
                    <tr>
                      <th className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('name')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#1D1D1F]"
                        >
                          <span>{geoMode === 'countries' ? 'Country' : 'City'}</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                      <th className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('visits')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#1D1D1F]"
                        >
                          <span>Visits</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleGeoSort('share')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#1D1D1F]"
                        >
                          <span>Share</span>
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
                    {sortedGeoRows.slice(0, 12).map((row) => {
                      const label =
                        geoMode === 'countries'
                          ? `${row.country} (${row.countryCode})`
                          : `${'city' in row ? row.city : ''}, ${row.countryCode}`;
                      return (
                        <tr key={label} className="hover:bg-[#F5F5F7]/60">
                          <td className="py-3 px-4 font-medium text-[#1D1D1F] truncate max-w-[170px]">
                            {label}
                          </td>
                          <td className="py-3 px-3 text-right font-tabular font-semibold text-[#1D1D1F]">
                            {row.visits.toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-tabular text-[#6E6E73]">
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

        {/* Traffic Sources + Device Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
              <h3 className="text-xl font-semibold text-[#1D1D1F]">Traffic Sources</h3>
              <span className="text-sm text-[#6E6E73]">Where readers come from</span>
            </div>
            {visitsUnavailable ? (
              <p className="text-[15px] text-[#6E6E73] py-2">
                Data unavailable.
              </p>
            ) : loadingVisits && !visitsLoaded ? (
              <p className="text-[15px] text-[#6E6E73] py-2">Loading traffic sources...</p>
            ) : trafficSources.length === 0 ? (
              <p className="text-[15px] text-[#6E6E73] py-2">No visits recorded yet.</p>
            ) : (
              <div className="space-y-3.5">
                {trafficSources.map((src) => (
                  <div key={src.source} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[15px]">
                      <span className="font-medium text-[#1D1D1F]">{src.source}</span>
                      <span className="font-tabular text-[#6E6E73]">
                        {src.count.toLocaleString()} ({src.pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#F5F5F7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0071E3]"
                        style={{ width: `${Math.max(4, src.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
              <h3 className="text-xl font-semibold text-[#1D1D1F]">Devices</h3>
              <span className="text-sm text-[#6E6E73]">Mobile vs Desktop</span>
            </div>
            {visitsUnavailable ? (
              <p className="text-[15px] text-[#6E6E73] py-2">
                Data unavailable.
              </p>
            ) : loadingVisits && !visitsLoaded ? (
              <p className="text-[15px] text-[#6E6E73] py-2">Loading device data...</p>
            ) : totalLoggedVisits === 0 ? (
              <p className="text-[15px] text-[#6E6E73] py-2">No visits recorded yet.</p>
            ) : (
              <div className="space-y-4 pt-1">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[15px]">
                    <span className="inline-flex items-center gap-2 font-medium text-[#1D1D1F]">
                      <Smartphone className="w-4 h-4 text-[#0071E3]" />
                      <span>Mobile</span>
                    </span>
                    <span className="font-tabular text-[#6E6E73]">
                      {deviceSplit.mobile.toLocaleString()} ({deviceSplit.mobilePct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-[#F5F5F7] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0071E3]"
                      style={{
                        width: `${deviceSplit.mobile > 0 ? Math.max(4, deviceSplit.mobilePct) : 0}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[15px]">
                    <span className="inline-flex items-center gap-2 font-medium text-[#1D1D1F]">
                      <Monitor className="w-4 h-4 text-[#1D1D1F]" />
                      <span>Desktop</span>
                    </span>
                    <span className="font-tabular text-[#6E6E73]">
                      {deviceSplit.desktop.toLocaleString()} ({deviceSplit.desktopPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-[#F5F5F7] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#1D1D1F]"
                      style={{
                        width: `${deviceSplit.desktop > 0 ? Math.max(4, deviceSplit.desktopPct) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* TOP PERFORMING ARTICLES */}
      <section className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5E5EA] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xl font-semibold text-[#1D1D1F]">Top Performing Articles</h3>
            <p className="text-sm text-[#6E6E73] mt-0.5 font-tabular">
              {publishedArticlesSorted.length.toLocaleString()} published articles ·{' '}
              {totalPublishedArticleViews.toLocaleString()} total article views
              {visitsLoaded && !visitsUnavailable
                ? ` · ${totalLoggedVisits.toLocaleString()} logged page visits`
                : ''}
            </p>
          </div>
          {publishedArticlesSorted.length > 10 && (
            <button
              type="button"
              onClick={() => setShowAllTopArticles((prev) => !prev)}
              className="min-h-[36px] px-3.5 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
            >
              {showAllTopArticles
                ? 'Show top 10'
                : `Show all (${publishedArticlesSorted.length.toLocaleString()})`}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
              <tr>
                <th className="py-3.5 px-5">Article</th>
                <th className="py-3.5 px-4 text-right">Article Views</th>
                <th className="py-3.5 px-4 text-right">Live Now</th>
                <th className="py-3.5 px-4 text-right">Avg Time</th>
                <th className="py-3.5 px-4">Top Source</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
              {topArticles.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#6E6E73]">
                    No published articles yet.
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
                  const topSource = visitsUnavailable
                    ? 'Data unavailable'
                    : articleMetricsMap.topSourceBySlug.get(art.slug) || '—';

                  return (
                    <tr key={art.id} className="hover:bg-[#F5F5F7]/60">
                      <td className="py-3.5 px-5 max-w-sm">
                        <Link
                          to={`/post/${art.slug}`}
                          className="font-medium text-[#1D1D1F] hover:text-[#0071E3] block truncate"
                        >
                          {art.title}
                        </Link>
                        <div className="text-[13px] text-[#6E6E73]">
                          {art.categoryName || 'News'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-tabular font-semibold text-[#1D1D1F] whitespace-nowrap">
                        {art.hasViewData ? (
                          art.viewsCount.toLocaleString()
                        ) : (
                          <span className="text-[13px] font-normal text-[#86868B]">
                            No view data recorded
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-tabular whitespace-nowrap">
                        {liveUnavailable ? (
                          <span className="text-[13px] text-[#86868B]">Data unavailable</span>
                        ) : liveReaders > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D]">
                            <span className="w-2 h-2 rounded-full bg-[#16A34A]" />
                            {liveReaders.toLocaleString()}
                          </span>
                        ) : (
                          <span className="text-[#86868B]">0</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-tabular text-[#6E6E73] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 justify-end">
                          <Clock className="w-3.5 h-3.5" />
                          {visitsUnavailable ? 'Data unavailable' : formatDwellSeconds(avgDwell)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-[#1D1D1F] whitespace-nowrap">
                        {topSource}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            to={`/post/${art.slug}`}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#0071E3]"
                            ariaLabel={`Open ${art.title}`}
                          >
                            <ExternalLink className="w-4 h-4" />
                          </Link>
                          {onEditArticle && (
                            <button
                              type="button"
                              onClick={() => onEditArticle(art)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
                              aria-label={`Edit ${art.title}`}
                            >
                              <Edit3 className="w-4 h-4" />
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

      {/* GOOGLE ANALYTICS & SEARCH CONSOLE SETTINGS */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSaveGoogleSeo}
          className="lg:col-span-6 bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5"
        >
          <div className="pb-3 border-b border-[#E5E5EA] flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-xl font-semibold text-[#1D1D1F]">
                Google Analytics &amp; Search Console
              </h3>
              <p className="text-sm text-[#6E6E73] mt-1">
                Configure your GA4 Measurement ID and Search Console property URL. Changes apply to all public pages right away.
              </p>
            </div>
            {hasGoogleAdmin && (
              <span
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#15803D] shrink-0"
                title={connectedGoogleEmail || 'Authorized Google account connected'}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Google Connected</span>
              </span>
            )}
          </div>

          {!hasGoogleAdmin && !seoError && (
            <div className="bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-4 py-3 text-sm text-[#9A3412] flex flex-wrap items-center justify-between gap-3">
              <span>
                Connect an authorized Google admin account once (<code>aribashbz@gmail.com</code> or{' '}
                <code>admin@trendkhabar.com</code>) to save SEO settings to Cloud Firestore.
              </span>
              <button
                type="button"
                disabled={connectingGoogle || localConnectingGoogle}
                onClick={() => void handleConnectGoogleInline()}
                className="min-h-[36px] px-3.5 rounded-lg text-sm font-medium bg-white border border-[#FED7AA] text-[#9A3412] hover:bg-[#FFEDD5] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {connectingGoogle || localConnectingGoogle ? 'Connecting...' : 'Connect Google'}
              </button>
            </div>
          )}

          {seoError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm font-medium text-[#DC2626] space-y-2.5">
              <div>{seoError}</div>
              {seoNeedsGoogleAuth && (
                <button
                  type="button"
                  disabled={connectingGoogle || localConnectingGoogle}
                  onClick={() => void handleConnectGoogleInline()}
                  className="inline-flex items-center min-h-[36px] px-3.5 rounded-lg text-sm font-medium bg-white border border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
                >
                  {connectingGoogle || localConnectingGoogle
                    ? 'Connecting...'
                    : 'Connect Authorized Google Account'}
                </button>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="analytics-ga4-id"
              className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
            >
              <LineChart className="w-4 h-4 text-[#0071E3]" />
              <span>Google Analytics 4 (GA4) ID</span>
            </label>
            <input
              id="analytics-ga4-id"
              type="text"
              value={ga4Input}
              onChange={(e) => setGa4Input(e.target.value)}
              placeholder="G-XXXXXXXXXX"
              className={inputClass}
            />
          </div>

          <div>
            <label
              htmlFor="analytics-gsc-url"
              className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
            >
              <Globe className="w-4 h-4 text-[#0071E3]" />
              <span>Search Console Property URL</span>
            </label>
            <input
              id="analytics-gsc-url"
              type="text"
              value={gscUrlInput}
              onChange={(e) => setGscUrlInput(e.target.value)}
              placeholder="https://trendkhabar.com/"
              className={inputClass}
            />
            <p className="text-[13px] text-[#6E6E73] mt-1">
              Domain ownership verified via DNS provider.
            </p>
          </div>

          <div>
            <label
              htmlFor="analytics-gsc-tag"
              className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
            >
              <Search className="w-4 h-4 text-[#0071E3]" />
              <span>Search Console Verification Meta Tag (Optional)</span>
            </label>
            <input
              id="analytics-gsc-tag"
              type="text"
              value={gscTagInput}
              onChange={(e) => setGscTagInput(e.target.value)}
              placeholder="Optional — not required for DNS-verified properties"
              className={inputClass}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={savingSeo || !siteSettings}
              className="min-h-[44px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
            >
              {savingSeo ? 'Saving...' : 'Save SEO Settings'}
            </button>
            {seoSaved && (
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#15803D] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3.5 py-2">
                <Check className="w-4 h-4" />
                <span>Settings Saved</span>
              </span>
            )}
          </div>
        </form>

        <div className="lg:col-span-6 space-y-6">
          <section className="rounded-2xl border border-[#E5E5EA] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
              <div>
                <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                  <Activity className="w-5 h-5 text-[#0071E3]" />
                  <span>GA4 Diagnostic Event Tester</span>
                </h3>
                <p className="text-sm text-[#6E6E73] mt-1">
                  Send a test event with <code>debug_mode</code> enabled to confirm your GA4 tag loads and fires in production.
                </p>
              </div>
              <button
                type="button"
                disabled={testingGa4 || !siteSettings}
                onClick={() => void handleRunGa4Diagnostic()}
                className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                <span>{testingGa4 ? 'Testing...' : 'Send Test Event'}</span>
              </button>
            </div>

            {!ga4Report ? (
              <div className="rounded-xl bg-[#F5F5F7] px-4 py-3.5 text-sm text-[#6E6E73] leading-relaxed">
                {siteSettings?.ga4MeasurementId ? (
                  <>
                    Active Measurement ID:{' '}
                    <span className="font-tabular font-semibold text-[#1D1D1F]">
                      {siteSettings.ga4MeasurementId}
                    </span>
                    . Click <span className="font-medium text-[#1D1D1F]">Send Test Event</span> to verify script injection,{' '}
                    <code>dataLayer</code> dispatch, and outgoing analytics collection.
                  </>
                ) : (
                  'Save a valid GA4 Measurement ID (G-XXXXXXXXXX) on the left, then click Send Test Event to verify collection.'
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  className={`rounded-xl border px-4 py-3 text-sm font-medium ${
                    ga4Report.overallStatus === 'pass'
                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
                      : ga4Report.overallStatus === 'warn'
                        ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                  }`}
                >
                  <div>{ga4Report.summary}</div>
                  <div className="text-[12px] font-tabular opacity-85 mt-1">
                    Event: {ga4Report.eventName} · Host: {ga4Report.hostname} ·{' '}
                    {new Date(ga4Report.timestampIso).toLocaleTimeString()}
                  </div>
                </div>

                <ul className="divide-y divide-[#E5E5EA] rounded-xl border border-[#E5E5EA]">
                  {ga4Report.checks.map((chk) => (
                    <li key={chk.id} className="px-4 py-3 flex items-start gap-3 text-sm">
                      {chk.status === 'pass' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                      ) : chk.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-[#1D1D1F]">{chk.label}</div>
                        <div className="text-[#6E6E73] text-[13px] mt-0.5 leading-relaxed break-words">
                          {chk.detail}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <IndexingServiceAccountBox />
        </div>
      </section>

      {/* SEARCH CONSOLE PERFORMANCE (Shown clearly when connected) */}
      {searchConsole?.status === 'linked' && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Google Clicks (28d)', value: searchConsole.totalClicks.toLocaleString() },
              { label: 'Impressions (28d)', value: searchConsole.totalImpressions.toLocaleString() },
              { label: 'Average CTR', value: `${(searchConsole.averageCtr * 100).toFixed(2)}%` },
              {
                label: 'Average Position',
                value:
                  searchConsole.averagePosition > 0
                    ? searchConsole.averagePosition.toFixed(1)
                    : '—',
              },
            ].map((metric) => (
              <div
                key={metric.label}
                className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div className="text-sm font-medium text-[#6E6E73]">{metric.label}</div>
                <div className="text-[28px] font-bold font-tabular text-[#1D1D1F] mt-1">
                  {metric.value}
                </div>
              </div>
            ))}
          </div>

          {searchConsole.topKeywords.length > 0 && (
            <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-x-auto">
              <div className="px-6 py-4 border-b border-[#E5E5EA] flex items-center justify-between">
                <h3 className="text-xl font-semibold text-[#1D1D1F]">Top Google Searches</h3>
                <span className="text-sm text-[#6E6E73]">
                  {loadingGsc ? 'Refreshing...' : 'Last 28 days'}
                </span>
              </div>
              <table className="w-full text-left">
                <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
                  <tr>
                    <th className="py-3.5 px-5">Search Query</th>
                    <th className="py-3.5 px-4 text-right">Clicks</th>
                    <th className="py-3.5 px-4 text-right">Impressions</th>
                    <th className="py-3.5 px-5 text-right">Position</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
                  {searchConsole.topKeywords.map((kw) => (
                    <tr key={kw.query} className="hover:bg-[#F5F5F7]/60">
                      <td className="py-3.5 px-5 font-medium text-[#1D1D1F]">{kw.query}</td>
                      <td className="py-3.5 px-4 text-right font-tabular font-semibold text-[#1D1D1F]">
                        {kw.clicks.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-right font-tabular text-[#6E6E73]">
                        {kw.impressions.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-5 text-right font-tabular text-[#6E6E73]">
                        {kw.position.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
