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

export interface Env {
  CRON_SECRET?: string;
  APP_URL?: string;
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const baseUrl = (env.APP_URL || 'https://www.trendkhabar.com').replace(/\/+$/, '');
    const cronSecret = (env.CRON_SECRET || '').trim();
    if (!cronSecret) {
      console.error('[TrendKhabar Cron Worker] CRON_SECRET is not configured; scheduled sync skipped.');
      return;
    }
    const endpoint = `${baseUrl}/api/cron/seo-sync`;

    console.log(`[TrendKhabar Cron Worker] Triggered scheduled SEO sync (${controller.cron}) at ${new Date().toISOString()}`);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'TrendKhabar-Cron-Worker/1.0',
    };
    headers['Authorization'] = `Bearer ${cronSecret}`;

    ctx.waitUntil(
      fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          source: 'cloudflare-cron-trigger',
          scheduledTime: controller.scheduledTime,
          cron: controller.cron,
        }),
      })
        .then(async (res) => {
          const bodyText = await res.text().catch(() => '');
          if (!res.ok) {
            console.error(`[TrendKhabar Cron Worker] Sync failed with status ${res.status}: ${bodyText}`);
          } else {
            console.log(`[TrendKhabar Cron Worker] Sync completed successfully: ${bodyText}`);
          }
        })
        .catch((err) => {
          console.error('[TrendKhabar Cron Worker] Fetch error during scheduled sync:', err);
        })
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/trigger') {
      const secret = (env.CRON_SECRET || '').trim();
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
      const authorized = suppliedSecret && await timingSafeSecretMatch(suppliedSecret, secret);
      if (!authorized) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const baseUrl = (env.APP_URL || 'https://www.trendkhabar.com').replace(/\\/+$/, '');
      const syncRes = await fetch(`${baseUrl}/api/cron/seo-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${secret}`,
        },
      });
      return new Response(await syncRes.text(), {
        status: syncRes.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response('TrendKhabar SEO Cron Worker is healthy.', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  },
};
