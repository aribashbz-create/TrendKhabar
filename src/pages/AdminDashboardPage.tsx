import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FilePlus,
  FileText,
  FolderOpen,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { formatEditorialDate } from '../components/ArticleCard.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { buildAdminSeo } from '../lib/seo.ts';
import { AdminAuthProvider, useAdminAuth } from '../components/admin/AdminAuthContext.tsx';
import { ArticleEditor } from '../components/admin/ArticleEditor.tsx';
import { AnalyticsView } from '../components/admin/AnalyticsView.tsx';
import { CommentsModerationView } from '../components/admin/CommentsModerationView.tsx';
import { SponsorsManager } from '../components/admin/SponsorsManager.tsx';
import {
  CategoriesManager,
  SettingsPanel,
} from '../components/admin/TaxonomyAndNavViews.tsx';
import { fetchWithSupabaseAuth } from '../lib/supabaseAuthClient.tsx';
import {
  DEFAULT_PUBLIC_AUTHOR,
  isGenericAdminAuthor,
  PUBLIC_EDITORIAL_EMAIL,
} from '../lib/sharedUtils.ts';
import {
  deleteAdminContactInquiry,
  deleteAdminPost,
  getAdminArticles,
  getAdminCategories,
  getAdminComments,
  getAdminContactInquiries,
  getAdminOverview,
  getOrCreateAdminProfile,
  getPublicTags,
  saveAdminPost,
  subscribeLiveSessions,
} from '../lib/newsStore.ts';
import {
  fetchAdminSeoReports,
  runAdminSeoHealthCheck,
  runAdminSeoRetryQueue,
  syncAdminSeoReports,
  triggerPublishingSeoWorkflow,
  triggerSitemapSyncAndSubmit,
  type SitemapSyncOutcome,
} from '../lib/indexingClient.ts';
import { Link } from '../lib/router.tsx';
import type {
  ActiveSessionRecord,
  AdminOverviewData,
  Article,
  ArticleComment,
  Category,
  ContactInquiry,
  Profile,
  SeoDashboardReport,
  Tag,
} from '../types/news.ts';

type AdminTab = 'overview' | 'posts' | 'categories' | 'comments' | 'ads' | 'analytics' | 'settings';

const CORE_TRUST_PAGES = [
  {
    title: 'About Trend Khabar',
    path: '/about',
    description: 'Publication overview, mission, coverage beats, and newsroom details.',
  },
  {
    title: 'Editorial Policy',
    path: '/editorial-policy',
    description: 'Fact-checking standards, sourcing guidelines, and corrections policy.',
  },
  {
    title: 'Contact & Press Desk',
    path: '/contact',
    description: 'Newsroom email, reader inquiry form, and press contact information.',
  },
  {
    title: 'Privacy Policy',
    path: '/privacy-policy',
    description: 'How reader data, analytics, and privacy requests are handled.',
  },
  {
    title: 'Terms of Service',
    path: '/terms',
    description: 'Website usage terms and content licensing information.',
  },
  {
    title: 'Editorial Disclaimer',
    path: '/disclaimer',
    description: 'General news reporting and third-party reference disclosures.',
  },
];

export function AdminDashboardPage({
  onRefreshBootstrap,
}: {
  onRefreshBootstrap: () => Promise<void>;
}) {
  return (
    <AdminAuthProvider>
      <AdminDashboardContent onRefreshBootstrap={onRefreshBootstrap} />
    </AdminAuthProvider>
  );
}

function AdminDashboardContent({
  onRefreshBootstrap,
}: {
  onRefreshBootstrap: () => Promise<void>;
}) {
  const {
    user: adminUser,
    authReady,
    configured: supabaseConfigured,
    isAuthenticated: isAdminAuthenticated,
    hasGoogleAdmin,
    isAccessDenied,
    activeSession,
    authError,
    signingIn,
    signInWithGoogle,
    logout: authLogout,
    ensureAuthReady,
    clearAuthError,
  } = useAdminAuth();

  const [rejectTargetArticle, setRejectTargetArticle] = useState<Article | null>(null);
  const [rejectionReasonDraft, setRejectionReasonDraft] = useState('');
  const [busyReviewId, setBusyReviewId] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile | null>(null);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [articles, setArticles] = useState<Article[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [comments, setComments] = useState<ArticleComment[]>([]);
  const [commentsError, setCommentsError] = useState('');
  const [liveSessionsRaw, setLiveSessionsRaw] = useState<ActiveSessionRecord[]>([]);
  const [liveSessionsLoaded, setLiveSessionsLoaded] = useState(false);
  const [liveSessionsError, setLiveSessionsError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loadingData, setLoadingData] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminNotice, setAdminNotice] = useState('');
  const [sitemapSyncWarning, setSitemapSyncWarning] = useState<string>('');
  const [retryingSitemapSync, setRetryingSitemapSync] = useState(false);
  const [confirmDeleteArticleId, setConfirmDeleteArticleId] = useState<string | null>(null);
  const [confirmDeleteInquiryId, setConfirmDeleteInquiryId] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);
  const [seoReport, setSeoReport] = useState<SeoDashboardReport | null>(null);
  const [seoBusyAction, setSeoBusyAction] = useState<string>('');

  const [articleFilterStatus, setArticleFilterStatus] = useState('all');
  const [articleSearch, setArticleSearch] = useState('');
  const [articlePage, setArticlePage] = useState(1);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    if (!hasGoogleAdmin) {
      setLiveSessionsRaw([]);
      setLiveSessionsLoaded(false);
      setLiveSessionsError('');
      return;
    }
    setLiveSessionsError('');
    const unsub = subscribeLiveSessions(
      (sessions) => {
        setLiveSessionsRaw(sessions);
        setLiveSessionsLoaded(true);
        setLiveSessionsError('');
      },
      (err) => {
        setLiveSessionsLoaded(false);
        setLiveSessionsError(err.message);
      },
    );
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [isAdminAuthenticated, hasGoogleAdmin]);

  const liveVisitorCount = useMemo(
    () =>
      liveSessionsRaw.filter(
        (s) => s.lastSeenMs > 0 && nowMs - s.lastSeenMs <= 90_000,
      ).length,
    [liveSessionsRaw, nowMs],
  );

  const loadAllAdminData = useCallback(async () => {
    if (!isAdminAuthenticated) {
      return;
    }
    setLoadingData(true);
    setAdminError('');
    setCommentsError('');
    try {
      const arts = await getAdminArticles();
      const [ov, cats, tgs, inqs, commentsResult] = await Promise.all([
        getAdminOverview(arts),
        getAdminCategories(),
        getPublicTags(),
        getAdminContactInquiries(),
        getAdminComments()
          .then((list) => ({ list, error: '' }))
          .catch((err) => ({
            list: [] as ArticleComment[],
            error:
              err instanceof Error
                ? err.message
                : 'Unable to load reader comments from Cloud Firestore.',
          })),
      ]);
      setOverview(ov);
      setArticles(arts);
      setCategories(cats);
      setTags(tgs);
      setInquiries(inqs);
      setComments(commentsResult.list);
      setCommentsError(commentsResult.error);
      fetchAdminSeoReports()
        .then((rep) => setSeoReport(rep))
        .catch(() => {});
    } catch (err) {
      setOverview(null);
      setAdminError(
        err instanceof Error
          ? err.message
          : 'Unable to load newsroom data. Please try refreshing.',
      );
    } finally {
      setLoadingData(false);
    }
  }, [isAdminAuthenticated]);

  const activeSessionUid = activeSession?.uid || '';
  const activeSessionDisplayName = activeSession?.displayName || '';

  useEffect(() => {
    let active = true;
    if (!isAdminAuthenticated || !activeSessionUid || !activeSession) {
      setProfile(null);
      return;
    }

    const bootstrapAdmin = async () => {
      try {
        const adminProfile = await getOrCreateAdminProfile(activeSession);
        if (!active) return;
        setProfile(adminProfile);
        await loadAllAdminData();
      } catch (err) {
        if (active) {
          setAdminError(
            err instanceof Error ? err.message : 'Unable to verify publisher profile.',
          );
        }
      }
    };

    void bootstrapAdmin();
    return () => {
      active = false;
    };
    // Intentionally depend on primitive session fields to prevent redundant Firestore reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isAdminAuthenticated,
    hasGoogleAdmin,
    activeSessionUid,
    activeSessionDisplayName,
    loadAllAdminData,
  ]);

  const handleGoogleAdminSignIn = async () => {
    clearAuthError();
    await signInWithGoogle();
  };

  const handleLogout = async () => {
    setProfile(null);
    setOverview(null);
    setArticles([]);
    setInquiries([]);
    setComments([]);
    setCommentsError('');
    setEditorOpen(false);
    setEditingArticle(null);
    setAdminError('');
    setAdminNotice('');
    await authLogout();
  };

  const handleDeleteArticle = async (id: string) => {
    const targetArticle = articles.find((item) => item.id === id);
    const requiresSitemapSync = !targetArticle || targetArticle.status === 'published';
    setBusyDeleteId(id);
    setAdminError('');
    setAdminNotice('');
    try {
      await deleteAdminPost(id);
      let notice = 'Draft deleted.';
      if (requiresSitemapSync) {
        const workflowRes = await triggerPublishingSeoWorkflow({
          action: 'delete',
          slug: targetArticle?.slug || id,
          postId: id,
        });
        const gscSynced =
          workflowRes.gscSitemapStatus === 'submitted' ||
          workflowRes.gscSitemapStatus === 'deduped_recent';
        if (gscSynced) {
          setSitemapSyncWarning('');
        } else {
          setSitemapSyncWarning(workflowRes.message);
        }
        notice = gscSynced
          ? 'Article deleted (HTTP 410 active), removed from sitemaps, Supabase synced, and Search Console notified.'
          : 'Article deleted and removed from sitemaps. Search Console notification pending or needs retry.';
      } else {
        notice =
          targetArticle.status === 'scheduled'
            ? 'Scheduled article deleted.'
            : 'Draft deleted.';
      }
      setConfirmDeleteArticleId(null);
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice(notice);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to delete article.',
      );
    } finally {
      setBusyDeleteId(null);
    }
  };

  const handleDeleteInquiry = async (id: string) => {
    setBusyDeleteId(id);
    setAdminError('');
    try {
      await deleteAdminContactInquiry(id);
      setConfirmDeleteInquiryId(null);
      setInquiries((prev) => prev.filter((item) => item.id !== id));
      await loadAllAdminData();
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to delete message.',
      );
    } finally {
      setBusyDeleteId(null);
    }
  };

  const handleApproveSubmission = async (article: Article) => {
    if (busyReviewId) return;
    setBusyReviewId(article.id);
    setAdminError('');
    setAdminNotice('');
    try {
      const res = await fetchWithSupabaseAuth(
        `/api/admin/submissions/${encodeURIComponent(article.id)}/approve`,
        { method: 'POST' },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        slug?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || `Unable to approve submission (HTTP ${res.status}).`);
      }
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice(`Submission "${article.title}" approved and published live.`);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to approve submission.',
      );
    } finally {
      setBusyReviewId(null);
    }
  };

  const handleConfirmRejectSubmission = async () => {
    if (!rejectTargetArticle || busyReviewId) return;
    const target = rejectTargetArticle;
    setBusyReviewId(target.id);
    setAdminError('');
    setAdminNotice('');
    try {
      const res = await fetchWithSupabaseAuth(
        `/api/admin/submissions/${encodeURIComponent(target.id)}/reject`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: rejectionReasonDraft.trim() }),
        },
      );
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Unable to reject submission (HTTP ${res.status}).`);
      }
      setRejectTargetArticle(null);
      setRejectionReasonDraft('');
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice(`Submission "${target.title}" marked as rejected.`);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to reject submission.',
      );
    } finally {
      setBusyReviewId(null);
    }
  };

  const handlePublishScheduled = async (article: Article) => {
    const user = (await ensureAuthReady()) || adminUser;
    if (!user || !user.isAdmin) {
      setAdminError('An active authorized admin session is required to publish articles.');
      return;
    }
    setBusyDeleteId(article.id);
    setAdminError('');
    setAdminNotice('');
    try {
      await saveAdminPost(
        user,
        {
          title: article.title,
          slug: article.slug,
          excerpt: article.excerpt,
          content: article.content,
          featuredImage: article.featuredImage,
          featuredImageAlt: article.featuredImageAlt,
          categorySlug: article.categorySlug,
          categoryName: article.categoryName,
          tagSlugs: article.tags.map((t) => t.slug),
          tagNames: article.tags.map((t) => t.name),
          authorName: article.authorName,
          authorBio: article.authorBio,
          authorPhoto: '',
          status: 'published',
          isTrending: article.isTrendingActive,
          trendingStartedAt: article.trendingStartedAt,
          isBreaking: article.isBreaking,
          isFeatured: article.isFeatured,
          editorsChoice: article.editorsChoice,
          seoTitle: article.seoTitle,
          seoDescription: article.seoDescription,
          scheduledFor: null,
        },
        article,
      );
      const workflowRes = await triggerPublishingSeoWorkflow({
        action: 'scheduled_publish',
        slug: article.slug,
        postId: article.id,
        article: {
          id: article.id,
          title: article.title,
          slug: article.slug,
          excerpt: article.excerpt,
          content: article.content,
          featuredImage: article.featuredImage,
          featuredImageAlt: article.featuredImageAlt,
          categorySlug: article.categorySlug,
          categoryName: article.categoryName,
          tagSlugs: article.tags.map((t) => t.slug),
          tagNames: article.tags.map((t) => t.name),
          authorUid: user.id,
          authorName: article.authorName,
          authorBio: article.authorBio,
          status: 'published',
          isTrending: article.isTrendingActive,
          isBreaking: article.isBreaking,
          isFeatured: article.isFeatured,
          editorsChoice: article.editorsChoice,
          seoTitle: article.seoTitle,
          seoDescription: article.seoDescription,
          readingTimeMinutes: article.readingTimeMinutes,
          viewsCount: article.viewsCount || 0,
          publishedAtMs: Date.now(),
          updatedAt: new Date().toISOString(),
        },
      });
      const gscSynced =
        workflowRes.gscSitemapStatus === 'submitted' ||
        workflowRes.gscSitemapStatus === 'deduped_recent';
      if (gscSynced) {
        setSitemapSyncWarning('');
      } else {
        setSitemapSyncWarning(workflowRes.message);
      }
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice(
        gscSynced
          ? 'Scheduled article published, sitemaps updated, and Search Console notified.'
          : 'Scheduled article published and entered SEO monitoring.',
      );
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to publish scheduled article.',
      );
    } finally {
      setBusyDeleteId(null);
    }
  };

  const handleSyncGoogleSeo = async () => {
    if (seoBusyAction) return;
    setSeoBusyAction('sync');
    setAdminError('');
    try {
      const updated = await syncAdminSeoReports();
      setSeoReport(updated);
      setAdminNotice('Google Search Console and Analytics report synchronized.');
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Failed to synchronize Google Search Console report.',
      );
    } finally {
      setSeoBusyAction('');
    }
  };

  const handleRunHealthCheck = async () => {
    if (seoBusyAction) return;
    setSeoBusyAction('health');
    setAdminError('');
    try {
      const res = await runAdminSeoHealthCheck();
      setSeoReport((prev) =>
        prev
          ? { ...prev, workflow: res.telemetry }
          : prev,
      );
      setAdminNotice(
        res.sitemapHealth.healthy
          ? `Sitemap health check passed (${res.sitemapHealth.mainSitemapUrlCount} URLs, ${res.sitemapHealth.newsSitemapUrlCount} in 48h News Sitemap).`
          : `Sitemap health check detected ${res.sitemapHealth.issues.length} issue(s).`,
      );
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Failed to run sitemap health check.',
      );
    } finally {
      setSeoBusyAction('');
    }
  };

  const handleRetryPendingTasks = async () => {
    if (seoBusyAction) return;
    setSeoBusyAction('retry');
    setAdminError('');
    try {
      const res = await runAdminSeoRetryQueue();
      const freshReport = await fetchAdminSeoReports();
      setSeoReport(freshReport);
      setAdminNotice(res.message);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Failed to process pending SEO retry tasks.',
      );
    } finally {
      setSeoBusyAction('');
    }
  };

  const openNewArticleEditor = () => {
    setEditingArticle(null);
    setEditorOpen(true);
    setTab('posts');
    setMobileNavOpen(false);
    setAdminNotice('');
  };

  const openEditArticleEditor = (art: Article) => {
    setEditingArticle(art);
    setEditorOpen(true);
    setTab('posts');
    setMobileNavOpen(false);
    setAdminNotice('');
  };

  const ADMIN_POSTS_PAGE_SIZE = 25;

  const statusCounts = useMemo(
    () => ({
      all: articles.length,
      published: articles.filter((a) => a.status === 'published').length,
      pending: articles.filter((a) => a.status === 'pending').length,
      draft: articles.filter((a) => a.status === 'draft').length,
      scheduled: articles.filter((a) => a.status === 'scheduled').length,
      rejected: articles.filter((a) => a.status === 'rejected').length,
    }),
    [articles],
  );

  const filteredArticles = useMemo(
    () =>
      articles.filter((a) => {
        const matchesStatus =
          articleFilterStatus === 'all' || a.status === articleFilterStatus;
        const q = articleSearch.trim().toLowerCase();
        const matchesSearch =
          !q ||
          a.title.toLowerCase().includes(q) ||
          (a.category?.name || '').toLowerCase().includes(q) ||
          a.authorName.toLowerCase().includes(q);
        return matchesStatus && matchesSearch;
      }),
    [articles, articleFilterStatus, articleSearch],
  );

  const totalArticlePages = Math.max(
    1,
    Math.ceil(filteredArticles.length / ADMIN_POSTS_PAGE_SIZE),
  );
  const safeArticlePage = Math.min(articlePage, totalArticlePages);
  const paginatedArticles = useMemo(() => {
    const startIdx = (safeArticlePage - 1) * ADMIN_POSTS_PAGE_SIZE;
    return filteredArticles.slice(startIdx, startIdx + ADMIN_POSTS_PAGE_SIZE);
  }, [filteredArticles, safeArticlePage]);


  if (!authReady) {
    return (
      <div className="apple-admin-theme min-h-screen flex items-center justify-center px-4">
        <div className="text-[15px] text-[#6E6E73]">Checking your session...</div>
      </div>
    );
  }

  if (!isAdminAuthenticated && !isAccessDenied) {
    return (
      <div className="apple-admin-theme min-h-screen flex flex-col items-center justify-center px-4 py-10">
        <SeoHead
          seo={buildAdminSeo(
            'Admin Login — Publisher Workspace',
            'Sign in with Google to access the Trend Khabar editorial publishing and analytics administration dashboard.',
          )}
        />
        <div className="w-full max-w-[420px] bg-white border border-[#E5E5EA] rounded-2xl p-8 sm:p-10 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-6">
          <div className="text-center space-y-2 pb-4 border-b border-[#E5E5EA]">
            <Link to="/" className="inline-block mb-2" aria-label="Trend Khabar Home">
              <BrandLogo variant="admin-auth" />
            </Link>
            <h1 className="text-2xl font-semibold text-[#1D1D1F]">
              Admin Login
            </h1>
            <p className="text-sm text-[#6E6E73]">
              Continue with your authorized Google account to access the newsroom dashboard.
            </p>
          </div>

          {!supabaseConfigured && !authError && (
            <div
              role="status"
              className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl px-4 py-3 text-sm text-[#6E6E73] flex items-start gap-2.5"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#86868B]" />
              <span>Google sign-in is temporarily unavailable. Please try again shortly.</span>
            </div>
          )}

          {authError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm text-[#DC2626] flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleGoogleAdminSignIn()}
            disabled={signingIn || !supabaseConfigured}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-3 rounded-xl text-[15px] font-medium bg-white border border-[#D2D2D7] hover:bg-[#F5F5F7] text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
              />
              <path
                fill="#34A853"
                d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
              />
            </svg>
            <span>{signingIn ? 'Connecting to Google...' : 'Continue with Google'}</span>
          </button>

          <p className="text-xs text-center text-[#86868B] leading-relaxed">
            Google sign-in via Supabase Auth is the sole login method. Only authorized editors can access admin tools.
          </p>

          <div className="pt-4 text-center border-t border-[#E5E5EA]">
            <Link to="/" className="text-sm font-medium text-[#0071E3] hover:underline">
              Back to Website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (isAccessDenied && adminUser) {
    return (
      <div className="apple-admin-theme min-h-screen flex items-center justify-center px-4 py-10">
        <SeoHead
          seo={buildAdminSeo(
            'Access Denied — Publisher Workspace',
            'You do not have permission to access the Trend Khabar editorial publishing administration dashboard.',
          )}
        />
        <div className="w-full max-w-[420px] bg-white border border-[#E5E5EA] rounded-2xl p-8 sm:p-10 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-5 text-center">
          <Link to="/" className="inline-block mb-1" aria-label="Trend Khabar Home">
            <BrandLogo variant="compact" />
          </Link>
          <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] flex items-center justify-center mx-auto text-[#DC2626]">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-semibold text-[#1D1D1F]">
            Access Denied
          </h1>
          <p className="text-[15px] text-[#6E6E73] leading-relaxed">
            Your Google account is signed in, but it is not authorized to access the administration dashboard.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/submit-article"
              className="inline-flex items-center min-h-[44px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white"
            >
              Contributor Dashboard
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[44px] px-5 rounded-xl text-[15px] font-medium border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer"
            >
              Sign Out
            </button>
          </div>
          <div className="pt-2">
            <Link to="/" className="text-sm font-medium text-[#0071E3] hover:underline">
              Back to Website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const sessionAuthorName =
    activeSession?.displayName && !isGenericAdminAuthor(activeSession.displayName)
      ? activeSession.displayName
      : DEFAULT_PUBLIC_AUTHOR.name;
  const resolvedProfile: Profile = profile || {
    id: activeSession?.uid || 'admin',
    uid: activeSession?.uid || 'admin',
    email: activeSession?.email || PUBLIC_EDITORIAL_EMAIL,
    fullName: sessionAuthorName,
    photoURL: '',
    role: 'admin',
    title: 'Senior Editor & Publisher',
    bio: DEFAULT_PUBLIC_AUTHOR.bio,
  };

  const pendingCommentCount = comments.filter((c) => c.status === 'pending').length;

  const pendingSubmissionCount = articles.filter((a) => a.status === 'pending').length;

  const sidebarItems: {
    id: AdminTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'posts',
      label: 'Posts / News',
      icon: FileText,
      badge: pendingSubmissionCount > 0 ? pendingSubmissionCount : undefined,
    },
    { id: 'categories', label: 'Categories & Pages', icon: FolderOpen },
    {
      id: 'comments',
      label: 'Comments',
      icon: MessageSquare,
      badge: pendingCommentCount > 0 ? pendingCommentCount : undefined,
    },
    { id: 'ads', label: 'Ads & Sponsors', icon: Megaphone },
    { id: 'analytics', label: 'Analytics & SEO', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const selectTab = (id: AdminTab) => {
    setTab(id);
    setEditorOpen(false);
    setEditingArticle(null);
    setMobileNavOpen(false);
    setAdminNotice('');
  };

  const currentTabTitle =
    tab === 'posts' && editorOpen
      ? editingArticle
        ? 'Edit Article'
        : 'New Article'
      : sidebarItems.find((i) => i.id === tab)?.label || 'Overview';

  return (
    <div className="apple-admin-theme min-h-screen flex flex-col lg:flex-row">
      <SeoHead
        seo={buildAdminSeo(
          `Admin ${currentTabTitle} — Publisher Workspace`,
          'Manage newsroom articles, SEO metadata, categories, sponsors, and readership analytics on Trend Khabar.',
        )}
      />

      {/* Mobile Top Bar */}
      <div className="lg:hidden bg-white border-b border-[#E5E5EA] px-4 py-3 flex items-center justify-between gap-3">
        <Link to="/" aria-label="Trend Khabar Home">
          <BrandLogo variant="compact" />
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>Menu</span>
        </button>
      </div>

      {/* Clean Apple-style Sidebar (Max 5 Tabs) */}
      <aside
        className={`${
          mobileNavOpen ? 'flex' : 'hidden lg:flex'
        } lg:w-[264px] shrink-0 bg-white flex-col border-b lg:border-b-0 lg:border-r border-[#E5E5EA]`}
      >
        <div className="hidden lg:block px-6 py-5 border-b border-[#E5E5EA]">
          <Link to="/" className="block" aria-label="Trend Khabar Home">
            <BrandLogo variant="admin-sidebar" />
          </Link>
          <span className="text-[13px] font-medium text-[#6E6E73] block mt-2">
            Publisher Admin
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1.5" aria-label="Admin Navigation">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-[#0071E3] text-white'
                    : 'text-[#1D1D1F] hover:bg-[#F5F5F7]'
                }`}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    active ? 'text-white' : 'text-[#6E6E73]'
                  }`}
                />
                <span className="truncate flex-1">{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                      active ? 'bg-white/25 text-white' : 'bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E5E5EA] space-y-3">
          {activeSession && (
            <div className="flex items-center gap-3 pb-3 border-b border-[#E5E5EA]">
              <div className="w-9 h-9 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] flex items-center justify-center text-[#0071E3] shrink-0">
                <UserIcon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1D1D1F] truncate">
                  {activeSession.displayName}
                </div>
                <div className="text-[13px] text-[#6E6E73] truncate">
                  {activeSession.email || 'Administrator'}
                </div>
              </div>
            </div>
          )}

          <Link
            to="/"
            className="flex items-center gap-2.5 min-h-[40px] px-2 rounded-lg text-[15px] font-medium text-[#1D1D1F] hover:bg-[#F5F5F7]"
          >
            <Globe className="w-4 h-4 text-[#6E6E73]" />
            <span>View Public Site</span>
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center gap-2.5 min-h-[40px] px-2 rounded-lg text-[15px] font-medium text-[#6E6E73] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer text-left"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white/90 backdrop-blur-md border-b border-[#E5E5EA] px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#1D1D1F]">
              {currentTabTitle}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#15803D]"
              title="Authenticated admin session active"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Admin Active</span>
            </span>

            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadAllAdminData()}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={openNewArticleEditor}
              className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <FilePlus className="w-4 h-4" />
              <span>New Article</span>
            </button>
          </div>
        </header>

        <main className="p-6 lg:p-8 flex-1 space-y-6 max-w-6xl w-full mx-auto">

          {adminError && (
            <div className="flex items-start justify-between gap-3 bg-[#FEF2F2] border border-[#FECACA] rounded-2xl px-5 py-4 text-[15px] text-[#DC2626]">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{adminError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminError('')}
                className="p-1 text-[#DC2626] hover:opacity-75 cursor-pointer"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {adminNotice && (
            <div className="flex items-center justify-between gap-3 bg-[#ECFDF5] border border-[#A7F3D0] rounded-2xl px-5 py-4 text-[15px] font-medium text-[#15803D]">
              <div className="flex items-center gap-2.5">
                <Check className="w-5 h-5 shrink-0" />
                <span>{adminNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminNotice('')}
                className="p-1 text-[#15803D] hover:opacity-75 cursor-pointer"
                aria-label="Dismiss message"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {sitemapSyncWarning && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl px-5 py-4 text-sm text-[#92400E]">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <p className="font-semibold">Sitemap / Google Search Console sync incomplete</p>
                  <p className="text-xs mt-0.5 text-[#92400E]/90">{sitemapSyncWarning}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={retryingSitemapSync}
                  onClick={async () => {
                    setRetryingSitemapSync(true);
                    try {
                      const retryOutcome = await triggerSitemapSyncAndSubmit('manual');
                      if (retryOutcome.ok) {
                        setSitemapSyncWarning('');
                        setAdminNotice('SEO cache refreshed and sitemaps submitted to Google Search Console.');
                      } else {
                        setSitemapSyncWarning(retryOutcome.message);
                      }
                    } finally {
                      setRetryingSitemapSync(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#D97706] text-white text-xs font-semibold hover:bg-[#B45309] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {retryingSitemapSync ? 'Retrying...' : 'Retry Sitemap Sync'}
                </button>
                <button
                  type="button"
                  onClick={() => setSitemapSyncWarning('')}
                  className="p-1 text-[#92400E] hover:opacity-75 cursor-pointer"
                  aria-label="Dismiss sync warning"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  <div className="flex items-center justify-between text-sm font-medium text-[#6E6E73]">
                    <span>Live Visitors</span>
                    <span
                      className={`inline-flex h-2.5 w-2.5 rounded-full ${
                        hasGoogleAdmin && !liveSessionsError
                          ? 'bg-[#16A34A]'
                          : 'bg-[#D2D2D7]'
                      }`}
                    />
                  </div>
                  <div
                    className={`font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight ${
                      !hasGoogleAdmin || liveSessionsError || !liveSessionsLoaded
                        ? 'text-lg'
                        : 'text-[30px]'
                    }`}
                  >
                    {!hasGoogleAdmin || liveSessionsError
                      ? 'Data unavailable'
                      : !liveSessionsLoaded
                        ? 'Loading...'
                        : liveVisitorCount.toLocaleString()}
                  </div>
                  <div className="text-[13px] text-[#6E6E73] mt-1">
                    {!hasGoogleAdmin
                      ? 'Requires database session'
                      : liveSessionsError
                        ? 'Session query failed'
                        : 'Reading right now'}
                  </div>
                </div>

                {[
                  {
                    label: 'Published Posts',
                    value:
                      loadingData && !overview
                        ? 'Loading...'
                        : !overview || !overview.availability.articlesLoaded
                          ? 'Data unavailable'
                          : overview.stats.publishedCount.toLocaleString(),
                    isLargeNumeric: Boolean(overview && overview.availability.articlesLoaded),
                    hint: 'Live on site',
                  },
                  {
                    label: 'Drafts',
                    value:
                      loadingData && !overview
                        ? 'Loading...'
                        : !overview || !overview.availability.privatePostsAvailable || overview.stats.draftCount === null
                          ? 'Data unavailable'
                          : overview.stats.draftCount.toLocaleString(),
                    isLargeNumeric: Boolean(
                      overview &&
                        overview.availability.privatePostsAvailable &&
                        overview.stats.draftCount !== null,
                    ),
                    hint:
                      overview?.availability.privatePostsAvailable &&
                      overview.stats.scheduledCount !== null
                        ? `${overview.stats.scheduledCount.toLocaleString()} scheduled`
                        : 'Requires database session',
                  },
                  {
                    label: 'Trending Now',
                    value:
                      loadingData && !overview
                        ? 'Loading...'
                        : !overview || !overview.availability.articlesLoaded
                          ? 'Data unavailable'
                          : overview.stats.activeTrendingCount.toLocaleString(),
                    isLargeNumeric: Boolean(overview && overview.availability.articlesLoaded),
                    hint: 'Active featured stories',
                  },
                  {
                    label: 'Total Article Views',
                    value:
                      loadingData && !overview
                        ? 'Loading...'
                        : !overview || !overview.availability.articlesLoaded
                          ? 'Data unavailable'
                          : overview.stats.totalArticlesCount > 0 &&
                              overview.stats.articlesWithViewDataCount === 0
                            ? 'No view data recorded'
                            : overview.stats.totalViews.toLocaleString(),
                    isLargeNumeric: Boolean(
                      overview &&
                        overview.availability.articlesLoaded &&
                        !(
                          overview.stats.totalArticlesCount > 0 &&
                          overview.stats.articlesWithViewDataCount === 0
                        ),
                    ),
                    hint:
                      overview?.availability.articlesLoaded
                        ? overview.availability.privatePostsAvailable
                          ? `Across ${overview.stats.totalArticlesCount.toLocaleString()} total articles`
                          : `Published articles only (${overview.stats.publishedCount.toLocaleString()})`
                        : 'Article viewsCount sum',
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="bg-white border border-[#E5E5EA] rounded-2xl p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                  >
                    <div className="text-sm font-medium text-[#6E6E73]">{stat.label}</div>
                    <div
                      className={`font-tabular font-bold text-[#1D1D1F] mt-2 leading-tight ${
                        stat.isLargeNumeric ? 'text-[30px]' : 'text-lg'
                      }`}
                    >
                      {stat.value}
                    </div>
                    <div className="text-[13px] text-[#6E6E73] mt-1">{stat.hint}</div>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-[#E5E5EA] rounded-2xl px-5 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-4 text-sm text-[#6E6E73]">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 font-tabular">
                  <span>
                    Total Articles:{' '}
                    <strong className="text-[#1D1D1F]">
                      {overview?.availability.articlesLoaded
                        ? overview.stats.totalArticlesCount.toLocaleString()
                        : loadingData
                          ? 'Loading...'
                          : 'Data unavailable'}
                    </strong>
                  </span>
                  <span>
                    Scheduled:{' '}
                    <strong className="text-[#1D1D1F]">
                      {overview?.availability.privatePostsAvailable &&
                      overview.stats.scheduledCount !== null
                        ? overview.stats.scheduledCount.toLocaleString()
                        : loadingData && !overview
                          ? 'Loading...'
                          : 'Data unavailable'}
                    </strong>
                  </span>
                  <span>
                    Categories:{' '}
                    <strong className="text-[#1D1D1F]">
                      {loadingData && articles.length === 0 && categories.length === 0
                        ? 'Loading...'
                        : adminError && categories.length === 0
                          ? 'Data unavailable'
                          : categories.length.toLocaleString()}
                    </strong>
                  </span>
                  <span>
                    Subscribers:{' '}
                    <strong className="text-[#1D1D1F]">
                      {overview?.availability.subscribersAvailable &&
                      overview.stats.subscriberCount !== null
                        ? overview.stats.subscriberCount.toLocaleString()
                        : loadingData && !overview
                          ? 'Loading...'
                          : 'Data unavailable'}
                    </strong>
                  </span>
                  <span>
                    Reader Messages:{' '}
                    <strong className="text-[#1D1D1F]">
                      {overview?.availability.inquiriesAvailable &&
                      overview.stats.inquiryCount !== null
                        ? overview.stats.inquiryCount.toLocaleString()
                        : loadingData && !overview
                          ? 'Loading...'
                          : 'Data unavailable'}
                    </strong>
                  </span>
                </div>
                {overview &&
                  overview.availability.articlesLoaded &&
                  overview.stats.articlesWithoutViewDataCount > 0 && (
                    <span className="text-[13px] text-[#B45309]">
                      {overview.stats.articlesWithoutViewDataCount.toLocaleString()} article
                      {overview.stats.articlesWithoutViewDataCount === 1 ? '' : 's'} with missing view field
                    </span>
                  )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-hidden">
                  <div className="px-6 py-4 border-b border-[#E5E5EA] flex items-center justify-between gap-4">
                    <h2 className="text-xl font-semibold text-[#1D1D1F]">
                      Top Articles
                    </h2>
                    <button
                      type="button"
                      onClick={() => selectTab('analytics')}
                      className="text-sm font-medium text-[#0071E3] hover:underline cursor-pointer"
                    >
                      View Analytics →
                    </button>
                  </div>
                  <div className="divide-y divide-[#E5E5EA]">
                    {loadingData && !overview ? (
                      <div className="px-6 py-10 text-center text-[15px] text-[#6E6E73]">
                        Loading published articles...
                      </div>
                    ) : !overview || !overview.availability.articlesLoaded ? (
                      <div className="px-6 py-10 text-center text-[15px] text-[#6E6E73]">
                        Data unavailable. Refresh or check your connection.
                      </div>
                    ) : overview.mostViewed.length === 0 ? (
                      <div className="px-6 py-10 text-center space-y-3">
                        <p className="text-[15px] text-[#6E6E73]">
                          No published articles yet. Write your first story to see live performance here.
                        </p>
                        <button
                          type="button"
                          onClick={openNewArticleEditor}
                          className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer"
                        >
                          <FilePlus className="w-4 h-4" />
                          <span>Write First Article</span>
                        </button>
                      </div>
                    ) : (
                      overview.mostViewed.map((item) => (
                        <div
                          key={item.id}
                          className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-[#F5F5F7]/60 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-[15px] font-medium text-[#1D1D1F] truncate">
                              {item.title}
                            </div>
                            <div className="text-[13px] text-[#6E6E73] mt-0.5">
                              {item.categoryName || 'Uncategorized'} ·{' '}
                              {formatEditorialDate(item.publishedAt)}
                            </div>
                          </div>
                          <div className="text-[15px] font-semibold font-tabular text-[#0071E3] shrink-0">
                            {item.hasViewData
                              ? `${item.viewsCount.toLocaleString()} views`
                              : 'No view data recorded'}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
                  <h2 className="text-xl font-semibold text-[#1D1D1F]">
                    Quick Actions
                  </h2>
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={openNewArticleEditor}
                      className="w-full p-4 rounded-xl border border-[#E5E5EA] hover:border-[#0071E3] hover:bg-[#EFF6FF]/40 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-[15px] font-semibold text-[#1D1D1F]">
                        Write &amp; Publish a Story
                      </div>
                      <div className="text-sm text-[#6E6E73] mt-0.5">
                        Create a news post, set its category, and notify Google automatically.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('posts')}
                      className="w-full p-4 rounded-xl border border-[#E5E5EA] hover:border-[#0071E3] hover:bg-[#EFF6FF]/40 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-[15px] font-semibold text-[#1D1D1F]">
                        Manage All Posts
                      </div>
                      <div className="text-sm text-[#6E6E73] mt-0.5">
                        Edit drafts and update headlines; sitemap feeds support search crawling.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('analytics')}
                      className="w-full p-4 rounded-xl border border-[#E5E5EA] hover:border-[#0071E3] hover:bg-[#EFF6FF]/40 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-[15px] font-semibold text-[#1D1D1F]">
                        Article Views &amp; Analytics
                      </div>
                      <div className="text-sm text-[#6E6E73] mt-0.5">
                        View total published articles and individual view counts.
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('settings')}
                      className="w-full p-4 rounded-xl border border-[#E5E5EA] hover:border-[#0071E3] hover:bg-[#EFF6FF]/40 text-left transition-colors cursor-pointer"
                    >
                      <div className="text-[15px] font-semibold text-[#1D1D1F]">
                        Site Title &amp; Settings
                      </div>
                      <div className="text-sm text-[#6E6E73] mt-0.5">
                        Update website title, tagline, contact email, and footer details.
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: POSTS / NEWS (List OR Editor) */}
          {tab === 'posts' &&
            (editorOpen ? (
              <ArticleEditor
                key={editingArticle ? editingArticle.id : 'new'}
                initialArticle={editingArticle}
                allArticles={articles}
                categories={categories}
                tags={tags}
                defaultAuthorName={resolvedProfile.fullName}
                defaultAuthorBio={resolvedProfile.bio}
                defaultAuthorPhoto=""
                seoReport={seoReport}
                onSaved={async (notice, syncOutcome?: SitemapSyncOutcome | null) => {
                  await loadAllAdminData();
                  await onRefreshBootstrap();
                  setEditingArticle(null);
                  setEditorOpen(false);
                  if (syncOutcome) {
                    setSitemapSyncWarning(syncOutcome.ok ? '' : syncOutcome.message);
                  } else {
                    setSitemapSyncWarning('');
                  }
                  setAdminNotice(notice || 'Article saved.');
                }}
                onCancel={() => {
                  setEditingArticle(null);
                  setEditorOpen(false);
                }}
              />
            ) : (
              <div className="space-y-5">
                <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="inline-flex flex-wrap items-center gap-1 bg-[#F5F5F7] p-1 rounded-xl">
                    {(
                      [
                        {
                          id: 'all',
                          label: `All (${statusCounts.all.toLocaleString()})`,
                        },
                        {
                          id: 'pending',
                          label: `Pending Review (${hasGoogleAdmin ? statusCounts.pending.toLocaleString() : '—'})`,
                        },
                        {
                          id: 'published',
                          label: `Published (${statusCounts.published.toLocaleString()})`,
                        },
                        {
                          id: 'draft',
                          label: `Drafts (${hasGoogleAdmin ? statusCounts.draft.toLocaleString() : '—'})`,
                        },
                        {
                          id: 'scheduled',
                          label: `Scheduled (${hasGoogleAdmin ? statusCounts.scheduled.toLocaleString() : '—'})`,
                        },
                        {
                          id: 'rejected',
                          label: `Rejected (${hasGoogleAdmin ? statusCounts.rejected.toLocaleString() : '—'})`,
                        },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setArticleFilterStatus(st.id);
                          setArticlePage(1);
                        }}
                        className={`min-h-[38px] px-4 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                          articleFilterStatus === st.id
                            ? 'bg-white text-[#1D1D1F] shadow-xs'
                            : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="search"
                    value={articleSearch}
                    onChange={(e) => {
                      setArticleSearch(e.target.value);
                      setArticlePage(1);
                    }}
                    placeholder="Search articles by title, category, or author..."
                    className="min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-4 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] w-full md:w-80 focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
                  />
                </div>

                <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-x-auto">
                  <div className="px-5 py-3 border-b border-[#E5E5EA] flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#6E6E73] font-tabular">
                    <span>
                      {filteredArticles.length === 0
                        ? `Showing 0 of ${articles.length.toLocaleString()} loaded articles`
                        : `Showing ${((safeArticlePage - 1) * ADMIN_POSTS_PAGE_SIZE + 1).toLocaleString()}–${Math.min(
                            safeArticlePage * ADMIN_POSTS_PAGE_SIZE,
                            filteredArticles.length,
                          ).toLocaleString()} of ${filteredArticles.length.toLocaleString()} matching articles (${articles.length.toLocaleString()} total in database)`}
                    </span>
                  </div>
                  <table className="w-full text-left">
                    <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
                      <tr>
                        <th className="py-3.5 px-5">Article</th>
                        <th className="py-3.5 px-4">Category</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4">Google Indexing</th>
                        <th className="py-3.5 px-4 text-right">Search Clicks</th>
                        <th className="py-3.5 px-4 text-right">Article Views</th>
                        <th className="py-3.5 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
                      {loadingData && articles.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-[#6E6E73]">
                            Loading articles...
                          </td>
                        </tr>
                      ) : !overview && adminError ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-[#6E6E73]">
                            Data unavailable. Unable to load articles from the database.
                          </td>
                        </tr>
                      ) : filteredArticles.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center space-y-3">
                            <div className="text-[15px] text-[#6E6E73]">
                              {!hasGoogleAdmin &&
                              (articleFilterStatus === 'draft' ||
                                articleFilterStatus === 'scheduled')
                                ? 'Data unavailable — Draft and scheduled articles require signing in with an authorized admin account.'
                                : 'No matching articles found.'}
                            </div>
                            <button
                              type="button"
                              onClick={openNewArticleEditor}
                              className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer"
                            >
                              <FilePlus className="w-4 h-4" />
                              <span>Create New Article</span>
                            </button>
                          </td>
                        </tr>
                      ) : (
                        paginatedArticles.map((art) => {
                          const inspection = seoReport?.indexing?.items?.find(
                            (i) => i.slug === art.slug || i.url.endsWith(`/${art.slug}`)
                          );
                          const searchPage = seoReport?.search?.topPages?.find((p) =>
                            p.page.includes(art.slug)
                          );
                           const statusKind = inspection?.status || (art.status === 'published' ? 'pending' : null);

                           return (
                          <tr
                            key={art.id}
                            className="hover:bg-[#F5F5F7]/60 transition-colors"
                          >
                            <td className="py-4 px-5 max-w-md">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="font-medium text-[#1D1D1F] truncate">
                                  {art.title}
                                </div>
                                {art.isUserSubmission && (
                                  <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                                    User Submission
                                  </span>
                                )}
                              </div>
                              <div className="text-[13px] text-[#6E6E73] mt-0.5">
                                {formatEditorialDate(art.submittedAt || art.publishedAt || art.createdAt)} ·{' '}
                                {art.authorName}
                                {art.isTrendingActive ? ' · Trending' : ''}
                              </div>
                              {art.status === 'rejected' && art.rejectionReason && (
                                <div className="text-[12px] text-[#B91C1C] mt-1 truncate" title={art.rejectionReason}>
                                  Reason: {art.rejectionReason}
                                </div>
                              )}
                            </td>
                            <td className="py-4 px-4 text-[#1D1D1F] whitespace-nowrap">
                              {art.category?.name || 'Uncategorized'}
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 text-sm font-medium capitalize ${
                                  art.status === 'published'
                                    ? 'text-[#15803D]'
                                    : art.status === 'pending' || art.status === 'scheduled'
                                      ? 'text-[#B45309]'
                                      : art.status === 'rejected'
                                        ? 'text-[#B91C1C]'
                                        : 'text-[#6E6E73]'
                                }`}
                              >
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    art.status === 'published'
                                      ? 'bg-[#16A34A]'
                                      : art.status === 'pending' || art.status === 'scheduled'
                                        ? 'bg-[#D97706]'
                                        : art.status === 'rejected'
                                          ? 'bg-[#DC2626]'
                                          : 'bg-[#86868B]'
                                  }`}
                                />
                                {art.status === 'pending' ? 'Pending Review' : art.status}
                              </span>
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap">
                              {art.status !== 'published' ? (
                                <span className="text-xs text-[#86868B]">—</span>
                              ) : statusKind === 'indexed' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#ECFDF5] text-[#15803D] border border-[#A7F3D0]">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                                  Indexed
                                </span>
                              ) : statusKind === 'crawled-not-indexed' ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]"
                                  title={inspection?.issueSummary}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                                  Crawled
                                </span>
                              ) : statusKind === 'discovered-not-indexed' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB]" />
                                  Discovered
                                </span>
                              ) : statusKind === 'errors' ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA]"
                                  title={inspection?.issueSummary}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626]" />
                                  Error
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F4F4F5] text-[#52525B] border border-[#E4E4E7]">
                                  Pending
                                </span>
                              )}
                            </td>
                            <td className="py-4 px-4 text-right font-tabular text-[#1D1D1F] whitespace-nowrap">
                              {searchPage ? (
                                <span className="text-sm font-medium text-[#1D1D1F]">
                                  {searchPage.clicks.toLocaleString()}
                                </span>
                              ) : (
                                <span className="text-xs text-[#86868B]">—</span>
                              )}
                            </td>
                            <td className="py-4 px-4 text-right font-tabular text-[#1D1D1F] whitespace-nowrap">
                              {art.hasViewData ? (
                                art.viewsCount.toLocaleString()
                              ) : (
                                <span className="text-sm text-[#6E6E73]">
                                  No view data recorded
                                </span>
                              )}
                            </td>
                            <td className="py-4 px-5 text-right whitespace-nowrap">
                              {confirmDeleteArticleId === art.id ? (
                                <span className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busyDeleteId === art.id}
                                    onClick={() => void handleDeleteArticle(art.id)}
                                    className="min-h-[36px] px-3 rounded-lg text-sm font-medium bg-[#DC2626] text-white cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteArticleId(null)}
                                    className="min-h-[36px] px-3 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <div className="inline-flex items-center gap-2">
                                  {(art.status === 'pending' || (art.status === 'rejected' && art.isUserSubmission)) && (
                                    <button
                                      type="button"
                                      disabled={busyReviewId === art.id}
                                      onClick={() => void handleApproveSubmission(art)}
                                      className="min-h-[36px] px-3 rounded-lg text-sm font-medium bg-[#15803D] hover:bg-[#166534] text-white cursor-pointer disabled:opacity-50"
                                    >
                                      {busyReviewId === art.id ? 'Publishing...' : 'Approve & Publish'}
                                    </button>
                                  )}
                                  {art.status === 'pending' && (
                                    <button
                                      type="button"
                                      disabled={busyReviewId === art.id}
                                      onClick={() => {
                                        setRejectTargetArticle(art);
                                        setRejectionReasonDraft('');
                                      }}
                                      className="min-h-[36px] px-3 rounded-lg text-sm font-medium border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] cursor-pointer disabled:opacity-50"
                                    >
                                      Reject
                                    </button>
                                  )}
                                  {art.status === 'scheduled' && (
                                    <button
                                      type="button"
                                      disabled={busyDeleteId === art.id}
                                      onClick={() => void handlePublishScheduled(art)}
                                      className="min-h-[36px] px-3.5 rounded-lg text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
                                    >
                                      Publish
                                    </button>
                                  )}
                                  {art.status === 'published' && (
                                    <>
                                      <Link
                                        to={`/post/${art.slug}`}
                                        className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#0071E3] hover:bg-white"
                                        ariaLabel="View published article"
                                      >
                                        <ExternalLink className="w-4 h-4" />
                                      </Link>
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditArticleEditor(art)}
                                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-white cursor-pointer"
                                    aria-label="Edit article"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteArticleId(art.id)}
                                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                                    aria-label="Delete article"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      }))}
                    </tbody>
                  </table>
                  {filteredArticles.length > ADMIN_POSTS_PAGE_SIZE && (
                    <div className="px-5 py-3.5 border-t border-[#E5E5EA] flex items-center justify-between gap-4">
                      <span className="text-sm text-[#6E6E73] font-tabular">
                        Page {safeArticlePage} of {totalArticlePages}
                      </span>
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeArticlePage <= 1}
                          onClick={() => setArticlePage((p) => Math.max(1, p - 1))}
                          className="min-h-[36px] px-3.5 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={safeArticlePage >= totalArticlePages}
                          onClick={() =>
                            setArticlePage((p) => Math.min(totalArticlePages, p + 1))
                          }
                          className="min-h-[36px] px-3.5 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}

          {/* TAB 3: CATEGORIES & PAGES */}
          {tab === 'categories' && (
            <div className="space-y-8">
              <CategoriesManager
                categories={categories}
                onRefresh={async () => {
                  await loadAllAdminData();
                  await onRefreshBootstrap();
                }}
              />

              {/* Core Trust & Editorial Pages */}
              <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#E5E5EA]">
                  <div>
                    <h2 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-[#0071E3]" />
                      <span>Core Trust &amp; Editorial Pages</span>
                    </h2>
                    <p className="text-sm text-[#6E6E73] mt-1">
                      Live public pages linked in your footer so readers and search engines trust your publication.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {CORE_TRUST_PAGES.map((page) => (
                    <div
                      key={page.path}
                      className="border border-[#E5E5EA] rounded-xl p-4 flex flex-col justify-between gap-3 bg-[#F5F5F7]/40"
                    >
                      <div>
                        <div className="text-[15px] font-semibold text-[#1D1D1F]">
                          {page.title}
                        </div>
                        <p className="text-sm text-[#6E6E73] mt-1 leading-relaxed">
                          {page.description}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[#E5E5EA]">
                        <span className="text-[13px] font-tabular text-[#6E6E73]">
                          {page.path}
                        </span>
                        <Link
                          to={page.path}
                          className="inline-flex items-center gap-1 text-sm font-medium text-[#0071E3] hover:underline"
                        >
                          <span>Open Page</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Reader Inquiries (shown cleanly if readers submit the Contact form) */}
              {inquiries.length > 0 && (
                <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
                    <h2 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
                      <Users className="w-5 h-5 text-[#0071E3]" />
                      <span>Reader Messages ({inquiries.length})</span>
                    </h2>
                  </div>
                  <div className="space-y-3">
                    {inquiries.map((inq) => (
                      <div
                        key={inq.id}
                        className="border border-[#E5E5EA] rounded-xl p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="text-[15px] font-semibold text-[#1D1D1F]">
                              {inq.subject}
                            </div>
                            <div className="text-[13px] text-[#6E6E73]">
                              From {inq.senderName} ({inq.senderEmail}) ·{' '}
                              {formatEditorialDate(inq.createdAt)}
                            </div>
                          </div>
                          {confirmDeleteInquiryId === inq.id ? (
                            <span className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyDeleteId === inq.id}
                                onClick={() => void handleDeleteInquiry(inq.id)}
                                className="min-h-[36px] px-3 rounded-lg text-sm font-medium bg-[#DC2626] text-white cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteInquiryId(null)}
                                className="min-h-[36px] px-3 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteInquiryId(inq.id)}
                              className="p-2 rounded-lg text-[#6E6E73] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                              aria-label="Delete message"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <p className="text-[15px] text-[#1D1D1F] whitespace-pre-wrap pt-2 border-t border-[#E5E5EA]">
                          {inq.message}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB: COMMENTS MODERATION */}
          {tab === 'comments' && (
            <CommentsModerationView
              comments={comments}
              hasGoogleAdmin={hasGoogleAdmin}
              loadError={commentsError}
              onRefresh={loadAllAdminData}
            />
          )}

          {/* TAB: ADS & SPONSORS */}
          {tab === 'ads' && (
            <SponsorsManager
              hasGoogleAdmin={hasGoogleAdmin}
            />
          )}

          {/* TAB 4: ANALYTICS & SEO */}
          {tab === 'analytics' && (
            <AnalyticsView
              articles={articles}
              seoReport={seoReport}
              onSyncGoogleSeo={handleSyncGoogleSeo}
              onRunHealthCheck={handleRunHealthCheck}
              onRetryPendingTasks={handleRetryPendingTasks}
              seoBusyAction={seoBusyAction}
            />
          )}

          {/* TAB 5: SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-6 max-w-3xl">
              <SettingsPanel
                mode="website"
                onRefreshBootstrap={onRefreshBootstrap}
                hasGoogleAdmin={hasGoogleAdmin}
              />

              <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#1D1D1F] flex items-center gap-2">
                    <Megaphone className="w-5 h-5 text-[#0071E3]" />
                    <span>Advertising &amp; Sponsor Banners</span>
                  </h3>
                  <p className="text-sm text-[#6E6E73] mt-1">
                    Upload banners, set clickable redirect URLs, and schedule campaign durations in
                    the dedicated Ads &amp; Sponsors section.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab('ads')}
                  className="min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer shrink-0"
                >
                  Open Ads &amp; Sponsors
                </button>
              </div>

              <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-12 h-12 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] flex items-center justify-center text-[#0071E3]">
                      <UserIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-xl font-semibold text-[#1D1D1F]">
                        {resolvedProfile.fullName}
                      </h3>
                      <p className="text-sm text-[#6E6E73]">
                        Active session:{' '}
                        <span className="font-medium text-[#1D1D1F]">
                          Verified Admin
                        </span>
                      </p>
                      <p className="text-xs font-medium text-[#15803D] mt-1 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Supabase Google Authentication active</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl text-[15px] font-medium border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {rejectTargetArticle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-submission-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-xl space-y-4">
            <div className="space-y-1">
              <h2 id="reject-submission-title" className="text-lg font-semibold text-[#1D1D1F]">
                Reject Submission
              </h2>
              <p className="text-sm text-[#6E6E73]">
                Optionally share brief feedback for the author on{' '}
                <span className="font-medium text-[#1D1D1F]">&ldquo;{rejectTargetArticle.title}&rdquo;</span>.
              </p>
            </div>
            <div>
              <label htmlFor="rejection-reason-input" className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Feedback reason (optional)
              </label>
              <textarea
                id="rejection-reason-input"
                rows={3}
                maxLength={500}
                value={rejectionReasonDraft}
                onChange={(e) => setRejectionReasonDraft(e.target.value)}
                placeholder="e.g., Needs more original sourcing or factual verification."
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTargetArticle(null);
                  setRejectionReasonDraft('');
                }}
                disabled={busyReviewId === rejectTargetArticle.id}
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRejectSubmission()}
                disabled={busyReviewId === rejectTargetArticle.id}
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#DC2626] hover:bg-[#B91C1C] text-white cursor-pointer disabled:opacity-50"
              >
                {busyReviewId === rejectTargetArticle.id ? 'Rejecting...' : 'Reject Submission'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
