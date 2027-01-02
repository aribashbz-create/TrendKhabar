import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Flame,
  Globe,
  Image as ImageIcon,
  Plus,
  Save,
  Upload,
  X,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  BarChart2,
  Link2,
  ShieldCheck,
} from 'lucide-react';
import { validateArticleForPublishing } from '../../lib/articleSeoValidation.ts';
import {
  invalidateSeoCache,
  triggerPublishingSeoWorkflow,
  type SitemapSyncOutcome,
} from '../../lib/indexingClient.ts';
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
import { buildArticleSeo } from '../../lib/seo.ts';
import {
  buildGuaranteedRelatedArticles,
  extractInternalLinksFromHtml,
  selectContextualCategoryDesks,
} from '../../lib/internalLinking.ts';
import {
  cleanImageCaption,
  DEFAULT_PUBLIC_AUTHOR,
  isGenericAdminAuthor,
  normalizeTagList,
} from '../../lib/sharedUtils.ts';
import type { Article, Category, SeoDashboardReport, Tag } from '../../types/news.ts';
import { RichTextEditor } from '../RichTextEditor.tsx';
import { useAdminAuth } from './AdminAuthContext.tsx';
import { MediaLibraryView } from './MediaLibraryView.tsx';

interface ArticleEditorProps {
  initialArticle?: Article | null;
  allArticles?: Article[];
  categories: Category[];
  tags: Tag[];
  defaultAuthorName: string;
  defaultAuthorBio?: string;
  defaultAuthorPhoto?: string;
  seoReport?: SeoDashboardReport | null;
  onSaved: (notice?: string, syncOutcome?: SitemapSyncOutcome | null) => Promise<void>;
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
  allArticles = [],
  categories,
  tags,
  defaultAuthorName,
  defaultAuthorBio,
  defaultAuthorPhoto,
  seoReport,
  onSaved,
  onCancel,
}: ArticleEditorProps) {
  const initialResolvedAuthor =
    initialArticle?.authorName && !isGenericAdminAuthor(initialArticle.authorName)
      ? initialArticle.authorName
      : !isGenericAdminAuthor(defaultAuthorName)
        ? defaultAuthorName
        : DEFAULT_PUBLIC_AUTHOR.name;
  const [title, setTitle] = useState(initialArticle?.title || '');
  const [slug, setSlug] = useState(initialArticle?.slug || '');
  const [slugTouched, setSlugTouched] = useState(Boolean(initialArticle));
  const [excerpt, setExcerpt] = useState(initialArticle?.excerpt || '');
  const [content, setContent] = useState(initialArticle?.content || '<p></p>');
  const [featuredImage, setFeaturedImage] = useState(initialArticle?.featuredImage || '');
  const [failedCoverPreviewUrl, setFailedCoverPreviewUrl] = useState('');
  const [featuredImageAlt, setFeaturedImageAlt] = useState(
    cleanImageCaption(initialArticle?.featuredImageAlt) || initialArticle?.featuredImageAlt || '',
  );
  const [categorySlug, setCategorySlug] = useState<string>(
    initialArticle?.categorySlug || categories[0]?.slug || '',
  );
  const [authorName, setAuthorName] = useState(initialResolvedAuthor);
  const [authorBio, setAuthorBio] = useState(initialArticle?.authorBio || '');
  const [authorPhoto, setAuthorPhoto] = useState(
    initialArticle?.authorPhoto || defaultAuthorPhoto || '',
  );
  void defaultAuthorBio;
  const initialEditorStatus: 'draft' | 'published' | 'scheduled' =
    initialArticle?.status === 'published' || initialArticle?.status === 'scheduled'
      ? initialArticle.status
      : 'draft';
  const [status, setStatus] = useState<'draft' | 'published' | 'scheduled'>(
    initialEditorStatus,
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
    user: adminUser,
    ensureAuthReady,
  } = useAdminAuth();

  const [saving, setSaving] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverUploadProgress, setCoverUploadProgress] = useState<number | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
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
    setAuthorName(initialResolvedAuthor);
    setAuthorBio(initialArticle?.authorBio || '');
    setAuthorPhoto(initialArticle?.authorPhoto || defaultAuthorPhoto || '');
    setStatus(initialEditorStatus);
    setScheduledFor(toDateTimeLocal(initialArticle?.scheduledFor));
    setSeoTitle(initialArticle?.seoTitle || '');
    setSeoDescription(initialArticle?.seoDescription || '');
    setSelectedTagSlugs(initialArticle?.tags?.map((t) => t.slug) || []);
    setNewTagNames([]);
  };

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

  const seoValidation = useMemo(
    () =>
      validateArticleForPublishing(
        {
          id: initialArticle?.id,
          title,
          slug: slug.trim() || toSlug(title),
          excerpt,
          content,
          featuredImage,
          featuredImageAlt,
          categorySlug,
          categoryName: categories.find((c) => c.slug === categorySlug)?.name || '',
          authorName,
          authorBio,
          authorPhoto,
          seoTitle,
          seoDescription,
          status,
          publishedAt: initialArticle?.publishedAt || null,
          publishedAtMs: initialArticle?.publishedAtMs,
          updatedAt: new Date().toISOString(),
          createdAt: initialArticle?.createdAt,
          noIndex: false,
          tags: selectedTagSlugs.map((s) => ({
            slug: s,
            name: tags.find((t) => t.slug === s)?.name || s,
          })),
          tagNames: [
            ...selectedTagSlugs.map((s) => tags.find((t) => t.slug === s)?.name || s),
            ...newTagNames,
          ],
        },
        {
          existingArticles: allArticles
            .filter((a) => a.status === 'published' || a.id === initialArticle?.id)
            .map((a) => ({
              id: a.id,
              slug: a.slug,
              title: a.title,
              status: a.status,
            })),
        },
      ),
    [
      initialArticle,
      title,
      slug,
      excerpt,
      content,
      featuredImage,
      featuredImageAlt,
      categorySlug,
      categories,
      authorName,
      authorBio,
      authorPhoto,
      seoTitle,
      seoDescription,
      status,
      selectedTagSlugs,
      tags,
      newTagNames,
      allArticles,
    ],
  );

  const toggleTag = (tSlug: string) => {
    setSelectedTagSlugs((prev) =>
      prev.includes(tSlug) ? prev.filter((item) => item !== tSlug) : [...prev, tSlug],
    );
  };

  const addNewTag = () => {
    const splitTags = normalizeTagList([newTagInput], []);
    if (splitTags.length === 0) return;
    setNewTagNames((prev) => {
      const next = [...prev];
      const existingLower = new Set(prev.map((p) => p.toLowerCase()));
      for (const item of splitTags) {
        if (!existingLower.has(item.name.toLowerCase())) {
          existingLower.add(item.name.toLowerCase());
          next.push(item.name);
        }
      }
      return next;
    });
    setNewTagInput('');
  };

  const handleCoverFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || coverUploading) return;

    const user = (await ensureAuthReady()) || adminUser;
    if (!user || !user.isAdmin) {
      setError(
        'An active verified admin session is required to upload a cover image. Your draft content is preserved.',
      );
      input.value = '';
      return;
    }

    setCoverUploading(true);
    setError('');
    try {
      const uploaded = await uploadAdminImageFile(user, file, setCoverUploadProgress);
      const cleanedFilenameAlt =
        cleanImageCaption(file.name) ||
        file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      const altText =
        featuredImageAlt.trim() ||
        cleanedFilenameAlt ||
        title.trim() ||
        'Editorial news photograph';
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
      setCoverUploading(false);
      setCoverUploadProgress(null);
      input.value = '';
    }
  };

  const handleSave = async (overrideStatus?: 'draft' | 'published' | 'scheduled') => {
    if (saving) return;
    const user = (await ensureAuthReady()) || adminUser;
    if (!user || !user.isAdmin) {
      setError(
        'An active verified admin session is required to save articles. Your draft is safely preserved below.',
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
    if (targetStatus !== 'draft' && !seoValidation.canPublish) {
      setError(`Resolve pre-publish SEO errors before publishing: ${seoValidation.errors.join(' ')}`);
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

    const resolvedAuthorName =
      authorName.trim() && !isGenericAdminAuthor(authorName)
        ? authorName.trim()
        : DEFAULT_PUBLIC_AUTHOR.name;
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
          authorName: resolvedAuthorName,
          authorBio: authorBio.trim(),
          authorPhoto: authorPhoto.trim(),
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
      let syncOutcome: SitemapSyncOutcome | null = null;
      let workflowSummaryNote = '';
      if (targetStatus === 'published' || initialArticle?.status === 'published') {
        const workflowAction =
          targetStatus === 'draft'
            ? 'unpublish'
            : initialArticle?.status === 'published'
              ? 'update'
              : 'publish';
        const workflowResult = await triggerPublishingSeoWorkflow({
          action: workflowAction,
          slug: finalSlug,
          postId: initialArticle?.id || finalSlug,
          article: {
            id: initialArticle?.id || finalSlug,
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
            authorUid: user.id,
            authorName: resolvedAuthorName,
            authorBio: authorBio.trim(),
            authorPhoto: authorPhoto.trim(),
            status: targetStatus,
            isTrending,
            isBreaking,
            isFeatured,
            editorsChoice,
            seoTitle: seoTitle.trim(),
            seoDescription: seoDescription.trim(),
            readingTimeMinutes: liveReadMinutes,
            viewsCount: initialArticle?.viewsCount || 0,
            publishedAtMs: initialArticle?.publishedAtMs || Date.now(),
            updatedAt: new Date().toISOString(),
          },
        });
        const gscSynced =
          workflowResult.gscSitemapStatus === 'submitted' ||
          workflowResult.gscSitemapStatus === 'deduped_recent';
        syncOutcome = {
          ok: workflowResult.ok && gscSynced,
          cacheInvalidated: workflowResult.ok,
          sitemapSynced: gscSynced,
          gscStatus:
            workflowResult.gscSitemapStatus === 'submitted' ||
            workflowResult.gscSitemapStatus === 'deduped_recent'
              ? 'ok'
              : workflowResult.gscSitemapStatus === 'queued_retry'
                ? 'api_unavailable'
                : workflowResult.gscSitemapStatus === 'skipped'
                  ? 'unconfigured'
                  : 'error',
          message: workflowResult.message,
        };
        if (workflowAction !== 'unpublish') {
          const stepsSummary: string[] = [];
          if (workflowResult.inMainSitemap) stepsSummary.push('Main Sitemap updated');
          if (workflowResult.inNewsSitemap) stepsSummary.push('48h News Sitemap updated');
          if (workflowResult.supabase?.status === 'synced') stepsSummary.push('Supabase synced');
          if (workflowResult.gscSitemapStatus === 'submitted') {
            stepsSummary.push('Search Console notified');
          } else if (workflowResult.gscSitemapStatus === 'deduped_recent') {
            stepsSummary.push('Search Console recently notified');
          } else if (workflowResult.gscSitemapStatus === 'queued_retry') {
            stepsSummary.push('Search Console retry queued');
          }
          if (stepsSummary.length > 0) {
            workflowSummaryNote = `${
              workflowAction === 'update' ? 'Article updated' : 'Article published'
            }: ${stepsSummary.join(', ')}.`;
          }
        }
      } else {
        await invalidateSeoCache();
      }
      let savedNotice = 'Draft Saved.';
      if (targetStatus === 'published') {
        savedNotice =
          workflowSummaryNote ||
          (syncOutcome?.sitemapSynced
            ? 'Article published. SEO cache refreshed and sitemaps submitted to Google Search Console.'
            : 'Article published and entered SEO indexing monitoring.');
      } else if (targetStatus === 'scheduled') {
        savedNotice = 'Article Scheduled.';
      } else if (initialArticle?.status === 'published') {
        savedNotice = 'Article unpublished, moved to Drafts, and removed from public sitemaps.';
      }
      await onSaved(savedNotice, syncOutcome);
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
            It will clear automatically once you save your article.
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
        <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-2xl px-5 py-4 text-[15px] font-medium text-[#DC2626]">
          <p>{error}</p>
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
                  placeholder="Journalist full name"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Author Biography
              </label>
              <input
                type="text"
                maxLength={1000}
                value={authorBio}
                onChange={(e) => setAuthorBio(e.target.value)}
                placeholder="Verified role, reporting background and subject expertise..."
                className={inputClass}
              />
              <p className="mt-1 text-xs text-[#6E6E73]">
                Use only details confirmed by the author or newsroom. Leave blank rather than inventing credentials.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Author Profile Photo URL (optional)
              </label>
              <input
                type="url"
                maxLength={1000}
                value={authorPhoto}
                onChange={(e) => setAuthorPhoto(e.target.value)}
                placeholder="https://..."
                className={inputClass}
              />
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
              <p className="mb-2 text-xs leading-relaxed text-[#6E6E73]">
                For tax and solar guides, include a visible official-source link, “Last verified: YYYY-MM-DD”, a named human reviewer, and a “How we verified” or “Calculation method” section. Describe only checks and calculations actually completed.
              </p>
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
              {(() => {
                const selectedCat = categories.find((c) => c.slug === categorySlug);
                const previewSeo = buildArticleSeo({
                  title: title || 'Your article headline for Trend Khabar readers',
                  slug: slug || 'article-slug',
                  excerpt,
                  content,
                  featuredImage,
                  categorySlug,
                  categoryName: selectedCat?.name || '',
                  authorName,
                  seoTitle,
                  seoDescription,
                });
                return (
                  <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl p-4 space-y-1">
                    <div className="text-[13px] font-tabular text-[#6E6E73] truncate">
                      {previewSeo.canonicalUrl}
                    </div>
                    <div className="text-[16px] font-semibold text-[#0071E3] line-clamp-1">
                      {previewSeo.title}
                    </div>
                    <div className="text-sm text-[#1D1D1F] line-clamp-2">
                      {previewSeo.description}
                    </div>
                    <div className="pt-1 text-[11px] font-tabular text-[#6E6E73]">
                      Optimized Title: {previewSeo.title.length} chars · Description: {previewSeo.description.length} chars · OG Type: {previewSeo.ogType}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Internal Linking Assistant */}
          {(() => {
            const bodyInternalLinks = extractInternalLinksFromHtml(content);
            const postLinkCount = bodyInternalLinks.filter((l) => l.pathname.startsWith('/post/')).length;
            const catLinkCount = bodyInternalLinks.filter((l) => l.pathname.startsWith('/category/')).length;
            const badAnchors = bodyInternalLinks.filter((l) => !l.isDescriptive);
            const existingPathSet = new Set(bodyInternalLinks.map((l) => l.pathname));

            const draftStub: Article = {
              id: initialArticle?.id || 'draft-preview',
              title: title || 'Draft Story',
              slug: slug || 'draft-story',
              excerpt,
              content,
              featuredImage,
              featuredImageAlt,
              categoryId: categorySlug || null,
              categorySlug,
              categoryName: categories.find((c) => c.slug === categorySlug)?.name || '',
              category: null,
              tags: [],
              authorName,
              authorBio,
              authorPhoto,
              status: 'published',
              isTrending: false,
              trendingStartedAt: null,
              trendingExpiresAt: null,
              trendingStartedAtMs: 0,
              trendingExpiresAtMs: 0,
              isTrendingActive: false,
              trendingRemainingDays: 0,
              trendingRemainingHours: 0,
              isBreaking: false,
              isFeatured: false,
              editorsChoice: false,
              seoTitle,
              seoDescription,
              readingTimeMinutes: 3,
              viewsCount: 0,
              hasViewData: false,
              publishedAt: null,
              publishedAtMs: Date.now(),
              scheduledFor: null,
              scheduledForMs: 0,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };

            const publishedPool = allArticles.filter((a) => a.status === 'published');
            const suggestedPosts = buildGuaranteedRelatedArticles(draftStub, publishedPool, 3, 4).filter(
              (rel) => !existingPathSet.has(`/post/${rel.slug.toLowerCase()}`),
            );
            const suggestedDesks = selectContextualCategoryDesks(
              categorySlug,
              categories,
              publishedPool,
              3,
            ).filter((d) => !existingPathSet.has(`/category/${d.category.slug.toLowerCase()}`));

            const insertLinkParagraph = (href: string, anchor: string, prefix: string) => {
              const safeHref = href.replace(/"/g, '&quot;');
              const safeAnchor = anchor
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
              const snippet = `<p>${prefix} <a href="${safeHref}">${safeAnchor}</a>.</p>`;
              setContent((prev) => `${(prev || '').trim()}\n${snippet}`);
            };

            return (
              <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
                    <Link2 className="w-5 h-5 text-[#0071E3]" />
                    <span>Internal Linking Health</span>
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      postLinkCount >= 3
                        ? 'bg-[#ECFDF5] text-[#15803D]'
                        : 'bg-[#FFFBEB] text-[#B45309]'
                    }`}
                  >
                    {postLinkCount} / 3+ in-body article links · {catLinkCount} desk links
                  </span>
                </div>

                {badAnchors.length > 0 && (
                  <p className="text-xs text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2">
                    Non-descriptive anchor text detected ({badAnchors.map((b) => `"${b.anchorText}"`).join(', ')}). Replace generic wording with descriptive topic keywords.
                  </p>
                )}

                {(suggestedPosts.length > 0 || suggestedDesks.length > 0) && (
                  <div className="space-y-2.5">
                    <p className="text-xs text-[#6E6E73]">
                      Click any suggestion below to append a contextual internal link with descriptive anchor text directly into your article body:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {suggestedPosts.map((rel) => (
                        <button
                          key={rel.slug}
                          type="button"
                          onClick={() =>
                            insertLinkParagraph(`/post/${rel.slug}`, rel.title, 'Related reporting:')
                          }
                          className="text-left p-2.5 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7] hover:bg-white hover:border-[#0071E3] transition-colors cursor-pointer"
                        >
                          <span className="block text-[11px] font-semibold text-[#0071E3]">
                            + Link Article ({rel.category?.name || 'News'})
                          </span>
                          <span className="block text-xs font-medium text-[#1D1D1F] line-clamp-1 mt-0.5">
                            {rel.title}
                          </span>
                        </button>
                      ))}
                      {suggestedDesks.map(({ category: desk, descriptiveAnchor }) => (
                        <button
                          key={desk.slug}
                          type="button"
                          onClick={() =>
                            insertLinkParagraph(
                              `/category/${desk.slug}`,
                              descriptiveAnchor,
                              'Explore further coverage in our',
                            )
                          }
                          className="text-left p-2.5 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7] hover:bg-white hover:border-[#0071E3] transition-colors cursor-pointer"
                        >
                          <span className="block text-[11px] font-semibold text-[#7C3AED]">
                            + Link Category Desk ({desk.name})
                          </span>
                          <span className="block text-xs font-medium text-[#1D1D1F] line-clamp-1 mt-0.5">
                            {descriptiveAnchor}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        <div className="lg:col-span-4 space-y-6">
          {initialArticle && initialArticle.status === 'published' && (() => {
            const inspection = seoReport?.indexing?.items?.find(
              (i) => i.slug === initialArticle.slug || i.url.endsWith(`/${initialArticle.slug}`)
            );
            const searchPage = seoReport?.search?.topPages?.find((p) =>
              p.page.includes(initialArticle.slug)
            );

            const statusKind = inspection?.status || 'pending';
            const badgeColors: Record<string, string> = {
              indexed: 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]',
              'crawled-not-indexed': 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
              'discovered-not-indexed': 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
              errors: 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]',
              pending: 'bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]',
            };
            const badgeLabels: Record<string, string> = {
              indexed: 'Google Indexed',
              'crawled-not-indexed': 'Crawled — Excluded',
              'discovered-not-indexed': 'Discovered — Waiting',
              errors: 'Indexing Error',
              pending: 'Inspection Pending',
            };

            return (
              <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
                    <BarChart2 className="w-5 h-5 text-[#0071E3]" />
                    <span>Performance &amp; Indexing</span>
                  </h3>
                  <a
                    href={`/post/${initialArticle.slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-[#0071E3] hover:underline inline-flex items-center gap-1"
                  >
                    <span>Live Post</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="p-3 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#6E6E73] font-medium">Google Status</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                        badgeColors[statusKind] || badgeColors.pending
                      }`}
                    >
                      {statusKind === 'indexed' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : statusKind === 'errors' ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : null}
                      <span>{badgeLabels[statusKind] || 'Pending'}</span>
                    </span>
                  </div>
                  {inspection?.lastCrawlTime && (
                    <p className="text-[11px] text-[#86868B]">
                      Last crawled: {new Date(inspection.lastCrawlTime).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </p>
                  )}
                  {inspection?.issueSummary && (
                    <p className="text-[11px] text-[#DC2626] font-medium">
                      Issue: {inspection.issueSummary}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
                    <span className="block text-lg font-bold font-tabular text-[#1D1D1F]">
                      {initialArticle.viewsCount?.toLocaleString() ?? 0}
                    </span>
                    <span className="text-[11px] font-medium text-[#6E6E73]">Total Views</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
                    <span className="block text-lg font-bold font-tabular text-[#1D1D1F]">
                      {searchPage?.clicks?.toLocaleString() ?? 0}
                    </span>
                    <span className="text-[11px] font-medium text-[#6E6E73]">Google Clicks (28d)</span>
                  </div>
                </div>

                {searchPage && (
                  <div className="flex items-center justify-between text-xs text-[#6E6E73] pt-1 px-1">
                    <span>{searchPage.impressions.toLocaleString()} impressions</span>
                    <span>Avg pos: #{searchPage.position.toFixed(1)}</span>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#0071E3]" />
                <span>SEO Pre-Publish Check</span>
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold font-tabular border ${
                  seoValidation.canPublish
                    ? seoValidation.warnings.length === 0
                      ? 'bg-[#ECFDF5] text-[#15803D] border-[#A7F3D0]'
                      : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                    : 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]'
                }`}
              >
                {seoValidation.score}% ·{' '}
                {seoValidation.canPublish
                  ? seoValidation.warnings.length === 0
                    ? 'Ready'
                    : `${seoValidation.warnings.length} warning${seoValidation.warnings.length === 1 ? '' : 's'}`
                  : `${seoValidation.errors.length} blocker${seoValidation.errors.length === 1 ? '' : 's'}`}
              </span>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {seoValidation.checks.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-2 text-xs leading-snug p-2 rounded-xl bg-[#F5F5F7]/70 border border-[#E5E5EA]"
                >
                  {item.severity === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5" />
                  ) : item.severity === 'warning' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <span className="font-semibold text-[#1D1D1F]">{item.label}: </span>
                    <span className="text-[#424245] break-words">{item.message}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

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
              <div className="aspect-[16/9] rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] overflow-hidden flex items-center justify-center">
                {failedCoverPreviewUrl === normalizedFeaturedPreview ? (
                  <span className="text-xs text-[#6E6E73] px-3 text-center">
                    Cover preview unavailable
                  </span>
                ) : (
                  <img
                    src={normalizedFeaturedPreview}
                    alt={featuredImageAlt || 'Cover preview'}
                    width={800}
                    height={450}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setFailedCoverPreviewUrl(normalizedFeaturedPreview)}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            )}

            <input
              ref={coverFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(event) => void handleCoverFileUpload(event)}
            />
            <button
              type="button"
              disabled={coverUploading}
              onClick={() => coverFileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              <span>{coverUploading ? 'Uploading...' : 'Upload from device'}</span>
            </button>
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
