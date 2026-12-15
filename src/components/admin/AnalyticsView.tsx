import { BarChart3, Clock, Edit3, ExternalLink, Eye, Flame, TrendingUp, Trophy, Users } from 'lucide-react';
import { formatEditorialDate } from '../ArticleCard.tsx';
import { Link } from '../../lib/router.tsx';
import type { AdminOverviewData, Article } from '../../types/news.ts';

interface AnalyticsViewProps {
  overview: AdminOverviewData | null;
  articles: Article[];
  onEditArticle?: (article: Article) => void;
}

export function AnalyticsView({ overview, articles, onEditArticle }: AnalyticsViewProps) {
  const totalViews =
    overview?.stats.totalViews ?? articles.reduce((sum, a) => sum + (a.viewsCount || 0), 0);
  const publishedArticles = articles.filter((a) => a.status === 'published');
  const draftCount = articles.filter((a) => a.status === 'draft').length;
  const scheduledCount = articles.filter((a) => a.status === 'scheduled').length;
  const avgViews =
    publishedArticles.length > 0 ? Math.round(totalViews / publishedArticles.length) : 0;

  const activeTrending = articles.filter((a) => a.isTrendingActive);
  const trendingViews = activeTrending.reduce((sum, a) => sum + (a.viewsCount || 0), 0);
  const trendingSharePct =
    totalViews > 0 ? Math.round((trendingViews / totalViews) * 100) : 0;

  const topArticles = [...articles]
    .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0))
    .slice(0, 10);

  const peakViews = topArticles[0]?.viewsCount || 0;

  const categoryViewsMap = new Map<string, { count: number; views: number }>();
  for (const art of articles) {
    const catName = art.categoryName || 'General';
    const current = categoryViewsMap.get(catName) || { count: 0, views: 0 };
    categoryViewsMap.set(catName, {
      count: current.count + 1,
      views: current.views + (art.viewsCount || 0),
    });
  }

  const categoryStats = Array.from(categoryViewsMap.entries())
    .map(([name, data]) => ({
      name,
      ...data,
    }))
    .sort((a, b) => b.views - a.views);

  return (
    <div className="space-y-8 max-w-6xl">
      <div className="pb-4 border-b border-[#E5DFD5]">
        <h2 className="font-serif-headline text-2xl sm:text-3xl font-bold text-[#141210] flex items-center gap-2.5">
          <TrendingUp className="w-6 h-6 text-[#6a24d2]" />
          <span>Readership Analytics &amp; View Tracking</span>
        </h2>
        <p className="text-sm text-[#57534E] mt-1">
          Live article readership recorded in Firestore, top-performing dispatches, and coverage desk distribution.
        </p>
      </div>

      {/* Real-Data KPI Overview Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5DFD5] p-5 border-t-2 border-t-[#6a24d2]">
          <div className="flex items-center justify-between text-[#57534E] mb-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">
              Total Lifetime Reads
            </span>
            <Eye className="w-4 h-4 text-[#6a24d2]" />
          </div>
          <div className="text-3xl font-bold font-tabular text-[#141210]">
            {totalViews.toLocaleString()}
          </div>
          <div className="text-xs text-[#57534E] mt-1.5 font-tabular">
            {trendingSharePct}% from {activeTrending.length} active trending stories
          </div>
        </div>

        <div className="bg-white border border-[#E5DFD5] p-5 border-t-2 border-t-[#141210]">
          <div className="flex items-center justify-between text-[#57534E] mb-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">
              Published Dispatches
            </span>
            <BarChart3 className="w-4 h-4 text-[#6a24d2]" />
          </div>
          <div className="text-3xl font-bold font-tabular text-[#141210]">
            {publishedArticles.length}
          </div>
          <div className="text-xs text-[#57534E] mt-1.5 font-tabular">
            {draftCount} drafts · {scheduledCount} scheduled · {categoryStats.length} desks
          </div>
        </div>

        <div className="bg-white border border-[#E5DFD5] p-5 border-t-2 border-t-[#141210]">
          <div className="flex items-center justify-between text-[#57534E] mb-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">
              Avg Reads per Story
            </span>
            <Trophy className="w-4 h-4 text-[#6a24d2]" />
          </div>
          <div className="text-3xl font-bold font-tabular text-[#141210]">
            {avgViews.toLocaleString()}
          </div>
          <div className="text-xs text-[#57534E] mt-1.5 font-tabular">
            Peak dispatch: {peakViews.toLocaleString()} reads
          </div>
        </div>

        <div className="bg-white border border-[#E5DFD5] p-5 border-t-2 border-t-[#141210]">
          <div className="flex items-center justify-between text-[#57534E] mb-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">
              Subscribers &amp; Inbox
            </span>
            <Users className="w-4 h-4 text-[#6a24d2]" />
          </div>
          <div className="text-3xl font-bold font-tabular text-[#141210]">
            {overview?.stats.subscriberCount ?? 0}
          </div>
          <div className="text-xs text-[#57534E] mt-1.5 font-tabular">
            {overview?.stats.inquiryCount ?? 0} reader inquiries archived
          </div>
        </div>
      </div>

      {/* Top Performing Dispatches Table */}
      <div className="bg-white border border-[#E5DFD5] overflow-hidden">
        <div className="px-6 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#6a24d2]" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Top Performing Dispatches
            </h3>
          </div>
          <span className="text-xs text-[#57534E] font-tabular">
            Ranked by verified article view counts
          </span>
        </div>
        <div className="divide-y divide-[#E5DFD5]">
          {topArticles.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#57534E]">
              No articles recorded in Firestore yet. Publish an article to begin tracking readership.
            </div>
          ) : (
            topArticles.map((art, index) => (
              <div
                key={art.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FFFFFF]/60 transition-colors"
              >
                <div className="flex items-start sm:items-center gap-4 min-w-0">
                  <div
                    className={`w-8 h-8 flex items-center justify-center text-xs font-bold font-tabular shrink-0 ${
                      index === 0
                        ? 'bg-[#6a24d2] text-white'
                        : index <= 2
                          ? 'bg-[#141210] text-white'
                          : 'bg-[#FFFFFF] border border-[#E5DFD5] text-[#57534E]'
                    }`}
                  >
                    {String(index + 1).padStart(2, '0')}
                  </div>
                  <div className="min-w-0">
                    <Link
                      to={`/post/${art.slug}`}
                      className="text-sm font-bold text-[#141210] hover:text-[#6a24d2] truncate block"
                    >
                      {art.title}
                    </Link>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] mt-1">
                      <span className="font-bold uppercase tracking-wider text-[#6a24d2]">
                        {art.categoryName || 'Dispatch'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{art.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>By {art.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-tabular">
                        <Clock className="w-3 h-3" />
                        {art.readingTimeMinutes} min
                      </span>
                      {art.publishedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatEditorialDate(art.publishedAt)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 pl-12 sm:pl-0">
                  <div className="text-left sm:text-right">
                    <div className="text-base font-bold font-tabular text-[#141210]">
                      {(art.viewsCount || 0).toLocaleString()}
                    </div>
                    <div className="text-[11px] uppercase tracking-wider text-[#57534E]">
                      reads
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {art.status === 'published' && (
                      <Link
                        to={`/post/${art.slug}`}
                        className="p-2 text-[#57534E] hover:text-[#6a24d2] border border-[#E5DFD5] bg-white"
                        ariaLabel="Open live article"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Link>
                    )}
                    {onEditArticle && (
                      <button
                        type="button"
                        onClick={() => onEditArticle(art)}
                        className="p-2 text-[#57534E] hover:text-[#141210] border border-[#E5DFD5] bg-white cursor-pointer"
                        aria-label="Edit article"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Category Readership Breakdown */}
      <div className="bg-white border border-[#E5DFD5] p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#E5DFD5]">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
            Coverage Desk Readership Share
          </h3>
          <span className="text-xs text-[#57534E] font-tabular">
            {categoryStats.length} desks represented
          </span>
        </div>
        {categoryStats.length === 0 ? (
          <p className="text-sm text-[#57534E]">No category readership recorded yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {categoryStats.map((cat) => {
              const percentage =
                totalViews > 0 ? Math.round((cat.views / totalViews) * 100) : 0;
              return (
                <div
                  key={cat.name}
                  className="border border-[#E5DFD5] p-4 space-y-2.5 bg-[#FFFFFF]"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-bold uppercase tracking-wider text-[#141210]">
                      {cat.name}
                    </span>
                    <span className="font-tabular text-[#57534E]">
                      {cat.views.toLocaleString()} reads ({percentage}% · {cat.count}{' '}
                      {cat.count === 1 ? 'story' : 'stories'})
                    </span>
                  </div>
                  <div className="w-full bg-[#E5DFD5] h-1.5 overflow-hidden">
                    <div
                      className="bg-[#6a24d2] h-full transition-all duration-500"
                      style={{ width: `${cat.views > 0 ? Math.max(4, percentage) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
