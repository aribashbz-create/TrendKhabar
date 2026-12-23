import { useState } from 'react';
import { Clock, Flame, RefreshCw, XCircle } from 'lucide-react';
import { formatEditorialDate } from '../ArticleCard.tsx';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import { updateTrendingControl } from '../../lib/newsStore.ts';
import type { Article } from '../../types/news.ts';

interface TrendingManagerProps {
  articles: Article[];
  onRefresh: () => Promise<void>;
}

export function TrendingManager({ articles, onRefresh }: TrendingManagerProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showAllEligible, setShowAllEligible] = useState(false);

  const now = Date.now();
  const activeTrending = articles.filter((a) => a.isTrendingActive);
  const expiredTrending = articles.filter(
    (a) =>
      !a.isTrendingActive &&
      a.trendingExpiresAt !== null &&
      new Date(a.trendingExpiresAt).getTime() <= now,
  );
  const eligiblePublished = articles.filter(
    (a) => a.status === 'published' && !a.isTrendingActive,
  );
  const visibleEligible = showAllEligible
    ? eligiblePublished
    : eligiblePublished.slice(0, 25);

  const runAction = async (
    article: Article,
    action: 'activate' | 'extend' | 'remove',
    days?: number,
  ) => {
    setBusyId(article.id);
    setFeedback('');
    try {
      await updateTrendingControl(article, action, days);
      void invalidateSeoCache({ trigger: `trending-${action}` });
      await onRefresh();
      setFeedback(
        action === 'activate'
          ? 'Article activated for a 10-day Trending window.'
          : action === 'extend'
            ? `Trending window extended by ${days} days.`
            : 'Trending status removed immediately; article remains published in its category.',
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Trending update failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunSync = async () => {
    setSyncing(true);
    setFeedback('');
    try {
      await onRefresh();
      setFeedback('10-day trending expiry windows recalculated from Firestore.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to sync trending windows.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#FFFFFF] border border-[#E5DFD5] p-5">
        <div>
          <h2 className="font-serif-headline text-2xl font-bold text-[#141210]">
            10-Day Trending Lifecycle Control
          </h2>
          <p className="text-xs text-[#57534E] mt-1">
            Articles marked Trending remain on /trending for exactly 10 days before automatically returning to their original category archive.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRunSync}
          disabled={syncing}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] hover:text-[#6a24d2] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          <span>Run Expiry Check</span>
        </button>
      </div>

      {feedback && (
        <div className="bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-medium text-[#881337]">
          {feedback}
        </div>
      )}

      <section className="bg-white border border-[#E5DFD5]">
        <div className="px-5 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#6a24d2]" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Active Trending Stories ({activeTrending.length})
            </h3>
          </div>
        </div>

        {activeTrending.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#57534E]">
            No articles are currently active in Trending.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFFFFF] text-[#57534E] border-b border-[#E5DFD5]">
                <tr>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Article</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Category</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Started</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Expires</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Remaining</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD5]">
                {activeTrending.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FFFFFF]/60">
                    <td className="py-3 px-4 font-medium text-[#141210] max-w-xs">
                      <div className="truncate font-semibold">{item.title}</div>
                      <div className="font-tabular text-[11px] text-[#57534E]">
                        {item.hasViewData
                          ? `${item.viewsCount.toLocaleString()} views`
                          : 'No view data recorded'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#44403C]">
                      {item.category?.name || 'Uncategorized'}
                    </td>
                    <td className="py-3 px-4 font-tabular text-[#57534E]">
                      {formatEditorialDate(item.trendingStartedAt)}
                    </td>
                    <td className="py-3 px-4 font-tabular text-[#57534E]">
                      {formatEditorialDate(item.trendingExpiresAt)}
                    </td>
                    <td className="py-3 px-4 font-tabular font-semibold text-[#6a24d2]">
                      {item.trendingRemainingDays}d ({item.trendingRemainingHours}h)
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => runAction(item, 'extend', 5)}
                        className="px-2.5 py-1 border border-[#E5DFD5] bg-white hover:border-[#6a24d2] font-semibold cursor-pointer"
                      >
                        +5 Days
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => runAction(item, 'extend', 10)}
                        className="px-2.5 py-1 border border-[#E5DFD5] bg-white hover:border-[#6a24d2] font-semibold cursor-pointer"
                      >
                        +10 Days
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => runAction(item, 'remove')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#6a24d2] hover:bg-[#521bb3] text-white font-semibold cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-[#E5DFD5]">
        <div className="px-5 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex items-center gap-2">
          <Clock className="w-4 h-4 text-[#57534E]" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
            Expired Trending Archive ({expiredTrending.length})
          </h3>
        </div>

        {expiredTrending.length === 0 ? (
          <div className="p-6 text-xs text-[#57534E]">
            No expired trending articles recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFFFFF] text-[#57534E] border-b border-[#E5DFD5]">
                <tr>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Article</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Category</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Expired On</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider">Current Status</th>
                  <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD5]">
                {expiredTrending.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FFFFFF]/60">
                    <td className="py-3 px-4 font-semibold text-[#141210] max-w-xs truncate">
                      {item.title}
                    </td>
                    <td className="py-3 px-4 text-[#44403C]">
                      {item.category?.name || 'News'}
                    </td>
                    <td className="py-3 px-4 font-tabular text-[#57534E]">
                      {formatEditorialDate(item.trendingExpiresAt)}
                    </td>
                    <td className="py-3 px-4 text-[#44403C] font-medium">
                      Published in {item.category?.name || 'Archive'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => runAction(item, 'activate')}
                        className="px-3 py-1 bg-[#6a24d2] hover:bg-[#521bb3] text-white font-semibold cursor-pointer"
                      >
                        Re-Activate (10d)
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-[#E5DFD5]">
        <div className="px-5 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
            Published Articles Eligible for Trending ({eligiblePublished.length})
          </h3>
          {eligiblePublished.length > 25 && (
            <button
              type="button"
              onClick={() => setShowAllEligible((prev) => !prev)}
              className="px-3 py-1 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] hover:text-[#6a24d2] cursor-pointer"
            >
              {showAllEligible
                ? 'Show top 25'
                : `Show all (${eligiblePublished.length.toLocaleString()})`}
            </button>
          )}
        </div>
        {eligiblePublished.length === 0 ? (
          <div className="p-6 text-xs text-[#57534E]">
            All published dispatches are currently active in Trending or no published dispatches exist yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E5DFD5]">
            {visibleEligible.map((item) => (
              <div
                key={item.id}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FFFFFF]/60"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#141210] truncate">{item.title}</p>
                  <p className="text-xs text-[#57534E]">
                    {item.category?.name || 'News'} · Published{' '}
                    {formatEditorialDate(item.publishedAt)} ·{' '}
                    <span className="font-tabular">
                      {item.hasViewData
                        ? `${item.viewsCount.toLocaleString()} views`
                        : 'No view data recorded'}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => runAction(item, 'activate')}
                  className="px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Mark Trending (10 Days)
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
