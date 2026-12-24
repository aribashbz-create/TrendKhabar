import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCheck,
  Globe,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import { DottedWorldMap, type CountryVisitDatum } from './DottedWorldMap.tsx';
import {
  fetchAdminSeoReports,
  fetchGa4RealtimeReport,
  fetchGoogleIntegrationHealth,
  submitSitemapsManually,
  syncAdminSeoReports,
} from '../../lib/indexingClient.ts';
import { analyzeInternalLinking } from '../../lib/internalLinking.ts';
import { subscribeLiveSessions } from '../../lib/newsStore.ts';
import { runPrePublishSeoAudit, type PrePublishSeoAuditReport } from '../../lib/seoChecklist.ts';
import type {
  ActiveSessionRecord,
  Article,
  Category,
  ConnectionStatusKind,
  GoogleEnvVarName,
  GoogleIntegrationHealth,
  Ga4PeriodStats,
  Ga4RealtimeSnapshot,
  ReportSectionStatus,
  SeoDashboardReport,
} from '../../types/news.ts';

interface AnalyticsViewProps {
  articles: Article[];
  categories?: Category[];
  onEditArticle?: (article: Article) => void;
  onRefreshBootstrap: () => Promise<void>;
  hasGoogleAdmin?: boolean;
  seoReport?: SeoDashboardReport | null;
  onSeoReportUpdated?: (report: SeoDashboardReport) => void;
  liveSessions?: ActiveSessionRecord[];
}

type TrafficPeriod = 'today' | '7d' | '28d';
type IndexingFilter = 'all' | 'indexed' | 'issues' | 'pending';

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0s';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

const REQUIRED_ENV_VARS: GoogleEnvVarName[] = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_REFRESH_TOKEN',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GA4_PROPERTY_ID',
  'GA4_MEASUREMENT_ID',
  'GSC_SITE_URL',
  'CRON_SECRET',
  'APP_URL',
];

function getConnectionBadgeMeta(status?: ConnectionStatusKind): {
  label: string;
  className: string;
  kind: 'ok' | 'warn' | 'error';
} {
  switch (status) {
    case 'connected':
      return { label: 'Connected', className: 'text-[#15803D]', kind: 'ok' };
    case 'invalid_credentials':
      return { label: 'Invalid Credentials', className: 'text-[#DC2626]', kind: 'error' };
    case 'permission_denied':
      return { label: 'Permission Denied', className: 'text-[#DC2626]', kind: 'error' };
    case 'api_unavailable':
      return { label: 'API Unavailable', className: 'text-[#B45309]', kind: 'warn' };
    case 'error':
      return { label: 'Error', className: 'text-[#DC2626]', kind: 'error' };
    case 'unconfigured':
    default:
      return { label: 'Missing Config', className: 'text-[#B45309]', kind: 'warn' };
  }
}

function getSectionStatusLabel(status: ReportSectionStatus): string {
  switch (status) {
    case 'ok':
      return 'Connected';
    case 'unconfigured':
      return 'Missing configuration';
    case 'invalid_credentials':
      return 'Invalid credentials';
    case 'permission_denied':
      return 'Permission denied';
    case 'api_unavailable':
      return 'API unavailable';
    case 'not_synced':
      return 'Connected — awaiting first sync';
    case 'error':
    default:
      return 'Error';
  }
}

function SectionStatusBanner({ status, message }: { status: ReportSectionStatus; message?: string }) {
  if (status === 'ok') return null;
  const isError = status === 'invalid_credentials' || status === 'permission_denied' || status === 'error';
  const boxClass = isError
    ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
    : status === 'not_synced'
      ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
      : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]';

  return (
    <div className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${boxClass}`}>
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <span className="font-semibold">{getSectionStatusLabel(status)}:</span>{' '}
        <span>{message || 'Run "Sync Google Data" after verifying configuration.'}</span>
      </div>
    </div>
  );
}

export function AnalyticsView({
  articles,
  categories = [],
  onEditArticle,
  hasGoogleAdmin = false,
  seoReport: initialSeoReport,
  onSeoReportUpdated,
  liveSessions: externalLiveSessions,
}: AnalyticsViewProps) {
  const [activeSection, setActiveSection] = useState<'all' | 'live' | 'traffic' | 'search' | 'indexing'>('all');
  const [trafficPeriod, setTrafficPeriod] = useState<TrafficPeriod>('28d');
  const [indexingFilter, setIndexingFilter] = useState<IndexingFilter>('all');
  const [articleSearchQuery, setArticleSearchQuery] = useState('');

  const [report, setReport] = useState<SeoDashboardReport | null>(initialSeoReport || null);
  const [syncingFull, setSyncingFull] = useState(false);
  const [submittingSitemaps, setSubmittingSitemaps] = useState(false);
  const [runningChecklist, setRunningChecklist] = useState(false);
  const [prePublishAudit, setPrePublishAudit] = useState<PrePublishSeoAuditReport | null>(null);
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const [health, setHealth] = useState<GoogleIntegrationHealth | null>(null);
  const [healthError, setHealthError] = useState('');
  const [_loadingHealth, setLoadingHealth] = useState(true);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const [realtime, setRealtime] = useState<Ga4RealtimeSnapshot | null>(null);
  const [realtimeError, setRealtimeError] = useState('');
  const [refreshingRealtime, setRefreshingRealtime] = useState(false);
  const [realtimeCountdown, setRealtimeCountdown] = useState(30);

  const [internalLiveSessions, setInternalLiveSessions] = useState<ActiveSessionRecord[]>([]);
  const liveSessions = externalLiveSessions ?? internalLiveSessions;

  useEffect(() => {
    if (initialSeoReport) {
      setReport(initialSeoReport);
    }
  }, [initialSeoReport]);

  useEffect(() => {
    if (!hasGoogleAdmin || initialSeoReport) return;
    let active = true;
    fetchAdminSeoReports()
      .then((data) => {
        if (!active) return;
        setReport(data);
        onSeoReportUpdated?.(data);
      })
      .catch((err) => {
        if (!active) return;
        setActionError(err instanceof Error ? err.message : 'Unable to load cached SEO reports.');
      });
    return () => {
      active = false;
    };
  }, [hasGoogleAdmin, initialSeoReport, onSeoReportUpdated]);

  const refreshHealth = useCallback(async () => {
    setLoadingHealth(true);
    setHealthError('');
    try {
      const data = await fetchGoogleIntegrationHealth();
      setHealth(data);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to check Google integration health.');
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    if (!hasGoogleAdmin) return;
    void refreshHealth();
  }, [hasGoogleAdmin, refreshHealth]);

  useEffect(() => {
    // Skip opening a second activeSessions listener when AdminDashboardPage already provides it
    if (!hasGoogleAdmin || externalLiveSessions !== undefined) return;
    const unsub = subscribeLiveSessions(
      (sessions) => setInternalLiveSessions(sessions),
      () => setInternalLiveSessions([])
    );
    return () => unsub();
  }, [hasGoogleAdmin, externalLiveSessions]);

  const activeFirstPartyUsers = useMemo(() => {
    const cutoff = Date.now() - 90_000;
    return liveSessions.filter((s) => s.lastSeenMs > cutoff).length;
  }, [liveSessions]);

  const realtimeAutoPollPaused =
    realtime?.status === 'unconfigured' ||
    realtime?.status === 'invalid_credentials' ||
    realtime?.status === 'permission_denied';

  const refreshRealtime = useCallback(async () => {
    setRefreshingRealtime(true);
    setRealtimeError('');
    try {
      const data = await fetchGa4RealtimeReport();
      setRealtime(data);
      setRealtimeCountdown(30);
    } catch (err) {
      setRealtimeError(err instanceof Error ? err.message : 'Unable to reach GA4 Realtime endpoint.');
    } finally {
      setRefreshingRealtime(false);
    }
  }, []);

  useEffect(() => {
    if (!hasGoogleAdmin) return;
    void refreshRealtime();
  }, [hasGoogleAdmin, refreshRealtime]);

  useEffect(() => {
    if (!hasGoogleAdmin || realtimeAutoPollPaused) return;
    const interval = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshRealtime();
    }, 30_000);

    const countdownTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setRealtimeCountdown((prev) => (prev <= 1 ? 30 : prev - 1));
    }, 1000);

    return () => {
      window.clearInterval(interval);
      window.clearInterval(countdownTimer);
    };
  }, [hasGoogleAdmin, realtimeAutoPollPaused, refreshRealtime]);

  const handleRunFullSync = async () => {
    setSyncingFull(true);
    setActionNotice('');
    setActionError('');
    try {
      const updated = await syncAdminSeoReports();
      setReport(updated);
      onSeoReportUpdated?.(updated);
      await refreshHealth();
      const failures: string[] = [];
      if (updated.traffic.status !== 'ok') failures.push(`GA4 Traffic (${getSectionStatusLabel(updated.traffic.status)})`);
      if (updated.search.status !== 'ok') failures.push(`Search Analytics (${getSectionStatusLabel(updated.search.status)})`);
      if (updated.indexing.status !== 'ok') failures.push(`URL Inspection (${getSectionStatusLabel(updated.indexing.status)})`);
      if (updated.sitemaps.status !== 'ok') failures.push(`Sitemaps (${getSectionStatusLabel(updated.sitemaps.status)})`);

      if (failures.length === 0) {
        setActionNotice('Full SEO & Analytics sync completed successfully.');
        setTimeout(() => setActionNotice(''), 4000);
      } else {
        setActionError(`Sync finished with issues: ${failures.join(', ')}.`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Sync failed. Check Google service account credentials.');
    } finally {
      setSyncingFull(false);
    }
  };

  const handleSubmitSitemaps = async () => {
    setSubmittingSitemaps(true);
    setActionNotice('');
    setActionError('');
    try {
      const res = await submitSitemapsManually('manual-admin-trigger');
      if (res.ok && res.entry) {
        if (report) {
          const next: SeoDashboardReport = {
            ...report,
            sitemaps: {
              ...report.sitemaps,
              recentSubmissions: [res.entry, ...report.sitemaps.recentSubmissions.slice(0, 49)],
            },
          };
          setReport(next);
          onSeoReportUpdated?.(next);
        }
        setActionNotice('Sitemaps submitted to Google Search Console successfully.');
        setTimeout(() => setActionNotice(''), 4000);
      } else {
        setActionError('Sitemap submission request did not succeed.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to submit sitemaps.');
    } finally {
      setSubmittingSitemaps(false);
    }
  };

  const handleRunPrePublishChecklist = async () => {
    setRunningChecklist(true);
    setActionError('');
    try {
      const auditResult = await runPrePublishSeoAudit(window.location.origin);
      setPrePublishAudit(auditResult);
      setActionNotice(
        `Pre-Publish SEO Audit finished: ${auditResult.passedCount}/${auditResult.totalChecks} checks PASSED.`,
      );
      setTimeout(() => setActionNotice(''), 5000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to run pre-publish audit.');
    } finally {
      setRunningChecklist(false);
    }
  };

  const internalLinkingReport = useMemo(() => {
    return analyzeInternalLinking({
      posts: articles,
      categories,
      siteOrigin: 'https://www.trendkhabar.com',
    });
  }, [articles, categories]);

  const copyServiceAccountEmail = () => {
    if (!health?.serviceAccountEmail) return;
    void navigator.clipboard.writeText(health.serviceAccountEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2500);
  };

  const unindexedOlderArticles = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    return articles.filter((art) => {
      if (art.status !== 'published') return false;
      const pubMs = art.publishedAt ? new Date(art.publishedAt).getTime() : 0;
      if (!pubMs || now - pubMs < sevenDaysMs) return false;
      const item = report?.indexing.items.find(
        (i) => i.slug === art.slug || i.url.endsWith(`/${art.slug}`)
      );
      return !item || item.status !== 'indexed';
    });
  }, [articles, report]);

  const sitemapsWithErrors = useMemo(() => {
    return report?.sitemaps.items.filter((s) => s.errors > 0 || s.warnings > 0) || [];
  }, [report]);

  const activePeriodStats: Ga4PeriodStats | null = useMemo(() => {
    if (!report?.traffic?.periods) return null;
    if (trafficPeriod === 'today') return report.traffic.periods.today;
    if (trafficPeriod === '7d') return report.traffic.periods.last7d;
    return report.traffic.periods.last28d;
  }, [report, trafficPeriod]);

  const articlesWithInspection = useMemo(() => {
    const published = articles.filter((a) => a.status === 'published');
    return published.map((art) => {
      const item = report?.indexing.items.find(
        (i) => i.slug === art.slug || i.url.endsWith(`/${art.slug}`)
      );
      const searchData = report?.search.topPages.find((p) => p.page.includes(art.slug));
      const status = item?.status || 'pending';
      return {
        article: art,
        inspection: item || null,
        searchClicks: searchData?.clicks ?? 0,
        searchImpressions: searchData?.impressions ?? 0,
        status,
      };
    });
  }, [articles, report]);

  const filteredArticles = useMemo(() => {
    return articlesWithInspection.filter((item) => {
      if (indexingFilter === 'indexed' && item.status !== 'indexed') return false;
      if (
        indexingFilter === 'issues' &&
        item.status !== 'errors' &&
        item.status !== 'crawled-not-indexed'
      )
        return false;
      if (indexingFilter === 'pending' && item.status !== 'pending' && item.status !== 'discovered-not-indexed')
        return false;

      if (articleSearchQuery.trim()) {
        const q = articleSearchQuery.toLowerCase().trim();
        return (
          item.article.title.toLowerCase().includes(q) ||
          item.article.slug.toLowerCase().includes(q) ||
          item.article.categoryName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [articlesWithInspection, indexingFilter, articleSearchQuery]);

  const mapCountryData: CountryVisitDatum[] = useMemo(() => {
    const list = report?.traffic.countries || [];
    const maxViews = Math.max(1, ...list.map((c) => c.views));
    return list.map((c) => ({
      country: c.country,
      countryCode: c.countryCode,
      visits: c.views,
      sharePct: (c.views / maxViews) * 100,
    }));
  }, [report]);

  const totalFirstPartyViews = useMemo(() => {
    return articles.reduce((sum, a) => sum + (a.viewsCount || 0), 0);
  }, [articles]);

  const oauthAnyConfigured = useMemo(
    () =>
      Boolean(
        health?.envDiagnostics?.GOOGLE_OAUTH_CLIENT_ID ||
          health?.envDiagnostics?.GOOGLE_OAUTH_CLIENT_SECRET ||
          health?.envDiagnostics?.GOOGLE_OAUTH_REFRESH_TOKEN,
      ),
    [health],
  );

  const healthIssues = useMemo(() => {
    const issues: string[] = [];
    if (healthError) {
      issues.push(healthError);
    }
    if (!health) return issues;
    const usingOAuth = health.authMode === 'oauth' || Boolean(health.oauthConfigured);
    if (usingOAuth || oauthAnyConfigured) {
      if (health.oauthValid === false) {
        issues.push(health.oauthError || 'Google OAuth 2.0 credentials are invalid or incomplete.');
      }
    }
    if (!usingOAuth) {
      if (!health.serviceAccountConfigured) {
        issues.push(
          health.oauthError ||
            'Configure Google OAuth 2.0 secrets (GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN) or legacy GOOGLE_SERVICE_ACCOUNT_JSON.',
        );
      } else if (health.serviceAccountValid === false) {
        issues.push(health.serviceAccountError || 'GOOGLE_SERVICE_ACCOUNT_JSON is invalid.');
      }
    }
    if (health.ga4Status !== 'connected') {
      issues.push(health.ga4Message || 'GA4 property is not connected.');
    }
    if (health.gscStatus !== 'connected') {
      issues.push(health.gscMessage || 'Search Console property is not connected.');
    }
    return Array.from(new Set(issues));
  }, [health, healthError, oauthAnyConfigured]);

  const ga4TrafficOk = report?.traffic.status === 'ok';
  const gscSearchOk = report?.search.status === 'ok';
  const ga4RealtimeOk = realtime?.status === 'ok' && !realtimeError;
  const ga4Badge = getConnectionBadgeMeta(health?.ga4Status);
  const gscBadge = getConnectionBadgeMeta(health?.gscStatus);

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[#E5E5EA]">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#1D1D1F]">
            Analytics &amp; SEO
          </h2>
          <p className="text-sm text-[#6E6E73] mt-0.5">
            Realtime Google Analytics 4 tracking, Search Console crawling, and XML sitemaps.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submittingSitemaps}
            onClick={() => void handleSubmitSitemaps()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] transition-colors cursor-pointer disabled:opacity-50"
          >
            <Send className={`w-3.5 h-3.5 ${submittingSitemaps ? 'animate-pulse text-[#0071E3]' : 'text-[#6E6E73]'}`} />
            <span>{submittingSitemaps ? 'Submitting...' : 'Submit Sitemaps'}</span>
          </button>

          <button
            type="button"
            disabled={syncingFull}
            onClick={() => void handleRunFullSync()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors cursor-pointer shadow-xs disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingFull ? 'animate-spin' : ''}`} />
            <span>{syncingFull ? 'Syncing...' : 'Sync Google Data'}</span>
          </button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-sm font-medium text-[#15803D] flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{actionNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionNotice('')}
            className="text-[#15803D] hover:opacity-75 cursor-pointer text-xs"
          >
            Dismiss
          </button>
        </div>
      )}
      {actionError && (
        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm font-medium text-[#DC2626] flex items-center justify-between">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{actionError}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="text-[#DC2626] hover:opacity-75 cursor-pointer text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      {(unindexedOlderArticles.length > 0 || sitemapsWithErrors.length > 0) && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-2">
          <div className="flex items-center gap-2 text-[#92400E] font-semibold text-base">
            <AlertTriangle className="w-5 h-5 text-[#D97706] shrink-0" />
            <span>Indexing Attention Required</span>
          </div>

          <div className="text-sm text-[#78350F] space-y-1 pl-7">
            {unindexedOlderArticles.length > 0 && (
              <p>
                <strong className="font-semibold">{unindexedOlderArticles.length} published article(s)</strong> over 7 days old have not been indexed by Google (e.g., &ldquo;{unindexedOlderArticles[0].title}&rdquo;). Review the Indexing table below for crawl verdicts and issues.
              </p>
            )}
            {sitemapsWithErrors.length > 0 && (
              <p>
                Google Search Console reported errors or warnings for{' '}
                {sitemapsWithErrors.map((s) => s.path).join(', ')}.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 p-1 bg-[#F5F5F7] rounded-xl border border-[#E5E5EA] overflow-x-auto text-sm font-medium">
        <button
          type="button"
          onClick={() => setActiveSection('all')}
          className={`min-h-[34px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            activeSection === 'all'
              ? 'bg-white text-[#1D1D1F] shadow-xs'
              : 'text-[#6E6E73] hover:text-[#1D1D1F]'
          }`}
        >
          All Sections
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('live')}
          className={`min-h-[34px] px-3.5 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
            activeSection === 'live'
              ? 'bg-white text-[#1D1D1F] shadow-xs'
              : 'text-[#6E6E73] hover:text-[#1D1D1F]'
          }`}
        >
          <span className="w-2 h-2 rounded-full bg-[#16A34A] animate-pulse" />
          <span>Live Readers</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('traffic')}
          className={`min-h-[34px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            activeSection === 'traffic'
              ? 'bg-white text-[#1D1D1F] shadow-xs'
              : 'text-[#6E6E73] hover:text-[#1D1D1F]'
          }`}
        >
          Traffic &amp; Audience
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('search')}
          className={`min-h-[34px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            activeSection === 'search'
              ? 'bg-white text-[#1D1D1F] shadow-xs'
              : 'text-[#6E6E73] hover:text-[#1D1D1F]'
          }`}
        >
          Search Console (GSC)
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('indexing')}
          className={`min-h-[34px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            activeSection === 'indexing'
              ? 'bg-white text-[#1D1D1F] shadow-xs'
              : 'text-[#6E6E73] hover:text-[#1D1D1F]'
          }`}
        >
          Indexing &amp; Sitemaps
        </button>
      </div>

      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] flex items-center justify-center text-[#0071E3]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1D1D1F]">
                Google Services Connection Health
              </h3>
              <p className="text-xs text-[#6E6E73]">
                Server-side Google OAuth 2.0 / service account credentials &amp; permissions status.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#6E6E73]">
            <span>Last successful sync:</span>
            <span className="font-semibold text-[#1D1D1F]">
              {report?.syncedAtMs ? formatRelativeTime(report.syncedAtMs) : 'Never synced'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6E6E73]">
                {health?.authMode === 'oauth' ? 'Google OAuth 2.0' : 'Google Auth'}
              </span>
              {health?.authMode === 'oauth' && health.oauthValid !== false ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>OAuth Configured</span>
                </span>
              ) : health?.authMode === 'oauth' && health.oauthValid === false ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626]">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>OAuth Invalid</span>
                </span>
              ) : health?.serviceAccountConfigured && health.serviceAccountValid !== false && oauthAnyConfigured ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309]">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>OAuth Incomplete (SA Fallback)</span>
                </span>
              ) : health?.serviceAccountConfigured && health.serviceAccountValid !== false ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Service Account</span>
                </span>
              ) : health?.serviceAccountConfigured && health.serviceAccountValid === false ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626]">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Invalid Credentials</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B45309]">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Missing Config</span>
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-xs font-mono text-[#1D1D1F] truncate"
                title={
                  health?.authMode === 'oauth'
                    ? 'OAuth 2.0 Refresh Token (server-side)'
                    : health?.serviceAccountEmail || 'None'
                }
              >
                {health?.authMode === 'oauth'
                  ? 'OAuth 2.0 (analytics.readonly + webmasters)'
                  : health?.serviceAccountEmail
                    ? health.serviceAccountEmail
                    : 'GOOGLE_OAUTH_* / Service Account'}
              </span>
              {health?.authMode !== 'oauth' && health?.serviceAccountEmail && (
                <button
                  type="button"
                  onClick={copyServiceAccountEmail}
                  className="p-1 rounded text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-white transition-colors cursor-pointer shrink-0"
                  title="Copy Service Account Email"
                >
                  {copiedEmail ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6E6E73]">Google Analytics 4</span>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${ga4Badge.className}`}>
                {ga4Badge.kind === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : ga4Badge.kind === 'error' ? (
                  <XCircle className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                <span>{ga4Badge.label}</span>
              </span>
            </div>
            <p className="text-xs text-[#1D1D1F] truncate">
              {health?.ga4PropertyId ? `Property ${health.ga4PropertyId}` : 'GA4_PROPERTY_ID not set'}
              {health?.gtmHasGa4 && ' · In GTM'}
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#6E6E73]">Search Console</span>
              <span className={`inline-flex items-center gap-1 text-xs font-semibold ${gscBadge.className}`}>
                {gscBadge.kind === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : gscBadge.kind === 'error' ? (
                  <XCircle className="w-3.5 h-3.5" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5" />
                )}
                <span>{gscBadge.label}</span>
              </span>
            </div>
            <p className="text-xs text-[#1D1D1F] truncate" title={health?.gscSiteUrl || ''}>
              {health?.gscSiteUrl ? health.gscSiteUrl : 'GSC_SITE_URL not set'}
              {health?.gscSiteUrlSource === 'default' && ' (default)'}
            </p>
          </div>
        </div>

        {health?.envDiagnostics && (
          <div className="p-3.5 rounded-xl bg-[#FBFBFD] border border-[#E5E5EA] space-y-2">
            <span className="text-[11px] font-semibold text-[#6E6E73] uppercase tracking-wider block">
              Runtime Environment Variable Presence (Values Never Exposed)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
              {REQUIRED_ENV_VARS.map((key) => {
                const isSet = Boolean(health.envDiagnostics?.[key]);
                return (
                  <div key={key} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-[#E5E5EA]">
                    <span className="font-mono text-[11px] text-[#1D1D1F] truncate pr-2">{key}</span>
                    <span className={`font-semibold text-[11px] shrink-0 ${isSet ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>
                      {isSet ? 'Set' : 'Missing'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {healthIssues.length > 0 && (
          <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
              <span>Action required to complete Google integration:</span>
            </p>
            <ul className="list-disc pl-5 space-y-0.5">
              {healthIssues.map((iss, idx) => (
                <li key={idx}>{iss}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-2 border-t border-[#E5E5EA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#6E6E73]">
          <span className="font-medium text-[#1D1D1F]">Published Feeds &amp; Discovery:</span>
          <div className="flex flex-wrap items-center gap-4">
            <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" className="text-[#0071E3] hover:underline inline-flex items-center gap-1">
              <span>/sitemap.xml</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a href="/news-sitemap.xml" target="_blank" rel="noopener noreferrer" className="text-[#0071E3] hover:underline inline-flex items-center gap-1">
              <span>/news-sitemap.xml</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a href="/rss.xml" target="_blank" rel="noopener noreferrer" className="text-[#0071E3] hover:underline inline-flex items-center gap-1">
              <span>/rss.xml</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>

      {(activeSection === 'all' || activeSection === 'live') && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-3 w-3">
                {ga4RealtimeOk && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#16A34A] opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-3 w-3 ${
                    ga4RealtimeOk ? 'bg-[#16A34A]' : 'bg-[#A1A1AA]'
                  }`}
                />
              </span>
              <div>
                <h3 className="text-lg font-semibold text-[#1D1D1F]">
                  Realtime Readers (Past 30 Minutes)
                </h3>
                <p className="text-xs text-[#6E6E73]">
                  Official GA4 Realtime report · auto-refreshes every 30s ({realtimeCountdown}s)
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={refreshingRealtime}
              onClick={() => void refreshRealtime()}
              className="p-1.5 rounded-lg border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#6E6E73] hover:text-[#1D1D1F] transition-colors cursor-pointer self-start sm:self-auto"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingRealtime ? 'animate-spin text-[#0071E3]' : ''}`} />
            </button>
          </div>

          {realtimeError ? (
            <SectionStatusBanner status="api_unavailable" message={realtimeError} />
          ) : realtime && realtime.status !== 'ok' ? (
            <SectionStatusBanner status={realtime.status} message={realtime.message} />
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] text-center">
              <span className="block text-4xl font-extrabold font-tabular text-[#1D1D1F]">
                {ga4RealtimeOk && realtime ? realtime.activeUsers.toLocaleString() : '—'}
              </span>
              <span className="text-xs font-medium text-[#6E6E73] mt-1 inline-flex items-center gap-1 justify-center">
                <Activity className={`w-3.5 h-3.5 ${ga4RealtimeOk ? 'text-[#16A34A]' : 'text-[#86868B]'}`} />
                <span>Active Readers Right Now (GA4)</span>
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-2">
              <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                Top Active Pages Now
              </span>
              {ga4RealtimeOk && realtime && realtime.topPages.length > 0 ? (
                <div className="space-y-1.5 max-h-24 overflow-y-auto text-xs">
                  {realtime.topPages.slice(0, 3).map((p, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span className="truncate text-[#1D1D1F] font-medium" title={p.path}>
                        {p.title || p.path}
                      </span>
                      <span className="font-bold font-tabular text-[#0071E3] shrink-0">
                        {p.activeUsers}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#86868B] italic">
                  {ga4RealtimeOk ? 'No active reader pages recorded right now' : 'Unavailable while GA4 Realtime is disconnected'}
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-2">
              <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                Top Countries Now
              </span>
              {ga4RealtimeOk && realtime && realtime.topCountries.length > 0 ? (
                <div className="space-y-1.5 max-h-24 overflow-y-auto text-xs">
                  {realtime.topCountries.slice(0, 3).map((c, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2">
                      <span className="truncate text-[#1D1D1F] font-medium">{c.country}</span>
                      <span className="font-bold font-tabular text-[#0071E3] shrink-0">
                        {c.activeUsers}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#86868B] italic">
                  {ga4RealtimeOk ? 'No active country traffic recorded right now' : 'Unavailable while GA4 Realtime is disconnected'}
                </p>
              )}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] flex items-center justify-between text-xs text-[#6E6E73]">
            <span>First-party Firestore live sessions (past 90s, separate from GA4):</span>
            <span className="font-semibold text-[#1D1D1F] font-tabular">
              {hasGoogleAdmin ? `${activeFirstPartyUsers.toLocaleString()} active` : 'Admin session required'}
            </span>
          </div>
        </div>
      )}

      {(activeSection === 'all' || activeSection === 'traffic') && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <div>
              <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-[#0071E3]" />
                <span>Audience &amp; Traffic (GA4 Source of Truth)</span>
              </h3>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                Official Google Analytics 4 page views, active users, sessions, and geography.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F5F5F7] rounded-xl border border-[#E5E5EA] text-xs font-medium self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setTrafficPeriod('today')}
                className={`min-h-[30px] px-3 rounded-lg transition-colors cursor-pointer ${
                  trafficPeriod === 'today'
                    ? 'bg-white text-[#1D1D1F] shadow-xs'
                    : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setTrafficPeriod('7d')}
                className={`min-h-[30px] px-3 rounded-lg transition-colors cursor-pointer ${
                  trafficPeriod === '7d'
                    ? 'bg-white text-[#1D1D1F] shadow-xs'
                    : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                }`}
              >
                7 Days
              </button>
              <button
                type="button"
                onClick={() => setTrafficPeriod('28d')}
                className={`min-h-[30px] px-3 rounded-lg transition-colors cursor-pointer ${
                  trafficPeriod === '28d'
                    ? 'bg-white text-[#1D1D1F] shadow-xs'
                    : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                }`}
              >
                28 Days
              </button>
            </div>
          </div>

          {report && report.traffic.status !== 'ok' && (
            <SectionStatusBanner status={report.traffic.status} message={report.traffic.message} />
          )}

          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Page Views (GA4)</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {ga4TrafficOk && activePeriodStats ? activePeriodStats.views.toLocaleString() : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Active Users</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {ga4TrafficOk && activePeriodStats ? activePeriodStats.users.toLocaleString() : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Sessions</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {ga4TrafficOk && activePeriodStats ? activePeriodStats.sessions.toLocaleString() : '—'}
              </span>
            </div>
          </div>

          <div className="space-y-4 pt-2">
            <h4 className="text-sm font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0071E3]" />
              <span>Global Audience Reach</span>
            </h4>

            <div className="p-4 rounded-2xl bg-[#FBFBFD] border border-[#E5E5EA]">
              <DottedWorldMap countries={mapCountryData} totalVisits={activePeriodStats?.views || 1} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-[#E5E5EA] space-y-3">
                <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                  Top Reader Countries
                </span>
                {report && report.traffic.countries.length > 0 ? (
                  <div className="space-y-2 max-h-52 overflow-y-auto text-xs">
                    {report.traffic.countries.slice(0, 8).map((c, idx) => {
                      const maxViews = report.traffic.countries[0]?.views || 1;
                      const pct = (c.views / maxViews) * 100;
                      return (
                        <div key={idx} className="space-y-1">
                          <div className="flex items-center justify-between text-[#1D1D1F]">
                            <span className="font-medium">{c.country}</span>
                            <span className="font-tabular font-semibold">
                              {c.views.toLocaleString()} views
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-[#E5E5EA] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#0071E3] rounded-full"
                              style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-[#86868B] italic">No geographic data processed yet</p>
                )}
              </div>

              <div className="p-4 rounded-xl border border-[#E5E5EA] space-y-3">
                <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                  Devices
                </span>
                {report && report.traffic.devices.length > 0 ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      {report.traffic.devices.map((d, idx) => (
                        <div key={idx} className="p-2 rounded-lg bg-[#F5F5F7] border border-[#E5E5EA]">
                          <span className="block font-bold font-tabular text-[#1D1D1F] text-sm">
                            {d.views.toLocaleString()}
                          </span>
                          <span className="text-[11px] text-[#6E6E73] capitalize">{d.device}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#86868B] italic">No device data processed yet</p>
                )}
              </div>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] flex items-center justify-between text-xs text-[#6E6E73]">
            <span>First-party database view counter:</span>
            <span className="font-semibold text-[#1D1D1F] font-tabular">
              {totalFirstPartyViews.toLocaleString()} total reads recorded in Cloud Firestore
            </span>
          </div>
        </div>
      )}

      {(activeSection === 'all' || activeSection === 'search') && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <div>
              <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                <Search className="w-5 h-5 text-[#0071E3]" />
                <span>Search Performance (Google Search Console 28d)</span>
              </h3>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                Total clicks, search impressions, click-through rate, and Google ranking positions.
              </p>
            </div>
          </div>

          {report && report.search.status !== 'ok' && (
            <SectionStatusBanner status={report.search.status} message={report.search.message} />
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Total Search Clicks</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#0071E3] mt-1 block">
                {gscSearchOk && report ? report.search.totals.clicks.toLocaleString() : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Total Impressions</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {gscSearchOk && report ? report.search.totals.impressions.toLocaleString() : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Average CTR</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {gscSearchOk && report ? `${report.search.totals.ctr.toFixed(2)}%` : '—'}
              </span>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
              <span className="text-xs font-medium text-[#6E6E73] block">Average Position</span>
              <span className="text-2xl sm:text-3xl font-extrabold font-tabular text-[#1D1D1F] mt-1 block">
                {gscSearchOk && report && report.search.totals.position > 0
                  ? `#${report.search.totals.position.toFixed(1)}`
                  : '—'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-[#E5E5EA] space-y-3">
              <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                Top Google Search Queries
              </span>
              {report && report.search.topQueries.length > 0 ? (
                <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
                  {report.search.topQueries.map((q, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 pb-1.5 border-b border-[#F5F5F7] last:border-0">
                      <span className="font-medium text-[#1D1D1F] truncate" title={q.query}>
                        {q.query}
                      </span>
                      <div className="flex items-center gap-3 shrink-0 text-right font-tabular">
                        <span className="text-[#0071E3] font-semibold">{q.clicks} clicks</span>
                        <span className="text-[#86868B]">{q.impressions} imp</span>
                        <span className="text-[#6E6E73]">#{q.position.toFixed(1)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#86868B] italic">No search query data available yet</p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-[#E5E5EA] space-y-3">
              <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                Top Google Search Landing Pages
              </span>
              {report && report.search.topPages.length > 0 ? (
                <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
                  {report.search.topPages.map((p, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 pb-1.5 border-b border-[#F5F5F7] last:border-0">
                      <span className="font-medium text-[#1D1D1F] truncate" title={p.page}>
                        {p.page}
                      </span>
                      <div className="flex items-center gap-3 shrink-0 text-right font-tabular">
                        <span className="text-[#0071E3] font-semibold">{p.clicks} clicks</span>
                        <span className="text-[#86868B]">{p.impressions} imp</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#86868B] italic">No landing page search data available yet</p>
              )}
            </div>
          </div>
        </div>
      )}

      {(activeSection === 'all' || activeSection === 'indexing') && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <div>
              <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-[#0071E3]" />
                <span>Google Indexing &amp; Sitemap Status</span>
              </h3>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                URL Inspection status for published articles &amp; sitemap submission logs.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[#1D1D1F]">/sitemap.xml</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Submitted</span>
                </span>
              </div>
              <p className="text-xs text-[#6E6E73]">
                Full publication XML sitemap. Automatically submitted on article publish, update, and delete.
              </p>
              <div className="pt-2 border-t border-[#E5E5EA] flex items-center justify-between text-xs text-[#6E6E73]">
                <a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" className="text-[#0071E3] hover:underline font-medium">
                  Open Sitemap
                </a>
                <span>All Published Articles</span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[#1D1D1F]">/news-sitemap.xml</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Google News Active</span>
                </span>
              </div>
              <p className="text-xs text-[#6E6E73]">
                Google News protocol XML sitemap listing news stories published within the past 48 hours.
              </p>
              <div className="pt-2 border-t border-[#E5E5EA] flex items-center justify-between text-xs text-[#6E6E73]">
                <a href="/news-sitemap.xml" target="_blank" rel="noopener noreferrer" className="text-[#0071E3] hover:underline font-medium">
                  Open News Sitemap
                </a>
                <span>Past 48h Stories</span>
              </div>
            </div>
          </div>

          {report && report.sitemaps.recentSubmissions.length > 0 && (
            <div className="space-y-2">
              <span className="text-xs font-semibold text-[#6E6E73] block uppercase tracking-wider">
                Recent Automated Sitemap Submissions
              </span>
              <div className="rounded-xl border border-[#E5E5EA] overflow-hidden max-h-44 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-[#6E6E73] font-medium">
                    <tr>
                      <th className="py-2 px-3">Time</th>
                      <th className="py-2 px-3">Trigger</th>
                      <th className="py-2 px-3">Sitemaps</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5EA]">
                    {report.sitemaps.recentSubmissions.slice(0, 8).map((log, idx) => {
                      const allOk = log.sitemaps.every((s) => s.ok);
                      return (
                        <tr key={idx} className="hover:bg-[#F5F5F7]/50">
                          <td className="py-2 px-3 text-[#1D1D1F] whitespace-nowrap">
                            {formatRelativeTime(log.timestampMs)}
                          </td>
                          <td className="py-2 px-3 font-medium capitalize text-[#0071E3]">
                            {log.trigger}
                          </td>
                          <td className="py-2 px-3 text-[#6E6E73]">
                            {log.sitemaps.length} sitemaps submitted
                          </td>
                          <td className="py-2 px-3">
                            {allOk ? (
                              <span className="text-[#15803D] font-medium">Success (200)</span>
                            ) : (
                              <span className="text-[#DC2626] font-medium">Partial/Error</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="space-y-3 pt-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 p-1 bg-[#F5F5F7] rounded-xl border border-[#E5E5EA] text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setIndexingFilter('all')}
                  className={`min-h-[28px] px-3 rounded-lg transition-colors cursor-pointer ${
                    indexingFilter === 'all'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  All ({articlesWithInspection.length})
                </button>
                <button
                  type="button"
                  onClick={() => setIndexingFilter('indexed')}
                  className={`min-h-[28px] px-3 rounded-lg transition-colors cursor-pointer ${
                    indexingFilter === 'indexed'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Indexed ({articlesWithInspection.filter((i) => i.status === 'indexed').length})
                </button>
                <button
                  type="button"
                  onClick={() => setIndexingFilter('issues')}
                  className={`min-h-[28px] px-3 rounded-lg transition-colors cursor-pointer ${
                    indexingFilter === 'issues'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Issues ({articlesWithInspection.filter((i) => i.status === 'errors' || i.status === 'crawled-not-indexed').length})
                </button>
                <button
                  type="button"
                  onClick={() => setIndexingFilter('pending')}
                  className={`min-h-[28px] px-3 rounded-lg transition-colors cursor-pointer ${
                    indexingFilter === 'pending'
                      ? 'bg-white text-[#1D1D1F] shadow-xs'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Pending ({articlesWithInspection.filter((i) => i.status === 'pending' || i.status === 'discovered-not-indexed').length})
                </button>
              </div>

              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={articleSearchQuery}
                  onChange={(e) => setArticleSearchQuery(e.target.value)}
                  placeholder="Filter articles..."
                  className="w-full min-h-[34px] pl-8.5 pr-3 rounded-xl border border-[#D2D2D7] bg-[#F5F5F7] text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:bg-white focus:outline-none focus:border-[#0071E3]"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E5EA] overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-[#6E6E73] font-medium">
                  <tr>
                    <th className="py-3 px-4">Article</th>
                    <th className="py-3 px-3">Google Status</th>
                    <th className="py-3 px-3">Last Crawled</th>
                    <th className="py-3 px-3">Verdict &amp; Issues</th>
                    <th className="py-3 px-3 text-right">Search Clicks</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5EA]">
                  {filteredArticles.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#86868B]">
                        No matching articles found in this indexing view.
                      </td>
                    </tr>
                  ) : (
                    filteredArticles.map(({ article, inspection, searchClicks, status }) => (
                      <tr key={article.id} className="hover:bg-[#F5F5F7]/50 transition-colors">
                        <td className="py-3 px-4 max-w-xs">
                          <span className="font-medium text-[#1D1D1F] block truncate" title={article.title}>
                            {article.title}
                          </span>
                          <span className="text-[11px] text-[#6E6E73]">
                            {article.publishedAt ? new Date(article.publishedAt).toLocaleDateString() : 'Draft'} · {article.categoryName}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {status === 'indexed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#ECFDF5] text-[#15803D] border border-[#A7F3D0]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Indexed</span>
                            </span>
                          ) : status === 'crawled-not-indexed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                              <span>Crawled — Excluded</span>
                            </span>
                          ) : status === 'discovered-not-indexed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                              <span>Discovered</span>
                            </span>
                          ) : status === 'errors' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]">
                              <AlertCircle className="w-3 h-3" />
                              <span>Error</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F4F4F5] text-[#52525B] border border-[#E4E4E7]">
                              <span>Pending</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[#6E6E73] font-tabular">
                          {inspection?.lastCrawlTime
                            ? new Date(inspection.lastCrawlTime).toLocaleDateString()
                            : '—'}
                        </td>
                        <td className="py-3 px-3 text-[#1D1D1F] max-w-xs truncate" title={inspection?.issueSummary || inspection?.coverageState || 'No issues'}>
                          {inspection?.issueSummary ? (
                            <span className="text-[#DC2626] font-medium">{inspection.issueSummary}</span>
                          ) : (
                            <span className="text-[#6E6E73]">{inspection?.coverageState || 'Submitted in sitemap'}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-tabular font-medium text-[#1D1D1F]">
                          {searchClicks > 0 ? searchClicks.toLocaleString() : '—'}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onEditArticle?.(article)}
                            className="text-[#0071E3] hover:underline font-medium cursor-pointer"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pre-Publish Technical SEO Checklist & Internal Linking Report */}
          <div className="pt-4 border-t border-[#E5E5EA] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-semibold text-[#1D1D1F] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0071E3]" />
                  <span>Pre-Publish SEO Checklist &amp; Internal Linking Audit</span>
                </h4>
                <p className="text-xs text-[#6E6E73] mt-0.5">
                  Automated checks for HTTP 200 status, robots.txt JS/CSS access, XML sitemaps, canonical domain, JSON-LD, view-source SSR, unique meta tags, and image alt attributes.
                </p>
              </div>
              <button
                type="button"
                disabled={runningChecklist}
                onClick={() => void handleRunPrePublishChecklist()}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-4 rounded-xl text-xs font-semibold bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${runningChecklist ? 'animate-spin' : ''}`} />
                <span>{runningChecklist ? 'Running Audit...' : 'Run 8-Point SEO Audit'}</span>
              </button>
            </div>

            {prePublishAudit && (
              <div className="rounded-xl border border-[#E5E5EA] overflow-hidden">
                <div className="px-4 py-2.5 bg-[#F5F5F7] border-b border-[#E5E5EA] flex items-center justify-between text-xs font-semibold">
                  <span>
                    Audited {prePublishAudit.discoveredUrls.length} public URLs
                  </span>
                  <span
                    className={
                      prePublishAudit.overallStatus === 'PASS'
                        ? 'text-[#15803D]'
                        : 'text-[#DC2626]'
                    }
                  >
                    {prePublishAudit.overallStatus} ({prePublishAudit.passedCount}/{prePublishAudit.totalChecks})
                  </span>
                </div>
                <div className="divide-y divide-[#E5E5EA] text-xs">
                  {prePublishAudit.checks.map((chk) => (
                    <div key={chk.id} className="px-4 py-2.5 flex items-start justify-between gap-4">
                      <div>
                        <div className="font-semibold text-[#1D1D1F]">
                          #{chk.id} {chk.name}
                        </div>
                        <div className="text-[#6E6E73] mt-0.5">{chk.summary}</div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                          chk.status === 'PASS'
                            ? 'bg-[#ECFDF5] text-[#15803D]'
                            : 'bg-[#FEF2F2] text-[#DC2626]'
                        }`}
                      >
                        {chk.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
                <span className="text-[#6E6E73] block">Raw Body Orphan Articles</span>
                <span className="text-lg font-bold font-tabular text-[#1D1D1F]">
                  {internalLinkingReport.orphanArticlesInBodyGraph.length}
                </span>
                <span className="text-[11px] text-[#6E6E73] block mt-0.5">
                  Auto-linked via SSR contextual blocks
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
                <span className="text-[#6E6E73] block">Underlinked Category Desks</span>
                <span className="text-lg font-bold font-tabular text-[#1D1D1F]">
                  {internalLinkingReport.orphanCategoriesInEditorialGraph.length}
                </span>
                <span className="text-[11px] text-[#6E6E73] block mt-0.5">
                  Cross-linked across article &amp; desk hubs
                </span>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
                <span className="text-[#6E6E73] block">Contextual Link Suggestions</span>
                <span className="text-lg font-bold font-tabular text-[#1D1D1F]">
                  {internalLinkingReport.suggestedLinks.length}
                </span>
                <span className="text-[11px] text-[#6E6E73] block mt-0.5">
                  Ready inside Article Editor Assistant
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
