import { useEffect } from 'react';
import {
  getCanonicalOrigin,
  normalizeCanonicalPath,
  optimizeSeoDescription,
  optimizeSeoTitle,
  resolveSeoImageUrl,
  type SeoMetadata,
} from '../lib/seo.ts';
import { normalizeSingleSpaces } from '../lib/sharedUtils.ts';

export interface SeoHeadProps {
  seo?: SeoMetadata;
  title?: string;
  description?: string;
  canonicalPath?: string;
  type?: 'website' | 'article';
  image?: string;
  siteName?: string;
  twitterSite?: string;
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  author?: string;
  tags?: string[];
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
  const els = document.head.querySelectorAll(`meta[${attr}="${key}"]`);
  els.forEach((el) => el.remove());
}

function syncArticleTags(tags?: string[]) {
  removeMetaTag('property', 'article:tag');
  if (!tags || tags.length === 0) return;
  for (const tag of tags.slice(0, 8)) {
    const clean = normalizeSingleSpaces(tag);
    if (!clean) continue;
    const el = document.createElement('meta');
    el.setAttribute('property', 'article:tag');
    el.setAttribute('content', clean);
    document.head.appendChild(el);
  }
}

export function SeoHead(props: SeoHeadProps) {
  const resolvedSeo: SeoMetadata = (() => {
    if (props.seo) return props.seo;

    const origin = getCanonicalOrigin();
    const cleanSiteName = normalizeSingleSpaces(props.siteName) || 'Trend Khabar';
    const cleanTitle = optimizeSeoTitle(props.title || cleanSiteName, {
      siteName: cleanSiteName,
      qualifiers: props.section ? [`${props.section} News`, props.section] : undefined,
    });
    const cleanDescription = optimizeSeoDescription(props.description, {
      contextAdditions: [
        props.section
          ? `Read verified ${props.section.toLowerCase()} reporting and analysis on ${cleanSiteName}.`
          : `Read verified global reporting and investigations on ${cleanSiteName}.`,
      ],
    });
    const resolvedPath = normalizeCanonicalPath(
      props.canonicalPath ?? (typeof window !== 'undefined' ? window.location.pathname : '/'),
    );
    const canonicalUrl = `${origin}${resolvedPath}`;
    const resolvedImage = resolveSeoImageUrl(props.image, origin);
    const twitterSite = normalizeSingleSpaces(props.twitterSite);

    return {
      title: cleanTitle,
      description: cleanDescription,
      canonicalPath: resolvedPath,
      canonicalUrl,
      ogType: props.type || 'website',
      ogTitle: cleanTitle,
      ogDescription: cleanDescription,
      ogImage: resolvedImage,
      ogUrl: canonicalUrl,
      ogSiteName: cleanSiteName,
      twitterCard: 'summary_large_image',
      twitterTitle: cleanTitle,
      twitterDescription: cleanDescription,
      twitterImage: resolvedImage,
      ...(twitterSite ? { twitterSite } : {}),
      ...(props.publishedTime ? { publishedTime: props.publishedTime } : {}),
      ...(props.modifiedTime ? { modifiedTime: props.modifiedTime } : {}),
      ...(props.section ? { section: props.section } : {}),
      ...(props.author ? { author: props.author } : {}),
      ...(props.tags && props.tags.length > 0 ? { tags: props.tags } : {}),
      ...(props.noIndex ? { noIndex: true } : {}),
      ...(props.schemaData ? { schemaData: props.schemaData } : {}),
    };
  })();

  const serializedSchema = resolvedSeo.schemaData ? JSON.stringify(resolvedSeo.schemaData) : '';
  const serializedTags = (resolvedSeo.tags || []).join('|');

  useEffect(() => {
    document.title = resolvedSeo.title;

    setMetaTag('name', 'description', resolvedSeo.description);
    setMetaTag('property', 'og:title', resolvedSeo.ogTitle);
    setMetaTag('property', 'og:description', resolvedSeo.ogDescription);
    setMetaTag('property', 'og:type', resolvedSeo.ogType);
    setMetaTag('property', 'og:url', resolvedSeo.ogUrl);
    setMetaTag('property', 'og:site_name', resolvedSeo.ogSiteName);
    setMetaTag('property', 'og:image', resolvedSeo.ogImage);

    setMetaTag('name', 'twitter:card', resolvedSeo.twitterCard);
    setMetaTag('name', 'twitter:title', resolvedSeo.twitterTitle);
    setMetaTag('name', 'twitter:description', resolvedSeo.twitterDescription);
    setMetaTag('name', 'twitter:image', resolvedSeo.twitterImage);

    if (resolvedSeo.twitterSite) {
      setMetaTag('name', 'twitter:site', resolvedSeo.twitterSite);
    } else {
      removeMetaTag('name', 'twitter:site');
    }

    if (resolvedSeo.ogType === 'article' && resolvedSeo.publishedTime) {
      setMetaTag('property', 'article:published_time', resolvedSeo.publishedTime);
    } else {
      removeMetaTag('property', 'article:published_time');
    }

    if (resolvedSeo.ogType === 'article' && resolvedSeo.modifiedTime) {
      setMetaTag('property', 'article:modified_time', resolvedSeo.modifiedTime);
    } else {
      removeMetaTag('property', 'article:modified_time');
    }

    if (resolvedSeo.ogType === 'article' && resolvedSeo.section) {
      setMetaTag('property', 'article:section', resolvedSeo.section);
    } else {
      removeMetaTag('property', 'article:section');
    }

    if (resolvedSeo.ogType === 'article' && resolvedSeo.tags && resolvedSeo.tags.length > 0) {
      syncArticleTags(resolvedSeo.tags);
    } else {
      removeMetaTag('property', 'article:tag');
    }

    if (resolvedSeo.author) {
      setMetaTag('name', 'author', normalizeSingleSpaces(resolvedSeo.author));
    } else {
      removeMetaTag('name', 'author');
    }

    const canonicalEls = Array.from(
      document.head.querySelectorAll('link[rel="canonical"]'),
    ) as HTMLLinkElement[];
    let canonicalEl = canonicalEls[0] ?? null;
    for (let i = 1; i < canonicalEls.length; i += 1) {
      canonicalEls[i].remove();
    }
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute('href', resolvedSeo.canonicalUrl);

    const normalizedPathname = window.location.pathname.replace(/\/+$/, '') || '/';
    const isAdminRoute =
      resolvedSeo.canonicalPath === '/admin' ||
      normalizedPathname === '/admin' ||
      normalizedPathname.startsWith('/admin/');
    const shouldNoIndex = Boolean(resolvedSeo.noIndex) || Boolean(resolvedSeo.robotsContent) || isAdminRoute;
    let robotsEl = document.head.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (shouldNoIndex) {
      if (!robotsEl) {
        robotsEl = document.createElement('meta');
        robotsEl.name = 'robots';
        document.head.appendChild(robotsEl);
      }
      robotsEl.content = resolvedSeo.robotsContent || (isAdminRoute ? 'noindex, nofollow' : 'noindex, follow');
    } else {
      robotsEl?.remove();
    }

    const scriptId = 'meridian-jsonld-schema';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (serializedSchema) {
      if (!scriptEl) {
        scriptEl = document.createElement('script');
        scriptEl.id = scriptId;
        scriptEl.type = 'application/ld+json';
        document.head.appendChild(scriptEl);
      }
      scriptEl.textContent = serializedSchema;
    } else if (scriptEl) {
      scriptEl.remove();
    }
  }, [
    resolvedSeo.title,
    resolvedSeo.description,
    resolvedSeo.canonicalPath,
    resolvedSeo.canonicalUrl,
    resolvedSeo.ogType,
    resolvedSeo.ogTitle,
    resolvedSeo.ogDescription,
    resolvedSeo.ogImage,
    resolvedSeo.ogUrl,
    resolvedSeo.ogSiteName,
    resolvedSeo.twitterCard,
    resolvedSeo.twitterTitle,
    resolvedSeo.twitterDescription,
    resolvedSeo.twitterImage,
    resolvedSeo.twitterSite,
    resolvedSeo.publishedTime,
    resolvedSeo.modifiedTime,
    resolvedSeo.section,
    resolvedSeo.author,
    resolvedSeo.noIndex,
    resolvedSeo.robotsContent,
    serializedTags,
    serializedSchema,
  ]);

  return null;
}
