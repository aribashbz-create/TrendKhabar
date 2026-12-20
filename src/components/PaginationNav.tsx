import { Link } from '../lib/router.tsx';

interface PaginationNavProps {
  page: number;
  totalPages: number;
  totalItems?: number;
  buildHref: (targetPage: number) => string;
}

export function PaginationNav({
  page,
  totalPages,
  totalItems,
  buildHref,
}: PaginationNavProps) {
  if (totalPages <= 1) return null;

  const pageNumbers: number[] = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, page + 2);
  if (start > 1) pageNumbers.push(1);
  for (let p = start; p <= end; p += 1) {
    if (!pageNumbers.includes(p)) pageNumbers.push(p);
  }
  if (end < totalPages) pageNumbers.push(totalPages);

  return (
    <nav
      aria-label="Pagination"
      className="pt-8 border-t border-black/8 flex flex-wrap items-center justify-between gap-4"
    >
      <span className="text-sm font-medium text-[#777489]">
        Page <strong className="text-[#17152B]">{page}</strong> of{' '}
        <strong className="text-[#17152B]">{totalPages}</strong>
        {typeof totalItems === 'number' ? ` (${totalItems} total)` : ''}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        {page > 1 ? (
          <Link
            to={buildHref(page - 1)}
            className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] shadow-xs transition-colors"
          >
            Previous
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] opacity-40 shadow-xs select-none"
          >
            Previous
          </span>
        )}

        {pageNumbers.map((p, idx) => {
          const prevNum = pageNumbers[idx - 1];
          const showEllipsis = idx > 0 && prevNum !== undefined && p - prevNum > 1;
          const isCurrent = p === page;
          return (
            <span key={p} className="inline-flex items-center gap-2">
              {showEllipsis && <span className="text-xs text-[#777489] px-1">…</span>}
              <Link
                to={buildHref(p)}
                ariaCurrent={isCurrent ? 'page' : undefined}
                className={`w-9 h-9 inline-flex items-center justify-center text-xs font-bold rounded-full border transition-colors shadow-xs ${
                  isCurrent
                    ? 'bg-[#F62970] border-[#F62970] text-white'
                    : 'bg-white border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970]'
                }`}
              >
                {p}
              </Link>
            </span>
          );
        })}

        {page < totalPages ? (
          <Link
            to={buildHref(page + 1)}
            className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] shadow-xs transition-colors"
          >
            Next
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-full bg-white border border-black/8 text-[#17152B] opacity-40 shadow-xs select-none"
          >
            Next
          </span>
        )}
      </div>
    </nav>
  );
}
