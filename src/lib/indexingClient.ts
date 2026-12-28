import { waitForFirebaseAuthReady } from './firebase.ts';
import type {
  GoogleIntegrationHealth,
  Ga4RealtimeSnapshot,
  Ga4TrafficSnapshot,
  PublishingWorkflowEvent,
  SeoDashboardReport,
  SeoWorkflowTelemetry,
  SitemapHealthReport,
  SitemapSubmissionLogEntry,
} from '../types/news.ts';

/**
 * Build a verified Firebase ID-token header for privileged admin APIs.
 * Do not silently fall back to an unauthenticated request when Firebase is
 * still restoring the session or token refresh fails.
 */
async function getAdminAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const user = await waitForFirebaseAuthReady();
  if (!user) {
    throw new Error('Your publisher session is not available. Refresh the Admin page and sign in again.');
  }

  const token = await user.getIdToken(forceRefresh);
  if (!token) {
    throw new Error('Firebase did not provide an admin ID token. Please sign in again.');
  }

  return {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    Authorization: `Bearer ${token}`,
  };
}

/**
 * Retry exactly once with a freshly refreshed Firebase ID token if the server
 * rejects the cached token. The server-side UID, email, signature and
 * email-verification checks remain authoritative and unchanged.
 */
export async function fetchWithAdminAuth(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const send = async (forceRefresh: boolean): Promise<Response> => {
    const headers = new Headers(init.headers);
    const authHeaders = await getAdminAuthHeaders(forceRefresh);
    for (const [name, value] of Object.entries(authHeaders)) {
      headers.set(name, value);
    }

    return fetch(input, {
      ...init,
      credentials: init.credentials ?? 'include',
      headers,
    });
  };

  const firstResponse = await send(false);
  if (firstResponse.status !== 401) {
    return firstResponse;
  }

  return send(true);
}

export async function invalidateSeoCache(options?: { submitGsc?: boolean; trigger?: string }): Promise<void> {
  try {
    const submitGsc = options?.submitGsc ?? false;
    const url = submitGsc ? '/api/seo/invalidate-cache?submitGsc=1' : '/api/seo/invalidate-cache';
    await fetchWithAdminAuth(url, {
      method: 'POST',
      body: JSON.stringify({
        submitGsc,
        trigger: options?.trigger || 'invalidate',
      }),
    });
  } catch {
    // SEO cache expiration is bounded even when this optional request fails.
  }
}

export interface SitemapSyncOutcome {
  ok: boolean;
  cacheInvalidated: boolean;
  sitemapSynced: boolean;
  gscStatus: 'ok' | 'unconfigured' | 'auth_error' | 'rate_limited' | 'api_unavailable' | 'error';
  message: string;
  gsc?: SitemapSubmissionLogEntry | null;
}

export function classifyGscSubmissionFailure(entry: SitemapSubmissionLogEntry | null | undefined): {
  gscStatus: SitemapSyncOutcome['gscStatus'];
  message: string;
} {
  if (!entry || !Array.isArray(entry.sitemaps) || entry.sitemaps.length === 0) {
    return {
      gscStatus: 'error',
      message: 'Google Search Console did not return a sitemap submission result.',
    };
  }
  const failed = entry.sitemaps.filter((item) => !item.ok);
  if (failed.length === 0) {
    return {
      gscStatus: 'ok',
      message: 'Sitemaps submitted to Google Search Console.',
    };
  }
  const firstError = failed[0].error || `HTTP ${failed[0].statusCode || 'error'}`;
  if (failed.some((item) => item.statusCode === 429) || /quota|rate limit/i.test(firstError)) {
    return {
      gscStatus: 'rate_limited',
      message: `GSC submission rate-limited or quota exceeded: ${firstError}`,
    };
  }
  if (
    failed.some((item) => item.statusCode === 401 || item.statusCode === 403)
  ) {
    return {
      gscStatus: 'auth_error',
      message: `GSC authentication/permission error: ${firstError}`,
    };
  }
  if (
    failed.some((item) => item.statusCode === 0) &&
    /secret not configured|credentials are not configured|gsc_site_url not configured/i.test(firstError)
  ) {
    return {
      gscStatus: 'unconfigured',
      message: `GSC submission skipped (missing configuration): ${firstError}`,
    };
  }
  if (
    failed.some((item) => item.statusCode >= 500 || (item.statusCode === 0 && item.retryable === true)) ||
    failed.some(
      (item) =>
        item.statusCode === 0 &&
        /temporarily unavailable|unreachable|network error|timeout|aborted|fetch failed|econn/i.test(
          item.error || '',
        ),
    )
  ) {
    return {
      gscStatus: 'api_unavailable',
      message: `GSC temporarily unavailable (retryable): ${firstError}`,
    };
  }
  if (
    /oauth authentication failed|service account authentication failed|authentication error|permission denied|invalid_grant|account not found|not valid json|missing a valid|private_key/i.test(
      firstError,
    )
  ) {
    return {
      gscStatus: 'auth_error',
      message: `GSC authentication/permission error: ${firstError}`,
    };
  }
  if (/not configured|missing/i.test(firstError)) {
    return {
      gscStatus: 'unconfigured',
      message: `GSC submission skipped (missing configuration): ${firstError}`,
    };
  }
  return {
    gscStatus: 'error',
    message: `GSC submission failed: ${firstError}`,
  };
}

export async function triggerSitemapSyncAndSubmit(
  trigger: 'publish' | 'update' | 'delete' | 'manual' = 'manual'
): Promise<SitemapSyncOutcome> {
  try {
    const res = await fetchWithAdminAuth('/api/seo/invalidate-cache?submitGsc=1', {
      method: 'POST',
      body: JSON.stringify({ submitGsc: true, trigger }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const detail = errText ? `: ${errText.slice(0, 180)}` : '';
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          cacheInvalidated: false,
          sitemapSynced: false,
          gscStatus: 'auth_error',
          message: `SEO sync authorization failed (HTTP ${res.status})${detail}`,
        };
      }
      if (res.status === 429) {
        return {
          ok: false,
          cacheInvalidated: false,
          sitemapSynced: false,
          gscStatus: 'rate_limited',
          message: `SEO sync rate-limited or quota exceeded (HTTP 429)${detail}`,
        };
      }
      if (res.status >= 500) {
        return {
          ok: false,
          cacheInvalidated: false,
          sitemapSynced: false,
          gscStatus: 'api_unavailable',
          message: `SEO cache/sitemap sync temporarily unavailable (HTTP ${res.status})${detail}`,
        };
      }
      return {
        ok: false,
        cacheInvalidated: false,
        sitemapSynced: false,
        gscStatus: 'error',
        message: `SEO cache/sitemap sync failed (HTTP ${res.status})${detail}`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      cacheInvalidated?: boolean;
      gsc?: SitemapSubmissionLogEntry | null;
      gscError?: string;
    };
    const cacheInvalidated = Boolean(data.cacheInvalidated ?? data.ok);

    if (data.gscError) {
      const isRate = /429|quota|rate limit/i.test(data.gscError);
      const isUnavailable =
        /temporarily unavailable|unreachable|network|timeout|aborted|fetch failed|\b5\d\d\b/i.test(
          data.gscError,
        );
      const isAuth = /401|403|oauth|auth|permission/i.test(data.gscError);
      const isMissing = /not configured|missing/i.test(data.gscError);
      return {
        ok: false,
        cacheInvalidated,
        sitemapSynced: false,
        gscStatus: isRate
          ? 'rate_limited'
          : isUnavailable
            ? 'api_unavailable'
            : isAuth
              ? 'auth_error'
              : isMissing
                ? 'unconfigured'
                : 'error',
        message: data.gscError,
        gsc: data.gsc ?? null,
      };
    }

    const classified = classifyGscSubmissionFailure(data.gsc);
    return {
      ok: cacheInvalidated && classified.gscStatus === 'ok',
      cacheInvalidated,
      sitemapSynced: classified.gscStatus === 'ok',
      gscStatus: classified.gscStatus,
      message: classified.message,
      gsc: data.gsc ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      cacheInvalidated: false,
      sitemapSynced: false,
      gscStatus: 'api_unavailable',
      message: err instanceof Error ? err.message : 'Unable to reach SEO sync endpoint.',
    };
  }
}

export interface PublishingWorkflowClientResponse {
  ok: boolean;
  blocked?: boolean;
  action: 'publish' | 'update' | 'unpublish' | 'delete' | 'scheduled_publish';
  slug: string;
  canonicalUrl?: string;
  inMainSitemap?: boolean;
  inNewsSitemap?: boolean;
  supabase?: { status: 'synced' | 'deleted' | 'skipped' | 'error'; message: string };
  gscSitemapStatus?: PublishingWorkflowEvent['gscSitemapStatus'];
  message: string;
  telemetry?: SeoWorkflowTelemetry;
}

export async function triggerPublishingSeoWorkflow(payload: {
  action: 'publish' | 'update' | 'unpublish' | 'delete' | 'scheduled_publish';
  slug?: string;
  postId?: string;
  article?: Record<string, unknown>;
  forceGscSubmit?: boolean;
}): Promise<PublishingWorkflowClientResponse> {
  try {
    const res = await fetchWithAdminAuth('/api/admin/seo/publish-workflow', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.status === 404) {
      const legacy = await triggerSitemapSyncAndSubmit(
        payload.action === 'delete'
          ? 'delete'
          : payload.action === 'update'
            ? 'update'
            : 'publish',
      );
      return {
        ok: legacy.ok,
        action: payload.action,
        slug: payload.slug || '',
        message: legacy.message,
      };
    }
    const data = (await res.json().catch(() => ({}))) as Partial<PublishingWorkflowClientResponse> & {
      error?: string;
    };
    return {
      ok: Boolean(data.ok ?? res.ok),
      blocked: Boolean(data.blocked),
      action: payload.action,
      slug: data.slug || payload.slug || '',
      canonicalUrl: data.canonicalUrl,
      inMainSitemap: data.inMainSitemap,
      inNewsSitemap: data.inNewsSitemap,
      supabase: data.supabase,
      gscSitemapStatus: data.gscSitemapStatus,
      message: data.message || data.error || `Workflow completed (HTTP ${res.status}).`,
      telemetry: data.telemetry,
    };
  } catch (err) {
    return {
      ok: false,
      action: payload.action,
      slug: payload.slug || '',
      message: err instanceof Error ? err.message : 'Unable to execute SEO workflow.',
    };
  }
}

export async function runAdminSeoHealthCheck(): Promise<{
  ok: boolean;
  sitemapHealth: SitemapHealthReport;
  telemetry: SeoWorkflowTelemetry;
}> {
  const res = await fetchWithAdminAuth('/api/admin/seo/health-check', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to run sitemap health check (${res.status}): ${errText}`);
  }
  return (await res.json()) as {
    ok: boolean;
    sitemapHealth: SitemapHealthReport;
    telemetry: SeoWorkflowTelemetry;
  };
}

export async function runAdminSeoRetryQueue(): Promise<{
  ok: boolean;
  retrySummary: { processed: number; completed: number; rescheduled: number; exhausted: number };
  message: string;
}> {
  const res = await fetchWithAdminAuth('/api/admin/seo/retry-tasks', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to process SEO retry queue (${res.status}): ${errText}`);
  }
  return (await res.json()) as {
    ok: boolean;
    retrySummary: { processed: number; completed: number; rescheduled: number; exhausted: number };
    message: string;
  };
}

export async function fetchAdminSeoReports(): Promise<SeoDashboardReport> {
  const res = await fetchWithAdminAuth('/api/admin/seo-reports', {
    method: 'GET',
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load SEO reports (${res.status}): ${errText}`);
  }
  return (await res.json()) as SeoDashboardReport;
}

export async function syncAdminSeoReports(): Promise<SeoDashboardReport> {
  const res = await fetchWithAdminAuth('/api/admin/seo-reports/sync', {
    method: 'POST',
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to run SEO sync (${res.status}): ${errText}`);
  }
  return (await res.json()) as SeoDashboardReport;
}

export async function fetchGa4RealtimeReport(): Promise<Ga4RealtimeSnapshot> {
  const res = await fetchWithAdminAuth('/api/admin/ga4/realtime', {
    method: 'GET',
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load GA4 Realtime (${res.status}): ${errText}`);
  }
  return (await res.json()) as Ga4RealtimeSnapshot;
}

export async function fetchGa4TrafficReport(): Promise<Ga4TrafficSnapshot> {
  const res = await fetchWithAdminAuth('/api/admin/ga4/traffic', {
    method: 'GET',
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load GA4 traffic (${res.status}): ${errText}`);
  }
  return (await res.json()) as Ga4TrafficSnapshot;
}

export async function fetchGoogleIntegrationHealth(): Promise<GoogleIntegrationHealth> {
  const res = await fetchWithAdminAuth('/api/admin/seo/health', {
    method: 'GET',
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to check integration health (${res.status}): ${errText}`);
  }
  return (await res.json()) as GoogleIntegrationHealth;
}

export async function submitSitemapsManually(
  trigger = 'manual'
): Promise<{ ok: boolean; entry?: SitemapSubmissionLogEntry }> {
  const res = await fetchWithAdminAuth('/api/admin/gsc/submit-sitemaps', {
    method: 'POST',
    body: JSON.stringify({ trigger }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to submit sitemaps (${res.status}): ${errText}`);
  }
  return (await res.json()) as { ok: boolean; entry?: SitemapSubmissionLogEntry };
}
