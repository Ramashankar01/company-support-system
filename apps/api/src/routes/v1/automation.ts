import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { actionsSchema, badRequest, conditionSchema, newId, notFound, permissionsFor } from '@cs/core';
import type { TenantScopedRepos } from '@cs/core';
import { audit, ok, parse, repos, requirePermission, tenantId, type Deps } from '../../context';

const uuid = z.string().uuid();
const slaFields = {
  name: z.string().trim().min(1).max(80),
  priorityId: uuid.nullish(), departmentId: uuid.nullish(), categoryId: uuid.nullish(),
  firstResponseMinutes: z.number().int().min(1).max(525600),
  resolutionMinutes: z.number().int().min(1).max(525600),
  businessHoursOnly: z.boolean().optional(),
  warnPercent: z.number().int().min(1).max(99).optional(),
  position: z.number().int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
};
const slaCreate = z.object(slaFields).refine((p) => p.resolutionMinutes >= p.firstResponseMinutes, { message: 'Resolution time must not be shorter than first response time', path: ['resolutionMinutes'] });
const slaUpdate = z.object(slaFields).partial();
const ruleFields = {
  name: z.string().trim().min(1).max(80),
  conditions: z.array(conditionSchema).max(10),
  actions: actionsSchema,
  position: z.number().int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
};
const ruleCreate = z.object(ruleFields);
const ruleUpdate = z.object(ruleFields).partial();

/** SLA policies and routing rules. Evaluated by the ticket flow (creation/updates) and the scheduler (core/automation.ts). */
export async function automationRoutes(app: FastifyInstance, deps: Deps) {
  const R = (req: Parameters<typeof repos>[1]) => repos(deps, req);
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;

  async function checkSlaRefs(r: TenantScopedRepos, b: { priorityId?: string | null; departmentId?: string | null; categoryId?: string | null }) {
    if (b.priorityId && !(await r.ticketConfig.priorities.get(b.priorityId))) throw badRequest('Unknown priority');
    if (b.departmentId && !(await r.departments.get(b.departmentId))) throw badRequest('Unknown department');
    if (b.categoryId && !(await r.ticketConfig.categories.get(b.categoryId))) throw badRequest('Unknown category');
  }

  /** Every id a rule mentions must exist in THIS tenant. */
  async function checkRuleRefs(req: Parameters<typeof repos>[1], conditions: z.infer<typeof ruleFields.conditions>, actions: z.infer<typeof actionsSchema>) {
    const r = R(req);
    const [cats, prios, depts, levels] = await Promise.all([r.ticketConfig.categories.list(), r.ticketConfig.priorities.list(), r.departments.list(), r.hierarchy.list()]);
    const has = (set: { id: string }[], ids: string[]) => ids.every((i) => set.some((x) => x.id === i));
    for (const c of conditions) {
      if (c.type === 'category' && !has(cats, c.ids)) throw badRequest('Condition references an unknown category');
      if (c.type === 'priority' && !has(prios, c.ids)) throw badRequest('Condition references an unknown priority');
      if (c.type === 'department' && !has(depts, c.ids)) throw badRequest('Condition references an unknown department');
    }
    if (actions.departmentId && !has(depts, [actions.departmentId])) throw badRequest('Action references an unknown department');
    if (actions.priorityId && !has(prios, [actions.priorityId])) throw badRequest('Action references an unknown priority');
    if (actions.levelId && !has(levels, [actions.levelId])) throw badRequest('Action references an unknown hierarchy level');
    if (actions.assigneeId) {
      const u = await deps.store.platform.auth.getUser(actions.assigneeId);
      if (!u || u.tenantId !== tenantId(req) || u.status !== 'active' || !permissionsFor(u, u.roles).has('tickets.view_all')) throw badRequest('Assignee must be an active agent of this organization');
    }
  }

  // ---- SLA policies
  app.get('/admin/sla-policies', { preHandler: requirePermission('sla.manage') }, async (req) => ok(await R(req).ticketConfig.slaPolicies.list()));
  app.post('/admin/sla-policies', { preHandler: requirePermission('sla.manage') }, async (req, reply) => {
    const b = parse(slaCreate, req.body);
    await checkSlaRefs(R(req), b);
    const all = await R(req).ticketConfig.slaPolicies.list();
    const rec = await R(req).ticketConfig.slaPolicies.create({ id: newId(), ...b, position: b.position ?? all.length + 1 });
    await audit(deps, req, { action: 'sla.create', entity: 'SlaPolicy', entityId: rec.id, after: b });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/sla-policies/:id', { preHandler: requirePermission('sla.manage') }, async (req) => {
    const b = parse(slaUpdate, req.body);
    const before = await R(req).ticketConfig.slaPolicies.get(id(req));
    if (!before) throw notFound('SLA policy not found');
    const fr = b.firstResponseMinutes ?? before.firstResponseMinutes;
    const rs = b.resolutionMinutes ?? before.resolutionMinutes;
    if (rs < fr) throw badRequest('Resolution time must not be shorter than first response time');
    await checkSlaRefs(R(req), b);
    const rec = await R(req).ticketConfig.slaPolicies.update(before.id, b);
    await audit(deps, req, { action: 'sla.update', entity: 'SlaPolicy', entityId: before.id, before, after: b });
    return ok(rec);
  });
  app.delete('/admin/sla-policies/:id', { preHandler: requirePermission('sla.manage') }, async (req) => {
    const before = await R(req).ticketConfig.slaPolicies.get(id(req));
    if (!before) throw notFound('SLA policy not found');
    await R(req).ticketConfig.slaPolicies.delete(before.id);
    await audit(deps, req, { action: 'sla.delete', entity: 'SlaPolicy', entityId: before.id, before });
    return ok({ deleted: true });
  });

  // ---- routing rules
  app.get('/admin/routing-rules', { preHandler: requirePermission('routing.manage') }, async (req) => ok(await R(req).ticketConfig.routingRules.list()));
  app.post('/admin/routing-rules', { preHandler: requirePermission('routing.manage') }, async (req, reply) => {
    const b = parse(ruleCreate, req.body);
    await checkRuleRefs(req, b.conditions, b.actions);
    const all = await R(req).ticketConfig.routingRules.list();
    const rec = await R(req).ticketConfig.routingRules.create({ id: newId(), ...b, position: b.position ?? all.length + 1 });
    await audit(deps, req, { action: 'routing.create', entity: 'RoutingRule', entityId: rec.id, after: b });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/routing-rules/:id', { preHandler: requirePermission('routing.manage') }, async (req) => {
    const b = parse(ruleUpdate, req.body);
    const before = await R(req).ticketConfig.routingRules.get(id(req));
    if (!before) throw notFound('Routing rule not found');
    if (b.conditions || b.actions) {
      const conditions = b.conditions ?? z.array(conditionSchema).parse(before.conditions);
      const actions = b.actions ?? actionsSchema.parse(before.actions);
      await checkRuleRefs(req, conditions, actions);
    }
    const rec = await R(req).ticketConfig.routingRules.update(before.id, b);
    await audit(deps, req, { action: 'routing.update', entity: 'RoutingRule', entityId: before.id, before, after: b });
    return ok(rec);
  });
  app.delete('/admin/routing-rules/:id', { preHandler: requirePermission('routing.manage') }, async (req) => {
    const before = await R(req).ticketConfig.routingRules.get(id(req));
    if (!before) throw notFound('Routing rule not found');
    await R(req).ticketConfig.routingRules.delete(before.id);
    await audit(deps, req, { action: 'routing.delete', entity: 'RoutingRule', entityId: before.id, before });
    return ok({ deleted: true });
  });
}
