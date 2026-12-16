export function getCanonicalOrigin(): string {
  if (typeof window === 'undefined') return '';
  const canonicalHref = document.head.querySelector('link[rel="canonical"]')?.getAttribute('href');
  try {
    if (canonicalHref) return new URL(canonicalHref).origin;
  } catch {
    // Ignore malformed server markup and use the active deployment host.
  }
  return window.location.origin;
}
