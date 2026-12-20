import { useState } from 'react';
import { Check, Mail } from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import {
  formatMetaDescription,
  formatMetaTitle,
  normalizeSingleSpaces,
  PUBLIC_EDITORIAL_EMAIL,
  sanitizePublicEmail,
} from '../lib/sharedUtils.ts';
import { useSsrData } from '../lib/ssrContext.tsx';
import type { BootstrapData } from '../types/news.ts';

type StaticSlug =
  | 'about'
  | 'contact'
  | 'privacy-policy'
  | 'terms'
  | 'editorial-policy'
  | 'disclaimer';

export function StaticPage({
  pageKey,
  bootstrap,
}: {
  pageKey: StaticSlug;
  bootstrap: BootstrapData | null;
}) {
  const ssrData = useSsrData();
  const { saveContactInquiry } = usePublicRuntime();
  const siteName = normalizeSingleSpaces(bootstrap?.settings?.siteName) || 'Trend Khabar';
  const contactEmail = sanitizePublicEmail(
    bootstrap?.settings?.contactEmail || PUBLIC_EDITORIAL_EMAIL,
  );

  const [form, setForm] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });
  const [status, setStatus] = useState<{
    type: 'idle' | 'sending' | 'success' | 'notice' | 'error';
    message?: string;
    mailtoHref?: string;
  }>({ type: 'idle' });

  const buildMailtoHref = () => {
    const cleanSubject = `[Reader Inquiry] ${form.subject.trim()}`;
    const body = [
      `Name: ${form.name.trim()}`,
      `Email: ${form.email.trim()}`,
      '',
      form.message.trim(),
    ].join('\n');
    return `mailto:${encodeURIComponent(contactEmail)}?subject=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(body)}`;
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim() || !form.subject.trim() || !form.message.trim()) {
      setStatus({ type: 'error', message: 'Please complete all fields before sending.' });
      return;
    }

    if (saveContactInquiry) {
      setStatus({ type: 'sending' });
      try {
        const saved = await saveContactInquiry({
          senderName: form.name,
          senderEmail: form.email,
          subject: form.subject,
          message: form.message,
        });
        if (saved) {
          setStatus({
            type: 'success',
            message: `Your message has been saved for the newsroom. Automated email alerts are not configured on this server; you can also email ${contactEmail} directly if urgent.`,
          });
          setForm({ name: '', email: '', subject: '', message: '' });
          return;
        }
      } catch (err) {
        setStatus({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to save your message. Please email the newsroom directly.',
          mailtoHref: buildMailtoHref(),
        });
        return;
      }
    }

    setStatus({
      type: 'notice',
      message: `Automated email notifications are not configured on this server yet (no email delivery provider is set up). Please send your inquiry directly to ${contactEmail} using your email app below.`,
      mailtoHref: buildMailtoHref(),
    });
  };

  const contentMap: Record<
    StaticSlug,
    { title: string; subtitle: string; sections: { heading: string; body: string }[] }
  > = {
    about: {
      title: `About ${siteName}`,
      subtitle:
        'An independent digital newsroom committed to factual precision, disciplined verification, and global perspective.',
      sections: [
        {
          heading: 'Our Mission',
          body: `${siteName} was established to deliver clear, authoritative journalism across international affairs, economics, technology, public policy, science, and culture. In an era of fragmented information, our editorial desk prioritizes primary documentation, on-the-record sourcing, and structured context.`,
        },
        {
          heading: 'How Our Trending Index Works',
          body: 'Unlike opaque social algorithms, Trending status on our platform is an explicit editorial designation reserved for stories of immediate public significance. Each Trending dispatch remains active in the Trending showcase for a transparent 10-day window before automatically returning to its permanent desk archive.',
        },
        {
          heading: 'Single-Publisher Accountability',
          body: 'Every report published on this platform passes through our central editorial office. We do not host unvetted user submissions or sponsored native advertisements disguised as reporting.',
        },
      ],
    },
    contact: {
      title: 'Contact the Newsroom',
      subtitle: `Reach our editorial desk, corrections team, or syndication office directly at ${contactEmail}.`,
      sections: [
        {
          heading: 'Editorial Tips & Corrections',
          body: 'We welcome verifiable news tips, official press documentation, and factual correction requests. Our senior editorial desk reviews every submission promptly.',
        },
      ],
    },
    'editorial-policy': {
      title: 'Editorial Policy & Standards',
      subtitle:
        'Our newsroom charter governing source verification, conflict-of-interest disclosures, and transparent corrections.',
      sections: [
        {
          heading: 'Verification & Attribution',
          body: 'Facts reported by our correspondents must be corroborated by primary records, direct observation, or independent corroborating sources. Anonymous attribution is granted only when disclosure would endanger a source and the information holds clear public interest.',
        },
        {
          heading: 'Corrections & Updates',
          body: 'When a published dispatch contains a factual error, we amend the article promptly and record an updated publication timestamp at the top of the report.',
        },
        {
          heading: 'Independence',
          body: 'Our editorial decisions are made independently of commercial, political, or institutional pressures.',
        },
      ],
    },
    'privacy-policy': {
      title: 'Privacy Policy',
      subtitle:
        'How Trend Khabar handles reader information, cookies, analytics, and advertising technologies.',
      sections: [
        {
          heading: 'Data Minimization',
          body: 'Visitors can browse and read all published news articles without creating an account. We collect email addresses only when you voluntarily subscribe to our morning newsletter or submit a direct inquiry through our contact form.',
        },
        {
          heading: 'Aggregate Readership Metrics',
          body: 'Article view counts are recorded solely in aggregate to measure readership interest and power our Most Read and Trending rankings without building invasive personal profiles.',
        },
        {
          heading: 'Cookies and Advertising',
          body: 'Trend Khabar may use cookies and similar technologies for essential site operations, security, usage measurement, and advertising. When Google AdSense is enabled, Google and its advertising partners may use cookies or similar technologies to deliver ads, limit ad frequency, measure performance, and detect invalid activity. The use of these technologies depends on the services enabled and your consent choices where required by law.',
        },
        {
          heading: 'Personalized Ads and Your Choices',
          body: 'Depending on your location, applicable law, and consent choices, ads may be personalized or non-personalized. Personalized ads may use information about visits to this site or other sites. You can review or change Google ad personalization settings at https://adssettings.google.com/. Browser cookie controls and available industry opt-out tools may also help manage advertising choices; they do not replace consent where the law requires it.',
        },
        {
          heading: 'Consent for EEA, UK, and Switzerland',
          body: 'Before serving personalized Google ads to visitors in the European Economic Area, the United Kingdom, or Switzerland, Trend Khabar will use a Consent Management Platform (CMP) certified by Google and integrated with the IAB Transparency and Consent Framework (TCF), as required by Google policy. We will apply other consent requirements relevant to the visitor’s location and ad type. Where a consent interface is provided, visitors can review or withdraw their choices there. Ad serving depends on Google approval and activation; describing advertising here does not mean ads are currently being displayed.',
        },
        {
          heading: 'Third-Party Services',
          body: 'Google services used for advertising are subject to Google’s privacy information at https://policies.google.com/technologies/ads and https://policies.google.com/privacy. Third-party providers process information under their own privacy policies, which Trend Khabar does not control.',
        },
        {
          heading: 'Privacy Requests',
          body: 'For questions or requests concerning information submitted through the website, contact us at Admin@trendkhabar.com.',
        },
      ],
    },
    terms: {
      title: 'Terms & Conditions',
      subtitle:
        'Guidelines governing use of our digital publication, archival materials, and intellectual property.',
      sections: [
        {
          heading: 'Copyright & Attribution',
          body: `All original reporting, photography, and editorial copy published on ${siteName} are protected by applicable copyright laws. Brief quotations with clear attribution and a canonical link are permitted for commentary and scholarship.`,
        },
        {
          heading: 'Permitted Use',
          body: 'Automated scraping, republication of full articles without written licensing, or misrepresentation of our reporting is prohibited.',
        },
      ],
    },
    disclaimer: {
      title: 'Disclaimer',
      subtitle:
        'General informational scope and external reference notices for readers.',
      sections: [
        {
          heading: 'Informational Purpose',
          body: 'All reporting, market commentary, health coverage, and policy analysis are provided for general informational purposes and do not constitute legal, financial, or medical advice.',
        },
        {
          heading: 'External References',
          body: 'Articles may reference external institutional reports or public registries. We are not responsible for the ongoing availability or content of third-party websites.',
        },
      ],
    },
  };

  const doc = contentMap[pageKey];
  const origin = getCanonicalOrigin(ssrData?.origin);
  const canonicalPath = `/${pageKey}`;
  const canonicalUrl = `${origin}${canonicalPath}`;

  let socialSameAs: string[] = [];
  try {
    const parsed = JSON.parse(bootstrap?.settings?.socialLinksJson || '{}') as Record<string, string>;
    socialSameAs = Object.values(parsed).filter((v) => typeof v === 'string' && v.startsWith('http'));
  } catch {
    socialSameAs = [];
  }

  const orgSchema = {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    name: siteName,
    url: origin,
    description: bootstrap?.settings?.defaultSeoDescription || doc.subtitle,
    email: contactEmail,
    logo: {
      '@type': 'ImageObject',
      url: `${origin}/Khabar-01.png`,
    },
    publishingPrinciples: `${origin}/editorial-policy`,
    ...(socialSameAs.length > 0 ? { sameAs: socialSameAs } : {}),
  };

  const pageSchema =
    pageKey === 'contact'
      ? [
          {
            '@context': 'https://schema.org',
            '@type': 'ContactPage',
            url: canonicalUrl,
            name: `${doc.title} — ${siteName}`,
            mainEntity: orgSchema,
          },
        ]
      : pageKey === 'about' || pageKey === 'editorial-policy'
        ? [orgSchema]
        : undefined;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 bg-[#FFFFFF]">
      <SeoHead
        title={formatMetaTitle(doc.title, siteName, 60)}
        description={formatMetaDescription(doc.subtitle, '', 160)}
        canonicalPath={canonicalPath}
        siteName={siteName}
        twitterSite={bootstrap?.settings?.twitterHandle}
        schemaData={pageSchema}
      />

      <div className="pb-6 border-b border-black/8 pt-4 mb-10">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F62970]/15 text-[#F62970] text-xs font-bold uppercase tracking-wider mb-3">
          Publication Charter
        </div>
        <h1 className="font-headline text-[36px] sm:text-[46px] font-black leading-[1.12] tracking-[-0.03em] text-[#17152B] mb-3">
          {doc.title}
        </h1>
        <p className="text-[18px] text-[#777489] leading-relaxed max-w-2xl">{doc.subtitle}</p>
      </div>

      <div className="space-y-8">
        {doc.sections.map((sec) => (
          <section key={sec.heading} className="aurora-card p-6 sm:p-8">
            <h2 className="font-headline text-[22px] sm:text-[26px] font-extrabold leading-[1.25] text-[#17152B] mb-3">
              {sec.heading}
            </h2>
            <p className="text-[16px] sm:text-[17px] text-[#777489] leading-relaxed">
              {sec.body}
            </p>
          </section>
        ))}

        {pageKey === 'contact' && (
          <section className="aurora-card p-6 sm:p-10 mt-10">
            <h2 className="font-headline text-[24px] sm:text-[28px] font-black text-[#17152B] mb-6">
              Send a Direct Dispatch
            </h2>
            <form onSubmit={handleContactSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full border border-black/10 bg-white rounded-2xl px-4 py-3 text-sm text-[#17152B] focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full border border-black/10 bg-white rounded-2xl px-4 py-3 text-sm text-[#17152B] focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  className="w-full border border-black/10 bg-white rounded-2xl px-4 py-3 text-sm text-[#17152B] focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[#17152B] mb-2">
                  Message
                </label>
                <textarea
                  rows={5}
                  required
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  className="w-full border border-black/10 bg-white rounded-2xl px-4 py-3 text-sm text-[#17152B] focus:outline-none focus:border-[#F62970] focus:ring-1 focus:ring-[#F62970]"
                />
              </div>
              <button
                type="submit"
                disabled={status.type === 'sending'}
                className="px-8 py-3.5 text-xs font-bold uppercase tracking-wider aurora-cta-btn rounded-full cursor-pointer disabled:opacity-50"
              >
                {status.type === 'sending' ? 'Delivering...' : 'Send Message'}
              </button>
              {status.message && (
                <div
                  className={`mt-3 rounded-2xl px-4 py-3 text-xs font-medium space-y-2 ${
                    status.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : status.type === 'notice'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'text-rose-700 bg-rose-50 border border-rose-200'
                  }`}
                >
                  <p className="inline-flex items-start gap-2">
                    {status.type === 'success' && <Check className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />}
                    {status.type === 'notice' && <Mail className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />}
                    <span>{status.message}</span>
                  </p>
                  {status.mailtoHref && (
                    <div>
                      <a
                        href={status.mailtoHref}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/15 px-3.5 py-1.5 text-xs font-bold text-[#17152B] hover:border-[#F62970] hover:text-[#F62970] transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Open in Email App</span>
                      </a>
                    </div>
                  )}
                </div>
              )}
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
