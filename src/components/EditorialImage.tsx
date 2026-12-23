import { useEffect, useState } from 'react';
import { Newspaper } from 'lucide-react';
import { normalizeAssetUrl } from '../lib/sharedUtils.ts';

interface EditorialImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  aspectClass?: string;
  priority?: boolean;
  surface?: 'light' | 'dark';
  width?: number;
  height?: number;
  compact?: boolean;
  imgClassName?: string;
}

export function EditorialImage({
  src,
  alt,
  className = '',
  aspectClass = 'aspect-[4/3]',
  priority = false,
  surface = 'light',
  width = 1200,
  height = 675,
  compact = false,
  imgClassName = '',
}: EditorialImageProps) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = normalizeAssetUrl(src);

  useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  if (!resolvedSrc || failed) {
    const isDark = surface === 'dark';
    if (compact) {
      return (
        <div
          aria-label={alt || 'Trend Khabar'}
          className={`${aspectClass} ${className} ${
            isDark
              ? 'bg-white/10 text-white/70 border border-white/10'
              : 'bg-[#F5F4FA] text-[#6a24d2]/70 border border-black/8'
          } flex items-center justify-center`}
        >
          <Newspaper className="w-5 h-5" strokeWidth={1.5} />
        </div>
      );
    }
    return (
      <div
        className={`${aspectClass} ${className} bg-[#FFFFFF] border border-[#E5E7EB] text-[#4B5563] flex flex-col items-center justify-center p-6 text-center`}
      >
        <Newspaper
          className="w-8 h-8 mb-2 text-[#6a24d2]/60"
          strokeWidth={1.5}
        />
        <span className="font-semibold text-sm max-w-[24ch] line-clamp-2 text-[#111111]">
          {alt || 'Trend Khabar'}
        </span>
      </div>
    );
  }

  return (
    <div
      className={
        compact
          ? `${aspectClass} overflow-hidden ${surface === 'dark' ? 'bg-white/10' : 'bg-black/5'} ${className}`
          : `${aspectClass} overflow-hidden bg-[#FFFFFF] border border-[#E5E7EB] ${className}`
      }
    >
      <img
        src={resolvedSrc}
        alt={alt}
        width={width}
        height={height}
        referrerPolicy="no-referrer"
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        fetchPriority={priority ? 'high' : 'auto'}
        onError={() => setFailed(true)}
        className={
          imgClassName ||
          'w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]'
        }
      />
    </div>
  );
}
