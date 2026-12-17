interface AdSlotProps {
  variant: 'leaderboard' | 'sidebar-rect' | 'sidebar-tall' | 'in-article';
  className?: string;
}

/**
 * Auto Ads are loaded globally from the site document using the configured publisher ID.
 * Individual manual placements remain hidden until their own AdSense slot IDs are supplied.
 * Never display a fake ad or a placeholder that could be mistaken for an active ad unit.
 */
export function AdSlot({ variant, className = '' }: AdSlotProps) {
  const dimensions =
    variant === 'leaderboard'
      ? 'min-h-[90px] w-full'
      : variant === 'sidebar-tall'
        ? 'min-h-[280px] w-full'
        : variant === 'in-article'
          ? 'min-h-[100px] w-full my-9'
          : 'min-h-[240px] w-full';

  return (
    <aside
      aria-label="Advertisement placement reserved for future configuration"
      data-ad-placement={variant}
      className={`w-full ${dimensions} ${className}`}
      hidden
    />
  );
}
