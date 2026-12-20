import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Link } from '../../lib/router.tsx';
import {
  deleteArticleCommentRecord,
  moderateArticleComment,
} from '../../lib/newsStore.ts';
import type { ArticleComment, CommentStatus } from '../../types/news.ts';
import { formatEditorialDate } from '../ArticleCard.tsx';

interface CommentsModerationViewProps {
  comments: ArticleComment[];
  hasGoogleAdmin: boolean;
  loadError?: string;
  onRefresh: () => Promise<void>;
}

export function CommentsModerationView({
  comments,
  hasGoogleAdmin,
  loadError,
  onRefresh,
}: CommentsModerationViewProps) {
  const [filter, setFilter] = useState<'all' | CommentStatus>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const counts = {
    pending: comments.filter((c) => c.status === 'pending').length,
    approved: comments.filter((c) => c.status === 'approved').length,
    rejected: comments.filter((c) => c.status === 'rejected').length,
    all: comments.length,
  };

  const visible = filter === 'all' ? comments : comments.filter((c) => c.status === filter);

  const handleModerate = async (comment: ArticleComment, nextStatus: CommentStatus) => {
    setBusyId(comment.id);
    setError('');
    try {
      await moderateArticleComment(comment, nextStatus);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update comment status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setError('');
    try {
      await deleteArticleCommentRecord(id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete comment.');
    } finally {
      setBusyId(null);
    }
  };

  if (!hasGoogleAdmin) {
    return (
      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 space-y-1.5 text-sm text-[#6E6E73]">
        <p className="font-semibold text-[#1D1D1F]">Comment moderation unavailable in read-only mode</p>
        <p>
          Reviewing and moderating reader comments requires server-side database write credentials,
          which are not configured for password-only sessions.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'pending', label: `Pending (${counts.pending})` },
              { id: 'approved', label: `Approved (${counts.approved})` },
              { id: 'rejected', label: `Rejected (${counts.rejected})` },
              { id: 'all', label: `All (${counts.all})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`min-h-[38px] px-4 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                filter === item.id
                  ? 'bg-[#0071E3] text-white'
                  : 'bg-[#F5F5F7] text-[#1D1D1F] hover:bg-[#E5E5EA]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4 text-[#6E6E73]" />
          <span>Refresh</span>
        </button>
      </div>

      {(error || loadError) && (
        <div className="flex items-start gap-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm font-medium text-[#DC2626]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error || loadError}</span>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-10 text-center space-y-2">
          <MessageSquare className="w-7 h-7 text-[#86868B] mx-auto" />
          <p className="text-[15px] font-medium text-[#1D1D1F]">
            No {filter === 'all' ? '' : `${filter} `}comments found.
          </p>
          <p className="text-sm text-[#6E6E73]">
            New guest submissions appear here for approval before going live on articles.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((comment) => {
            const busy = busyId === comment.id;
            return (
              <article
                key={comment.id}
                className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold text-[#1D1D1F]">
                        {comment.authorName}
                      </span>
                      <span
                        className={`text-xs font-medium px-2.5 py-0.5 rounded-full capitalize ${
                          comment.status === 'approved'
                            ? 'bg-[#ECFDF5] text-[#15803D]'
                            : comment.status === 'rejected'
                              ? 'bg-[#FEF2F2] text-[#DC2626]'
                              : 'bg-[#FFF7ED] text-[#C2410C]'
                        }`}
                      >
                        {comment.status}
                      </span>
                    </div>
                    <div className="text-xs text-[#6E6E73] mt-1 flex flex-wrap items-center gap-2">
                      <Link
                        to={`/post/${comment.postSlug}`}
                        className="inline-flex items-center gap-1 text-[#0071E3] hover:underline truncate max-w-[320px]"
                      >
                        <span className="truncate">{comment.postTitle || comment.postSlug}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </Link>
                      {comment.createdAt && (
                        <>
                          <span>·</span>
                          <span>{formatEditorialDate(comment.createdAt)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {comment.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleModerate(comment, 'approved')}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg text-xs font-medium bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                    )}
                    {comment.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleModerate(comment, 'rejected')}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg text-xs font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                        <span>Reject</span>
                      </button>
                    )}
                    {confirmDeleteId === comment.id ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(comment.id)}
                        className="min-h-[36px] px-3 rounded-lg text-xs font-medium bg-[#DC2626] text-white cursor-pointer disabled:opacity-50"
                      >
                        Confirm Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(comment.id)}
                        aria-label="Delete comment"
                        className="p-2 rounded-lg text-[#6E6E73] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[15px] text-[#1D1D1F] leading-relaxed whitespace-pre-wrap break-words pt-2 border-t border-[#E5E5EA]">
                  {comment.body}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
