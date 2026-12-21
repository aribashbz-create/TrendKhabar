import type { CSSProperties } from 'react';
import { ArrowUpRight, Clock, Flame } from 'lucide-react';
import { Link } from '../lib/router.tsx';
import {
  authorToSlug,
  cleanImageAltText,
  DEFAULT_PUBLIC_AUTHOR,
  formatEditorialDate,
} from '../lib/sharedUtils.ts';
import type { Article } from '../types/news.ts';
import { EditorialImage } from './EditorialImage.tsx';

export { formatEditorialDate };

// Category accent colors mapped to Aurora Pulse palette
function getCategoryColor(slug?: string) {
  switch (slug) {
    case 'pakistan':
      return { bg: 'bg-purple-50 text-purple-700 border-purple-200/60', badge: 'bg-[#9333EA] text-white' };
    case 'business':
      return { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200/60', badge: 'bg-[#10B981] text-white' };
    case 'technology':
      return { bg: 'bg-indigo-50 text-indigo-700 border-indigo-200/60', badge: 'bg-[#6366F1] text-white' };
    case 'world':
      return { bg: 'bg-cyan-50 text-cyan-700 border-cyan-200/60', badge: 'bg-[#06B6D4] text-white' };
    case 'sports':
      return { bg: 'bg-green-50 text-green-700 border-green-200/60', badge: 'bg-[#22C55E] text-white' };
    case 'entertainment':
      return { bg: 'bg-rose-50 text-rose-700 border-rose-200/60', badge: 'bg-[#F43F5E] text-white' };
    case 'health':
      return { bg: 'bg-pink-50 text-pink-700 border-pink-200/60', badge: 'bg-[#EC4899] text-white' };
    case 'opinion':
      return { bg: 'bg-amber-50 text-amber-800 border-amber-200/60', badge: 'bg-[#F59E0B] text-white' };
    default:
      return { bg: 'bg-pink-50 text-[#F62970] border-pink-200/60', badge: 'bg-[#F62970] text-white' };
  }
}

interface ArticleCardProps {
  article: Article;
  variant?:
    | 'standard'
    | 'compact'
    | 'featured'
    | 'horizontal'
    | 'cover-overlay'
    | 'editorial-split';
  surface?: 'light' | 'dark';
  showTrendingCountdown?: boolean;
  index?: number;
}

export function ArticleCard({
  article,
  variant = 'standard',
  surface = 'light',
  showTrendingCountdown = false,
  index = 0,
}: ArticleCardProps) {
  const dateLabel = formatEditorialDate(article.publishedAt || article.createdAt);
  const categoryName = article.category?.name || 'Dispatch';
  const categorySlug = article.category?.slug;
  const articleUrl = `/post/${article.slug}`;
  const authorUrl = `/author/${authorToSlug(article.authorName)}`;
  const authorAvatar = article.authorPhoto || DEFAULT_PUBLIC_AUTHOR.photo;
  const resolvedAlt = cleanImageAltText(article.featuredImageAlt, article.title);
  const catColors = getCategoryColor(categorySlug);
  const isDark = surface === 'dark';
  const staggerStyle = {
    '--tk-enter-delay': `${Math.min(Math.max(index, 0), 8) * 55}ms`,
  } as CSSProperties;
  const ambientSheenClass =
    article.isTrendingActive || variant === 'cover-overlay' || variant === 'editorial-split'
      ? 'tk-card-sheen-ambient'
      : '';

  // 1. Compact Item (Used in Floating Editor's Picks & Sidebars)
  if (variant === 'compact') {
    return (
      <article
        style={staggerStyle}
        className={`tk-card-enter group flex items-start gap-3.5 py-3.5 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:translate-x-1 ${isDark ? 'border-b border-white/10 last:border-b-0' : 'border-b border-black/6 last:border-b-0'}`}
      >
        {/* Rounded thumbnail */}
        <Link to={articleUrl} className="shrink-0 w-20 h-16 rounded-xl overflow-hidden relative group/img bg-black/10">
          <img
            src={article.featuredImage}
            alt={resolvedAlt}
            width={80}
            height={64}
            className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-110"
            loading="lazy"
            decoding="async"
          />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1 text-[11px]">
            <span className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-wider text-[10px] ${isDark ? catColors.badge : catColors.bg}`}>
              {categoryName}
            </span>
            <span className={`inline-flex items-center gap-1 font-medium ${isDark ? 'text-white/60' : 'text-[#777489]'}`}>
              <Clock className="w-3 h-3 text-[#F62970]" />
              {article.readingTimeMinutes} min read
            </span>
          </div>

          <Link
            to={articleUrl}
            className={`font-headline text-[15px] font-bold leading-[1.3] line-clamp-2 transition-colors ${
              isDark
                ? 'text-white group-hover:text-[#FF9138]'
                : 'text-[#17152B] group-hover:text-[#F62970]'
            }`}
          >
            {article.title}
          </Link>
        </div>
      </article>
    );
  }

  // 2. Editorial Horizontal Card (Used in Archive & Latest feeds)
  if (variant === 'horizontal') {
    return (
      <article
        style={staggerStyle}
        className="tk-card-enter group grid grid-cols-1 sm:grid-cols-12 gap-5 sm:gap-6 py-6 border-b border-black/8 items-center transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] hover:translate-x-0.5"
      >
        <div className="sm:col-span-4 rounded-2xl overflow-hidden aspect-[16/10] bg-black/5 relative">
          <Link to={articleUrl} className="block w-full h-full overflow-hidden">
            <EditorialImage
              src={article.featuredImage}
              alt={resolvedAlt}
              aspectClass="aspect-[16/10]"
              width={800}
              height={500}
            />
          </Link>
        </div>

        <div className="sm:col-span-8 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
              <span className={`px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider text-[11px] border ${catColors.bg}`}>
                {categoryName}
              </span>
              {article.isTrendingActive && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F62970]/10 text-[#F62970] font-bold text-[11px]">
                  <Flame className="w-3.5 h-3.5" />
                  Trending
                </span>
              )}
              {dateLabel && (
                <span className="text-[#777489] font-medium">{dateLabel}</span>
              )}
              <span className="text-[#777489]/40" aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#777489] font-medium">
                <Clock className="w-3.5 h-3.5 text-[#F62970]" />
                {article.readingTimeMinutes} min read
              </span>
            </div>

            <Link
              to={articleUrl}
              className="font-headline block text-[20px] sm:text-[23px] font-extrabold leading-[1.24] text-[#17152B] group-hover:text-[#F62970] transition-colors mb-2"
            >
              {article.title}
            </Link>

            <p className="text-[15px] sm:text-[16px] text-[#777489] leading-relaxed line-clamp-2">
              {article.excerpt}
            </p>
          </div>

          <div className="mt-3.5 pt-3 border-t border-black/6 flex items-center justify-between text-xs text-[#777489] font-medium">
            <span className="inline-flex items-center gap-2 min-w-0">
              <img
                src={authorAvatar}
                alt={article.authorName}
                width={20}
                height={20}
                loading="lazy"
                decoding="async"
                className="w-5 h-5 rounded-full object-cover border border-black/10 shrink-0"
              />
              <span className="truncate">
                By{' '}
                <Link to={authorUrl} className="text-[#17152B] font-bold hover:text-[#F62970] hover:underline">
                  {article.authorName}
                </Link>
              </span>
            </span>
            <span className="font-tabular">{article.viewsCount.toLocaleString('en-US')} views</span>
          </div>
        </div>
      </article>
    );
  }

  // 3. Editorial Split Card (Magazine hero style)
  if (variant === 'editorial-split') {
    return (
      <article
        style={staggerStyle}
        className={`tk-card-enter tk-card-sheen ${ambientSheenClass} group grid grid-cols-1 lg:grid-cols-12 gap-0 aurora-card overflow-hidden items-stretch`}
      >
        <div className="lg:col-span-7 overflow-hidden relative min-h-[300px]">
          <Link to={articleUrl} className="block w-full h-full">
            <EditorialImage
              src={article.featuredImage}
              alt={resolvedAlt}
              aspectClass="aspect-[16/10] lg:h-full"
              width={1000}
              height={625}
            />
          </Link>
        </div>

        <div className="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between bg-white">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-3 text-xs">
              <span className={`px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider text-[11px] border ${catColors.bg}`}>
                {categoryName}
              </span>
              {article.isTrendingActive && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F62970]/10 text-[#F62970] font-bold text-[11px]">
                  <Flame className="w-3.5 h-3.5" />
                  Trending
                </span>
              )}
              {dateLabel && <span className="text-[#777489]">{dateLabel}</span>}
            </div>

            <Link
              to={articleUrl}
              className="font-headline block text-[24px] lg:text-[28px] font-extrabold leading-[1.2] text-[#17152B] group-hover:text-[#F62970] transition-colors mb-3"
            >
              {article.title}
            </Link>

            <p className="text-[16px] text-[#777489] leading-relaxed line-clamp-3">
              {article.excerpt}
            </p>
          </div>

          <div className="mt-6 pt-4 border-t border-black/8 flex items-center justify-between text-xs text-[#777489] font-medium">
            <span className="inline-flex items-center gap-2 min-w-0">
              <img
                src={authorAvatar}
                alt={article.authorName}
                width={20}
                height={20}
                loading="lazy"
                decoding="async"
                className="w-5 h-5 rounded-full object-cover border border-black/10 shrink-0"
              />
              <span className="truncate">
                By{' '}
                <Link to={authorUrl} className="text-[#17152B] font-bold hover:text-[#F62970] hover:underline">
                  {article.authorName}
                </Link>
              </span>
            </span>
            <span className="inline-flex items-center gap-1 font-semibold text-[#17152B]">
              <Clock className="w-3.5 h-3.5 text-[#F62970]" />
              {article.readingTimeMinutes} min read
            </span>
          </div>
        </div>
      </article>
    );
  }

  // 4. Dominant Cover Overlay Card
  if (variant === 'cover-overlay') {
    return (
      <article
        style={staggerStyle}
        className={`tk-card-enter tk-card-sheen ${ambientSheenClass} group aurora-card overflow-hidden p-6 sm:p-7 flex flex-col justify-between`}
      >
        <div className="space-y-4">
          <Link to={articleUrl} className="block rounded-2xl overflow-hidden aspect-[16/9] relative bg-black/5">
            <EditorialImage
              src={article.featuredImage}
              alt={resolvedAlt}
              aspectClass="aspect-[16/9]"
              width={1200}
              height={675}
              priority
            />
          </Link>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className={`px-3 py-0.5 rounded-full font-bold uppercase tracking-wider text-[11px] border ${catColors.bg}`}>
              {categoryName}
            </span>
            {article.isTrendingActive && (
              <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#F62970] text-white font-bold text-[11px] shadow-sm shadow-[#F62970]/30">
                <Flame className="w-3.5 h-3.5" />
                Trending
                {showTrendingCountdown && article.trendingRemainingDays > 0 ? ` · ${article.trendingRemainingDays}d` : ''}
              </span>
            )}
            {dateLabel && <span className="text-[#777489] font-medium">{dateLabel}</span>}
          </div>

          <Link
            to={articleUrl}
            className="font-headline block text-[26px] sm:text-[32px] font-extrabold leading-[1.16] text-[#17152B] group-hover:text-[#F62970] transition-colors"
          >
            {article.title}
          </Link>

          <p className="text-[16px] text-[#777489] leading-relaxed line-clamp-3">
            {article.excerpt}
          </p>
        </div>

        <div className="flex items-center justify-between pt-5 mt-5 border-t border-black/8 text-sm">
          <div className="flex items-center gap-2.5 text-xs text-[#777489]">
            <span className="inline-flex items-center gap-2">
              <img
                src={authorAvatar}
                alt={article.authorName}
                width={22}
                height={22}
                loading="lazy"
                decoding="async"
                className="w-[22px] h-[22px] rounded-full object-cover border border-black/10 shrink-0"
              />
              <span>
                By{' '}
                <Link to={authorUrl} className="text-[#17152B] font-bold hover:text-[#F62970] hover:underline">
                  {article.authorName}
                </Link>
              </span>
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 font-semibold text-[#17152B]">
              <Clock className="w-3.5 h-3.5 text-[#F62970]" />
              {article.readingTimeMinutes} min read
            </span>
          </div>

          <Link
            to={articleUrl}
            className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-[#F62970] group-hover:text-[#FF9138] transition-colors"
          >
            <span>{categoryName} Report</span>
            <ArrowUpRight className="w-4 h-4 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </div>
      </article>
    );
  }

  // 5. Standard Card (Default Feed Card)
  return (
    <article
      style={staggerStyle}
      className={`tk-card-enter tk-card-sheen ${ambientSheenClass} group aurora-card overflow-hidden flex flex-col p-5 h-full`}
    >
      <Link to={articleUrl} className="block rounded-2xl overflow-hidden aspect-[16/10] mb-4 bg-black/5 relative">
        <EditorialImage
          src={article.featuredImage}
          alt={resolvedAlt}
          aspectClass="aspect-[16/10]"
          width={800}
          height={500}
        />
      </Link>

      <div className="flex flex-wrap items-center gap-2 mb-2.5 text-xs">
        <span className={`px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider text-[11px] border ${catColors.bg}`}>
          {categoryName}
        </span>
        {article.isTrendingActive && (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F62970]/10 text-[#F62970] font-bold text-[11px]">
            <Flame className="w-3 h-3" />
            Trending
          </span>
        )}
        <span className="inline-flex items-center gap-1 text-[#777489] font-medium text-[11px] ml-auto">
          <Clock className="w-3 h-3 text-[#F62970]" />
          {article.readingTimeMinutes} min
        </span>
      </div>

      <Link
        to={articleUrl}
        className={`font-headline block font-extrabold text-[#17152B] group-hover:text-[#F62970] transition-colors mb-2.5 ${
          variant === 'featured'
            ? 'text-[24px] lg:text-[28px] leading-[1.2]'
            : 'text-[19px] sm:text-[21px] leading-[1.26]'
        }`}
      >
        {article.title}
      </Link>

      <p className="text-[15px] text-[#777489] leading-relaxed line-clamp-2 mb-4">
        {article.excerpt}
      </p>

      <div className="mt-auto pt-3 border-t border-black/6 text-xs text-[#777489] flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 min-w-0">
          <img
            src={authorAvatar}
            alt={article.authorName}
            width={20}
            height={20}
            loading="lazy"
            decoding="async"
            className="w-5 h-5 rounded-full object-cover border border-black/10 shrink-0"
          />
          <span className="truncate">
            By{' '}
            <Link to={authorUrl} className="text-[#17152B] font-bold hover:text-[#F62970] hover:underline">
              {article.authorName}
            </Link>
          </span>
        </span>
        {dateLabel && <span className="shrink-0">{dateLabel}</span>}
      </div>
    </article>
  );
}
