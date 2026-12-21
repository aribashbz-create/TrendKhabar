import { useEffect, useRef } from 'react';
import { useSsrData } from '../lib/ssrContext.tsx';

const GA4_ID_REGEX = /^G-[A-Z0-9]{4,20}$/i;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{6,160}$/;

export function normalizeGa4MeasurementId(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (!GA4_ID_REGEX.test(trimmed)) return '';
  return trimmed.toUpperCase();
}

export function extractGscVerificationContent(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  const contentAttrMatch = trimmed.match(/content\s*=\s*["']([^"']+)["']/i);
  const candidate = (contentAttrMatch ? contentAttrMatch[1] : trimmed).trim();
  if (!TOKEN_REGEX.test(candidate)) return '';
  return candidate;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

interface ArticleViewDetail {
  slug: string;
  category: string;
  author: string;
  publishedDate: string;
}

function isArticlePath(pathname: string): boolean {
  return /^\/(?:post|news|article|blog)\/[^/]+/i.test(pathname);
}

export function GoogleIntegrationsHead({
  ga4MeasurementId,
  gscVerificationTag,
  pathname,
}: {
  ga4MeasurementId?: string;
  gscVerificationTag?: string;
  pathname: string;
}) {
  const ssrData = useSsrData();
  const cleanGa4Id = normalizeGa4MeasurementId(ga4MeasurementId) || normalizeGa4MeasurementId(ssrData?.ga4MeasurementId);
  const gtmHasGa4 = Boolean(ssrData?.gtmHasGa4);
  const cleanGscToken = extractGscVerificationContent(gscVerificationTag);
  const lastTrackedKeyRef = useRef<string>('');

  // Absolute security rule: Never run GA4 or GSC meta injection on /admin
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');

  // Search Console Verification Tag management
  useEffect(() => {
    if (isAdmin) return;
    const selector = 'meta[name="google-site-verification"]';
    let metaEl = document.head.querySelector(selector) as HTMLMetaElement | null;

    if (cleanGscToken) {
      if (!metaEl) {
        metaEl = document.createElement('meta');
        metaEl.setAttribute('name', 'google-site-verification');
        metaEl.setAttribute('data-managed-by', 'trend-khabar-admin');
        document.head.appendChild(metaEl);
      }
      metaEl.setAttribute('content', cleanGscToken);
    } else if (metaEl && metaEl.getAttribute('data-managed-by') === 'trend-khabar-admin') {
      metaEl.remove();
    }
  }, [cleanGscToken, isAdmin]);

  // Ensure window.dataLayer & window.gtag exist on public pages
  useEffect(() => {
    if (isAdmin) return;
    window.dataLayer = window.dataLayer || [];
    if (typeof window.gtag !== 'function') {
      window.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer?.push(arguments);
      };
    }
  }, [isAdmin]);

  // Direct gtag script injection ONLY if GTM container does not already manage GA4
  useEffect(() => {
    if (isAdmin) return;
    const srcId = 'tk-ga4-gtag-src';
    const initId = 'tk-ga4-gtag-init';
    const existingSrc = document.getElementById(srcId) as HTMLScriptElement | null;
    const existingInit = document.getElementById(initId) as HTMLScriptElement | null;

    if (!cleanGa4Id || gtmHasGa4) {
      existingSrc?.remove();
      existingInit?.remove();
      return;
    }

    const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cleanGa4Id)}`;
    const injectFallbackGtag = () => {
      const existingSrcNow = document.getElementById(srcId) as HTMLScriptElement | null;
      if (!existingSrcNow || existingSrcNow.src !== expectedSrc) {
        existingSrcNow?.remove();
        const srcScript = document.createElement('script');
        srcScript.id = srcId;
        srcScript.async = true;
        srcScript.defer = true;
        srcScript.src = expectedSrc;
        document.head.appendChild(srcScript);
      }

      const existingInitNow = document.getElementById(initId) as HTMLScriptElement | null;
      if (!existingInitNow || existingInitNow.getAttribute('data-ga4-id') !== cleanGa4Id) {
        existingInitNow?.remove();
        const initScript = document.createElement('script');
        initScript.id = initId;
        initScript.setAttribute('data-ga4-id', cleanGa4Id);
        initScript.textContent = [
          'window.dataLayer = window.dataLayer || [];',
          'window.gtag = window.gtag || function gtag(){dataLayer.push(arguments);};',
          `gtag('js', new Date());`,
          `gtag('config', ${JSON.stringify(cleanGa4Id)}, { send_page_view: false });`,
        ].join('\n');
        document.head.appendChild(initScript);
      }
    };

    const timer = window.setTimeout(injectFallbackGtag, 1500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [cleanGa4Id, gtmHasGa4, isAdmin]);

  // Public Pageview Tracking with Custom Dimensions for Articles
  useEffect(() => {
    if (isAdmin) return;

    const sendPageView = (articleMeta?: Partial<ArticleViewDetail>) => {
      const pageKey = `${cleanGa4Id || 'gtm'}|${pathname}|${articleMeta?.slug || ''}`;
      if (lastTrackedKeyRef.current === pageKey) return;
      lastTrackedKeyRef.current = pageKey;

      const eventParams: Record<string, unknown> = {
        page_path: pathname,
        page_location: typeof window !== 'undefined' ? window.location.href : '',
      };

      if (articleMeta) {
        if (articleMeta.category) eventParams.article_category = articleMeta.category;
        if (articleMeta.author) eventParams.article_author = articleMeta.author;
        if (articleMeta.publishedDate) eventParams.article_published_date = articleMeta.publishedDate;
      }

      if (cleanGa4Id && !gtmHasGa4) {
        eventParams.send_to = cleanGa4Id;
      }

      if (typeof window.gtag === 'function') {
        window.gtag('event', 'page_view', eventParams);
      }
      if (Array.isArray(window.dataLayer)) {
        window.dataLayer.push({
          event: 'tk_page_view',
          ...eventParams,
        });
      }
    };

    if (isArticlePath(pathname)) {
      // Check if SSR payload already has the matching article
      if (
        ssrData?.route.kind === 'article' &&
        ssrData.route.data?.article &&
        pathname.includes(ssrData.route.slug)
      ) {
        const art = ssrData.route.data.article;
        sendPageView({
          slug: art.slug,
          category: art.categoryName || art.category?.name || '',
          author: art.authorName || '',
          publishedDate: art.publishedAt || art.createdAt || '',
        });
      }

      // Listen for client-side article load events
      const handleArticleView = (evt: Event) => {
        const detail = (evt as CustomEvent<ArticleViewDetail>).detail;
        if (detail && pathname.includes(detail.slug)) {
          sendPageView(detail);
        }
      };

      window.addEventListener('tk:article-view', handleArticleView);
      return () => {
        window.removeEventListener('tk:article-view', handleArticleView);
      };
    }

    // Non-article public route
    sendPageView();
  }, [cleanGa4Id, gtmHasGa4, isAdmin, pathname, ssrData]);

  if (isAdmin) return null;
  return null;
}
