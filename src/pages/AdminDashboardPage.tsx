import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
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
import type { User } from 'firebase/auth';
import { formatEditorialDate } from '../components/ArticleCard.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { ArticleEditor } from '../components/admin/ArticleEditor.tsx';
import { AnalyticsView } from '../components/admin/AnalyticsView.tsx';
import { CommentsModerationView } from '../components/admin/CommentsModerationView.tsx';
import { SponsorsManager } from '../components/admin/SponsorsManager.tsx';
import {
  CategoriesManager,
  SettingsPanel,
} from '../components/admin/TaxonomyAndNavViews.tsx';
import {
  fetchAdminAuthStatus,
  fetchSecretAuthSession,
  getAdminDashboardLoggedOutFlag,
  loginWithSecretCredentials,
  logoutSecretSession,
  resolveAdminSessionState,
  setAdminDashboardLoggedOutFlag,
  setupPreviewAdminCredentials,
  type AdminAuthStatus,
  type SecretAuthUser,
  type UnifiedAdminSession,
} from '../lib/adminAuth.ts';
import {
  googleFirebaseSignIn,
  initWorkspaceAuth,
  isAuthorizedAdminUser,
  PUBLIC_EDITORIAL_EMAIL,
  toGoogleSessionUser,
  workspaceLogOut,
} from '../lib/firebase.ts';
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
  setSecretAdminSessionActive,
  subscribeLiveSessions,
} from '../lib/newsStore.ts';
import { invalidateSeoCache } from '../lib/indexingClient.ts';
import { Link } from '../lib/router.tsx';
import type {
  ActiveSessionRecord,
  AdminOverviewData,
  Article,
  ArticleComment,
  Category,
  ContactInquiry,
  Profile,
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
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [secretReady, setSecretReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [secretUser, setSecretUser] = useState<SecretAuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus>({
    envConfigured: false,
    needsSetup: false,
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [setupMode, setSetupMode] = useState(false);
  const [credentialSigningIn, setCredentialSigningIn] = useState(false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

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
  const [liveSessionsRaw, setLiveSessionsRaw] = useState<ActiveSessionRecord[]>([]);
  const [liveSessionsLoaded, setLiveSessionsLoaded] = useState(false);
  const [liveSessionsError, setLiveSessionsError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loadingData, setLoadingData] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminNotice, setAdminNotice] = useState('');
  const [confirmDeleteArticleId, setConfirmDeleteArticleId] = useState<string | null>(null);
  const [confirmDeleteInquiryId, setConfirmDeleteInquiryId] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);

  const [articleFilterStatus, setArticleFilterStatus] = useState('all');
  const [articleSearch, setArticleSearch] = useState('');
  const [articlePage, setArticlePage] = useState(1);

  const [dashboardLoggedOut, setDashboardLoggedOut] = useState(() =>
    getAdminDashboardLoggedOutFlag(),
  );

  const authReady = firebaseReady && secretReady;
  const hasGoogleAdmin = Boolean(firebaseUser && isAuthorizedAdminUser(firebaseUser));
  const hasSecretAdmin = Boolean(secretUser);
  const { isAdminAuthenticated, isUnauthorizedGoogleBlocked } = resolveAdminSessionState({
    hasAuthorizedGoogleAdmin: hasGoogleAdmin,
    hasFirebaseUser: Boolean(firebaseUser),
    hasSecretAdmin,
    dashboardLoggedOut,
  });

  const activeSession: UnifiedAdminSession | null =
    hasGoogleAdmin && firebaseUser
      ? (() => {
          const g = toGoogleSessionUser(firebaseUser);
          return {
            uid: g.uid,
            displayName: g.displayName,
            email: PUBLIC_EDITORIAL_EMAIL,
            photoURL: g.photoURL,
            provider: 'google',
            firebaseUser,
          };
        })()
      : secretUser
        ? {
            uid: secretUser.uid,
            displayName: secretUser.displayName,
            email: secretUser.email,
            username: secretUser.username,
            photoURL: secretUser.photoURL,
            provider: 'secret-env',
            firebaseUser: null,
          }
        : null;

  useEffect(() => {
    setSecretAdminSessionActive(hasSecretAdmin);
  }, [hasSecretAdmin]);

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (user) => {
        if (isAuthorizedAdminUser(user)) {
          setFirebaseUser(user);
        } else {
          setFirebaseUser(null);
          setAuthError('This Google account is not authorized to access the Admin Panel.');
          void workspaceLogOut().catch(() => undefined);
        }
        setFirebaseReady(true);
      },
      () => {
        setFirebaseUser(null);
        setFirebaseReady(true);
      },
      (errMessage) => {
        setAuthError(errMessage);
      },
    );

    let active = true;
    void Promise.all([fetchAdminAuthStatus(), fetchSecretAuthSession()])
      .then(([status, sessionUser]) => {
        if (!active) return;
        setAuthStatus(status);
        setSecretAdminSessionActive(Boolean(sessionUser));
        setSecretUser(sessionUser);
      })
      .catch(() => {
        if (!active) return;
        setSecretAdminSessionActive(false);
        setSecretUser(null);
      })
      .finally(() => {
        if (active) setSecretReady(true);
      });

    return () => {
      active = false;
      unsub();
    };
  }, []);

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
    try {
      const arts = await getAdminArticles();
      const [ov, cats, tgs, inqs, cmts] = await Promise.all([
        getAdminOverview(arts),
        getAdminCategories(),
        getPublicTags(),
        getAdminContactInquiries(),
        getAdminComments().catch(() => [] as ArticleComment[]),
      ]);
      setOverview(ov);
      setArticles(arts);
      setCategories(cats);
      setTags(tgs);
      setInquiries(inqs);
      setComments(cmts);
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

  useEffect(() => {
    let active = true;
    if (!isAdminAuthenticated || !activeSession) {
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
  }, [
    isAdminAuthenticated,
    hasGoogleAdmin,
    firebaseUser,
    activeSession?.uid,
    activeSession?.provider,
    activeSession?.displayName,
    activeSession?.photoURL,
    loadAllAdminData,
    onRefreshBootstrap,
  ]);

  const handleGoogleSignIn = async (options?: { forceSelectAccount?: boolean }) => {
    setSigningIn(true);
    setAuthError('');
    if (isAdminAuthenticated) setAdminError('');
    try {
      const res = await googleFirebaseSignIn(options);
      if (res?.user && !isAuthorizedAdminUser(res.user)) {
        const msg = 'This Google account is not authorized to access the Admin Panel.';
        setAuthError(msg);
        if (isAdminAuthenticated) setAdminError(msg);
        await workspaceLogOut().catch(() => undefined);
        setFirebaseUser(null);
      } else if (res?.user) {
        setAdminDashboardLoggedOutFlag(false);
        setDashboardLoggedOut(false);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Sign-In failed or was cancelled.';
      setAuthError(msg);
      if (isAdminAuthenticated) setAdminError(msg);
    } finally {
      setSigningIn(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setSigningIn(true);
    setAuthError('');
    setAdminError('');
    try {
      await workspaceLogOut();
      setFirebaseUser(null);
      if (!hasSecretAdmin) {
        setAdminDashboardLoggedOutFlag(true);
        setDashboardLoggedOut(true);
      }
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to disconnect Google account.',
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleCredentialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setAuthError('Please enter both username and password.');
      return;
    }

    setCredentialSigningIn(true);
    setAuthError('');
    try {
      const user = setupMode
        ? await setupPreviewAdminCredentials(cleanUser, password)
        : await loginWithSecretCredentials(cleanUser, password);
      setAdminDashboardLoggedOutFlag(false);
      setDashboardLoggedOut(false);
      setSecretAdminSessionActive(true);
      setSecretUser(user);
      setPassword('');
      setSetupMode(false);
      const nextStatus = await fetchAdminAuthStatus().catch(() => authStatus);
      setAuthStatus(nextStatus);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Incorrect username or password.',
      );
    } finally {
      setCredentialSigningIn(false);
    }
  };

  const handleLogout = async () => {
    setAdminDashboardLoggedOutFlag(true);
    setDashboardLoggedOut(true);
    setSecretAdminSessionActive(false);
    setSecretUser(null);
    setProfile(null);
    setOverview(null);
    setArticles([]);
    setInquiries([]);
    setComments([]);
    setEditorOpen(false);
    setEditingArticle(null);
    setAuthError('');
    setAdminError('');
    setAdminNotice('');
    await logoutSecretSession();
    // Preserve valid authorized Google Firebase Auth session across username/password logouts,
    // only clearing Firebase Auth if the cached Google account is unauthorized.
    if (firebaseUser && !isAuthorizedAdminUser(firebaseUser)) {
      await workspaceLogOut().catch(() => undefined);
      setFirebaseUser(null);
    }
    const nextStatus = await fetchAdminAuthStatus().catch(() => authStatus);
    setAuthStatus(nextStatus);
  };

  const handleDeleteArticle = async (id: string) => {
    setBusyDeleteId(id);
    setAdminError('');
    setAdminNotice('');
    try {
      await deleteAdminPost(id);
      setConfirmDeleteArticleId(null);
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice('Article deleted.');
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

  const handlePublishScheduled = async (article: Article) => {
    if (!firebaseUser) {
      setAdminError('Please connect your Google account to publish articles.');
      return;
    }
    setBusyDeleteId(article.id);
    setAdminError('');
    setAdminNotice('');
    try {
      await saveAdminPost(
        firebaseUser,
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
      await invalidateSeoCache();
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice('Article Published. Search engines can discover it through the XML sitemap.');
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to publish scheduled article.',
      );
    } finally {
      setBusyDeleteId(null);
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
      draft: articles.filter((a) => a.status === 'draft').length,
      scheduled: articles.filter((a) => a.status === 'scheduled').length,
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

  if (!isAdminAuthenticated && !isUnauthorizedGoogleBlocked) {
    return (
      <div className="apple-admin-theme min-h-screen flex flex-col items-center justify-center px-4 py-10">
        <SeoHead
          title="Admin Sign In — Trend Khabar"
          description="Sign in to manage articles, categories, and settings for Trend Khabar."
          canonicalPath="/admin"
        />
        <div className="w-full max-w-[440px] bg-white border border-[#E5E5EA] rounded-2xl p-8 sm:p-10 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-6">
          <div className="text-center space-y-2 pb-5 border-b border-[#E5E5EA]">
            <Link to="/" className="inline-block mb-2" aria-label="Trend Khabar Home">
              <BrandLogo variant="admin-auth" />
            </Link>
            <h1 className="text-2xl font-semibold text-[#1D1D1F]">
              Admin Sign In
            </h1>
            <p className="text-sm text-[#6E6E73] leading-relaxed">
              Sign in with your admin username and password or continue with Google.
            </p>
          </div>

          {authError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm text-[#DC2626] flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          {secretReady && !authStatus.envConfigured && !authStatus.needsSetup && !setupMode && (
            <div className="bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-4 py-3 text-sm text-[#9A3412]">
              <p className="font-semibold mb-1">Production login is not configured.</p>
              <p>
                Add <code>ADMIN_USERNAME</code>, <code>ADMIN_PASSWORD</code>, and{' '}
                <code>SESSION_SECRET</code> under Cloudflare Pages → Trend Khabar → Settings →
                Variables and Secrets → Production. Google AI Studio Secrets do not automatically
                transfer to Cloudflare Pages. Save the variables and create a new Production deployment.
              </p>
            </div>
          )}

          <form onSubmit={handleCredentialSubmit} className="space-y-4">
            {setupMode && (
              <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl px-4 py-3 text-sm text-[#6E6E73]">
                Set up preview admin login (at least 2-character username and 6-character password).
              </div>
            )}
            <div>
              <label
                htmlFor="admin-username"
                className="block text-sm font-medium text-[#1D1D1F] mb-1.5"
              >
                Username
              </label>
              <input
                id="admin-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (authError) setAuthError('');
                }}
                placeholder="Enter username"
                className="w-full min-h-[44px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password"
                className="block text-sm font-medium text-[#1D1D1F] mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={setupMode ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (authError) setAuthError('');
                  }}
                  placeholder="Enter your password"
                  className="w-full min-h-[44px] rounded-xl border border-[#D2D2D7] bg-white pl-3.5 pr-11 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] transition-colors cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={credentialSigningIn || signingIn}
              className="w-full min-h-[44px] rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              {credentialSigningIn
                ? 'Signing in...'
                : setupMode
                  ? 'Save & Sign In'
                  : 'Sign In'}
            </button>

            {!authStatus.envConfigured && authStatus.needsSetup && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSetupMode((prev) => !prev);
                    setAuthError('');
                  }}
                  className="text-sm font-medium text-[#0071E3] hover:underline cursor-pointer"
                >
                  {setupMode ? 'Back to sign in' : 'Set up preview login'}
                </button>
              </div>
            )}

            {!setupMode && authError && (
              <p className="text-xs text-[#6E6E73] text-center leading-relaxed">
                Admin credentials are managed via <code>ADMIN_USERNAME</code> and{' '}
                <code>ADMIN_PASSWORD</code> in server secrets (AI Studio Secrets for preview,
                Cloudflare Pages Settings for production). You can also sign in with an authorized
                Google account below.
              </p>
            )}
          </form>

          <div className="flex items-center gap-3">
            <div className="flex-1 border-t border-[#E5E5EA]" />
            <span className="text-sm text-[#6E6E73]">or</span>
            <div className="flex-1 border-t border-[#E5E5EA]" />
          </div>

          <div className="flex flex-col items-center gap-2.5">
            <GoogleSignInButton
              label={
                signingIn
                  ? 'Signing in...'
                  : hasGoogleAdmin
                    ? 'Continue with Connected Google'
                    : 'Continue with Google'
              }
              disabled={signingIn || credentialSigningIn}
              onClick={() => void handleGoogleSignIn()}
            />
            {hasGoogleAdmin && (
              <div className="text-center space-y-1">
                <p className="text-xs font-medium text-[#15803D] inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Authorized Google account connected</span>
                </p>
                <div>
                  <button
                    type="button"
                    disabled={signingIn}
                    onClick={() => void handleDisconnectGoogle()}
                    className="text-xs text-[#6E6E73] hover:text-[#DC2626] underline cursor-pointer"
                  >
                    Disconnect or switch Google account
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 text-center border-t border-[#E5E5EA]">
            <Link to="/" className="text-sm font-medium text-[#0071E3] hover:underline">
              Back to Website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (isUnauthorizedGoogleBlocked && firebaseUser) {
    return (
      <div className="apple-admin-theme min-h-screen flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[440px] bg-white border border-[#E5E5EA] rounded-2xl p-8 sm:p-10 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-5 text-center">
          <Link to="/" className="inline-block mb-1" aria-label="Trend Khabar Home">
            <BrandLogo variant="compact" />
          </Link>
          <div className="w-12 h-12 rounded-2xl bg-[#F5F5F7] flex items-center justify-center mx-auto text-[#0071E3]">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-semibold text-[#1D1D1F]">
            Access Restricted
          </h1>
          <p className="text-[15px] text-[#6E6E73] leading-relaxed">
            This Google account is not authorized to access the Admin Panel.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[44px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer"
            >
              Sign Out
            </button>
            <Link
              to="/"
              className="inline-flex items-center min-h-[44px] px-5 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7]"
            >
              Back to Website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const resolvedProfile: Profile = profile || {
    id: activeSession?.uid || 'secret-admin',
    uid: activeSession?.uid || 'secret-admin',
    email: activeSession?.email || PUBLIC_EDITORIAL_EMAIL,
    fullName: activeSession?.displayName || 'Managing Editor',
    photoURL: activeSession?.photoURL || null,
    role: 'admin',
    title: 'Editor & Publisher',
    bio: 'Editorial publisher at Trend Khabar.',
  };

  const pendingCommentCount = comments.filter((c) => c.status === 'pending').length;

  const sidebarItems: {
    id: AdminTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'posts', label: 'Posts / News', icon: FileText },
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
        title="Admin — Trend Khabar"
        description="Newsroom publishing dashboard."
        canonicalPath="/admin"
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
              {activeSession.photoURL ? (
                <img
                  src={activeSession.photoURL}
                  alt={activeSession.displayName}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover border border-[#E5E5EA] shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] flex items-center justify-center text-[#0071E3] shrink-0">
                  <UserIcon className="w-4 h-4" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#1D1D1F] truncate">
                  {activeSession.displayName}
                </div>
                <div className="text-[13px] text-[#6E6E73] truncate">
                  {activeSession.provider === 'google'
                    ? 'Google account'
                    : `@${activeSession.username || activeSession.displayName}`}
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
            {hasGoogleAdmin ? (
              <span
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium bg-[#ECFDF5] border border-[#A7F3D0] text-[#15803D]"
                title="Authorized Google account connected"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Google Connected</span>
              </span>
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex items-center min-h-[42px] px-4 rounded-xl text-sm font-medium bg-[#EFF6FF] text-[#0071E3] hover:bg-[#DBEAFE] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {signingIn ? 'Connecting...' : 'Connect Google'}
              </button>
            )}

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
          {hasSecretAdmin && !hasGoogleAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-[#E5E5EA] rounded-2xl px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="text-[15px] text-[#1D1D1F]">
                Signed in with Admin Credentials. Connect your Google publisher account once to persist Cloud Firestore publishing and SEO write access.
              </div>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#EFF6FF] text-[#0071E3] hover:bg-[#DBEAFE] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {signingIn ? 'Connecting...' : 'Connect Google'}
              </button>
            </div>
          )}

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
                      ? 'Connect Google for live sessions'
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
                        : 'Connect Google to view drafts',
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
                        : 'Firestore viewsCount sum',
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
                        Reader Locations &amp; Google SEO
                      </div>
                      <div className="text-sm text-[#6E6E73] mt-0.5">
                        Check where visitors come from and update your GA4 or Search Console ID.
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
                categories={categories}
                tags={tags}
                defaultAuthorName={resolvedProfile.fullName}
                onSaved={async (notice) => {
                  await loadAllAdminData();
                  await onRefreshBootstrap();
                  setEditingArticle(null);
                  setEditorOpen(false);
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
                    {!hasGoogleAdmin && (
                      <span className="text-[#9A3412]">
                        Showing published posts only (Connect Google for drafts &amp; scheduled)
                      </span>
                    )}
                  </div>
                  <table className="w-full text-left">
                    <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
                      <tr>
                        <th className="py-3.5 px-5">Article</th>
                        <th className="py-3.5 px-4">Category</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4 text-right">Article Views</th>
                        <th className="py-3.5 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
                      {loadingData && articles.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-[#6E6E73]">
                            Loading articles...
                          </td>
                        </tr>
                      ) : !overview && adminError ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-[#6E6E73]">
                            Data unavailable. Unable to load articles from Firestore.
                          </td>
                        </tr>
                      ) : filteredArticles.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-10 text-center space-y-3">
                            <div className="text-[15px] text-[#6E6E73]">
                              {!hasGoogleAdmin &&
                              (articleFilterStatus === 'draft' ||
                                articleFilterStatus === 'scheduled')
                                ? 'Data unavailable — Draft and scheduled articles require connecting an authorized Google publisher account.'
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
                        paginatedArticles.map((art) => (
                          <tr
                            key={art.id}
                            className="hover:bg-[#F5F5F7]/60 transition-colors"
                          >
                            <td className="py-4 px-5 max-w-md">
                              <div className="font-medium text-[#1D1D1F] truncate">
                                {art.title}
                              </div>
                              <div className="text-[13px] text-[#6E6E73] mt-0.5">
                                {formatEditorialDate(art.publishedAt || art.createdAt)} ·{' '}
                                {art.authorName}
                                {art.isTrendingActive ? ' · Trending' : ''}
                              </div>
                            </td>
                            <td className="py-4 px-4 text-[#1D1D1F] whitespace-nowrap">
                              {art.category?.name || 'Uncategorized'}
                            </td>
                            <td className="py-4 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1.5 text-sm font-medium capitalize ${
                                  art.status === 'published'
                                    ? 'text-[#15803D]'
                                    : art.status === 'scheduled'
                                      ? 'text-[#B45309]'
                                      : 'text-[#6E6E73]'
                                }`}
                              >
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    art.status === 'published'
                                      ? 'bg-[#16A34A]'
                                      : art.status === 'scheduled'
                                        ? 'bg-[#D97706]'
                                        : 'bg-[#86868B]'
                                  }`}
                                />
                                {art.status}
                              </span>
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
                        ))
                      )}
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
              onRefresh={loadAllAdminData}
            />
          )}

          {/* TAB: ADS & SPONSORS */}
          {tab === 'ads' && (
            <SponsorsManager
              hasGoogleAdmin={hasGoogleAdmin}
              connectingGoogle={signingIn}
              onConnectGoogle={handleGoogleSignIn}
            />
          )}

          {/* TAB 4: ANALYTICS & SEO */}
          {tab === 'analytics' && (
            <AnalyticsView
              articles={articles}
              onRefreshBootstrap={onRefreshBootstrap}
              onEditArticle={openEditArticleEditor}
              hasGoogleAdmin={hasGoogleAdmin}
              connectingGoogle={signingIn}
              onConnectGoogle={handleGoogleSignIn}
            />
          )}

          {/* TAB 5: SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-6 max-w-3xl">
              <SettingsPanel
                mode="website"
                onRefreshBootstrap={onRefreshBootstrap}
                hasGoogleAdmin={hasGoogleAdmin}
                connectingGoogle={signingIn}
                onConnectGoogle={handleGoogleSignIn}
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
                    {activeSession?.photoURL ? (
                      <img
                        src={activeSession.photoURL}
                        alt={activeSession.displayName}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover border border-[#E5E5EA]"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] flex items-center justify-center text-[#0071E3]">
                        <UserIcon className="w-5 h-5" />
                      </div>
                    )}
                    <div>
                      <h3 className="text-xl font-semibold text-[#1D1D1F]">
                        {resolvedProfile.fullName}
                      </h3>
                      <p className="text-sm text-[#6E6E73]">
                        Signed in via{' '}
                        {hasSecretAdmin
                          ? `Admin Username${secretUser?.username ? ` (@${secretUser.username})` : ''}`
                          : 'Google account'}
                      </p>
                      {hasGoogleAdmin && (
                        <p className="text-xs font-medium text-[#15803D] mt-1 inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Authorized Google account connected</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {hasGoogleAdmin ? (
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={() => void handleDisconnectGoogle()}
                        className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                      >
                        Disconnect Google
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={() => void handleGoogleSignIn()}
                        className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium bg-[#EFF6FF] text-[#0071E3] hover:bg-[#DBEAFE] cursor-pointer disabled:opacity-50"
                      >
                        {signingIn ? 'Connecting...' : 'Connect Google'}
                      </button>
                    )}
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
    </div>
  );
}
