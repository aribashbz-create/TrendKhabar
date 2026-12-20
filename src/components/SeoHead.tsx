import { useEffect } from 'react';
import { getCanonicalOrigin } from '../lib/seo.ts';
import {
  formatMetaDescription,
  formatMetaTitle,
  normalizeSingleSpaces,
} from '../lib/sharedUtils.ts';

interface SeoHeadProps {
  title: string;
  description: string;
  canonicalPath?: string;
  type?: 'website' | 'article';
  image?: string;
  siteName?: string;
  twitterSite?: string;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  author?: string;
  noIndex?: boolean;
  schemaData?: Record<string, unknown> | Record<string, unknown>[];
}

function setMetaTag(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function removeMetaTag(attr: 'name' | 'property', key: string) {
  const el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (el) el.remove();
}

export function SeoHead({
  title,
  description,
  canonicalPath,
  type = 'website',
  image,
  siteName = 'Trend Khabar',
  twitterSite,
  publishedTime,
  modifiedTime,
  section,
  author,
  noIndex = false,
  schemaData,
}: SeoHeadProps) {
  useEffect(() => {
    const cleanSiteName = normalizeSingleSpaces(siteName) || 'Trend Khabar';
    const cleanTitle = formatMetaTitle(title, cleanSiteName, 60);
    const cleanDescription = formatMetaDescription(description, '', 160);

    document.title = cleanTitle;
    const origin = getCanonicalOrigin();
    const canonicalUrl = `${origin}${canonicalPath ?? window.location.pathname}`;
    const resolvedImage = image
      ? image.startsWith('http')
        ? image
        : `${origin}${image}`
      : `${origin}/Khabar-01.png`;

    setMetaTag('name', 'description', cleanDescription);
    setMetaTag('property', 'og:title', cleanTitle);
    setMetaTag('property', 'og:description', cleanDescription);
    setMetaTag('property', 'og:type', type);
    setMetaTag('property', 'og:url', canonicalUrl);
    setMetaTag('property', 'og:site_name', cleanSiteName);
    setMetaTag('property', 'og:image', resolvedImage);

    setMetaTag('name', 'twitter:card', 'summary_large_image');
    setMetaTag('name', 'twitter:title', cleanTitle);
    setMetaTag('name', 'twitter:description', cleanDescription);
    setMetaTag('name', 'twitter:image', resolvedImage);
    if (twitterSite && twitterSite.trim()) {
      setMetaTag('name', 'twitter:site', twitterSite.trim());
    } else {
      removeMetaTag('name', 'twitter:site');
    }

    if (type === 'article' && publishedTime) {
      setMetaTag('property', 'article:published_time', publishedTime);
    } else {
      removeMetaTag('property', 'article:published_time');
    }

    if (type === 'article' && modifiedTime) {
      setMetaTag('property', 'article:modified_time', modifiedTime);
    } else {
      removeMetaTag('property', 'article:modified_time');
    }

    if (type === 'article' && section) {
      setMetaTag('property', 'article:section', section);
    } else {
      removeMetaTag('property', 'article:section');
    }

    if (author) {
      setMetaTag('name', 'author', normalizeSingleSpaces(author));
    } else {
      removeMetaTag('name', 'author');
    }

    let canonicalEl = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute('href', canonicalUrl);

    const shouldNoIndex = noIndex || canonicalPath === '/admin' || window.location.pathname === '/admin';
    let robotsEl = document.head.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (shouldNoIndex) {
      if (!robotsEl) {
        robotsEl = document.createElement('meta');
        robotsEl.name = 'robots';
        document.head.appendChild(robotsEl);
      }
      robotsEl.content = 'noindex,follow';
    } else {
      robotsEl?.remove();
    }

    const scriptId = 'meridian-jsonld-schema';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (schemaData) {
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = scriptId;
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = JSON.stringify(schemaData);
    } else if (scriptEl) {
      scriptEl.remove();
    }
  }, [
    title,
    description,
    canonicalPath,
    type,
    image,
    siteName,
    twitterSite,
    publishedTime,
    modifiedTime,
    section,
    author,
    noIndex,
    schemaData,
  ]);

  return null;
}
