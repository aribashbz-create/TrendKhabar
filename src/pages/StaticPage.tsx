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
      "title": "Privacy Policy",
      "subtitle": "How Trend Khabar collects, uses, stores, and shares information when you read or interact with this publication.",
      "sections": [
        {
          "heading": "Who We Are & Contact",
          "body": "Trend Khabar (the “Publication”, “we”, “us”, or “our”) operates https://www.trendkhabar.com/. For privacy questions, data requests, or concerns about this policy, contact us at Admin@trendkhabar.com. This policy was last updated on 17 December 2026."
        },
        {
          "heading": "Information We Collect",
          "body": "You can read public articles without registering. When you contact our newsroom, we may collect the name, email address, subject, and message you submit. The contact form may require Google sign-in to authorize delivery through Gmail; when you use it, Google processes the sign-in and Gmail information under its own privacy terms. We may also process technical information transmitted when your browser requests a page, such as IP address, browser and device characteristics, requested URLs, referral information, and timestamps. Our website records article views and basic visit events to operate the service and understand readership. Please do not submit passwords, payment details, or other sensitive information through the contact form."
        },
        {
          "heading": "How We Use Information",
          "body": "We use information to operate, maintain, and secure the website; deliver and improve our editorial service; respond to reader messages and correction requests; maintain contact-inquiry records; understand readership and website performance; detect abuse and fraudulent activity; and, when advertising is enabled, deliver, measure, and protect advertisements in accordance with applicable settings and your choices."
        },
        {
          "heading": "Cookies & Similar Technologies",
          "body": "Trend Khabar and service providers may use cookies, local storage, pixels, web beacons, and similar technologies for essential website functions, security, preferences, audience measurement, and advertising where enabled. Advertising technologies may store or access information on your device to deliver and measure ads, limit repeated ads, prevent fraud, and support personalized advertising where permitted by law and your choices. You can manage or delete cookies through your browser settings. Blocking certain technologies may affect website functionality. Browser controls do not necessarily replace consent choices required by law."
        },
        {
          "heading": "Google AdSense & Advertising Cookies",
          "body": "Trend Khabar may use Google AdSense to display advertisements. If Google-served ads are enabled, Google and other third-party vendors may use cookies to serve ads based on a user's prior visits to this website or other websites. Google's use of advertising cookies enables Google and its partners to serve ads to users based on their visits to this site and/or other sites on the Internet. Advertising technologies may also be used for ad delivery, frequency capping, reporting, and invalid-traffic prevention. Advertising is not active merely because this policy describes it; ads will be served only after the relevant advertising account, tags, and placements have been configured."
        },
        {
          "heading": "Personalized & Non-Personalized Ads",
          "body": "Depending on the advertising services enabled, your location, applicable law, and your consent choices, advertisements may be personalized or non-personalized. Personalized ads may use information such as browsing activity, previous visits, approximate location, or inferred interests. Non-personalized ads may still use cookies or similar technologies for purposes such as frequency capping, aggregated reporting, and fraud prevention. You can review or change Google's advertising personalization settings at https://adssettings.google.com/. You can find additional information about opting out of certain participating third-party vendors' personalized advertising at https://www.aboutads.info/choices/ and, where available, https://www.youronlinechoices.com/."
        },
        {
          "heading": "Advertising Partners & Third-Party Vendors",
          "body": "When advertising is enabled, Google and the advertising technology providers selected for our AdSense setup may receive or collect information through cookies, pixels, IP addresses, or similar technologies to provide and measure advertising. Google is identified here as a potential advertising provider; the additional vendors actually selected for the website will be identified in the applicable consent message and vendor information, and this policy will be updated when those partners are configured. Users should be able to review the relevant vendor information and privacy notices and use the opt-out choices made available by those vendors. We do not control the independent privacy practices of third parties."
        },
        {
          "heading": "Consent for Visitors in the EEA, UK & Switzerland",
          "body": "For visitors in the European Economic Area (EEA), the United Kingdom, and Switzerland, we will provide applicable disclosures and obtain consent for cookies or other local storage where legally required, and for the collection, sharing, and use of personal data for ads personalization where consent is required. Before serving personalized Google ads in these regions, Trend Khabar must use a Consent Management Platform (CMP) certified by Google and integrated with the IAB Transparency and Consent Framework (TCF). Where a consent interface is provided, you can use it to review, change, or withdraw your choices. Non-personalized ads are not automatically exempt from all consent requirements. Advertising to these regions must not be enabled until the required consent solution is correctly configured."
        },
        {
          "heading": "Third-Party Services & External Websites",
          "body": "We may rely on third-party providers for website hosting, security, authentication, email delivery, analytics, and advertising where those services are enabled. These providers process information under their own privacy policies and service terms. For example, Google services used for sign-in, Gmail, or advertising are subject to Google's privacy information at https://policies.google.com/privacy. Our website may also link to external websites. We are not responsible for the privacy practices or content of websites operated by third parties."
        },
        {
          "heading": "Disclosure, Security & Data Retention",
          "body": "We may share relevant information with service providers that help us operate, secure, and maintain the publication, respond to inquiries, or provide advertising when enabled. We may also disclose information when required by law or when reasonably necessary to protect our rights, users, or the security of the website. We use reasonable measures intended to protect information, but no internet transmission or storage system can be guaranteed to be completely secure. We retain information only for as long as reasonably necessary for the purposes described in this policy, including communication, security, legal obligations, and dispute resolution."
        },
        {
          "heading": "Your Privacy Rights & Choices",
          "body": "Depending on your location and applicable law, you may have the right to request access to, correction of, deletion of, or a copy of your personal information, or to object to or restrict certain processing. Where processing is based on consent, you may be able to withdraw that consent. To make a privacy request, email Admin@trendkhabar.com. We may need to verify your identity before responding and may retain information where permitted or required by law. You can also manage browser cookies and Google's advertising personalization settings using the controls described in this policy."
        },
        {
          "heading": "Children's Privacy",
          "body": "Trend Khabar is intended for a general audience and is not designed to knowingly collect personal information from children. If you believe a child has provided personal information through our website, contact us at Admin@trendkhabar.com so that we can review the matter and take appropriate action."
        },
        {
          "heading": "Changes to This Privacy Policy",
          "body": "We may update this Privacy Policy when our website functionality, data practices, advertising arrangements, or legal requirements change. The “Last Updated” date at the beginning of this policy identifies the latest revision. Material changes will be published on this page."
        }
      ]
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
