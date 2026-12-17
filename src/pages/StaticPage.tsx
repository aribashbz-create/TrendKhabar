import { useState } from 'react';
import { Check, Mail, X } from 'lucide-react';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { getCanonicalOrigin } from '../lib/seo.ts';
import {
  auth,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  PUBLIC_EDITORIAL_EMAIL,
  sanitizePublicEmail,
} from '../lib/firebase.ts';
import { sendContactNotificationViaGmail } from '../lib/gmailClient.ts';
import { saveContactInquiryRecord } from '../lib/newsStore.ts';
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
  const siteName = bootstrap?.settings?.siteName || 'Trend Khabar';
  const contactEmail = sanitizePublicEmail(
    bootstrap?.settings?.contactEmail || PUBLIC_EDITORIAL_EMAIL,
  );

  const [form, setForm] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });
  const [modalMode, setModalMode] = useState<'closed' | 'auth' | 'confirm'>('closed');
  const [busyAuth, setBusyAuth] = useState(false);
  const [status, setStatus] = useState<{
    type: 'idle' | 'sending' | 'success' | 'error';
    message?: string;
  }>({ type: 'idle' });

  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.email.trim() || !form.subject.trim() || !form.message.trim()) {
      setStatus({ type: 'error', message: 'Please complete all fields before sending.' });
      return;
    }
    setStatus({ type: 'idle' });
    const hasSession = Boolean(auth.currentUser && getWorkspaceAccessToken());
    setModalMode(hasSession ? 'confirm' : 'auth');
  };

  const handleGoogleSignInForGmail = async () => {
    setBusyAuth(true);
    setStatus({ type: 'idle' });
    try {
      const res = await googleWorkspaceSignIn();
      if (res?.accessToken) {
        setModalMode('confirm');
      }
    } catch (err) {
      setStatus({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Google Sign-In was cancelled or failed.',
      });
    } finally {
      setBusyAuth(false);
    }
  };

  const handleConfirmSendGmail = async () => {
    const user = auth.currentUser;
    const accessToken = getWorkspaceAccessToken();
    if (!user || !accessToken) {
      setModalMode('auth');
      return;
    }

    setStatus({ type: 'sending' });
    try {
      await sendContactNotificationViaGmail({
        accessToken,
        recipientEmail: contactEmail,
        senderName: form.name,
        senderEmail: form.email,
        subject: form.subject,
        message: form.message,
      });

      await saveContactInquiryRecord(user, {
        senderName: form.name,
        senderEmail: form.email,
        subject: form.subject,
        message: form.message,
        sentViaGmail: true,
      });

      setModalMode('closed');
      setStatus({
        type: 'success',
        message: `Your inquiry has been delivered to ${contactEmail} via Gmail.`,
      });
      setForm({ name: '', email: '', subject: '', message: '' });
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED_GMAIL') {
        clearWorkspaceAccessToken();
        setModalMode('auth');
        setStatus({
          type: 'error',
          message: 'Your Gmail session expired. Please sign in with Google again.',
        });
        return;
      }
      setStatus({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to send notification email via Gmail.',
      });
    }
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
        'How Trend Khabar collects, uses, stores, and shares information when you read or interact with this publication.',
      sections: [
        {
          heading: 'Who We Are & Contact',
          body: `Trend Khabar (the “Publication”, “we”, “us”, or “our”) operates this website at https://www.trendkhabar.com/. For privacy questions, data requests, or concerns about this policy, contact our editorial office at ${contactEmail}. This policy was last updated on 17 December 2026.`,
        },
        {
          heading: 'Information We Collect',
          body: 'You can read public articles without registering. Depending on how you use the website, we may process information you choose to send through the contact form, newsletter sign-up details where that feature is enabled, and technical information normally transmitted by your browser such as IP address, device and browser characteristics, referral page, requested URL, and timestamps. Our website also records article views and basic visit events to understand readership and maintain site functionality. Do not send sensitive personal information through general contact forms.',
        },
        {
          heading: 'Cookies & Similar Technologies',
          body: 'Cookies, local storage, pixels, and similar technologies may be used for essential site functions, security, preferences, audience measurement, and advertising where enabled. Essential technologies help deliver pages and protect the service. Analytics technologies help us understand site usage. Advertising technologies may store or access information on your device to measure advertising, limit repeated ads, prevent fraud, and, where permitted by your choices and applicable law, support personalized advertising. You can manage or delete cookies through your browser settings; disabling some technologies may affect site features.',
        },
        {
          heading: 'Google AdSense & Advertising Cookies',
          body: 'Trend Khabar may use Google AdSense or other advertising services in the future. If Google-served ads are enabled, Google and its partners may use cookies or similar identifiers to serve, measure, and limit ads. Third-party vendors, including Google, may use cookies to serve ads based on a user’s prior visits to this website or other websites. Google’s advertising cookies may enable Google and its partners to show ads based on visits to this site and/or other sites. We will not represent advertising as active until an authorized advertising account and ad tags have actually been configured. When advertising is enabled, this policy will apply to the advertising technologies used on the pages where those ads appear.',
        },
        {
          heading: 'Personalized & Non-Personalized Ads',
          body: 'Where permitted by law and supported by the advertising provider, ads may be personalized using information such as browsing activity, approximate location, or inferred interests. Non-personalized ads may still use cookies or similar technologies for frequency capping, aggregated ad reporting, and fraud prevention. You can review or change Google advertising personalization choices at https://adssettings.google.com/. You can also find information about opting out of some participating third-party vendors’ personalized advertising at https://www.aboutads.info/choices/ and https://www.youronlinechoices.com/ where available.',
        },
        {
          heading: 'Third-Party Vendors & External Services',
          body: 'If advertising is enabled, ads may be provided by Google and other advertising technology providers or ad networks. Those providers may collect or receive information through their own cookies, pixels, or similar technologies and process it under their own privacy policies. We do not control the independent privacy practices of third parties. We will identify material advertising vendors and provide relevant privacy or opt-out information when those vendors are selected and configured. The site may also link to third-party websites; visiting those sites is subject to their own terms and privacy notices.',
        },
        {
          heading: 'Consent for Visitors in the EEA, UK & Switzerland',
          body: 'For visitors in the European Economic Area, the United Kingdom, and Switzerland, we will use a Google-certified Consent Management Platform (CMP) where required for Google advertising and will request and record the applicable consent choices before using cookies or local storage for advertising or processing personal data for ad personalization where consent is required. You can change or withdraw a choice through the consent controls provided on the site, where available. Consent requirements depend on your location and the technologies used. Do not assume that non-personalized advertising is automatically exempt from all cookie-consent requirements.',
        },
        {
          heading: 'How We Use Information',
          body: 'We use information to operate and secure the website, respond to messages and correction requests, maintain editorial and publishing workflows, understand aggregated readership, improve content and usability, detect abuse, and—if advertising is activated—deliver, measure, and protect advertising in accordance with applicable settings and your choices.',
        },
        {
          heading: 'Disclosure & Data Retention',
          body: 'We may share limited information with service providers that help host, secure, measure, or operate the publication, and with advertising providers when advertising is enabled. We may also disclose information where required by law or to protect the rights, safety, and integrity of the Publication and its users. We retain information only for as long as reasonably necessary for the purpose for which it was collected, legal obligations, security, and dispute resolution.',
        },
        {
          heading: 'Your Privacy Choices & Rights',
          body: `Depending on your location, applicable law may provide rights to access, correct, delete, restrict, object to, or obtain a copy of personal information, and to withdraw consent. To make a request, email the editorial office at ${contactEmail}. We may need to verify your request and may retain information where the law permits or requires it. You can also manage browser cookies and Google ad personalization using the controls described above.`,
        },
        {
          heading: 'Children’s Privacy',
          body: 'This publication is intended for a general audience and is not designed to knowingly collect personal information from children. If you believe a child has provided personal information to us, contact the editorial office so we can review the request and take appropriate action.',
        },
        {
          heading: 'Policy Updates',
          body: 'We may update this policy when our services, advertising arrangements, or legal requirements change. The “last updated” date at the top identifies the latest revision. Material changes will be reflected on this page.',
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
  const origin = getCanonicalOrigin();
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
        title={`${doc.title} — ${siteName}`}
        description={doc.subtitle}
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
                <p
                  className={`mt-3 inline-flex items-center gap-2 text-xs font-bold px-3.5 py-2 rounded-full ${
                    status.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'text-rose-700 bg-rose-50 border border-rose-200'
                  }`}
                >
                  {status.type === 'success' && <Check className="w-4 h-4 text-emerald-600" />}
                  <span>{status.message}</span>
                </p>
              )}
            </form>
          </section>
        )}
      </div>

      {modalMode !== 'closed' && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border-t-4 border-t-[#6a24d2] border-x border-b border-[#E5E7EB] w-full max-w-lg p-7 space-y-6 shadow-xl">
            <div className="flex items-start justify-between gap-4 pb-3 border-b-2 border-[#E5E7EB]">
              <div className="flex items-center gap-2.5">
                <Mail className="w-5 h-5 text-[#6a24d2]" />
                <h3 className="font-serif-headline text-[22px] font-extrabold text-[#000000]">
                  {modalMode === 'auth'
                    ? 'Verify Google Account to Send via Gmail'
                    : 'Confirm Email Notification'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setModalMode('closed')}
                aria-label="Close modal"
                className="p-1 text-[#4B5563] hover:text-[#000000] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalMode === 'auth' ? (
              <div className="space-y-4">
                <p className="text-[16px] text-[#1F2937] leading-relaxed">
                  Messages from this form are sent directly through Gmail to the editorial inbox ({contactEmail}). Sign in with Google to authorize sending this message.
                </p>
                {status.type === 'error' && status.message && (
                  <p className="text-[15px] text-red-600 font-bold">{status.message}</p>
                )}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <GoogleSignInButton
                    label={busyAuth ? 'Connecting...' : 'Sign in with Google'}
                    disabled={busyAuth}
                    onClick={() => void handleGoogleSignInForGmail()}
                  />
                  <button
                    type="button"
                    onClick={() => setModalMode('closed')}
                    className="px-5 py-2.5 text-[14px] font-bold border-2 border-[#E5E7EB] bg-white text-[#000000] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-[15px] text-[#4B5563]">
                  Review the formatted notification that will be sent to the admin Gmail inbox:
                </p>
                <div className="bg-[#FFFFFF] border-2 border-[#E5E7EB] p-4 space-y-2 text-[15px] text-[#000000]">
                  <div>
                    <strong className="text-[#000000]">To:</strong> {contactEmail}
                  </div>
                  <div>
                    <strong className="text-[#000000]">From:</strong> {form.name} &lt;{form.email}&gt;
                  </div>
                  <div>
                    <strong className="text-[#000000]">Subject:</strong> [Reader Inquiry] {form.subject}
                  </div>
                  <div className="pt-2 border-t border-[#E5E7EB] whitespace-pre-wrap text-[#1F2937]">
                    {form.message}
                  </div>
                </div>
                {status.type === 'error' && status.message && (
                  <p className="text-[15px] text-red-600 font-bold">{status.message}</p>
                )}
                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalMode('closed')}
                    disabled={status.type === 'sending'}
                    className="px-5 py-2.5 text-[14px] font-bold border-2 border-[#E5E7EB] bg-white text-[#000000] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={status.type === 'sending'}
                    onClick={() => void handleConfirmSendGmail()}
                    className="px-6 py-2.5 text-[14px] font-black uppercase tracking-[0.1em] bg-[#6a24d2] hover:bg-[#521bb3] text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {status.type === 'sending' ? 'Sending...' : 'Confirm & Send'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
