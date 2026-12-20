export function getCanonicalOrigin(fallbackOrigin = 'https://www.trendkhabar.com'): string {
  if (typeof window === 'undefined') return fallbackOrigin;
  const canonicalHref = document.head.querySelector('link[rel="canonical"]')?.getAttribute('href');
  try {
    if (canonicalHref) return new URL(canonicalHref).origin;
  } catch {
    // Ignore malformed server markup and use the active deployment host.
  }
  return window.location.origin;
}
