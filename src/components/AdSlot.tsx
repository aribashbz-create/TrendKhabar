interface AdSlotProps {
  variant: 'leaderboard' | 'sidebar-rect' | 'sidebar-tall' | 'in-article';
  className?: string;
}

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
      aria-label="Advertisement slot"
      className={`rounded-3xl border border-black/6 bg-white/80 backdrop-blur-md flex flex-col items-center justify-center px-4 py-4 text-center shadow-xs ${dimensions} ${className}`}
    >
      <span className="font-tabular text-[10px] font-bold uppercase tracking-[0.22em] text-[#777489] px-3 py-0.5 rounded-full bg-black/[0.04]">
        Advertisement
      </span>
      <span className="font-sans italic text-xs text-[#777489]/75 mt-1.5">
        Editorial Partner Showcase
      </span>
    </aside>
  );
}
