import { useMemo, useState } from 'react';

export interface CountryVisitDatum {
  country: string;
  countryCode: string;
  visits: number;
  sharePct: number;
}

interface CountryRegionBox {
  code: string;
  label: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  check?: (col: number, row: number) => boolean;
}

const COLS = 56;
const ROWS = 28;

const COUNTRY_REGIONS: CountryRegionBox[] = [
  { code: 'CA', label: 'Canada', xMin: 5, xMax: 16, yMin: 3, yMax: 7 },
  {
    code: 'US',
    label: 'United States',
    xMin: 6,
    xMax: 16,
    yMin: 8,
    yMax: 11,
    check: (c, r) => !(c > 15 && r > 10),
  },
  { code: 'US', label: 'United States (Alaska)', xMin: 3, xMax: 5, yMin: 4, yMax: 5 },
  { code: 'MX', label: 'Mexico', xMin: 8, xMax: 12, yMin: 12, yMax: 14 },
  { code: 'CO', label: 'Colombia', xMin: 13, xMax: 15, yMin: 15, yMax: 16 },
  { code: 'BR', label: 'Brazil', xMin: 15, xMax: 20, yMin: 16, yMax: 21 },
  { code: 'PE', label: 'Peru', xMin: 13, xMax: 14, yMin: 17, yMax: 19 },
  { code: 'AR', label: 'Argentina', xMin: 14, xMax: 17, yMin: 20, yMax: 25 },
  { code: 'GL', label: 'Greenland', xMin: 18, xMax: 22, yMin: 2, yMax: 5 },
  { code: 'GB', label: 'United Kingdom', xMin: 24, xMax: 25, yMin: 6, yMax: 8 },
  { code: 'IE', label: 'Ireland', xMin: 23, xMax: 23, yMin: 7, yMax: 8 },
  { code: 'NO', label: 'Norway', xMin: 27, xMax: 28, yMin: 3, yMax: 5 },
  { code: 'SE', label: 'Sweden', xMin: 29, xMax: 30, yMin: 3, yMax: 6 },
  { code: 'FR', label: 'France', xMin: 25, xMax: 27, yMin: 8, yMax: 9 },
  { code: 'ES', label: 'Spain', xMin: 24, xMax: 26, yMin: 10, yMax: 11 },
  { code: 'DE', label: 'Germany', xMin: 28, xMax: 29, yMin: 7, yMax: 9 },
  { code: 'IT', label: 'Italy', xMin: 28, xMax: 29, yMin: 10, yMax: 11 },
  { code: 'PL', label: 'Poland', xMin: 30, xMax: 31, yMin: 7, yMax: 8 },
  { code: 'UA', label: 'Ukraine', xMin: 31, xMax: 33, yMin: 8, yMax: 9 },
  { code: 'RU', label: 'Russia', xMin: 32, xMax: 50, yMin: 3, yMax: 7 },
  { code: 'MA', label: 'Morocco', xMin: 24, xMax: 26, yMin: 12, yMax: 13 },
  { code: 'EG', label: 'Egypt', xMin: 30, xMax: 32, yMin: 12, yMax: 14 },
  { code: 'NG', label: 'Nigeria', xMin: 27, xMax: 29, yMin: 15, yMax: 16 },
  { code: 'DZ', label: 'Algeria', xMin: 25, xMax: 29, yMin: 12, yMax: 14 },
  { code: 'KE', label: 'Kenya', xMin: 32, xMax: 33, yMin: 16, yMax: 18 },
  { code: 'CD', label: 'Congo', xMin: 29, xMax: 31, yMin: 16, yMax: 18 },
  { code: 'ZA', label: 'South Africa', xMin: 29, xMax: 32, yMin: 21, yMax: 24 },
  { code: 'TR', label: 'Turkey', xMin: 31, xMax: 34, yMin: 10, yMax: 11 },
  { code: 'SA', label: 'Saudi Arabia', xMin: 33, xMax: 35, yMin: 12, yMax: 15 },
  { code: 'AE', label: 'United Arab Emirates', xMin: 36, xMax: 37, yMin: 13, yMax: 14 },
  { code: 'IR', label: 'Iran', xMin: 35, xMax: 37, yMin: 10, yMax: 12 },
  { code: 'PK', label: 'Pakistan', xMin: 38, xMax: 39, yMin: 11, yMax: 13 },
  { code: 'IN', label: 'India', xMin: 40, xMax: 42, yMin: 12, yMax: 16 },
  { code: 'BD', label: 'Bangladesh', xMin: 43, xMax: 43, yMin: 13, yMax: 14 },
  { code: 'KZ', label: 'Kazakhstan', xMin: 36, xMax: 40, yMin: 8, yMax: 9 },
  { code: 'CN', label: 'China', xMin: 41, xMax: 47, yMin: 8, yMax: 12 },
  { code: 'KR', label: 'South Korea', xMin: 48, xMax: 48, yMin: 9, yMax: 10 },
  { code: 'JP', label: 'Japan', xMin: 50, xMax: 51, yMin: 8, yMax: 11 },
  { code: 'TH', label: 'Thailand', xMin: 44, xMax: 45, yMin: 14, yMax: 16 },
  { code: 'VN', label: 'Vietnam', xMin: 46, xMax: 46, yMin: 14, yMax: 16 },
  { code: 'PH', label: 'Philippines', xMin: 49, xMax: 49, yMin: 14, yMax: 16 },
  { code: 'ID', label: 'Indonesia', xMin: 44, xMax: 49, yMin: 17, yMax: 18 },
  { code: 'AU', label: 'Australia', xMin: 46, xMax: 51, yMin: 20, yMax: 24 },
  { code: 'NZ', label: 'New Zealand', xMin: 53, xMax: 54, yMin: 24, yMax: 25 },
];

function findCountryForDot(col: number, row: number): CountryRegionBox | null {
  for (const reg of COUNTRY_REGIONS) {
    if (
      col >= reg.xMin &&
      col <= reg.xMax &&
      row >= reg.yMin &&
      row <= reg.yMax &&
      (!reg.check || reg.check(col, row))
    ) {
      return reg;
    }
  }
  return null;
}

const HEAT_LEVELS = ['#E5E5EA', '#BAE6FD', '#60A5FA', '#0071E3', '#004C99'] as const;

export function DottedWorldMap({
  countries,
  totalVisits,
  dataUnavailable = false,
}: {
  countries: CountryVisitDatum[];
  totalVisits: number;
  dataUnavailable?: boolean;
}) {
  const [hovered, setHovered] = useState<{
    code: string;
    label: string;
    visits: number;
    sharePct: number;
    x: number;
    y: number;
  } | null>(null);

  const visitsByCode = useMemo(() => {
    const map = new Map<string, CountryVisitDatum>();
    for (const c of countries) {
      const code = (c.countryCode || 'XX').toUpperCase();
      map.set(code, c);
    }
    return map;
  }, [countries]);

  const maxVisits = useMemo(
    () => Math.max(1, ...countries.map((c) => c.visits)),
    [countries],
  );

  const dots = useMemo(() => {
    const list: {
      col: number;
      row: number;
      cx: number;
      cy: number;
      region: CountryRegionBox;
    }[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const region = findCountryForDot(c, r);
        if (region) {
          list.push({
            col: c,
            row: r,
            cx: 22 + c * 14.5,
            cy: 22 + r * 14,
            region,
          });
        }
      }
    }
    return list;
  }, []);

  const getColor = (visits: number) => {
    if (visits <= 0) return HEAT_LEVELS[0];
    const ratio = visits / maxVisits;
    if (ratio >= 0.75) return HEAT_LEVELS[4];
    if (ratio >= 0.45) return HEAT_LEVELS[3];
    if (ratio >= 0.2) return HEAT_LEVELS[2];
    return HEAT_LEVELS[1];
  };

  return (
    <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E5E5EA]">
        <div>
          <h4 className="text-xl font-semibold text-[#1D1D1F]">
            Reader Locations
          </h4>
          <p className="text-sm text-[#6E6E73] mt-0.5 font-tabular">
            {dataUnavailable
              ? 'Data unavailable'
              : totalVisits > 0
                ? `${countries.length} ${countries.length === 1 ? 'country' : 'countries'} · ${totalVisits.toLocaleString()} visits`
                : 'No location visits recorded yet'}
          </p>
        </div>

        <div className="flex items-center gap-2 text-[13px] font-medium text-[#6E6E73]">
          <span>Low</span>
          <div className="flex items-center gap-1" aria-label="Visit density color scale">
            {HEAT_LEVELS.map((hex) => (
              <span
                key={hex}
                className="w-3.5 h-3.5 rounded-xs inline-block border border-black/5"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          <span>High</span>
        </div>
      </div>

      <div className="relative w-full pt-4">
        <svg
          viewBox="0 0 840 410"
          role="img"
          aria-label="World map showing visits by country"
          className="w-full h-auto block select-none"
          onMouseLeave={() => setHovered(null)}
        >
          {dots.map((dot) => {
            const datum = visitsByCode.get(dot.region.code);
            const visits = datum?.visits ?? 0;
            const sharePct = datum?.sharePct ?? 0;
            const fill = getColor(visits);
            const isActive = hovered?.code === dot.region.code;
            return (
              <circle
                key={`${dot.col}-${dot.row}`}
                cx={dot.cx}
                cy={dot.cy}
                r={isActive ? 5.2 : 4.2}
                fill={fill}
                className="transition-all duration-150 cursor-pointer"
                onMouseEnter={() =>
                  setHovered({
                    code: dot.region.code,
                    label: datum?.country || dot.region.label,
                    visits,
                    sharePct,
                    x: dot.cx,
                    y: dot.cy,
                  })
                }
              />
            );
          })}
        </svg>

        {hovered && (
          <div
            className="pointer-events-none absolute z-10 bg-[#1D1D1F] text-white rounded-xl px-3.5 py-2 text-sm shadow-lg -translate-x-1/2 -translate-y-full whitespace-nowrap"
            style={{
              left: `${Math.min(86, Math.max(14, (hovered.x / 840) * 100))}%`,
              top: `${Math.max(12, (hovered.y / 410) * 100)}%`,
            }}
          >
            <div className="font-semibold">
              {hovered.label} ({hovered.code})
            </div>
            <div className="text-[13px] text-white/80 font-tabular">
              {hovered.visits.toLocaleString()} {hovered.visits === 1 ? 'visit' : 'visits'}
              {hovered.visits > 0 ? ` · ${hovered.sharePct.toFixed(1)}%` : ''}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
