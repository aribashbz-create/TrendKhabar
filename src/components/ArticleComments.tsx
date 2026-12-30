import { useEffect, useState } from 'react';
import { Check, MessageSquare, Send } from 'lucide-react';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { formatEditorialDate } from '../lib/sharedUtils.ts';
import type { ArticleComment } from '../types/news.ts';

interface ArticleCommentsProps {
  postSlug: string;
  postTitle: string;
  commentsEnabled?: boolean;
}

export function ArticleComments({
  postSlug,
  postTitle,
  commentsEnabled = true,
}: ArticleCommentsProps) {
  const { getApprovedArticleComments } = usePublicRuntime();
  const [comments, setComments] = useState<ArticleComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [authorName, setAuthorName] = useState('');
  const [body, setBody] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'idle' | 'success' | 'error'; message?: string }>({
    type: 'idle',
  });

  useEffect(() => {
    if (!getApprovedArticleComments) return;
    let active = true;
    setLoading(true);
    void getApprovedArticleComments(postSlug)
      .then((items) => {
        if (active) setComments(items);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [postSlug, getApprovedArticleComments]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = authorName.trim();
    const cleanBody = body.trim();
    if (cleanName.length < 2 || cleanBody.length < 3) {
      setFeedback({
        type: 'error',
        message: 'Please enter your name (at least 2 characters) and a comment.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback({ type: 'idle' });
    try {
      const res = await fetch('/api/comments/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          postSlug,
          postTitle,
          authorName: cleanName,
          body: cleanBody,
          website: honeypot,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Unable to submit comment. Please try again.');
      }
      setFeedback({
        type: 'success',
        message: payload.message || 'Thank you — your comment is awaiting editorial approval.',
      });
      setAuthorName('');
      setBody('');
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to submit comment.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id="comments"
      aria-labelledby="comments-heading"
      className="mt-12 pt-10 border-t border-black/8 space-y-8"
    >
      <div className="flex items-center justify-between gap-4">
        <h2
          id="comments-heading"
          className="font-headline text-2xl font-extrabold text-[#17152B] flex items-center gap-2.5"
        >
          <MessageSquare className="w-5 h-5 text-[#F62970]" />
          <span>Reader Comments</span>
          {!loading && comments.length > 0 && (
            <span className="text-sm font-bold text-[#777489]">({comments.length})</span>
          )}
        </h2>
      </div>

      {commentsEnabled ? (
        <form
          onSubmit={handleSubmit}
          className="aurora-card p-5 sm:p-6 space-y-4 border border-black/8"
        >
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            className="sr-only"
            aria-hidden="true"
          />

          <div className="grid grid-cols-1 gap-4">
            <div>
              <label
                htmlFor="comment-author-name"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-1.5"
              >
                Your Name
              </label>
              <input
                id="comment-author-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={authorName}
                onChange={(e) => {
                  setAuthorName(e.target.value);
                  if (feedback.type !== 'idle') setFeedback({ type: 'idle' });
                }}
                placeholder="Enter your name"
                className="w-full rounded-xl border border-black/12 bg-white px-4 py-2.5 text-sm text-[#17152B] placeholder:text-[#777489] focus:outline-none focus:border-[#F62970] focus:ring-2 focus:ring-[#F62970]/15"
              />
            </div>

            <div>
              <label
                htmlFor="comment-body"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-1.5"
              >
                Comment
              </label>
              <textarea
                id="comment-body"
                rows={4}
                required
                minLength={3}
                maxLength={2000}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  if (feedback.type !== 'idle') setFeedback({ type: 'idle' });
                }}
                placeholder="Share a thoughtful perspective on this story..."
                className="w-full rounded-xl border border-black/12 bg-white px-4 py-3 text-sm text-[#17152B] placeholder:text-[#777489] focus:outline-none focus:border-[#F62970] focus:ring-2 focus:ring-[#F62970]/15 resize-y"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#777489]">
              Comments are reviewed by our editorial desk before publishing.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-bold uppercase tracking-wider aurora-cta-btn cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting...' : 'Post Comment'}</span>
            </button>
          </div>

          {feedback.type !== 'idle' && feedback.message && (
            <p
              className={`inline-flex items-center gap-2 text-xs font-semibold px-3.5 py-2 rounded-xl ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              {feedback.type === 'success' && <Check className="w-4 h-4 shrink-0" />}
              <span>{feedback.message}</span>
            </p>
          )}
        </form>
      ) : (
        <div className="aurora-card p-5 text-sm text-[#777489]">
          Comments are closed for this article.
        </div>
      )}

      {loading ? (
        commentsEnabled ? <p className="text-sm text-[#777489]">Loading comments...</p> : null
      ) : comments.length === 0 ? (
        commentsEnabled ? (
          <p className="text-sm text-[#777489]">
            No approved comments yet. Be the first to join the discussion.
          </p>
        ) : null
      ) : (
        <div className="space-y-4">
          {comments.map((comment) => {
            const initial = (comment.authorName || 'R').trim().charAt(0).toUpperCase();
            return (
              <div
                key={comment.id}
                className="bg-white border border-black/8 rounded-2xl p-5 shadow-xs space-y-2.5"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#130D2B] text-white font-headline font-bold text-sm flex items-center justify-center shrink-0">
                    {initial}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#17152B] truncate">
                      {comment.authorName}
                    </div>
                    {comment.createdAt && (
                      <div className="text-xs text-[#777489]">
                        {formatEditorialDate(comment.createdAt)}
                      </div>
                    )}
                  </div>
                </div>
                <p className="text-[15px] text-[#2D2845] leading-relaxed whitespace-pre-wrap break-words">
                  {comment.body}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
