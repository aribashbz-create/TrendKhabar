export type ArticleAvailabilityState = 'available' | 'critical' | 'unverified';

export interface ArticleAvailabilityResult {
  state: ArticleAvailabilityState;
  httpStatus?: number;
  checkedAtMs: number;
  message: string;
}

function readAttribute(tag: string, attribute: string): string {
  const match = tag.match(new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return match?.[1] || '';
}

function decodeHtmlText(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCanonicalUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '') || '/'}`;
  } catch {
    return null;
  }
}

function containsArticleSchema(html: string, canonicalUrl: string, title: string): boolean {
  const scripts = html.matchAll(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1]) as unknown;
      const nodes: Record<string, unknown>[] = [];
      const visit = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(visit);
          return;
        }
        if (!value || typeof value !== 'object') return;
        const node = value as Record<string, unknown>;
        nodes.push(node);
        if (node['@graph']) visit(node['@graph']);
      };
      visit(parsed);
      if (
        nodes.some((node) => {
          const rawType = node['@type'];
          const types = Array.isArray(rawType) ? rawType : [rawType];
          const headline = typeof node.headline === 'string' ? node.headline.trim() : '';
          const page = node.mainEntityOfPage;
          const pageId =
            page && typeof page === 'object'
              ? (page as Record<string, unknown>)['@id']
              : typeof page === 'string'
                ? page
                : undefined;
          return (
            types.some((type) => type === 'NewsArticle' || type === 'Article') &&
            headline.length >= 5 &&
            normalizeCanonicalUrl(String(pageId || '')) === normalizeCanonicalUrl(canonicalUrl)
          );
        })
      ) {
        return true;
      }
    } catch {
      // Ignore unrelated or malformed JSON-LD blocks; availability still requires a valid article schema.
    }
  }
  return false;
}

function hasRenderedArticleContent(html: string, expectedTitle: string): boolean {
  const article = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '';
  const heading = article.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '';
  const content = decodeHtmlText(article);
  return (
    Boolean(article) &&
    decodeHtmlText(heading).toLowerCase() === expectedTitle.trim().toLowerCase() &&
    content.length >= 50
  );
}

export async function checkCanonicalArticleAvailability(
  canonicalUrl: string,
  title: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ArticleAvailabilityResult> {
  const checkedAtMs = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(canonicalUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'text/html' },
      signal: controller.signal,
    });
    if (response.status >= 500 || response.status === 404 || response.status === 410) {
      return {
        state: 'critical',
        httpStatus: response.status,
        checkedAtMs,
        message: `Critical availability failure: HTTP ${response.status}.`,
      };
    }
    if (response.status === 429) {
      return {
        state: 'unverified',
        httpStatus: response.status,
        checkedAtMs,
        message: 'Temporarily rate limited; availability was not verified.',
      };
    }
    if (response.status !== 200) {
      return {
        state: 'critical',
        httpStatus: response.status,
        checkedAtMs,
        message: `Canonical URL returned HTTP ${response.status}.`,
      };
    }
    if (!(response.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
      return {
        state: 'critical',
        httpStatus: response.status,
        checkedAtMs,
        message: 'Canonical URL did not return an HTML article page.',
      };
    }

    const html = await response.text();
    const canonicalTag = html.match(
      /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/i,
    )?.[0];
    const canonicalHref = canonicalTag ? readAttribute(canonicalTag, 'href') : '';
    const validCanonical =
      normalizeCanonicalUrl(canonicalHref) === normalizeCanonicalUrl(canonicalUrl);
    const validSchema = containsArticleSchema(html, canonicalUrl, title);
    const validContent = hasRenderedArticleContent(html, title);
    if (!validCanonical || !validSchema || !validContent) {
      return {
        state: 'critical',
        httpStatus: response.status,
        checkedAtMs,
        message: 'HTTP 200 response is missing valid canonical article content or structured data.',
      };
    }
    return {
      state: 'available',
      httpStatus: response.status,
      checkedAtMs,
      message: 'HTTP 200 with matching canonical URL, article content, and NewsArticle data.',
    };
  } catch {
    return {
      state: 'unverified',
      checkedAtMs,
      message: 'The canonical URL could not be checked from this admin session.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
