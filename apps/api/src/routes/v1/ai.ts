import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AI_FEATURES, AI_PROVIDER_IDS, AI_PROVIDER_PRESETS } from '@cs/shared';
import { AppError, assertWebhookUrl, encrypt, newId, notFound } from '@cs/core';
import type { AiConfigRecord } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const body = z.object({
  enabled: z.boolean().optional(),
  provider: z.enum(AI_PROVIDER_IDS as [string, ...string[]]).optional(),
  model: z.string().trim().max(120).nullish(),
  embeddingModel: z.string().trim().max(120).nullish(),
  baseUrl: z.string().trim().max(300).nullish(),
  /** Write-only. Omit to keep the stored key; send "" or null to remove it. */
  apiKey: z.string().max(500).nullish(),
  temperature: z.number().min(0).max(1.5).optional(),
  maxTokens: z.number().int().min(200).max(8000).optional(),
  systemPrompt: z.string().max(1000).nullish(),
  features: z.array(z.enum(AI_FEATURES)).optional(),
  riskThreshold: z.number().int().min(1).max(100).optional(),
  autoAnalyze: z.boolean().optional(),
});

/** The key is never returned: only whether one is stored, or whether the platform default key is in use. */
function view(deps: Deps, c: AiConfigRecord | null) {
  const provider = c?.provider ?? 'groq';
  const hasApiKey = !!c?.apiKeyEnc;
  return {
    enabled: c?.enabled ?? false, provider, model: c?.model ?? null, embeddingModel: c?.embeddingModel ?? null, baseUrl: c?.baseUrl ?? null,
    temperature: c?.temperature ?? 0.2, maxTokens: c?.maxTokens ?? 1500, systemPrompt: c?.systemPrompt ?? null,
    features: c?.features ?? [...AI_FEATURES], riskThreshold: c?.riskThreshold ?? 75, autoAnalyze: c?.autoAnalyze ?? false,
    hasApiKey, usingPlatformKey: !hasApiKey && provider === 'groq' && !!deps.cfg.groqApiKey,
    platformDefaultModel: provider === 'groq' ? deps.cfg.groqModel : null,
    presets: AI_PROVIDER_PRESETS, availableFeatures: AI_FEATURES,
  };
}

/** Provider failures are reported as 502 with a sanitized message; they must never break the ticket flow itself. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof AppError) throw e;
    if ((e as Error).name === 'AiProviderError') throw new AppError(502, 'ai_provider_error', (e as Error).message);
    throw e;
  }
}

export async function aiRoutes(app: FastifyInstance, deps: Deps) {
  const R = (req: FastifyRequest) => repos(deps, req);
  const tid = (req: FastifyRequest) => (req.params as { id: string }).id;
  const limit = { rateLimit: { max: 20, timeWindow: '1 minute' } };

  // ---- configuration
  app.get('/admin/ai', { preHandler: requirePermission('ai.manage') }, async (req) => ok(view(deps, await R(req).ai.getConfig())));

  app.put('/admin/ai', { preHandler: requirePermission('ai.manage') }, async (req) => {
    const b = parse(body, req.body);
    if (b.baseUrl) assertWebhookUrl(b.baseUrl, deps.cfg);
    const before = await R(req).ai.getConfig();
    const { apiKey, ...rest } = b;
    const patch: Parameters<ReturnType<typeof R>['ai']['saveConfig']>[1] = { ...rest, baseUrl: b.baseUrl === undefined ? undefined : b.baseUrl || null, model: b.model === undefined ? undefined : b.model || null, embeddingModel: b.embeddingModel === undefined ? undefined : b.embeddingModel || null, updatedBy: principal(req).userId };
    if (apiKey !== undefined) patch.apiKeyEnc = apiKey ? encrypt(apiKey.trim(), deps.cfg.encryptionKey) : null;
    if (!before && !patch.features) patch.features = [...AI_FEATURES];
    const saved = await R(req).ai.saveConfig(newId(), patch);
    // The audit trail records that the key changed, never the key.
    await audit(deps, req, { action: 'ai.config_update', entity: 'AiConfig', entityId: saved.id, before: before ? { ...view(deps, before), presets: undefined } : null, after: { ...rest, apiKeyChanged: apiKey !== undefined } });
    return ok(view(deps, saved));
  });

  app.post('/admin/ai/test', { preHandler: requirePermission('ai.manage'), config: limit }, async (req) => ok(await guard(() => deps.ai.testConnection(tenantId(req)))));

  app.get('/admin/ai/usage', { preHandler: requirePermission('ai.manage') }, async (req) => {
    const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
    return ok(await R(req).ai.usageSummary(new Date(Date.now() - days * 86_400_000)));
  });

  // ---- per-ticket assistance (staff only; AI is advisory, humans decide)
  const staff = requirePermission('ai.use', 'tickets.view_all');

  app.get('/tickets/:id/ai', { preHandler: staff }, async (req) => {
    if (!(await R(req).tickets.get(tid(req)))) throw notFound('Ticket not found');
    return ok(await R(req).ai.getAnalysis(tid(req)));
  });

  app.post('/tickets/:id/ai/analyze', { preHandler: staff, config: limit }, async (req) => {
    const analysis = await guard(() => deps.ai.analyzeTicket(tenantId(req), tid(req)));
    await audit(deps, req, { action: 'ai.analyze', entity: 'Ticket', entityId: tid(req), after: { riskScore: analysis.riskScore, sentiment: analysis.sentiment } });
    return ok(analysis);
  });

  app.post('/tickets/:id/ai/suggest-reply', { preHandler: requirePermission('ai.use', 'tickets.view_all', 'tickets.reply'), config: limit }, async (req) => {
    const t = await R(req).tickets.get(tid(req));
    if (!t) throw notFound('Ticket not found');
    const cfg = await R(req).ai.getConfig();
    // Help articles ground the draft when the feature is on; staff-only articles only if the caller may read them.
    const knowledge = cfg?.features.includes('knowledge_search')
      ? await deps.kb.contextForTicket(tenantId(req), `${t.subject}\n${t.description}`, principal(req).permissions.has('kb.read_internal') || principal(req).permissions.has('kb.manage')).catch(() => [])
      : [];
    const r = await guard(() => deps.ai.suggestReply(tenantId(req), tid(req), knowledge));
    await audit(deps, req, { action: 'ai.suggest_reply', entity: 'Ticket', entityId: tid(req), after: { model: r.model } });
    return ok(r);
  });
}
