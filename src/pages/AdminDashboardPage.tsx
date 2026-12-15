import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Check,
  Compass,
  Edit3,
  ExternalLink,
  FilePlus,
  FileText,
  Flame,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Inbox,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  Tag as TagIcon,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatEditorialDate } from '../components/ArticleCard.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { ArticleEditor } from '../components/admin/ArticleEditor.tsx';
import { AnalyticsView } from '../components/admin/AnalyticsView.tsx';
import { MediaLibraryView } from '../components/admin/MediaLibraryView.tsx';
import {
  AdminProfileView,
  CategoriesManager,
  NavigationManager,
  SettingsPanel,
  TagsManager,
} from '../components/admin/TaxonomyAndNavViews.tsx';
import { TrendingManager } from '../components/admin/TrendingManager.tsx';
import {
  auth,
  googleWorkspaceSignIn,
  initWorkspaceAuth,
  isAuthorizedAdminUser,
  PUBLIC_EDITORIAL_EMAIL,
  sanitizePublicEmail,
  workspaceLogOut,
} from '../lib/firebase.ts';
import {
  deleteAdminContactInquiry,
  deleteAdminPost,
  getAdminArticles,
  getAdminCategories,
  getAdminContactInquiries,
  getAdminOverview,
  getOrCreateAdminProfile,
  getPublicTags,
  saveAdminPost,
  seedInitialNewsroomIfNeeded,
} from '../lib/newsStore.ts';
import { Link } from '../lib/router.tsx';
import type {
  AdminOverviewData,
  Article,
  Category,
  ContactInquiry,
  Profile,
  Tag,
} from '../types/news.ts';

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'articles'
  | 'new-article'
  | 'trending'
  | 'inquiries'
  | 'categories'
  | 'tags'
  | 'media'
  | 'comments'
  | 'seo'
  | 'website'
  | 'navigation'
  | 'profile';

export function AdminDashboardPage({
  onRefreshBootstrap,
}: {
  onRefreshBootstrap: () => Promise<void>;
}) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);

  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [articles, setArticles] = useState<Article[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminNotice, setAdminNotice] = useState('');
  const [confirmDeleteArticleId, setConfirmDeleteArticleId] = useState<string | null>(null);
  const [confirmDeleteInquiryId, setConfirmDeleteInquiryId] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);

  const [articleFilterStatus, setArticleFilterStatus] = useState('all');
  const [articleSearch, setArticleSearch] = useState('');

  useEffect(() => {
    const unsub = initWorkspaceAuth(
      (user) => {
        setFirebaseUser(user);
        setAuthReady(true);
      },
      () => {
        setFirebaseUser(null);
        setProfile(null);
        setAuthReady(true);
      },
    );
    return () => unsub();
  }, []);

  const loadAllAdminData = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (
      !firebaseUser ||
      !isAuthorizedAdminUser(firebaseUser) ||
      !activeUser ||
      !isAuthorizedAdminUser(activeUser)
    ) {
      return;
    }
    setLoadingData(true);
    setAdminError('');
    try {
      const [ov, arts, cats, tgs, inqs] = await Promise.all([
        getAdminOverview(),
        getAdminArticles(),
        getAdminCategories(),
        getPublicTags(),
        getAdminContactInquiries(),
      ]);
      if (!auth.currentUser || !isAuthorizedAdminUser(auth.currentUser)) return;
      setOverview(ov);
      setArticles(arts);
      setCategories(cats);
      setTags(tgs);
      setInquiries(inqs);
    } catch (err) {
      if (auth.currentUser && isAuthorizedAdminUser(auth.currentUser)) {
        setAdminError(
          err instanceof Error
            ? err.message
            : 'Unable to load newsroom data from Firestore.',
        );
      }
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    let active = true;
    const activeUser = auth.currentUser;
    if (
      !firebaseUser ||
      !isAuthorizedAdminUser(firebaseUser) ||
      !activeUser ||
      !isAuthorizedAdminUser(activeUser)
    ) {
      setProfile(null);
      return;
    }

    const bootstrapAdmin = async () => {
      try {
        const adminProfile = await getOrCreateAdminProfile(firebaseUser);
        if (!active || !auth.currentUser || !isAuthorizedAdminUser(auth.currentUser)) return;
        setProfile(adminProfile);
        const seeded = await seedInitialNewsroomIfNeeded(firebaseUser);
        if (!active || !auth.currentUser || !isAuthorizedAdminUser(auth.currentUser)) return;
        if (seeded) {
          await onRefreshBootstrap();
          if (!active || !auth.currentUser || !isAuthorizedAdminUser(auth.currentUser)) return;
        }
        await loadAllAdminData();
      } catch (err) {
        if (active && auth.currentUser && isAuthorizedAdminUser(auth.currentUser)) {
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
  }, [firebaseUser, loadAllAdminData, onRefreshBootstrap]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      const res = await googleWorkspaceSignIn();
      if (res?.user && !isAuthorizedAdminUser(res.user)) {
        setAuthError(
          `Signed in as ${sanitizePublicEmail(res.user.email)}. Only the authorized publisher account has editorial admin permissions.`,
        );
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Sign-In failed or was cancelled.',
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSeedSampleEdition = async () => {
    if (!firebaseUser || !isAuthorizedAdminUser(firebaseUser)) return;
    setLoadingData(true);
    setAdminError('');
    setAdminNotice('');
    try {
      await seedInitialNewsroomIfNeeded(firebaseUser, true);
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice('Sample editorial edition published to Firestore.');
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to load sample edition.',
      );
    } finally {
      setLoadingData(false);
    }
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
      setAdminNotice('Article deleted from Firestore.');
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
        err instanceof Error ? err.message : 'Unable to delete inquiry.',
      );
    } finally {
      setBusyDeleteId(null);
    }
  };

  const handlePublishScheduled = async (article: Article) => {
    if (!firebaseUser) return;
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
      await loadAllAdminData();
      await onRefreshBootstrap();
      setAdminNotice(`"${article.title}" is now published live.`);
    } catch (err) {
      setAdminError(
        err instanceof Error ? err.message : 'Unable to publish scheduled article.',
      );
    } finally {
      setBusyDeleteId(null);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center">
        <div className="text-sm text-[#57534E]">Verifying newsroom credentials...</div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex flex-col items-center justify-center px-4">
        <SeoHead
          title="Publisher Console Login — Trend Khabar"
          description="Authorized editorial publishing console secured by Firebase Authentication."
          canonicalPath="/admin"
        />
        <div className="w-full max-w-md bg-white border border-[#E5DFD5] border-t-4 border-t-[#6a24d2] p-8 space-y-6">
          <div className="text-center pb-4 border-b border-[#E5DFD5]">
            <Link to="/" className="inline-block mb-3" aria-label="Trend Khabar Home">
              <BrandLogo variant="admin-auth" />
            </Link>
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#6a24d2] mb-2">
              <Lock className="w-3.5 h-3.5" />
              <span>Firebase Admin Security</span>
            </div>
            <h1 className="font-serif-headline text-2xl font-bold text-[#141210]">
              Publisher Console Login
            </h1>
            <p className="text-xs text-[#57534E] mt-1.5 leading-relaxed">
              Sign in with the authorized Google publisher account to manage articles, Google Drive imagery, and site settings.
            </p>
          </div>

          {authError && (
            <div className="bg-[#F5F0FF] border border-[#FECDD3] p-3 text-xs text-[#881337]">
              {authError}
            </div>
          )}

          <div className="flex flex-col items-center space-y-4">
            <GoogleSignInButton
              label={signingIn ? 'Signing in...' : 'Sign in with Google'}
              disabled={signingIn}
              onClick={() => void handleGoogleSignIn()}
            />
          </div>

          <div className="pt-2 text-center border-t border-[#E5DFD5]">
            <Link to="/" className="text-xs font-medium text-[#6a24d2] hover:underline">
              Return to Public Website
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdminUser(firebaseUser)) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center px-4">
        <div className="w-full max-w-md bg-white border border-[#E5DFD5] border-t-4 border-t-[#6a24d2] p-8 space-y-5 text-center">
          <Link to="/" className="inline-block mb-2" aria-label="Trend Khabar Home">
            <BrandLogo variant="compact" />
          </Link>
          <Lock className="w-8 h-8 text-[#6a24d2] mx-auto" />
          <h1 className="font-serif-headline text-2xl font-bold text-[#141210]">
            Publisher Access Restricted
          </h1>
          <p className="text-xs text-[#57534E] leading-relaxed">
            Signed in with an unauthorized account. Only the authorized publisher account has editorial admin permissions.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void workspaceLogOut()}
              className="px-4 py-2 text-xs font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer"
            >
              Sign Out
            </button>
            <Link
              to="/"
              className="px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#141210]"
            >
              Public Edition
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const resolvedProfile: Profile = profile || {
    id: firebaseUser.uid,
    uid: firebaseUser.uid,
    email: PUBLIC_EDITORIAL_EMAIL,
    fullName: firebaseUser.displayName || 'Managing Editor',
    role: 'admin',
    title: 'Chief Editor & Publisher',
    bio: 'Editorial publisher at Trend Khabar.',
  };

  const sidebarItems: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'analytics', label: 'Readership Analytics', icon: BarChart3 },
    { id: 'articles', label: 'All Articles', icon: FileText },
    { id: 'new-article', label: 'Add New Article', icon: FilePlus },
    { id: 'trending', label: 'Trending Management', icon: Flame },
    { id: 'inquiries', label: 'Reader Inquiries', icon: Inbox },
    { id: 'categories', label: 'Categories', icon: FolderOpen },
    { id: 'tags', label: 'Tags', icon: TagIcon },
    { id: 'media', label: 'Media Library', icon: ImageIcon },
    { id: 'comments', label: 'Comments', icon: MessageSquare },
    { id: 'seo', label: 'SEO Settings', icon: Search },
    { id: 'website', label: 'Website Settings', icon: Settings },
    { id: 'navigation', label: 'Navigation Management', icon: Compass },
    { id: 'profile', label: 'Admin Profile', icon: UserIcon },
  ];

  const filteredArticles = articles.filter((a) => {
    const matchesStatus =
      articleFilterStatus === 'all' || a.status === articleFilterStatus;
    const q = articleSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      a.title.toLowerCase().includes(q) ||
      (a.category?.name || '').toLowerCase().includes(q) ||
      a.authorName.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const selectTab = (id: AdminTab) => {
    if (id === 'new-article') {
      setEditingArticle(null);
    }
    setTab(id);
    setMobileNavOpen(false);
    setAdminNotice('');
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] flex flex-col lg:flex-row">
      <SeoHead
        title="Publisher Dashboard — Trend Khabar"
        description="Editorial management console."
        canonicalPath="/admin"
      />

      {/* Mobile Top Bar for Admin */}
      <div className="lg:hidden bg-[#FFFFFF] border-b border-[#E5DFD5] px-4 py-3 flex items-center justify-between">
        <Link to="/" aria-label="Trend Khabar Home">
          <BrandLogo variant="compact" />
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#141210] cursor-pointer"
        >
          {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          <span>Console Menu</span>
        </button>
      </div>

      {/* Editorial Admin Sidebar */}
      <aside
        className={`${
          mobileNavOpen ? 'flex' : 'hidden lg:flex'
        } lg:w-[260px] shrink-0 bg-[#FFFFFF] text-[#44403C] flex-col border-b lg:border-b-0 lg:border-r border-[#E5DFD5]`}
      >
        <div className="hidden lg:block px-5 py-4 border-b border-[#E5DFD5]">
          <Link to="/" className="block py-1" aria-label="Trend Khabar Home">
            <BrandLogo variant="admin-sidebar" />
          </Link>
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6a24d2] block mt-2">
            Publisher Editorial Console
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 text-xs font-medium transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-[#6a24d2] text-white font-semibold'
                    : 'text-[#44403C] hover:bg-[#F5F0FF] hover:text-[#881337]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E5DFD5] space-y-2 text-xs">
          <Link
            to="/"
            className="flex items-center gap-2 text-[#44403C] hover:text-[#6a24d2] font-medium py-1"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>View Public Site</span>
          </Link>
          <button
            type="button"
            onClick={() => void workspaceLogOut()}
            className="flex items-center gap-2 text-[#57534E] hover:text-[#6a24d2] py-1 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Admin Workspace */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#FFFFFF]">
        <header className="bg-white border-b border-[#E5DFD5] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-[#57534E]">
            <span>Newsroom</span>
            <span className="mx-2">/</span>
            <span className="font-bold text-[#141210]">
              {sidebarItems.find((i) => i.id === tab)?.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadAllAdminData()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#E5DFD5] hover:border-[#141210] text-[#44403C] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>
            {articles.length === 0 && !loadingData && (
              <button
                type="button"
                onClick={() => void handleSeedSampleEdition()}
                className="px-3.5 py-2 text-xs font-semibold border border-[#E5DFD5] hover:border-[#6a24d2] text-[#141210] cursor-pointer"
              >
                Load Sample Edition
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEditingArticle(null);
                setTab('new-article');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>New Article</span>
            </button>
          </div>
        </header>

        <div className="p-6 lg:p-8 flex-1 space-y-6">
          {adminError && (
            <div className="flex items-start justify-between gap-3 bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-medium text-[#881337]">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#6a24d2]" />
                <span>{adminError}</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminError('')}
                className="p-0.5 text-[#881337] hover:text-[#141210] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {adminNotice && (
            <div className="flex items-center justify-between gap-3 bg-[#FFFFFF] border border-[#E5DFD5] border-t-2 border-t-[#6a24d2] px-4 py-3 text-xs font-medium text-[#141210]">
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-[#6a24d2]" />
                <span>{adminNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setAdminNotice('')}
                className="p-0.5 text-[#57534E] hover:text-[#141210] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {tab === 'overview' && (
            <div className="space-y-8">
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
                {[
                  { label: 'Published', value: overview?.stats.publishedCount ?? 0 },
                  { label: 'Drafts', value: overview?.stats.draftCount ?? 0 },
                  {
                    label: 'Active Trending',
                    value: overview?.stats.activeTrendingCount ?? 0,
                    highlight: true,
                  },
                  {
                    label: 'Reader Inquiries',
                    value: overview?.stats.inquiryCount ?? 0,
                  },
                  {
                    label: 'Total Reads',
                    value: (overview?.stats.totalViews ?? 0).toLocaleString(),
                  },
                  { label: 'Subscribers', value: overview?.stats.subscriberCount ?? 0 },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className={`border border-[#E5DFD5] p-4 border-t-2 ${
                      stat.highlight
                        ? 'bg-[#F5F0FF] border-t-[#6a24d2]'
                        : 'bg-[#FFFFFF] border-t-[#141210]'
                    }`}
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E] mb-1">
                      {stat.label}
                    </div>
                    <div
                      className={`font-tabular text-2xl font-bold ${
                        stat.highlight ? 'text-[#6a24d2]' : 'text-[#141210]'
                      }`}
                    >
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-[#E5DFD5]">
                  <div className="px-5 py-4 bg-[#FFFFFF] border-b border-[#E5DFD5] flex items-center justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
                      Most Viewed Dispatches
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('analytics')}
                      className="text-xs font-semibold text-[#6a24d2] hover:underline cursor-pointer"
                    >
                      View All Analytics →
                    </button>
                  </div>
                  <div className="divide-y divide-[#E5DFD5]">
                    {(overview?.mostViewed ?? []).length === 0 ? (
                      <div className="px-5 py-8 text-center text-xs text-[#57534E]">
                        No published stories yet. Click &ldquo;Load Sample Edition&rdquo; or &ldquo;New Article&rdquo; above.
                      </div>
                    ) : (
                      (overview?.mostViewed ?? []).map((item) => (
                        <div
                          key={item.id}
                          className="px-5 py-3 flex items-center justify-between gap-4"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#141210] truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-[#57534E]">
                              {item.categoryName} · {formatEditorialDate(item.publishedAt)}
                            </div>
                          </div>
                          <div className="text-xs font-bold font-tabular text-[#6a24d2] shrink-0">
                            {(item.viewsCount || 0).toLocaleString()} reads
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-white border border-[#E5DFD5] p-5 space-y-4">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
                    Quick Publisher Actions
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingArticle(null);
                        setTab('new-article');
                      }}
                      className="p-4 border border-[#E5DFD5] hover:border-[#6a24d2] text-left bg-[#FFFFFF] hover:bg-[#F5F0FF] transition-colors cursor-pointer group"
                    >
                      <div className="text-xs font-bold text-[#141210] group-hover:text-[#6a24d2]">
                        Create New Dispatch
                      </div>
                      <div className="text-[11px] text-[#57534E] mt-1">
                        Publish breaking news or investigative feature.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('analytics')}
                      className="p-4 border border-[#E5DFD5] hover:border-[#6a24d2] text-left bg-[#FFFFFF] hover:bg-[#F5F0FF] transition-colors cursor-pointer group"
                    >
                      <div className="text-xs font-bold text-[#141210] group-hover:text-[#6a24d2]">
                        Readership Analytics
                      </div>
                      <div className="text-[11px] text-[#57534E] mt-1">
                        Check view metrics and top performing stories.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('trending')}
                      className="p-4 border border-[#E5DFD5] hover:border-[#6a24d2] text-left bg-[#FFFFFF] hover:bg-[#F5F0FF] transition-colors cursor-pointer group"
                    >
                      <div className="text-xs font-bold text-[#141210] group-hover:text-[#6a24d2]">
                        Trending Showcase
                      </div>
                      <div className="text-[11px] text-[#57534E] mt-1">
                        Manage explicit 10-day trending highlights.
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('website')}
                      className="p-4 border border-[#E5DFD5] hover:border-[#6a24d2] text-left bg-[#FFFFFF] hover:bg-[#F5F0FF] transition-colors cursor-pointer group"
                    >
                      <div className="text-xs font-bold text-[#141210] group-hover:text-[#6a24d2]">
                        Site Settings &amp; SEO
                      </div>
                      <div className="text-[11px] text-[#57534E] mt-1">
                        Configure metadata and editorial contact info.
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'analytics' && (
            <AnalyticsView
              overview={overview}
              articles={articles}
              onEditArticle={(art) => {
                setEditingArticle(art);
                setTab('new-article');
              }}
            />
          )}

          {tab === 'articles' && (
            <div className="space-y-4">
              <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 bg-white border border-[#E5DFD5] p-1">
                  {(['all', 'published', 'draft', 'scheduled'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setArticleFilterStatus(st)}
                      className={`px-3 py-1 text-xs font-semibold capitalize cursor-pointer ${
                        articleFilterStatus === st
                          ? 'bg-[#6a24d2] text-white'
                          : 'text-[#44403C] hover:text-[#6a24d2]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={articleSearch}
                  onChange={(e) => setArticleSearch(e.target.value)}
                  placeholder="Filter articles by headline, category, or author..."
                  className="border border-[#E5DFD5] bg-white px-3 py-1.5 text-xs w-full sm:w-72 focus:outline-none focus:border-[#6a24d2]"
                />
              </div>

              <div className="bg-white border border-[#E5DFD5] overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FFFFFF] border-b border-[#E5DFD5] text-[#57534E]">
                    <tr>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider">Headline</th>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider">Category</th>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider">Status</th>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider">Trending</th>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                        Views
                      </th>
                      <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5DFD5]">
                    {loadingData && articles.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#57534E]">
                          Loading articles from Firestore...
                        </td>
                      </tr>
                    ) : filteredArticles.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#57534E]">
                          No matching articles found.
                        </td>
                      </tr>
                    ) : (
                      filteredArticles.map((art) => (
                        <tr key={art.id} className="hover:bg-[#FFFFFF]/60">
                          <td className="py-3 px-4 max-w-sm">
                            <div className="font-semibold text-[#141210] truncate">
                              {art.title}
                            </div>
                            <div className="text-[11px] text-[#57534E]">
                              {formatEditorialDate(art.publishedAt || art.createdAt)} ·{' '}
                              {art.authorName} · {art.readingTimeMinutes} min read
                            </div>
                          </td>
                          <td className="py-3 px-4 text-[#44403C]">
                            {art.category?.name || 'None'}
                          </td>
                          <td className="py-3 px-4 capitalize font-semibold">
                            <span
                              className={
                                art.status === 'published'
                                  ? 'bg-[#F5F0FF] text-[#881337] px-2 py-0.5 text-[11px]'
                                  : 'bg-[#FFFFFF] text-[#57534E] border border-[#E5DFD5] px-2 py-0.5 text-[11px]'
                              }
                            >
                              {art.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-tabular">
                            {art.isTrendingActive ? (
                              <span className="text-[#6a24d2] font-semibold">
                                Active ({art.trendingRemainingDays}d left)
                              </span>
                            ) : art.trendingExpiresAt ? (
                              <span className="text-[#57534E]">Expired</span>
                            ) : (
                              <span className="text-[#A8A29E]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-tabular text-[#141210]">
                            {art.viewsCount.toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                            {confirmDeleteArticleId === art.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyDeleteId === art.id}
                                  onClick={() => void handleDeleteArticle(art.id)}
                                  className="px-2 py-1 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteArticleId(null)}
                                  className="px-2 py-1 text-[11px] border border-[#E5DFD5] bg-white cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <>
                                {art.status === 'scheduled' && (
                                  <button
                                    type="button"
                                    disabled={busyDeleteId === art.id}
                                    onClick={() => void handlePublishScheduled(art)}
                                    className="px-2 py-1 text-[11px] font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
                                  >
                                    Publish
                                  </button>
                                )}
                                {art.status === 'published' && (
                                  <Link
                                    to={`/post/${art.slug}`}
                                    className="inline-block p-1.5 text-[#57534E] hover:text-[#6a24d2]"
                                    ariaLabel="View live article"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </Link>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingArticle(art);
                                    setTab('new-article');
                                  }}
                                  className="p-1.5 text-[#57534E] hover:text-[#141210] cursor-pointer"
                                  aria-label="Edit article"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteArticleId(art.id)}
                                  className="p-1.5 text-[#57534E] hover:text-[#6a24d2] cursor-pointer"
                                  aria-label="Delete article"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'new-article' && (
            <ArticleEditor
              key={editingArticle ? editingArticle.id : 'new'}
              initialArticle={editingArticle}
              categories={categories}
              tags={tags}
              defaultAuthorName={resolvedProfile.fullName}
              onSaved={async () => {
                await loadAllAdminData();
                await onRefreshBootstrap();
                setEditingArticle(null);
                setTab('articles');
                setAdminNotice('Article saved to Firestore.');
              }}
              onCancel={() => {
                setEditingArticle(null);
                setTab('articles');
              }}
            />
          )}

          {tab === 'trending' && (
            <TrendingManager
              articles={articles}
              onRefresh={async () => {
                await loadAllAdminData();
                await onRefreshBootstrap();
              }}
            />
          )}

          {tab === 'inquiries' && (
            <div className="space-y-4">
              <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-5">
                <h2 className="font-serif-headline text-2xl font-bold text-[#141210]">
                  Reader Inquiries
                </h2>
                <p className="text-xs text-[#57534E] mt-1">
                  Messages submitted via the Contact Us page are delivered to Gmail (
                  {PUBLIC_EDITORIAL_EMAIL}) and archived here.
                </p>
              </div>
              {inquiries.length === 0 ? (
                <div className="bg-white border border-[#E5DFD5] p-10 text-center text-sm text-[#57534E]">
                  No reader inquiries recorded yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {inquiries.map((inq) => (
                    <div
                      key={inq.id}
                      className="bg-white border border-[#E5DFD5] p-5 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-bold text-[#141210]">
                            {inq.subject}
                          </div>
                          <div className="text-xs text-[#57534E]">
                            From{' '}
                            <span className="font-semibold text-[#141210]">
                              {inq.senderName}
                            </span>{' '}
                            ({inq.senderEmail}) · {formatEditorialDate(inq.createdAt)}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {inq.sentViaGmail && (
                            <span className="px-2 py-0.5 bg-[#F5F0FF] text-[#881337] text-[11px] font-semibold">
                              Sent via Gmail
                            </span>
                          )}
                          {confirmDeleteInquiryId === inq.id ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyDeleteId === inq.id}
                                onClick={() => void handleDeleteInquiry(inq.id)}
                                className="px-2 py-1 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteInquiryId(null)}
                                className="px-2 py-1 text-[11px] border border-[#E5DFD5] bg-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteInquiryId(inq.id)}
                              className="p-1.5 text-[#57534E] hover:text-[#6a24d2] cursor-pointer"
                              aria-label="Delete inquiry"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-[#44403C] whitespace-pre-wrap pt-2 border-t border-[#E5DFD5]">
                        {inq.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'categories' && (
            <CategoriesManager
              categories={categories}
              onRefresh={async () => {
                await loadAllAdminData();
                await onRefreshBootstrap();
              }}
            />
          )}

          {tab === 'tags' && (
            <TagsManager tags={tags} onRefresh={loadAllAdminData} />
          )}

          {tab === 'media' && <MediaLibraryView />}

          {tab === 'comments' && (
            <SettingsPanel
              mode="comments"
              onRefreshBootstrap={onRefreshBootstrap}
            />
          )}

          {tab === 'seo' && (
            <SettingsPanel mode="seo" onRefreshBootstrap={onRefreshBootstrap} />
          )}

          {tab === 'website' && (
            <SettingsPanel
              mode="website"
              onRefreshBootstrap={onRefreshBootstrap}
            />
          )}

          {tab === 'navigation' && (
            <NavigationManager onRefreshBootstrap={onRefreshBootstrap} />
          )}

          {tab === 'profile' && (
            <AdminProfileView
              profile={resolvedProfile}
              onProfileUpdated={(next) => setProfile(next)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
