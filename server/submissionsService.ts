/**
 * Supabase-first Article Submission & Editorial Review Service.
 *
 * Guarantees:
 * - Writes exclusively to Supabase PostgreSQL (`public.posts`) and Supabase Storage.
 * - Never writes new articles or images to Firestore.
 * - Enforces server-side validation: 500-word minimum, max 3 URLs, 400KB image cap,
 *   MIME allowlist + magic-byte verification, HTML sanitization, duplicate protection,
 *   and honeypot spam checks.
 * - Keeps contributor email addresses strictly private (never returned in public APIs).
 * - Owners can only view/edit their own pending or rejected submissions.
 * - Only authorized admins can approve, publish, or reject submissions.
 */

import crypto from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import {
  DEFAULT_PUBLIC_AUTHOR,
  estimateReadingTimeMinutes,
  normalizeSingleSpaces,
  stripHtmlToPlainText,
  truncateAtWordBoundary,
} from '../src/lib/sharedUtils.ts';
import {
  buildSupabaseApiKeyHeaders,
  SupabaseAdapterError,
} from './supabaseAdapter.ts';
import {
  resolveSupabaseAuthConfig,
  type ServerEnvMap,
  type VerifiedSupabaseUser,
} from './supabaseAuth.ts';

export const SUBMISSION_MIN_WORDS = 500;
export const SUBMISSION_MAX_URLS = 3;
export const SUBMISSION_MAX_IMAGE_BYTES = 400 * 1024; // 400 KB
export const SUBMISSION_ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const SLUG_RE = /^[a-z0-9-]+$/;

export type SubmissionStatus = 'draft' | 'published' | 'scheduled' | 'pending' | 'rejected';

export interface SupabaseCategoryOption {
  id: string;
  slug: string;
  name: string;
  description: string;
  displayOrder: number;
}

export interface UserSubmissionDto {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  featuredImage: string;
  featuredImageAlt: string;
  categorySlug: string;
  categoryName: string;
  authorName: string;
  status: SubmissionStatus;
  isUserSubmission: boolean;
  rejectionReason: string;
  readingTimeMinutes: number;
  submittedAt: string;
  publishedAt: string | null;
  updatedAt: string;
  canEdit: boolean;
}

export interface SubmissionInputPayload {
  title?: unknown;
  categorySlug?: unknown;
  authorName?: unknown;
  content?: unknown;
  featuredImageAlt?: unknown;
  imageMimeType?: unknown;
  imageBase64?: unknown;
  website?: unknown; // Honeypot field
}

function assertConfiguredServiceRole(cfg: Awaited<ReturnType<typeof resolveSupabaseAuthConfig>>) {
  if (!cfg.supabaseUrl || !cfg.serviceRoleKey) {
    throw new SupabaseAdapterError(
      'unconfigured',
      'Supabase server credentials (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) are not configured.',
      503,
    );
  }
}

export function slugifyTitle(input: string, maxLen = 100): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, maxLen)
    .replace(/^-+|-+$/g, '');
  return cleaned || `article-${Date.now()}`;
}

export function sanitizeSubmissionHtml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const hasBlockTags = /<(?:p|h[1-6]|ul|ol|li|blockquote|div|br)\b/i.test(trimmed);
  const formatted = hasBlockTags
    ? trimmed
    : trimmed
        .split(/\n{2,}/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
          const escaped = block
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\n/g, '<br />');
          return `<p>${escaped}</p>`;
        })
        .join('\n');

  return sanitizeHtml(formatted, {
    allowedTags: [
      'p',
      'br',
      'strong',
      'b',
      'em',
      'i',
      'u',
      'h2',
      'h3',
      'h4',
      'ul',
      'ol',
      'li',
      'blockquote',
      'a',
      'code',
      'pre',
      'hr',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
    },
    allowedSchemes: ['http', 'https'],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        rel: 'noopener noreferrer nofollow',
        target: '_blank',
      }),
    },
  }).trim();
}

export function countPlainWords(htmlOrText: string): number {
  const plain = stripHtmlToPlainText(htmlOrText || '');
  if (!plain) return 0;
  return plain.split(/\s+/).filter(Boolean).length;
}

export function countUrlsInSubmission(htmlOrText: string): number {
  if (!htmlOrText) return 0;
  const matches = new Set<string>();
  const urlRe = /https?:\/\/[^\s"'<>()]+|www\.[^\s"'<>()]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(htmlOrText)) !== null) {
    matches.add(m[0].toLowerCase().replace(/[.,;:!?)]+$/, ''));
  }
  return matches.size;
}

function verifyImageMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (bytes.byteLength < 12) return false;
  if (mimeType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    const riff =
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46;
    const webp =
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    return riff && webp;
  }
  return false;
}

export function validateAndDecodeSubmissionImage(
  mimeTypeRaw: unknown,
  dataBase64Raw: unknown,
): { mimeType: string; bytes: Uint8Array; ext: string } {
  const mimeType = typeof mimeTypeRaw === 'string' ? mimeTypeRaw.trim().toLowerCase() : '';
  if (!SUBMISSION_ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Only JPG, PNG, and WebP featured images are allowed.',
      400,
    );
  }
  const rawB64 = typeof dataBase64Raw === 'string' ? dataBase64Raw.trim() : '';
  const cleanedB64 = rawB64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleanedB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanedB64)) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Invalid featured image payload.',
      400,
    );
  }
  const buf = Buffer.from(cleanedB64, 'base64');
  if (buf.byteLength <= 0) {
    throw new SupabaseAdapterError('invalid_input', 'Featured image file is empty.', 400);
  }
  if (buf.byteLength > SUBMISSION_MAX_IMAGE_BYTES) {
    throw new SupabaseAdapterError(
      'invalid_input',
      `Featured image exceeds the 400KB limit (${Math.ceil(buf.byteLength / 1024)}KB).`,
      400,
    );
  }
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  if (!verifyImageMagicBytes(bytes, mimeType)) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Image file content does not match its declared JPG, PNG, or WebP format.',
      400,
    );
  }
  return { mimeType, bytes, ext: MIME_EXTENSION_MAP[mimeType] || 'jpg' };
}

export async function listPublicSupabaseCategories(options: {
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
} = {}): Promise<SupabaseCategoryOption[]> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  if (!cfg.supabaseUrl || !cfg.serviceRoleKey) {
    return [];
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const url = `${cfg.supabaseUrl}/rest/v1/categories?select=id,slug,name,description,display_order&order=display_order.asc,name.asc&limit=100`;
  const res = await fetchImpl(url, { method: 'GET', headers });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Unable to load categories from Supabase (HTTP ${res.status}).`,
      502,
    );
  }
  const rows = (await res.json()) as Record<string, unknown>[];
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({
      id: String(r.id || r.slug || ''),
      slug: String(r.slug || '').trim().toLowerCase(),
      name: normalizeSingleSpaces(String(r.name || '')),
      description: normalizeSingleSpaces(String(r.description || '')),
      displayOrder: Math.max(0, Math.floor(Number(r.display_order || 0))),
    }))
    .filter((c) => c.slug && c.name);
}

async function uploadImageToSupabaseStorage(options: {
  cfg: Awaited<ReturnType<typeof resolveSupabaseAuthConfig>>;
  userId: string;
  slug: string;
  bytes: Uint8Array;
  mimeType: string;
  ext: string;
  fetchImpl: typeof fetch;
}): Promise<{ publicUrl: string; objectPath: string }> {
  const { cfg, userId, slug, bytes, mimeType, ext, fetchImpl } = options;
  const randomSuffix = crypto.randomBytes(6).toString('hex');
  const safeUser = userId.replace(/[^a-zA-Z0-9-]/g, '');
  const safeSlug = slug.replace(/[^a-z0-9-]/g, '').slice(0, 64) || 'article';
  const objectPath = `submissions/${safeUser}/${safeSlug}-${randomSuffix}.${ext}`;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  const uploadUrl = `${cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;

  const headers = {
    ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
    'Content-Type': mimeType,
    'x-upsert': 'false',
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
  const res = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers,
    body: bytes as BodyInit,
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Failed to upload featured image to Supabase Storage (HTTP ${res.status}).`,
      502,
    );
  }
  const publicUrl = `${cfg.supabaseUrl}/storage/v1/object/public/${encodeURIComponent(cfg.storageBucket)}/${encodedPath}`;
  return { publicUrl, objectPath };
}

async function deleteImageFromSupabaseStorage(options: {
  cfg: Awaited<ReturnType<typeof resolveSupabaseAuthConfig>>;
  objectPath: string;
  fetchImpl: typeof fetch;
}): Promise<void> {
  const encodedPath = options.objectPath.split('/').map(encodeURIComponent).join('/');
  const deleteUrl = `${options.cfg.supabaseUrl}/storage/v1/object/${encodeURIComponent(options.cfg.storageBucket)}/${encodedPath}`;
  await options
    .fetchImpl(deleteUrl, {
      method: 'DELETE',
      headers: buildSupabaseApiKeyHeaders(options.cfg.serviceRoleKey),
    })
    .catch(() => undefined);
}

function mapRowToOwnerDto(row: Record<string, unknown>): UserSubmissionDto {
  const rawStatus = typeof row.status === 'string' ? row.status.toLowerCase() : 'pending';
  const status: SubmissionStatus =
    rawStatus === 'published' ||
    rawStatus === 'rejected' ||
    rawStatus === 'draft' ||
    rawStatus === 'scheduled'
      ? rawStatus
      : 'pending';
  const publishedMs = Number(row.published_at_ms || 0);
  const createdAt =
    typeof row.created_at === 'string' ? row.created_at : new Date().toISOString();
  const updatedAt =
    typeof row.updated_at === 'string' ? row.updated_at : createdAt;
  const submittedAt =
    typeof row.submitted_at === 'string' && row.submitted_at ? row.submitted_at : createdAt;

  return {
    id: String(row.id || ''),
    slug: String(row.slug || ''),
    title: String(row.title || ''),
    excerpt: String(row.excerpt || ''),
    content: String(row.content || ''),
    featuredImage: String(row.featured_image || ''),
    featuredImageAlt: String(row.featured_image_alt || ''),
    categorySlug: String(row.category_slug || ''),
    categoryName: String(row.category_name || ''),
    authorName: String(row.author_name || DEFAULT_PUBLIC_AUTHOR.name),
    status,
    isUserSubmission: Boolean(row.is_user_submission),
    rejectionReason: String(row.rejection_reason || ''),
    readingTimeMinutes: Math.max(1, Math.floor(Number(row.reading_time_minutes || 1))),
    submittedAt,
    publishedAt: publishedMs > 0 ? new Date(publishedMs).toISOString() : null,
    updatedAt,
    canEdit: status === 'pending' || status === 'rejected',
  };
}

function validateAndSanitizeSubmissionText(payload: SubmissionInputPayload) {
  if (typeof payload.website === 'string' && payload.website.trim().length > 0) {
    throw new SupabaseAdapterError('invalid_input', 'Spam check failed.', 400);
  }
  const title = normalizeSingleSpaces(typeof payload.title === 'string' ? payload.title : '').slice(
    0,
    240,
  );
  if (!title || title.length < 5) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Please enter a valid article title (at least 5 characters).',
      400,
    );
  }

  const categorySlug =
    typeof payload.categorySlug === 'string'
      ? payload.categorySlug.trim().toLowerCase()
      : '';
  if (!categorySlug || !SLUG_RE.test(categorySlug)) {
    throw new SupabaseAdapterError('invalid_input', 'Please select a valid category.', 400);
  }

  const authorName = normalizeSingleSpaces(
    typeof payload.authorName === 'string' ? payload.authorName : '',
  ).slice(0, 120);
  if (!authorName || authorName.length < 2) {
    throw new SupabaseAdapterError('invalid_input', 'Please enter a valid author name.', 400);
  }

  const rawContent = typeof payload.content === 'string' ? payload.content.trim() : '';
  if (!rawContent) {
    throw new SupabaseAdapterError('invalid_input', 'Article content is required.', 400);
  }

  const urlCount = countUrlsInSubmission(rawContent);
  if (urlCount > SUBMISSION_MAX_URLS) {
    throw new SupabaseAdapterError(
      'invalid_input',
      `Articles may contain at most ${SUBMISSION_MAX_URLS} URLs.`,
      400,
    );
  }

  const sanitizedContent = sanitizeSubmissionHtml(rawContent);
  const wordCount = countPlainWords(sanitizedContent);
  if (wordCount < SUBMISSION_MIN_WORDS) {
    throw new SupabaseAdapterError(
      'invalid_input',
      `Article content must contain at least ${SUBMISSION_MIN_WORDS} words (currently ${wordCount}).`,
      400,
    );
  }

  const featuredImageAlt =
    normalizeSingleSpaces(
      typeof payload.featuredImageAlt === 'string' ? payload.featuredImageAlt : '',
    ).slice(0, 200) || title;

  const plainText = stripHtmlToPlainText(sanitizedContent);
  const excerpt = truncateAtWordBoundary(plainText, 220);

  return {
    title,
    categorySlug,
    authorName,
    sanitizedContent,
    featuredImageAlt,
    excerpt,
    wordCount,
  };
}

export async function listUserSubmissions(options: {
  user: VerifiedSupabaseUser;
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
}): Promise<UserSubmissionDto[]> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  assertConfiguredServiceRole(cfg);
  const fetchImpl = options.fetchImpl ?? fetch;

  const url = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  url.searchParams.set(
    'select',
    'id,slug,title,excerpt,content,featured_image,featured_image_alt,category_slug,category_name,author_name,status,is_user_submission,rejection_reason,reading_time_minutes,submitted_at,published_at_ms,created_at,updated_at',
  );
  url.searchParams.set('submitted_by_user_id', `eq.${options.user.id}`);
  url.searchParams.set('order', 'created_at.desc');
  url.searchParams.set('limit', '100');

  const res = await fetchImpl(url.toString(), {
    method: 'GET',
    headers: buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Unable to load your submissions (HTTP ${res.status}).`,
      502,
    );
  }
  const rows = (await res.json()) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows.map(mapRowToOwnerDto) : [];
}

export async function createUserSubmission(options: {
  user: VerifiedSupabaseUser;
  payload: SubmissionInputPayload;
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
}): Promise<UserSubmissionDto> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  assertConfiguredServiceRole(cfg);
  const fetchImpl = options.fetchImpl ?? fetch;

  const validated = validateAndSanitizeSubmissionText(options.payload);
  const imageData = validateAndDecodeSubmissionImage(
    options.payload.imageMimeType,
    options.payload.imageBase64,
  );

  // Verify category exists in Supabase
  const categories = await listPublicSupabaseCategories({ env: options.env, fetchImpl });
  const matchedCat = categories.find((c) => c.slug === validated.categorySlug);
  if (!matchedCat) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Selected category does not exist in Supabase categories.',
      400,
    );
  }

  const baseHeaders = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const baseSlug = slugifyTitle(validated.title);

  // Duplicate submission guard: block identical title/slug from same user in last 24h
  const dupUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  dupUrl.searchParams.set('select', 'id,slug,title,status,created_at');
  dupUrl.searchParams.set('submitted_by_user_id', `eq.${options.user.id}`);
  dupUrl.searchParams.set('order', 'created_at.desc');
  dupUrl.searchParams.set('limit', '50');
  const dupRes = await fetchImpl(dupUrl.toString(), { method: 'GET', headers: baseHeaders });
  if (dupRes.ok) {
    const existingRows = (await dupRes.json()) as Record<string, unknown>[];
    const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
    const normTitle = validated.title.toLowerCase();
    const isDuplicate =
      Array.isArray(existingRows) &&
      existingRows.some((r) => {
        const existingTitle = normalizeSingleSpaces(String(r.title || '')).toLowerCase();
        const createdMs = Date.parse(String(r.created_at || ''));
        return (
          existingTitle === normTitle &&
          (r.status === 'pending' || (Number.isFinite(createdMs) && createdMs >= cutoffMs))
        );
      });
    if (isDuplicate) {
      throw new SupabaseAdapterError(
        'invalid_input',
        'A duplicate submission with this title already exists. Please edit your existing submission instead.',
        409,
      );
    }
  }

  // Ensure unique slug
  let finalSlug = baseSlug;
  const slugCheckUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  slugCheckUrl.searchParams.set('select', 'slug');
  slugCheckUrl.searchParams.set('slug', `eq.${baseSlug}`);
  slugCheckUrl.searchParams.set('limit', '1');
  const slugCheckRes = await fetchImpl(slugCheckUrl.toString(), {
    method: 'GET',
    headers: baseHeaders,
  });
  if (slugCheckRes.ok) {
    const rows = (await slugCheckRes.json()) as unknown[];
    if (Array.isArray(rows) && rows.length > 0) {
      finalSlug = `${baseSlug.slice(0, 88)}-${crypto.randomBytes(3).toString('hex')}`;
    }
  }

  const uploaded = await uploadImageToSupabaseStorage({
    cfg,
    userId: options.user.id,
    slug: finalSlug,
    bytes: imageData.bytes,
    mimeType: imageData.mimeType,
    ext: imageData.ext,
    fetchImpl,
  });

  const nowIso = new Date().toISOString();
  const postId = finalSlug;
  const rowPayload: Record<string, unknown> = {
    id: postId,
    title: validated.title,
    slug: finalSlug,
    excerpt: validated.excerpt,
    content: validated.sanitizedContent,
    featured_image: uploaded.publicUrl,
    featured_image_alt: validated.featuredImageAlt,
    category_slug: matchedCat.slug,
    category_name: matchedCat.name,
    tag_slugs: [],
    tag_names: [],
    author_uid: options.user.id,
    author_name: validated.authorName,
    author_bio: '',
    author_photo: options.user.avatarUrl || '',
    author_email: options.user.email, // Kept strictly private in DB
    status: 'pending',
    is_user_submission: true,
    submitted_by_user_id: options.user.id,
    submitted_at: nowIso,
    rejection_reason: '',
    is_trending: false,
    trending_started_at_ms: 0,
    trending_expires_at_ms: 0,
    is_breaking: false,
    is_featured: false,
    editors_choice: false,
    seo_title: validated.title.slice(0, 120),
    seo_description: validated.excerpt.slice(0, 160),
    reading_time_minutes: estimateReadingTimeMinutes(validated.sanitizedContent),
    views_count: 0,
    scheduled_for_ms: 0,
    published_at_ms: 0,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const insertRes = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/posts`, {
    method: 'POST',
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(rowPayload),
  });

  if (!insertRes.ok) {
    await deleteImageFromSupabaseStorage({
      cfg,
      objectPath: uploaded.objectPath,
      fetchImpl,
    });
    throw new SupabaseAdapterError(
      'upstream_error',
      `Failed to save submission to Supabase (HTTP ${insertRes.status}).`,
      502,
    );
  }

  const inserted = (await insertRes.json()) as Record<string, unknown>[];
  const savedRow = Array.isArray(inserted) && inserted[0] ? inserted[0] : rowPayload;
  return mapRowToOwnerDto(savedRow);
}

export async function updateUserSubmission(options: {
  user: VerifiedSupabaseUser;
  submissionId: string;
  payload: SubmissionInputPayload;
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
}): Promise<UserSubmissionDto> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  assertConfiguredServiceRole(cfg);
  const fetchImpl = options.fetchImpl ?? fetch;

  const cleanId = options.submissionId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    throw new SupabaseAdapterError('invalid_input', 'Invalid submission ID.', 400);
  }

  const baseHeaders = buildSupabaseApiKeyHeaders(cfg.serviceRoleKey);
  const lookupUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  lookupUrl.searchParams.set(
    'select',
    'id,slug,status,submitted_by_user_id,featured_image',
  );
  lookupUrl.searchParams.set('id', `eq.${cleanId}`);
  lookupUrl.searchParams.set('limit', '1');
  const lookupRes = await fetchImpl(lookupUrl.toString(), {
    method: 'GET',
    headers: baseHeaders,
  });
  if (!lookupRes.ok) {
    throw new SupabaseAdapterError('upstream_error', 'Unable to load submission.', 502);
  }
  const rows = (await lookupRes.json()) as Record<string, unknown>[];
  const existing = Array.isArray(rows) ? rows[0] : undefined;
  if (!existing) {
    throw new SupabaseAdapterError('invalid_input', 'Submission not found.', 404);
  }
  if (String(existing.submitted_by_user_id || '') !== options.user.id) {
    throw new SupabaseAdapterError(
      'forbidden',
      'You do not have permission to edit this submission.',
      403,
    );
  }
  const currentStatus = String(existing.status || '').toLowerCase();
  if (currentStatus !== 'pending' && currentStatus !== 'rejected') {
    throw new SupabaseAdapterError(
      'forbidden',
      'Published or scheduled articles cannot be edited from the contributor dashboard.',
      403,
    );
  }

  const validated = validateAndSanitizeSubmissionText(options.payload);
  const categories = await listPublicSupabaseCategories({ env: options.env, fetchImpl });
  const matchedCat = categories.find((c) => c.slug === validated.categorySlug);
  if (!matchedCat) {
    throw new SupabaseAdapterError(
      'invalid_input',
      'Selected category does not exist in Supabase categories.',
      400,
    );
  }

  let featuredImage = String(existing.featured_image || '');
  let newUploadedPath: string | null = null;
  if (options.payload.imageBase64) {
    const imageData = validateAndDecodeSubmissionImage(
      options.payload.imageMimeType,
      options.payload.imageBase64,
    );
    const uploaded = await uploadImageToSupabaseStorage({
      cfg,
      userId: options.user.id,
      slug: String(existing.slug || cleanId),
      bytes: imageData.bytes,
      mimeType: imageData.mimeType,
      ext: imageData.ext,
      fetchImpl,
    });
    featuredImage = uploaded.publicUrl;
    newUploadedPath = uploaded.objectPath;
  }

  const nowIso = new Date().toISOString();
  const patchPayload = {
    title: validated.title,
    excerpt: validated.excerpt,
    content: validated.sanitizedContent,
    featured_image: featuredImage,
    featured_image_alt: validated.featuredImageAlt,
    category_slug: matchedCat.slug,
    category_name: matchedCat.name,
    author_name: validated.authorName,
    author_email: options.user.email,
    status: 'pending',
    rejection_reason: '',
    seo_title: validated.title.slice(0, 120),
    seo_description: validated.excerpt.slice(0, 160),
    reading_time_minutes: estimateReadingTimeMinutes(validated.sanitizedContent),
    submitted_at: nowIso,
    updated_at: nowIso,
  };

  const patchUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  patchUrl.searchParams.set('id', `eq.${cleanId}`);
  patchUrl.searchParams.set('submitted_by_user_id', `eq.${options.user.id}`);

  const patchRes = await fetchImpl(patchUrl.toString(), {
    method: 'PATCH',
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(patchPayload),
  });
  if (!patchRes.ok) {
    if (newUploadedPath) {
      await deleteImageFromSupabaseStorage({ cfg, objectPath: newUploadedPath, fetchImpl });
    }
    throw new SupabaseAdapterError(
      'upstream_error',
      `Failed to update submission (HTTP ${patchRes.status}).`,
      502,
    );
  }
  const updated = (await patchRes.json()) as Record<string, unknown>[];
  return mapRowToOwnerDto(updated[0] || { ...existing, ...patchPayload });
}

const UUID_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function approveUserSubmission(options: {
  admin: Pick<VerifiedSupabaseUser, 'id'>;
  submissionId: string;
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  assertConfiguredServiceRole(cfg);
  const fetchImpl = options.fetchImpl ?? fetch;

  const cleanId = options.submissionId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    throw new SupabaseAdapterError('invalid_input', 'Invalid submission ID.', 400);
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const patchUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  patchUrl.searchParams.set('id', `eq.${cleanId}`);

  const reviewerId = UUID_ID_RE.test(options.admin.id) ? options.admin.id : null;

  const res = await fetchImpl(patchUrl.toString(), {
    method: 'PATCH',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({
      status: 'published',
      published_at_ms: nowMs,
      reviewed_by_user_id: reviewerId,
      reviewed_at: nowIso,
      rejection_reason: '',
      updated_at: nowIso,
    }),
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Failed to approve submission (HTTP ${res.status}).`,
      502,
    );
  }
  const rows = (await res.json()) as Record<string, unknown>[];
  if (!Array.isArray(rows) || !rows[0]) {
    throw new SupabaseAdapterError('invalid_input', 'Submission not found.', 404);
  }
  return rows[0];
}

export async function rejectUserSubmission(options: {
  admin: Pick<VerifiedSupabaseUser, 'id'>;
  submissionId: string;
  reason?: string;
  env?: ServerEnvMap;
  fetchImpl?: typeof fetch;
}): Promise<Record<string, unknown>> {
  const cfg = await resolveSupabaseAuthConfig(options.env);
  assertConfiguredServiceRole(cfg);
  const fetchImpl = options.fetchImpl ?? fetch;

  const cleanId = options.submissionId.trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    throw new SupabaseAdapterError('invalid_input', 'Invalid submission ID.', 400);
  }
  const nowIso = new Date().toISOString();
  const safeReason = normalizeSingleSpaces(options.reason || '').slice(0, 500);
  const patchUrl = new URL(`${cfg.supabaseUrl}/rest/v1/posts`);
  patchUrl.searchParams.set('id', `eq.${cleanId}`);

  const reviewerId = UUID_ID_RE.test(options.admin.id) ? options.admin.id : null;

  const res = await fetchImpl(patchUrl.toString(), {
    method: 'PATCH',
    headers: {
      ...buildSupabaseApiKeyHeaders(cfg.serviceRoleKey),
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({
      status: 'rejected',
      rejection_reason: safeReason,
      reviewed_by_user_id: reviewerId,
      reviewed_at: nowIso,
      updated_at: nowIso,
    }),
  });
  if (!res.ok) {
    throw new SupabaseAdapterError(
      'upstream_error',
      `Failed to reject submission (HTTP ${res.status}).`,
      502,
    );
  }
  const rows = (await res.json()) as Record<string, unknown>[];
  if (!Array.isArray(rows) || !rows[0]) {
    throw new SupabaseAdapterError('invalid_input', 'Submission not found.', 404);
  }
  return rows[0];
}
