import { doc, increment, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { BLUEPRINT_LIMITS, db } from './firebase.ts';

export interface VisitorGeo {
  country: string;
  countryCode: string;
  city: string;
}

const GEO_CACHE_KEY = 'tk_visitor_geo_v1';
const SESSION_ID_KEY = 'tk_analytics_session_id_v1';
const SESSION_CREATED_KEY = 'tk_analytics_session_created_v1';
const ENTRY_SOURCE_KEY = 'tk_analytics_entry_source_v1';

const createdSessionsInMemory = new Set<string>();
let inFlightGeoPromise: Promise<VisitorGeo> | null = null;

function sanitizeAsciiId(raw: string, maxLen = BLUEPRINT_LIMITS.idMaxLength): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, maxLen);
  return cleaned || `sess-${Date.now()}`;
}

export function getOrCreateVisitorSessionId(): string {
  if (typeof window === 'undefined') {
    return sanitizeAsciiId(`srv-${Date.now()}`);
  }
  try {
    const existing = window.sessionStorage?.getItem(SESSION_ID_KEY);
    if (existing && BLUEPRINT_LIMITS.idPattern.test(existing)) {
      return existing;
    }
    const fresh = sanitizeAsciiId(
      `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    );
    window.sessionStorage?.setItem(SESSION_ID_KEY, fresh);
    return fresh;
  } catch {
    return sanitizeAsciiId(`tk_${Date.now().toString(36)}`);
  }
}

export function detectDeviceType(): 'Mobile' | 'Desktop' {
  if (typeof navigator === 'undefined') return 'Desktop';
  const ua = navigator.userAgent || '';
  if (/Mobi|Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return 'Mobile';
  }
  if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 768) {
    return 'Mobile';
  }
  return 'Desktop';
}

export function resolveTrafficSource(): string {
  if (typeof window === 'undefined') return 'Direct';

  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = (params.get('utm_source') || '').trim().toLowerCase();
    if (utmSource) {
      const mapped = mapReferrerOrUtm(utmSource);
      window.sessionStorage?.setItem(ENTRY_SOURCE_KEY, mapped);
      return mapped;
    }

    const ref = (document.referrer || '').trim();
    if (ref) {
      try {
        const refUrl = new URL(ref);
        if (refUrl.origin !== window.location.origin) {
          const mapped = mapReferrerOrUtm(refUrl.hostname.toLowerCase());
          window.sessionStorage?.setItem(ENTRY_SOURCE_KEY, mapped);
          return mapped;
        }
      } catch {
        // Ignore malformed referrer
      }
    }

    const cached = window.sessionStorage?.getItem(ENTRY_SOURCE_KEY);
    if (cached) return cached;

    window.sessionStorage?.setItem(ENTRY_SOURCE_KEY, 'Direct');
    return 'Direct';
  } catch {
    return 'Direct';
  }
}

function mapReferrerOrUtm(hostOrUtm: string): string {
  const val = hostOrUtm.toLowerCase();
  if (val.includes('google.')) return 'Google Search';
  if (val === 'google') return 'Google Search';
  if (val.includes('bing.') || val.includes('duckduckgo.') || val.includes('yahoo.')) {
    return 'Other Search';
  }
  if (val.includes('facebook.') || val.includes('fb.') || val === 'fb' || val === 'facebook') {
    return 'Facebook';
  }
  if (val.includes('whatsapp') || val.includes('wa.me')) return 'WhatsApp';
  if (val === 'x' || val.includes('twitter.') || val === 'twitter' || val === 't.co') return 'X';
  if (val.includes('linkedin.') || val === 'linkedin') return 'LinkedIn';
  if (val.includes('youtube.') || val.includes('youtu.be') || val === 'youtube') return 'YouTube';
  if (val.includes('instagram.') || val === 'instagram') return 'Instagram';
  if (val.includes('reddit.') || val === 'reddit') return 'Reddit';
  if (val.includes('news.ycombinator')) return 'Hacker News';
  const cleaned = val.replace(/^www\./, '').slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength);
  return cleaned || 'Referral';
}

function timezoneFallbackGeo(): VisitorGeo {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz.includes('/')) {
      const parts = tz.split('/');
      const city = (parts[parts.length - 1] || 'Unknown').replace(/_/g, ' ');
      const region = parts[0] || '';
      if (tz === 'Asia/Karachi') {
        return { country: 'Pakistan', countryCode: 'PK', city: 'Karachi' };
      }
      if (region === 'America') {
        return { country: 'United States', countryCode: 'US', city };
      }
      if (tz === 'Europe/London') {
        return { country: 'United Kingdom', countryCode: 'GB', city: 'London' };
      }
      return { country: 'Unknown', countryCode: 'XX', city };
    }
  } catch {
    // Ignore
  }
  return { country: 'Unknown', countryCode: 'XX', city: 'Unknown' };
}

function normalizeGeo(rawCountry?: string, rawCode?: string, rawCity?: string): VisitorGeo {
  const country =
    (rawCountry || '').trim().slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength) || 'Unknown';
  const code = (rawCode || '').trim().toUpperCase().slice(0, BLUEPRINT_LIMITS.countryCodeMaxLength);
  const countryCode = code.length >= 2 ? code : 'XX';
  const city = (rawCity || '').trim().slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength) || 'Unknown';
  return { country, countryCode, city };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2800): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveVisitorGeo(): Promise<VisitorGeo> {
  if (typeof window === 'undefined') {
    return { country: 'Unknown', countryCode: 'XX', city: 'Unknown' };
  }

  try {
    const cachedRaw = window.sessionStorage?.getItem(GEO_CACHE_KEY);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Partial<VisitorGeo>;
      if (parsed.country && parsed.countryCode && parsed.city) {
        return normalizeGeo(parsed.country, parsed.countryCode, parsed.city);
      }
    }
  } catch {
    // Ignore storage read failure
  }

  if (inFlightGeoPromise) return inFlightGeoPromise;

  inFlightGeoPromise = (async () => {
    const primary = await fetchJsonWithTimeout('https://ipapi.co/json/');
    if (primary && typeof primary.country_name === 'string' && primary.country_name) {
      const geo = normalizeGeo(
        String(primary.country_name),
        String(primary.country_code || 'XX'),
        String(primary.city || 'Unknown'),
      );
      try {
        window.sessionStorage?.setItem(GEO_CACHE_KEY, JSON.stringify(geo));
      } catch {
        // Ignore
      }
      return geo;
    }

    const secondary = await fetchJsonWithTimeout('https://get.geojs.io/v1/ip/geo.json');
    if (secondary && typeof secondary.country === 'string' && secondary.country) {
      const geo = normalizeGeo(
        String(secondary.country),
        String(secondary.country_code || 'XX'),
        String(secondary.city || 'Unknown'),
      );
      try {
        window.sessionStorage?.setItem(GEO_CACHE_KEY, JSON.stringify(geo));
      } catch {
        // Ignore
      }
      return geo;
    }

    return timezoneFallbackGeo();
  })().finally(() => {
    inFlightGeoPromise = null;
  });

  return inFlightGeoPromise;
}

function isSessionMarkedCreated(sessionId: string): boolean {
  if (createdSessionsInMemory.has(sessionId)) return true;
  try {
    return window.sessionStorage?.getItem(SESSION_CREATED_KEY) === sessionId;
  } catch {
    return false;
  }
}

function markSessionCreated(sessionId: string) {
  createdSessionsInMemory.add(sessionId);
  try {
    window.sessionStorage?.setItem(SESSION_CREATED_KEY, sessionId);
  } catch {
    // Ignore
  }
}

async function upsertActiveSession(payload: {
  sessionId: string;
  path: string;
  articleSlug: string;
  articleTitle: string;
  country: string;
  countryCode: string;
  city: string;
  source: string;
  deviceType: 'Mobile' | 'Desktop';
  lastSeenMs: number;
}): Promise<void> {
  const ref = doc(db, 'activeSessions', payload.sessionId);

  if (isSessionMarkedCreated(payload.sessionId)) {
    try {
      await updateDoc(ref, {
        path: payload.path,
        articleSlug: payload.articleSlug,
        articleTitle: payload.articleTitle,
        country: payload.country,
        countryCode: payload.countryCode,
        city: payload.city,
        source: payload.source,
        deviceType: payload.deviceType,
        lastSeenMs: payload.lastSeenMs,
        updatedAt: serverTimestamp(),
      });
      return;
    } catch {
      // Document may have been deleted or expired; fall through to re-create
    }
  }

  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    markSessionCreated(payload.sessionId);
  } catch {
    // Graceful fallback: never crash UI if offline/blocked
  }
}

export function trackPublicPageView(input: {
  path: string;
  articleSlug?: string;
  articleTitle?: string;
}): () => void {
  if (typeof window === 'undefined') return () => {};
  const cleanPath = (input.path || '/').trim().slice(0, BLUEPRINT_LIMITS.pathMaxLength) || '/';
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    return () => {};
  }

  let disposed = false;
  const startedAtMs = Date.now();
  const sessionId = getOrCreateVisitorSessionId();
  const visitId = sanitizeAsciiId(
    `pv_${startedAtMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const articleSlug = (input.articleSlug || '')
    .trim()
    .toLowerCase()
    .slice(0, BLUEPRINT_LIMITS.postSlugMaxLength);
  const articleTitle = (input.articleTitle || '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.titleMaxLength);
  const source = resolveTrafficSource();
  const deviceType = detectDeviceType();

  let geoSnapshot: VisitorGeo = { country: 'Unknown', countryCode: 'XX', city: 'Unknown' };
  let visitLogged = false;
  let lastLoggedDwell = 0;

  const commitDwell = async () => {
    if (!visitLogged) return;
    const elapsedSec = Math.min(7200, Math.max(0, Math.round((Date.now() - startedAtMs) / 1000)));
    if (elapsedSec <= lastLoggedDwell || elapsedSec < 2) return;
    lastLoggedDwell = elapsedSec;
    try {
      await updateDoc(doc(db, 'pageVisits', visitId), {
        dwellSeconds: elapsedSec,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  };

  void (async () => {
    geoSnapshot = await resolveVisitorGeo();
    if (disposed) return;

    const nowMs = Date.now();
    await upsertActiveSession({
      sessionId,
      path: cleanPath,
      articleSlug,
      articleTitle,
      country: geoSnapshot.country,
      countryCode: geoSnapshot.countryCode,
      city: geoSnapshot.city,
      source,
      deviceType,
      lastSeenMs: nowMs,
    });

    if (disposed) return;

    try {
      await setDoc(doc(db, 'pageVisits', visitId), {
        sessionId,
        path: cleanPath,
        articleSlug,
        articleTitle,
        country: geoSnapshot.country,
        countryCode: geoSnapshot.countryCode,
        city: geoSnapshot.city,
        source,
        deviceType,
        dwellSeconds: 0,
        visitedAtMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      visitLogged = true;
    } catch {
      // Non-fatal
    }
  })();

  const heartbeatInterval = window.setInterval(() => {
    if (disposed) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void upsertActiveSession({
      sessionId,
      path: cleanPath,
      articleSlug,
      articleTitle,
      country: geoSnapshot.country,
      countryCode: geoSnapshot.countryCode,
      city: geoSnapshot.city,
      source,
      deviceType,
      lastSeenMs: Date.now(),
    });
    void commitDwell();
  }, 25000);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      void commitDwell();
    }
  };

  const onPageHide = () => {
    void commitDwell();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);

  return () => {
    disposed = true;
    window.clearInterval(heartbeatInterval);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    void commitDwell();
  };
}

export async function recordTestAnalyticsVisit(input: {
  path: string;
  articleSlug?: string;
  articleTitle?: string;
  country: string;
  countryCode: string;
  city: string;
  source: string;
  deviceType: 'Mobile' | 'Desktop';
  dwellSeconds?: number;
  incrementArticleViews?: boolean;
}): Promise<{ sessionId: string; visitId: string }> {
  const nowMs = Date.now();
  const sessionId = sanitizeAsciiId(
    `sim_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  );
  const visitId = sanitizeAsciiId(
    `pv_sim_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  );
  const path = (input.path || '/').trim().slice(0, BLUEPRINT_LIMITS.pathMaxLength) || '/';
  const articleSlug = (input.articleSlug || '').trim().toLowerCase().slice(0, BLUEPRINT_LIMITS.postSlugMaxLength);
  const articleTitle = (input.articleTitle || '').trim().slice(0, BLUEPRINT_LIMITS.titleMaxLength);
  const country = (input.country || 'United States').trim().slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength);
  const countryCode = (input.countryCode || 'US').trim().toUpperCase().slice(0, BLUEPRINT_LIMITS.countryCodeMaxLength);
  const city = (input.city || 'New York').trim().slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength);
  const source = (input.source || 'Google Search').trim().slice(0, BLUEPRINT_LIMITS.geoLabelMaxLength);
  const deviceType: 'Mobile' | 'Desktop' = input.deviceType === 'Mobile' ? 'Mobile' : 'Desktop';

  await setDoc(doc(db, 'activeSessions', sessionId), {
    sessionId,
    path,
    articleSlug,
    articleTitle,
    country,
    countryCode,
    city,
    source,
    deviceType,
    lastSeenMs: nowMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'pageVisits', visitId), {
    sessionId,
    path,
    articleSlug,
    articleTitle,
    country,
    countryCode,
    city,
    source,
    deviceType,
    dwellSeconds: 0,
    visitedAtMs: nowMs,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const targetDwell = Math.min(7200, Math.max(0, Math.round(input.dwellSeconds ?? 145)));
  if (targetDwell > 0) {
    await updateDoc(doc(db, 'pageVisits', visitId), {
      dwellSeconds: targetDwell,
      updatedAt: serverTimestamp(),
    });
  }

  if (input.incrementArticleViews && articleSlug && BLUEPRINT_LIMITS.slugPattern.test(articleSlug)) {
    try {
      await updateDoc(doc(db, 'posts', articleSlug), {
        viewsCount: increment(1),
      });
    } catch {
      // Article may not be published or slug missing
    }
  }

  return { sessionId, visitId };
}
