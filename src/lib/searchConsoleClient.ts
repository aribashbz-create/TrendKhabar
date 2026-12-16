import type { SearchConsoleKeyword, SearchConsoleOverview } from '../types/news.ts';

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function emptyOverview(
  status: SearchConsoleOverview['status'],
  siteUrl: string,
  errorMessage?: string,
): SearchConsoleOverview {
  return {
    status,
    siteUrl,
    totalClicks: 0,
    totalImpressions: 0,
    averageCtr: 0,
    averagePosition: 0,
    topKeywords: [],
    pageMetrics: {},
    errorMessage,
  };
}

interface SearchAnalyticsRow {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
}

export async function fetchSearchConsoleOverview(
  siteUrl: string,
  accessToken: string | null,
): Promise<SearchConsoleOverview> {
  const cleanSiteUrl = siteUrl.trim();
  if (!cleanSiteUrl) {
    return emptyOverview('unlinked', '');
  }

  if (!accessToken) {
    return emptyOverview(
      'needs_auth',
      cleanSiteUrl,
      'Sign in with a Google account authorized for this Search Console property to sync Search Analytics.',
    );
  }

  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - 28 * 24 * 60 * 60 * 1000);
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(cleanSiteUrl)}/searchAnalytics/query`;

  try {
    const [keywordRes, pageRes] = await Promise.all([
      fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          startDate: formatIsoDate(startDate),
          endDate: formatIsoDate(endDate),
          dimensions: ['query'],
          rowLimit: 15,
        }),
      }),
      fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          startDate: formatIsoDate(startDate),
          endDate: formatIsoDate(endDate),
          dimensions: ['page'],
          rowLimit: 50,
        }),
      }),
    ]);

    if (keywordRes.status === 401 || keywordRes.status === 403 || pageRes.status === 401 || pageRes.status === 403) {
      return emptyOverview(
        'needs_auth',
        cleanSiteUrl,
        'Search Console API scope (webmasters.readonly) or property access is not granted for the current OAuth session.',
      );
    }

    if (!keywordRes.ok) {
      const errBody = await keywordRes.text().catch(() => '');
      return emptyOverview(
        'error',
        cleanSiteUrl,
        errBody || `Search Console API returned HTTP ${keywordRes.status}.`,
      );
    }

    const keywordJson = (await keywordRes.json()) as { rows?: SearchAnalyticsRow[] };
    const pageJson = pageRes.ok
      ? ((await pageRes.json()) as { rows?: SearchAnalyticsRow[] })
      : { rows: [] };

    const topKeywords: SearchConsoleKeyword[] = (keywordJson.rows || []).map((row) => ({
      query: row.keys?.[0] || '(not set)',
      clicks: Number(row.clicks || 0),
      impressions: Number(row.impressions || 0),
      ctr: Number(row.ctr || 0),
      position: Number(row.position || 0),
    }));

    const pageMetrics: SearchConsoleOverview['pageMetrics'] = {};
    let totalClicks = 0;
    let totalImpressions = 0;
    let weightedPos = 0;

    const rowsForTotals = (pageJson.rows && pageJson.rows.length > 0)
      ? pageJson.rows
      : (keywordJson.rows || []);

    for (const row of pageJson.rows || []) {
      const rawPage = row.keys?.[0];
      if (!rawPage) continue;
      let pathKey = rawPage;
      try {
        pathKey = new URL(rawPage).pathname;
      } catch {
        // Keep raw key
      }
      pageMetrics[pathKey] = {
        clicks: Number(row.clicks || 0),
        impressions: Number(row.impressions || 0),
        ctr: Number(row.ctr || 0),
        position: Number(row.position || 0),
      };
    }

    for (const row of rowsForTotals) {
      const clicks = Number(row.clicks || 0);
      const impressions = Number(row.impressions || 0);
      const pos = Number(row.position || 0);
      totalClicks += clicks;
      totalImpressions += impressions;
      weightedPos += pos * Math.max(1, impressions);
    }

    const totalWeight = rowsForTotals.reduce(
      (sum, r) => sum + Math.max(1, Number(r.impressions || 0)),
      0,
    );

    const averageCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
    const averagePosition = totalWeight > 0 ? weightedPos / totalWeight : 0;

    return {
      status: 'linked',
      siteUrl: cleanSiteUrl,
      totalClicks,
      totalImpressions,
      averageCtr,
      averagePosition,
      topKeywords,
      pageMetrics,
    };
  } catch (err) {
    return emptyOverview(
      'error',
      cleanSiteUrl,
      err instanceof Error ? err.message : 'Network error connecting to Search Console API.',
    );
  }
}
