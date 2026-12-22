import { useState } from 'react';
import { Check, Mail } from 'lucide-react';
import { SeoHead } from '../components/SeoHead.tsx';
import { usePublicRuntime } from '../lib/publicRuntime.tsx';
import { buildStaticPageSeo } from '../lib/seo.ts';
import {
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
        {
          heading: 'Our Coverage and Reporting Process',
          body: 'Our newsroom covers developments that have a clear public-interest angle, including government decisions, economic changes, technology, science, education, health, sports and culture. Coverage is selected for relevance to readers rather than simply for the volume of updates. Reports should identify the central development, explain the context readers need, distinguish confirmed facts from claims, and link or attribute information to the institutions and sources on which the report relies.',
        },
        {
          heading: 'Ownership, Funding and Accountability',
          body: 'Trend Khabar is operated as an independent digital publication. Editorial decisions are intended to remain separate from commercial relationships. Where a story involves a material conflict of interest, relevant context should be disclosed to readers. Readers can use the newsroom contact channel to raise factual concerns, request clarification, or report a potential conflict. The publication does not claim that every report is original on-the-ground reporting; readers should consult each article's attribution and source references to understand the basis of its claims.',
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
        {
          heading: 'What to Include in a News Tip',
          body: 'For a useful tip, include the date and location of the event, the people or institutions involved, a concise explanation of what happened, and links to original documents or official statements where available. Clearly distinguish what you personally witnessed from information you received from someone else. Do not email passwords, private account credentials, highly sensitive personal records, or material you are not authorized to share.',
        },
        {
          heading: 'Corrections and Follow-up',
          body: 'When requesting a correction, include the article URL, the exact statement you believe is inaccurate, and a reliable source that supports the correction. General feedback, interview requests, press releases and syndication inquiries should identify the relevant organization and a reply contact. Submissions are reviewed by the newsroom; sending a message does not guarantee publication or an individual response.',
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
        'What information Trend Khabar collects, why it is used, and the third-party services involved when you read or interact with the site.',
      sections: [
        {
          heading: 'Information You Provide',
          body: 'You can read published articles without creating an account. If you submit a newsletter subscription, we store the email address you provide, its signup source, and a creation timestamp. If you send a comment, we store the name and comment text you submit, together with the article reference and moderation timestamps. Comments remain pending until reviewed by the editorial team. If you submit the contact form, we may store your name, email address, subject, message, and submission timestamp so the newsroom can review and respond to your inquiry.',
        },
        {
          heading: 'Site Usage and Session Analytics',
          body: 'To understand how the publication is used and operate readership features, the site records page paths, article slugs and titles where relevant, a randomly generated browser-session identifier, traffic-source information derived from the referring website or UTM campaign parameters, device type, visit timestamps, and estimated time spent on a page. A temporary active-session record is also refreshed while a page remains open. These records are stored in our Firebase/Cloud Firestore database and support readership reports, article view metrics, and the Most Read and Trending features. The session identifier is kept in browser session storage. We do not intentionally include the visitor’s raw IP address in these page-visit records.',
        },
        {
          heading: 'Approximate Location and IP Geolocation Providers',
          body: 'The site may request an approximate country and city for readership analytics. For this lookup, your browser first contacts ipapi.co and, if that service does not return a usable result, may contact get.geojs.io. Those providers receive the network request and can see the public IP address associated with it. The site uses the returned country, country code, and city in its analytics records; it does not request precise GPS or device location. IP-derived location is approximate and may be incorrect. See the providers’ policies at https://ipapi.co/privacy/ and https://www.geojs.io/privacy/.',
        },
        {
          heading: 'Cookies, Browser Storage, and Advertising',
          body: 'The site uses browser session storage for a temporary analytics session identifier, traffic-source information, and a cached approximate-location result. Google Tag Manager, Google Analytics 4 when configured, and Google AdSense may use cookies or similar technologies to measure site usage, deliver or measure advertisements, limit ad frequency, and detect invalid traffic. Google services may process information such as device identifiers, browser information, IP address, page activity, and advertising interactions according to their own settings and policies. Review Google’s information at https://policies.google.com/technologies/ads and https://policies.google.com/privacy/.',
        },
        {
          heading: 'Advertising Choices and Regional Consent',
          body: 'Depending on your location, applicable law, and the advertising settings in use, ads may be personalized or non-personalized. You can review Google ad personalization settings at https://adssettings.google.com/ and manage cookies through your browser. Google requires publishers to use a Google-certified Consent Management Platform integrated with the IAB Transparency and Consent Framework when serving personalized ads to visitors in the European Economic Area, the United Kingdom, or Switzerland. Trend Khabar must verify and configure the applicable consent setup before serving personalized ads in those regions; this policy text alone does not mean a consent interface is active. See Google’s current publisher requirements at https://support.google.com/adsense/answer/13554116.',
        },
        {
          heading: 'How We Use and Share Information',
          body: 'We use submitted details to provide the requested newsletter, review comments, and handle newsroom inquiries. We use session and readership data to operate the website, understand audience interest, improve editorial navigation, and maintain site security. Data may be processed by service providers that operate our hosting, database, analytics, geolocation, and advertising services. Those providers process information under their own terms and privacy policies. We do not describe a specific retention period here because the application does not currently expose a single verified retention schedule for all of these records.',
        },
        {
          heading: 'Your Requests',
          body: 'You may contact the newsroom to ask about personal information you have submitted, or to request correction or deletion where applicable. We may need enough information to identify the relevant submission and verify the request. Contact Admin@trendkhabar.com. Do not send passwords or other sensitive authentication information by email.',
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
        {
          heading: 'Accuracy and Editorial Responsibility',
          body: 'Readers may quote short extracts for commentary, criticism or reporting when the quotation is proportionate, accurately reproduced, attributed to Trend Khabar, and linked to the original article. Republishing a complete article, removing attribution, altering a report in a misleading way, or presenting our material as another publisher's work is not permitted without written authorization where required by law.',
        },
        {
          heading: 'Reader Conduct and Submissions',
          body: 'Do not use the website to submit unlawful, threatening, defamatory, harassing, deceptive, or privacy-invasive material. Do not attempt to disrupt the website, bypass access controls, probe private systems, or upload malicious code. You are responsible for ensuring that material you send to the newsroom is accurate to the best of your knowledge and that you have the right to share it.',
        },
        {
          heading: 'External Links and Availability',
          body: 'Articles may link to government agencies, research institutions, public records, and other third-party websites for context. Trend Khabar does not control those websites and cannot guarantee their availability or content. Website features may be updated, suspended, or changed for maintenance, security, or editorial reasons.',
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
        {
          heading: 'Sources, Estimates and Changing Information',
          body: 'News reports can describe developing events, preliminary estimates, proposals, forecasts, or statements that may later be revised. We aim to identify the source and status of material claims and to update reports when reliable new information becomes available. Readers should check the publication time, update note, and linked primary material before relying on time-sensitive information.',
        },
        {
          heading: 'No Professional Advice',
          body: 'Content about markets, taxes, public benefits, health, law, technology, or public policy is general reporting and explanation, not a substitute for advice from a qualified professional who understands an individual situation. Do not make medical, legal, financial, or safety decisions solely on the basis of a news article. Verify important details with the responsible public authority or a qualified adviser.',
        },
        {
          heading: 'Corrections and Third-Party Material',
          body: 'If you identify a factual error, contact the newsroom with the article link and supporting evidence. Quotations, documents, data, and links from outside organizations remain subject to their original context and may change after publication. The inclusion of a third-party source does not mean that Trend Khabar endorses every statement or service on that source's website.',
        },
      ],
    },
  };

  const doc = contentMap[pageKey];
  const staticSeo = buildStaticPageSeo(pageKey, bootstrap?.settings, ssrData?.origin);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 bg-[#FFFFFF]">
      <SeoHead seo={staticSeo} />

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
