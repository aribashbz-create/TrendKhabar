import { waitForFirebaseAuthReady } from './firebase.ts';
import type {
  GoogleIntegrationHealth,
  Ga4RealtimeSnapshot,
  Ga4TrafficSnapshot,
  SeoDashboardReport,
  SitemapSubmissionLogEntry,
} from '../types/news.ts';

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  try {
    const user = await waitForFirebaseAuthReady();
    if (user) {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Non-blocking if Firebase auth state is still resolving
  }
  return headers;
}

export async function invalidateSeoCache(options?: { submitGsc?: boolean; trigger?: string }): Promise<void> {
  try {
    const headers = await getAdminAuthHeaders();
    const submitGsc = options?.submitGsc ?? false;
    const url = submitGsc ? '/api/seo/invalidate-cache?submitGsc=1' : '/api/seo/invalidate-cache';
    await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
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
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/seo/invalidate-cache?submitGsc=1', {
      method: 'POST',
      credentials: 'include',
      headers,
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
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/seo-reports', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load SEO reports (${res.status}): ${errText}`);
  }
  return (await res.json()) as SeoDashboardReport;
}

export async function syncAdminSeoReports(): Promise<SeoDashboardReport> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/seo-reports/sync', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to run SEO sync (${res.status}): ${errText}`);
  }
  return (await res.json()) as SeoDashboardReport;
}

export async function fetchGa4RealtimeReport(): Promise<Ga4RealtimeSnapshot> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/ga4/realtime', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load GA4 Realtime (${res.status}): ${errText}`);
  }
  return (await res.json()) as Ga4RealtimeSnapshot;
}

export async function fetchGa4TrafficReport(): Promise<Ga4TrafficSnapshot> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/ga4/traffic', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to load GA4 traffic (${res.status}): ${errText}`);
  }
  return (await res.json()) as Ga4TrafficSnapshot;
}

export async function fetchGoogleIntegrationHealth(): Promise<GoogleIntegrationHealth> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/seo/health', {
    method: 'GET',
    credentials: 'include',
    headers,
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
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/gsc/submit-sitemaps', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ trigger }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to submit sitemaps (${res.status}): ${errText}`);
  }
  return (await res.json()) as { ok: boolean; entry?: SitemapSubmissionLogEntry };
}
