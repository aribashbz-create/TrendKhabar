import type { User } from 'firebase/auth';
import {
  deleteDoc,
  doc,
} from 'firebase/firestore';
import {
  deleteObject,
  ref,
} from 'firebase/storage';
import {
  auth,
  checkIsAuthorizedFirebaseAdmin,
  db,
  storage,
  waitForFirebaseAuthReady,
} from './firebase.ts';
import { fetchWithAdminAuth } from './indexingClient.ts';

export const MAX_ADMIN_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_STORED_IMAGE_BYTES = 650 * 1024;
const MAX_BASE64_LENGTH = 900_000;

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

const UPLOADED_MEDIA_PATH_RE = /\/api\/media\/([a-z0-9-]+)$/;

function resolveImageMimeType(file: File): string {
  const reported = (file.type || '').trim().toLowerCase();
  if (ALLOWED_IMAGE_TYPES.has(reported)) return reported;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return EXTENSION_MIME_MAP[ext] || '';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function loadHtmlImage(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then((bitmap) => ({
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => bitmap.close(),
    }));
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image file. Try a different JPG, PNG, WebP, or GIF.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function optimizeImageForStorage(
  file: File,
  mimeType: string,
): Promise<{ blob: Blob; mimeType: string }> {
  if (file.size <= MAX_STORED_IMAGE_BYTES) {
    return { blob: file, mimeType };
  }

  if (mimeType === 'image/gif') {
    throw new Error(
      'Animated GIFs must be 650 KB or smaller. For larger images, upload a JPG, PNG, or WebP (auto-optimized).',
    );
  }

  const decoded = await loadHtmlImage(file);
  try {
    const maxDimensions = [1600, 1280, 1024, 800, 640];
    const targetMimes = ['image/webp', 'image/jpeg'];
    const qualities = [0.82, 0.72, 0.62, 0.52, 0.42];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image optimization.');
    }

    for (const maxEdge of maxDimensions) {
      const longest = Math.max(decoded.width, decoded.height, 1);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const targetWidth = Math.max(1, Math.round(decoded.width * scale));
      const targetHeight = Math.max(1, Math.round(decoded.height * scale));
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      for (const targetMime of targetMimes) {
        for (const quality of qualities) {
          ctx.clearRect(0, 0, targetWidth, targetHeight);
          if (targetMime === 'image/jpeg') {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetWidth, targetHeight);
          }
          decoded.draw(ctx, targetWidth, targetHeight);
          const candidate = await canvasToBlob(canvas, targetMime, quality);
          if (
            candidate &&
            candidate.type === targetMime &&
            candidate.size > 0 &&
            candidate.size <= MAX_STORED_IMAGE_BYTES
          ) {
            return { blob: candidate, mimeType: targetMime };
          }
        }
      }
    }
  } finally {
    decoded.cleanup();
  }

  throw new Error('This image could not be compressed below 650 KB. Please choose a smaller image.');
}

function buildSafeFilename(rawName: string): string {
  return (
    rawName
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .slice(-180) || 'image'
  );
}

function extractUploadedMediaId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const directMatch = trimmed.match(UPLOADED_MEDIA_PATH_RE);
  if (directMatch?.[1]) return directMatch[1];
  try {
    const parsed = new URL(trimmed);
    const match = parsed.pathname.match(UPLOADED_MEDIA_PATH_RE);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

export interface UploadedAdminImageResult {
  url: string;
  mimeType: string;
  mediaAssetId?: string;
}

export async function uploadAdminImageFile(
  user: User | null,
  file: File,
  onProgress?: (percent: number) => void,
  options?: {
    altText?: string;
    caption?: string;
    recordInMediaLibrary?: boolean;
  },
): Promise<UploadedAdminImageResult> {
  const readyUser = (await waitForFirebaseAuthReady()) || user || auth.currentUser;
  if (!readyUser || !(await checkIsAuthorizedFirebaseAdmin(readyUser))) {
    throw new Error('An authorized admin session is required to upload images.');
  }
  const detectedMimeType = resolveImageMimeType(file);
  if (!detectedMimeType || !ALLOWED_IMAGE_TYPES.has(detectedMimeType)) {
    throw new Error('Choose a JPG, PNG, WebP, or GIF image.');
  }
  if (file.size <= 0 || file.size > MAX_ADMIN_IMAGE_BYTES) {
    throw new Error('Image size must be greater than 0 and no larger than 8 MB.');
  }

  onProgress?.(10);
  const { blob, mimeType } = await optimizeImageForStorage(file, detectedMimeType);

  onProgress?.(40);
  const buffer = await blob.arrayBuffer();
  const dataBase64 = arrayBufferToBase64(buffer);
  if (dataBase64.length < 16 || dataBase64.length > MAX_BASE64_LENGTH) {
    throw new Error('Optimized image exceeds the maximum supported upload size.');
  }

  const filename = buildSafeFilename(file.name);
  onProgress?.(70);

  const response = await fetchWithAdminAuth('/api/admin/media/upload', {
    method: 'POST',
    body: JSON.stringify({
      filename,
      mimeType,
      dataBase64,
      altText: options?.altText,
      caption: options?.caption,
      recordInMediaLibrary: Boolean(options?.recordInMediaLibrary),
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    url?: string;
    mimeType?: string;
    mediaAssetId?: string;
    error?: string;
  };
  if (!response.ok || !payload.url) {
    throw new Error(
      payload.error || `Supabase Storage upload failed (HTTP ${response.status}).`,
    );
  }

  onProgress?.(100);
  return {
    url: payload.url,
    mimeType: payload.mimeType || mimeType,
    ...(payload.mediaAssetId ? { mediaAssetId: payload.mediaAssetId } : {}),
  };
}

export async function deleteUploadedAdminImage(url: string): Promise<void> {
  const readyUser = (await waitForFirebaseAuthReady()) || auth.currentUser;
  if (!readyUser || !(await checkIsAuthorizedFirebaseAdmin(readyUser))) {
    throw new Error('An authorized, email-verified admin session is required to delete images.');
  }

  const trimmed = url.trim();
  if (trimmed.includes('/storage/v1/object/public/')) {
    const res = await fetchWithAdminAuth(
      `/api/admin/media/storage-object?imageUrl=${encodeURIComponent(trimmed)}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || `Unable to delete Supabase Storage image (HTTP ${res.status}).`);
    }
    return;
  }

  const mediaId = extractUploadedMediaId(trimmed);
  if (mediaId) {
    await deleteDoc(doc(db, 'uploaded_images', mediaId)).catch(() => {});
    return;
  }

  if (!trimmed.startsWith('https://firebasestorage.googleapis.com/')) return;
  const imageRef = ref(storage, trimmed);
  try {
    await deleteObject(imageRef);
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (
      code !== 'storage/object-not-found' &&
      code !== 'storage/bucket-not-found' &&
      code !== 'storage/no-default-bucket'
    ) {
      throw error;
    }
  }
}

export function getAdminImageUploadErrorMessage(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  if (code === 'permission-denied') {
    return 'Upload denied. Please sign in with a verified admin account and retry.';
  }
  if (code === 'resource-exhausted') {
    return 'Upload limit reached for today. Please try again later or paste an image URL.';
  }
  if (code === 'invalid-argument') {
    return 'Image file could not be stored. Try a smaller JPG, PNG, or WebP image.';
  }
  if (code === 'storage/unknown' || code === 'storage/bucket-not-found' || code === 'storage/no-default-bucket') {
    return 'Storage bucket is unavailable. Verify Supabase Storage configuration or paste an image URL.';
  }
  if (code === 'storage/unauthorized') {
    return 'Image upload denied. Sign in with a verified admin account and retry.';
  }
  return error instanceof Error ? error.message : 'Unable to upload this image.';
}
