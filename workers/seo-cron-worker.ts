interface ScheduledController {
  readonly scheduledTime: number;
  readonly cron: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

async function timingSafeSecretMatch(actual: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode('TrendKhabar-Cron-Secret-Comparison-v1'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const expectedSignature = await crypto.subtle.sign('HMAC', key, encoder.encode(expected));
  return crypto.subtle.verify('HMAC', key, expectedSignature, encoder.encode(actual));
}

export type WorkerSecretBinding = string | { get?: () => Promise<string> } | undefined;

export interface Env {
  CRON_SECRET?: WorkerSecretBinding;
  APP_URL?: WorkerSecretBinding;
}

async function resolveWorkerBinding(value: WorkerSecretBinding): Promise<string> {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.get === 'function') {
    try {
      const resolved = await value.get();
      return typeof resolved === 'string' ? resolved.trim() : '';
    } catch {
      return '';
    }
  }
  return '';
}

export interface CronRetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_CRON_MAX_RETRIES = 2;
const DEFAULT_CRON_BASE_DELAY_MS = 1_000;
const DEFAULT_CRON_MAX_DELAY_MS = 15_000;
const DEFAULT_CRON_TIMEOUT_MS = 25_000;

let inFlightWorkerSync: Promise<{ status: number; bodyText: string; attempts: number }> | null = null;

function parseCappedRetryAfterMs(headerVal: string | null, maxDelayMs: number): number | null {
  if (!headerVal) return null;
  const secs = Number(headerVal.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(maxDelayMs, Math.round(secs * 1000));
  }
  return null;
}

function isRetryableCronStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export async function triggerCronSyncWithRetry(
  endpoint: string,
  cronSecret: string,
  payload: Record<string, unknown>,
  options: CronRetryOptions = {},
): Promise<{ status: number; bodyText: string; attempts: number }> {
  if (inFlightWorkerSync) {
    return inFlightWorkerSync;
  }

  const maxRetries = Math.max(0, Math.min(4, options.maxRetries ?? DEFAULT_CRON_MAX_RETRIES));
  const baseDelayMs = Math.max(10, options.baseDelayMs ?? DEFAULT_CRON_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_CRON_MAX_DELAY_MS);
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_CRON_TIMEOUT_MS);
  const sleep =
    options.sleep ||
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const runPromise = (async () => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'TrendKhabar-Cron-Worker/1.0',
            Authorization: `Bearer ${cronSecret}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const bodyText = await res.text().catch(() => '');
        if (res.ok || !isRetryableCronStatus(res.status) || attempt === maxRetries) {
          return { status: res.status, bodyText, attempts: attempt + 1 };
        }
        const retryAfterMs = parseCappedRetryAfterMs(res.headers.get('Retry-After'), maxDelayMs);
        const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
        const jitter = Math.round(Math.random() * Math.min(250, expDelay * 0.2));
        await sleep(retryAfterMs ?? Math.min(maxDelayMs, expDelay + jitter));
      } catch (err) {
        lastError = err;
        if (attempt === maxRetries) {
          throw err;
        }
        const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
        const jitter = Math.round(Math.random() * Math.min(250, expDelay * 0.2));
        await sleep(Math.min(maxDelayMs, expDelay + jitter));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Cron sync failed after bounded retries.');
  })().finally(() => {
    if (inFlightWorkerSync === runPromise) {
      inFlightWorkerSync = null;
    }
  });

  inFlightWorkerSync = runPromise;
  return runPromise;
}

export function resetWorkerSyncStateForTesting(): void {
  inFlightWorkerSync = null;
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const baseUrl = ((await resolveWorkerBinding(env.APP_URL)) || 'https://www.trendkhabar.com').replace(/\/+$/, '');
    const cronSecret = await resolveWorkerBinding(env.CRON_SECRET);
    if (!cronSecret) {
      console.error('[TrendKhabar Cron Worker] CRON_SECRET is not configured; scheduled sync skipped.');
      return;
    }
    const endpoint = `${baseUrl}/api/cron/seo-sync`;

    console.log(`[TrendKhabar Cron Worker] Triggered scheduled SEO sync (${controller.cron}) at ${new Date().toISOString()}`);

    ctx.waitUntil(
      triggerCronSyncWithRetry(endpoint, cronSecret, {
        source: 'cloudflare-cron-trigger',
        mode: 'scheduled_maintenance',
        scheduledTime: controller.scheduledTime,
        cron: controller.cron,
      })
        .then(({ status, bodyText, attempts }) => {
          if (status < 200 || status >= 300) {
            console.error(
              `[TrendKhabar Cron Worker] Sync failed after ${attempts} attempt(s) with status ${status}: ${bodyText}`,
            );
          } else {
            console.log(
              `[TrendKhabar Cron Worker] Sync completed successfully in ${attempts} attempt(s): ${bodyText}`,
            );
          }
        })
        .catch((err) => {
          console.error('[TrendKhabar Cron Worker] Fetch error during scheduled sync:', err);
        }),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/trigger') {
      const secret = await resolveWorkerBinding(env.CRON_SECRET);
      if (!secret) {
        return new Response(JSON.stringify({ error: 'CRON_SECRET is not configured.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
          status: 405,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const authHeader = request.headers.get('Authorization') || '';
      const suppliedSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const authorized = Boolean(suppliedSecret && (await timingSafeSecretMatch(suppliedSecret, secret)));
      if (!authorized) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const baseUrl = ((await resolveWorkerBinding(env.APP_URL)) || 'https://www.trendkhabar.com').replace(/\/+$/, '');
      const result = await triggerCronSyncWithRetry(`${baseUrl}/api/cron/seo-sync`, secret, {
        source: 'cloudflare-cron-worker-http-trigger',
        triggeredAt: new Date().toISOString(),
      });
      return new Response(result.bodyText, {
        status: result.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('TrendKhabar SEO Cron Worker is healthy.', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  },
};
