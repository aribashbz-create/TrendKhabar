import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  getActiveSponsorBanners,
  isSponsorBannerLiveNow,
  normalizeAssetUrl,
} from '../lib/newsStore.ts';
import type { SponsorBanner, SponsorPlacement } from '../types/news.ts';

interface AdSlotProps {
  variant: SponsorPlacement;
  className?: string;
}

/**
 * AdSense Auto Ads remain loaded globally from index.html.
 * Manual placements render the highest-priority active & in-schedule sponsor
 * banner configured in Admin → Ads & Sponsors, and stay unrendered when empty
 * or expired so readers never see dead placeholder boxes.
 */
export function AdSlot({ variant, className = '' }: AdSlotProps) {
  const [banner, setBanner] = useState<SponsorBanner | null>(null);

  useEffect(() => {
    let active = true;
    let expiryTimer: number | undefined;

    void getActiveSponsorBanners().then((items) => {
      if (!active) return;
      const match =
        items.find((item) => item.placement === variant && isSponsorBannerLiveNow(item)) || null;
      setBanner(match);

      if (match?.endAtMs) {
        const msRemaining = match.endAtMs - Date.now();
        // Auto-hide without requiring a page reload if a campaign expires within the next 6 hours.
        if (msRemaining > 0 && msRemaining <= 6 * 60 * 60 * 1000) {
          expiryTimer = window.setTimeout(() => {
            if (active) setBanner(null);
          }, msRemaining + 250);
        }
      }
    });

    return () => {
      active = false;
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
    };
  }, [variant]);

  if (!banner || !isSponsorBannerLiveNow(banner)) {
    return null;
  }

  const imageSrc = normalizeAssetUrl(banner.imageUrl);
  const labelText = banner.advertiserName
    ? `${banner.advertiserName} · ${banner.title}`
    : banner.title;

  const aspectClass =
    variant === 'top-banner'
      ? 'aspect-[970/90] sm:aspect-[10/1] max-h-[116px]'
      : variant === 'leaderboard'
        ? 'aspect-[728/90] max-h-[120px]'
        : variant === 'in-article'
          ? 'aspect-[16/5] max-h-[200px]'
          : variant === 'sidebar-tall'
            ? 'aspect-[300/600] max-h-[420px]'
            : 'aspect-[6/5] max-h-[280px]';

  return (
    <aside
      aria-label={`${banner.badgeText || 'Sponsored'}: ${labelText}`}
      data-ad-placement={variant}
      className={`w-full ${variant === 'in-article' ? 'my-9' : ''} ${className}`}
    >
      <a
        href={banner.targetUrl}
        target="_blank"
        rel="sponsored noopener noreferrer"
        className="group block overflow-hidden rounded-2xl border border-black/8 bg-white shadow-sm hover:shadow-md transition-all"
      >
        <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-black/6 bg-[#FAF9FD]">
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#777489] shrink-0">
            {banner.badgeText || 'Sponsored'}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#777489] group-hover:text-[#17152B] truncate max-w-[75%] transition-colors">
            <span className="truncate">{labelText}</span>
            <ExternalLink className="w-3 h-3 shrink-0 opacity-60 group-hover:opacity-100" />
          </span>
        </div>
        <div className={`w-full ${aspectClass} overflow-hidden bg-white`}>
          <img
            src={imageSrc}
            alt={banner.altText || banner.title}
            loading={variant === 'top-banner' ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover group-hover:scale-[1.015] transition-transform duration-300"
          />
        </div>
      </a>
    </aside>
  );
}
