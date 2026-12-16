import { useEffect, useState } from 'react';
import { Clock, Flame, FolderOpen, Globe, Image as ImageIcon, Plus, Save, Send, X } from 'lucide-react';
import {
  auth,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
} from '../../lib/firebase.ts';
import {
  makeDriveFilePublicReader,
  openGoogleDriveImagePicker,
  type PickedDriveImage,
} from '../../lib/googlePicker.ts';
import { invalidateSeoCache, requestUrlIndexing } from '../../lib/indexingClient.ts';
import {
  addAdminMediaAsset,
  estimateReadingTimeMinutes,
  normalizeAssetUrl,
  saveAdminPost,
} from '../../lib/newsStore.ts';
import type { Article, Category, Tag } from '../../types/news.ts';
import { GoogleSignInButton } from '../GoogleSignInButton.tsx';
import { RichTextEditor } from '../RichTextEditor.tsx';
import { MediaLibraryView } from './MediaLibraryView.tsx';

interface ArticleEditorProps {
  initialArticle?: Article | null;
  categories: Category[];
  tags: Tag[];
  defaultAuthorName: string;
  onSaved: (notice?: string) => Promise<void>;
  onCancel: () => void;
}

function toSlug(val: string) {
  return val
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function toDateTimeLocal(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export function ArticleEditor({
  initialArticle,
  categories,
  tags,
  defaultAuthorName,
  onSaved,
  onCancel,
}: ArticleEditorProps) {
  const [title, setTitle] = useState(initialArticle?.title || '');
  const [slug, setSlug] = useState(initialArticle?.slug || '');
  const [slugTouched, setSlugTouched] = useState(Boolean(initialArticle));
  const [excerpt, setExcerpt] = useState(initialArticle?.excerpt || '');
  const [content, setContent] = useState(initialArticle?.content || '<p></p>');
  const [featuredImage, setFeaturedImage] = useState(initialArticle?.featuredImage || '');
  const [featuredImageAlt, setFeaturedImageAlt] = useState(
    initialArticle?.featuredImageAlt || '',
  );
  const [categorySlug, setCategorySlug] = useState<string>(
    initialArticle?.categorySlug || categories[0]?.slug || '',
  );
  const [authorName, setAuthorName] = useState(
    initialArticle?.authorName || defaultAuthorName || 'Editorial Desk',
  );
  const [status, setStatus] = useState<'draft' | 'published' | 'scheduled'>(
    initialArticle?.status || 'draft',
  );
  const [scheduledFor, setScheduledFor] = useState(
    toDateTimeLocal(initialArticle?.scheduledFor),
  );
  const [isTrending, setIsTrending] = useState(Boolean(initialArticle?.isTrendingActive));
  const [trendingStartedAt, setTrendingStartedAt] = useState(
    toDateTimeLocal(initialArticle?.trendingStartedAt),
  );
  const [isBreaking, setIsBreaking] = useState(Boolean(initialArticle?.isBreaking));
  const [isFeatured, setIsFeatured] = useState(Boolean(initialArticle?.isFeatured));
  const [editorsChoice, setEditorsChoice] = useState(
    Boolean(initialArticle?.editorsChoice),
  );
  const [seoTitle, setSeoTitle] = useState(initialArticle?.seoTitle || '');
  const [seoDescription, setSeoDescription] = useState(
    initialArticle?.seoDescription || '',
  );
  const [selectedTagSlugs, setSelectedTagSlugs] = useState<string[]>(
    initialArticle?.tags?.map((t) => t.slug) || [],
  );
  const [newTagInput, setNewTagInput] = useState('');
  const [newTagNames, setNewTagNames] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [pingStatus, setPingStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [needsDriveAuth, setNeedsDriveAuth] = useState(false);
  const [pendingPublicShare, setPendingPublicShare] = useState<PickedDriveImage | null>(null);
  const [error, setError] = useState('');
  const [mediaModalCallback, setMediaModalCallback] = useState<
    ((url: string, alt: string) => void) | null
  >(null);

  useEffect(() => {
    if (!slugTouched && title) {
      setSlug(toSlug(title));
    }
  }, [title, slugTouched]);

  useEffect(() => {
    if (!initialArticle && !categorySlug && categories.length > 0) {
      setCategorySlug(categories[0].slug);
    }
  }, [initialArticle, categorySlug, categories]);

  const plainWordCount = content
    .replace(/<[^>]+>/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const liveReadMinutes = estimateReadingTimeMinutes(content);

  const toggleTag = (tSlug: string) => {
    setSelectedTagSlugs((prev) =>
      prev.includes(tSlug) ? prev.filter((item) => item !== tSlug) : [...prev, tSlug],
    );
  };

  const addNewTag = () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    if (!newTagNames.includes(clean)) {
      setNewTagNames((prev) => [...prev, clean]);
    }
    setNewTagInput('');
  };

  const handleChooseFromDrive = async (tokenOverride?: string) => {
    const user = auth.currentUser;
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!user || !token) {
      setNeedsDriveAuth(true);
      return;
    }

    setDriveBusy(true);
    setError('');
    try {
      const picked = await openGoogleDriveImagePicker(token);
      if (!picked) return;

      setFeaturedImage(picked.url);
      if (!featuredImageAlt.trim()) {
        setFeaturedImageAlt(picked.name.replace(/\.[^.]+$/, ''));
      }
      await addAdminMediaAsset(user, {
        filename: picked.name,
        mimeType: picked.mimeType,
        url: picked.url,
        driveFileId: picked.fileId,
        altText: featuredImageAlt.trim() || picked.name.replace(/\.[^.]+$/, ''),
      });
      setPendingPublicShare(picked);
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNAUTHORIZED')) {
        clearWorkspaceAccessToken();
        setNeedsDriveAuth(true);
      }
      setError(
        err instanceof Error ? err.message : 'Unable to select image from Google Drive.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleAuthorizeDriveAndPick = async () => {
    setDriveBusy(true);
    setError('');
    try {
      const res = await googleWorkspaceSignIn();
      if (res?.accessToken) {
        setNeedsDriveAuth(false);
        await handleChooseFromDrive(res.accessToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      setDriveBusy(false);
    }
  };

  const handleMakeDriveImagePublic = async () => {
    if (!pendingPublicShare) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setPendingPublicShare(null);
      setNeedsDriveAuth(true);
      return;
    }
    setDriveBusy(true);
    try {
      await makeDriveFilePublicReader(token, pendingPublicShare.fileId);
      setPendingPublicShare(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED_DRIVE') {
        clearWorkspaceAccessToken();
        setNeedsDriveAuth(true);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not update Google Drive file sharing permissions.',
      );
      setPendingPublicShare(null);
    } finally {
      setDriveBusy(false);
    }
  };

  const handleSave = async (overrideStatus?: 'draft' | 'published' | 'scheduled') => {
    const user = auth.currentUser;
    if (!user) {
      setError('Cloud Firestore writes require connecting an authorized Google publisher account.');
      return;
    }

    const targetStatus = overrideStatus || status;
    if (!title.trim()) {
      setError('Headline title is required.');
      return;
    }
    if (targetStatus === 'published' && plainWordCount === 0 && !content.includes('<img')) {
      setError('Please add article body copy before publishing.');
      return;
    }
    if (targetStatus === 'scheduled' && !scheduledFor) {
      setError('Please choose a scheduled publication date and time.');
      return;
    }

    const matchedCategory = categories.find((c) => c.slug === categorySlug);
    const selectedTagNames = selectedTagSlugs.map(
      (s) => tags.find((t) => t.slug === s)?.name || s,
    );

    const finalSlug = slug.trim() || toSlug(title);
    setSaving(true);
    setError('');
    try {
      await saveAdminPost(
        user,
        {
          title: title.trim(),
          slug: finalSlug,
          excerpt: excerpt.trim(),
          content,
          featuredImage: featuredImage.trim(),
          featuredImageAlt: featuredImageAlt.trim(),
          categorySlug: matchedCategory?.slug || categorySlug || '',
          categoryName: matchedCategory?.name || '',
          tagSlugs: selectedTagSlugs,
          tagNames: selectedTagNames,
          newTagNames,
          authorName: authorName.trim() || 'Editorial Desk',
          status: targetStatus,
          scheduledFor:
            targetStatus === 'scheduled' && scheduledFor
              ? new Date(scheduledFor).toISOString()
              : null,
          isTrending,
          trendingStartedAt:
            isTrending && trendingStartedAt
              ? new Date(trendingStartedAt).toISOString()
              : null,
          isBreaking,
          isFeatured,
          editorsChoice,
          seoTitle: seoTitle.trim(),
          seoDescription: seoDescription.trim(),
        },
        initialArticle,
      );
      await invalidateSeoCache();
      let savedNotice = 'Article saved to Firestore.';
      if (targetStatus === 'published') {
        const idxAttempt = await requestUrlIndexing(`/post/${finalSlug}`, 'URL_UPDATED');
        if (idxAttempt.ok) {
          savedNotice = `Article published & Instant Indexing ping sent to Google (${idxAttempt.url}).`;
        } else if (idxAttempt.status === 'not_configured') {
          savedNotice =
            'Article published to Firestore & sitemaps updated. (Add Google Service Account JSON in SEO Settings to enable automatic Google Indexing API pings.)';
        } else {
          savedNotice = `Article published to Firestore. Google Indexing note: ${idxAttempt.message}`;
        }
      }
      await onSaved(savedNotice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save article.');
    } finally {
      setSaving(false);
    }
  };

  const handleManualPingGoogle = async () => {
    const targetSlug = (initialArticle?.slug || slug).trim();
    if (!targetSlug || pinging) return;
    setPinging(true);
    setPingStatus(null);
    try {
      const res = await requestUrlIndexing(`/post/${targetSlug}`, 'URL_UPDATED');
      setPingStatus({ ok: res.ok, message: res.message });
    } catch (err) {
      setPingStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to request Google indexing.',
      });
    } finally {
      setPinging(false);
    }
  };

  const normalizedFeaturedPreview = normalizeAssetUrl(featuredImage);
  const expiredEarlierTrending = Boolean(
    initialArticle &&
      !initialArticle.isTrendingActive &&
      initialArticle.trendingExpiresAtMs > 0,
  );

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-serif-headline text-2xl font-bold text-[#141210]">
            {initialArticle ? 'Edit Dispatch' : 'Compose New Dispatch'}
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#57534E] mt-1 font-tabular">
            <span>{plainWordCount.toLocaleString()} words</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#6a24d2]" />
              Estimated {liveReadMinutes} min read
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#44403C] hover:border-[#141210] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave('draft')}
            className="px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#141210] hover:border-[#6a24d2] cursor-pointer disabled:opacity-50"
          >
            Save Draft
          </button>
          {initialArticle?.status === 'published' && (
            <button
              type="button"
              disabled={pinging || saving}
              onClick={() => void handleManualPingGoogle()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#6a24d2] hover:border-[#6a24d2] cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{pinging ? 'Pinging Google...' : 'Ping Google Indexing'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(status === 'scheduled' ? 'scheduled' : 'published')}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {saving
                ? 'Saving...'
                : status === 'scheduled'
                  ? 'Schedule Dispatch'
                  : initialArticle?.status === 'published'
                    ? 'Update Published'
                    : 'Publish Now'}
            </span>
          </button>
        </div>
      </div>

      {pingStatus && (
        <div
          className={`px-4 py-3 text-xs font-semibold border ${
            pingStatus.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-[#F5F0FF] border-[#FECDD3] text-[#881337]'
          }`}
        >
          {pingStatus.message}
        </div>
      )}

      {error && (
        <div className="bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-semibold text-[#881337]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          <div className="bg-white border border-[#E5DFD5] p-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Headline *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter authoritative editorial headline..."
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3.5 py-2.5 text-xl font-bold text-[#141210] focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#141210] mb-1">
                  URL Slug (/post/slug)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(toSlug(e.target.value));
                  }}
                  placeholder="custom-article-slug"
                  className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 font-tabular text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#141210] mb-1">
                  Byline / Journalist Name
                </label>
                <input
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Excerpt / Summary Deck
              </label>
              <textarea
                rows={3}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                placeholder="Concise 1-2 sentence summary shown on cards and below the article headline..."
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-sm text-[#44403C] focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1.5">
                Article Body (Rich Text)
              </label>
              <RichTextEditor
                value={content}
                onChange={setContent}
                onOpenMediaPicker={(cb) => setMediaModalCallback(() => cb)}
              />
            </div>
          </div>

          <div className="bg-white border border-[#E5DFD5] p-5 space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Search Engine Optimization (SEO)
            </h3>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label className="font-semibold text-[#141210]">SEO Meta Title</label>
                <span className="font-tabular text-[#57534E]">
                  {(seoTitle || title).length} / 60 chars
                </span>
              </div>
              <input
                type="text"
                value={seoTitle}
                onChange={(e) => setSeoTitle(e.target.value)}
                placeholder="Defaults to article headline if left blank"
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label className="font-semibold text-[#141210]">
                  SEO Meta Description
                </label>
                <span className="font-tabular text-[#57534E]">
                  {(seoDescription || excerpt).length} / 160 chars
                </span>
              </div>
              <textarea
                rows={2}
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                placeholder="Defaults to article excerpt if left blank"
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>

            <div className="pt-3 border-t border-[#E5DFD5]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#57534E] mb-2">
                <Globe className="w-3.5 h-3.5 text-[#6a24d2]" />
                <span>Search Engine Listing Preview</span>
              </div>
              <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-3.5 space-y-1">
                <div className="text-[11px] font-tabular text-[#57534E] truncate">
                  trendkhabar.com/post/{slug || 'article-slug'}
                </div>
                <div className="text-sm font-bold text-[#6a24d2] line-clamp-1">
                  {seoTitle || title || 'Headline preview appears here'} — Trend Khabar
                </div>
                <div className="text-xs text-[#44403C] line-clamp-2">
                  {seoDescription ||
                    excerpt ||
                    'Concise editorial summary visible in Google Search and social cards.'}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white border border-[#E5DFD5] p-5 space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Publishing Controls
            </h3>
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Workflow Status
              </label>
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as 'draft' | 'published' | 'scheduled')
                }
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#6a24d2]"
              >
                <option value="draft">Draft (Private)</option>
                <option value="published">Published (Live)</option>
                <option value="scheduled">Scheduled Publication</option>
              </select>
            </div>

            {status === 'scheduled' && (
              <div>
                <label className="block text-xs font-semibold text-[#141210] mb-1">
                  Schedule Date &amp; Time
                </label>
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
                />
                <p className="text-[11px] text-[#57534E] mt-1.5">
                  Scheduled dispatches stay private in the All Articles queue until published with 1 click in Admin.
                </p>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Primary Category
              </label>
              <select
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#6a24d2]"
              >
                <option value="">Select category...</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border border-[#E5DFD5] p-5 space-y-3.5">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#6a24d2]" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
                Trending &amp; Placement
              </h3>
            </div>

            {expiredEarlierTrending && !isTrending && (
              <p className="text-[11px] bg-[#FFFFFF] border border-[#E5DFD5] px-2.5 py-2 text-[#57534E]">
                Previous 10-day Trending window expired. Check below to re-activate for 10 days.
              </p>
            )}

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isTrending}
                onChange={(e) => setIsTrending(e.target.checked)}
                className="mt-0.5 accent-[#6a24d2]"
              />
              <div>
                <span className="block text-xs font-semibold text-[#141210]">
                  Mark as Trending (10-Day Auto Expiry)
                </span>
                <span className="block text-[11px] text-[#57534E]">
                  Appears on /trending and homepage Trending section for exactly 10 days.
                </span>
              </div>
            </label>

            {isTrending && (
              <div className="pl-6">
                <label className="block text-[11px] font-semibold text-[#57534E] mb-1">
                  Trending Start Timestamp (optional)
                </label>
                <input
                  type="datetime-local"
                  value={trendingStartedAt}
                  onChange={(e) => setTrendingStartedAt(e.target.value)}
                  className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-tabular"
                />
                <p className="text-[11px] text-[#57534E] mt-1">
                  Leave blank to start the 10-day clock upon saving.
                </p>
              </div>
            )}

            <label className="flex items-center gap-2.5 cursor-pointer pt-2 border-t border-[#E5DFD5]">
              <input
                type="checkbox"
                checked={isBreaking}
                onChange={(e) => setIsBreaking(e.target.checked)}
                className="accent-[#6a24d2]"
              />
              <span className="text-xs font-medium text-[#141210]">
                Breaking News Wire
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={isFeatured}
                onChange={(e) => setIsFeatured(e.target.checked)}
                className="accent-[#6a24d2]"
              />
              <span className="text-xs font-medium text-[#141210]">
                Homepage Hero / Featured
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={editorsChoice}
                onChange={(e) => setEditorsChoice(e.target.checked)}
                className="accent-[#6a24d2]"
              />
              <span className="text-xs font-medium text-[#141210]">
                Editor&apos;s Choice Selection
              </span>
            </label>
          </div>

          <div className="bg-white border border-[#E5DFD5] p-5 space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Featured Image
            </h3>
            {normalizedFeaturedPreview && (
              <div className="aspect-[16/9] bg-[#FFFFFF] border border-[#E5DFD5] overflow-hidden">
                <img
                  src={normalizedFeaturedPreview}
                  alt={featuredImageAlt || 'Featured preview'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <button
              type="button"
              disabled={driveBusy}
              onClick={() => void handleChooseFromDrive()}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>
                {driveBusy ? 'Opening Google Picker...' : 'Choose Image from Google Drive'}
              </span>
            </button>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setMediaModalCallback(() => (url: string, alt: string) => {
                    setFeaturedImage(url);
                    if (!featuredImageAlt) setFeaturedImageAlt(alt);
                  })
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] text-[#141210] cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#6a24d2]" />
                <span>Media Library</span>
              </button>
              {featuredImage && (
                <button
                  type="button"
                  onClick={() => setFeaturedImage('')}
                  className="px-3 py-2 text-xs border border-[#E5DFD5] text-[#57534E] cursor-pointer hover:border-[#141210]"
                >
                  Clear
                </button>
              )}
            </div>

            {needsDriveAuth && (
              <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-3 space-y-2">
                <p className="text-[11px] text-[#44403C]">
                  Sign in with Google to authorize Google Drive Picker:
                </p>
                <GoogleSignInButton
                  label="Connect Google Drive"
                  disabled={driveBusy}
                  onClick={() => void handleAuthorizeDriveAndPick()}
                />
              </div>
            )}

            {pendingPublicShare && (
              <div className="bg-[#F5F0FF] border border-[#FECDD3] p-3 space-y-2">
                <p className="text-[11px] text-[#881337]">
                  Make <strong>{pendingPublicShare.name}</strong> publicly viewable so readers see it?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleMakeDriveImagePublic()}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer"
                  >
                    Allow Public View
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingPublicShare(null)}
                    className="px-2.5 py-1 text-[11px] border border-[#FECDD3] bg-white text-[#881337] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            <input
              type="text"
              value={featuredImage}
              onChange={(e) => setFeaturedImage(e.target.value)}
              placeholder="Or paste Image URL..."
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-1.5 text-xs focus:outline-none focus:border-[#6a24d2]"
            />
            <input
              type="text"
              value={featuredImageAlt}
              onChange={(e) => setFeaturedImageAlt(e.target.value)}
              placeholder="Image alt text & caption..."
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-1.5 text-xs focus:outline-none focus:border-[#6a24d2]"
            />
          </div>

          <div className="bg-white border border-[#E5DFD5] p-5 space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
              Article Tags
            </h3>
            <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
              {tags.map((t) => {
                const active = selectedTagSlugs.includes(t.slug);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTag(t.slug)}
                    className={`px-2.5 py-1 text-xs border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#6a24d2] text-white border-[#6a24d2]'
                        : 'bg-[#FFFFFF] text-[#44403C] border-[#E5DFD5] hover:border-[#6a24d2]'
                    }`}
                  >
                    {t.name}
                  </button>
                );
              })}
              {newTagNames.map((name) => (
                <span
                  key={name}
                  className="px-2.5 py-1 text-xs bg-[#6a24d2] text-white inline-flex items-center gap-1"
                >
                  {name}
                  <button
                    type="button"
                    onClick={() =>
                      setNewTagNames((prev) => prev.filter((n) => n !== name))
                    }
                    className="cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2 pt-2 border-t border-[#E5DFD5]">
              <input
                type="text"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addNewTag();
                  }
                }}
                placeholder="Add new tag..."
                className="flex-1 border border-[#E5DFD5] bg-[#FFFFFF] px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#6a24d2]"
              />
              <button
                type="button"
                onClick={addNewTag}
                className="px-3 py-1.5 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            </div>
          </div>
        </div>
      </div>

      {mediaModalCallback && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5DFD5] w-full max-w-4xl max-h-[85vh] flex flex-col">
            <div className="px-6 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex items-center justify-between">
              <h3 className="font-serif-headline text-lg font-bold text-[#141210]">
                Select Photograph (Media Library / Google Drive)
              </h3>
              <button
                type="button"
                onClick={() => setMediaModalCallback(null)}
                className="p-1.5 text-[#57534E] hover:text-[#141210] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              <MediaLibraryView
                pickerMode
                onSelect={(url, alt) => {
                  mediaModalCallback(url, alt);
                  setMediaModalCallback(null);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
