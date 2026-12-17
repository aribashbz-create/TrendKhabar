import { useEffect, useRef } from 'react';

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

export function GoogleIntegrationsHead({
  ga4MeasurementId,
  gscVerificationTag,
  pathname,
}: {
  ga4MeasurementId?: string;
  gscVerificationTag?: string;
  pathname: string;
}) {
  const cleanGa4Id = normalizeGa4MeasurementId(ga4MeasurementId);
  const cleanGscToken = extractGscVerificationContent(gscVerificationTag);
  const lastTrackedPageViewRef = useRef<string>('');

  useEffect(() => {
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
  }, [cleanGscToken]);

  useEffect(() => {
    const srcId = 'tk-ga4-gtag-src';
    const initId = 'tk-ga4-gtag-init';
    const existingSrc = document.getElementById(srcId) as HTMLScriptElement | null;
    const existingInit = document.getElementById(initId) as HTMLScriptElement | null;

    if (!cleanGa4Id) {
      existingSrc?.remove();
      existingInit?.remove();
      return;
    }

    const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cleanGa4Id)}`;
    if (!existingSrc || existingSrc.src !== expectedSrc) {
      existingSrc?.remove();
      const srcScript = document.createElement('script');
      srcScript.id = srcId;
      srcScript.async = true;
      srcScript.src = expectedSrc;
      srcScript.setAttribute('data-load-state', 'loading');
      srcScript.addEventListener('load', () => {
        srcScript.setAttribute('data-load-state', 'loaded');
      });
      srcScript.addEventListener('error', () => {
        srcScript.setAttribute('data-load-state', 'error');
      });
      document.head.appendChild(srcScript);
    }

    if (!existingInit || existingInit.getAttribute('data-ga4-id') !== cleanGa4Id) {
      existingInit?.remove();
      window.dataLayer = window.dataLayer || [];
      if (typeof window.gtag !== 'function') {
        window.gtag = function gtag() {
          // eslint-disable-next-line prefer-rest-params
          window.dataLayer?.push(arguments);
        };
      }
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
  }, [cleanGa4Id]);

  useEffect(() => {
    if (!cleanGa4Id || typeof window.gtag !== 'function') return;
    const pageKey = `${cleanGa4Id}|${pathname}`;
    if (lastTrackedPageViewRef.current === pageKey) return;
    lastTrackedPageViewRef.current = pageKey;
    window.gtag('event', 'page_view', {
      page_path: pathname,
      page_location: window.location.href,
      send_to: cleanGa4Id,
    });
  }, [cleanGa4Id, pathname]);

  return null;
}
