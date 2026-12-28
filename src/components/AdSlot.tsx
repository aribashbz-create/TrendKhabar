import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { normalizeAssetUrl } from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { SponsorBanner, SponsorPlacement } from '../types/news.ts';

interface AdSlotProps {
  variant: SponsorPlacement;
  className?: string;
}

function isSponsorBannerLiveClient(banner: SponsorBanner, nowMs = Date.now()): boolean {
  if (!banner.isActive) return false;
  if (banner.startAtMs && banner.startAtMs > nowMs) return false;
  if (banner.endAtMs && banner.endAtMs <= nowMs) return false;
  return true;
}

const PLACEHOLDER_SPONSOR_TITLE_RE = /^(?:ad\\s*slot|advertisement\\s*slot|placeholder|reserved)$/i;

function isUsableSponsorImageUrl(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.startsWith('//')) return false;
  if (value.startsWith('/')) return true;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function isUsableSponsorTargetUrl(raw: string): boolean {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Ignore legacy empty ad-slot records; only real, safe campaign creatives reach visitors. */
export function isRenderableSponsorBanner(banner: SponsorBanner, nowMs = Date.now()): boolean {
  const title = banner.title.trim();
  return (
    isSponsorBannerLiveClient(banner, nowMs) &&
    Boolean(title) &&
    !PLACEHOLDER_SPONSOR_TITLE_RE.test(title) &&
    isUsableSponsorImageUrl(banner.imageUrl) &&
    isUsableSponsorTargetUrl(banner.targetUrl)
  );
}

/**
 * AdSense Auto Ads remain deferred in index.html.
 * Manual sponsor placements hydrate synchronously from SSR activeSponsors when available,
 * reserve fixed aspect-ratio box geometry before image decode, and never pop in above
 * existing above-the-fold content after initial paint.
 */
export function AdSlot({ variant, className = '' }: AdSlotProps) {
  const ssrData = useSsrData();
  const { getActiveSponsorBanners } = usePublicRuntime();
  const ssrSponsors = ssrData?.bootstrap?.activeSponsors;
  const ssrMatch =
    ssrSponsors?.find(
      (item) => item.placement === variant && isRenderableSponsorBanner(item, ssrData?.nowMs),
    ) || null;
  const [banner, setBanner] = useState<SponsorBanner | null>(ssrMatch);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [banner?.imageUrl]);

  useEffect(() => {
    if (!getActiveSponsorBanners || ssrSponsors !== undefined) return;
    let active = true;
    let expiryTimer: number | undefined;

    void getActiveSponsorBanners()
      .then((items) => {
        if (!active) return;
        const match =
          items.find((item) => item.placement === variant && isRenderableSponsorBanner(item)) || null;
        // Avoid injecting a top-banner above <main> after initial load if SSR had no top-banner
        if (variant === 'top-banner' && !ssrMatch && match) {
          return;
        }
        setBanner(match);

        if (match?.endAtMs) {
          const msRemaining = match.endAtMs - Date.now();
          if (msRemaining > 0 && msRemaining <= 6 * 60 * 60 * 1000) {
            expiryTimer = window.setTimeout(() => {
              if (active) setBanner(null);
            }, msRemaining + 250);
          }
        }
      })
      .catch(() => {
        if (active) setBanner(null);
      });

    return () => {
      active = false;
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
    };
  }, [variant, getActiveSponsorBanners, ssrMatch, ssrSponsors]);

  if (!banner || imageFailed) {
    return null;
  }

  const imageSrc = normalizeAssetUrl(banner.imageUrl);
  const labelText = banner.advertiserName
    ? `${banner.advertiserName} · ${banner.title}`
    : banner.title;

  const dimensions =
    variant === 'top-banner'
      ? {
          outerClass: 'min-h-[119px] h-[119px] sm:min-h-[119px] sm:h-[119px]',
          aspectClass: 'aspect-[970/90] min-h-[90px] h-[90px] max-h-[90px]',
          w: 970,
          h: 90,
        }
      : variant === 'leaderboard'
        ? {
            outerClass: 'min-h-[119px] h-[119px]',
            aspectClass: 'aspect-[728/90] min-h-[90px] h-[90px] max-h-[90px]',
            w: 728,
            h: 90,
          }
        : variant === 'in-article'
          ? {
              outerClass: 'min-h-[189px]',
              aspectClass: 'aspect-[16/5] min-h-[160px] max-h-[250px]',
              w: 800,
              h: 250,
            }
          : variant === 'sidebar-tall'
            ? {
                outerClass: 'min-h-[329px]',
                aspectClass: 'aspect-[300/600] min-h-[300px] max-h-[600px]',
                w: 300,
                h: 600,
              }
            : {
                outerClass: 'min-h-[249px]',
                aspectClass: 'aspect-[6/5] min-h-[220px] max-h-[250px]',
                w: 300,
                h: 250,
              };

  return (
    <aside
      aria-label={`${banner.badgeText || 'Sponsored'}: ${labelText}`}
      data-ad-placement={variant}
      className={`w-full ${dimensions.outerClass} ${variant === 'in-article' ? 'my-9' : ''} ${className}`}
    >
      <a
        href={banner.targetUrl}
        target="_blank"
        rel="sponsored noopener noreferrer"
        className="tk-ad-surface group block h-full overflow-hidden rounded-2xl border border-black/8 bg-white shadow-sm"
      >
        <div className="relative z-[4] flex items-center justify-between gap-3 px-3 py-1.5 h-[29px] min-h-[29px] border-b border-black/6 bg-[#FAF9FD]">
          <span className="tk-ad-badge-shimmer text-[10px] font-bold uppercase tracking-widest text-[#777489] shrink-0">
            {banner.badgeText || 'Sponsored'}
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#777489] group-hover:text-[#17152B] truncate max-w-[75%] transition-colors">
            <span className="truncate">{labelText}</span>
            <ExternalLink className="tk-ad-ext-icon w-3 h-3 shrink-0 opacity-60" />
          </span>
        </div>
        <div className={`relative z-[1] w-full ${dimensions.aspectClass} overflow-hidden bg-white`}>
          <img
            src={imageSrc}
            alt={banner.altText || banner.title}
            width={dimensions.w}
            height={dimensions.h}
            loading={variant === 'top-banner' ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="tk-ad-media w-full h-full object-cover"
          />
        </div>
      </a>
    </aside>
  );
}
