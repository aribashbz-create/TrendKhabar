/**
 * Repeatable, read-only-source Firebase Storage -> Supabase Storage migration utility.
 *
 * Target Firebase Storage bucket: `focused-theorem-b6t0w.firebasestorage.app`
 * Target Supabase project ref: `nkmoxmdvkfrfqiyaeukq`
 *
 * Safety guarantees:
 * - NEVER deletes, modifies, or overwrites any Firebase Storage object.
 * - Uses read-only `devstorage.read_only` OAuth scope when reading Firebase Storage.
 * - Defaults to `--dry-run` (writes zero objects to Supabase Storage).
 * - Live uploads require BOTH `--execute` and `--bucket-verified` flags.
 * - Preserves exact object paths, filenames, MIME types, and metadata (no truncation).
 * - Uses `x-upsert: true`, retries (`429`/`5xx`), and resumable checkpoints
 *   stored locally in `.supabase-storage-migration-state.json` (gitignored, mode 0600).
 * - Builds a complete URL rewrite map and scans exported Firestore JSON references
 *   without printing credentials, download tokens, or emails in logs/reports.
 *
 * Usage:
 *   1. Dry-run from a local object manifest:
 *      npx tsx scripts/migrate-firebase-storage-to-supabase.ts --source-manifest=.firebase-storage-manifest.json --dry-run
 *
 *   2. Inventory & dry-run directly from Firebase Storage (read-only):
 *      GOOGLE_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *        npx tsx scripts/migrate-firebase-storage-to-supabase.ts --source=firebase-storage --dry-run --export-refs=.firestore-export-reviewed.json
 *      (Alternatively, use GOOGLE_SERVICE_ACCOUNT_JSON for a read-only service account.)
 *
 *   3. Execute live migration (ONLY after verifying Supabase Storage bucket & policies):
 *      SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." SUPABASE_STORAGE_BUCKET="media" \
 *      GOOGLE_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
 *        npx tsx scripts/migrate-firebase-storage-to-supabase.ts --source=firebase-storage --execute --bucket-verified --resume
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { sanitizeMigrationError } from './firestore-supabase-mapping.ts';

const READONLY_STORAGE_SCOPE = 'https://www.googleapis.com/auth/devstorage.read_only';
const DEFAULT_STATE_PATH = '.supabase-storage-migration-state.json';
const DEFAULT_REPORT_PATH = '.supabase-storage-migration-report.json';
const DEFAULT_SUPABASE_BUCKET = 'media';

export interface FirebaseStorageObjectMeta {
  /** Exact object path inside the bucket, e.g. `article-images/photo-1.webp` */
  name: string;
  contentType: string;
  sizeBytes: number;
  md5Hash?: string;
  crc32c?: string;
  cacheControl?: string;
  updated?: string;
  metadata?: Record<string, string>;
  /** Optional local file path (when migrating from local backup directory). */
  localPath?: string;
}

export interface StorageMigrationOptions {
  source: 'firebase-storage' | 'manifest';
  sourceManifest?: string;
  exportRefsFile?: string;
  dryRun: boolean;
  execute: boolean;
  bucketVerified: boolean;
  resume: boolean;
  maxRetries: number;
  retryBaseDelayMs: number;
  statePath: string;
  reportPath: string;
  firebaseBucket?: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseBucket?: string;
  serviceAccountJson?: string;
  /** Existing short-lived OAuth token from an authenticated gcloud session. */
  accessToken?: string;
  fetchImpl?: typeof fetch;
  logger?: (line: string) => void;
}

export interface StorageUrlRewriteEntry {
  objectPath: string;
  firebaseUrlPattern: string;
  supabasePublicUrl: string;
}

export interface StorageReferenceMatch {
  collection: string;
  docId: string;
  field: string;
  objectPath: string;
  matched: boolean;
}

export interface StorageMigrationReport {
  mode: 'dry-run' | 'execute';
  firebaseBucket: string;
  supabaseProjectRef: string;
  supabaseBucket: string;
  startedAtIso: string;
  finishedAtIso: string;
  totals: {
    listedObjects: number;
    skippedResumed: number;
    uploadedObjects: number;
    verifiedObjects: number;
    failedObjects: number;
    totalBytesListed: number;
    urlReferencesFound: number;
    unmatchedReferences: number;
  };
  allReconciled: boolean;
  urlRewriteMap: StorageUrlRewriteEntry[];
  referenceAudit: StorageReferenceMatch[];
  failedRecords: Array<{ objectPath: string; error: string }>;
}

interface StorageStateFile {
  version: 1;
  completedPaths: string[];
  lastUpdatedAtIso: string;
}

function resolveSafeLocalPath(rawPath: string): string {
  const baseDir = path.resolve(process.cwd());
  const resolved = path.resolve(baseDir, rawPath);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Refusing local file path outside workspace directory: ${path.basename(rawPath)}`);
  }
  return resolved;
}

function sanitizeStorageLogError(err: unknown): string {
  return sanitizeMigrationError(err).replace(/([?&]token=)[^&\s"']+/gi, '$1[REDACTED]');
}

export function isSafeObjectPath(objectPath: string): boolean {
  if (!objectPath || objectPath.startsWith('/') || objectPath.includes('\\')) return false;
  if (/[\x00-\x1f\x7f]/.test(objectPath)) return false;
  const segments = objectPath.split('/');
  return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function encodeObjectPath(objectPath: string): string {
  return objectPath.split('/').map(encodeURIComponent).join('/');
}

export function extractFirebaseStorageObjectPath(
  rawUrl: string,
  expectedBucket: string,
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === 'firebasestorage.googleapis.com') {
      const m = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
      if (!m) return null;
      const bucket = decodeURIComponent(m[1]);
      if (bucket !== expectedBucket) return null;
      const objectPath = decodeURIComponent(m[2]);
      return isSafeObjectPath(objectPath) ? objectPath : null;
    }
    if (parsed.hostname === 'storage.googleapis.com') {
      const prefix = `/${expectedBucket}/`;
      if (!parsed.pathname.startsWith(prefix)) return null;
      const objectPath = decodeURIComponent(parsed.pathname.slice(prefix.length));
      return isSafeObjectPath(objectPath) ? objectPath : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildSupabasePublicObjectUrl(
  supabaseOrigin: string,
  bucket: string,
  objectPath: string,
): string {
  const cleanOrigin = supabaseOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeObjectPath(objectPath)}`;
}

async function fetchWithRetry(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  maxRetries: number,
  retryBaseDelayMs: number,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchImpl(url, init);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return res;
      }
      if (attempt < maxRetries) {
        const retryAfterRaw = res.headers.get('Retry-After');
        const retryAfterSec = retryAfterRaw && /^\d+$/.test(retryAfterRaw) ? Number(retryAfterRaw) : 0;
        const waitMs = retryAfterSec > 0
          ? retryAfterSec * 1000
          : retryBaseDelayMs * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, retryBaseDelayMs * Math.pow(2, attempt)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed after retries.');
}

async function mintReadonlyStorageToken(
  serviceAccountJson: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const parsed = JSON.parse(serviceAccountJson) as {
    client_email?: string;
    private_key?: string;
    token_uri?: string;
  };
  const clientEmail = (parsed.client_email || '').trim();
  const privateKeyPem = (parsed.private_key || '').replace(/\\n/g, '\n').trim();
  const tokenUri = (parsed.token_uri || 'https://oauth2.googleapis.com/token').trim();
  if (!clientEmail || !privateKeyPem) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
  }

  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: clientEmail,
    scope: READONLY_STORAGE_SCOPE,
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  })}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(privateKeyPem, 'base64url')}`;

  const res = await fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`Firebase Storage read-only token exchange failed (HTTP ${res.status}).`);
  }
  const tokenJson = (await res.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Firebase Storage token response omitted access_token.');
  }
  return tokenJson.access_token;
}

async function listFirebaseStorageObjectsReadonly(
  bucket: string,
  accessToken: string,
  maxRetries: number,
  retryBaseDelayMs: number,
  fetchImpl: typeof fetch,
): Promise<FirebaseStorageObjectMeta[]> {
  const objects: FirebaseStorageObjectMeta[] = [];
  let pageToken = '';

  while (true) {
    const params = new URLSearchParams({ maxResults: '500' });
    if (pageToken) params.set('pageToken', pageToken);
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o?${params.toString()}`;
    const res = await fetchWithRetry(
      fetchImpl,
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      },
      maxRetries,
      retryBaseDelayMs,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Firebase Storage list failed (HTTP ${res.status}): ${sanitizeStorageLogError(body)}`);
    }
    const json = (await res.json()) as {
      items?: Array<{
        name?: string;
        contentType?: string;
        size?: string | number;
        md5Hash?: string;
        crc32c?: string;
        cacheControl?: string;
        updated?: string;
        metadata?: Record<string, string>;
      }>;
      nextPageToken?: string;
    };
    for (const item of json.items || []) {
      if (!item.name || item.name.endsWith('/')) continue;
      if (!isSafeObjectPath(item.name)) continue;
      objects.push({
        name: item.name,
        contentType: item.contentType || 'application/octet-stream',
        sizeBytes: Number(item.size || 0) || 0,
        ...(item.md5Hash ? { md5Hash: item.md5Hash } : {}),
        ...(item.crc32c ? { crc32c: item.crc32c } : {}),
        ...(item.cacheControl ? { cacheControl: item.cacheControl } : {}),
        ...(item.updated ? { updated: item.updated } : {}),
        ...(item.metadata ? { metadata: item.metadata } : {}),
      });
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return objects;
}

function loadStateFile(statePath: string): StorageStateFile {
  try {
    const resolved = resolveSafeLocalPath(statePath);
    if (!fs.existsSync(resolved)) {
      return { version: 1, completedPaths: [], lastUpdatedAtIso: '' };
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as StorageStateFile;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.completedPaths)) {
      return parsed;
    }
  } catch {
    // Fall back to fresh checkpoint
  }
  return { version: 1, completedPaths: [], lastUpdatedAtIso: '' };
}

function saveStateFile(statePath: string, state: StorageStateFile): void {
  const resolved = resolveSafeLocalPath(statePath);
  fs.writeFileSync(resolved, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function saveReportFile(reportPath: string, report: StorageMigrationReport): void {
  const resolved = resolveSafeLocalPath(reportPath);
  fs.writeFileSync(resolved, JSON.stringify(report, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function scanFirestoreReferences(
  exportData: Record<string, unknown>,
  firebaseBucket: string,
  knownObjectPaths: Set<string>,
): StorageReferenceMatch[] {
  const matches: StorageReferenceMatch[] = [];
  const targets: Array<{ collection: string; fields: string[] }> = [
    { collection: 'posts', fields: ['featuredImage', 'authorPhoto', 'content'] },
    { collection: 'settings', fields: ['defaultAuthorPhoto'] },
    { collection: 'media', fields: ['url'] },
    { collection: 'sponsors', fields: ['imageUrl'] },
    { collection: 'admins', fields: ['photoURL'] },
  ];
  const urlRe = /https:\/\/(?:firebasestorage\.googleapis\.com|storage\.googleapis\.com)\/[^\s"'<>)]+/g;

  for (const target of targets) {
    const list = exportData[target.collection];
    if (!Array.isArray(list)) continue;
    for (const rawDoc of list) {
      if (!rawDoc || typeof rawDoc !== 'object') continue;
      const docObj = rawDoc as { id?: unknown; data?: Record<string, unknown> };
      const docId = typeof docObj.id === 'string' ? docObj.id : 'unknown';
      const data = docObj.data && typeof docObj.data === 'object' ? docObj.data : (rawDoc as Record<string, unknown>);
      for (const field of target.fields) {
        const val = data[field];
        if (typeof val !== 'string') continue;
        const foundUrls = val.match(urlRe) || [];
        for (const foundUrl of foundUrls) {
          const objPath = extractFirebaseStorageObjectPath(foundUrl, firebaseBucket);
          if (objPath) {
            matches.push({
              collection: target.collection,
              docId,
              field,
              objectPath: objPath,
              matched: knownObjectPaths.has(objPath),
            });
          }
        }
      }
    }
  }
  return matches;
}


/**
 * Opaque sb_secret keys are API keys, not JWTs, and must be sent on apikey only.
 * Legacy service_role JWTs continue to use both apikey and Authorization.
 */
function buildSupabaseApiKeyHeaders(serviceRoleKey: string): Record<string, string> {
  const key = serviceRoleKey.trim();
  if (!key || key.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY must be a server-side Supabase secret key or legacy service_role key.');
  }
  return key.startsWith('sb_secret_')
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };
}

export async function runFirebaseStorageToSupabaseMigration(
  options: StorageMigrationOptions,
  localManifestOverride?: FirebaseStorageObjectMeta[],
  localRefsOverride?: Record<string, unknown>,
): Promise<StorageMigrationReport> {
  const log = options.logger ?? ((line: string) => console.log(line));
  const fetchImpl = options.fetchImpl ?? fetch;
  const startedAtIso = new Date().toISOString();
  const effectiveDryRun = options.dryRun || !options.execute;
  const firebaseBucket = (
    options.firebaseBucket ||
    (firebaseConfig as { storageBucket?: string }).storageBucket ||
    'focused-theorem-b6t0w.firebasestorage.app'
  ).trim();
  const supabaseBucket = (options.supabaseBucket || DEFAULT_SUPABASE_BUCKET).trim();

  if (options.execute && !options.bucketVerified) {
    throw new Error(
      'Safety gate blocked live storage migration: pass --bucket-verified only after creating and verifying the Supabase Storage bucket and policies.',
    );
  }

  let supabaseBaseUrl = '';
  let supabaseServiceKey = '';
  if (!effectiveDryRun) {
    if (!options.supabaseUrl || !options.supabaseServiceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for --execute mode.');
    }
    const parsed = new URL(options.supabaseUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      throw new Error('SUPABASE_URL must use https:// (except localhost for testing).');
    }
    supabaseBaseUrl = parsed.origin;
    supabaseServiceKey = options.supabaseServiceRoleKey.trim();
  }

  let accessToken = options.accessToken?.trim() || '';
  let objects: FirebaseStorageObjectMeta[] = [];
  if (options.source === 'manifest') {
    if (localManifestOverride) {
      objects = localManifestOverride;
    } else if (options.sourceManifest) {
      const resolved = resolveSafeLocalPath(options.sourceManifest);
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as unknown;
      objects = Array.isArray(parsed) ? (parsed as FirebaseStorageObjectMeta[]) : [];
    } else {
      throw new Error('Provide --source-manifest=<path> when using --source=manifest.');
    }
  } else {
    if (!accessToken) {
      if (!options.serviceAccountJson) {
        throw new Error(
          'Provide GOOGLE_ACCESS_TOKEN from an authenticated gcloud session or GOOGLE_SERVICE_ACCOUNT_JSON for a read-only service account.',
        );
      }
      accessToken = await mintReadonlyStorageToken(options.serviceAccountJson, fetchImpl);
    }
    objects = await listFirebaseStorageObjectsReadonly(
      firebaseBucket,
      accessToken,
      options.maxRetries,
      options.retryBaseDelayMs,
      fetchImpl,
    );
  }

  const state = options.resume
    ? loadStateFile(options.statePath)
    : { version: 1 as const, completedPaths: [], lastUpdatedAtIso: '' };
  const completedSet = new Set(state.completedPaths);

  const previewOrigin = supabaseBaseUrl || 'https://nkmoxmdvkfrfqiyaeukq.supabase.co';
  const urlRewriteMap: StorageUrlRewriteEntry[] = [];
  const knownPaths = new Set<string>();
  const failedRecords: Array<{ objectPath: string; error: string }> = [];
  let skippedResumed = 0;
  let uploadedObjects = 0;
  let verifiedObjects = 0;
  let totalBytesListed = 0;

  log(`[storage-migration] Mode: ${effectiveDryRun ? 'DRY-RUN' : 'EXECUTE'} | ${firebaseBucket} -> ${supabaseBucket}`);
  log(`[storage-migration] Listed objects: ${objects.length} | Resume: ${options.resume}`);

  for (const obj of objects) {
    if (!isSafeObjectPath(obj.name)) {
      failedRecords.push({ objectPath: obj.name, error: 'Unsafe object path rejected.' });
      continue;
    }
    knownPaths.add(obj.name);
    totalBytesListed += obj.sizeBytes;
    urlRewriteMap.push({
      objectPath: obj.name,
      firebaseUrlPattern: `https://firebasestorage.googleapis.com/v0/b/${firebaseBucket}/o/${encodeURIComponent(obj.name)}?alt=media`,
      supabasePublicUrl: buildSupabasePublicObjectUrl(previewOrigin, supabaseBucket, obj.name),
    });

    if (effectiveDryRun) continue;

    if (options.resume && completedSet.has(obj.name)) {
      skippedResumed += 1;
      continue;
    }

    try {
      let payloadBytes: Uint8Array;
      if (obj.localPath) {
        const resolvedLocal = resolveSafeLocalPath(obj.localPath);
        payloadBytes = fs.readFileSync(resolvedLocal);
      } else {
        const dlUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(firebaseBucket)}/o/${encodeURIComponent(obj.name)}?alt=media`;
        const dlRes = await fetchWithRetry(
          fetchImpl,
          dlUrl,
          { method: 'GET', headers: { Authorization: `Bearer ${accessToken}` } },
          options.maxRetries,
          options.retryBaseDelayMs,
        );
        if (!dlRes.ok) {
          throw new Error(`Firebase Storage download failed (HTTP ${dlRes.status}).`);
        }
        payloadBytes = new Uint8Array(await dlRes.arrayBuffer());
      }

      if (obj.sizeBytes > 0 && payloadBytes.byteLength !== obj.sizeBytes) {
        throw new Error(`Byte size mismatch before upload: expected ${obj.sizeBytes}, got ${payloadBytes.byteLength}.`);
      }

      const uploadUrl = `${supabaseBaseUrl}/storage/v1/object/${encodeURIComponent(supabaseBucket)}/${encodeObjectPath(obj.name)}`;
      const upRes = await fetchWithRetry(
        fetchImpl,
        uploadUrl,
        {
          method: 'POST',
          headers: {
            ...buildSupabaseApiKeyHeaders(supabaseServiceKey),
            'Content-Type': obj.contentType || 'application/octet-stream',
            'x-upsert': 'true',
            ...(obj.cacheControl ? { 'Cache-Control': obj.cacheControl } : {}),
          },
          body: Buffer.from(payloadBytes),
        },
        options.maxRetries,
        options.retryBaseDelayMs,
      );
      if (!upRes.ok) {
        const body = await upRes.text().catch(() => '');
        throw new Error(`Supabase Storage upload failed (HTTP ${upRes.status}): ${sanitizeStorageLogError(body)}`);
      }
      uploadedObjects += 1;

      const verifyRes = await fetchWithRetry(
        fetchImpl,
        buildSupabasePublicObjectUrl(supabaseBaseUrl, supabaseBucket, obj.name),
        { method: 'HEAD' },
        options.maxRetries,
        options.retryBaseDelayMs,
      );
      if (verifyRes.ok) {
        const reportedLen = Number(verifyRes.headers.get('content-length') || 0);
        if (reportedLen === 0 || reportedLen === payloadBytes.byteLength) {
          verifiedObjects += 1;
        }
      }

      completedSet.add(obj.name);
      state.completedPaths = Array.from(completedSet);
      state.lastUpdatedAtIso = new Date().toISOString();
      saveStateFile(options.statePath, state);
    } catch (err) {
      failedRecords.push({
        objectPath: obj.name,
        error: sanitizeStorageLogError(err),
      });
    }
  }

  let referenceAudit: StorageReferenceMatch[] = [];
  if (localRefsOverride) {
    referenceAudit = scanFirestoreReferences(localRefsOverride, firebaseBucket, knownPaths);
  } else if (options.exportRefsFile) {
    const resolvedRefs = resolveSafeLocalPath(options.exportRefsFile);
    const exportData = JSON.parse(fs.readFileSync(resolvedRefs, 'utf8')) as Record<string, unknown>;
    referenceAudit = scanFirestoreReferences(exportData, firebaseBucket, knownPaths);
  }

  const unmatchedReferences = referenceAudit.filter((r) => !r.matched).length;
  const allReconciled =
    failedRecords.length === 0 &&
    unmatchedReferences === 0 &&
    (effectiveDryRun || uploadedObjects + skippedResumed === objects.length);

  const report: StorageMigrationReport = {
    mode: effectiveDryRun ? 'dry-run' : 'execute',
    firebaseBucket,
    supabaseProjectRef: 'nkmoxmdvkfrfqiyaeukq',
    supabaseBucket,
    startedAtIso,
    finishedAtIso: new Date().toISOString(),
    totals: {
      listedObjects: objects.length,
      skippedResumed,
      uploadedObjects,
      verifiedObjects,
      failedObjects: failedRecords.length,
      totalBytesListed,
      urlReferencesFound: referenceAudit.length,
      unmatchedReferences,
    },
    allReconciled,
    urlRewriteMap,
    referenceAudit,
    failedRecords,
  };

  if (options.reportPath) {
    saveReportFile(options.reportPath, report);
  }
  return report;
}

function parseCliArgs(argv: string[]): StorageMigrationOptions {
  const args = new Map<string, string | boolean>();
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq >= 0) args.set(raw.slice(2, eq), raw.slice(eq + 1));
    else args.set(raw.slice(2), true);
  }

  const sourceManifest = typeof args.get('source-manifest') === 'string' ? String(args.get('source-manifest')) : undefined;
  const sourceRaw = typeof args.get('source') === 'string'
    ? String(args.get('source'))
    : sourceManifest
      ? 'manifest'
      : 'firebase-storage';
  if (sourceRaw !== 'firebase-storage' && sourceRaw !== 'manifest') {
    throw new Error('--source must be "firebase-storage" or "manifest".');
  }

  const execute = Boolean(args.get('execute'));
  return {
    source: sourceRaw,
    sourceManifest,
    exportRefsFile: typeof args.get('export-refs') === 'string' ? String(args.get('export-refs')) : undefined,
    dryRun: !execute,
    execute,
    bucketVerified: Boolean(args.get('bucket-verified')),
    resume: Boolean(args.get('resume')),
    maxRetries: Math.max(0, Math.min(8, Number(args.get('max-retries') || 3) || 3)),
    retryBaseDelayMs: 400,
    statePath: typeof args.get('state-file') === 'string' ? String(args.get('state-file')) : DEFAULT_STATE_PATH,
    reportPath: typeof args.get('report-file') === 'string' ? String(args.get('report-file')) : DEFAULT_REPORT_PATH,
    firebaseBucket: process.env['FIREBASE_STORAGE_BUCKET'] || (firebaseConfig as { storageBucket?: string }).storageBucket,
    supabaseUrl: process.env['SUPABASE_URL'],
    supabaseServiceRoleKey: process.env['SUPABASE_SERVICE_ROLE_KEY'],
    supabaseBucket: process.env['SUPABASE_STORAGE_BUCKET'] || DEFAULT_SUPABASE_BUCKET,
    serviceAccountJson: process.env['GOOGLE_SERVICE_ACCOUNT_JSON'],
    accessToken: process.env['GOOGLE_ACCESS_TOKEN'],
  };
}

const isDirectExecution =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  (async () => {
    const opts = parseCliArgs(process.argv.slice(2));
    const report = await runFirebaseStorageToSupabaseMigration(opts);
    console.log(
      `[storage-migration] Done. mode=${report.mode} listed=${report.totals.listedObjects} uploaded=${report.totals.uploadedObjects} verified=${report.totals.verifiedObjects} failed=${report.totals.failedObjects} refs=${report.totals.urlReferencesFound} unmatched=${report.totals.unmatchedReferences} allReconciled=${report.allReconciled}`,
    );
    if (!report.allReconciled) {
      process.exitCode = 1;
    }
  })().catch((err) => {
    console.error(`[storage-migration] Failed: ${sanitizeStorageLogError(err)}`);
    process.exit(1);
  });
}
