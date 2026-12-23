import { waitForFirebaseAuthReady } from './firebase.ts';
import type {
  GoogleIntegrationHealth,
  Ga4RealtimeSnapshot,
  Ga4TrafficSnapshot,
  SeoDashboardReport,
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
async function fetchWithAdminAuth(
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

export async function triggerSitemapSyncAndSubmit(
  trigger: 'publish' | 'update' | 'delete' | 'manual' = 'manual'
): Promise<{ ok: boolean; gsc?: SitemapSubmissionLogEntry | null }> {
  try {
    const res = await fetchWithAdminAuth('/api/seo/invalidate-cache?submitGsc=1', {
      method: 'POST',
      body: JSON.stringify({ submitGsc: true, trigger }),
    });
    if (!res.ok) {
      return { ok: false };
    }
    const data = (await res.json()) as { ok: boolean; gsc?: SitemapSubmissionLogEntry | null };
    return { ok: Boolean(data.ok), gsc: data.gsc ?? null };
  } catch {
    return { ok: false };
  }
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
