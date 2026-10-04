import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError, badRequest, forbidden, unauthorized } from '@cs/core';
import type { AiService, KbService, AppConfig, AuthService, DataStore, FileStorage, Principal, TenantScopedRepos } from '@cs/core';
import type { ZodTypeAny, z } from 'zod';

export interface Deps { store: DataStore; cfg: AppConfig; auth: AuthService; loginRateLimit: number; storage: FileStorage; ai: AiService; kb: KbService }

declare module 'fastify' {
  interface FastifyRequest { principal?: Principal }
}

/**
 * Browsers attach an Origin header to cross-site POSTs. Cookie-based auth endpoints refuse a foreign origin. Requests with no
 * Origin (curl, servers, mobile apps) are unaffected. If ALLOWED_ORIGINS is set it is the allow-list; in production without
 * one the Origin must match the public host. Local development with neither set skips the check.
 * (The refresh cookie is also SameSite=Strict and scoped to /api/v1/auth, so this is a second layer.)
 */
export function checkOrigin(req: FastifyRequest, cfg: AppConfig) {
  const origin = req.headers.origin;
  if (!origin) return;
  const o = origin.replace(/\/$/, '');
  if (cfg.allowedOrigins.length) {
    if (!cfg.allowedOrigins.includes(o)) throw forbidden('Origin not allowed');
    return;
  }
  if (!cfg.isProd) return;
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  let originHost = '';
  try { originHost = new URL(o).host; } catch { throw forbidden('Origin not allowed'); }
  if (!host || originHost !== host) throw forbidden('Origin not allowed');
}

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw badRequest('Validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

export const ok = <T>(data: T, meta?: Record<string, unknown>) => ({ data, ...(meta ? { meta } : {}) });

export function principal(req: FastifyRequest): Principal {
  if (!req.principal) throw unauthorized();
  return req.principal;
}

/** Tenant is taken ONLY from the authenticated principal; request params/body/headers are never consulted. */
export function tenantId(req: FastifyRequest): string {
  const p = principal(req);
  if (!p.tenantId) throw forbidden('This operation requires a tenant account');
  return p.tenantId;
}

export function repos(deps: Deps, req: FastifyRequest): TenantScopedRepos {
  return deps.store.forTenant(tenantId(req));
}

/** Route guard: authenticated + holds ALL listed permissions. Authorization is server-side only. */
export function requirePermission(...codes: string[]) {
  return async (req: FastifyRequest) => {
    const p = principal(req);
    for (const c of codes) if (!p.permissions.has(c)) throw forbidden(`Missing permission: ${c}`);
  };
}

/** Prevents privilege escalation: you can only hand out permissions you hold yourself. */
export function assertCanGrant(req: FastifyRequest, codes: string[]) {
  const p = principal(req);
  const missing = codes.filter((c) => !p.permissions.has(c));
  if (missing.length) throw forbidden(`Cannot grant permissions you do not hold: ${missing.join(', ')}`);
}

export async function audit(deps: Deps, req: FastifyRequest, a: { action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown }) {
  const p = principal(req);
  const rec = { actorId: p.userId ?? p.apiKeyId ?? null, actorType: p.kind, ip: req.ip, ...a } as never;
  if (p.tenantId) await deps.store.forTenant(p.tenantId).audit.write(rec);
  else await deps.store.platform.audit.write(null, rec);
}

export function sendError(err: unknown, _req: FastifyRequest, reply: FastifyReply, log: (e: unknown) => void) {
  if (err instanceof AppError) {
    return reply.status(err.status).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
  }
  if ((err as Error)?.name === 'AiProviderError') return reply.status(502).send({ error: { code: 'ai_provider_error', message: (err as Error).message } });
  const e = err as { statusCode?: number; code?: string; message?: string };
  if (e.statusCode && e.statusCode < 500) {
    return reply.status(e.statusCode).send({ error: { code: e.code ?? 'bad_request', message: e.message ?? 'Bad request' } });
  }
  log(err);
  return reply.status(500).send({ error: { code: 'internal_error', message: 'Internal server error' } });
}
