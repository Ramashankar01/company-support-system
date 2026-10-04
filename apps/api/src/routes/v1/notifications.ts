import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  NOTIFICATION_AUDIENCES, NOTIFICATION_CHANNELS, NOTIFICATION_CONDITIONS, NOTIFICATION_EVENTS, NOTIFICATION_EVENT_IDS, TEMPLATE_VARIABLES,
  type NotificationChannel,
} from '@cs/shared';
import { DEFAULT_TEMPLATES, badRequest, conflict, forbidden, newId, notFound, renderTemplate, unknownVariables } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, type Deps } from '../../context';

const event = z.enum(NOTIFICATION_EVENT_IDS as [string, ...string[]]);
const tplFields = { name: z.string().trim().min(1).max(80), event, title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(1000), active: z.boolean().optional(), position: z.number().int().min(0).max(1000).optional() };
const ruleFields = {
  event, audience: z.enum(NOTIFICATION_AUDIENCES), audienceId: z.string().uuid().nullish(), condition: z.enum(NOTIFICATION_CONDITIONS).default('any'),
  channel: z.string().default('in_app'), templateId: z.string().uuid().nullish(), active: z.boolean().optional(), position: z.number().int().min(0).max(1000).optional(),
};
const listQuery = z.object({ unread: z.enum(['true', 'false']).optional(), limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).default(0) });

const SAMPLE: Record<string, string> = {
  'customer.name': 'Alex Customer', 'ticket.id': '1042', 'ticket.number': '1042', 'ticket.subject': 'Payment deducted but order failed', 'ticket.priority': 'High', 'ticket.status': 'Open',
  'ticket.department': 'Billing', 'department.name': 'Billing', 'agent.name': 'Sam Agent', 'actor.name': 'Sam Agent', 'event.from': 'L1 Support', 'event.to': 'L2 Technical',
  'event.reason': 'unresolved for 60 min', 'event.kind': 'first response', 'event.due_at': '2026-10-14T10:00:00Z', 'event.risk_score': '83',
};

export async function notificationRoutes(app: FastifyInstance, deps: Deps) {
  const R = (req: FastifyRequest) => repos(deps, req).notifications;
  const me = (req: FastifyRequest): string => {
    const uid = principal(req).userId;
    if (!uid) throw forbidden('Notifications belong to signed-in users, not API keys');
    return uid;
  };
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;

  // ================= my notifications (own only, whatever the role) =================
  app.get('/notifications', async (req) => {
    const q = parse(listQuery, req.query);
    const uid = me(req);
    const [page, unread] = await Promise.all([R(req).inbox.list(uid, { unreadOnly: q.unread === 'true', limit: q.limit, offset: q.offset }), R(req).inbox.unreadCount(uid)]);
    return ok(page.items, { total: page.total, unread });
  });
  app.get('/notifications/unread-count', async (req) => ok({ count: await R(req).inbox.unreadCount(me(req)) }));
  app.post('/notifications/read-all', async (req) => ok({ marked: await R(req).inbox.markAllRead(me(req)) }));
  app.post('/notifications/:id/read', async (req) => {
    if (!(await R(req).inbox.markRead(me(req), id(req)))) throw notFound('Notification not found or already read');
    return ok({ read: true });
  });

  // ================= configuration =================
  const manage = requirePermission('notifications.manage');

  app.get('/admin/notifications/config', { preHandler: manage }, async () => ok({
    events: NOTIFICATION_EVENTS, audiences: NOTIFICATION_AUDIENCES, conditions: NOTIFICATION_CONDITIONS, channels: NOTIFICATION_CHANNELS, variables: TEMPLATE_VARIABLES,
    defaults: DEFAULT_TEMPLATES,
  }));

  app.post('/admin/notifications/preview', { preHandler: manage }, async (req) => {
    const b = parse(z.object({ title: z.string().max(200), body: z.string().max(1000) }), req.body);
    return ok({ title: renderTemplate(b.title, SAMPLE), body: renderTemplate(b.body, SAMPLE), unknown: unknownVariables(`${b.title} ${b.body}`) });
  });

  // ---- templates
  const checkVars = (t: { title?: string; body?: string }) => {
    const bad = unknownVariables(`${t.title ?? ''} ${t.body ?? ''}`);
    if (bad.length) throw badRequest(`Unknown template variable(s): ${bad.map((v) => `{{${v}}}`).join(', ')}`);
  };
  app.get('/admin/notification-templates', { preHandler: manage }, async (req) => ok(await R(req).templates.list()));
  app.post('/admin/notification-templates', { preHandler: manage }, async (req, reply) => {
    const b = parse(z.object(tplFields), req.body);
    checkVars(b);
    const rec = await R(req).templates.create({ id: newId(), ...b, channel: 'in_app' });
    await audit(deps, req, { action: 'notification_template.create', entity: 'NotificationTemplate', entityId: rec.id, after: { name: b.name, event: b.event } });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/notification-templates/:id', { preHandler: manage }, async (req) => {
    const b = parse(z.object(tplFields).partial(), req.body);
    const before = await R(req).templates.get(id(req));
    if (!before) throw notFound('Template not found');
    checkVars({ title: b.title ?? before.title, body: b.body ?? before.body });
    if (b.event && b.event !== before.event && (await R(req).rules.list()).some((r) => r.templateId === before.id)) throw conflict('Rules use this template; change their event first');
    const rec = await R(req).templates.update(before.id, b);
    await audit(deps, req, { action: 'notification_template.update', entity: 'NotificationTemplate', entityId: before.id, before, after: b });
    return ok(rec);
  });
  app.delete('/admin/notification-templates/:id', { preHandler: manage }, async (req) => {
    const before = await R(req).templates.get(id(req));
    if (!before) throw notFound('Template not found');
    if ((await R(req).rules.list()).some((r) => r.templateId === before.id)) throw conflict('Rules use this template; delete or change them first');
    await R(req).templates.delete(before.id);
    await audit(deps, req, { action: 'notification_template.delete', entity: 'NotificationTemplate', entityId: before.id, before });
    return ok({ deleted: true });
  });

  // ---- rules
  /** A rule must point at things that exist in THIS tenant, on a channel that can actually deliver. */
  async function checkRule(req: FastifyRequest, b: { event: string; audience: string; audienceId?: string | null; condition?: string; channel?: string; templateId?: string | null }) {
    const ch = NOTIFICATION_CHANNELS[(b.channel ?? 'in_app') as NotificationChannel];
    if (!ch) throw badRequest(`Unknown channel "${b.channel}"`);
    if (!ch.available) throw badRequest(`${ch.label} cannot be used yet: ${ch.reason}`);
    if (b.audience === 'role') {
      if (!b.audienceId) throw badRequest('Choose which role to notify');
      if (!(await repos(deps, req).roles.get(b.audienceId))) throw badRequest('Unknown role');
    } else if (b.audienceId) throw badRequest('audienceId is only used with the role audience');
    if (b.condition && b.condition !== 'any' && b.event !== 'ticket.message') throw badRequest('Conditions apply only to message events');
    if (b.templateId) {
      const t = await R(req).templates.get(b.templateId);
      if (!t) throw badRequest('Unknown template');
      if (t.event !== b.event) throw badRequest('The template belongs to a different event');
    }
  }
  app.get('/admin/notification-rules', { preHandler: manage }, async (req) => ok(await R(req).rules.list()));
  app.post('/admin/notification-rules', { preHandler: manage }, async (req, reply) => {
    const b = parse(z.object(ruleFields), req.body);
    await checkRule(req, b);
    const all = await R(req).rules.list();
    const rec = await R(req).rules.create({ id: newId(), ...b, position: b.position ?? all.length + 1 });
    await audit(deps, req, { action: 'notification_rule.create', entity: 'NotificationRule', entityId: rec.id, after: b });
    return reply.status(201).send(ok(rec));
  });
  app.patch('/admin/notification-rules/:id', { preHandler: manage }, async (req) => {
    const b = parse(z.object(ruleFields).partial(), req.body);
    const before = await R(req).rules.get(id(req));
    if (!before) throw notFound('Rule not found');
    await checkRule(req, { event: b.event ?? before.event, audience: b.audience ?? before.audience, audienceId: b.audienceId === undefined ? before.audienceId : b.audienceId,
      condition: b.condition ?? before.condition, channel: before.channel, templateId: b.templateId === undefined ? before.templateId : b.templateId });
    const rec = await R(req).rules.update(before.id, b);
    await audit(deps, req, { action: 'notification_rule.update', entity: 'NotificationRule', entityId: before.id, before, after: b });
    return ok(rec);
  });
  app.delete('/admin/notification-rules/:id', { preHandler: manage }, async (req) => {
    const before = await R(req).rules.get(id(req));
    if (!before) throw notFound('Rule not found');
    await R(req).rules.delete(before.id);
    await audit(deps, req, { action: 'notification_rule.delete', entity: 'NotificationRule', entityId: before.id, before });
    return ok({ deleted: true });
  });
}
