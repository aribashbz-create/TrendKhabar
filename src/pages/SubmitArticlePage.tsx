import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FilePlus,
  ImagePlus,
  Loader2,
  LogOut,
  Trash2,
} from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import {
  countContentUrls,
  countGuestContentWords,
  fileToBase64Payload,
  GUEST_POST_MAX_URLS,
  GUEST_POST_MIN_WORDS,
  validateGuestImageFile,
} from '../lib/guestPost.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { buildStaticPageSeo } from '../lib/seo.ts';
import { normalizeSingleSpaces } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import {
  fetchWithSupabaseAuth,
  useSupabaseAuth,
} from '../lib/supabaseAuthClient.tsx';
import type { BootstrapData } from '../types/news.ts';

interface UserSubmissionItem {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categorySlug: string;
  categoryName: string;
  authorName: string;
  status: 'draft' | 'published' | 'scheduled' | 'pending' | 'rejected';
  isUserSubmission: boolean;
  rejectionReason: string;
  readingTimeMinutes: number;
  submittedAt: string;
  publishedAt: string | null;
  updatedAt: string;
  canEdit: boolean;
}

interface SupabaseCategoryItem {
  id: string;
  slug: string;
  name: string;
}

function htmlToEditableText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function formatSubmissionDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function StatusBadge({ status }: { status: UserSubmissionItem['status'] }) {
  if (status === 'published') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
        Published
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
        <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
      Pending
    </span>
  );
}

export function SubmitArticlePage({
  bootstrap,
}: {
  bootstrap: BootstrapData | null;
}) {
  const ssrData = useSsrData();
  const { navigate } = useRouter();
  const { loading: authLoading, user, signOut } = useSupabaseAuth();
  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';

  const [submissions, setSubmissions] = useState<UserSubmissionItem[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [listError, setListError] = useState('');

  const [categories, setCategories] = useState<SupabaseCategoryItem[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<UserSubmissionItem | null>(null);

  const [authorName, setAuthorName] = useState('');
  const [title, setTitle] = useState('');
  const [categorySlug, setCategorySlug] = useState('');
  const [content, setContent] = useState('');
  const [websiteHoneypot, setWebsiteHoneypot] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Protect route: redirect unauthenticated users to Google login screen and return back
  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/login?next=/submit-article');
    }
  }, [authLoading, user, navigate]);

  const loadMySubmissions = useCallback(async () => {
    if (!user) return;
    setLoadingSubmissions(true);
    setListError('');
    try {
      const res = await fetchWithSupabaseAuth('/api/submissions/mine', {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        submissions?: UserSubmissionItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load your submitted articles.');
      }
      setSubmissions(Array.isArray(data.submissions) ? data.submissions : []);
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : 'Unable to load your submitted articles.',
      );
    } finally {
      setLoadingSubmissions(false);
    }
  }, [user]);

  const loadSupabaseCategories = useCallback(async () => {
    setCategoriesLoading(true);
    setCategoriesError('');
    try {
      const res = await fetch('/api/public/categories', {
        method: 'GET',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as {
        categories?: SupabaseCategoryItem[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load categories from Supabase.');
      }
      const list = Array.isArray(data.categories) ? data.categories : [];
      setCategories(list);
      if (list.length > 0) {
        setCategorySlug((prev) => prev || list[0].slug);
      }
    } catch (err) {
      setCategoriesError(
        err instanceof Error ? err.message : 'Unable to load Supabase categories.',
      );
    } finally {
      setCategoriesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadMySubmissions();
    void loadSupabaseCategories();
  }, [user, loadMySubmissions, loadSupabaseCategories]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const resetFormFields = useCallback(() => {
    setEditingItem(null);
    setAuthorName(user?.displayName || '');
    setTitle('');
    setCategorySlug(categories[0]?.slug || '');
    setContent('');
    setWebsiteHoneypot('');
    setImageFile(null);
    setImageError('');
    setSubmitError('');
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [user, categories, imagePreviewUrl]);

  const openCreateForm = () => {
    setSuccessNotice('');
    resetFormFields();
    setFormOpen(true);
  };

  const openEditForm = (item: UserSubmissionItem) => {
    if (!item.canEdit) return;
    setSuccessNotice('');
    setSubmitError('');
    setImageError('');
    setEditingItem(item);
    setAuthorName(item.authorName || user?.displayName || '');
    setTitle(item.title || '');
    setCategorySlug(item.categorySlug || categories[0]?.slug || '');
    setContent(htmlToEditableText(item.content));
    setWebsiteHoneypot('');
    setImageFile(null);
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl(item.featuredImage || '');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setFormOpen(true);
  };

  const closeForm = () => {
    if (submitting) return;
    setFormOpen(false);
    resetFormFields();
  };

  const wordCount = useMemo(() => countGuestContentWords(content), [content]);
  const urlCount = useMemo(() => countContentUrls(content), [content]);
  const meetsWordMinimum = wordCount >= GUEST_POST_MIN_WORDS;
  const exceedsLinkLimit = urlCount > GUEST_POST_MAX_URLS;

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;

    const validationError = validateGuestImageFile(selected);
    if (validationError) {
      setImageError(validationError);
      setImageFile(null);
      if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
      setImagePreviewUrl(editingItem?.featuredImage || '');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    setImageError('');
    setSubmitError('');
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(selected);
    setImagePreviewUrl(URL.createObjectURL(selected));
  };

  const handleRemoveImage = () => {
    setImageFile(null);
    setImageError('');
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImagePreviewUrl('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const hasRequiredImage = Boolean(imageFile || (editingItem && imagePreviewUrl));
  const canSubmit =
    !submitting &&
    meetsWordMinimum &&
    !exceedsLinkLimit &&
    hasRequiredImage &&
    Boolean(categorySlug) &&
    categories.length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError('');
    setSuccessNotice('');

    const cleanTitle = title.trim();
    const cleanAuthorName = authorName.trim();
    const cleanContent = content.trim();

    if (!cleanTitle || cleanTitle.length < 5) {
      setSubmitError('Please enter a valid article title (at least 5 characters).');
      return;
    }
    if (!cleanAuthorName || cleanAuthorName.length < 2) {
      setSubmitError('Please enter a valid author name.');
      return;
    }
    if (!categorySlug) {
      setSubmitError('Please select a category.');
      return;
    }
    if (!hasRequiredImage) {
      setSubmitError('Please upload a featured image (JPG, PNG, or WebP, max 400KB).');
      return;
    }
    if (imageFile) {
      const imgErr = validateGuestImageFile(imageFile);
      if (imgErr) {
        setImageError(imgErr);
        setSubmitError(imgErr);
        return;
      }
    }
    if (wordCount < GUEST_POST_MIN_WORDS) {
      setSubmitError(
        `Your article must contain at least ${GUEST_POST_MIN_WORDS} words before submitting.`,
      );
      return;
    }
    if (exceedsLinkLimit) {
      setSubmitError(
        `Please reduce the number of URLs to ${GUEST_POST_MAX_URLS} or fewer.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const bodyPayload: Record<string, unknown> = {
        title: cleanTitle,
        categorySlug,
        authorName: cleanAuthorName,
        content: cleanContent,
        featuredImageAlt: cleanTitle,
        website: websiteHoneypot,
      };

      if (imageFile) {
        const encoded = await fileToBase64Payload(imageFile);
        bodyPayload.imageMimeType = encoded.mimeType;
        bodyPayload.imageBase64 = encoded.base64;
      }

      const endpoint = editingItem
        ? `/api/submissions/${encodeURIComponent(editingItem.id)}`
        : '/api/submissions';
      const method = editingItem ? 'PUT' : 'POST';

      const res = await fetchWithSupabaseAuth(endpoint, {
        method,
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        submission?: UserSubmissionItem;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to submit your article. Please try again.');
      }

      setFormOpen(false);
      resetFormFields();
      setSuccessNotice(
        editingItem
          ? 'Your updated article has been resubmitted for editorial review.'
          : 'Your article has been submitted and is now pending editorial review.',
      );
      await loadMySubmissions();
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your article right now. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const seo = buildStaticPageSeo('submit-article', bootstrap?.settings, ssrData?.origin);
  const inputClass =
    'w-full border border-black/10 bg-white rounded-2xl px-4 py-3 text-sm text-[#17152B] placeholder:text-[#777489]/70 focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]';

  if (authLoading || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-6 bg-[#FFFFFF] text-[#777489]">
        <Loader2 className="w-6 h-6 animate-spin mr-2" />
        <span className="text-sm font-medium">Checking sign-in status...</span>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 bg-[#FFFFFF]">
      <SeoHead seo={{ ...seo, noIndex: true, robotsContent: 'noindex, nofollow' }} />

      {/* Header & Account Bar */}
      <div className="pb-6 border-b border-black/8 pt-4 mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-5">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F62970]/15 text-[#F62970] text-xs font-bold uppercase tracking-wider mb-3">
            Contributor Dashboard
          </div>
          <h1 className="font-headline text-[32px] sm:text-[42px] font-black leading-[1.12] tracking-[-0.03em] text-[#17152B]">
            Article Submissions
          </h1>
          <p className="text-[15px] text-[#777489] mt-2">
            Signed in as <span className="font-semibold text-[#17152B]">{user.displayName}</span>
            {' · '}
            <span className="text-xs">Your email ({user.email}) is kept private.</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {!formOpen && (
            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex items-center gap-2 px-6 py-3 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer"
            >
              <FilePlus className="w-4 h-4" />
              <span>Submit Article</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void signOut().then(() => navigate('/'))}
            className="inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold rounded-full border border-black/15 text-[#17152B] hover:border-black/30 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {successNotice && (
        <div
          className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm font-medium text-emerald-800 flex items-start gap-2.5"
          role="status"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 mt-0.5" />
          <span>{successNotice}</span>
        </div>
      )}

      {formOpen ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={closeForm}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#777489] hover:text-[#17152B] cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to My Submitted Articles</span>
            </button>
            <span className="text-xs font-semibold text-[#777489]">
              {editingItem ? 'Editing Submission' : 'New Article Submission'}
            </span>
          </div>

          <div className="rounded-2xl border border-black/10 bg-[#F5F4FA] px-5 py-3.5 text-xs sm:text-[13px] font-medium text-[#17152B]">
            Minimum 500 words • Original, high-quality news or explainers only • Max 3 URLs •
            Featured image max 400KB (JPG, PNG, WebP). Submissions enter editorial review as{' '}
            <span className="font-bold">Pending</span>.
          </div>

          <section className="aurora-card p-6 sm:p-8 space-y-6">
            {/* Hidden honeypot field for spam protection */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={websiteHoneypot}
              onChange={(e) => setWebsiteHoneypot(e.target.value)}
              className="sr-only"
              aria-hidden="true"
            />

            {/* Author Name & Read-Only Private Email */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label
                  htmlFor="submission-author-name"
                  className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
                >
                  Author Name <span className="text-[#F62970]">*</span>
                </label>
                <input
                  id="submission-author-name"
                  type="text"
                  required
                  maxLength={120}
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Your full name"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="submission-author-email"
                  className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
                >
                  Author Email (Private)
                </label>
                <input
                  id="submission-author-email"
                  type="email"
                  readOnly
                  value={user.email}
                  className={`${inputClass} bg-[#F5F4FA] text-[#777489] cursor-not-allowed`}
                />
                <p className="mt-1.5 text-[11px] text-[#777489]">
                  From your Google profile — kept strictly private.
                </p>
              </div>
            </div>

            {/* Article Title */}
            <div>
              <label
                htmlFor="submission-title"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
              >
                Article Title <span className="text-[#F62970]">*</span>
              </label>
              <input
                id="submission-title"
                type="text"
                required
                maxLength={240}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Write a clear, factual headline"
                className={inputClass}
              />
            </div>

            {/* Category (from Supabase categories) */}
            <div>
              <label
                htmlFor="submission-category"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
              >
                Category <span className="text-[#F62970]">*</span>
              </label>
              {categoriesLoading ? (
                <div className="text-xs text-[#777489] py-2">Loading categories...</div>
              ) : categoriesError ? (
                <div className="text-xs text-rose-700 font-medium py-1">{categoriesError}</div>
              ) : categories.length === 0 ? (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">
                  No Supabase categories are available yet. Please check your Supabase configuration.
                </div>
              ) : (
                <select
                  id="submission-category"
                  required
                  value={categorySlug}
                  onChange={(e) => setCategorySlug(e.target.value)}
                  className={inputClass}
                >
                  {categories.map((cat) => (
                    <option key={cat.slug} value={cat.slug}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Featured Image Upload (max 400KB, JPG/PNG/WebP only) */}
            <div>
              <label
                htmlFor="submission-image"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
              >
                Featured Image <span className="text-[#F62970]">*</span>
              </label>
              <input
                ref={fileInputRef}
                id="submission-image"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleImageChange}
                className="sr-only"
              />

              {imagePreviewUrl ? (
                <div className="rounded-2xl border border-black/10 overflow-hidden bg-[#F5F4FA]">
                  <img
                    src={imagePreviewUrl}
                    alt="Featured image preview"
                    className="w-full h-56 object-cover"
                  />
                  <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="truncate text-[#17152B] font-medium">
                      {imageFile ? (
                        <>
                          {imageFile.name}{' '}
                          <span className="text-[#777489]">
                            ({Math.ceil(imageFile.size / 1024)} KB)
                          </span>
                        </>
                      ) : (
                        <span>Current featured image</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[#17152B] hover:text-[#F62970] font-semibold cursor-pointer"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={handleRemoveImage}
                        className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-2xl border border-dashed border-black/20 hover:border-[#F62970] bg-[#F5F4FA]/70 hover:bg-[#F5F4FA] px-5 py-8 text-center transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-6 h-6 mx-auto mb-2 text-[#F62970]" />
                  <span className="block text-sm font-semibold text-[#17152B]">
                    Click to upload featured image
                  </span>
                  <span className="block text-xs text-[#777489] mt-1">
                    JPG, PNG, or WebP only • Maximum 400 KB
                  </span>
                </button>
              )}

              {imageError && (
                <p
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-rose-700"
                  role="alert"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{imageError}</span>
                </p>
              )}
            </div>

            {/* Article Content Editor */}
            <div>
              <label
                htmlFor="submission-content"
                className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2"
              >
                Article Content <span className="text-[#F62970]">*</span>
              </label>
              <textarea
                id="submission-content"
                required
                rows={16}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write or paste your full article here. Separate paragraphs with a blank line..."
                className="w-full border border-black/10 bg-white rounded-2xl px-4 py-4 text-[15px] leading-relaxed text-[#17152B] placeholder:text-[#777489]/70 focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970] resize-y"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className={`font-semibold font-tabular ${
                    meetsWordMinimum ? 'text-emerald-700' : 'text-[#777489]'
                  }`}
                >
                  {wordCount} / {GUEST_POST_MIN_WORDS} words minimum
                </span>
                <span
                  className={`font-medium ${
                    exceedsLinkLimit ? 'text-rose-700 font-semibold' : 'text-[#777489]'
                  }`}
                >
                  Links: {urlCount} / {GUEST_POST_MAX_URLS} max
                </span>
              </div>
              {exceedsLinkLimit && (
                <p className="mt-1.5 text-xs font-medium text-rose-700" role="alert">
                  Please remove extra URLs. Articles may include at most {GUEST_POST_MAX_URLS} links.
                </p>
              )}
            </div>

            {submitError && (
              <div
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 flex items-start gap-2"
                role="alert"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center justify-center gap-2 px-8 py-3.5 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:transform-none disabled:shadow-none"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {submitting
                    ? 'Submitting...'
                    : editingItem
                      ? 'Save & Resubmit for Review'
                      : 'Submit for Review'}
                </span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={closeForm}
                className="px-6 py-3.5 text-xs font-bold uppercase tracking-wider rounded-full border border-black/15 text-[#17152B] hover:border-black/30 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
            {!submitting && !meetsWordMinimum && (
              <p className="text-[11px] text-[#777489]">
                Add {GUEST_POST_MIN_WORDS - wordCount} more words to enable submission.
              </p>
            )}
          </section>
        </form>
      ) : (
        <section className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-headline text-[22px] sm:text-[26px] font-black text-[#17152B]">
              My Submitted Articles
            </h2>
            <span className="text-xs font-semibold text-[#777489]">
              {submissions.length} {submissions.length === 1 ? 'article' : 'articles'}
            </span>
          </div>

          {listError && (
            <div
              className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 flex items-start gap-2"
              role="alert"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{listError}</span>
            </div>
          )}

          {loadingSubmissions ? (
            <div className="aurora-card p-10 text-center text-sm text-[#777489] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading your submitted articles...</span>
            </div>
          ) : submissions.length === 0 ? (
            <div className="aurora-card p-10 text-center space-y-3">
              <p className="text-[15px] text-[#17152B] font-semibold">
                You haven&apos;t submitted any articles yet.
              </p>
              <p className="text-sm text-[#777489] max-w-md mx-auto">
                Click <span className="font-semibold text-[#17152B]">Submit Article</span> above to
                send an original report or explainer to the {siteName} editorial team.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {submissions.map((item) => (
                <article
                  key={item.id}
                  className="aurora-card p-4 sm:p-5 flex flex-col sm:flex-row gap-4 sm:items-center"
                >
                  <div className="w-full sm:w-32 h-36 sm:h-24 rounded-xl overflow-hidden bg-[#F5F4FA] shrink-0 border border-black/5">
                    {item.featuredImage ? (
                      <img
                        src={item.featuredImage}
                        alt={item.featuredImageAlt || item.title}
                        className="w-full h-full object-cover"
                      />
                    ) : null}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={item.status} />
                      <span className="text-xs font-semibold text-[#777489]">
                        {item.categoryName || item.categorySlug || 'Uncategorized'}
                      </span>
                      <span className="text-xs text-[#777489]">
                        · Submitted {formatSubmissionDate(item.submittedAt)}
                      </span>
                    </div>
                    <h3 className="font-headline text-[18px] font-bold text-[#17152B] leading-snug">
                      {item.title}
                    </h3>
                    {item.status === 'rejected' && item.rejectionReason && (
                      <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5">
                        Editorial feedback: {item.rejectionReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-2 shrink-0">
                    {item.status === 'published' && item.slug && (
                      <Link
                        to={`/post/${item.slug}`}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-full bg-[#17152B] text-white hover:bg-[#F62970] transition-colors"
                      >
                        <span>View Article</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Link>
                    )}
                    {item.canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditForm(item)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full border border-black/15 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] transition-colors cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
