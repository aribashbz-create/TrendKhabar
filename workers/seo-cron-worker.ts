interface ScheduledController {
  readonly scheduledTime: number;
  readonly cron: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  CRON_SECRET?: string;
  APP_URL?: string;
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const baseUrl = (env.APP_URL || 'https://www.trendkhabar.com').replace(/\/+$/, '');
    const cronSecret = (env.CRON_SECRET || '').trim();
    const endpoint = `${baseUrl}/api/cron/seo-sync`;

    console.log(`[TrendKhabar Cron Worker] Triggered scheduled SEO sync (${controller.cron}) at ${new Date().toISOString()}`);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'TrendKhabar-Cron-Worker/1.0',
    };
    if (cronSecret) {
      headers['Authorization'] = `Bearer ${cronSecret}`;
    }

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
    if (url.pathname === '/trigger' && request.method === 'POST') {
      const auth = request.headers.get('Authorization') || '';
      const secret = (env.CRON_SECRET || '').trim();
      if (secret && auth !== `Bearer ${secret}`) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const baseUrl = (env.APP_URL || 'https://www.trendkhabar.com').replace(/\/+$/, '');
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
