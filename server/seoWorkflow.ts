/**
 * Production SEO Publishing Workflow & Scheduled Maintenance Orchestrator.
 *
 * Clean top-level DAG coordinator importing:
 * - src/lib/articleSeoValidation.ts (pure pre-publish validator)
 * - server/seoService.ts (sitemaps, SSR, route statuses, audit, deleted tombstones)
 * - server/googleAnalyticsGsc.ts (Search Console APIs, cooldowns, retry queue, cleanup, telemetry)
 * - server/supabaseAdapter.ts (PostgreSQL article & seo_reports sync)
 *
 * Never uses the Google Indexing API (restricted to JobPosting / BroadcastEvent).
 * Never assumes sitemap submission equals Google indexing.
 */

import { validateArticleForPublishing, type ArticleSeoValidationResult } from '../src/lib/articleSeoValidation.ts';
import type {
  ArticleSeoStatusLabel,
  PublishingWorkflowEvent,
  SeoDashboardReport,
  SeoRetryTask,
  SeoWorkflowTelemetry,
  SitemapHealthReport,
  TechnicalSeoIssueItem,
} from '../src/types/news.ts';
import {
  appendSitemapSubmissionLog,
  cleanupStaleSeoRecords,
  enqueueSeoRetryTask,
  getInMemorySeoReport,
  getInMemoryWorkflowTelemetry,
  loadWorkflowTelemetry,
  processSeoRetryQueueWithHandlers,
  raiseSeoFailureAlert,
  recordWorkflowEventInState,
  resolveSeoFailureAlertsByCode,
  runFullSeoSync,
  saveWorkflowTelemetry,
  submitSitemapsToGsc,
  type RuntimeEnvBindingMap,
  type RuntimeEnvMap,
} from './googleAnalyticsGsc.ts';
import {
  auditXmlSitemapsAndRobots,
  buildNewsSitemapResult,
  buildRouteHeadMetadata,
  buildSitemapXml,
  clearDeletedSlug,
  getPublicSeoSnapshot,
  invalidateSeoSnapshotCache,
  mapSupabaseRowToFirestorePost,
  markSlugDeleted,
  PRODUCTION_CANONICAL_ORIGIN,
  resolveRouteHttpStatus,
  type FirestorePost,
  type PublicCatalogSnapshot,
} from './seoService.ts';
import {
  listCutoverScheduledDuePosts,
  syncPostToSupabase,
  syncSeoReportToSupabase,
  upsertCutoverPost,
  type SupabaseEnvMap,
  type SupabasePostWritePayload,
  type SupabaseSyncOutcome,
} from './supabaseAdapter.ts';

export type PublishingWorkflowAction =
  | 'publish'
  | 'update'
  | 'unpublish'
  | 'delete'
  | 'scheduled_publish';

export interface ExecutePublishingWorkflowInput {
  action: PublishingWorkflowAction;
  article?: SupabasePostWritePayload & {
    noIndex?: boolean;
    categorySlug?: string;
    categoryName?: string;
    tags?: Array<{ name: string; slug: string }>;
  };
  slug?: string;
  postId?: string;
  baseUrl?: string;
  adminBearerHeader?: string;
  adminBearerIsVerified?: boolean;
  env?: RuntimeEnvBindingMap | RuntimeEnvMap;
  supabaseEnv?: SupabaseEnvMap;
  skipGscSubmit?: boolean;
  forceGscSubmit?: boolean;
  nowMs?: number;
  /** Optional test injection to bypass live Firestore catalog fetches. */
  snapshotOverride?: PublicCatalogSnapshot;
  /** Optional test injection for Supabase verification. */
  verifyAdmin?: (authHeader: string | undefined) => Promise<{ uid: string; email: string } | null>;
}

export interface ExecutePublishingWorkflowResult {
  ok: boolean;
  blocked: boolean;
  action: PublishingWorkflowAction;
  slug: string;
  canonicalUrl: string;
  validation: ArticleSeoValidationResult | null;
  supabase: SupabaseSyncOutcome;
  routeHttpStatus: 200 | 404 | 410;
  inMainSitemap: boolean;
  inNewsSitemap: boolean;
  internalLinksOk: boolean;
  ssrVerified: boolean;
  gscSitemapStatus: PublishingWorkflowEvent['gscSitemapStatus'];
  indexingStatus: ArticleSeoStatusLabel;
  sitemapHealth: SitemapHealthReport;
  event: PublishingWorkflowEvent;
  telemetry: SeoWorkflowTelemetry;
  message: string;
}

function toSnapshotPost(
  article: NonNullable<ExecutePublishingWorkflowInput['article']>,
  nowMs: number,
): FirestorePost {
  const pubMs =
    typeof article.publishedAtMs === 'number' && article.publishedAtMs > 0
      ? article.publishedAtMs
      : nowMs;
  const updatedMs = article.updatedAt ? Date.parse(article.updatedAt) || nowMs : nowMs;
  return {
    id: (article.id || article.slug || '').trim(),
    title: String(article.title || '').trim(),
    slug: String(article.slug || article.id || '').trim().toLowerCase(),
    excerpt: String(article.excerpt || ''),
    content: String(article.content || ''),
    featuredImage: String(article.featuredImage || ''),
    featuredImageAlt: String(article.featuredImageAlt || ''),
    categorySlug: String(article.categorySlug || ''),
    categoryName: String(article.categoryName || ''),
    tagSlugs: Array.isArray(article.tagSlugs) ? article.tagSlugs : [],
    tagNames: Array.isArray(article.tagNames) ? article.tagNames : [],
    authorName: String(article.authorName || ''),
    authorBio: article.authorBio || '',
    authorPhoto: article.authorPhoto || '',
    status: article.status || 'published',
    isTrending: Boolean(article.isTrending),
    trendingStartedAtMs: Number(article.trendingStartedAtMs || 0),
    trendingExpiresAtMs: Number(article.trendingExpiresAtMs || 0),
    isBreaking: Boolean(article.isBreaking),
    isFeatured: Boolean(article.isFeatured),
    editorsChoice: Boolean(article.editorsChoice),
    seoTitle: String(article.seoTitle || ''),
    seoDescription: String(article.seoDescription || ''),
    readingTimeMinutes: Number(article.readingTimeMinutes || 1),
    viewsCount: Number(article.viewsCount || 0),
    publishedAtMs: pubMs,
    publishedAtIso: new Date(pubMs).toISOString(),
    createdAtIso: article.createdAt || new Date(pubMs).toISOString(),
    updatedAtIso: new Date(updatedMs).toISOString(),
  };
}

function buildContentSignature(snap: PublicCatalogSnapshot): string {
  const latestUpdate = snap.posts.reduce(
    (max, p) => Math.max(max, Date.parse(p.updatedAtIso || '') || p.publishedAtMs || 0),
    0,
  );
  return `${snap.posts.length}:${snap.posts[0]?.slug || ''}:${latestUpdate}`;
}

function collectTechnicalIssuesFromAudit(
  audit: SitemapHealthReport,
  validation: ArticleSeoValidationResult | null,
  slug: string,
  canonicalUrl: string,
  nowMs: number,
): TechnicalSeoIssueItem[] {
  const issues: TechnicalSeoIssueItem[] = [];
  for (const issueMsg of audit.issues) {
    issues.push({
      id: `audit:${issueMsg.slice(0, 48)}`,
      severity: 'error',
      code: 'SITEMAP_AUDIT_ERROR',
      url: audit.mainSitemapUrl,
      message: issueMsg,
      detectedAtMs: nowMs,
    });
  }
  if (validation) {
    for (const err of validation.errors) {
      issues.push({
        id: `val_err:${slug}:${err.slice(0, 40)}`,
        severity: 'error',
        code: 'ARTICLE_SEO_VALIDATION_ERROR',
        slug,
        url: canonicalUrl,
        message: err,
        detectedAtMs: nowMs,
      });
    }
    for (const warn of validation.warnings) {
      issues.push({
        id: `val_warn:${slug}:${warn.slice(0, 40)}`,
        severity: 'warning',
        code: 'ARTICLE_SEO_WARNING',
        slug,
        url: canonicalUrl,
        message: warn,
        detectedAtMs: nowMs,
      });
    }
  }
  return issues;
}

export async function executePublishingSeoWorkflow(
  input: ExecutePublishingWorkflowInput,
): Promise<ExecutePublishingWorkflowResult> {
  const nowMs = input.nowMs ?? Date.now();
  const origin = (input.baseUrl || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');
  const cleanSlug = (input.slug || input.article?.slug || input.postId || input.article?.id || '')
    .trim()
    .toLowerCase();
  const cleanId = (input.postId || input.article?.id || cleanSlug).trim();
  const canonicalUrl = `${origin}/post/${encodeURIComponent(cleanSlug)}`;

  const firestoreOpts = {
    adminBearerHeader: input.adminBearerHeader,
    adminBearerIsVerified: input.adminBearerIsVerified,
    env: input.env,
  };

  // Load persisted telemetry state cleanly first
  await loadWorkflowTelemetry(firestoreOpts);

  const effectiveSupabaseEnv = input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined);

  // Step 1: Snapshot & Pre-Publish Validation (required on publish / update / scheduled_publish)
  invalidateSeoSnapshotCache();
  let snap = input.snapshotOverride
    ? {
        ...input.snapshotOverride,
        posts: [...input.snapshotOverride.posts],
        categories: [...input.snapshotOverride.categories],
      }
    : await getPublicSeoSnapshot(undefined, { env: effectiveSupabaseEnv });

  const isPublishingAction =
    input.action === 'publish' || input.action === 'update' || input.action === 'scheduled_publish';

  let validation: ArticleSeoValidationResult | null = null;
  if (isPublishingAction && input.article) {
    validation = validateArticleForPublishing(
      {
        id: cleanId,
        title: input.article.title,
        slug: cleanSlug,
        excerpt: input.article.excerpt,
        content: input.article.content,
        featuredImage: input.article.featuredImage,
        featuredImageAlt: input.article.featuredImageAlt,
        categorySlug: input.article.categorySlug,
        categoryName: input.article.categoryName,
        authorName: input.article.authorName,
        authorBio: input.article.authorBio || '',
        authorPhoto: input.article.authorPhoto || '',
        seoTitle: input.article.seoTitle,
        seoDescription: input.article.seoDescription,
        status: input.article.status || 'published',
        publishedAt:
          input.article.publishedAtMs && input.article.publishedAtMs > 0
            ? new Date(input.article.publishedAtMs).toISOString()
            : null,
        publishedAtMs: input.article.publishedAtMs || nowMs,
        updatedAt: input.article.updatedAt || new Date(nowMs).toISOString(),
        noIndex: input.article.noIndex,
        tags: input.article.tags,
      },
      {
        existingArticles: snap.posts.map((p) => ({ id: p.id, title: p.title, slug: p.slug })),
        settings: {
          siteName: snap.settings.siteName,
          defaultAuthorName: snap.settings.defaultAuthorName,
        },
        origin,
      },
    );

    if (!validation.canPublish) {
      const sitemapHealth = auditXmlSitemapsAndRobots(origin, snap, nowMs);
      const blockedEvent: PublishingWorkflowEvent = {
        id: `${nowMs}:${input.action}:${cleanSlug}:blocked`,
        timestampMs: nowMs,
        action: input.action,
        slug: cleanSlug,
        title: input.article.title || cleanSlug,
        canonicalUrl,
        validationValid: false,
        validationScore: validation.score,
        validationErrors: validation.errors,
        validationWarnings: validation.warnings,
        supabaseStatus: 'skipped',
        routeHttpStatus: resolveRouteHttpStatus(`/post/${cleanSlug}`, snap),
        inMainSitemap: false,
        inNewsSitemap: false,
        internalLinksOk: false,
        gscSitemapStatus: 'skipped',
        indexingStatus: 'Technical SEO Issue',
        message: `Blocked publish validation: ${validation.errors.join(' ')}`,
      };
      recordWorkflowEventInState(blockedEvent);
      raiseSeoFailureAlert({
        severity: 'warning',
        code: 'SEO_VALIDATION_BLOCKED',
        slug: cleanSlug,
        message: blockedEvent.message,
        nowMs,
      });
      const currentTelemetry = getInMemoryWorkflowTelemetry();
      currentTelemetry.sitemapHealth = sitemapHealth;
      currentTelemetry.technicalIssues = collectTechnicalIssuesFromAudit(
        sitemapHealth,
        validation,
        cleanSlug,
        canonicalUrl,
        nowMs,
      );
      await saveWorkflowTelemetry(currentTelemetry, firestoreOpts);
      return {
        ok: false,
        blocked: true,
        action: input.action,
        slug: cleanSlug,
        canonicalUrl,
        validation,
        supabase: {
          status: 'skipped',
          table: 'posts',
          recordId: cleanId || cleanSlug,
          message: 'Skipped Supabase sync because SEO validation failed.',
        },
        routeHttpStatus: blockedEvent.routeHttpStatus,
        inMainSitemap: false,
        inNewsSitemap: false,
        internalLinksOk: false,
        ssrVerified: false,
        gscSitemapStatus: 'skipped',
        indexingStatus: 'Technical SEO Issue',
        sitemapHealth,
        event: blockedEvent,
        telemetry: getInMemoryWorkflowTelemetry(),
        message: blockedEvent.message,
      };
    }
    resolveSeoFailureAlertsByCode('SEO_VALIDATION_BLOCKED', cleanSlug);
  }

  // Step 2: Sync article state in Supabase PostgreSQL
  let supabaseOutcome: SupabaseSyncOutcome;
  const bypassCronOrVerified = Boolean(input.adminBearerIsVerified) && !input.verifyAdmin;
  if (input.action === 'delete') {
    supabaseOutcome = await syncPostToSupabase({
      env: effectiveSupabaseEnv,
      authHeader: input.adminBearerHeader,
      verifyAdmin: input.verifyAdmin,
      bypassAdminCheckForCron: bypassCronOrVerified,
      action: 'delete',
      postId: cleanId || cleanSlug,
    });
    if (supabaseOutcome.status === 'error') {
      enqueueSeoRetryTask({
        kind: 'supabase_post_delete',
        targetKey: cleanId || cleanSlug,
        payload: { postId: cleanId || cleanSlug, slug: cleanSlug },
        lastError: supabaseOutcome.message,
        nowMs,
      });
    }
  } else if (input.article) {
    const existingPostViews = snap.posts.find((p) => p.slug === cleanSlug || p.id === cleanId)?.viewsCount || 0;
    const preservedViewsCount = Math.max(0, Math.floor(Number(input.article.viewsCount || 0)), existingPostViews);
    supabaseOutcome = await syncPostToSupabase({
      env: effectiveSupabaseEnv,
      authHeader: input.adminBearerHeader,
      verifyAdmin: input.verifyAdmin,
      bypassAdminCheckForCron: bypassCronOrVerified,
      action: 'upsert',
      postId: cleanId || cleanSlug,
      postData: {
        ...input.article,
        id: cleanId || cleanSlug,
        slug: cleanSlug,
        viewsCount: preservedViewsCount,
        status: input.action === 'unpublish' ? 'draft' : input.article.status || 'published',
      },
    });
    if (supabaseOutcome.status === 'error') {
      enqueueSeoRetryTask({
        kind: 'supabase_post_upsert',
        targetKey: cleanId || cleanSlug,
        payload: { postId: cleanId || cleanSlug, article: input.article },
        lastError: supabaseOutcome.message,
        nowMs,
      });
    }
  } else {
    supabaseOutcome = {
      status: 'skipped',
      table: 'posts',
      recordId: cleanId || cleanSlug,
      message: 'No article payload provided for Supabase upsert.',
    };
  }

  // Step 3: Manage deleted slug tombstone & update evaluated public snapshot
  if (input.action === 'delete') {
    markSlugDeleted(cleanSlug);
    snap = {
      ...snap,
      posts: snap.posts.filter((p) => p.slug !== cleanSlug && p.id !== cleanId),
    };
  } else if (input.action === 'unpublish') {
    clearDeletedSlug(cleanSlug);
    snap = {
      ...snap,
      posts: snap.posts.filter((p) => p.slug !== cleanSlug && p.id !== cleanId),
    };
  } else if (input.article && !input.article.noIndex && (input.article.status || 'published') === 'published') {
    clearDeletedSlug(cleanSlug);
    const snapshotPost = toSnapshotPost(input.article, nowMs);
    const remaining = snap.posts.filter((p) => p.slug !== cleanSlug && p.id !== cleanId);
    snap = {
      ...snap,
      posts: [snapshotPost, ...remaining].sort((a, b) => b.publishedAtMs - a.publishedAtMs),
    };
  }
  invalidateSeoSnapshotCache();

  // Step 4 & 5: Verify public URL accessibility, SSR metadata/JSON-LD, and sitemaps
  const routeHttpStatus = resolveRouteHttpStatus(`/post/${cleanSlug}`, snap);
  const sitemapXml = buildSitemapXml(origin, snap);
  const newsSitemap = buildNewsSitemapResult(origin, snap, nowMs);
  const inMainSitemap = sitemapXml.includes(`<loc>${canonicalUrl}</loc>`);
  const inNewsSitemap = newsSitemap.xml.includes(`<loc>${canonicalUrl}</loc>`);

  const targetPost = snap.posts.find((p) => p.slug === cleanSlug);
  const categoryMatches = targetPost?.categorySlug
    ? snap.categories.some((c) => c.slug === targetPost.categorySlug) &&
      snap.posts.some((p) => p.categorySlug === targetPost.categorySlug && p.slug === cleanSlug)
    : true;
  const homepageLatestIncludes = snap.posts.slice(0, 24).some((p) => p.slug === cleanSlug);
  const internalLinksOk = isPublishingAction
    ? Boolean(targetPost && (categoryMatches || homepageLatestIncludes))
    : true;

  let ssrVerified = false;
  if (isPublishingAction) {
    const headMeta = buildRouteHeadMetadata(`/post/${cleanSlug}`, origin, snap, false);
    const jsonLdRaw = headMeta.schemaData ? JSON.stringify(headMeta.schemaData) : '';
    ssrVerified = Boolean(
      routeHttpStatus === 200 &&
        headMeta.canonicalUrl === canonicalUrl &&
        !headMeta.noIndex &&
        jsonLdRaw.includes('NewsArticle') &&
        (jsonLdRaw.includes('"Organization"') || jsonLdRaw.includes('"NewsMediaOrganization"')),
    );
  } else {
    ssrVerified = routeHttpStatus === 404 || routeHttpStatus === 410;
  }

  // Step 6 & 8: Audit XML Sitemaps & robots.txt
  const sitemapHealth = auditXmlSitemapsAndRobots(origin, snap, nowMs);
  if (!sitemapHealth.healthy) {
    raiseSeoFailureAlert({
      severity: 'critical',
      code: 'SITEMAP_HEALTH_FAILURE',
      message: `Sitemap audit detected issues: ${sitemapHealth.issues.join(' | ')}`,
      nowMs,
    });
  } else {
    resolveSeoFailureAlertsByCode('SITEMAP_HEALTH_FAILURE');
  }

  // Step 11: Submit updated sitemaps to Google Search Console (without Google Indexing API)
  let gscSitemapStatus: PublishingWorkflowEvent['gscSitemapStatus'] = 'skipped';
  let submissionNote = 'Search Console notification skipped.';
  if (!input.skipGscSubmit) {
    const contentSignature = buildContentSignature(snap);
    const subRes = await submitSitemapsToGsc(
      origin,
      `${input.action}:${cleanSlug}`,
      input.env,
      snap.settings,
      {
        dedupeWindowMs: input.forceGscSubmit ? 0 : 2 * 60_000,
        force: Boolean(input.forceGscSubmit),
        contentSignature,
        nowMs,
      },
    );
    await appendSitemapSubmissionLog(subRes, firestoreOpts);
    const allOk = subRes.sitemaps.every((s) => s.ok);
    const hasRetryable = subRes.sitemaps.some((s) => !s.ok && s.retryable);
    const firstErr = subRes.sitemaps.find((s) => !s.ok)?.error || '';
    const unconfigured =
      !allOk &&
      (/not configured|missing|not set|GSC_SITE_URL/i.test(firstErr) ||
        subRes.sitemaps.every((s) => !s.ok && s.statusCode === 0 && !s.retryable));

    if (subRes.skippedDuplicate) {
      gscSitemapStatus = 'deduped_recent';
      submissionNote = 'Sitemap unchanged since recent Search Console ping (deduped).';
    } else if (allOk) {
      gscSitemapStatus = 'submitted';
      submissionNote = 'Main & 48h News sitemaps submitted to Google Search Console.';
      resolveSeoFailureAlertsByCode('GSC_SITEMAP_SUBMIT_FAILED');
    } else if (unconfigured) {
      gscSitemapStatus = 'skipped';
      submissionNote = firstErr || 'Search Console credentials not configured.';
    } else if (hasRetryable) {
      gscSitemapStatus = 'queued_retry';
      submissionNote = `Transient GSC error (${firstErr}); queued exponential-backoff retry.`;
      enqueueSeoRetryTask({
        kind: 'gsc_sitemap_submit',
        targetKey: `${origin}:${cleanSlug}`,
        payload: { baseUrl: origin, trigger: `retry:${input.action}:${cleanSlug}` },
        lastError: firstErr || 'Transient Search Console failure',
        nowMs,
      });
    } else {
      gscSitemapStatus = 'error';
      submissionNote = firstErr || 'Google Search Console sitemap submission failed.';
      raiseSeoFailureAlert({
        severity: 'warning',
        code: 'GSC_SITEMAP_SUBMIT_FAILED',
        slug: cleanSlug,
        message: submissionNote,
        nowMs,
      });
    }
  }

  // Honest indexing status: never claim Indexed from sitemap submission alone
  const existingMem = getInMemorySeoReport();
  const existingInspection = existingMem?.indexing?.items.find((item) => item.slug === cleanSlug);
  let indexingStatus: ArticleSeoStatusLabel = existingInspection?.displayStatus || 'Not Yet Verified';
  if (input.action === 'delete' || input.action === 'unpublish') {
    indexingStatus = 'Not Indexed';
  } else if (!existingInspection) {
    indexingStatus = inMainSitemap ? 'Sitemap Included' : 'Published';
  }

  // Step 10 & 12: Record workflow event & persist telemetry
  const event: PublishingWorkflowEvent = {
    id: `${nowMs}:${input.action}:${cleanSlug}`,
    timestampMs: nowMs,
    action: input.action,
    slug: cleanSlug,
    title: input.article?.title || targetPost?.title || cleanSlug,
    canonicalUrl,
    validationValid: validation ? validation.valid : true,
    validationScore: validation ? validation.score : 100,
    validationErrors: validation ? validation.errors : [],
    validationWarnings: validation ? validation.warnings : [],
    supabaseStatus: supabaseOutcome.status,
    routeHttpStatus,
    inMainSitemap,
    inNewsSitemap,
    internalLinksOk,
    gscSitemapStatus,
    indexingStatus,
    message: `${input.action} "${cleanSlug}" -> HTTP ${routeHttpStatus}, Sitemap=${inMainSitemap}, News=${inNewsSitemap}. ${submissionNote}`,
  };

  recordWorkflowEventInState(event);
  const currentTelemetry = getInMemoryWorkflowTelemetry();
  const nextTelemetry: SeoWorkflowTelemetry = {
    ...currentTelemetry,
    sitemapHealth,
    technicalIssues: collectTechnicalIssuesFromAudit(
      sitemapHealth,
      validation,
      cleanSlug,
      canonicalUrl,
      nowMs,
    ),
    lastGscSyncMs: gscSitemapStatus === 'submitted' ? nowMs : currentTelemetry.lastGscSyncMs,
  };

  await saveWorkflowTelemetry(nextTelemetry, firestoreOpts);
  await syncSeoReportToSupabase({
    env: input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined),
    reportId: 'submission-log',
    reportType: 'submission-log',
    status: sitemapHealth.healthy ? 'ok' : 'partial',
    syncedAtMs: nowMs,
    dateRange: 'latest',
    message: event.message,
    data: { workflow: nextTelemetry, lastEvent: event },
  });

  return {
    ok: true,
    blocked: false,
    action: input.action,
    slug: cleanSlug,
    canonicalUrl,
    validation,
    supabase: supabaseOutcome,
    routeHttpStatus,
    inMainSitemap,
    inNewsSitemap,
    internalLinksOk,
    ssrVerified,
    gscSitemapStatus,
    indexingStatus,
    sitemapHealth,
    event,
    telemetry: getInMemoryWorkflowTelemetry(),
    message: event.message,
  };
}

export interface RunScheduledMaintenanceInput {
  baseUrl?: string;
  source?: string;
  env?: RuntimeEnvBindingMap | RuntimeEnvMap;
  supabaseEnv?: SupabaseEnvMap;
  settingsFallback?: { ga4MeasurementId?: string; gscSiteUrl?: string } | null;
  nowMs?: number;
  retryBaseDelayMs?: number;
  inspectionCooldownMs?: number;
  skipGoogleSync?: boolean;
  snapshotOverride?: PublicCatalogSnapshot;
}

export interface RunScheduledMaintenanceResult {
  ok: boolean;
  syncedAtMs: number;
  source: string;
  sitemapHealth: SitemapHealthReport;
  retrySummary: {
    processed: number;
    completed: number;
    rescheduled: number;
    exhausted: number;
  };
  cleanupSummary: {
    purgedEvents: number;
    purgedTasks: number;
    purgedAlerts: number;
    totalPurged: number;
  };
  sitemapSubmission: {
    status: string;
    skippedDuplicate: boolean;
    message: string;
  };
  articlesInspected: number;
  promotedScheduledCount: number;
  report: SeoDashboardReport | null;
  telemetry: SeoWorkflowTelemetry;
  message: string;
}

export async function runScheduledSeoMaintenance(
  input: RunScheduledMaintenanceInput = {},
): Promise<RunScheduledMaintenanceResult> {
  const nowMs = input.nowMs ?? Date.now();
  const origin = (input.baseUrl || PRODUCTION_CANONICAL_ORIGIN).replace(/\/+$/, '');
  const source = input.source || 'scheduled-cron';
  const effectiveSupabaseEnv = input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined);

  await loadWorkflowTelemetry({ env: input.env });

  // 0. Auto-promote any due scheduled articles stored in Supabase
  let promotedScheduledCount = 0;
  const dueScheduledRows = await listCutoverScheduledDuePosts({
    env: effectiveSupabaseEnv,
    nowMs,
  }).catch(() => []);
  for (const row of dueScheduledRows) {
    const mapped = mapSupabaseRowToFirestorePost(row);
    if (!mapped) continue;
    const targetPublishedMs = Number(row.scheduled_for_ms) > 0 ? Number(row.scheduled_for_ms) : nowMs;
    try {
      await upsertCutoverPost({
        env: effectiveSupabaseEnv,
        bypassAdminCheck: true,
        payload: {
          id: mapped.id,
          originalId: mapped.id,
          title: mapped.title,
          slug: mapped.slug,
          excerpt: mapped.excerpt,
          content: mapped.content,
          featuredImage: mapped.featuredImage,
          featuredImageAlt: mapped.featuredImageAlt,
          categorySlug: mapped.categorySlug,
          categoryName: mapped.categoryName,
          tagSlugs: mapped.tagSlugs,
          tagNames: mapped.tagNames,
          authorName: mapped.authorName,
          authorBio: mapped.authorBio,
          status: 'published',
          isTrending: mapped.isTrending,
          trendingStartedAtMs: mapped.trendingStartedAtMs,
          trendingExpiresAtMs: mapped.trendingExpiresAtMs,
          isBreaking: mapped.isBreaking,
          isFeatured: mapped.isFeatured,
          editorsChoice: mapped.editorsChoice,
          seoTitle: mapped.seoTitle,
          seoDescription: mapped.seoDescription,
          scheduledForMs: 0,
          publishedAtMs: targetPublishedMs,
          viewsCount: mapped.viewsCount,
          createdAt: mapped.createdAtIso,
        },
      });
      await executePublishingSeoWorkflow({
        action: 'scheduled_publish',
        slug: mapped.slug,
        postId: mapped.id,
        baseUrl: origin,
        adminBearerIsVerified: true,
        skipGscSubmit: true,
        env: input.env,
        supabaseEnv: effectiveSupabaseEnv,
        nowMs,
        snapshotOverride: input.snapshotOverride,
        article: {
          id: mapped.id,
          title: mapped.title,
          slug: mapped.slug,
          excerpt: mapped.excerpt,
          content: mapped.content,
          featuredImage: mapped.featuredImage,
          featuredImageAlt: mapped.featuredImageAlt,
          categorySlug: mapped.categorySlug,
          categoryName: mapped.categoryName,
          tagSlugs: mapped.tagSlugs,
          tagNames: mapped.tagNames,
          authorName: mapped.authorName,
          authorBio: mapped.authorBio,
          status: 'published',
          isTrending: mapped.isTrending,
          trendingStartedAtMs: mapped.trendingStartedAtMs,
          trendingExpiresAtMs: mapped.trendingExpiresAtMs,
          isBreaking: mapped.isBreaking,
          isFeatured: mapped.isFeatured,
          editorsChoice: mapped.editorsChoice,
          seoTitle: mapped.seoTitle,
          seoDescription: mapped.seoDescription,
          readingTimeMinutes: mapped.readingTimeMinutes,
          viewsCount: mapped.viewsCount,
          publishedAtMs: targetPublishedMs,
          updatedAt: new Date(nowMs).toISOString(),
        },
      });
      promotedScheduledCount += 1;
    } catch {
      // Keep cron maintenance resilient across individual scheduled articles
    }
  }

  // 1. Fresh catalog & sitemap health check
  invalidateSeoSnapshotCache();
  const snap = input.snapshotOverride ?? (await getPublicSeoSnapshot(undefined, { env: effectiveSupabaseEnv }));
  const sitemapHealth = auditXmlSitemapsAndRobots(origin, snap, nowMs);
  if (!sitemapHealth.healthy) {
    raiseSeoFailureAlert({
      severity: 'critical',
      code: 'SITEMAP_HEALTH_FAILURE',
      message: `Scheduled sitemap check flagged ${sitemapHealth.issues.length} issue(s): ${sitemapHealth.issues[0]}`,
      nowMs,
    });
  } else {
    resolveSeoFailureAlertsByCode('SITEMAP_HEALTH_FAILURE');
  }

  // 2. Process queued exponential-backoff retry tasks idempotently
  const retrySummary = await processSeoRetryQueueWithHandlers(
    {
      gsc_sitemap_submit: async (task: SeoRetryTask) => {
        const res = await submitSitemapsToGsc(
          typeof task.payload.baseUrl === 'string' ? task.payload.baseUrl : origin,
          typeof task.payload.trigger === 'string' ? task.payload.trigger : `retry:${source}`,
          input.env,
          input.settingsFallback ?? snap.settings,
          { force: true, nowMs },
        );
        await appendSitemapSubmissionLog(res, { env: input.env });
        const ok = res.sitemaps.every((s) => s.ok);
        return {
          ok,
          error: res.sitemaps.find((s) => !s.ok)?.error,
        };
      },
      supabase_post_upsert: async (task: SeoRetryTask) => {
        const res = await syncPostToSupabase({
          env: input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined),
          bypassAdminCheckForCron: true,
          action: 'upsert',
          postId: String(task.payload.postId || task.targetKey),
          postData: task.payload.article as SupabasePostWritePayload | undefined,
        });
        return { ok: res.status === 'synced' || res.status === 'skipped', error: res.status === 'error' ? res.message : undefined };
      },
      supabase_post_delete: async (task: SeoRetryTask) => {
        const res = await syncPostToSupabase({
          env: input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined),
          bypassAdminCheckForCron: true,
          action: 'delete',
          postId: String(task.payload.postId || task.targetKey),
        });
        return { ok: res.status === 'deleted' || res.status === 'skipped', error: res.status === 'error' ? res.message : undefined };
      },
      sitemap_health_check: async () => {
        const check = auditXmlSitemapsAndRobots(origin, snap, nowMs);
        return { ok: check.healthy, error: check.issues[0] };
      },
    },
    { nowMs, baseDelayMs: input.retryBaseDelayMs ?? 60_000 },
  );

  // 3. Deduplicated GSC sitemap submission & quota-safe Search Console sync
  let report: SeoDashboardReport | null = null;
  let sitemapSubmission = { status: 'skipped', skippedDuplicate: false, message: 'Skipped GSC sync.' };

  if (!input.skipGoogleSync) {
    const signature = buildContentSignature(snap);
    const subEntry = await submitSitemapsToGsc(
      origin,
      source,
      input.env,
      input.settingsFallback ?? snap.settings,
      {
        dedupeWindowMs: 30 * 60_000,
        contentSignature: signature,
        nowMs,
      },
    );
    await appendSitemapSubmissionLog(subEntry, { env: input.env });
    const allOk = subEntry.sitemaps.every((s) => s.ok);
    const hasRetryable = subEntry.sitemaps.some((s) => !s.ok && s.retryable);
    const errText = subEntry.sitemaps.find((s) => !s.ok)?.error || '';
    if (subEntry.skippedDuplicate) {
      sitemapSubmission = {
        status: 'deduped_recent',
        skippedDuplicate: true,
        message: 'Sitemap unchanged within cron deduplication window.',
      };
    } else if (allOk) {
      sitemapSubmission = {
        status: 'submitted',
        skippedDuplicate: false,
        message: 'Main & News sitemaps synced with Google Search Console.',
      };
    } else if (hasRetryable) {
      sitemapSubmission = { status: 'queued_retry', skippedDuplicate: false, message: errText };
      enqueueSeoRetryTask({
        kind: 'gsc_sitemap_submit',
        targetKey: `${origin}:cron`,
        payload: { baseUrl: origin, trigger: `cron-retry:${source}` },
        lastError: errText || 'Transient Search Console failure during cron',
        nowMs,
      });
    } else {
      sitemapSubmission = { status: 'error', skippedDuplicate: false, message: errText };
    }

    report = await runFullSeoSync({
      baseUrl: origin,
      articles: snap.posts.map((p) => ({
        slug: p.slug,
        title: p.title,
        publishedAtMs: p.publishedAtMs || Date.parse(p.createdAtIso) || nowMs,
      })),
      settingsFallback: input.settingsFallback ?? snap.settings,
      env: input.env,
      inspectionCooldownMs: input.inspectionCooldownMs ?? 12 * 60 * 60 * 1000,
    });
  }

  // 4. Stale monitoring cleanup
  const activeSlugs = new Set(snap.posts.map((p) => p.slug));
  const cleanupSummary = cleanupStaleSeoRecords(activeSlugs, nowMs);

  // 5. Persist updated telemetry snapshot
  const current = getInMemoryWorkflowTelemetry();
  const updatedTelemetry: SeoWorkflowTelemetry = {
    ...current,
    sitemapHealth,
    technicalIssues: collectTechnicalIssuesFromAudit(
      sitemapHealth,
      null,
      '',
      `${origin}/sitemap.xml`,
      nowMs,
    ),
    lastCronRunMs: nowMs,
    lastGscSyncMs: report?.health.gscStatus === 'connected' ? nowMs : current.lastGscSyncMs,
  };

  await saveWorkflowTelemetry(updatedTelemetry, { env: input.env });
  await syncSeoReportToSupabase({
    env: input.supabaseEnv ?? (input.env as SupabaseEnvMap | undefined),
    reportId: 'submission-log',
    reportType: 'submission-log',
    status: sitemapHealth.healthy ? 'ok' : 'partial',
    syncedAtMs: nowMs,
    dateRange: 'cron',
    message: `Cron maintenance (${source}) processed ${retrySummary.processed} retry task(s), inspected ${report?.indexing.items.length ?? 0} article(s).`,
    data: { workflow: updatedTelemetry, sitemapHealth },
  });

  if (report) {
    report.workflow = getInMemoryWorkflowTelemetry();
  }

  return {
    ok: true,
    syncedAtMs: nowMs,
    source,
    sitemapHealth,
    retrySummary,
    cleanupSummary,
    sitemapSubmission,
    articlesInspected: report?.indexing.items.length ?? 0,
    promotedScheduledCount,
    report,
    telemetry: getInMemoryWorkflowTelemetry(),
    message: `Scheduled maintenance complete (${origin}): ${promotedScheduledCount > 0 ? `promoted ${promotedScheduledCount} scheduled post(s), ` : ''}${sitemapHealth.mainSitemapUrlCount} sitemap URLs, ${sitemapHealth.newsSitemapUrlCount} 48h news URLs, ${retrySummary.completed}/${retrySummary.processed} retries succeeded.`,
  };
}
