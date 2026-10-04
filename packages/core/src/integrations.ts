import { badRequest } from './errors';
import type { AppConfig } from './config';
import { decryptAny, hmacSign, newId, randomToken, sha256 } from './crypto';
import type { DataStore, Json } from './ports';
import { dispatchNotifications } from './notifications';
import { assertPublicHost, type Resolver } from './netguard';

/** API keys look like cs_<prefix>_<secret>. Only the sha256 is stored; the raw key is shown once. */
export function generateApiKey() {
  const prefix = randomToken(5);
  const raw = `cs_${prefix}_${randomToken(32)}`;
  return { raw, prefix: `cs_${prefix}`, hash: sha256(raw) };
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

/** Basic SSRF guard on the literal host. Production deployments should also egress-filter (DNS rebinding is not covered here). */
export function assertWebhookUrl(url: string, cfg: AppConfig): void {
  let u: URL;
  try { u = new URL(url); } catch { throw badRequest('Invalid URL'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && cfg.allowPrivateWebhooks)) throw badRequest('URL must use https');
  if (!cfg.allowPrivateWebhooks && PRIVATE_HOST.test(u.hostname)) throw badRequest('URL host is not allowed');
}

/** Queue deliveries for every active webhook in the tenant subscribed to the event. Never throws into the caller's flow. */
export async function emitEvent(store: DataStore, tenantId: string, event: string, data: Json): Promise<void> {
  try {
    const hooks = await store.forTenant(tenantId).webhooks.subscribedTo(event);
    for (const h of hooks) {
      await store.platform.webhookDeliveries.enqueue({
        id: newId(), webhookId: h.id, tenantId, event,
        payload: { id: newId(), event, tenantId, createdAt: new Date().toISOString(), data },
      });
    }
  } catch {
    /* delivery is best-effort; business operation must not fail */
  }
  try {
    if (data && typeof data === 'object' && !Array.isArray(data)) await dispatchNotifications(store, tenantId, event, data as Record<string, unknown>);
  } catch {
    /* notifications are best-effort too */
  }
}

const BACKOFF_MINUTES = [1, 5, 30, 120, 720];

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Processes due deliveries. Run from an interval now; later from BullMQ/SQS via the same function. */
export async function processWebhookDeliveries(store: DataStore, cfg: AppConfig, fetchFn: FetchLike = fetch as unknown as FetchLike, now = new Date(), resolver?: Resolver) {
  const due = await store.platform.webhookDeliveries.due(now, 25);
  for (const d of due) {
    const hook = await store.platform.webhookDeliveries.getWebhook(d.webhookId);
    const attempts = d.attempts + 1;
    if (!hook || !hook.active) {
      await store.platform.webhookDeliveries.markResult(d.id, { status: 'failed', attempts, nextAttemptAt: null, lastError: 'webhook inactive or removed' });
      continue;
    }
    const body = JSON.stringify(d.payload);
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = hmacSign(decryptAny(hook.secretEnc, [cfg.encryptionKey, ...cfg.previousEncryptionKeys]), `${ts}.${body}`);
    try {
      // A public-looking name can resolve to an internal address; check what it points to right now, not just what the URL says.
      if (!cfg.allowPrivateWebhooks) await assertPublicHost(hook.url, resolver);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10_000);
      const res = await fetchFn(hook.url, {
        method: 'POST', signal: ctl.signal, body,
        headers: { 'content-type': 'application/json', 'x-cs-event': d.event, 'x-cs-timestamp': ts, 'x-cs-signature': `sha256=${sig}` },
      }).finally(() => clearTimeout(timer));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await store.platform.webhookDeliveries.markResult(d.id, { status: 'delivered', attempts, nextAttemptAt: null, lastError: null });
    } catch (e) {
      const retry = attempts <= BACKOFF_MINUTES.length;
      await store.platform.webhookDeliveries.markResult(d.id, {
        status: retry ? 'pending' : 'failed', attempts,
        nextAttemptAt: retry ? new Date(now.getTime() + BACKOFF_MINUTES[attempts - 1] * 60_000) : null,
        lastError: (e as Error).message.slice(0, 200),
      });
    }
  }
  return due.length;
}
