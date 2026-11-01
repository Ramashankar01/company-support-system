import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ATTACHMENT_EXTENSIONS, ATTACHMENT_MAX_BYTES, FIELD_TYPES, STATUS_KINDS } from '@cs/shared';
import {
  applicableFields, badRequest, categoryChain, conflict, emitEvent, escalateTicket, forbidden, newId, notFound, permissionsFor, recomputeSla, routeNewTicket, slaFor, validateFieldValues,
} from '@cs/core';
import type { CategoryRecord, TenantScopedRepos, TicketPatch, TicketRecord } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const uuid = z.string().uuid();
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).nullish();

const statusCreate = z.object({ name: z.string().trim().min(1).max(60), kind: z.enum(STATUS_KINDS), position: z.number().int().min(0).max(1000).optional(), isDefault: z.boolean().optional(), color });
const priorityCreate = z.object({ name: z.string().trim().min(1).max(60), position: z.number().int().min(0).max(1000).optional(), isDefault: z.boolean().optional(), color });
const categoryCreate = z.object({ name: z.string().trim().min(1).max(80), parentId: uuid.nullish(), departmentId: uuid.nullish(), position: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional() });
const fieldCreate = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and _, starting with a letter'),
  label: z.string().trim().min(1).max(120), type: z.enum(FIELD_TYPES), required: z.boolean().optional(),
  options: z.array(z.string().trim().min(1).max(120)).max(200).optional(), categoryId: uuid.nullish(), departmentId: uuid.nullish(),
  position: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional(),
});
const { key: _k, type: _t, ...fieldUpdateShape } = fieldCreate.shape;

const ticketCreate = z.object({
  subject: z.string().trim().min(3).max(200), description: z.string().trim().min(1).max(20000),
  priorityId: uuid.optional(), categoryId: uuid.nullish(), departmentId: uuid.nullish(),
  fieldValues: z.record(z.unknown()).default({}), requesterId: uuid.optional(),
});
const ticketPatch = z.object({
  subject: z.string().trim().min(3).max(200).optional(), statusId: uuid.optional(), priorityId: uuid.optional(),
  categoryId: uuid.nullable().optional(), departmentId: uuid.nullable().optional(),
});
const messageBody = z.object({ body: z.string().trim().min(1).max(20000), internal: z.boolean().default(false) });
const listQuery = page.extend({
  status: uuid.optional(), statusKind: z.enum(STATUS_KINDS).optional(), priority: uuid.optional(), category: uuid.optional(),
  department: uuid.optional(), level: uuid.optional(), sla: z.enum(['breached', 'at_risk']).optional(), assignee: z.string().optional(), unassigned: z.enum(['true', 'false']).optional(), q: z.string().max(100).optional(),
  risk: z.enum(['high', 'medium', 'low']).optional(),
});

// Cheap content sniffing so a renamed executable cannot ride in under an allowed extension.
function contentMatches(ext: string, d: Buffer): boolean {
  const starts = (...sig: number[]) => sig.every((b, i) => d[i] === b);
  switch (ext) {
    case 'png': return starts(0x89, 0x50, 0x4e, 0x47);
    case 'jpg': case 'jpeg': return starts(0xff, 0xd8, 0xff);
    case 'gif': return starts(0x47, 0x49, 0x46, 0x38);
    case 'webp': return d.subarray(0, 4).toString() === 'RIFF' && d.subarray(8, 12).toString() === 'WEBP';
    case 'pdf': return d.subarray(0, 5).toString() === '%PDF-';
    case 'docx': case 'xlsx': case 'pptx': return starts(0x50, 0x4b, 0x03, 0x04);
    default: return !d.subarray(0, 4096).includes(0); // txt/csv/log: no NUL bytes
  }
}
function cleanFilename(raw: string): { name: string; ext: string } | null {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const name = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim().slice(-120);
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return name && (ATTACHMENT_EXTENSIONS as readonly string[]).includes(ext) ? { name, ext } : null;
}

export async function ticketRoutes(app: FastifyInstance, deps: Deps) {
  type Req = FastifyRequest;
  const R = (req: Req): TenantScopedRepos => repos(deps, req);
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;
  const has = (req: Req, perm: string) => principal(req).permissions.has(perm);
  const emit = (req: Req, event: 'ticket.created' | 'ticket.updated' | 'ticket.assigned' | 'ticket.message' | 'ticket.resolved', data: object) =>
    emitEvent(deps.store, tenantId(req), event, { ...data, actorId: principal(req).userId } as never);

  // ================= configuration (statuses, priorities, categories, fields) =================
  const cfgGuard = requirePermission('ticketconfig.manage');

  /** Everything a client needs to render the ticket form and filters. Inactive rows only for config managers. */
  app.get('/tickets/config', async (req) => {
    const p = principal(req);
    if (!['tickets.create', 'tickets.view_own', 'tickets.view_all', 'ticketconfig.manage'].some((c) => p.permissions.has(c))) throw forbidden();
    const all = has(req, 'ticketconfig.manage') && (req.query as { all?: string }).all === 'true';
    const c = R(req).ticketConfig;
    const [statuses, priorities, categories, fields, departments, levels] = await Promise.all([c.statuses.list(), c.priorities.list(), c.categories.list(), c.fields.list(), R(req).departments.list(), R(req).hierarchy.list()]);
    return ok({
      levels: levels.map((l) => ({ id: l.id, name: l.name, position: l.position, escalatesToId: l.escalatesToId })),
      statuses, priorities, categories: all ? categories : categories.filter((x) => x.active), fields: all ? fields : fields.filter((x) => x.active),
      // minimal department info so customers can pick one without holding departments.view
      departments: departments.filter((d) => d.status === 'active').map((d) => ({ id: d.id, name: d.name, code: d.code })),
    });
  });

  async function checkCategoryRefs(req: Req, b: { parentId?: string | null; departmentId?: string | null }, selfId: string | null, all: CategoryRecord[]) {
    if (b.parentId) {
      if (b.parentId === selfId) throw badRequest('A category cannot be its own parent');
      if (!all.some((c) => c.id === b.parentId)) throw badRequest('Unknown parent category');
      if (selfId && categoryChain(b.parentId, all).includes(selfId)) throw badRequest('Category tree would form a loop');
    }
    if (b.departmentId && !(await R(req).departments.get(b.departmentId))) throw badRequest('Unknown department');
  }
  async function checkFieldRefs(req: Req, b: { type?: string; options?: string[]; categoryId?: string | null; departmentId?: string | null }, all: CategoryRecord[]) {
    if (b.type && ['dropdown', 'multiselect', 'radio'].includes(b.type) && !b.options?.length) throw badRequest('Choice fields need at least one option');
    if (b.categoryId && !all.some((c) => c.id === b.categoryId)) throw badRequest('Unknown category');
    if (b.departmentId && !(await R(req).departments.get(b.departmentId))) throw badRequest('Unknown department');
  }

  for (const table of ['statuses', 'priorities'] as const) {
    const schema = table === 'statuses' ? statusCreate : priorityCreate;
    const column = table === 'statuses' ? 'statusId' : 'priorityId';
    const entity = table === 'statuses' ? 'TicketStatus' : 'TicketPriority';
    const base = `/admin/ticket-${table}`;
    app.post(base, { preHandler: cfgGuard }, async (req, reply) => {
      const b = parse(schema, req.body);
      const repo = R(req).ticketConfig[table] as never as { list(): Promise<{ name: string; position: number }[]>; create(d: object): Promise<{ id: string }> };
      const existing = await repo.list();
      if (existing.some((r) => r.name.toLowerCase() === b.name.toLowerCase())) throw conflict(`${entity} name already exists`);
      const rec = await repo.create({ id: newId(), ...b, isDefault: existing.length === 0 ? true : !!b.isDefault, position: b.position ?? existing.length + 1 });
      if (b.isDefault) await R(req).ticketConfig.setDefault(table, rec.id);
      await audit(deps, req, { action: `${entity}.create`, entity, entityId: rec.id, after: b });
      return reply.status(201).send(ok(await (R(req).ticketConfig[table] as never as { get(i: string): Promise<unknown> }).get(rec.id)));
    });
    app.patch(`${base}/:id`, { preHandler: cfgGuard }, async (req) => {
      const b = parse(schema.partial(), req.body);
      const repo = R(req).ticketConfig[table] as never as { get(i: string): Promise<{ name: string } | null>; list(): Promise<{ id: string; name: string }[]>; update(i: string, d: object): Promise<unknown> };
      const before = await repo.get(id(req));
      if (!before) throw notFound(`${entity} not found`);
      if (b.name && (await repo.list()).some((r) => r.id !== id(req) && r.name.toLowerCase() === b.name!.toLowerCase())) throw conflict(`${entity} name already exists`);
      const { isDefault, ...rest } = b;
      if (isDefault === false && (before as { isDefault?: boolean }).isDefault) throw badRequest('Make another row the default instead of unsetting this one');
      await repo.update(id(req), rest);
      if (isDefault) await R(req).ticketConfig.setDefault(table, id(req));
      await audit(deps, req, { action: `${entity}.update`, entity, entityId: id(req), before, after: b });
      return ok(await repo.get(id(req)));
    });
    app.delete(`${base}/:id`, { preHandler: cfgGuard }, async (req) => {
      const repo = R(req).ticketConfig[table] as never as { get(i: string): Promise<{ isDefault: boolean } | null>; delete(i: string): Promise<boolean> };
      const before = await repo.get(id(req));
      if (!before) throw notFound(`${entity} not found`);
      if (before.isDefault) throw conflict('Choose another default before deleting this one');
      if ((await R(req).ticketConfig.countTicketsUsing(column, id(req))) > 0) throw conflict('Tickets use this value; move them first');
      await repo.delete(id(req));
      await audit(deps, req, { action: `${entity}.delete`, entity, entityId: id(req), before });
      return ok({ deleted: true });
    });
  }

  app.post('/admin/ticket-categories', { preHandler: cfgGuard }, async (req, reply) => {
    const b = parse(categoryCreate, req.body);
    const all = await R(req).ticketConfig.categories.list();
    await checkCategoryRefs(req, b, null, all);
    const rec = await R(req).ticketConfig.categories.create({ id: newId(), ...b, position: b.position ?? all.length + 1 });
    await audit(deps, req, { action: 'TicketCategory.create', entity: 'TicketCategory', entityId: rec.id, after: b });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/ticket-categories/:id', { preHandler: cfgGuard }, async (req) => {
    const b = parse(categoryCreate.partial(), req.body);
    const all = await R(req).ticketConfig.categories.list();
    const before = all.find((c) => c.id === id(req));
    if (!before) throw notFound('Category not found');
    await checkCategoryRefs(req, b, before.id, all);
    const rec = await R(req).ticketConfig.categories.update(before.id, b);
    await audit(deps, req, { action: 'TicketCategory.update', entity: 'TicketCategory', entityId: before.id, before, after: b });
    return ok(rec);
  });
  app.delete('/admin/ticket-categories/:id', { preHandler: cfgGuard }, async (req) => {
    const all = await R(req).ticketConfig.categories.list();
    const before = all.find((c) => c.id === id(req));
    if (!before) throw notFound('Category not found');
    if (all.some((c) => c.parentId === before.id)) throw conflict('Category has subcategories');
    if ((await R(req).ticketConfig.countTicketsUsing('categoryId', before.id)) > 0) throw conflict('Tickets use this category; deactivate it instead');
    if ((await R(req).ticketConfig.fields.list()).some((f) => f.categoryId === before.id)) throw conflict('Form fields are attached to this category');
    await R(req).ticketConfig.categories.delete(before.id);
    await audit(deps, req, { action: 'TicketCategory.delete', entity: 'TicketCategory', entityId: before.id, before });
    return ok({ deleted: true });
  });

  app.post('/admin/ticket-fields', { preHandler: cfgGuard }, async (req, reply) => {
    const b = parse(fieldCreate, req.body);
    if ((await R(req).ticketConfig.fields.list()).some((f) => f.key === b.key)) throw conflict('Field key already exists');
    await checkFieldRefs(req, b, await R(req).ticketConfig.categories.list());
    const rec = await R(req).ticketConfig.fields.create({ id: newId(), ...b, options: b.options ?? [] });
    await audit(deps, req, { action: 'TicketField.create', entity: 'TicketField', entityId: rec.id, after: b });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/ticket-fields/:id', { preHandler: cfgGuard }, async (req) => {
    const b = parse(z.object(fieldUpdateShape).partial(), req.body);
    const before = await R(req).ticketConfig.fields.get(id(req));
    if (!before) throw notFound('Field not found');
    await checkFieldRefs(req, { type: before.type, options: b.options ?? before.options, categoryId: b.categoryId, departmentId: b.departmentId }, await R(req).ticketConfig.categories.list());
    const rec = await R(req).ticketConfig.fields.update(before.id, b);
    await audit(deps, req, { action: 'TicketField.update', entity: 'TicketField', entityId: before.id, before, after: b });
    return ok(rec);
  });
  // Fields are deactivated, not deleted outright, so stored values on old tickets keep their label.
  app.delete('/admin/ticket-fields/:id', { preHandler: cfgGuard }, async (req) => {
    const before = await R(req).ticketConfig.fields.get(id(req));
    if (!before) throw notFound('Field not found');
    await R(req).ticketConfig.fields.update(before.id, { active: false });
    await audit(deps, req, { action: 'TicketField.deactivate', entity: 'TicketField', entityId: before.id, before });
    return ok({ deactivated: true });
  });

  // ================= tickets =================
  /** Loads a ticket the caller may see. Customers (view_own only) get 404 for anything but their own. */
  async function loadTicket(req: Req, ticketId: string): Promise<TicketRecord> {
    const t = await R(req).tickets.get(ticketId);
    const p = principal(req);
    const seesAll = p.permissions.has('tickets.view_all');
    const own = p.permissions.has('tickets.view_own') && !!p.userId && t?.requesterId === p.userId;
    if (!t || !(seesAll || own)) throw notFound('Ticket not found');
    return t;
  }
  const isRequester = (req: Req, t: TicketRecord) => !!principal(req).userId && t.requesterId === principal(req).userId;

  async function system(req: Req, ticketId: string, body: string) {
    await R(req).tickets.addMessage({ id: newId(), ticketId, authorId: principal(req).userId, kind: 'system', body });
  }

  app.get('/tickets', async (req) => {
    const p = principal(req);
    const all = p.permissions.has('tickets.view_all');
    if (!all && !(p.permissions.has('tickets.view_own') && p.userId)) throw forbidden('Missing permission: tickets.view_all');
    const q = parse(listQuery, req.query);
    const assignee = q.assignee === 'me' ? p.userId ?? undefined : q.assignee;
    const r = await R(req).tickets.list({
      requesterId: all ? undefined : p.userId!, statusId: q.status, statusKind: q.statusKind, priorityId: q.priority, categoryId: q.category,
      departmentId: q.department, levelId: all ? q.level : undefined, slaState: all ? q.sla : undefined, assigneeId: all ? assignee : undefined, unassigned: all && q.unassigned === 'true', search: q.q, limit: q.limit, offset: q.offset,
      risk: all ? q.risk : undefined,
    });
    // AI risk badges for staff who may see them
    const risk = all && p.permissions.has('ai.use') ? await R(req).ai.riskScores(r.items.map((x) => x.id)) : undefined;
    // who each ticket is assigned to, so the queue can show names rather than just "assigned"
    const people = all ? await R(req).users.names(r.items.map((x) => x.assigneeId).filter((x): x is string => !!x)) : undefined;
    return ok(r.items, { total: r.total, ...(risk ? { risk } : {}), ...(people ? { people } : {}) });
  });

  /** Fire-and-forget: never delays or fails the request that triggered it. */
  function autoAnalyze(req: Req, ticketId: string) {
    const tid = tenantId(req);
    void (async () => {
      const cfg = await deps.store.forTenant(tid).ai.getConfig();
      if (cfg?.enabled && cfg.autoAnalyze) await deps.ai.analyzeTicket(tid, ticketId);
    })().catch(() => undefined);
  }

  app.post('/tickets', { preHandler: requirePermission('tickets.create') }, async (req, reply) => {
    const b = parse(ticketCreate, req.body);
    const p = principal(req);
    const cfg = R(req).ticketConfig;
    const [statuses, priorities, categories, fields] = await Promise.all([cfg.statuses.list(), cfg.priorities.list(), cfg.categories.list(), cfg.fields.list()]);

    // Staff and integrations may file on behalf of a customer; everyone else files as themselves.
    let requesterId = p.userId;
    if (b.requesterId && b.requesterId !== p.userId) {
      if (!has(req, 'tickets.view_all')) throw forbidden('You can only create tickets for yourself');
      const u = await R(req).users.get(b.requesterId);
      if (!u || u.status !== 'active') throw badRequest('Requester not found in this organization');
      requesterId = u.id;
    }
    if (!requesterId) throw badRequest('requesterId is required');

    const status = statuses.find((s) => s.isDefault);
    const priority = b.priorityId ? priorities.find((x) => x.id === b.priorityId) : priorities.find((x) => x.isDefault);
    if (!status || !priorities.length) throw conflict('Ticket workflow is not configured: an administrator must add a default status and priorities');
    if (!priority) throw badRequest(b.priorityId ? 'Unknown priority' : 'No default priority configured');

    const category = b.categoryId ? categories.find((c) => c.id === b.categoryId && c.active) : undefined;
    if (b.categoryId && !category) throw badRequest('Unknown or inactive category');
    let departmentId = b.departmentId ?? null;
    if (departmentId) {
      const d = await R(req).departments.get(departmentId);
      if (!d || d.status !== 'active') throw badRequest('Unknown or inactive department');
    }
    if (category?.departmentId) {
      if (departmentId && departmentId !== category.departmentId) throw badRequest('Category belongs to a different department');
      departmentId = category.departmentId;
    }

    const applicable = applicableFields(fields, category?.id, departmentId, categories);
    const fieldValues = await validateFieldValues(applicable, b.fieldValues, {
      userExists: async (uid) => !!(await R(req).users.get(uid)),
      departmentExists: async (did) => !!(await R(req).departments.get(did)),
    });

    // Routing rules may change department/priority/level and pick an assignee; then the SLA is computed from the final values.
    const routed = await routeNewTicket(deps.store, tenantId(req), { subject: b.subject, description: b.description, priorityId: priority.id, departmentId, categoryId: category?.id ?? null, fieldValues });
    const createdAt = new Date();
    const sla = await slaFor(deps.store, tenantId(req), { priorityId: routed.priorityId, departmentId: routed.departmentId, categoryId: category?.id ?? null }, createdAt);
    const t = await R(req).tickets.create({
      id: newId(), subject: b.subject, description: b.description, statusId: status.id, priorityId: routed.priorityId, categoryId: category?.id ?? null,
      departmentId: routed.departmentId, requesterId, fieldValues, createdAt, assigneeId: routed.assigneeId, levelId: routed.levelId, levelEnteredAt: routed.levelId ? createdAt : null, ...sla,
    });
    await audit(deps, req, { action: 'ticket.create', entity: 'Ticket', entityId: t.id, after: { number: t.number, subject: t.subject, requesterId, routedBy: routed.ruleName, slaPolicyId: sla.slaPolicyId } });
    await emit(req, 'ticket.created', { id: t.id, number: t.number, subject: t.subject, requesterId });
    autoAnalyze(req, t.id);
    return reply.status(201).send(ok(t));
  });

  app.get('/tickets/:id', async (req) => {
    const t = await loadTicket(req, id(req));
    const seeInternal = has(req, 'tickets.note');
    const [messages, attachments, escalations] = await Promise.all([R(req).tickets.listMessages(t.id, seeInternal), R(req).tickets.listAttachments(t.id), has(req, 'tickets.view_all') ? R(req).tickets.listEscalations(t.id) : Promise.resolve([])]);
    const visible = new Set(messages.map((m) => m.id));
    // names of everyone involved (requester, assignee, authors, escalation actors), so every viewer sees real names
    const people = await R(req).users.names([t.requesterId, t.assigneeId ?? '', ...messages.map((m) => m.authorId ?? ''), ...escalations.map((e) => e.actorId ?? '')]);
    return ok({
      ticket: t, messages, escalations, people, rating: isRequester(req, t) || has(req, 'tickets.view_all') ? await R(req).ratings.get(t.id) : null,
      // attachments tied to a message the caller cannot see (internal notes) are hidden too
      attachments: attachments.filter((a) => !a.messageId || visible.has(a.messageId)).map(({ storageKey: _s, ...a }) => a),
    });
  });

  app.patch('/tickets/:id', { preHandler: requirePermission('tickets.edit', 'tickets.view_all') }, async (req) => {
    const b = parse(ticketPatch, req.body);
    const t = await loadTicket(req, id(req));
    const cfg = R(req).ticketConfig;
    const [statuses, priorities, categories] = await Promise.all([cfg.statuses.list(), cfg.priorities.list(), cfg.categories.list()]);
    const patch: Parameters<TenantScopedRepos['tickets']['update']>[1] = {};
    const notes: string[] = [];

    if (b.subject !== undefined) patch.subject = b.subject;
    if (b.statusId && b.statusId !== t.statusId) {
      const to = statuses.find((s) => s.id === b.statusId);
      if (!to) throw badRequest('Unknown status');
      const from = statuses.find((s) => s.id === t.statusId);
      if ((from?.kind === 'resolved' || from?.kind === 'closed') && (to.kind === 'open' || to.kind === 'waiting')) patch.reopenCount = t.reopenCount + 1;
      patch.statusId = to.id;
      const now = new Date();
      if (to.kind === 'resolved') { patch.resolvedAt = t.resolvedAt ?? now; patch.closedAt = null; }
      else if (to.kind === 'closed') { patch.resolvedAt = t.resolvedAt ?? now; patch.closedAt = now; }
      else { patch.resolvedAt = null; patch.closedAt = null; }
      notes.push(`Status changed from ${from?.name ?? '?'} to ${to.name}`);
    }
    if (b.priorityId && b.priorityId !== t.priorityId) {
      const to = priorities.find((x) => x.id === b.priorityId);
      if (!to) throw badRequest('Unknown priority');
      patch.priorityId = to.id;
      notes.push(`Priority changed from ${priorities.find((x) => x.id === t.priorityId)?.name ?? '?'} to ${to.name}`);
    }
    if (b.categoryId !== undefined && b.categoryId !== t.categoryId) {
      if (b.categoryId && !categories.find((c) => c.id === b.categoryId)) throw badRequest('Unknown category');
      patch.categoryId = b.categoryId;
      notes.push('Category changed');
    }
    if (b.departmentId !== undefined && b.departmentId !== t.departmentId) {
      if (b.departmentId && !(await R(req).departments.get(b.departmentId))) throw badRequest('Unknown department');
      patch.departmentId = b.departmentId;
      notes.push('Department changed');
    }
    if (Object.keys(patch).length === 0) return ok(t);
    const now = new Date();
    if (patch.resolvedAt && !t.resolvedAt && t.resolutionDueAt && now > t.resolutionDueAt && !t.resolutionBreachedAt) patch.resolutionBreachedAt = now;
    if (patch.priorityId || patch.categoryId !== undefined || patch.departmentId !== undefined) {
      const times: TicketPatch = await recomputeSla(deps.store, tenantId(req), { ...t, ...patch } as TicketRecord, now);
      Object.assign(patch, times);
    }
    const updated = await R(req).tickets.update(t.id, patch);
    for (const n of notes) await system(req, t.id, n);
    await audit(deps, req, { action: 'ticket.update', entity: 'Ticket', entityId: t.id, before: { statusId: t.statusId, priorityId: t.priorityId, categoryId: t.categoryId, departmentId: t.departmentId }, after: patch });
    await emit(req, 'ticket.updated', { id: t.id, number: t.number, changes: notes });
    if (patch.resolvedAt && !t.resolvedAt) await emit(req, 'ticket.resolved', { id: t.id, number: t.number });
    return ok(updated);
  });

  app.put('/tickets/:id/assignee', { preHandler: requirePermission('tickets.assign', 'tickets.view_all') }, async (req) => {
    const { assigneeId } = parse(z.object({ assigneeId: uuid.nullable() }), req.body);
    const t = await loadTicket(req, id(req));
    let label = 'Unassigned';
    if (assigneeId) {
      // Only active staff who can actually work tickets may be assigned.
      const u = await deps.store.platform.auth.getUser(assigneeId);
      if (!u || u.tenantId !== tenantId(req) || u.status !== 'active' || !permissionsFor(u, u.roles).has('tickets.view_all')) throw badRequest('Assignee must be an active agent of this organization');
      label = `Assigned to ${u.name}`;
    }
    const updated = await R(req).tickets.update(t.id, { assigneeId });
    await system(req, t.id, label);
    await audit(deps, req, { action: 'ticket.assign', entity: 'Ticket', entityId: t.id, before: { assigneeId: t.assigneeId }, after: { assigneeId } });
    await emit(req, 'ticket.assigned', { id: t.id, number: t.number, assigneeId });
    return ok(updated);
  });

  app.post('/tickets/:id/messages', async (req, reply) => {
    const b = parse(messageBody, req.body);
    const t = await loadTicket(req, id(req));
    const requester = isRequester(req, t);
    if (b.internal) {
      if (!has(req, 'tickets.note')) throw forbidden('Missing permission: tickets.note');
    } else if (!requester && !has(req, 'tickets.reply')) {
      throw forbidden('Missing permission: tickets.reply');
    }

    const statuses = await R(req).ticketConfig.statuses.list();
    const current = statuses.find((s) => s.id === t.statusId);
    const patch: Parameters<TenantScopedRepos['tickets']['update']>[1] = {};
    if (!b.internal) {
      if (current?.kind === 'closed') throw conflict('This ticket is closed');
      if (requester) {
        // A customer replying to a resolved ticket reopens it.
        if (current?.kind === 'resolved') {
          const open = statuses.find((s) => s.isDefault && s.kind === 'open') ?? statuses.find((s) => s.kind === 'open');
          if (open) { patch.statusId = open.id; patch.resolvedAt = null; patch.reopenCount = t.reopenCount + 1; }
        }
      } else if (!t.firstResponseAt) {
        const now = new Date();
        patch.firstResponseAt = now;
        if (t.firstResponseDueAt && now > t.firstResponseDueAt && !t.firstResponseBreachedAt) patch.firstResponseBreachedAt = now;
      }
    }
    const msg = await R(req).tickets.addMessage({ id: newId(), ticketId: t.id, authorId: principal(req).userId, kind: b.internal ? 'internal' : 'public', body: b.body });
    if (Object.keys(patch).length) await R(req).tickets.update(t.id, patch);
    if (patch.statusId) await system(req, t.id, 'Ticket reopened by customer reply');
    await audit(deps, req, { action: b.internal ? 'ticket.note' : 'ticket.reply', entity: 'Ticket', entityId: t.id, after: { messageId: msg.id } });
    if (!b.internal) await emit(req, 'ticket.message', { id: t.id, number: t.number, messageId: msg.id, fromRequester: requester });
    if (requester && !b.internal) autoAnalyze(req, t.id);
    return reply.status(201).send(ok(msg));
  });

  app.post('/tickets/:id/escalate', { preHandler: requirePermission('tickets.escalate', 'tickets.view_all') }, async (req) => {
    const { reason } = parse(z.object({ reason: z.string().trim().max(300).default('manual escalation') }), req.body ?? {});
    const t = await loadTicket(req, id(req));
    const updated = await escalateTicket(deps.store, tenantId(req), t, { auto: false, reason: reason || 'manual escalation', actorId: principal(req).userId });
    return ok(updated);
  });

  // ---- attachments: raw body upload, e.g. POST /tickets/:id/attachments?filename=report.pdf (Content-Type: application/octet-stream)
  app.post('/tickets/:id/attachments', { bodyLimit: ATTACHMENT_MAX_BYTES }, async (req, reply) => {
    const t = await loadTicket(req, id(req));
    if (!isRequester(req, t) && !has(req, 'tickets.reply') && !has(req, 'tickets.note')) throw forbidden('You cannot attach files to this ticket');
    const q = parse(z.object({ filename: z.string().min(1).max(300), messageId: uuid.optional() }), req.query);
    const file = cleanFilename(q.filename);
    if (!file) throw badRequest(`File type not allowed. Allowed: ${ATTACHMENT_EXTENSIONS.join(', ')}`);
    const data = req.body;
    if (!Buffer.isBuffer(data) || data.length === 0) throw badRequest('Send the file as the request body with Content-Type: application/octet-stream');
    if (data.length > ATTACHMENT_MAX_BYTES) throw badRequest('File too large');
    if (!contentMatches(file.ext, data)) throw badRequest('File content does not match its extension');
    if ((await R(req).tickets.listAttachments(t.id)).length >= 20) throw conflict('Attachment limit reached for this ticket');
    if (q.messageId) {
      const msgs = await R(req).tickets.listMessages(t.id, has(req, 'tickets.note'));
      if (!msgs.some((m) => m.id === q.messageId)) throw badRequest('Unknown message');
    }
    const storageKey = `${tenantId(req)}/${t.id}/${randomUUID()}`;
    await deps.storage.put(storageKey, data);
    const rec = await R(req).tickets.addAttachment({ id: newId(), ticketId: t.id, messageId: q.messageId ?? null, filename: file.name, mime: 'application/octet-stream', size: data.length, storageKey, uploadedBy: principal(req).userId });
    await audit(deps, req, { action: 'ticket.attach', entity: 'Ticket', entityId: t.id, after: { attachmentId: rec.id, filename: rec.filename, size: rec.size } });
    const { storageKey: _s, ...pub } = rec;
    return reply.status(201).send(ok(pub));
  });

  app.get('/tickets/:id/attachments/:attId', async (req, reply) => {
    const t = await loadTicket(req, id(req));
    const att = await R(req).tickets.getAttachment(t.id, (req.params as { attId: string }).attId);
    if (!att) throw notFound('Attachment not found');
    if (att.messageId) {
      const visible = await R(req).tickets.listMessages(t.id, has(req, 'tickets.note'));
      if (!visible.some((m) => m.id === att.messageId)) throw notFound('Attachment not found');
    }
    const data = await deps.storage.get(att.storageKey);
    if (!data) throw notFound('Attachment not found');
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${att.filename.replace(/"/g, '')}"`)
      .header('cache-control', 'private, no-store')
      .send(data);
  });
}
