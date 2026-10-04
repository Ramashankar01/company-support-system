import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { badRequest, conflict, emitEvent, newId, notFound } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, '2-20 letters, digits, - or _').transform((c) => c.toUpperCase());
const deptCreate = z.object({ name: z.string().trim().min(1).max(80), code, description: z.string().max(500).nullish(), managerId: z.string().uuid().nullish() });
const deptUpdate = z.object({
  name: z.string().trim().min(1).max(80).optional(), code: code.optional(), description: z.string().max(500).nullish(),
  managerId: z.string().uuid().nullish(), status: z.enum(['active', 'inactive']).optional(),
});
const memberBody = z.object({ levelId: z.string().uuid().nullable().default(null) });
const levelFields = {
  name: z.string().trim().min(1).max(60), description: z.string().max(500).nullish(),
  escalationTimeoutMinutes: z.number().int().min(1).max(525600).nullish(), escalatesToId: z.string().uuid().nullish(),
};
const levelCreate = z.object(levelFields);
const levelUpdate = z.object(levelFields).partial();
const orderBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) });

/** Departments and the configurable escalation hierarchy. Nothing is predefined: tenants build their own. */
export async function organizationRoutes(app: FastifyInstance, deps: Deps) {
  const R = (req: Parameters<typeof repos>[1]) => repos(deps, req);
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;
  const event = (req: Parameters<typeof repos>[1], name: 'department.changed' | 'hierarchy.changed', data: object) => emitEvent(deps.store, tenantId(req), name, data as never);

  async function assertActiveUser(req: Parameters<typeof repos>[1], userId: string) {
    const u = await R(req).users.get(userId);
    if (!u || u.status !== 'active') throw badRequest('User not found or not active in this organization');
  }
  async function assertLevel(req: Parameters<typeof repos>[1], levelId: string) {
    if (!(await R(req).hierarchy.get(levelId))) throw badRequest('Unknown hierarchy level');
  }

  // ---- departments
  app.get('/admin/departments', { preHandler: requirePermission('departments.view') }, async (req) => ok(await R(req).departments.list()));

  app.get('/admin/departments/:id', { preHandler: requirePermission('departments.view') }, async (req) => {
    const d = await R(req).departments.get(id(req));
    if (!d) throw notFound('Department not found');
    return ok({ ...d, members: await R(req).departments.listMembers(d.id) });
  });

  app.post('/admin/departments', { preHandler: requirePermission('departments.manage') }, async (req, reply) => {
    const b = parse(deptCreate, req.body);
    const existing = await R(req).departments.list();
    if (existing.some((d) => d.code === b.code)) throw conflict('Department code already exists');
    if (existing.some((d) => d.name.toLowerCase() === b.name.toLowerCase())) throw conflict('Department name already exists');
    if (b.managerId) await assertActiveUser(req, b.managerId);
    const d = await R(req).departments.create({ id: newId(), ...b, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'department.create', entity: 'Department', entityId: d.id, after: d });
    await event(req, 'department.changed', { id: d.id, change: 'created' });
    return reply.status(201).send(ok(d));
  });

  app.patch('/admin/departments/:id', { preHandler: requirePermission('departments.manage') }, async (req) => {
    const b = parse(deptUpdate, req.body);
    const before = await R(req).departments.get(id(req));
    if (!before) throw notFound('Department not found');
    const others = (await R(req).departments.list()).filter((d) => d.id !== before.id);
    if (b.code && others.some((d) => d.code === b.code)) throw conflict('Department code already exists');
    if (b.name && others.some((d) => d.name.toLowerCase() === b.name!.toLowerCase())) throw conflict('Department name already exists');
    if (b.managerId) await assertActiveUser(req, b.managerId);
    const d = await R(req).departments.update(before.id, { ...b, updatedBy: principal(req).userId });
    await audit(deps, req, { action: 'department.update', entity: 'Department', entityId: before.id, before, after: d });
    await event(req, 'department.changed', { id: before.id, change: 'updated' });
    return ok(d);
  });

  app.delete('/admin/departments/:id', { preHandler: requirePermission('departments.manage') }, async (req) => {
    const before = await R(req).departments.get(id(req));
    if (!before) throw notFound('Department not found');
    await R(req).departments.delete(before.id);
    await audit(deps, req, { action: 'department.delete', entity: 'Department', entityId: before.id, before });
    await event(req, 'department.changed', { id: before.id, change: 'deleted' });
    return ok({ deleted: true });
  });

  app.put('/admin/departments/:id/members/:userId', { preHandler: requirePermission('departments.manage') }, async (req) => {
    const { userId } = req.params as { userId: string };
    const b = parse(memberBody, req.body ?? {});
    const dept = await R(req).departments.get(id(req));
    if (!dept) throw notFound('Department not found');
    await assertActiveUser(req, userId);
    if (b.levelId) await assertLevel(req, b.levelId);
    await R(req).departments.setMember(dept.id, userId, b.levelId);
    await audit(deps, req, { action: 'department.member_set', entity: 'Department', entityId: dept.id, after: { userId, levelId: b.levelId } });
    await event(req, 'department.changed', { id: dept.id, change: 'member_set', userId });
    return ok({ departmentId: dept.id, userId, levelId: b.levelId });
  });

  app.delete('/admin/departments/:id/members/:userId', { preHandler: requirePermission('departments.manage') }, async (req) => {
    const { userId } = req.params as { userId: string };
    const dept = await R(req).departments.get(id(req));
    if (!dept) throw notFound('Department not found');
    if (!(await R(req).departments.removeMember(dept.id, userId))) throw notFound('Member not found');
    await audit(deps, req, { action: 'department.member_remove', entity: 'Department', entityId: dept.id, before: { userId } });
    await event(req, 'department.changed', { id: dept.id, change: 'member_removed', userId });
    return ok({ removed: true });
  });

  // ---- hierarchy levels
  app.get('/admin/hierarchy', { preHandler: requirePermission('hierarchy.view') }, async (req) => ok(await R(req).hierarchy.list()));

  /** escalatesToId must be another level in this tenant and must not create a loop. */
  async function checkEscalation(req: Parameters<typeof repos>[1], selfId: string | null, target: string | null | undefined) {
    if (!target) return;
    if (target === selfId) throw badRequest('A level cannot escalate to itself');
    await assertLevel(req, target);
    if (!selfId) return;
    const all = new Map((await R(req).hierarchy.list()).map((l) => [l.id, l]));
    for (let cur: string | null | undefined = target, hops = 0; cur && hops <= all.size; hops++) {
      if (cur === selfId) throw badRequest('Escalation path would form a loop');
      cur = all.get(cur)?.escalatesToId;
    }
  }

  app.post('/admin/hierarchy', { preHandler: requirePermission('hierarchy.manage') }, async (req, reply) => {
    const b = parse(levelCreate, req.body);
    if ((await R(req).hierarchy.list()).some((l) => l.name.toLowerCase() === b.name.toLowerCase())) throw conflict('Level name already exists');
    await checkEscalation(req, null, b.escalatesToId);
    const l = await R(req).hierarchy.create({ id: newId(), ...b, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'hierarchy.create', entity: 'HierarchyLevel', entityId: l.id, after: l });
    await event(req, 'hierarchy.changed', { id: l.id, change: 'created' });
    return reply.status(201).send(ok(l));
  });

  // Declared before /:id so "order" is not parsed as an id.
  app.put('/admin/hierarchy/order', { preHandler: requirePermission('hierarchy.manage') }, async (req) => {
    const { ids } = parse(orderBody, req.body);
    const current = (await R(req).hierarchy.list()).map((l) => l.id);
    if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((i) => current.includes(i))) {
      throw badRequest('ids must list every level exactly once');
    }
    await R(req).hierarchy.reorder(ids);
    await audit(deps, req, { action: 'hierarchy.reorder', entity: 'HierarchyLevel', before: current, after: ids });
    await event(req, 'hierarchy.changed', { change: 'reordered' });
    return ok(await R(req).hierarchy.list());
  });

  app.patch('/admin/hierarchy/:id', { preHandler: requirePermission('hierarchy.manage') }, async (req) => {
    const b = parse(levelUpdate, req.body);
    const before = await R(req).hierarchy.get(id(req));
    if (!before) throw notFound('Level not found');
    if (b.name && (await R(req).hierarchy.list()).some((l) => l.id !== before.id && l.name.toLowerCase() === b.name!.toLowerCase())) throw conflict('Level name already exists');
    await checkEscalation(req, before.id, b.escalatesToId);
    const l = await R(req).hierarchy.update(before.id, { ...b, updatedBy: principal(req).userId });
    await audit(deps, req, { action: 'hierarchy.update', entity: 'HierarchyLevel', entityId: before.id, before, after: l });
    await event(req, 'hierarchy.changed', { id: before.id, change: 'updated' });
    return ok(l);
  });

  app.delete('/admin/hierarchy/:id', { preHandler: requirePermission('hierarchy.manage') }, async (req) => {
    const before = await R(req).hierarchy.get(id(req));
    if (!before) throw notFound('Level not found');
    if ((await R(req).departments.countMembersAtLevel(before.id)) > 0) throw conflict('Users are assigned to this level; move them first');
    await R(req).hierarchy.delete(before.id);
    await audit(deps, req, { action: 'hierarchy.delete', entity: 'HierarchyLevel', entityId: before.id, before });
    await event(req, 'hierarchy.changed', { id: before.id, change: 'deleted' });
    return ok({ deleted: true });
  });
}
