import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  Mail,
  MailCheck,
  RotateCcw,
} from 'lucide-react';
import type { SiteSettings } from '../types/news.ts';

type NewsletterSource = 'homepage' | 'article' | 'footer';

interface SidebarNewsletterBoxProps {
  source: NewsletterSource;
  settings?: Partial<Pick<SiteSettings, 'newsletterHeading' | 'newsletterSubheading'>> | null;
  className?: string;
  idPrefix?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const DOMAIN_TYPO_MAP: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gnail.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotnail.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'iclod.com': 'icloud.com',
  'icoud.com': 'icloud.com',
};

const SPARK_PARTICLES = Array.from({ length: 10 }, (_, idx) => {
  const angle = (idx / 10) * Math.PI * 2 - Math.PI / 2;
  const distance = idx % 2 === 0 ? 44 : 34;
  return {
    id: idx,
    x: Math.round(Math.cos(angle) * distance),
    y: Math.round(Math.sin(angle) * distance),
    color: idx % 3 === 0 ? '#F62970' : idx % 3 === 1 ? '#FF9138' : '#34D399',
    delay: idx * 0.02,
  };
});

function validateEmailAddress(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return 'Please enter your email address.';
  }
  if (/\s/.test(value)) {
    return 'Email addresses cannot contain spaces.';
  }
  if (!value.includes('@')) {
    return 'Include an @ symbol in your email address.';
  }
  if (value.length < 5 || value.length > 254) {
    return value.length > 254
      ? 'Email address must be 254 characters or fewer.'
      : 'Please enter a valid email address.';
  }
  if (!EMAIL_RE.test(value)) {
    return 'Please enter a valid email address (e.g. name@domain.com).';
  }
  return null;
}

function getDomainTypoSuggestion(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  const atIndex = value.indexOf('@');
  if (atIndex <= 0) return null;
  const localPart = value.slice(0, atIndex);
  const domainPart = value.slice(atIndex + 1);
  const correctedDomain = DOMAIN_TYPO_MAP[domainPart];
  if (!correctedDomain) return null;
  return `${localPart}@${correctedDomain}`;
}

export function SidebarNewsletterBox({
  source,
  settings,
  className = '',
  idPrefix,
}: SidebarNewsletterBoxProps) {
  const prefersReducedMotionRaw = useReducedMotion();
  const [hasMounted, setHasMounted] = useState(false);
  useEffect(() => {
    setHasMounted(true);
  }, []);
  const prefersReducedMotion = hasMounted && Boolean(prefersReducedMotionRaw);
  const safeIdBase = (idPrefix || source).replace(/[^a-zA-Z0-9_-]/g, '');
  const inputId = `tk-newsletter-email-${safeIdBase}`;
  const feedbackId = `tk-newsletter-feedback-${safeIdBase}`;

  const [email, setEmail] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [serverError, setServerError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [confirmedEmail, setConfirmedEmail] = useState('');
  const [shakeCount, setShakeCount] = useState(0);

  const heading = (settings?.newsletterHeading || '').trim() || 'The Morning Dispatch';
  const subheading =
    (settings?.newsletterSubheading || '').trim() ||
    'Essential global reporting and trending investigations delivered every weekday morning.';

  const clientError = useMemo(
    () => (touched ? validateEmailAddress(email) : null),
    [email, touched],
  );
  const isValidFormat = useMemo(
    () => email.trim().length > 0 && validateEmailAddress(email) === null,
    [email],
  );
  const typoSuggestion = useMemo(() => getDomainTypoSuggestion(email), [email]);
  const displayError = serverError || clientError;

  const triggerShake = () => {
    if (!prefersReducedMotion) {
      setShakeCount((prev) => prev + 1);
    }
  };

  const handleApplySuggestion = (suggested: string) => {
    setEmail(suggested);
    setTouched(true);
    setServerError('');
    if (status === 'error') setStatus('idle');
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTouched(true);
    setServerError('');

    const validationError = validateEmailAddress(email);
    if (validationError) {
      setStatus('error');
      triggerShake();
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    setStatus('loading');
    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          email: cleanEmail,
          source,
          website: honeypot,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Subscription failed. Please try again.');
      }

      setConfirmedEmail(cleanEmail);
      setSuccessMessage(
        payload.message || 'Confirmed — you are subscribed to The Morning Dispatch.',
      );
      setStatus('success');
      setEmail('');
      setTouched(false);
    } catch (err) {
      setStatus('error');
      setServerError(
        err instanceof Error ? err.message : 'Subscription failed. Please try again.',
      );
      triggerShake();
    }
  };

  const handleReset = () => {
    setStatus('idle');
    setServerError('');
    setSuccessMessage('');
    setConfirmedEmail('');
    setEmail('');
    setTouched(false);
  };

  return (
    <section
      aria-label="Newsletter subscription"
      className={`tk-widget-panel relative rounded-3xl overflow-hidden bg-gradient-to-br from-[#1A1238] via-[#24134A] to-[#130D2B] text-white border border-white/12 p-6 shadow-xl ${className}`}
    >
      {/* Subtle ambient editorial glow */}
      <div
        aria-hidden="true"
        className="tk-aurora-drift absolute inset-0 pointer-events-none opacity-35"
        style={{
          background:
            'radial-gradient(circle at 12% 14%, rgba(246, 41, 112, 0.42) 0%, transparent 52%), radial-gradient(circle at 92% 88%, rgba(255, 145, 56, 0.34) 0%, transparent 52%)',
        }}
      />

      <div className="relative z-10">
        <AnimatePresence mode="wait" initial={false}>
          {status === 'success' ? (
            <motion.div
              key="subscribed"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.98 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0.15 }
                  : { type: 'spring', stiffness: 320, damping: 26 }
              }
              className="relative py-2 text-center"
              role="status"
              aria-live="polite"
            >
              {/* One-shot diagonal confirmation light sweep */}
              {!prefersReducedMotion && (
                <motion.div
                  aria-hidden="true"
                  initial={{ x: '-140%', opacity: 0 }}
                  animate={{ x: '240%', opacity: [0, 0.45, 0] }}
                  transition={{ duration: 0.95, ease: [0.16, 1, 0.3, 1], delay: 0.08 }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.28) 50%, rgba(255,255,255,0) 100%)',
                  }}
                />
              )}

              {/* Animated check emblem with ripple rings & deterministic radial sparks */}
              <div className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center">
                {!prefersReducedMotion && (
                  <>
                    <motion.span
                      aria-hidden="true"
                      initial={{ scale: 0.7, opacity: 0.65 }}
                      animate={{ scale: 2.05, opacity: 0 }}
                      transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-0 rounded-full border border-emerald-400/60"
                    />
                    <motion.span
                      aria-hidden="true"
                      initial={{ scale: 0.75, opacity: 0.5 }}
                      animate={{ scale: 1.65, opacity: 0 }}
                      transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1], delay: 0.12 }}
                      className="absolute inset-0 rounded-full bg-emerald-400/20"
                    />
                    {SPARK_PARTICLES.map((spark) => (
                      <motion.span
                        key={spark.id}
                        aria-hidden="true"
                        initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                        animate={{ x: spark.x, y: spark.y, scale: [0, 1.1, 0], opacity: [1, 1, 0] }}
                        transition={{
                          duration: 0.72,
                          ease: [0.16, 1, 0.3, 1],
                          delay: 0.06 + spark.delay,
                        }}
                        className="absolute h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: spark.color }}
                      />
                    ))}
                  </>
                )}

                <motion.div
                  initial={prefersReducedMotion ? { scale: 1 } : { scale: 0.4, rotate: -16 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.15 }
                      : { type: 'spring', stiffness: 420, damping: 19, delay: 0.04 }
                  }
                  className="relative flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 text-[#0B1F1A] shadow-lg shadow-emerald-500/30"
                >
                  <MailCheck className="h-7 w-7 stroke-[2.2]" />
                </motion.div>
              </div>

              <p className="text-xs font-bold uppercase tracking-widest text-emerald-300 mb-1">
                Subscribed
              </p>
              <h3 className="font-headline text-xl font-extrabold text-white text-balance mb-1.5">
                Welcome aboard
              </h3>
              <p className="text-sm text-white/80 leading-relaxed mb-1">{successMessage}</p>
              <p className="text-xs text-white/55 truncate mb-5" title={confirmedEmail}>
                {confirmedEmail}
              </p>

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/8 px-4 py-2 text-xs font-semibold text-white/90 transition-colors hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F62970] whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Use another email</span>
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="form"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF9138] mb-2.5">
                <Mail className="h-3.5 w-3.5 text-[#F62970] shrink-0" />
                <span>Weekday Briefing</span>
              </div>

              <h2 className="font-headline text-2xl font-extrabold leading-tight text-white text-balance mb-2">
                {heading}
              </h2>
              <p className="text-sm text-white/75 leading-relaxed mb-5">{subheading}</p>

              <form onSubmit={handleSubmit} noValidate className="space-y-3">
                {/* Honeypot anti-spam field */}
                <input
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                  className="sr-only"
                  aria-hidden="true"
                />

                <label htmlFor={inputId} className="sr-only">
                  Email address
                </label>

                <motion.div
                  key={shakeCount}
                  initial={false}
                  animate={
                    shakeCount > 0 && !prefersReducedMotion
                      ? { x: [0, -7, 7, -5, 5, -2, 0] }
                      : { x: 0 }
                  }
                  transition={{ duration: 0.38, ease: [0.36, 0.07, 0.19, 0.97] }}
                  className="relative"
                >
                  <input
                    id={inputId}
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    required
                    disabled={status === 'loading'}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (serverError) setServerError('');
                      if (status === 'error') setStatus('idle');
                    }}
                    onBlur={() => {
                      if (email.trim().length > 0) {
                        setTouched(true);
                      }
                    }}
                    aria-invalid={Boolean(displayError)}
                    aria-describedby={displayError ? feedbackId : undefined}
                    placeholder="you@example.com"
                    className={`w-full rounded-xl bg-white/10 border px-4 py-3 pr-10 text-sm text-white placeholder:text-white/45 transition-colors focus:outline-none focus-visible:ring-2 disabled:opacity-60 ${
                      displayError
                        ? 'border-rose-400/80 focus-visible:ring-rose-400/70'
                        : isValidFormat
                          ? 'border-emerald-400/70 focus-visible:ring-emerald-400/60'
                          : 'border-white/20 focus:border-[#F62970] focus-visible:ring-[#F62970]/60'
                    }`}
                  />

                  <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center">
                    <AnimatePresence mode="wait" initial={false}>
                      {isValidFormat && !displayError && (
                        <motion.span
                          key="valid-icon"
                          initial={prefersReducedMotion ? { opacity: 1 } : { scale: 0.5, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.5, opacity: 0 }}
                          transition={{ duration: 0.16 }}
                          aria-hidden="true"
                          className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                        </motion.span>
                      )}
                      {displayError && (
                        <motion.span
                          key="error-icon"
                          initial={prefersReducedMotion ? { opacity: 1 } : { scale: 0.6, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={prefersReducedMotion ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
                          transition={{ duration: 0.16 }}
                          aria-hidden="true"
                          className="text-rose-300"
                        >
                          <AlertCircle className="h-4 w-4" />
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>

                <AnimatePresence initial={false}>
                  {displayError && (
                    <motion.p
                      id={feedbackId}
                      role="alert"
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18 }}
                      className="flex items-start gap-1.5 text-xs font-medium text-rose-200 leading-snug"
                    >
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-300" />
                      <span>{displayError}</span>
                    </motion.p>
                  )}

                  {typoSuggestion && !serverError && (
                    <motion.div
                      key="typo-hint"
                      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: 0.18 }}
                      className="text-xs text-white/75"
                    >
                      Did you mean{' '}
                      <button
                        type="button"
                        onClick={() => handleApplySuggestion(typoSuggestion)}
                        className="font-semibold text-[#FF9138] underline underline-offset-2 hover:text-white transition-colors cursor-pointer"
                      >
                        {typoSuggestion}
                      </button>
                      ?
                    </motion.div>
                  )}
                </AnimatePresence>

                <motion.button
                  type="submit"
                  disabled={status === 'loading'}
                  whileHover={prefersReducedMotion ? undefined : { scale: 1.015 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="aurora-cta-btn flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-65 disabled:cursor-not-allowed whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  {status === 'loading' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Subscribing...</span>
                    </>
                  ) : (
                    <>
                      <span>Subscribe Free</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  )}
                </motion.button>

                <p className="pt-0.5 text-[11px] text-white/55 leading-snug">
                  Free daily email · Unsubscribe anytime · No spam.
                </p>
              </form>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
