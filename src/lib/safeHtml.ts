import { cleanArticleBodyHtml } from './sharedUtils.ts';

export function sanitizeClientHtml(
  rawHtml: string,
  articleTitle = '',
  fallbackAlt = '',
): string {
  return cleanArticleBodyHtml(rawHtml, articleTitle, fallbackAlt);
}
