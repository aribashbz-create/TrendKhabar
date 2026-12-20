const CHUNK_RELOAD_KEY = 'tk_chunk_reload_ts';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const RELOAD_PARAM = '_tk_reload';

export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError')
  );
}

export function clearChunkReloadMarker(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
}

export function stripChunkReloadParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(RELOAD_PARAM)) return;
    url.searchParams.delete(RELOAD_PARAM);
    const cleaned = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', cleaned);
  } catch {
    // Ignore URL/history errors
  }
}

export function reloadForFreshBuild(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(RELOAD_PARAM, String(Date.now()));
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

export function tryReloadForChunkError(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastAttempt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (lastAttempt && Date.now() - lastAttempt <= CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // If sessionStorage is unavailable, avoid looping if we already reloaded via param
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has(RELOAD_PARAM)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  reloadForFreshBuild();
  return true;
}
