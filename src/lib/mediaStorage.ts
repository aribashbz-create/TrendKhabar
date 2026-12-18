import type { User } from 'firebase/auth';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { isAuthorizedAdminUser, storage } from './firebase.ts';

export const MAX_ADMIN_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export async function uploadAdminImageFile(
  user: User,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> {
  if (!isAuthorizedAdminUser(user)) {
    throw new Error('An authorized admin Google account is required to upload images.');
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    throw new Error('Choose a JPG, PNG, WebP, or GIF image.');
  }
  if (file.size <= 0 || file.size > MAX_ADMIN_IMAGE_BYTES) {
    throw new Error('Image size must be greater than 0 and no larger than 8 MB.');
  }

  const safeName =
    file.name
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .slice(-90) || 'image';
  const suffix = Math.random().toString(36).slice(2, 10);
  const storagePath = `article-images/${user.uid}/${Date.now()}-${suffix}-${safeName}`;
  const imageRef = ref(storage, storagePath);
  const uploadTask = uploadBytesResumable(imageRef, file, {
    contentType: file.type,
    cacheControl: 'public,max-age=31536000,immutable',
  });

  return new Promise((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          onProgress?.(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      reject,
      () => {
        void getDownloadURL(uploadTask.snapshot.ref).then(resolve, reject);
      },
    );
  });
}

export async function deleteUploadedAdminImage(url: string): Promise<void> {
  if (!url.startsWith('https://firebasestorage.googleapis.com/')) return;
  const imageRef = ref(storage, url);
  try {
    await deleteObject(imageRef);
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (code !== 'storage/object-not-found') throw error;
  }
}

function extractStorageServerResponse(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const record = error as {
    customData?: { serverResponse?: unknown };
    serverResponse?: unknown;
  };
  const candidate = record.customData?.serverResponse ?? record.serverResponse;
  return typeof candidate === 'string' ? candidate : '';
}

function extractServerErrorDetail(serverResponse: string): {
  code?: number;
  message?: string;
} {
  if (!serverResponse) return {};
  try {
    const parsed = JSON.parse(serverResponse) as {
      error?: { code?: unknown; message?: unknown };
    };
    return {
      code: typeof parsed.error?.code === 'number' ? parsed.error.code : undefined,
      message: typeof parsed.error?.message === 'string' ? parsed.error.message : undefined,
    };
  } catch {
    return { message: serverResponse.slice(0, 200) };
  }
}

export function getAdminImageUploadErrorMessage(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const configuredBucket = storage.app.options.storageBucket || 'the configured bucket';

  if (code === 'storage/unauthorized') {
    return 'Image upload denied. Deploy the Firebase Storage rules and confirm that the Storage bucket is enabled.';
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/no-default-bucket') {
    return `Firebase Storage bucket (${configuredBucket}) is not available yet. Enable Cloud Storage in Firebase Console and deploy storage.rules, or use Google Drive / Image URL instead.`;
  }
  if (code === 'storage/quota-exceeded') {
    return 'Firebase Storage quota has been reached. Check the project storage quota and billing status.';
  }
  if (code === 'storage/unknown') {
    const serverResponse = extractStorageServerResponse(error);
    const { code: httpCode, message: serverMessage } = extractServerErrorDetail(serverResponse);
    if (
      httpCode === 404 ||
      /not found|bucket does not exist/i.test(serverResponse)
    ) {
      return `Firebase Storage bucket (${configuredBucket}) is not enabled yet (HTTP 404). Open Firebase Console → Storage → Get started to enable it and deploy storage.rules, or use Google Drive / Image URL instead.`;
    }
    if (httpCode === 403 || httpCode === 412) {
      return `Firebase Storage rejected the upload (HTTP ${httpCode}). Confirm Cloud Storage is enabled and storage.rules are deployed, or use Google Drive / Image URL instead.`;
    }
    if (serverMessage) {
      return `Image upload failed (${httpCode ? `HTTP ${httpCode}: ` : ''}${serverMessage}).`;
    }
    return `Firebase Storage upload failed (storage/unknown). Confirm the bucket (${configuredBucket}) is enabled in Firebase Console and storage.rules are deployed, or use Google Drive / Image URL instead.`;
  }
  return error instanceof Error ? error.message : 'Unable to upload this image.';
}
