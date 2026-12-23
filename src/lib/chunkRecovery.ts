const CHUNK_RELOAD_KEY = 'tk_chunk_reload_ts';
const CHUNK_RELOAD_ATTEMPTS_KEY = 'tk_chunk_reload_attempts';
const CHUNK_RELOAD_COOLDOWN_MS = 10 * 60_000;
const MAX_AUTO_CHUNK_RELOADS = 1;
const RELOAD_PARAM = '_tk_reload';

let reloadedViaParam = false;
let autoReloadTriggered = false;

export function resetChunkRecoveryForTesting(): void {
  reloadedViaParam = false;
  autoReloadTriggered = false;
}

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
    window.sessionStorage.removeItem(CHUNK_RELOAD_ATTEMPTS_KEY);
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
}

export function stripChunkReloadParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(RELOAD_PARAM)) return;
    // Remember that this load already came from an automatic chunk-recovery reload
    // so restricted environments without sessionStorage cannot enter a reload loop.
    reloadedViaParam = true;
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
  if (reloadedViaParam || autoReloadTriggered) {
    return false;
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has(RELOAD_PARAM)) {
      reloadedViaParam = true;
      return false;
    }
  } catch {
    // Continue to sessionStorage guard
  }
  try {
    const now = Date.now();
    const lastAttempt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const attempts = Number(window.sessionStorage.getItem(CHUNK_RELOAD_ATTEMPTS_KEY) || '0');
    if (lastAttempt && now - lastAttempt <= CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    if (attempts >= MAX_AUTO_CHUNK_RELOADS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.sessionStorage.setItem(CHUNK_RELOAD_ATTEMPTS_KEY, String(attempts + 1));
  } catch {
    // sessionStorage unavailable: allow at most one reload per document lifetime
    // (reloadedViaParam guards the reloaded document even when storage throws).
  }
  autoReloadTriggered = true;
  reloadForFreshBuild();
  return true;
}
