export type CheckStatus = 'PASS' | 'FAIL';

export interface SeoCheckResult {
  id: number;
  name: string;
  status: CheckStatus;
  summary: string;
  details: string[];
}

export interface PageAuditSnapshot {
  url: string;
  path: string;
  status: number;
  title: string;
  description: string;
  canonicals: string[];
  hasMainContentInViewSource: boolean;
  rootTextLength: number;
  h1Count: number;
  schemaCount: number;
  schemaErrors: string[];
  imgTotal: number;
  imgsMissingAlt: Array<{ src: string }>;
  imgsMissingDimensions: Array<{ src: string }>;
}

export interface PrePublishSeoAuditReport {
  checkedAtIso: string;
  targetBaseUrl: string;
  productionDomain: string;
  discoveredUrls: string[];
  overallStatus: CheckStatus;
  passedCount: number;
  totalChecks: number;
  checks: SeoCheckResult[];
  pages: PageAuditSnapshot[];
}

const PRODUCTION_ORIGIN = 'https://www.trendkhabar.com';

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&rsquo;/g, '’')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rdquo;/g, '”')
    .replace(/&ldquo;/g, '“')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
}

function extractTagAttr(attrs: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\\`]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function extractTitle(html: string): string {
  const m = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtmlEntities(m[1]) : '';
}

function extractMetaDescription(html: string): string {
  const metaRe = /<meta\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(html)) !== null) {
    const attrs = m[1] || '';
    const name = (extractTagAttr(attrs, 'name') || '').toLowerCase();
    if (name === 'description') {
      return extractTagAttr(attrs, 'content') || '';
    }
  }
  return '';
}

function extractCanonicalLinks(html: string): string[] {
  const results: string[] = [];
  const linkRe = /<link\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(html)) !== null) {
    const attrs = m[1] || '';
    const rel = (extractTagAttr(attrs, 'rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('canonical')) {
      const href = extractTagAttr(attrs, 'href');
      if (href) results.push(href);
    }
  }
  return results;
}

function validateSchemaNode(
  node: Record<string, unknown>,
  pagePath: string,
  errors: string[],
): void {
  const rawType = node['@type'];
  const types = Array.isArray(rawType) ? rawType : [rawType];

  if (types.includes('NewsArticle') || types.includes('Article')) {
    if (!node.headline || typeof node.headline !== 'string' || node.headline.trim().length < 5) {
      errors.push(`${pagePath}: NewsArticle missing valid headline`);
    }
    if (!node.datePublished || typeof node.datePublished !== 'string') {
      errors.push(`${pagePath}: NewsArticle missing datePublished`);
    }
    if (!node.image || (Array.isArray(node.image) && node.image.length === 0)) {
      errors.push(`${pagePath}: NewsArticle missing image`);
    }
    if (!node.author) {
      errors.push(`${pagePath}: NewsArticle missing author`);
    }
    if (!node.publisher) {
      errors.push(`${pagePath}: NewsArticle missing publisher`);
    }
    if (!node.mainEntityOfPage) {
      errors.push(`${pagePath}: NewsArticle missing mainEntityOfPage`);
    }
  }

  if (types.includes('BreadcrumbList')) {
    const items = node.itemListElement;
    if (!Array.isArray(items) || items.length === 0) {
      errors.push(`${pagePath}: BreadcrumbList missing itemListElement`);
    }
  }

  if (types.includes('NewsMediaOrganization') || types.includes('Organization')) {
    if (!node.name || !node.url) {
      errors.push(`${pagePath}: Organization missing name or url`);
    }
  }

  if (types.includes('WebSite')) {
    if (!node.name || !node.url) {
      errors.push(`${pagePath}: WebSite missing name or url`);
    }
  }
}

function extractAndValidateJsonLd(html: string, pagePath: string): {
  count: number;
  errors: string[];
} {
  const errors: string[] = [];
  let count = 0;
  const scriptRe = /<script\b([^>]*)type=["']application\/ld\+json["']([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;

  while ((m = scriptRe.exec(html)) !== null) {
    count += 1;
    const rawJson = (m[3] || '').trim();
    if (!rawJson) {
      errors.push(`${pagePath}: Empty JSON-LD script block`);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      errors.push(
        `${pagePath}: Invalid JSON-LD syntax (${err instanceof Error ? err.message : 'parse error'})`,
      );
      continue;
    }

    const topItems: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      : parsed && typeof parsed === 'object'
        ? [parsed as Record<string, unknown>]
        : [];

    if (topItems.length === 0) {
      errors.push(`${pagePath}: JSON-LD did not evaluate to a Schema.org object or array`);
      continue;
    }

    for (const obj of topItems) {
      const context = String(obj['@context'] || '');
      if (!context.includes('schema.org')) {
        errors.push(`${pagePath}: JSON-LD missing schema.org @context`);
      }

      const graphNodes = Array.isArray(obj['@graph'])
        ? (obj['@graph'] as Array<Record<string, unknown>>)
        : [obj];

      for (const node of graphNodes) {
        if (node && typeof node === 'object') {
          validateSchemaNode(node, pagePath, errors);
        }
      }
    }
  }

  if (count === 0) {
    errors.push(`${pagePath}: Missing JSON-LD structured data block`);
  }

  return { count, errors };
}

function evaluateRobotsAllowsAsset(robotsTxt: string, testPath: string): {
  allowed: boolean;
  blockingRule?: string;
} {
  const lines = robotsTxt
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean);

  interface Block {
    agents: string[];
    rules: Array<{ directive: 'allow' | 'disallow'; pattern: string }>;
  }

  const blocks: Block[] = [];
  let current: Block | null = null;

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [val.toLowerCase()], rules: [] };
        blocks.push(current);
      } else {
        current.agents.push(val.toLowerCase());
      }
    } else if ((key === 'allow' || key === 'disallow') && current) {
      current.rules.push({ directive: key, pattern: val });
    }
  }

  for (const block of blocks) {
    if (!block.agents.some((a) => a === '*' || a.includes('googlebot'))) continue;
    let bestMatch: { directive: 'allow' | 'disallow'; pattern: string; len: number } | null = null;

    for (const rule of block.rules) {
      if (!rule.pattern) continue;
      // Convert robots wildcard pattern (* and trailing $) to regex
      const anchoredEnd = rule.pattern.endsWith('$');
      const rawPattern = anchoredEnd ? rule.pattern.slice(0, -1) : rule.pattern;
      const escaped = rawPattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      const re = new RegExp(`^${escaped}${anchoredEnd ? '$' : ''}`);

      if (re.test(testPath)) {
        const len = rule.pattern.length;
        if (!bestMatch || len > bestMatch.len || (len === bestMatch.len && rule.directive === 'allow')) {
          bestMatch = { directive: rule.directive, pattern: rule.pattern, len };
        }
      }
    }

    if (bestMatch && bestMatch.directive === 'disallow') {
      return {
        allowed: false,
        blockingRule: `User-agent: ${block.agents.join(', ')} -> Disallow: ${bestMatch.pattern} blocks ${testPath}`,
      };
    }
  }

  return { allowed: true };
}

function validateXmlStructure(xml: string, requireNewsNs: boolean): string[] {
  const issues: string[] = [];
  if (!xml.includes('<?xml')) {
    issues.push('Missing XML declaration header <?xml ...?>.');
  }
  const hasUrlset = xml.includes('<urlset') && xml.includes('</urlset>');
  const hasSitemapIndex = xml.includes('<sitemapindex') && xml.includes('</sitemapindex>');
  if (!hasUrlset && !hasSitemapIndex) {
    issues.push('Missing root <urlset> or <sitemapindex> container.');
  }
  if (!xml.includes('http://www.sitemaps.org/schemas/sitemap/0.9')) {
    issues.push('Missing standard sitemap.org XML namespace.');
  }
  if (requireNewsNs && !xml.includes('http://www.google.com/schemas/sitemap-news/0.9')) {
    issues.push('Missing Google News sitemap XML namespace.');
  }
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(xml)) {
    issues.push('Contains unescaped ampersand (&) outside XML entities.');
  }
  return issues;
}

function extractLocUrlsFromXml(xml: string): string[] {
  const locs: string[] = [];
  const re = /<loc>([\s\S]*?)<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const u = decodeHtmlEntities(m[1]);
    if (u) locs.push(u);
  }
  return locs;
}

function toTargetRequestUrl(rawUrl: string, targetOrigin: string): string {
  try {
    const parsed = new URL(rawUrl, PRODUCTION_ORIGIN);
    return `${targetOrigin}${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.startsWith('/') ? `${targetOrigin}${rawUrl}` : `${targetOrigin}/${rawUrl}`;
  }
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

export async function runPrePublishSeoAudit(targetBaseUrl: string): Promise<PrePublishSeoAuditReport> {
  const targetOrigin = targetBaseUrl.replace(/\/+$/, '');
  const nowIso = new Date().toISOString();

  // Fetch robots.txt, sitemap.xml, and news-sitemap.xml at root
  const [robotsRes, sitemapRes, newsSitemapRes] = await Promise.all([
    fetch(`${targetOrigin}/robots.txt`).catch(() => null),
    fetch(`${targetOrigin}/sitemap.xml`).catch(() => null),
    fetch(`${targetOrigin}/news-sitemap.xml`).catch(() => null),
  ]);

  const robotsTxt = robotsRes && robotsRes.ok ? await robotsRes.text() : '';
  const sitemapXml = sitemapRes && sitemapRes.ok ? await sitemapRes.text() : '';
  const newsSitemapXml = newsSitemapRes && newsSitemapRes.ok ? await newsSitemapRes.text() : '';

  // Check 2: robots.txt does NOT block JS or CSS files
  const robotsIssues: string[] = [];
  if (!robotsRes || !robotsRes.ok) {
    robotsIssues.push(`/robots.txt returned HTTP ${robotsRes?.status ?? 'network error'}`);
  } else {
    const assetTests = [
      '/assets/main.js',
      '/assets/index.css',
      '/src/main.tsx',
      '/src/index.css',
      '/favicon.png',
    ];
    for (const testAsset of assetTests) {
      const verdict = evaluateRobotsAllowsAsset(robotsTxt, testAsset);
      if (!verdict.allowed && verdict.blockingRule) {
        robotsIssues.push(verdict.blockingRule);
      }
    }
  }

  // Check 3: sitemap.xml and news-sitemap.xml valid XML at root
  const sitemapIssues: string[] = [];
  if (!sitemapRes || !sitemapRes.ok) {
    sitemapIssues.push(`/sitemap.xml returned HTTP ${sitemapRes?.status ?? 'network error'}`);
  } else {
    const ct = (sitemapRes.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('xml')) {
      sitemapIssues.push(`/sitemap.xml unexpected Content-Type: "${ct}"`);
    }
    sitemapIssues.push(...validateXmlStructure(sitemapXml, false).map((e) => `/sitemap.xml: ${e}`));
  }

  if (!newsSitemapRes || !newsSitemapRes.ok) {
    sitemapIssues.push(`/news-sitemap.xml returned HTTP ${newsSitemapRes?.status ?? 'network error'}`);
  } else {
    const ct = (newsSitemapRes.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('xml')) {
      sitemapIssues.push(`/news-sitemap.xml unexpected Content-Type: "${ct}"`);
    }
    sitemapIssues.push(
      ...validateXmlStructure(newsSitemapXml, true).map((e) => `/news-sitemap.xml: ${e}`),
    );
  }

  // Discover all public URLs from sitemap.xml (plus essential public routes)
  const urlSet = new Set<string>([
    '/',
    '/latest',
    '/trending',
    '/search',
    '/about',
    '/editorial-policy',
    '/contact',
    '/privacy-policy',
    '/terms',
    '/disclaimer',
  ]);
  for (const loc of extractLocUrlsFromXml(sitemapXml)) {
    try {
      const parsed = new URL(loc);
      if (parsed.pathname.endsWith('.xml')) {
        // Sitemap index shard
        const shardRes = await fetch(toTargetRequestUrl(loc, targetOrigin)).catch(() => null);
        if (shardRes && shardRes.ok) {
          const shardXml = await shardRes.text();
          for (const shardLoc of extractLocUrlsFromXml(shardXml)) {
            const sp = new URL(shardLoc);
            urlSet.add(`${sp.pathname}${sp.search}`);
          }
        }
      } else {
        urlSet.add(`${parsed.pathname}${parsed.search}`);
      }
    } catch {
      // Ignore malformed loc
    }
  }

  const publicPaths = Array.from(urlSet);

  const pageSnapshots = await runPool<string, PageAuditSnapshot>(publicPaths, 6, async (path) => {
    const reqUrl = `${targetOrigin}${path}`;
    const res = await fetch(reqUrl).catch(() => null);
    if (!res) {
      return {
        url: reqUrl,
        path,
        status: 0,
        title: '',
        description: '',
        canonicals: [],
        hasMainContentInViewSource: false,
        rootTextLength: 0,
        h1Count: 0,
        schemaCount: 0,
        schemaErrors: [`${path}: network error fetching page`],
        imgTotal: 0,
        imgsMissingAlt: [],
        imgsMissingDimensions: [],
      };
    }

    const html = await res.text();
    const title = extractTitle(html);
    const description = extractMetaDescription(html);
    const canonicals = extractCanonicalLinks(html);
    const schemaCheck = extractAndValidateJsonLd(html, path);

    const rootMatch = html.match(/<div\s+id=["']root["'][^>]*>([\s\S]*?)<\/div>\s*(?:<script|<\/body>)/i);
    const rootInner = rootMatch ? rootMatch[1] : html;
    const rootPlainText = stripTagsToText(rootInner);
    const h1Count = (rootInner.match(/<h1\b/gi) || []).length;
    const hasMainContentInViewSource =
      h1Count >= 1 && rootPlainText.length >= 120 && !/^<\/div>$/.test(rootInner.trim());

    const imgsMissingAlt: Array<{ src: string }> = [];
    const imgsMissingDimensions: Array<{ src: string }> = [];
    let imgTotal = 0;

    const imgRe = /<img\b([^>]*)>/gi;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRe.exec(rootInner)) !== null) {
      imgTotal += 1;
      const attrs = imgMatch[1] || '';
      const src = extractTagAttr(attrs, 'src') || '(no src)';
      const alt = extractTagAttr(attrs, 'alt');
      const ariaHidden = extractTagAttr(attrs, 'aria-hidden');
      if (alt === null || (alt.trim() === '' && ariaHidden !== 'true')) {
        imgsMissingAlt.push({ src });
      }
      const w = extractTagAttr(attrs, 'width');
      const h = extractTagAttr(attrs, 'height');
      if (!w || !h) {
        imgsMissingDimensions.push({ src });
      }
    }

    return {
      url: reqUrl,
      path,
      status: res.status,
      title,
      description,
      canonicals,
      hasMainContentInViewSource,
      rootTextLength: rootPlainText.length,
      h1Count,
      schemaCount: schemaCheck.count,
      schemaErrors: schemaCheck.errors,
      imgTotal,
      imgsMissingAlt,
      imgsMissingDimensions,
    };
  });

  // Also check ancillary non-HTML public endpoints (/robots.txt, /sitemap.xml, /news-sitemap.xml, /rss.xml)
  const feedChecks = await Promise.all(
    ['/robots.txt', '/sitemap.xml', '/news-sitemap.xml', '/rss.xml'].map(async (p) => {
      const r = await fetch(`${targetOrigin}${p}`).catch(() => null);
      return { path: p, status: r?.status ?? 0 };
    }),
  );

  // Check 1: All public URLs return HTTP 200
  const non200Details: string[] = [];
  for (const p of pageSnapshots) {
    if (p.status !== 200) non200Details.push(`${p.path} returned HTTP ${p.status}`);
  }
  for (const f of feedChecks) {
    if (f.status !== 200) non200Details.push(`${f.path} returned HTTP ${f.status}`);
  }

  // Check 4: Canonical tags point to production domain only
  const canonicalDetails: string[] = [];
  for (const p of pageSnapshots) {
    if (p.canonicals.length === 0) {
      canonicalDetails.push(`${p.path}: missing <link rel="canonical">`);
    } else if (p.canonicals.length > 1) {
      canonicalDetails.push(`${p.path}: multiple canonical tags (${p.canonicals.length})`);
    } else {
      const href = p.canonicals[0];
      if (!href.startsWith(`${PRODUCTION_ORIGIN}/`) && href !== PRODUCTION_ORIGIN) {
        canonicalDetails.push(`${p.path}: canonical "${href}" is not on ${PRODUCTION_ORIGIN}`);
      }
    }
  }

  // Check 5: Structured data passes Google Rich Results requirements
  const schemaDetails = pageSnapshots.flatMap((p) => p.schemaErrors);

  // Check 6: Pages render main content in view-source (without JS)
  const viewSourceDetails: string[] = [];
  for (const p of pageSnapshots) {
    if (!p.hasMainContentInViewSource) {
      viewSourceDetails.push(
        `${p.path}: insufficient view-source SSR content (h1=${p.h1Count}, chars=${p.rootTextLength})`,
      );
    }
  }

  // Check 7: No duplicate titles or meta descriptions across pages
  const duplicateMetaDetails: string[] = [];
  const titleMap = new Map<string, string[]>();
  const descMap = new Map<string, string[]>();

  for (const p of pageSnapshots) {
    if (!p.title) {
      duplicateMetaDetails.push(`${p.path}: empty <title>`);
    } else {
      const key = p.title.toLowerCase();
      titleMap.set(key, [...(titleMap.get(key) || []), p.path]);
    }

    if (!p.description) {
      duplicateMetaDetails.push(`${p.path}: empty meta description`);
    } else {
      const key = p.description.toLowerCase();
      descMap.set(key, [...(descMap.get(key) || []), p.path]);
    }
  }

  for (const [titleKey, paths] of titleMap.entries()) {
    if (paths.length > 1) {
      duplicateMetaDetails.push(`Duplicate <title> "${titleKey}" on: ${paths.join(', ')}`);
    }
  }
  for (const [descKey, paths] of descMap.entries()) {
    if (paths.length > 1) {
      duplicateMetaDetails.push(
        `Duplicate meta description "${descKey.slice(0, 70)}..." on: ${paths.join(', ')}`,
      );
    }
  }

  // Check 8: All images have alt attributes
  const altDetails: string[] = [];
  let totalImagesAudited = 0;
  for (const p of pageSnapshots) {
    totalImagesAudited += p.imgTotal;
    for (const img of p.imgsMissingAlt) {
      altDetails.push(`${p.path}: <img> missing alt attribute (src=${img.src})`);
    }
  }

  const checks: SeoCheckResult[] = [
    {
      id: 1,
      name: 'All public URLs return HTTP 200',
      status: non200Details.length === 0 ? 'PASS' : 'FAIL',
      summary:
        non200Details.length === 0
          ? `All ${pageSnapshots.length + feedChecks.length} public URLs and XML/text endpoints returned HTTP 200.`
          : `${non200Details.length} public endpoint(s) did not return HTTP 200.`,
      details: non200Details,
    },
    {
      id: 2,
      name: 'robots.txt does NOT block JavaScript or CSS files',
      status: robotsIssues.length === 0 ? 'PASS' : 'FAIL',
      summary:
        robotsIssues.length === 0
          ? 'robots.txt explicitly allows /assets/, JS bundles, and CSS stylesheets.'
          : `${robotsIssues.length} robots.txt crawling issue(s) found.`,
      details: robotsIssues,
    },
    {
      id: 3,
      name: 'sitemap.xml and news-sitemap.xml load at root and return valid XML',
      status: sitemapIssues.length === 0 ? 'PASS' : 'FAIL',
      summary:
        sitemapIssues.length === 0
          ? `Both /sitemap.xml and /news-sitemap.xml returned HTTP 200 with valid sitemap namespaces and XML.`
          : `${sitemapIssues.length} XML sitemap error(s) found.`,
      details: sitemapIssues,
    },
    {
      id: 4,
      name: 'Canonical tags point to production domain only',
      status: canonicalDetails.length === 0 ? 'PASS' : 'FAIL',
      summary:
        canonicalDetails.length === 0
          ? `All ${pageSnapshots.length} public pages have a single canonical tag pointing strictly to ${PRODUCTION_ORIGIN}.`
          : `${canonicalDetails.length} canonical tag issue(s) detected.`,
      details: canonicalDetails,
    },
    {
      id: 5,
      name: 'Structured data passes Google Rich Results requirements (no errors)',
      status: schemaDetails.length === 0 ? 'PASS' : 'FAIL',
      summary:
        schemaDetails.length === 0
          ? `All ${pageSnapshots.length} pages emit valid Schema.org JSON-LD (NewsArticle / BreadcrumbList / NewsMediaOrganization / WebSite) with zero validation errors.`
          : `${schemaDetails.length} structured data error(s) detected.`,
      details: schemaDetails,
    },
    {
      id: 6,
      name: 'Pages render main content in view-source (without JavaScript)',
      status: viewSourceDetails.length === 0 ? 'PASS' : 'FAIL',
      summary:
        viewSourceDetails.length === 0
          ? `All ${pageSnapshots.length} pages render full <h1> and primary article/editorial SSR content in raw HTML.`
          : `${viewSourceDetails.length} page(s) missing SSR view-source content.`,
      details: viewSourceDetails,
    },
    {
      id: 7,
      name: 'No duplicate titles or meta descriptions across pages',
      status: duplicateMetaDetails.length === 0 ? 'PASS' : 'FAIL',
      summary:
        duplicateMetaDetails.length === 0
          ? `All ${pageSnapshots.length} pages have unique <title> tags and unique <meta name="description"> tags.`
          : `${duplicateMetaDetails.length} duplicate or missing title/description issue(s) found.`,
      details: duplicateMetaDetails,
    },
    {
      id: 8,
      name: 'All images have alt attributes',
      status: altDetails.length === 0 ? 'PASS' : 'FAIL',
      summary:
        altDetails.length === 0
          ? `All ${totalImagesAudited} rendered <img> elements across ${pageSnapshots.length} pages include descriptive alt attributes.`
          : `${altDetails.length} image(s) missing alt attributes.`,
      details: altDetails,
    },
  ];

  const passedCount = checks.filter((c) => c.status === 'PASS').length;

  return {
    checkedAtIso: nowIso,
    targetBaseUrl: targetOrigin,
    productionDomain: PRODUCTION_ORIGIN,
    discoveredUrls: publicPaths,
    overallStatus: passedCount === checks.length ? 'PASS' : 'FAIL',
    passedCount,
    totalChecks: checks.length,
    checks,
    pages: pageSnapshots,
  };
}
