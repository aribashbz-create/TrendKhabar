import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { AlertCircle } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase.ts';
import type { Article } from '../../types/news.ts';

interface AnalyticsViewProps {
  articles: Article[];
}

interface ArticleViewRow {
  id: string;
  title: string;
  viewsCount: number;
}

function normalizeViewCount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return 0;
}

function sortRows(rows: ArticleViewRow[]): ArticleViewRow[] {
  return [...rows].sort((a, b) => {
    if (b.viewsCount !== a.viewsCount) return b.viewsCount - a.viewsCount;
    return a.title.localeCompare(b.title);
  });
}

export function AnalyticsView({ articles }: AnalyticsViewProps) {
  const [liveRows, setLiveRows] = useState<ArticleViewRow[] | null>(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const postsRef = collection(db, 'posts');
    const publishedQuery = query(
      postsRef,
      where('status', '==', 'published'),
      limit(500),
    );

    const unsubscribe = onSnapshot(
      publishedQuery,
      (snapshot) => {
        const nextRows: ArticleViewRow[] = snapshot.docs.map((docSnap) => {
          const data = docSnap.data() as {
            title?: unknown;
            viewsCount?: unknown;
          };
          const title =
            typeof data.title === 'string' && data.title.trim()
              ? data.title.trim()
              : docSnap.id;
          return {
            id: docSnap.id,
            title,
            viewsCount: normalizeViewCount(data.viewsCount),
          };
        });
        setLiveRows(sortRows(nextRows));
        setLoadError('');
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'posts');
        } catch (wrapped) {
          setLoadError(
            wrapped instanceof Error
              ? wrapped.message
              : 'Unable to load article view counts.',
          );
        }
      },
    );

    return () => {
      unsubscribe();
    };
  }, []);

  const fallbackRows = useMemo<ArticleViewRow[]>(() => {
    const published = articles.filter((a) => a.status === 'published');
    return sortRows(
      published.map((a) => ({
        id: a.id,
        title: a.title,
        viewsCount: normalizeViewCount(a.viewsCount),
      })),
    );
  }, [articles]);

  const rows = liveRows ?? fallbackRows;
  const totalArticles = rows.length;

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="pb-2 border-b border-[#E5E5EA]">
        <h2 className="text-2xl font-bold tracking-tight text-[#1D1D1F]">
          Analytics &amp; SEO
        </h2>
        <p className="text-sm text-[#6E6E73] mt-0.5">
          Published articles and individual view counts.
        </p>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm font-medium text-[#DC2626] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      <div className="max-w-xs bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="text-sm font-medium text-[#6E6E73]">Total Articles</div>
        <div className="text-[30px] font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight">
          {totalArticles.toLocaleString('en-US')}
        </div>
        <div className="text-[13px] text-[#6E6E73] mt-1">
          Published on the website
        </div>
      </div>

      <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E5EA]">
          <h3 className="text-base font-semibold text-[#1D1D1F]">
            Article Views
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-xs font-medium text-[#6E6E73] uppercase tracking-wider">
                <th className="py-3 px-5">Article Title</th>
                <th className="py-3 px-5 text-right whitespace-nowrap">
                  Total Views
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5EA] text-sm">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={2}
                    className="py-10 px-5 text-center text-[#86868B]"
                  >
                    No published articles found.
                  </td>
                </tr>
              ) : (
                rows.map((article) => (
                  <tr
                    key={article.id}
                    className="hover:bg-[#F5F5F7]/60 transition-colors"
                  >
                    <td className="py-3.5 px-5 font-medium text-[#1D1D1F]">
                      {article.title}
                    </td>
                    <td className="py-3.5 px-5 text-right font-tabular font-semibold text-[#1D1D1F] whitespace-nowrap">
                      {article.viewsCount.toLocaleString('en-US')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
