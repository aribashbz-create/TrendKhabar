import { useState, useEffect, type ReactNode } from 'react';
import { Bell, ChevronLeft, ChevronRight, Menu, PenLine, Search, X } from 'lucide-react';
import { AdSlot } from './AdSlot.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import {
  formatEditorialFullDate,
  normalizeSingleSpaces,
  sanitizePublicEmail,
} from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { BootstrapData } from '../types/news.ts';

interface SiteChromeProps {
  bootstrap: BootstrapData | null;
  children: ReactNode;
}

export function SiteChrome({ bootstrap, children }: SiteChromeProps) {
  const { pathname, navigate } = useRouter();
  const ssrData = useSsrData();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [tickerIndex, setTickerIndex] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const settings = bootstrap?.settings;
  const categories = bootstrap?.categories ?? [];
  const headerNav = (bootstrap?.navigation ?? []).filter(
    (n) => n.location === 'header' && n.isActive && !/^\/admin(?:\/|$)/i.test(n.href.trim()),
  );
  const footerNav = (bootstrap?.navigation ?? []).filter(
    (n) => n.location === 'footer' && n.isActive && !/^\/admin(?:\/|$)/i.test(n.href.trim()),
  );
  const breaking = bootstrap?.breaking ?? [];

  const safeExternalUrl = (raw?: string): string => {
    if (!raw) return '';
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      const pathOnly = parsed.pathname.replace(/\/+$/, '');
      if (!pathOnly && !parsed.search) return '';
      return parsed.toString();
    } catch {
      return '';
    }
  };

  // Drive primary navigation from active CMS links when configured.
  // Otherwise use real Firestore categories in a stable editorial order so
  // navigation never points at stale hardcoded category routes.
  const preferredCategoryOrder = [
    'pakistan',
    'world',
    'business',
    'technology',
    'sports',
    'entertainment',
    'health',
    'politics',
    'science',
    'education',
    'environment',
    'lifestyle',
  ];
  const categoryBySlug = new Map(categories.map((category) => [category.slug, category]));
  const fallbackCategoryNav = [
    ...preferredCategoryOrder
      .map((slug) => categoryBySlug.get(slug))
      .filter((category): category is (typeof categories)[number] => Boolean(category)),
    ...categories.filter((category) => !preferredCategoryOrder.includes(category.slug)),
  ].map((category) => ({
    label: category.name,
    href: `/category/${category.slug}`,
  }));
  const navItems: Array<{ label: string; href: string }> =
    headerNav.length > 0
      ? headerNav
          .filter(
            (item) =>
              item.href &&
              item.href !== '/' &&
              !/^\/submit-article(?:\/|$)/i.test(item.href.trim()),
          )
          .map((item) => ({ label: item.label, href: item.href }))
      : fallbackCategoryNav;

  // Show only genuine breaking articles from Firestore (never fake headlines or dead slugs)
  const tickerItems = breaking;
  const activeTickerIndex = tickerItems.length > 0 ? tickerIndex % tickerItems.length : 0;

  useEffect(() => {
    if (tickerItems.length <= 1) return;
    const interval = setInterval(() => {
      setTickerIndex((prev) => (prev + 1) % tickerItems.length);
    }, 6000);
    return () => clearInterval(interval);
  }, [tickerItems.length]);

  const handlePrevTicker = () => {
    if (tickerItems.length <= 1) return;
    setTickerIndex((prev) => (prev - 1 + tickerItems.length) % tickerItems.length);
  };

  const handleNextTicker = () => {
    if (tickerItems.length <= 1) return;
    setTickerIndex((prev) => (prev + 1) % tickerItems.length);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    setSearchOpen(false);
    setMobileMenuOpen(false);
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  let socialLinks: Record<string, string> = {};
  try {
    socialLinks = settings?.socialLinksJson ? JSON.parse(settings.socialLinksJson) : {};
  } catch {
    socialLinks = {};
  }
  const socialXUrl = safeExternalUrl(socialLinks.x);
  const socialLinkedInUrl = safeExternalUrl(socialLinks.linkedin);
  const socialYouTubeUrl = safeExternalUrl(socialLinks.youtube);

  const referenceNowMs = ssrData?.nowMs ?? Date.now();
  const [clientNowMs, setClientNowMs] = useState<number>(referenceNowMs);
  useEffect(() => {
    setClientNowMs(Date.now());
  }, [pathname]);
  const todayFormatted = formatEditorialFullDate(clientNowMs);
  const currentYear = new Date(clientNowMs).getUTCFullYear();
  const cleanSiteName = normalizeSingleSpaces(settings?.siteName) || 'Trend Khabar';

  const latestPublishedAtMs =
    bootstrap?.latestPublishedAtMs ||
    breaking.reduce((max, a) => Math.max(max, a.publishedAtMs || 0), 0);
  const hasRecentUpdate24h =
    latestPublishedAtMs > 0 && clientNowMs - latestPublishedAtMs <= 24 * 60 * 60 * 1000;
  const hasSocialLinks = Boolean(socialXUrl || socialLinkedInUrl || socialYouTubeUrl);

  const isHome = pathname === '/';

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F4FA] text-[#17152B]">
      {/* 1. Top Aurora Information Bar */}
      <div className="tk-ticker-bar bg-[#100B24] border-b border-white/8 text-white text-xs relative z-50">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 h-10 flex items-center justify-between gap-4">
          {/* Left: Breaking/Latest pill + Ticker headlines */}
          <div className="flex items-center gap-3 overflow-hidden min-w-0">
            <Link
              to="/latest"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F62970] text-white text-[11px] font-bold tracking-wide shadow-sm shadow-[#F62970]/50 shrink-0 hover:brightness-110 transition-all"
            >
              {hasRecentUpdate24h && (
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              )}
              <span>{hasRecentUpdate24h ? 'Live Updates' : 'Latest News'}</span>
            </Link>

            {/* Desktop Ticker with Separators */}
            {tickerItems.length > 0 ? (
              <div className="hidden md:flex items-center gap-3 truncate text-white/85 text-[13px] font-medium">
                {tickerItems.map((item, idx) => {
                  const isCurrent = idx === activeTickerIndex;
                  return (
                    <span key={item.id} className="inline-flex items-center gap-3">
                      <Link
                        to={`/post/${item.slug}`}
                        className={`truncate hover:text-[#FF9138] transition-colors ${
                          isCurrent ? 'text-white font-semibold' : 'text-white/70'
                        }`}
                      >
                        {item.title}
                      </Link>
                      {idx < tickerItems.length - 1 && (
                        <span className="text-white/20 select-none" aria-hidden="true">
                          |
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            ) : (
              <span className="hidden md:inline truncate text-white/70 text-[13px] font-medium">
                {settings?.tickerText?.trim() || 'Pakistan affairs, economy, policy, technology, and major global trends'}
              </span>
            )}

            {/* Mobile single headline */}
            <div className="md:hidden truncate text-white/90 text-xs font-medium">
              {tickerItems.length > 0 ? (
                <Link
                  key={activeTickerIndex}
                  to={`/post/${tickerItems[activeTickerIndex]?.slug}`}
                  className="tk-ticker-swap inline-block hover:underline"
                >
                  {tickerItems[activeTickerIndex]?.title}
                </Link>
              ) : (
                <span className="text-white/75">
                  {settings?.tickerText?.trim() || 'Pakistan & global newsroom'}
                </span>
              )}
            </div>
          </div>

          {/* Right: Carousel Arrows & Date */}
          <div className="flex items-center gap-3 text-white/60 shrink-0">
            <div
              className={`hidden lg:flex items-center gap-2 text-xs font-medium text-white/50 ${
                tickerItems.length > 1 ? 'border-r border-white/10 pr-3' : ''
              }`}
            >
              <span>{todayFormatted}</span>
            </div>
            {tickerItems.length > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrevTicker}
                  aria-label="Previous headline"
                  className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleNextTicker}
                  aria-label="Next headline"
                  className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Main Aurora Navigation Bar (Midnight Indigo with Glassmorphism) */}
      <header className="sticky top-0 z-40 bg-[#130D2B]/95 backdrop-blur-xl border-b border-white/10 text-white shadow-xl">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 h-[76px] flex items-center justify-between gap-6">
          {/* Brand Wordmark */}
          <Link
            to="/"
            className="flex items-center shrink-0 py-1 whitespace-nowrap group focus:outline-none"
            ariaLabel="Trend Khabar Home"
          >
            <BrandLogo variant="header" />
          </Link>

          {/* Center Navigation Links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden xl:flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]"
          >
            <Link
              to="/"
              className={`px-4 py-1.5 rounded-full text-sm font-bold transition-all ${
                isHome
                  ? 'glass-pill-active'
                  : 'text-white/80 hover:text-white hover:bg-white/8'
              }`}
            >
              Home
            </Link>

            {navItems.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={`${item.label}-${item.href}`}
                  to={item.href}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-sm transition-all whitespace-nowrap ${
                    active
                      ? 'text-white font-bold bg-white/10 border border-white/20'
                      : 'text-white/80 hover:text-white hover:bg-white/6'
                  }`}
                >
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Action Icons: Submit Article CTA, Search, Notifications, Hamburger */}
          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              to="/submit-article"
              className={`hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold tracking-wide whitespace-nowrap transition-all ${
                pathname === '/submit-article'
                  ? 'aurora-cta-btn ring-2 ring-white/40'
                  : 'aurora-cta-btn'
              }`}
            >
              <PenLine className="w-3.5 h-3.5 shrink-0" />
              <span>Submit Article</span>
            </Link>

            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              className="w-10 h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Search articles"
            >
              <Search className="w-5 h-5" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                className="w-10 h-10 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#F62970] ring-2 ring-[#130D2B]" />
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl glass-panel-dark p-4 shadow-2xl z-50 text-white animate-in fade-in slide-in-from-top-2">
                  <div className="flex items-center justify-between pb-2 border-b border-white/10 text-xs font-bold uppercase tracking-wider text-[#FF9138]">
                    <span>Editorial Dispatches</span>
                    <button
                      type="button"
                      onClick={() => setNotificationsOpen(false)}
                      className="text-white/50 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="py-2 space-y-2 text-xs">
                    <p className="text-white/90 font-medium">
                      {categories.length > 0
                        ? `Active coverage across ${categories.length} ${categories.length === 1 ? 'desk' : 'desks'}.`
                        : 'Independent reporting from the Trend Khabar newsroom.'}
                    </p>
                    <Link
                      to="/latest"
                      onClick={() => setNotificationsOpen(false)}
                      className="inline-block text-[#F62970] hover:underline font-bold text-[11px]"
                    >
                      Browse Latest Articles →
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="xl:hidden w-10 h-10 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>

        {/* Expandable Frosted Glass Search Interface */}
        {searchOpen && (
          <div className="border-t border-white/10 bg-[#130D2B]/98 backdrop-blur-2xl py-4 shadow-2xl animate-in fade-in">
            <form
              onSubmit={handleSearchSubmit}
              className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 flex items-center gap-3"
            >
              <Search className="w-5 h-5 text-[#F62970] shrink-0" />
              <input
                type="search"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search headlines, topics, categories, or journalists..."
                className="flex-1 bg-white/5 border border-white/15 rounded-full px-5 py-3 text-[16px] text-white placeholder:text-white/40 focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
              />
              <button
                type="submit"
                className="px-6 py-3 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer shrink-0"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-2 text-white/50 hover:text-white cursor-pointer"
                aria-label="Close search"
              >
                <X className="w-6 h-6" />
              </button>
            </form>
          </div>
        )}

        {/* Responsive Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="xl:hidden border-t border-white/10 bg-[#130D2B]/98 backdrop-blur-2xl px-6 py-6 space-y-6 max-h-[85vh] overflow-y-auto">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search dispatches & topics..."
                className="flex-1 bg-white/5 border border-white/15 rounded-full px-4 py-2.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-[#F62970]"
              />
              <button
                type="submit"
                className="px-5 py-2.5 text-xs font-bold rounded-full aurora-cta-btn"
              >
                Go
              </button>
            </form>

            <Link
              to="/submit-article"
              onClick={() => setMobileMenuOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold uppercase tracking-wider rounded-full aurora-cta-btn"
            >
              <PenLine className="w-4 h-4" />
              <span>Submit Article</span>
            </Link>

            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#F62970] pb-2 border-b border-white/10">
                Editorial Navigation
              </div>
              <Link
                to="/"
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 text-base font-bold text-white hover:text-[#F62970]"
              >
                Home Frontpage
              </Link>
              <Link
                to="/latest"
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 text-base font-bold text-white hover:text-[#F62970]"
              >
                Latest Dispatches
              </Link>
              <Link
                to="/trending"
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 text-base font-bold text-[#FF9138] hover:text-[#F62970]"
              >
                🔥 Trending Atelier
              </Link>
              {categories.map((cat) => (
                <Link
                  key={cat.id}
                  to={`/category/${cat.slug}`}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block py-2 text-sm font-medium text-white/80 hover:text-white"
                >
                  {cat.name}
                </Link>
              ))}
            </div>

            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center gap-4 text-xs text-white/60">
              <Link to="/about" onClick={() => setMobileMenuOpen(false)} className="hover:text-white">
                About Us
              </Link>
              <Link to="/contact" onClick={() => setMobileMenuOpen(false)} className="hover:text-white">
                Contact Desk
              </Link>
              <Link to="/privacy-policy" onClick={() => setMobileMenuOpen(false)} className="hover:text-white">
                Privacy
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* Top Website Sponsored Banner */}
      <div className="max-w-[1400px] w-full mx-auto px-4 sm:px-6 lg:px-10">
        <AdSlot variant="top-banner" className="pt-4 pb-1" />
      </div>

      {/* Main Content Area */}
      <main className="flex-1">{children}</main>

      {/* 3. Luxury Aurora Footer */}
      <footer className="bg-[#100B24] text-white mt-24 border-t border-white/10 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-20"
          style={{
            background:
              'radial-gradient(circle at 10% 90%, rgba(246, 41, 112, 0.4) 0%, transparent 50%), radial-gradient(circle at 90% 10%, rgba(24, 199, 201, 0.3) 0%, transparent 50%)',
          }}
        />

        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 py-16 relative z-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-12 border-b border-white/10">
            {/* Col 1: Brand & Mission */}
            <div className="md:col-span-4 space-y-4">
              <Link to="/" className="inline-block py-1" ariaLabel="Trend Khabar Home">
                <BrandLogo variant="footer" />
              </Link>
              <p className="text-[15px] text-white/70 leading-relaxed max-w-sm">
                {settings?.footerAbout ||
                  'An independent digital newsroom covering Pakistan affairs, economy, policy, technology, and major global trends with clear sourcing and practical context.'}
              </p>
              <div className="text-sm text-white/60">
                Editorial Desk:{' '}
                <a
                  href={`mailto:${sanitizePublicEmail(settings?.contactEmail)}`}
                  className="text-[#FF9138] font-bold hover:underline"
                >
                  {sanitizePublicEmail(settings?.contactEmail)}
                </a>
              </div>
            </div>

            {/* Col 2: Categories */}
            <div className="md:col-span-4">
              <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F62970] mb-5">
                Editorial Desks
              </h3>
              <div className="grid grid-cols-2 gap-y-3 gap-x-6 text-sm">
                <Link to="/trending" className="text-white font-bold hover:text-[#FF9138]">
                  🔥 Trending Atelier
                </Link>
                <Link to="/latest" className="text-white/85 font-semibold hover:text-white">
                  Latest Archive
                </Link>
                {categories.map((cat) => (
                  <Link
                    key={cat.id}
                    to={`/category/${cat.slug}`}
                    className="text-white/70 hover:text-white transition-colors"
                  >
                    {cat.name}
                  </Link>
                ))}
              </div>
            </div>

            {/* Col 3: Publication Links */}
            <div className="md:col-span-2">
              <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F62970] mb-5">
                Publication
              </h3>
              <ul className="space-y-3 text-sm">
                {footerNav.map((item) => (
                  <li key={item.id}>
                    <Link to={item.href} className="text-white/70 hover:text-white transition-colors">
                      {item.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link to="/search" className="text-white/70 hover:text-white transition-colors">
                    Archive Search
                  </Link>
                </li>
                <li>
                  <Link to="/submit-article" className="text-white/70 hover:text-white transition-colors">
                    Submit Article
                  </Link>
                </li>
              </ul>
            </div>

            {/* Col 4: Connect (only shown when real social links are configured; Admin Login intentionally removed) */}
            {hasSocialLinks && (
              <div className="md:col-span-2">
                <h3 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F62970] mb-5">
                  Connect
                </h3>
                <ul className="space-y-3 text-sm">
                  {socialXUrl && (
                    <li>
                      <a
                        href={socialXUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-white/70 hover:text-white transition-colors"
                      >
                        X (Twitter)
                      </a>
                    </li>
                  )}
                  {socialLinkedInUrl && (
                    <li>
                      <a
                        href={socialLinkedInUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-white/70 hover:text-white transition-colors"
                      >
                        LinkedIn
                      </a>
                    </li>
                  )}
                  {socialYouTubeUrl && (
                    <li>
                      <a
                        href={socialYouTubeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-white/70 hover:text-white transition-colors"
                      >
                        YouTube
                      </a>
                    </li>
                  )}
                </ul>
              </div>
            )}
          </div>

          {/* Bottom Copyright and Legal */}
          <div className="pt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-white/50">
            <p>© {currentYear} {cleanSiteName}. All rights reserved.</p>
            <div className="flex flex-wrap items-center gap-6">
              <Link to="/about" className="hover:text-white">About Us</Link>
              <Link to="/editorial-policy" className="hover:text-white">Editorial Policy</Link>
              <Link to="/contact" className="hover:text-white">Contact</Link>
              <Link to="/privacy-policy" className="hover:text-white">Privacy Policy</Link>
              <Link to="/terms" className="hover:text-white">Terms</Link>
              <Link to="/disclaimer" className="hover:text-white">Disclaimer</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
