import { useEffect, useState } from 'react';
import { getActiveSponsorBanners, normalizeAssetUrl } from '../lib/newsStore.ts';
import type { SponsorBanner, SponsorPlacement } from '../types/news.ts';

interface AdSlotProps {
  variant: SponsorPlacement;
  className?: string;
}

/**
 * AdSense Auto Ads remain loaded globally from index.html.
 * Manual placements render an active direct sponsor banner when configured in
 * Admin → Settings → Direct Sponsors, and stay unrendered otherwise so readers
 * never see empty placeholder boxes.
 */
export function AdSlot({ variant, className = '' }: AdSlotProps) {
  const [banner, setBanner] = useState<SponsorBanner | null>(null);

  useEffect(() => {
    let active = true;
    void getActiveSponsorBanners().then((items) => {
      if (!active) return;
      const match = items.find((item) => item.placement === variant) || null;
      setBanner(match);
    });
    return () => {
      active = false;
    };
  }, [variant]);

  if (!banner) {
    return null;
  }

  const imageSrc = normalizeAssetUrl(banner.imageUrl);
  const aspectClass =
    variant === 'leaderboard'
      ? 'aspect-[728/90] max-h-[120px]'
      : variant === 'in-article'
        ? 'aspect-[16/5] max-h-[200px]'
        : variant === 'sidebar-tall'
          ? 'aspect-[300/600] max-h-[420px]'
          : 'aspect-[6/5] max-h-[280px]';

  return (
    <aside
      aria-label={`${banner.badgeText || 'Sponsored'}: ${banner.title}`}
      data-ad-placement={variant}
      className={`w-full ${variant === 'in-article' ? 'my-9' : ''} ${className}`}
    >
      <a
        href={banner.targetUrl}
        target="_blank"
        rel="sponsored noopener noreferrer"
        className="group block overflow-hidden rounded-2xl border border-black/8 bg-white shadow-sm hover:shadow-md transition-shadow"
      >
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-black/6 bg-[#FAF9FD]">
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#777489]">
            {banner.badgeText || 'Sponsored'}
          </span>
          <span className="text-[11px] font-medium text-[#777489] truncate max-w-[70%]">
            {banner.title}
          </span>
        </div>
        <div className={`w-full ${aspectClass} overflow-hidden bg-white`}>
          <img
            src={imageSrc}
            alt={banner.altText || banner.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
        </div>
      </a>
    </aside>
  );
}
