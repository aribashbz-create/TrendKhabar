/**
 * Repeatable, read-only-source Firestore -> Supabase PostgreSQL migration utility.
 *
 * Target Supabase project ref: `nkmoxmdvkfrfqiyaeukq`
 * Target schema migration: `20261224074508_trendkhabar_parallel_firestore_schema`
 *
 * Safety guarantees:
 * - NEVER writes to, updates, or deletes any Firestore document.
 * - Supports `--export-only` to capture a single local JSON export (0600 perms)
 *   so repeated dry-runs and imports do NOT consume Firestore daily read quota.
 * - Defaults to `--dry-run` (writes zero rows to Supabase).
 * - Live imports require BOTH `--execute` and `--schema-verified` flags.
 * - Refuses to silently discard unmapped fields or incompatible records.
 * - Never truncates `uploaded_images.data_base64`.
 * - Uses PostgREST upsert (`resolution=merge-duplicates`) with exact conflict keys.
 * - Supports pagination, batching, exponential-backoff retries, and resumable
 *   checkpoints stored locally in `.supabase-migration-state.json` (gitignored).
 * - Never prints credentials, emails, message bodies, or base64 payloads in logs.
 *
 * Usage:
 *   1. Single quota-safe read-only export from Firestore to local JSON:
 *      GOOGLE_SERVICE_ACCOUNT_JSON="$(cat sa.json)" \
 *        npx tsx scripts/migrate-firestore-to-supabase.ts --source=firestore --export-only --export-out=.firestore-export-reviewed.json
 *
 *   2. Dry-run from local JSON export (zero Firestore reads, zero Supabase writes):
 *      npx tsx scripts/migrate-firestore-to-supabase.ts --source-file=.firestore-export-reviewed.json --dry-run
 *
 *   3. Live idempotent upsert (ONLY after reconciling SQL DDL and reviewing dry-run report):
 *      SUPABASE_URL="..." SUPABASE_SERVICE_ROLE_KEY="..." \
 *        npx tsx scripts/migrate-firestore-to-supabase.ts --source-file=.firestore-export-reviewed.json --execute --schema-verified --resume
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import {
  COLLECTION_MAPPINGS,
  FIRESTORE_COLLECTIONS,
  SCHEMA_ALIGNMENT_STATUS,
  decodeFirestoreDocument,
  sanitizeMigrationError,
  type CollectionMappingSpec,
  type FirestoreCollectionKey,
  type PlainFirestoreDoc,
  type RawFirestoreDocument,
} from './firestore-supabase-mapping.ts';

const READONLY_DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore.readonly';
const DEFAULT_STATE_PATH = '.supabase-migration-state.json';
const DEFAULT_REPORT_PATH = '.supabase-migration-report.json';
const DEFAULT_EXPORT_OUT_PATH = '.firestore-export-reviewed.json';

export interface MigrationOptions {
  source: 'firestore' | 'file';
  sourceFile?: string;
  exportOnly?: boolean;
  exportOutPath?: string;
  dryRun: boolean;
  execute: boolean;
  schemaVerified: boolean;
  resume: boolean;
  batchSize: number;
  pageSize: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  statePath: string;
  reportPath: string;
  collections: FirestoreCollectionKey[];
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  serviceAccountJson?: string;
  firestoreProjectId?: string;
  firestoreDatabaseId?: string;
  fetchImpl?: typeof fetch;
  logger?: (line: string) => void;
}

export interface CollectionMigrationState {
  completedKeys: string[];
  lastUpdatedAtIso: string;
}

export interface MigrationStateFile {
  version: 1;
  collections: Partial<Record<FirestoreCollectionKey, CollectionMigrationState>>;
}

export interface CollectionReport {
  collection: FirestoreCollectionKey;
  supabaseTable: string;
  conflictColumns: readonly string[];
  sourceCount: number;
  transformedCount: number;
  skippedResumedCount: number;
  importedCount: number;
  failedCount: number;
  incompatibleCount: number;
  warningCount: number;
  unmappedFieldNames: string[];
  incompatibleRecords: Array<{ recordKey: string; reasons: string[] }>;
  failedRecords: Array<{ recordKey: string; error: string }>;
  supabaseCountAfter: number | null;
  reconciled: boolean;
}

export interface MigrationReport {
  mode: 'export-only' | 'dry-run' | 'execute';
  supabaseProjectRef: string;
  supabaseMigrationName: string;
  startedAtIso: string;
  finishedAtIso: string;
  schemaVerifiedFlag: boolean;
  schemaAlignmentNote: string;
  totals: {
    sourceCount: number;
    transformedCount: number;
    skippedResumedCount: number;
    importedCount: number;
    failedCount: number;
    incompatibleCount: number;
    warningCount: number;
  };
  allReconciled: boolean;
  collections: CollectionReport[];
}

export function buildRecordKey(spec: CollectionMappingSpec, row: Record<string, unknown>): string {
  return spec.conflictColumns.map((col) => String(row[col] ?? '')).join('::');
}

function resolveSafeLocalPath(rawPath: string): string {
  const baseDir = path.resolve(process.cwd());
  const resolved = path.resolve(baseDir, rawPath);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Refusing local file path outside workspace directory: ${path.basename(rawPath)}`);
  }
  return resolved;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const safeSize = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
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
      // Do not retry non-retryable 4xx client/auth errors (400, 401, 403, 404, 409)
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

async function mintReadonlyFirestoreToken(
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
    scope: READONLY_DATASTORE_SCOPE,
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
    throw new Error(`Firestore read-only token exchange failed (HTTP ${res.status}).`);
  }
  const tokenJson = (await res.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Firestore read-only token response omitted access_token.');
  }
  return tokenJson.access_token;
}

/**
 * Read-only paginated fetch against Firestore REST API (`runQuery`).
 * Never writes, updates, or deletes any document.
 */
async function fetchFirestoreCollectionReadonly(
  spec: CollectionMappingSpec,
  projectId: string,
  databaseId: string,
  accessToken: string,
  pageSize: number,
  maxRetries: number,
  retryBaseDelayMs: number,
  fetchImpl: typeof fetch,
): Promise<PlainFirestoreDoc[]> {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  const docs: PlainFirestoreDoc[] = [];
  let cursorName: string | null = null;

  while (true) {
    const structuredQuery: Record<string, unknown> = {
      from: [
        spec.isSubcollectionGroup
          ? { collectionId: spec.firestorePath, allDescendants: true }
          : { collectionId: spec.firestorePath },
      ],
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: pageSize,
    };
    if (cursorName) {
      structuredQuery.startAt = {
        values: [{ referenceValue: cursorName }],
        before: false,
      };
    }

    const res = await fetchWithRetry(
      fetchImpl,
      `${baseUrl}:runQuery`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ structuredQuery }),
      },
      maxRetries,
      retryBaseDelayMs,
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Firestore read-only query failed for ${spec.key} (HTTP ${res.status}): ${sanitizeMigrationError(body)}`);
    }

    const rows = (await res.json()) as Array<{ document?: RawFirestoreDocument }>;
    const pageDocs = rows.map((r) => r.document).filter((d): d is RawFirestoreDocument => Boolean(d?.name));
    for (const raw of pageDocs) {
      docs.push(decodeFirestoreDocument(raw));
    }
    if (pageDocs.length < pageSize) break;
    cursorName = pageDocs[pageDocs.length - 1].name;
  }

  return docs;
}

export type LocalExportData = Partial<Record<FirestoreCollectionKey, PlainFirestoreDoc[] | Record<string, unknown>[]>>;

export function normalizeExportedDocs(
  _spec: CollectionMappingSpec,
  rawList: unknown,
): PlainFirestoreDoc[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((entry, idx) => {
    if (entry && typeof entry === 'object' && 'name' in entry && 'fields' in entry) {
      return decodeFirestoreDocument(entry as RawFirestoreDocument);
    }
    const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if ('data' in obj && obj.data && typeof obj.data === 'object' && 'id' in obj && typeof obj.id === 'string') {
      return {
        id: obj.id,
        ...(typeof obj.parentUserId === 'string' ? { parentUserId: obj.parentUserId } : {}),
        data: obj.data as Record<string, unknown>,
        ...(typeof obj.createTime === 'string' ? { createTime: obj.createTime } : {}),
        ...(typeof obj.updateTime === 'string' ? { updateTime: obj.updateTime } : {}),
      };
    }
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `row-${idx}`;
    const parentUserId =
      typeof obj.parentUserId === 'string' && obj.parentUserId.trim()
        ? obj.parentUserId.trim()
        : undefined;
    const data = { ...obj };
    delete data.id;
    delete data.parentUserId;
    return { id, ...(parentUserId ? { parentUserId } : {}), data };
  });
}

function loadStateFile(statePath: string): MigrationStateFile {
  try {
    const resolved = resolveSafeLocalPath(statePath);
    if (!fs.existsSync(resolved)) {
      return { version: 1, collections: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as MigrationStateFile;
    if (parsed && parsed.version === 1 && parsed.collections && typeof parsed.collections === 'object') {
      return parsed;
    }
  } catch {
    // Fall back to fresh checkpoint state
  }
  return { version: 1, collections: {} };
}

function saveStateFile(statePath: string, state: MigrationStateFile): void {
  const resolved = resolveSafeLocalPath(statePath);
  fs.writeFileSync(resolved, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function saveReportFile(reportPath: string, report: MigrationReport): void {
  const resolved = resolveSafeLocalPath(reportPath);
  fs.writeFileSync(resolved, JSON.stringify(report, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function saveExportFile(exportOutPath: string, data: LocalExportData): void {
  const resolved = resolveSafeLocalPath(exportOutPath);
  fs.writeFileSync(resolved, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function normalizeSupabaseBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    throw new Error('SUPABASE_URL must use https:// (except localhost for testing).');
  }
  return parsed.origin;
}

async function upsertSupabaseBatch(
  baseUrl: string,
  serviceRoleKey: string,
  spec: CollectionMappingSpec,
  rows: Record<string, unknown>[],
  maxRetries: number,
  retryBaseDelayMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  const onConflict = spec.conflictColumns.map(encodeURIComponent).join(',');
  const endpoint = `${baseUrl}/rest/v1/${encodeURIComponent(spec.supabaseTable)}?on_conflict=${onConflict}`;
  const res = await fetchWithRetry(
    fetchImpl,
    endpoint,
    {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(rows),
    },
    maxRetries,
    retryBaseDelayMs,
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase upsert failed for ${spec.supabaseTable} (HTTP ${res.status}): ${sanitizeMigrationError(errText)}`);
  }
}

async function fetchSupabaseRowCount(
  baseUrl: string,
  serviceRoleKey: string,
  spec: CollectionMappingSpec,
  maxRetries: number,
  retryBaseDelayMs: number,
  fetchImpl: typeof fetch,
): Promise<number | null> {
  try {
    const endpoint = `${baseUrl}/rest/v1/${encodeURIComponent(spec.supabaseTable)}?select=${encodeURIComponent(spec.conflictColumns[0])}`;
    const res = await fetchWithRetry(
      fetchImpl,
      endpoint,
      {
        method: 'HEAD',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          Prefer: 'count=exact',
        },
      },
      maxRetries,
      retryBaseDelayMs,
    );
    if (!res.ok) return null;
    const range = res.headers.get('content-range') || '';
    const match = range.match(/\/(\d+)$/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function stableRowValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableRowValue).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableRowValue(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function supabaseRowsMatch(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): boolean {
  return Object.entries(expected).every(([key, expectedValue]) => {
    const actualValue = actual[key];
    if (
      typeof expectedValue === 'string' &&
      typeof actualValue === 'string' &&
      /(?:_at|_time)$/.test(key)
    ) {
      const expectedMs = Date.parse(expectedValue);
      const actualMs = Date.parse(actualValue);
      if (Number.isFinite(expectedMs) && Number.isFinite(actualMs)) {
        return expectedMs === actualMs;
      }
    }
    return stableRowValue(expectedValue) === stableRowValue(actualValue);
  });
}

async function fetchSupabaseRowsById(
  supabaseBaseUrl: string,
  serviceRoleKey: string,
  table: string,
  rows: Record<string, unknown>[],
  maxRetries: number,
  retryBaseDelayMs: number,
  fetchImpl: typeof fetch,
): Promise<Map<string, Record<string, unknown>>> {
  const expectedIds = Array.from(
    new Set(rows.map((row) => String(row.id ?? '')).filter(Boolean)),
  );
  const found = new Map<string, Record<string, unknown>>();
  for (const ids of chunkArray(expectedIds, 50)) {
    const quotedIds = ids
      .map((id) => `"${id.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
      .join(',');
    const params = new URLSearchParams({
      select: '*',
      id: `in.(${quotedIds})`,
      limit: String(ids.length),
    });
    const res = await fetchWithRetry(
      fetchImpl,
      `${supabaseBaseUrl}/rest/v1/${table}?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          Accept: 'application/json',
        },
      },
      maxRetries,
      retryBaseDelayMs,
    );
    if (!res.ok) {
      throw new Error(`Supabase ${table} reconciliation read failed (HTTP ${res.status}).`);
    }
    const result = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(result)) {
      throw new Error(`Supabase ${table} reconciliation returned invalid data.`);
    }
    for (const value of result) {
      if (value && typeof value === 'object' && typeof (value as Record<string, unknown>).id === 'string') {
        const row = value as Record<string, unknown>;
        found.set(String(row.id), row);
      }
    }
  }
  return found;
}

export async function runFirestoreToSupabaseMigration(
  options: MigrationOptions,
  localExportOverride?: LocalExportData,
): Promise<MigrationReport> {
  const log = options.logger ?? ((line: string) => console.log(line));
  const fetchImpl = options.fetchImpl ?? fetch;
  const startedAtIso = new Date().toISOString();
  const isExportOnly = Boolean(options.exportOnly);
  const effectiveDryRun = isExportOnly || options.dryRun || !options.execute;

  if (options.execute && !isExportOnly && !options.schemaVerified) {
    throw new Error(
      'Safety gate blocked live migration: pass --schema-verified only after reconciling scripts/firestore-supabase-mapping.ts against the live SQL DDL for migration 20261224074508_trendkhabar_parallel_firestore_schema.',
    );
  }

  let supabaseBaseUrl = '';
  let supabaseServiceKey = '';
  if (!effectiveDryRun) {
    if (!options.supabaseUrl || !options.supabaseServiceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for --execute mode.');
    }
    supabaseBaseUrl = normalizeSupabaseBaseUrl(options.supabaseUrl);
    supabaseServiceKey = options.supabaseServiceRoleKey.trim();
  }

  let firestoreToken = '';
  let localExport: LocalExportData = localExportOverride || {};
  if (options.source === 'file' && !localExportOverride) {
    if (!options.sourceFile) {
      throw new Error('Provide --source-file=<path> when using --source=file.');
    }
    const resolvedSource = resolveSafeLocalPath(options.sourceFile);
    localExport = JSON.parse(fs.readFileSync(resolvedSource, 'utf8')) as LocalExportData;
  } else if (options.source === 'firestore') {
    if (!isExportOnly) {
      log(
        '[migration] NOTE: Reading live Firestore consumes daily read quota. Prefer running once with --export-only and then using --source-file=<export.json> for dry-runs and import.',
      );
    }
    if (!options.serviceAccountJson) {
      throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is required when using --source=firestore.');
    }
    firestoreToken = await mintReadonlyFirestoreToken(options.serviceAccountJson, fetchImpl);
  }

  const projectId = options.firestoreProjectId || firebaseConfig.projectId;
  const databaseId = options.firestoreDatabaseId || firebaseConfig.firestoreDatabaseId;
  const state = options.resume && !isExportOnly
    ? loadStateFile(options.statePath)
    : { version: 1 as const, collections: {} };

  const mode: MigrationReport['mode'] = isExportOnly
    ? 'export-only'
    : effectiveDryRun
      ? 'dry-run'
      : 'execute';
  log(`[migration] Mode: ${mode.toUpperCase()} | Project: ${SCHEMA_ALIGNMENT_STATUS.supabaseProjectRef}`);
  log(`[migration] Collections: ${options.collections.length} | Batch size: ${options.batchSize} | Resume: ${options.resume}`);

  const exportedSnapshot: LocalExportData = {};
  const collectionReports: CollectionReport[] = [];
  const sourceDocsByCollection = new Map<FirestoreCollectionKey, PlainFirestoreDoc[]>();
  const preflightRowsByCollection = new Map<
    FirestoreCollectionKey,
    Array<Record<string, unknown>>
  >();

  if (!effectiveDryRun) {
    let preflightIssueCount = 0;
    for (const colKey of options.collections) {
      const spec = COLLECTION_MAPPINGS[colKey];
      const sourceDocs = options.source === 'firestore'
        ? await fetchFirestoreCollectionReadonly(
            spec,
            projectId,
            databaseId,
            firestoreToken,
            options.pageSize,
            options.maxRetries,
            options.retryBaseDelayMs,
            fetchImpl,
          )
        : normalizeExportedDocs(spec, localExport[colKey]);
      sourceDocsByCollection.set(colKey, sourceDocs);
      const transformedRows: Array<Record<string, unknown>> = [];
      for (const doc of sourceDocs) {
        try {
          const result = spec.transform(doc);
          if (
            result.warnings.length > 0 ||
            result.unmappedFields.length > 0 ||
            result.incompatibleReasons.length > 0
          ) {
            preflightIssueCount += 1;
          } else {
            transformedRows.push(result.row);
          }
        } catch {
          preflightIssueCount += 1;
        }
      }
      preflightRowsByCollection.set(colKey, transformedRows);
    }
    if (preflightIssueCount > 0) {
      throw new Error(
        `Migration preflight blocked before any Supabase writes: ${preflightIssueCount} source record(s) require review. Run a dry-run and resolve all warnings, unmapped fields, transform failures, and incompatible records first.`,
      );
    }
    const postRows = preflightRowsByCollection.get('posts');
    if (postRows?.length) {
      const existingRows = await fetchSupabaseRowsById(
        supabaseBaseUrl,
        supabaseServiceKey,
        COLLECTION_MAPPINGS.posts.supabaseTable,
        postRows,
        options.maxRetries,
        options.retryBaseDelayMs,
        fetchImpl,
      );
      const mismatches = postRows.filter((row) => {
        const existing = existingRows.get(String(row.id));
        return existing !== undefined && !supabaseRowsMatch(row, existing);
      }).length;
      if (mismatches > 0) {
        throw new Error(
          `Migration preflight blocked before any Supabase writes: ${mismatches} existing post record(s) differ from the validated Firestore source. Reconcile manually before retrying.`,
        );
      }
    }
  }

  for (const colKey of options.collections) {
    const spec = COLLECTION_MAPPINGS[colKey];
    const sourceDocs = sourceDocsByCollection.get(colKey) || (options.source === 'firestore'
      ? await fetchFirestoreCollectionReadonly(
          spec,
          projectId,
          databaseId,
          firestoreToken,
          options.pageSize,
          options.maxRetries,
          options.retryBaseDelayMs,
          fetchImpl,
        )
      : normalizeExportedDocs(spec, localExport[colKey]));

    if (isExportOnly) {
      exportedSnapshot[colKey] = sourceDocs;
    }

    const completedSet = new Set(state.collections[colKey]?.completedKeys || []);
    const unmappedSet = new Set<string>();
    let warningCount = 0;
    const incompatibleRecords: Array<{ recordKey: string; reasons: string[] }> = [];
    const failedRecords: Array<{ recordKey: string; error: string }> = [];
    const pendingRows: Array<{ recordKey: string; row: Record<string, unknown> }> = [];
    let skippedResumedCount = 0;
    let transformedCount = 0;

    for (const doc of sourceDocs) {
      try {
        const result = spec.transform(doc);
        transformedCount += 1;
        warningCount += result.warnings.length;
        for (const f of result.unmappedFields) unmappedSet.add(f);
        const recordKey = buildRecordKey(spec, result.row) || doc.id || 'unknown';
        if (result.incompatibleReasons.length > 0) {
          incompatibleRecords.push({
            recordKey,
            reasons: result.incompatibleReasons.map((r) => sanitizeMigrationError(r)),
          });
          // Never upsert incompatible records silently — preserve them in report for manual review.
          continue;
        }
        if (options.resume && !isExportOnly && completedSet.has(recordKey)) {
          skippedResumedCount += 1;
          continue;
        }
        pendingRows.push({ recordKey, row: result.row });
      } catch (err) {
        failedRecords.push({
          recordKey: doc.id || 'unknown',
          error: sanitizeMigrationError(err),
        });
      }
    }

    let importedCount = 0;
    if (!effectiveDryRun && pendingRows.length > 0) {
      for (const batch of chunkArray(pendingRows, options.batchSize)) {
        try {
          await upsertSupabaseBatch(
            supabaseBaseUrl,
            supabaseServiceKey,
            spec,
            batch.map((b) => b.row),
            options.maxRetries,
            options.retryBaseDelayMs,
            fetchImpl,
          );
          importedCount += batch.length;
          for (const item of batch) completedSet.add(item.recordKey);
          state.collections[colKey] = {
            completedKeys: Array.from(completedSet),
            lastUpdatedAtIso: new Date().toISOString(),
          };
          saveStateFile(options.statePath, state);
        } catch (batchErr) {
          failedRecords.push({
            recordKey: batch[0]?.recordKey || 'batch',
            error: sanitizeMigrationError(batchErr),
          });
          state.collections[colKey] = {
            completedKeys: Array.from(completedSet),
            lastUpdatedAtIso: new Date().toISOString(),
          };
          saveStateFile(options.statePath, state);
          break;
        }
      }
    }

    const supabaseCountAfter = !effectiveDryRun
      ? await fetchSupabaseRowCount(
          supabaseBaseUrl,
          supabaseServiceKey,
          spec,
          options.maxRetries,
          options.retryBaseDelayMs,
          fetchImpl,
        )
      : null;
    if (!effectiveDryRun && colKey === 'posts') {
      const expectedRows = preflightRowsByCollection.get(colKey) || [];
      const actualRows = await fetchSupabaseRowsById(
        supabaseBaseUrl,
        supabaseServiceKey,
        spec.supabaseTable,
        expectedRows,
        options.maxRetries,
        options.retryBaseDelayMs,
        fetchImpl,
      );
      for (const expected of expectedRows) {
        const recordKey = String(expected.id || 'unknown');
        const actual = actualRows.get(recordKey);
        if (!actual || !supabaseRowsMatch(expected, actual)) {
          failedRecords.push({
            recordKey,
            error: 'Supabase post data did not match the validated source after import.',
          });
        }
      }
    }

    const effectiveAccounted = effectiveDryRun
      ? transformedCount + skippedResumedCount - incompatibleRecords.length
      : importedCount + skippedResumedCount;
    const reconciled =
      failedRecords.length === 0 &&
      incompatibleRecords.length === 0 &&
      warningCount === 0 &&
      unmappedSet.size === 0 &&
      effectiveAccounted === sourceDocs.length &&
      (supabaseCountAfter === null || supabaseCountAfter >= sourceDocs.length);

    collectionReports.push({
      collection: colKey,
      supabaseTable: spec.supabaseTable,
      conflictColumns: spec.conflictColumns,
      sourceCount: sourceDocs.length,
      transformedCount,
      skippedResumedCount,
      importedCount,
      failedCount: failedRecords.length,
      incompatibleCount: incompatibleRecords.length,
      warningCount,
      unmappedFieldNames: Array.from(unmappedSet).sort(),
      incompatibleRecords,
      failedRecords,
      supabaseCountAfter,
      reconciled,
    });

    log(
      `[migration] ${colKey} -> ${spec.supabaseTable} (${spec.conflictColumns.join(',')}): source=${sourceDocs.length}, transformed=${transformedCount}, skipped=${skippedResumedCount}, imported=${importedCount}, incompatible=${incompatibleRecords.length}, failed=${failedRecords.length}, warnings=${warningCount}, reconciled=${reconciled}`,
    );
    if (!reconciled && !effectiveDryRun) break;
  }

  if (isExportOnly && options.exportOutPath) {
    saveExportFile(options.exportOutPath, exportedSnapshot);
    log(`[migration] Saved read-only Firestore export to ${options.exportOutPath} (mode 0600).`);
  }

  const totals = collectionReports.reduce(
    (acc, r) => ({
      sourceCount: acc.sourceCount + r.sourceCount,
      transformedCount: acc.transformedCount + r.transformedCount,
      skippedResumedCount: acc.skippedResumedCount + r.skippedResumedCount,
      importedCount: acc.importedCount + r.importedCount,
      failedCount: acc.failedCount + r.failedCount,
      incompatibleCount: acc.incompatibleCount + r.incompatibleCount,
      warningCount: acc.warningCount + r.warningCount,
    }),
    {
      sourceCount: 0,
      transformedCount: 0,
      skippedResumedCount: 0,
      importedCount: 0,
      failedCount: 0,
      incompatibleCount: 0,
      warningCount: 0,
    },
  );

  const report: MigrationReport = {
    mode,
    supabaseProjectRef: SCHEMA_ALIGNMENT_STATUS.supabaseProjectRef,
    supabaseMigrationName: SCHEMA_ALIGNMENT_STATUS.supabaseMigrationName,
    startedAtIso,
    finishedAtIso: new Date().toISOString(),
    schemaVerifiedFlag: options.schemaVerified,
    schemaAlignmentNote: SCHEMA_ALIGNMENT_STATUS.note,
    totals,
    allReconciled: collectionReports.every((r) => r.reconciled),
    collections: collectionReports,
  };

  if (options.reportPath) {
    saveReportFile(options.reportPath, report);
  }
  return report;
}

function parseCliArgs(argv: string[]): MigrationOptions {
  const args = new Map<string, string | boolean>();
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq >= 0) {
      args.set(raw.slice(2, eq), raw.slice(eq + 1));
    } else {
      args.set(raw.slice(2), true);
    }
  }

  const sourceFile = typeof args.get('source-file') === 'string' ? String(args.get('source-file')) : undefined;
  const sourceArg = typeof args.get('source') === 'string' ? String(args.get('source')) : (sourceFile ? 'file' : 'firestore');
  if (sourceArg !== 'firestore' && sourceArg !== 'file') {
    throw new Error('--source must be "firestore" or "file".');
  }

  const exportOnly = Boolean(args.get('export-only'));
  const exportOutPath = typeof args.get('export-out') === 'string' ? String(args.get('export-out')) : DEFAULT_EXPORT_OUT_PATH;
  const execute = Boolean(args.get('execute')) && !exportOnly;
  const dryRun = execute ? false : true;
  const schemaVerified = Boolean(args.get('schema-verified'));
  const resume = Boolean(args.get('resume'));
  const batchSize = Math.max(1, Math.min(500, Number(args.get('batch-size') || 50) || 50));
  const pageSize = Math.max(1, Math.min(1000, Number(args.get('page-size') || 200) || 200));
  const maxRetries = Math.max(0, Math.min(8, Number(args.get('max-retries') || 3) || 3));
  const statePath = typeof args.get('state-file') === 'string' ? String(args.get('state-file')) : DEFAULT_STATE_PATH;
  const reportPath = typeof args.get('report-file') === 'string' ? String(args.get('report-file')) : DEFAULT_REPORT_PATH;

  const requestedCollectionsRaw = typeof args.get('collections') === 'string' ? String(args.get('collections')) : '';
  let collections: FirestoreCollectionKey[] = [...FIRESTORE_COLLECTIONS];
  if (requestedCollectionsRaw.trim()) {
    const valid = new Set<string>(FIRESTORE_COLLECTIONS);
    collections = requestedCollectionsRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s): s is FirestoreCollectionKey => {
        if (!valid.has(s)) throw new Error(`Unknown collection: ${s}`);
        return true;
      });
  }

  return {
    source: sourceArg,
    sourceFile,
    exportOnly,
    exportOutPath,
    dryRun,
    execute,
    schemaVerified,
    resume,
    batchSize,
    pageSize,
    maxRetries,
    retryBaseDelayMs: 400,
    statePath,
    reportPath,
    collections,
    supabaseUrl: process.env['SUPABASE_URL'],
    supabaseServiceRoleKey: process.env['SUPABASE_SERVICE_ROLE_KEY'],
    serviceAccountJson: process.env['GOOGLE_SERVICE_ACCOUNT_JSON'],
    firestoreProjectId: process.env['FIREBASE_PROJECT_ID'] || firebaseConfig.projectId,
    firestoreDatabaseId: process.env['FIRESTORE_DATABASE_ID'] || firebaseConfig.firestoreDatabaseId,
  };
}

const isDirectExecution =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  (async () => {
    const opts = parseCliArgs(process.argv.slice(2));
    const report = await runFirestoreToSupabaseMigration(opts);
    console.log(
      `[migration] Done. mode=${report.mode} source=${report.totals.sourceCount} imported=${report.totals.importedCount} incompatible=${report.totals.incompatibleCount} failed=${report.totals.failedCount} allReconciled=${report.allReconciled}`,
    );
    if (!report.allReconciled) {
      process.exitCode = 1;
    }
  })().catch((err) => {
    console.error(`[migration] Failed: ${sanitizeMigrationError(err)}`);
    process.exit(1);
  });
}
