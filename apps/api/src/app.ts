import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { AppError } from '@cs/core';
import { AiService, AuthService, KbService, MemoryStorage, TokenBucketLimiter, loadConfig, unauthorized } from '@cs/core';
import type { AiFetch, Resolver } from '@cs/core';
import type { AppConfig, DataStore, FileStorage } from '@cs/core';
import { ATTACHMENT_MAX_BYTES } from '@cs/shared';
import { timingSafeEqual } from 'node:crypto';
import { sendError, type Deps } from './context';
import { Metrics } from './metrics';
import { authRoutes } from './routes/v1/auth';
import { platformRoutes } from './routes/v1/platform';
import { adminRoutes } from './routes/v1/admin';
import { organizationRoutes } from './routes/v1/organization';
import { ticketRoutes } from './routes/v1/tickets';
import { automationRoutes } from './routes/v1/automation';
import { aiRoutes } from './routes/v1/ai';
import { dashboardRoutes } from './routes/v1/dashboards';
import { kbRoutes } from './routes/v1/kb';
import { notificationRoutes } from './routes/v1/notifications';
import { analyticsRoutes } from './routes/v1/analytics';

export async function buildApp(store: DataStore, cfg: AppConfig = loadConfig(), opts: { logger?: boolean; rateLimitMax?: number; loginRateLimit?: number; storage?: FileStorage; aiFetch?: AiFetch; resolver?: Resolver } = {}) {
  const app = Fastify({
    logger: opts.logger ? { redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]'] } : false,
    // Fastify 5 ignores a bare number here, so a hop count becomes a function: trust the first N hops from the socket.
    // An explicit address list (TRUST_PROXY=127.0.0.1) is the clearest setting. `true` would trust any X-Forwarded-For and is never used.
    trustProxy: (typeof cfg.trustProxy === 'number' ? (_addr: string, hop: number) => hop < (cfg.trustProxy as number) : cfg.trustProxy) as boolean | string[],
    bodyLimit: 1_048_576,
  });
  const ai = new AiService(store, cfg, opts.aiFetch, opts.resolver);
  const deps: Deps = { store, cfg, auth: new AuthService(store, cfg), loginRateLimit: opts.loginRateLimit ?? cfg.loginRatePerMinute, storage: opts.storage ?? new MemoryStorage(), ai, kb: new KbService(store, ai) };

  // Raw binary uploads (attachments). Size is capped by the parser; type/extension are validated in the route.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: ATTACHMENT_MAX_BYTES }, (_req, body, done) => done(null, body));

  await app.register(helmet);
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: opts.rateLimitMax ?? cfg.ratePerIpPerMinute, timeWindow: '1 minute' });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Customer Support Platform API', version: '0.1.0', description: 'Multi-tenant support platform. Auth: Bearer JWT or X-API-Key.' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' }, apiKey: { type: 'apiKey', in: 'header', name: 'x-api-key' } } },
      security: [{ bearer: [] }, { apiKey: [] }],
    },
  });
  if (cfg.enableApiDocs) await app.register(swaggerUi, { routePrefix: '/docs' });

  app.setErrorHandler((err, req, reply) => sendError(err, req, reply, (e) => app.log.error(e)));
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'not_found', message: 'Route not found' } }));

  // Authentication: Bearer JWT or API key. Public routes opt out via config.public.
  const perMinute = Math.max(10, cfg.ratePerPrincipalPerMinute);
  const perPrincipal = new TokenBucketLimiter(perMinute, perMinute / 60);
  app.addHook('onRequest', async (req, reply) => {
    if ((req.routeOptions?.config as { public?: boolean } | undefined)?.public) return;
    if (!req.routeOptions?.url?.startsWith('/api/v1')) return;
    const apiKeyHeader = req.headers['x-api-key'];
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : undefined;
    const raw = (typeof apiKeyHeader === 'string' ? apiKeyHeader : undefined) ?? (bearer?.startsWith('cs_') ? bearer : undefined);
    if (raw) req.principal = await deps.auth.principalFromApiKey(raw);
    else if (bearer) req.principal = await deps.auth.principalFromAccessToken(bearer);
    else throw unauthorized();
    // Per signed-in user / API key, on top of the per-IP limit: one noisy client cannot starve a whole office behind one address.
    const who = req.principal.userId ? `u:${req.principal.userId}` : `k:${req.principal.apiKeyId}`;
    const verdict = perPrincipal.consume(who);
    if (!verdict.allowed) { reply.header('retry-after', String(verdict.retryAfterSeconds)); throw new AppError(429, 'rate_limited', 'Too many requests. Slow down and retry shortly.'); }
  });

  const metrics = new Metrics();
  app.addHook('onResponse', async (req, reply) => {
    metrics.observe(req.method, req.routeOptions?.url ?? 'unmatched', reply.statusCode, reply.elapsedTime / 1000);
  });

  // Liveness: the process is up. Readiness: it can actually serve (database reachable). Probes are cheap and exempt from rate limits.
  app.get('/health', { config: { public: true, rateLimit: false } }, async () => ({ status: 'ok' }));
  app.get('/ready', { config: { public: true, rateLimit: false } }, async (_req, reply) => {
    try { return { status: 'ready', dbMs: await store.platform.stats.dbPing() }; }
    catch { return reply.status(503).send({ status: 'unavailable' }); }
  });
  // Metrics are for the monitoring system only: disabled unless METRICS_TOKEN is set, and compared in constant time.
  app.get('/metrics', { config: { public: true, rateLimit: false } }, async (req, reply) => {
    const token = cfg.metricsToken;
    const given = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const a = Buffer.from(given), b = Buffer.from(token ?? '');
    if (!token || a.length !== b.length || !timingSafeEqual(a, b)) return reply.status(token ? 401 : 404).send({ error: { code: token ? 'unauthorized' : 'not_found', message: token ? 'Authentication required' : 'Route not found' } });
    return reply.header('content-type', 'text/plain; version=0.0.4').send(metrics.render());
  });
  await app.register(async (v1) => {
    await authRoutes(v1, deps);
    await platformRoutes(v1, deps);
    await adminRoutes(v1, deps);
    await organizationRoutes(v1, deps);
    await ticketRoutes(v1, deps);
    await automationRoutes(v1, deps);
    await aiRoutes(v1, deps);
    await dashboardRoutes(v1, deps);
    await kbRoutes(v1, deps);
    await notificationRoutes(v1, deps);
    await analyticsRoutes(v1, deps);
  }, { prefix: '/api/v1' });

  return app;
}
