import type { User } from 'firebase/auth';
import {
  deleteObject,
  getDownloadURL,
  ref,
  refFromURL,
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
  const imageRef = refFromURL(storage, url);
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

export function getAdminImageUploadErrorMessage(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  if (code === 'storage/unauthorized') {
    return 'Image upload denied. Deploy the Firebase Storage rules and confirm that the Storage bucket is enabled.';
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/no-default-bucket') {
    return 'Firebase Storage bucket is not available yet. Enable Cloud Storage for this Firebase project, then retry.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Firebase Storage quota has been reached. Check the project storage quota and billing status.';
  }
  return error instanceof Error ? error.message : 'Unable to upload this image.';
}
