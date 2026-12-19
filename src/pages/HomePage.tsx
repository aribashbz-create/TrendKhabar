import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  Cpu,
  Film,
  Flame,
  Globe,
  HeartPulse,
  Mail,
  PenTool,
  Play,
  Radio,
  Trophy,
} from 'lucide-react';
import { AdSlot } from '../components/AdSlot.tsx';
import { ArticleCard } from '../components/ArticleCard.tsx';
import { EditorialImage } from '../components/EditorialImage.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import { getHomeData } from '../lib/newsStore.ts';
import { Link } from '../lib/router.tsx';
import type { BootstrapData, HomeData } from '../types/news.ts';

// Dynamic category icon and squircle tint configuration matching reference mockup
const CATEGORY_STYLE_MAP: Record<
  string,
  { icon: typeof Globe; bg: string; text: string; label: string }
> = {
  pakistan: { icon: Trophy, bg: 'bg-[#EDE9FE]', text: 'text-[#7C3AED]', label: 'Pakistan' },
  world: { icon: Globe, bg: 'bg-[#CFFAFE]', text: 'text-[#0891B2]', label: 'World' },
  business: { icon: BarChart3, bg: 'bg-[#FFEDD5]', text: 'text-[#EA580C]', label: 'Business' },
  technology: { icon: Cpu, bg: 'bg-[#E0E7FF]', text: 'text-[#4F46E5]', label: 'Technology' },
  sports: { icon: Trophy, bg: 'bg-[#DCFCE7]', text: 'text-[#16A34A]', label: 'Sports' },
  entertainment: { icon: Film, bg: 'bg-[#FFE4E6]', text: 'text-[#E11D48]', label: 'Entertainment' },
  health: { icon: HeartPulse, bg: 'bg-[#FCE7F3]', text: 'text-[#DB2777]', label: 'Health' },
  opinion: { icon: PenTool, bg: 'bg-[#F3E8FF]', text: 'text-[#9333EA]', label: 'Opinion' },
};

export function HomePage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeFeedTab, setActiveFeedTab] = useState<'latest' | 'trending' | 'popular'>('latest');

  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterHoneypot, setNewsletterHoneypot] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<{
    type: 'idle' | 'loading' | 'success' | 'error';
    message?: string;
  }>({ type: 'idle' });

  const loadFrontPage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const homeData = await getHomeData();
      setData(homeData);
    } catch (err) {
      setError(
        err instanceof Error
          ? 'Unable to load articles right now. Please try again.'
          : 'Failed to load front page.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFrontPage();
  }, [loadFrontPage]);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newsletterEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setNewsletterStatus({
        type: 'error',
        message: 'Please enter a valid email address.',
      });
      return;
    }

    setNewsletterStatus({ type: 'loading' });
    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          email: cleanEmail,
          source: 'homepage',
          website: newsletterHoneypot,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Subscription failed. Please try again.');
      }
      setNewsletterStatus({
        type: 'success',
        message: payload.message || 'Confirmed — you are subscribed to The Morning Dispatch.',
      });
      setNewsletterEmail('');
    } catch (err) {
      setNewsletterStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Subscription failed. Please try again.',
      });
    }
  };

  const settings = bootstrap?.settings;
  const siteName = settings?.siteName || 'Trend Khabar';
  const seoTitle = settings?.defaultSeoTitle || `${siteName} — Global News & Trending Reporting`;
  const seoDescription =
    settings?.defaultSeoDescription ||
    'Independent global news platform featuring trending investigations, breaking dispatches, and in-depth reporting.';
  const categories = bootstrap?.categories ?? [];

  let realSocialUrls: string[] = [];
  if (settings?.socialLinksJson) {
    try {
      const parsed = JSON.parse(settings.socialLinksJson) as Record<string, unknown>;
      realSocialUrls = Object.values(parsed)
        .filter((val): val is string => typeof val === 'string')
        .map((val) => {
          try {
            const url = new URL(val.trim());
            if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
            const pathOnly = url.pathname.replace(/\/+$/, '');
            if (!pathOnly && !url.search) return '';
            return url.toString();
          } catch {
            return '';
          }
        })
        .filter(Boolean);
    } catch {
      realSocialUrls = [];
    }
  }

  const homeOrigin = getCanonicalOrigin();
  const orgSchema = [
    {
      '@context': 'https://schema.org',
      '@type': 'NewsMediaOrganization',
      name: siteName,
      url: homeOrigin,
      description: seoDescription,
      logo: {
        '@type': 'ImageObject',
        url: `${homeOrigin}/Khabar-01.png`,
      },
      publishingPrinciples: `${homeOrigin}/editorial-policy`,
      ...(realSocialUrls.length > 0 ? { sameAs: realSocialUrls } : {}),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: siteName,
      url: homeOrigin,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${homeOrigin}/search?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ];

  // Luxury Newsletter Section
  const newsletterSection = (
    <section id="newsletter" className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 pt-16 pb-8">
      <div className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#1A1238] via-[#24134A] to-[#130D2B] text-white p-8 sm:p-14 border border-white/15 shadow-2xl">
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-30"
          style={{
            background:
              'radial-gradient(circle at 10% 20%, rgba(246, 41, 112, 0.4) 0%, transparent 50%), radial-gradient(circle at 90% 80%, rgba(255, 145, 56, 0.35) 0%, transparent 50%)',
          }}
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F62970]/20 border border-[#F62970]/40 text-[#F62970] text-xs font-bold uppercase tracking-wider mb-3">
              <Mail className="w-3.5 h-3.5" />
              <span>Weekday Morning Briefing</span>
            </div>
            <h2 className="font-headline text-[32px] sm:text-[42px] font-black leading-[1.12] mb-3">
              The <span className="aurora-text-gradient">Morning Dispatch</span>
            </h2>
            <p className="text-[17px] sm:text-[18px] text-white/75 leading-relaxed max-w-xl">
              Essential global reporting, 10-day trending investigations, and curated geopolitical intelligence delivered directly to your inbox every morning.
            </p>
          </div>

          <div className="lg:col-span-5">
            <form onSubmit={handleSubscribe} className="flex flex-col sm:flex-row gap-3">
              {/* Hidden honeypot field to deter automated spam */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={newsletterHoneypot}
                onChange={(e) => setNewsletterHoneypot(e.target.value)}
                className="sr-only"
                aria-hidden="true"
              />
              <input
                type="email"
                required
                autoComplete="email"
                value={newsletterEmail}
                onChange={(e) => {
                  setNewsletterEmail(e.target.value);
                  if (newsletterStatus.type !== 'idle') {
                    setNewsletterStatus({ type: 'idle' });
                  }
                }}
                placeholder="Enter your email address..."
                className="flex-1 bg-white/10 border border-white/20 rounded-full px-5 py-3.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
              />
              <button
                type="submit"
                disabled={newsletterStatus.type === 'loading'}
                className="px-7 py-3.5 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {newsletterStatus.type === 'loading' ? 'Joining...' : 'Subscribe'}
              </button>
            </form>

            {newsletterStatus.type !== 'idle' && newsletterStatus.message && (
              <p
                className={`mt-3 inline-flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-full ${
                  newsletterStatus.type === 'success'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                }`}
              >
                {newsletterStatus.type === 'success' && <Check className="w-4 h-4 text-emerald-400" />}
                <span>{newsletterStatus.message}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F4FA]">
        <SeoHead
          title={seoTitle}
          description={seoDescription}
          canonicalPath="/"
          siteName={siteName}
          twitterSite={settings?.twitterHandle}
          schemaData={orgSchema}
        />
        <section className="aurora-hero-backdrop pt-8 pb-20 sm:pb-24 px-4 sm:px-6 lg:px-10">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <div className="flex items-center gap-3">
                <div className="h-6 w-24 rounded-full bg-white/10 animate-pulse" />
                <div className="h-4 w-20 rounded bg-white/10 animate-pulse" />
              </div>
              <div className="space-y-3">
                <div className="h-10 w-full rounded-xl bg-white/10 animate-pulse" />
                <div className="h-10 w-4/5 rounded-xl bg-white/10 animate-pulse" />
              </div>
              <div className="space-y-2">
                <div className="h-4 w-full rounded bg-white/10 animate-pulse" />
                <div className="h-4 w-5/6 rounded bg-white/10 animate-pulse" />
              </div>
              <div className="flex gap-4 pt-2">
                <div className="h-12 w-40 rounded-full bg-white/15 animate-pulse" />
                <div className="h-12 w-36 rounded-full bg-white/10 animate-pulse" />
              </div>
            </div>
            <div className="lg:col-span-4">
              <div className="w-full aspect-[4/3] sm:aspect-[16/11] rounded-3xl bg-white/10 animate-pulse border border-white/10" />
            </div>
            <div className="lg:col-span-3">
              <div className="glass-panel-dark rounded-3xl p-5 space-y-4">
                <div className="h-5 w-32 rounded bg-white/10 animate-pulse" />
                <div className="space-y-3">
                  <div className="h-14 w-full rounded-xl bg-white/10 animate-pulse" />
                  <div className="h-14 w-full rounded-xl bg-white/10 animate-pulse" />
                  <div className="h-14 w-full rounded-xl bg-white/10 animate-pulse" />
                </div>
              </div>
            </div>
          </div>
        </section>
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 -mt-10 sm:-mt-12 relative z-30 mb-14">
          <div className="bg-white/95 rounded-2xl sm:rounded-3xl shadow-xl border border-white/80 p-4 h-[96px] animate-pulse" />
        </div>
        <section className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="aurora-card overflow-hidden">
                  <div className="aspect-[16/10] bg-black/[0.06] animate-pulse" />
                  <div className="p-5 space-y-2.5">
                    <div className="h-3 w-16 rounded bg-black/[0.06] animate-pulse" />
                    <div className="h-5 w-full rounded bg-black/[0.06] animate-pulse" />
                    <div className="h-4 w-3/4 rounded bg-black/[0.05] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
            <div className="lg:col-span-4 space-y-4">
              <div className="h-14 rounded-2xl bg-black/[0.06] animate-pulse" />
              <div className="aurora-card p-4 space-y-3 h-72 animate-pulse" />
            </div>
          </div>
        </section>
      </div>
    );
  }

  const safeData: HomeData = data ?? {
    heroArticle: null,
    secondaryFeatured: [],
    trending: [],
    latest: [],
    popular: [],
    techBusiness: [],
    worldNews: [],
    pakistanNews: [],
    entertainmentSports: [],
  };

  const {
    heroArticle,
    secondaryFeatured,
    trending,
    latest,
    popular,
    techBusiness,
    worldNews,
    entertainmentSports,
  } = safeData;

  // Editor's picks fallback: use secondaryFeatured or popular
  const editorsPicks = (secondaryFeatured.length > 0 ? secondaryFeatured : popular).slice(0, 3);

  // Active feed items based on selected tab: Latest, Trending, or Most Read
  const activeFeedStories =
    activeFeedTab === 'trending'
      ? trending.slice(0, 6)
      : activeFeedTab === 'popular'
        ? popular.slice(0, 6)
        : latest.slice(0, 6);

  // Breaking news items on the right side of the Top Stories feed
  const breakingList = (safeData.trending.length > 0 ? safeData.trending : latest).slice(0, 4);

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] selection:bg-[#F62970] selection:text-white">
      <SeoHead
        title={seoTitle}
        description={seoDescription}
        canonicalPath="/"
        image={heroArticle?.featuredImage}
        siteName={siteName}
        twitterSite={settings?.twitterHandle}
        schemaData={orgSchema}
      />

      {/* =========================================================================
          1. AURORA PULSE HERO SECTION (Matching User Attached Inspiration Mockup)
      ========================================================================= */}
      <section className="relative aurora-hero-backdrop text-white pt-8 pb-20 sm:pb-24 px-4 sm:px-6 lg:px-10 overflow-hidden">
        {/* Subtle background ambient orbs */}
        <div
          aria-hidden="true"
          className="absolute -top-40 -left-40 w-96 h-96 bg-[#F62970]/20 rounded-full blur-3xl pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute top-20 right-0 w-[500px] h-[500px] bg-[#18C7C9]/15 rounded-full blur-3xl pointer-events-none"
        />

        <div className="max-w-[1400px] mx-auto relative z-10">
          {heroArticle ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Left: Headline, Category, Read Time, Excerpt, Gradient CTA */}
              <div className="lg:col-span-5 space-y-5">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider backdrop-blur-md border border-white/15">
                    {heroArticle.category?.name || 'News'}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-white/70 font-medium">
                    <Clock className="w-3.5 h-3.5 text-[#F62970]" />
                    {heroArticle.readingTimeMinutes || 5} min read
                  </span>
                </div>

                <h1 className="font-headline text-[32px] sm:text-[44px] lg:text-[48px] font-black leading-[1.08] text-white tracking-[-0.03em]">
                  {heroArticle.title}
                </h1>

                {heroArticle.excerpt && (
                  <p className="text-[16px] sm:text-[17px] text-[#E2E0EC] leading-relaxed line-clamp-3 max-w-lg font-normal">
                    {heroArticle.excerpt}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-4 pt-2">
                  <Link
                    to={`/post/${heroArticle.slug}`}
                    className="aurora-cta-btn px-7 py-3.5 rounded-full font-bold text-sm inline-flex items-center gap-2 hover:gap-3 transition-all cursor-pointer shadow-lg"
                  >
                    <span>Read Full Story</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>

                  <Link
                    to="/trending"
                    className="glass-pill-dark px-5 py-3.5 rounded-full font-semibold text-sm text-white inline-flex items-center gap-2.5 hover:bg-white/15 transition-all cursor-pointer"
                  >
                    <span className="w-6 h-6 rounded-full bg-[#F62970]/30 border border-[#F62970]/50 flex items-center justify-center">
                      <Play className="w-3 h-3 text-white fill-white ml-0.5" />
                    </span>
                    <span>Browse Trending</span>
                  </Link>
                </div>
              </div>

              {/* Center: Featured Image */}
              <div className="lg:col-span-4 relative flex items-center justify-center">
                <div className="w-full rounded-3xl overflow-hidden relative shadow-2xl border border-white/20 group">
                  <EditorialImage
                    src={heroArticle.featuredImage}
                    alt={heroArticle.featuredImageAlt || heroArticle.title}
                    aspectClass="aspect-[4/3] sm:aspect-[16/11]"
                    priority
                    surface="dark"
                    className="border-0 rounded-3xl"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-[#130D2B]/80 via-transparent to-transparent pointer-events-none"
                  />
                </div>
              </div>

              {/* Right: Floating Editor's Picks Glass Panel */}
              {editorsPicks.length > 0 && (
                <div className="lg:col-span-3">
                  <aside className="glass-panel-dark rounded-3xl p-5 shadow-2xl border border-white/15 space-y-4">
                    <div className="flex items-center gap-2 text-white font-headline font-bold text-base pb-2 border-b border-white/10">
                      <Flame className="w-4 h-4 text-[#FF9138]" />
                      <span>Editor&apos;s Picks</span>
                    </div>

                    <div className="space-y-1">
                      {editorsPicks.map((pick) => (
                        <ArticleCard key={pick.id} article={pick} variant="compact" surface="dark" />
                      ))}
                    </div>
                  </aside>
                </div>
              )}
            </div>
          ) : (
            <div className="py-12 max-w-2xl space-y-4">
              <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider border border-white/15">
                {siteName}
              </span>
              <h1 className="font-headline text-[32px] sm:text-[44px] font-black leading-[1.1] text-white tracking-[-0.03em]">
                {settings?.tagline || 'Independent Global Journalism & Trending Reporting'}
              </h1>
              <p className="text-[16px] sm:text-[17px] text-[#E2E0EC] leading-relaxed">
                {error
                  ? 'We are having trouble loading the latest stories right now. Please try refreshing the page.'
                  : 'New verified stories will appear here as soon as they are published by our editorial desk.'}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-2">
                {error && (
                  <button
                    type="button"
                    onClick={() => void loadFrontPage()}
                    className="aurora-cta-btn px-7 py-3.5 rounded-full font-bold text-sm inline-flex items-center gap-2 cursor-pointer shadow-lg"
                  >
                    <span>Retry Loading</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
                <Link
                  to="/trending"
                  className="glass-pill-dark px-5 py-3.5 rounded-full font-semibold text-sm text-white inline-flex items-center gap-2.5 hover:bg-white/15 transition-all cursor-pointer"
                >
                  <span>Browse Trending</span>
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* =========================================================================
          2. FLOATING CATEGORY GLASS RIBBON (Synced to live Firestore categories)
      ========================================================================= */}
      {categories.length > 0 && (
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 -mt-10 sm:-mt-12 relative z-30 mb-14">
          <nav
            aria-label="Coverage Desks Ribbon"
            className="bg-white/95 backdrop-blur-2xl rounded-2xl sm:rounded-3xl shadow-xl border border-white/80 p-3 sm:p-4 flex items-center justify-between gap-3 overflow-x-auto no-scrollbar"
          >
            {categories.map((cat) => {
              const config = CATEGORY_STYLE_MAP[cat.slug] || {
                icon: Globe,
                bg: 'bg-[#F3E8FF]',
                text: 'text-[#7C3AED]',
                label: cat.name,
              };
              const Icon = config.icon;
              return (
                <Link
                  key={cat.id}
                  to={`/category/${cat.slug}`}
                  className="group flex flex-col items-center gap-2 py-1 px-3 sm:px-4 rounded-2xl hover:bg-black/[0.03] transition-all shrink-0"
                >
                  <div
                    className={`w-12 h-12 rounded-2xl ${config.bg} ${config.text} flex items-center justify-center transition-transform duration-300 group-hover:scale-110 shadow-xs`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="text-xs sm:text-[13px] font-bold text-[#17152B] group-hover:text-[#F62970] transition-colors whitespace-nowrap">
                    {cat.name}
                  </span>
                </Link>
              );
            })}
          </nav>
        </div>
      )}

      {/* =========================================================================
          3. TOP STORIES SECTION (Matching Reference Section with Breaking Widget)
      ========================================================================= */}
      <section className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Main Top Stories (Left Column) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Section Header + Filter Tabs */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-black/8">
              <div className="flex items-center gap-2.5">
                {/* Twin slanted magenta accent marks */}
                <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                  <span className="w-1.5 h-6 bg-[#F62970] rounded-xs -skew-x-12 transform inline-block" />
                  <span className="w-1.5 h-6 bg-[#F62970] rounded-xs -skew-x-12 transform inline-block" />
                </div>
                <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]">
                  Top Stories
                </h2>
              </div>

              {/* Filter Pills: Latest, Trending, Most Read */}
              <div className="flex items-center gap-1.5 bg-black/[0.04] p-1 rounded-full text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('latest')}
                  className={`px-4 py-1.5 rounded-full transition-all cursor-pointer ${
                    activeFeedTab === 'latest'
                      ? 'bg-white text-[#F62970] shadow-sm font-bold'
                      : 'text-[#777489] hover:text-[#17152B]'
                  }`}
                >
                  Latest
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('trending')}
                  className={`px-4 py-1.5 rounded-full transition-all cursor-pointer ${
                    activeFeedTab === 'trending'
                      ? 'bg-white text-[#F62970] shadow-sm font-bold'
                      : 'text-[#777489] hover:text-[#17152B]'
                  }`}
                >
                  Trending
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFeedTab('popular')}
                  className={`px-4 py-1.5 rounded-full transition-all cursor-pointer ${
                    activeFeedTab === 'popular'
                      ? 'bg-white text-[#F62970] shadow-sm font-bold'
                      : 'text-[#777489] hover:text-[#17152B]'
                  }`}
                >
                  Most Read
                </button>
              </div>
            </div>

            {/* Grid of Top Stories */}
            {error ? (
              <div className="aurora-card p-8 text-center space-y-3 border border-[#F62970]/20">
                <p className="text-sm font-semibold text-[#17152B]">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadFrontPage()}
                  className="px-6 py-2.5 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer"
                >
                  Retry Loading Edition
                </button>
              </div>
            ) : activeFeedStories.length === 0 ? (
              <div className="aurora-card p-8 text-center text-sm text-[#777489]">
                No published dispatches in this feed yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
                {activeFeedStories.map((story) => (
                  <ArticleCard key={story.id} article={story} variant="standard" />
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Breaking News Widget Banner & List */}
          <aside className="lg:col-span-4 space-y-4">
            {/* Vivid Electric Magenta Breaking News Banner (Reference UI) */}
            <div className="bg-gradient-to-r from-[#E11D48] to-[#F62970] text-white rounded-2xl p-4 flex items-center justify-between font-headline font-bold shadow-md shadow-[#F62970]/25">
              <div className="flex items-center gap-2 text-sm sm:text-base">
                <Radio className="w-4 h-4 animate-pulse" />
                <span>Breaking News</span>
              </div>
              <Link to="/trending" className="text-white/80 hover:text-white transition-colors">
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {/* Stacked Breaking News Cards */}
            <div className="aurora-card p-4 space-y-3">
              {breakingList.length === 0 ? (
                <p className="text-xs text-[#777489] text-center py-4">
                  No breaking dispatches available right now.
                </p>
              ) : (
                breakingList.map((item) => (
                  <Link
                    key={item.id}
                    to={`/post/${item.slug}`}
                    className="group flex items-start gap-3.5 pb-3 border-b border-black/6 last:border-b-0 last:pb-0"
                  >
                    <EditorialImage
                      src={item.featuredImage}
                      alt={item.title}
                      aspectClass="w-18 h-14"
                      className="rounded-xl border-0 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#F62970]">
                        {item.category?.name || 'News'}
                      </span>
                      <h3 className="font-headline text-[13px] font-bold text-[#17152B] group-hover:text-[#F62970] transition-colors line-clamp-2 leading-snug">
                        {item.title}
                      </h3>
                    </div>
                  </Link>
                ))
              )}
            </div>

            <AdSlot variant="sidebar-rect" />
          </aside>
        </div>
      </section>

      {/* Leaderboard Advertisement Slot */}
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
        <AdSlot variant="leaderboard" />
      </div>

      {/* =========================================================================
          4. TECHNOLOGY & BUSINESS SECTION (Editorial Split Layout)
      ========================================================================= */}
      {techBusiness.length > 0 && (
        <section className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
          <div className="flex items-center justify-between pb-4 border-b border-black/8 mb-8">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                <span className="w-1.5 h-6 bg-[#18C7C9] rounded-xs -skew-x-12 transform inline-block" />
                <span className="w-1.5 h-6 bg-[#18C7C9] rounded-xs -skew-x-12 transform inline-block" />
              </div>
              <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]">
                Technology &amp; Business
              </h2>
            </div>
            <div className="flex items-center gap-4 text-xs font-bold uppercase tracking-wider">
              <Link to="/category/technology" className="text-[#18C7C9] hover:underline">
                Technology
              </Link>
              <Link to="/category/business" className="text-[#FF9138] hover:underline">
                Business
              </Link>
            </div>
          </div>

          <div className="space-y-6">
            {techBusiness[0] && <ArticleCard article={techBusiness[0]} variant="editorial-split" />}

            {techBusiness.slice(1, 4).length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {techBusiness.slice(1, 4).map((art) => (
                  <ArticleCard key={art.id} article={art} variant="standard" />
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* =========================================================================
          5. WORLD NEWS & GEOPOLITICS TRIPTYCH
      ========================================================================= */}
      {worldNews.length > 0 && (
        <section className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
          <div className="flex items-center justify-between pb-4 border-b border-black/8 mb-8">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                <span className="w-1.5 h-6 bg-[#F62970] rounded-xs -skew-x-12 transform inline-block" />
                <span className="w-1.5 h-6 bg-[#F62970] rounded-xs -skew-x-12 transform inline-block" />
              </div>
              <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]">
                World &amp; International Affairs
              </h2>
            </div>
            <Link
              to="/category/world"
              className="text-xs font-bold uppercase tracking-wider text-[#F62970] hover:underline"
            >
              All World News →
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {worldNews.slice(0, 3).map((art) => (
              <ArticleCard key={art.id} article={art} variant="standard" />
            ))}
          </div>
        </section>
      )}

      {/* =========================================================================
          6. CULTURE, SPORTS & ENTERTAINMENT
      ========================================================================= */}
      {entertainmentSports.length > 0 && (
        <section className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 mb-16">
          <div className="flex items-center justify-between pb-4 border-b border-black/8 mb-8">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                <span className="w-1.5 h-6 bg-[#FF9138] rounded-xs -skew-x-12 transform inline-block" />
                <span className="w-1.5 h-6 bg-[#FF9138] rounded-xs -skew-x-12 transform inline-block" />
              </div>
              <h2 className="font-headline text-2xl sm:text-3xl font-extrabold text-[#17152B]">
                Culture, Sports &amp; Entertainment
              </h2>
            </div>
            <div className="flex items-center gap-4 text-xs font-bold uppercase tracking-wider">
              <Link to="/category/sports" className="text-[#FF9138] hover:underline">
                Sports
              </Link>
              <Link to="/category/entertainment" className="text-[#F62970] hover:underline">
                Entertainment
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {entertainmentSports.slice(0, 3).map((art) => (
              <ArticleCard key={art.id} article={art} variant="standard" />
            ))}
          </div>
        </section>
      )}

      {/* 7. Letterpress / Aurora Newsletter Subscription Box */}
      {newsletterSection}
    </div>
  );
}
