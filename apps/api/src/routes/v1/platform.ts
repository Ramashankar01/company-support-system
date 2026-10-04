import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TENANT_STATUSES } from '@cs/shared';
import { calendarSchema, notFound, provisionTenant, emitEvent } from '@cs/core';
import { audit, ok, parse, principal, requirePermission, type Deps } from '../../context';

const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const createBody = z.object({
  slug: z.string().min(3).max(40), name: z.string().min(1).max(120), planCode: z.string().max(40).optional(),
  admin: z.object({ email: z.string().email(), name: z.string().min(1).max(120), password: z.string().min(1).max(200) }),
  adminRole: z.object({ name: z.string().min(1).max(60).optional(), landingPath: z.string().max(200).regex(/^\/(?!\/)[A-Za-z0-9/_\-[\]]*$/, 'must be an app path like /admin').optional() }).optional(),
});
const updateBody = z.object({ name: z.string().min(1).max(120).optional(), status: z.enum(TENANT_STATUSES).optional(), planCode: z.string().max(40).optional() });
const settingsBody = z.object({
  // known keys are validated (the web app applies primaryColor to its stylesheet); other keys pass through untouched
  branding: z.object({ primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a colour like #3b5bdb').nullish(), welcomeMessage: z.string().max(300).nullish() }).passthrough().optional(), locale: z.record(z.unknown()).optional(),
  businessHours: calendarSchema.optional(), authSettings: z.record(z.unknown()).optional(),
});

/** Platform (super-admin) endpoints plus the tenant's own settings. */
export async function platformRoutes(app: FastifyInstance, deps: Deps) {
  const { store } = deps;

  app.get('/platform/tenants', { preHandler: requirePermission('tenants.view') }, async (req) => {
    const r = await store.platform.tenants.list(parse(page, req.query));
    return ok(r.items, { total: r.total });
  });

  app.post('/platform/tenants', { preHandler: requirePermission('tenants.manage') }, async (req, reply) => {
    const body = parse(createBody, req.body);
    const r = await provisionTenant(store, { ...body, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'tenant.create', entity: 'Tenant', entityId: r.tenant.id, after: { slug: r.tenant.slug, name: r.tenant.name } });
    return reply.status(201).send(ok({ tenant: r.tenant, adminUserId: r.adminUserId }));
  });

  app.get('/platform/tenants/:id', { preHandler: requirePermission('tenants.view') }, async (req) => {
    const t = await store.platform.tenants.get((req.params as { id: string }).id);
    if (!t) throw notFound('Tenant not found');
    return ok({ ...t, settings: await store.platform.tenants.getSettings(t.id) });
  });

  app.patch('/platform/tenants/:id', { preHandler: requirePermission('tenants.manage') }, async (req) => {
    const id = (req.params as { id: string }).id;
    const body = parse(updateBody, req.body);
    const before = await store.platform.tenants.get(id);
    if (!before) throw notFound('Tenant not found');
    let planId: string | undefined;
    if (body.planCode) {
      const plan = await store.platform.plans.getByCode(body.planCode);
      if (!plan) throw notFound('Plan not found');
      planId = plan.id;
    }
    const t = await store.platform.tenants.update(id, { name: body.name, status: body.status, ...(planId ? { planId } : {}), updatedBy: principal(req).userId });
    await audit(deps, req, { action: 'tenant.update', entity: 'Tenant', entityId: id, before: { name: before.name, status: before.status }, after: body });
    if (t) await emitEvent(store, id, 'tenant.updated', { id, ...body });
    return ok(t);
  });

  // Soft-delete: archive. Data is retained. Access tokens and refresh are re-checked against tenant status, so lockout is immediate.
  app.delete('/platform/tenants/:id', { preHandler: requirePermission('tenants.manage') }, async (req) => {
    const id = (req.params as { id: string }).id;
    const before = await store.platform.tenants.get(id);
    if (!before) throw notFound('Tenant not found');
    await store.platform.tenants.update(id, { status: 'archived', updatedBy: principal(req).userId });
    await audit(deps, req, { action: 'tenant.archive', entity: 'Tenant', entityId: id, before: { status: before.status }, after: { status: 'archived' } });
    return ok({ archived: true });
  });

  // Tenant's own configuration (branding, locale, hours, auth settings) - all data-driven.
  app.get('/settings', { preHandler: requirePermission('settings.view') }, async (req) => {
    const p = principal(req);
    if (!p.tenantId) throw notFound('No tenant');
    return ok(await store.platform.tenants.getSettings(p.tenantId));
  });

  app.put('/settings', { preHandler: requirePermission('settings.manage') }, async (req) => {
    const p = principal(req);
    if (!p.tenantId) throw notFound('No tenant');
    const body = parse(settingsBody, req.body);
    const before = await store.platform.tenants.getSettings(p.tenantId);
    const after = await store.platform.tenants.upsertSettings(p.tenantId, body, p.userId);
    await audit(deps, req, { action: 'settings.update', entity: 'TenantSettings', entityId: p.tenantId, before, after: body });
    return ok(after);
  });
}
