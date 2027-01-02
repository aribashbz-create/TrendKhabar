/**
 * Client-side article submission validation helpers (Supabase-first architecture).
 * Note: Anonymous guest posting to Firestore is permanently disabled.
 * All article submissions go through the authenticated server API:
 *   POST /api/submissions  (creates pending row in Supabase PostgreSQL + Storage)
 *   PUT  /api/submissions/:id  (edits owner's pending/rejected row in Supabase)
 */

export const GUEST_POST_MIN_WORDS = 500;
export const GUEST_POST_MAX_IMAGE_BYTES = 400 * 1024; // 400 KB
export const GUEST_POST_MAX_URLS = 3;
export const GUEST_POST_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function resolveGuestImageMimeType(file: File): string {
  const reported = (file.type || '').trim().toLowerCase();
  if (GUEST_POST_ALLOWED_MIME_TYPES.has(reported)) return reported;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return EXTENSION_MIME_MAP[ext] || '';
}

export function validateGuestImageFile(file: File): string | null {
  const mime = resolveGuestImageMimeType(file);
  if (!mime || !GUEST_POST_ALLOWED_MIME_TYPES.has(mime)) {
    return 'Only JPG, PNG, and WebP images are allowed.';
  }
  if (file.size <= 0) {
    return 'The selected image file is empty.';
  }
  if (file.size > GUEST_POST_MAX_IMAGE_BYTES) {
    const sizeKb = Math.ceil(file.size / 1024);
    return `Image is too large (${sizeKb} KB). Maximum allowed size is 400 KB.`;
  }
  return null;
}

export function countGuestContentWords(raw: string): number {
  const text = (raw || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z0-9#]+;/gi, ' ');
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function countContentUrls(raw: string): number {
  if (!raw) return 0;
  const matches = new Set<string>();
  const urlRe = /https?:\/\/[^\s"'<>()]+|www\.[^\s"'<>()]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(raw)) !== null) {
    matches.add(m[0].toLowerCase().replace(/[.,;:!?)]+$/, ''));
  }
  return matches.size;
}

export async function fileToBase64Payload(file: File): Promise<{
  mimeType: string;
  base64: string;
}> {
  const mimeType = resolveGuestImageMimeType(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      if (!base64) {
        reject(new Error('Selected image could not be encoded.'));
        return;
      }
      resolve({ mimeType, base64 });
    };
    reader.readAsDataURL(file);
  });
}

export async function publishGuestArticle(): Promise<never> {
  throw new Error(
    'Direct anonymous Firestore submissions are disabled. Please sign in with Google and submit through /api/submissions.',
  );
}
