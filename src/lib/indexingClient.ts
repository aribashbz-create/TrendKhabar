import { auth } from './firebase.ts';

export interface IndexingAttemptStatus {
  at: string;
  url: string;
  type: 'URL_UPDATED' | 'URL_DELETED';
  ok: boolean;
  status: 'submitted' | 'not_configured' | 'error';
  message: string;
  httpStatus?: number;
}

export interface IndexingConfigSummary {
  configured: boolean;
  source: 'env' | 'runtime' | 'none';
  projectId: string;
  clientEmailMasked: string;
  lastAttempt: IndexingAttemptStatus | null;
}

async function getAdminApiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  const currentUser = auth.currentUser;
  if (currentUser) {
    try {
      const token = await currentUser.getIdToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    } catch {
      // Fall back to cookie session if Firebase token retrieval fails
    }
  }
  return headers;
}

export async function fetchIndexingConfig(): Promise<IndexingConfigSummary> {
  const headers = await getAdminApiHeaders();
  const res = await fetch('/api/admin/indexing-config', {
    credentials: 'include',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<IndexingConfigSummary> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load Google Indexing API status.');
  }
  return {
    configured: Boolean(data.configured),
    source: data.source || 'none',
    projectId: data.projectId || '',
    clientEmailMasked: data.clientEmailMasked || '',
    lastAttempt: data.lastAttempt || null,
  };
}

export async function saveIndexingServiceAccount(
  serviceAccountJson: string,
): Promise<IndexingConfigSummary> {
  const headers = await getAdminApiHeaders();
  const res = await fetch('/api/admin/indexing-config', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ serviceAccountJson }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<IndexingConfigSummary> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to save Service Account JSON.');
  }
  return {
    configured: Boolean(data.configured),
    source: data.source || 'none',
    projectId: data.projectId || '',
    clientEmailMasked: data.clientEmailMasked || '',
    lastAttempt: data.lastAttempt || null,
  };
}

export async function clearIndexingServiceAccount(): Promise<IndexingConfigSummary> {
  const headers = await getAdminApiHeaders();
  const res = await fetch('/api/admin/indexing-config', {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<IndexingConfigSummary> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to clear Service Account credentials.');
  }
  return {
    configured: Boolean(data.configured),
    source: data.source || 'none',
    projectId: data.projectId || '',
    clientEmailMasked: data.clientEmailMasked || '',
    lastAttempt: data.lastAttempt || null,
  };
}

export async function requestUrlIndexing(
  urlOrPath: string,
  type: 'URL_UPDATED' | 'URL_DELETED' = 'URL_UPDATED',
): Promise<IndexingAttemptStatus> {
  const headers = await getAdminApiHeaders();
  const res = await fetch('/api/admin/indexing/publish', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ url: urlOrPath, type }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<IndexingAttemptStatus> & {
    error?: string;
  };
  if (!res.ok) {
    return {
      at: new Date().toISOString(),
      url: urlOrPath,
      type,
      ok: false,
      status: 'error',
      httpStatus: res.status,
      message: data.error || 'Instant indexing request failed.',
    };
  }
  return {
    at: data.at || new Date().toISOString(),
    url: data.url || urlOrPath,
    type: data.type || type,
    ok: Boolean(data.ok),
    status: data.status || 'error',
    message: data.message || '',
    httpStatus: data.httpStatus,
  };
}

export async function invalidateSeoCache(): Promise<void> {
  try {
    const headers = await getAdminApiHeaders();
    await fetch('/api/seo/invalidate-cache', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // Non-blocking cache invalidation
  }
}
