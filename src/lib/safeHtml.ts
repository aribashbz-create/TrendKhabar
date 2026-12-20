import { sanitizeIsomorphicHtml } from './sharedUtils.ts';

export function sanitizeClientHtml(rawHtml: string, fallbackAlt = ''): string {
  return sanitizeIsomorphicHtml(rawHtml, fallbackAlt);
}
