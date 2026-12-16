import { ExternalLink, Info } from 'lucide-react';

const discoveryFiles = [
  { label: 'XML Sitemap', href: '/sitemap.xml' },
  { label: 'News Sitemap', href: '/news-sitemap.xml' },
  { label: 'robots.txt', href: '/robots.txt' },
  { label: 'llms.txt', href: '/llms.txt' },
];

export function IndexingServiceAccountBox({ compact = false }: { compact?: boolean }) {
  return (
    <section className={`${compact ? 'pt-4' : 'rounded-2xl border border-[#E5E5EA] bg-white p-6'} space-y-4`}>
      <div className="flex items-start gap-3">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#0071E3]" />
        <div>
          <h3 className="text-lg font-semibold text-[#1D1D1F]">Search discovery</h3>
          <p className="mt-1 text-sm leading-relaxed text-[#6E6E73]">
            Published articles are listed in the XML sitemaps for search engines to crawl. Google’s Indexing API is limited to eligible job postings and livestream pages, so Trend Khabar does not submit news articles through it. Submit the sitemap in Search Console to support discovery.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {discoveryFiles.map((file) => (
          <a key={file.href} href={file.href} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7] px-3.5 text-sm font-medium text-[#0071E3] hover:bg-[#EFF6FF]">
            {file.label}<ExternalLink className="h-3.5 w-3.5" />
          </a>
        ))}
      </div>
    </section>
  );
}
