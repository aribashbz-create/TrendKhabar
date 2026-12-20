interface BrandLogoProps {
  className?: string;
  variant?: 'header' | 'footer' | 'admin-sidebar' | 'admin-auth' | 'compact' | 'hero';
  alt?: string;
}

export function BrandLogo({
  className = '',
  variant = 'header',
  alt = 'Trend Khabar',
}: BrandLogoProps) {
  let sizeClass = 'h-10 sm:h-12 w-auto max-w-[220px] sm:max-w-[280px] object-contain';

  if (variant === 'footer') {
    sizeClass = 'h-11 sm:h-13 w-auto max-w-[240px] sm:max-w-[300px] object-contain';
  } else if (variant === 'admin-sidebar') {
    sizeClass = 'h-9 w-auto max-w-[190px] object-contain';
  } else if (variant === 'admin-auth') {
    sizeClass = 'h-12 w-auto max-w-[240px] object-contain mx-auto';
  } else if (variant === 'compact') {
    sizeClass = 'h-8 w-auto max-w-[160px] object-contain';
  } else if (variant === 'hero') {
    sizeClass = 'h-16 sm:h-20 w-auto max-w-[340px] object-contain mx-auto';
  }

  return (
    <img
      src="/Khabar-01.png"
      alt={alt}
      width={1200}
      height={321}
      loading="eager"
      decoding="async"
      className={`${sizeClass} ${className}`.trim()}
    />
  );
}
