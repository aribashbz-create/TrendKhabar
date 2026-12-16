import { useState } from 'react';
import { ArrowLeft, Compass, Flame, HelpCircle, Search } from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import { useRouter } from '../lib/router.tsx';
import type { BootstrapData } from '../types/news.ts';

export function NotFoundPage({ bootstrap }: { bootstrap: BootstrapData | null }) {
  const { navigate } = useRouter();
  const [searchQuery, setSearchQuery] = useState('');

  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';
  const categories = bootstrap?.categories || [];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      navigate('/search');
    }
  };

  return (
    <div className="bg-[#F5F4FA] text-[#17152B] min-h-[70vh] pb-24">
      <SeoHead
        title={`404 — Page Not Found | ${siteName}`}
        description="The requested news report, category, or page could not be located on Trend Khabar."
        canonicalPath="/404"
        noIndex
      />

      {/* Header Banner */}
      <section className="aurora-hero-backdrop text-white pt-14 pb-16 px-4 sm:px-6 lg:px-10 border-b border-white/10 relative overflow-hidden">
        <div className="max-w-[800px] mx-auto text-center relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 text-white text-xs font-bold uppercase tracking-wider mb-5 backdrop-blur-md border border-white/15">
            <HelpCircle className="w-4 h-4 text-[#F62970]" />
            <span>404 Dispatch Error</span>
          </div>

          <h1 className="font-headline text-[38px] sm:text-[52px] font-black leading-[1.08] tracking-[-0.03em] text-white mb-4">
            Page Not <span className="aurora-text-gradient">Found</span>
          </h1>

          <p className="text-base sm:text-lg text-white/80 max-w-xl mx-auto leading-relaxed mb-8">
            The article, investigative dispatch, or editorial page you are looking for may have been archived, renamed, or moved.
          </p>

          {/* Quick Search */}
          <form
            onSubmit={handleSearchSubmit}
            className="max-w-md mx-auto flex items-center bg-white/10 border border-white/20 rounded-full p-1.5 backdrop-blur-md focus-within:border-[#F62970] focus-within:ring-2 focus-within:ring-[#F62970]/30 transition-all"
          >
            <div className="pl-3.5 pr-2 text-white/60">
              <Search className="w-5 h-5" />
            </div>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search news, topics, or journalists..."
              className="w-full bg-transparent text-sm text-white placeholder:text-white/40 focus:outline-none py-2 pr-2"
            />
            <button
              type="submit"
              className="aurora-cta-btn px-5 py-2 rounded-full text-xs font-bold uppercase tracking-wider text-white shrink-0 cursor-pointer"
            >
              Search
            </button>
          </form>
        </div>
      </section>

      {/* Helpful Navigation & Categories */}
      <div className="max-w-[800px] mx-auto px-4 sm:px-6 pt-12">
        <div className="aurora-card p-8 sm:p-10 text-center space-y-6">
          <h2 className="font-headline text-[22px] sm:text-[26px] font-extrabold text-[#17152B]">
            Where would you like to go next?
          </h2>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-bold uppercase tracking-wider text-white aurora-cta-btn cursor-pointer shadow-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Front Page</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/trending')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-bold uppercase tracking-wider text-[#17152B] bg-white border border-black/10 hover:border-[#F62970] hover:text-[#F62970] transition-colors cursor-pointer shadow-xs"
            >
              <Flame className="w-4 h-4 text-[#F62970]" />
              <span>Trending Desk</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/search')}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-bold uppercase tracking-wider text-[#17152B] bg-white border border-black/10 hover:border-[#6a24d2] hover:text-[#6a24d2] transition-colors cursor-pointer shadow-xs"
            >
              <Compass className="w-4 h-4 text-[#6a24d2]" />
              <span>Explore Archive</span>
            </button>
          </div>

          {categories.length > 0 && (
            <div className="pt-6 border-t border-black/8">
              <p className="text-xs font-bold uppercase tracking-wider text-[#777489] mb-4">
                Popular Coverage Desks
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => navigate(`/category/${cat.slug}`)}
                    className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[#F5F4FA] text-[#17152B] hover:bg-[#6a24d2]/10 hover:text-[#6a24d2] transition-colors cursor-pointer"
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
