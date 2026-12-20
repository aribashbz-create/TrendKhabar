import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Plus,
  Save,
  Upload,
  X,
} from 'lucide-react';
import {
  checkIsAuthorizedFirebaseAdmin,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
} from '../../lib/firebase.ts';
import {
  makeDriveFilePublicReader,
  openGoogleDriveImagePicker,
  type PickedDriveImage,
} from '../../lib/googlePicker.ts';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import {
  getAdminImageUploadErrorMessage,
  uploadAdminImageFile,
} from '../../lib/mediaStorage.ts';
import {
  addAdminMediaAsset,
  countReadableWords,
  estimateReadingTimeMinutes,
  normalizeAssetUrl,
  saveAdminPost,
} from '../../lib/newsStore.ts';
import type { Article, Category, Tag } from '../../types/news.ts';
import { GoogleSignInButton } from '../GoogleSignInButton.tsx';
import { RichTextEditor } from '../RichTextEditor.tsx';
import { useAdminAuth } from './AdminAuthContext.tsx';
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

  const {
    firebaseUser,
    hasGoogleAdmin,
    signingIn,
    connectGoogle,
    connectDrivePicker,
    ensureAuthReady,
  } = useAdminAuth();

  const [saving, setSaving] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [coverUploadProgress, setCoverUploadProgress] = useState<number | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const [needsDriveAuth, setNeedsDriveAuth] = useState(false);
  const [needsAdminAuth, setNeedsAdminAuth] = useState(false);
  const [pendingPublicShare, setPendingPublicShare] = useState<PickedDriveImage | null>(null);
  const [error, setError] = useState('');
  const [recoveredDraftTs, setRecoveredDraftTs] = useState<number | null>(null);
  const [mediaModalCallback, setMediaModalCallback] = useState<
    ((url: string, alt: string) => void) | null
  >(null);

  const recoveryKey = `tk_editor_draft_${initialArticle?.id || 'new'}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(recoveryKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        ts?: number;
        title?: string;
        slug?: string;
        excerpt?: string;
        content?: string;
        featuredImage?: string;
        featuredImageAlt?: string;
        categorySlug?: string;
        authorName?: string;
        status?: 'draft' | 'published' | 'scheduled';
        scheduledFor?: string;
        seoTitle?: string;
        seoDescription?: string;
        selectedTagSlugs?: string[];
        newTagNames?: string[];
      };
      if (saved && typeof saved.title === 'string') {
        const differs =
          saved.title !== (initialArticle?.title || '') ||
          (saved.content || '') !== (initialArticle?.content || '<p></p>') ||
          (saved.excerpt || '') !== (initialArticle?.excerpt || '');
        if (differs) {
          setTitle(saved.title);
          if (typeof saved.slug === 'string') setSlug(saved.slug);
          if (typeof saved.excerpt === 'string') setExcerpt(saved.excerpt);
          if (typeof saved.content === 'string') setContent(saved.content);
          if (typeof saved.featuredImage === 'string') setFeaturedImage(saved.featuredImage);
          if (typeof saved.featuredImageAlt === 'string') {
            setFeaturedImageAlt(saved.featuredImageAlt);
          }
          if (typeof saved.categorySlug === 'string') setCategorySlug(saved.categorySlug);
          if (typeof saved.authorName === 'string') setAuthorName(saved.authorName);
          if (
            saved.status === 'draft' ||
            saved.status === 'published' ||
            saved.status === 'scheduled'
          ) {
            setStatus(saved.status);
          }
          if (typeof saved.scheduledFor === 'string') setScheduledFor(saved.scheduledFor);
          if (typeof saved.seoTitle === 'string') setSeoTitle(saved.seoTitle);
          if (typeof saved.seoDescription === 'string') setSeoDescription(saved.seoDescription);
          if (Array.isArray(saved.selectedTagSlugs)) {
            setSelectedTagSlugs(saved.selectedTagSlugs);
          }
          if (Array.isArray(saved.newTagNames)) setNewTagNames(saved.newTagNames);
          setRecoveredDraftTs(saved.ts || Date.now());
        }
      }
    } catch {
      // Ignore corrupt or unavailable localStorage
    }
    // Intentionally run once per opened article key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recoveryKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const hasMeaningfulInput =
        title.trim().length > 0 ||
        excerpt.trim().length > 0 ||
        countReadableWords(content) > 0 ||
        featuredImage.trim().length > 0;
      if (!hasMeaningfulInput) return;
      try {
        window.localStorage.setItem(
          recoveryKey,
          JSON.stringify({
            ts: Date.now(),
            title,
            slug,
            excerpt,
            content,
            featuredImage,
            featuredImageAlt,
            categorySlug,
            authorName,
            status,
            scheduledFor,
            seoTitle,
            seoDescription,
            selectedTagSlugs,
            newTagNames,
          }),
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    recoveryKey,
    title,
    slug,
    excerpt,
    content,
    featuredImage,
    featuredImageAlt,
    categorySlug,
    authorName,
    status,
    scheduledFor,
    seoTitle,
    seoDescription,
    selectedTagSlugs,
    newTagNames,
  ]);

  const clearDraftRecovery = () => {
    try {
      window.localStorage.removeItem(recoveryKey);
    } catch {
      // Ignore storage errors
    }
    setRecoveredDraftTs(null);
  };

  const discardRecoveredDraft = () => {
    clearDraftRecovery();
    setTitle(initialArticle?.title || '');
    setSlug(initialArticle?.slug || '');
    setExcerpt(initialArticle?.excerpt || '');
    setContent(initialArticle?.content || '<p></p>');
    setFeaturedImage(initialArticle?.featuredImage || '');
    setFeaturedImageAlt(initialArticle?.featuredImageAlt || '');
    setCategorySlug(initialArticle?.categorySlug || categories[0]?.slug || '');
    setAuthorName(initialArticle?.authorName || defaultAuthorName || 'Editorial Desk');
    setStatus(initialArticle?.status || 'draft');
    setScheduledFor(toDateTimeLocal(initialArticle?.scheduledFor));
    setSeoTitle(initialArticle?.seoTitle || '');
    setSeoDescription(initialArticle?.seoDescription || '');
    setSelectedTagSlugs(initialArticle?.tags?.map((t) => t.slug) || []);
    setNewTagNames([]);
  };

  useEffect(() => {
    if (hasGoogleAdmin) {
      setNeedsAdminAuth(false);
    }
  }, [hasGoogleAdmin]);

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

  const plainWordCount = countReadableWords(content);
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
    const user = (await ensureAuthReady()) || firebaseUser;
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user)) || !token) {
      setNeedsDriveAuth(true);
      return;
    }

    setDriveBusy(true);
    setError('');
    try {
      const picked = await openGoogleDriveImagePicker(token);
      if (picked) setPendingPublicShare(picked);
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
      const res = await connectDrivePicker();
      if (res?.accessToken) {
        setNeedsDriveAuth(false);
        await handleChooseFromDrive(res.accessToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive connection failed.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleMakeDriveImagePublic = async () => {
    if (!pendingPublicShare) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setNeedsDriveAuth(true);
      return;
    }
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setNeedsAdminAuth(true);
      setError('Your admin session is not active. Connect an authorized account to save.');
      return;
    }

    setDriveBusy(true);
    setError('');
    try {
      await makeDriveFilePublicReader(token, pendingPublicShare.fileId);
      const altText =
        featuredImageAlt.trim() || pendingPublicShare.name.replace(/\.[^.]+$/, '');
      await addAdminMediaAsset(user, {
        filename: pendingPublicShare.name,
        mimeType: pendingPublicShare.mimeType || 'image/jpeg',
        url: pendingPublicShare.url,
        driveFileId: pendingPublicShare.fileId,
        altText,
      });
      setFeaturedImage(pendingPublicShare.url);
      if (!featuredImageAlt.trim()) setFeaturedImageAlt(altText);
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
    } finally {
      setDriveBusy(false);
    }
  };

  const handleCoverFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || driveBusy) return;

    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setNeedsAdminAuth(true);
      setError(
        'An active authorized admin session is required to upload a cover image. Connect below — your draft content is preserved.',
      );
      input.value = '';
      return;
    }

    setDriveBusy(true);
    setError('');
    setNeedsAdminAuth(false);
    try {
      const uploaded = await uploadAdminImageFile(user, file, setCoverUploadProgress);
      const altText = featuredImageAlt.trim() || file.name.replace(/\.[^.]+$/, '');
      setFeaturedImage(uploaded.url);
      if (!featuredImageAlt.trim()) setFeaturedImageAlt(altText);
      try {
        await addAdminMediaAsset(user, {
          filename: file.name,
          mimeType: uploaded.mimeType,
          url: uploaded.url,
          altText,
        });
      } catch (metaErr) {
        setError(
          `Cover image uploaded and attached to this article, but could not add it to the Media Library index: ${
            metaErr instanceof Error ? metaErr.message : 'Unknown error.'
          }`,
        );
      }
    } catch (err) {
      setError(getAdminImageUploadErrorMessage(err));
    } finally {
      setDriveBusy(false);
      setCoverUploadProgress(null);
      input.value = '';
    }
  };

  const handleSave = async (overrideStatus?: 'draft' | 'published' | 'scheduled') => {
    if (saving) return;
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setNeedsAdminAuth(true);
      setError(
        'An active authorized Firebase admin session is required to save to Cloud Firestore. Your draft is safely preserved below.',
      );
      return;
    }

    const targetStatus = overrideStatus || status;
    if (!title.trim()) {
      setError('Please enter a headline for this article.');
      return;
    }
    if (targetStatus !== 'draft' && plainWordCount === 0) {
      setError('Add readable article text before publishing or scheduling. An image alone is not an article body.');
      return;
    }
    if (targetStatus === 'scheduled' && !scheduledFor) {
      setError('Please choose a publish date and time.');
      return;
    }

    const matchedCategory = categories.find((c) => c.slug === categorySlug);
    const selectedTagNames = selectedTagSlugs.map(
      (s) => tags.find((t) => t.slug === s)?.name || s,
    );

    const finalSlug = slug.trim() || toSlug(title);
    setSaving(true);
    setError('');
    setNeedsAdminAuth(false);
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
      clearDraftRecovery();
      await invalidateSeoCache();
      let savedNotice = 'Draft Saved.';
      if (targetStatus === 'published') {
        savedNotice = 'Article Published. Search engines can discover it through the XML sitemap.';
      } else if (targetStatus === 'scheduled') {
        savedNotice = 'Article Scheduled.';
      } else if (initialArticle?.status === 'published') {
        savedNotice = 'Article unpublished and moved to Drafts.';
      }
      await onSaved(savedNotice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save article.');
    } finally {
      setSaving(false);
    }
  };

  const normalizedFeaturedPreview = normalizeAssetUrl(featuredImage);
  const expiredEarlierTrending = Boolean(
    initialArticle &&
      !initialArticle.isTrendingActive &&
      initialArticle.trendingExpiresAtMs > 0,
  );

  const inputClass =
    'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0071E3] hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Posts</span>
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl sm:text-2xl font-semibold text-[#1D1D1F]">
              {initialArticle ? 'Edit Article' : 'New Article'}
            </h2>
            <span className="inline-flex items-center gap-1.5 text-sm text-[#6E6E73] font-tabular">
              <span>{plainWordCount.toLocaleString()} words</span>
              <span aria-hidden="true">·</span>
              <Clock className="w-4 h-4 text-[#0071E3]" />
              <span>{liveReadMinutes} min read</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {initialArticle?.status === 'published' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave('draft')}
              className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Unpublish to Draft'}
            </button>
          )}
          {initialArticle?.status !== 'published' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave('draft')}
              className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Draft'}
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(status === 'scheduled' ? 'scheduled' : 'published')}
            className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>
              {saving
                ? 'Saving...'
                : status === 'scheduled'
                  ? 'Schedule Post'
                  : initialArticle?.status === 'published'
                    ? 'Update Article'
                    : 'Publish Article'}
            </span>
          </button>
        </div>
      </div>

      {recoveredDraftTs && (
        <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm text-[#1E3A8A]">
          <span>
            Unsaved local draft recovered from {new Date(recoveredDraftTs).toLocaleString()}.
            It will clear automatically once you save to Cloud Firestore.
          </span>
          <button
            type="button"
            onClick={discardRecoveredDraft}
            className="min-h-[34px] px-3 rounded-lg font-medium border border-[#93C5FD] bg-white text-[#1D4ED8] hover:bg-[#DBEAFE] cursor-pointer"
          >
            Discard Recovered Draft
          </button>
        </div>
      )}

      {error && (
        <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-2xl px-5 py-4 space-y-2.5 text-[15px] font-medium text-[#DC2626]">
          <p>{error}</p>
          {needsAdminAuth && !hasGoogleAdmin && (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void connectGoogle().catch(() => undefined)}
              className="inline-flex items-center min-h-[38px] px-4 rounded-xl text-sm font-medium bg-white border border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
            >
              {signingIn ? 'Connecting...' : 'Connect Authorized Account'}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Headline *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Write a clear, engaging headline..."
                className="w-full min-h-[48px] rounded-xl border border-[#D2D2D7] bg-white px-4 py-2.5 text-xl font-semibold text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Story URL (/post/...)
                </label>
                <input
                  type="text"
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(toSlug(e.target.value));
                  }}
                  placeholder="auto-generated-from-headline"
                  className={`${inputClass} font-tabular`}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Author Name
                </label>
                <input
                  type="text"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Journalist or Desk Name"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Short Summary
              </label>
              <textarea
                rows={3}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                placeholder="Write 1–2 sentences summarizing the news story..."
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-3 mb-1.5">
                <label className="block text-sm font-medium text-[#1D1D1F]">
                  Article Body
                </label>
                <span
                  className={`text-xs font-medium ${plainWordCount === 0 ? 'text-rose-600' : 'text-[#6E6E73]'}`}
                  aria-live="polite"
                >
                  {plainWordCount.toLocaleString()} readable words
                </span>
              </div>
              <RichTextEditor
                value={content}
                onChange={setContent}
                onOpenMediaPicker={(cb) => setMediaModalCallback(() => cb)}
              />
            </div>
          </div>

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <h3 className="text-xl font-semibold text-[#1D1D1F]">
              Google Search Preview (Optional)
            </h3>
            <div>
              <div className="flex justify-between text-sm mb-1.5">
                <label className="font-medium text-[#1D1D1F]">SEO Title</label>
                <span className="font-tabular text-[13px] text-[#6E6E73]">
                  {(seoTitle || title).length} / 60 chars
                </span>
              </div>
              <input
                type="text"
                value={seoTitle}
                onChange={(e) => setSeoTitle(e.target.value)}
                placeholder="Uses headline automatically if left blank"
                className={inputClass}
              />
              {(seoTitle || title).trim().length > 60 && (
                <p className="mt-1.5 text-xs text-amber-700">
                  This title is longer than the 60-character guide and may be truncated in search results.
                </p>
              )}
            </div>
            <div>
              <div className="flex justify-between text-sm mb-1.5">
                <label className="font-medium text-[#1D1D1F]">SEO Description</label>
                <span className="font-tabular text-[13px] text-[#6E6E73]">
                  {(seoDescription || excerpt).length} / 160 chars
                </span>
              </div>
              <textarea
                rows={2}
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                placeholder="Uses short summary automatically if left blank"
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
              {(seoDescription || excerpt).trim().length > 160 && (
                <p className="mt-1.5 text-xs text-amber-700">
                  This description is longer than the 160-character guide and may be truncated in search results.
                </p>
              )}
            </div>

            <div className="pt-3 border-t border-[#E5E5EA]">
              <div className="flex items-center gap-2 text-sm font-medium text-[#6E6E73] mb-2">
                <Globe className="w-4 h-4 text-[#0071E3]" />
                <span>How it looks on Google</span>
              </div>
              <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl p-4 space-y-1">
                <div className="text-[13px] font-tabular text-[#6E6E73] truncate">
                  trendkhabar.com/post/{slug || 'article-slug'}
                </div>
                <div className="text-[16px] font-semibold text-[#0071E3] line-clamp-1">
                  {seoTitle || title || 'Your article headline'} — Trend Khabar
                </div>
                <div className="text-sm text-[#1D1D1F] line-clamp-2">
                  {seoDescription ||
                    excerpt ||
                    'Your short summary will appear here in search results.'}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <h3 className="text-xl font-semibold text-[#1D1D1F]">Publishing</h3>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Status
              </label>
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as 'draft' | 'published' | 'scheduled')
                }
                className={inputClass}
              >
                <option value="draft">Draft (Hidden)</option>
                <option value="published">Published (Live)</option>
                <option value="scheduled">Scheduled</option>
              </select>
            </div>

            {status === 'scheduled' && (
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Publish Date &amp; Time
                </label>
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  className={`${inputClass} font-tabular`}
                />
                <p className="text-[13px] text-[#6E6E73] mt-1.5">
                  Stays in Drafts until you publish it from Posts / News.
                </p>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Category
              </label>
              <select
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
                className={inputClass}
              >
                <option value="">Choose a category...</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-[#0071E3]" />
              <h3 className="text-xl font-semibold text-[#1D1D1F]">Highlights</h3>
            </div>

            {expiredEarlierTrending && !isTrending && (
              <p className="text-[13px] bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl px-3.5 py-2.5 text-[#6E6E73]">
                The 10-day Trending highlight ended. Turn it back on below if needed.
              </p>
            )}

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={isTrending}
                onChange={(e) => setIsTrending(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0071E3]"
              />
              <div>
                <span className="block text-[15px] font-medium text-[#1D1D1F]">
                  Feature in Trending (10 days)
                </span>
                <span className="block text-[13px] text-[#6E6E73]">
                  Shows on the homepage Trending section for 10 days.
                </span>
              </div>
            </label>

            {isTrending && (
              <div className="pl-7">
                <label className="block text-[13px] font-medium text-[#6E6E73] mb-1">
                  Start Date (optional)
                </label>
                <input
                  type="datetime-local"
                  value={trendingStartedAt}
                  onChange={(e) => setTrendingStartedAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-[#D2D2D7] bg-white px-3 py-1.5 text-sm font-tabular"
                />
              </div>
            )}

            <label className="flex items-center gap-3 cursor-pointer pt-2 border-t border-[#E5E5EA]">
              <input
                type="checkbox"
                checked={isBreaking}
                onChange={(e) => setIsBreaking(e.target.checked)}
                className="w-4 h-4 accent-[#0071E3]"
              />
              <span className="text-[15px] font-medium text-[#1D1D1F]">
                Breaking News Ticker
              </span>
            </label>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={isFeatured}
                onChange={(e) => setIsFeatured(e.target.checked)}
                className="w-4 h-4 accent-[#0071E3]"
              />
              <span className="text-[15px] font-medium text-[#1D1D1F]">
                Homepage Top Story
              </span>
            </label>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={editorsChoice}
                onChange={(e) => setEditorsChoice(e.target.checked)}
                className="w-4 h-4 accent-[#0071E3]"
              />
              <span className="text-[15px] font-medium text-[#1D1D1F]">
                Editor&apos;s Pick
              </span>
            </label>
          </div>

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3.5">
            <h3 className="text-xl font-semibold text-[#1D1D1F]">Cover Image</h3>
            {normalizedFeaturedPreview && (
              <div className="aspect-[16/9] rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] overflow-hidden">
                <img
                  src={normalizedFeaturedPreview}
                  alt={featuredImageAlt || 'Cover preview'}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <input
              ref={coverFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(event) => void handleCoverFileUpload(event)}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={driveBusy}
                onClick={() => void handleChooseFromDrive()}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Google Drive</span>
              </button>
              <button
                type="button"
                disabled={driveBusy}
                onClick={() => coverFileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Upload from device</span>
              </button>
            </div>
            {coverUploadProgress !== null && (
              <div className="space-y-1">
                <div className="h-1.5 rounded-full bg-[#E5E5EA] overflow-hidden">
                  <div
                    className="h-full bg-[#0071E3] transition-[width]"
                    style={{ width: `${coverUploadProgress}%` }}
                  />
                </div>
                <p className="text-xs text-[#6E6E73]">Uploading image… {coverUploadProgress}%</p>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setMediaModalCallback(() => (url: string, alt: string) => {
                    setFeaturedImage(url);
                    if (!featuredImageAlt) setFeaturedImageAlt(alt);
                  })
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
              >
                <ImageIcon className="w-4 h-4 text-[#0071E3]" />
                <span>Saved Photos</span>
              </button>
              {featuredImage && (
                <button
                  type="button"
                  onClick={() => setFeaturedImage('')}
                  className="min-h-[40px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                >
                  Remove
                </button>
              )}
            </div>

            {needsDriveAuth && (
              <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl p-3.5 space-y-2.5">
                <p className="text-[13px] text-[#6E6E73]">
                  Sign in with Google to use Google Drive Picker:
                </p>
                <GoogleSignInButton
                  label="Connect Google Drive"
                  disabled={driveBusy}
                  onClick={() => void handleAuthorizeDriveAndPick()}
                />
              </div>
            )}

            {pendingPublicShare && (
              <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl p-3.5 space-y-2.5">
                <p className="text-[13px] text-[#1D1D1F]">
                  Make <strong>{pendingPublicShare.name}</strong> visible to website readers?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleMakeDriveImagePublic()}
                    className="min-h-[36px] px-3 rounded-lg text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
                  >
                    Make Public &amp; Use Image
                  </button>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => setPendingPublicShare(null)}
                    className="min-h-[36px] px-3 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <input
              type="text"
              value={featuredImage}
              onChange={(e) => setFeaturedImage(e.target.value)}
              placeholder="Or paste an image URL..."
              className={inputClass}
            />
            <input
              type="text"
              value={featuredImageAlt}
              onChange={(e) => setFeaturedImageAlt(e.target.value)}
              placeholder="Photo caption or alt description..."
              className={inputClass}
            />
          </div>

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3.5">
            <h3 className="text-xl font-semibold text-[#1D1D1F]">Topics &amp; Tags</h3>
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
              {tags.map((t) => {
                const active = selectedTagSlugs.includes(t.slug);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTag(t.slug)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-sm font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0071E3] text-white border-[#0071E3]'
                        : 'bg-[#F5F5F7] text-[#1D1D1F] border-[#E5E5EA] hover:border-[#0071E3]'
                    }`}
                  >
                    {t.name}
                  </button>
                );
              })}
              {newTagNames.map((name) => (
                <span
                  key={name}
                  className="min-h-[34px] px-3 py-1 rounded-lg text-sm font-medium bg-[#0071E3] text-white inline-flex items-center gap-1.5"
                >
                  {name}
                  <button
                    type="button"
                    onClick={() =>
                      setNewTagNames((prev) => prev.filter((n) => n !== name))
                    }
                    className="cursor-pointer"
                    aria-label={`Remove ${name}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2 pt-2 border-t border-[#E5E5EA]">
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
                className="flex-1 min-h-[40px] rounded-xl border border-[#D2D2D7] bg-white px-3 py-1.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
              />
              <button
                type="button"
                onClick={addNewTag}
                className="min-h-[40px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {mediaModalCallback && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-white border-b border-[#E5E5EA] flex items-center justify-between">
              <h3 className="text-xl font-semibold text-[#1D1D1F]">
                Choose a Photo
              </h3>
              <button
                type="button"
                onClick={() => setMediaModalCallback(null)}
                className="p-2 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                aria-label="Close"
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
