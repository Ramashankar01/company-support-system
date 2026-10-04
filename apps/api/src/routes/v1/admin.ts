import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSION_CODES, USER_STATUSES, WEBHOOK_EVENTS } from '@cs/shared';
import {
  assertWebhookUrl, badRequest, checkPasswordPolicy, conflict, emitEvent, encrypt, generateApiKey, hashPassword,
  newId, notFound, randomToken,
} from '@cs/core';
import { assertCanGrant, audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
const permCodes = z.array(z.enum(PERMISSION_CODES as [string, ...string[]])).max(100);
const email = z.string().email().max(254).transform((e) => e.trim().toLowerCase());
// a path inside this app: must not start with '//' (that would be another site)
const landing = z.string().max(200).regex(/^\/(?!\/)[A-Za-z0-9/_\-[\]]*$/, 'must be an app path like /agent');

const userCreate = z.object({ email, name: z.string().min(1).max(120), password: z.string().max(200), roleIds: z.array(z.string().uuid()).max(20).default([]) });
const userUpdate = z.object({ name: z.string().min(1).max(120).optional(), status: z.enum(USER_STATUSES).optional(), password: z.string().max(200).optional(), roleIds: z.array(z.string().uuid()).max(20).optional() });
const roleCreate = z.object({ name: z.string().min(1).max(60), description: z.string().max(500).nullish(), landingPath: landing.default('/'), permissions: permCodes });
const roleUpdate = z.object({ name: z.string().min(1).max(60).optional(), description: z.string().max(500).nullish(), landingPath: landing.optional(), permissions: permCodes.optional() });
const keyCreate = z.object({ name: z.string().min(1).max(80), permissions: permCodes, expiresInDays: z.number().int().min(1).max(3650).optional() });
const hookCreate = z.object({ url: z.string().url().max(500), events: z.array(z.enum([...WEBHOOK_EVENTS, '*'] as [string, ...string[]])).min(1) });
const hookUpdate = z.object({ url: z.string().url().max(500).optional(), events: z.array(z.enum([...WEBHOOK_EVENTS, '*'] as [string, ...string[]])).min(1).optional(), active: z.boolean().optional() });

const publicUser = (u: { id: string; email: string; name: string; status: string; createdAt: Date; roleIds?: string[] }) => ({
  id: u.id, email: u.email, name: u.name, status: u.status, createdAt: u.createdAt, ...(u.roleIds ? { roleIds: u.roleIds } : {}),
});
const publicKey = ({ keyHash: _h, ...k }: { keyHash: string; [k: string]: unknown }) => k;
const publicHook = ({ secretEnc: _s, ...h }: { secretEnc: string; [k: string]: unknown }) => h;

/** Tenant administration: users, roles, permissions catalog, API keys, webhooks, audit. All scoped to the caller's tenant. */
export async function adminRoutes(app: FastifyInstance, deps: Deps) {
  const R = (req: Parameters<typeof repos>[1]) => repos(deps, req);
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;

  /** Every role id must exist in THIS tenant, and the caller must hold all permissions those roles carry. */
  async function checkRoles(req: Parameters<typeof repos>[1], roleIds: string[]) {
    for (const rid of roleIds) {
      const role = await R(req).roles.get(rid);
      if (!role) throw badRequest(`Unknown role ${rid}`);
      assertCanGrant(req, role.permissions);
    }
  }

  // ---- permissions catalog (drives the role builder UI)
  app.get('/permissions', { preHandler: requirePermission('roles.view') }, async () => ok(await deps.store.platform.permissions.list()));

  // ---- users
  app.get('/admin/users', { preHandler: requirePermission('users.view') }, async (req) => {
    const r = await R(req).users.list(parse(page, req.query));
    return ok(r.items.map(publicUser), { total: r.total });
  });
  app.get('/admin/users/:id', { preHandler: requirePermission('users.view') }, async (req) => {
    const u = await R(req).users.get(id(req));
    if (!u) throw notFound('User not found');
    return ok(publicUser(u));
  });
  app.post('/admin/users', { preHandler: requirePermission('users.create') }, async (req, reply) => {
    const b = parse(userCreate, req.body);
    const pe = checkPasswordPolicy(b.password);
    if (pe) throw badRequest(pe);
    if (await R(req).users.findByEmail(b.email)) throw conflict('A user with this email already exists');
    await checkRoles(req, b.roleIds);
    const u = await R(req).users.create({ id: newId(), email: b.email, name: b.name, passwordHash: await hashPassword(b.password), roleIds: b.roleIds, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'user.create', entity: 'User', entityId: u.id, after: { email: u.email, roleIds: b.roleIds } });
    await emitEvent(deps.store, tenantId(req), 'user.created', { id: u.id, email: u.email, name: u.name });
    return reply.status(201).send(ok(publicUser(u)));
  });
  app.patch('/admin/users/:id', { preHandler: requirePermission('users.edit') }, async (req) => {
    const b = parse(userUpdate, req.body);
    const before = await R(req).users.get(id(req));
    if (!before) throw notFound('User not found');
    if (b.roleIds) { await checkRoles(req, b.roleIds); }
    // Users holding roles you cannot grant are out of reach for edits (prevents a limited admin from taking over a stronger one).
    if (b.status || b.password || b.roleIds) {
      for (const rid of before.roleIds) { const r = await R(req).roles.get(rid); if (r) assertCanGrant(req, r.permissions); }
    }
    let passwordHash: string | undefined;
    if (b.password) { const pe = checkPasswordPolicy(b.password); if (pe) throw badRequest(pe); passwordHash = await hashPassword(b.password); }
    if (b.status === 'disabled' && before.id === principal(req).userId) throw badRequest('You cannot disable your own account');
    const u = await R(req).users.update(before.id, { name: b.name, status: b.status, passwordHash, roleIds: b.roleIds, updatedBy: principal(req).userId });
    if (b.status === 'disabled' || passwordHash) await deps.store.platform.auth.revokeAllForUser(before.id);
    await audit(deps, req, { action: b.roleIds ? 'user.roles_change' : 'user.update', entity: 'User', entityId: before.id, before: { name: before.name, status: before.status, roleIds: before.roleIds }, after: { name: b.name, status: b.status, roleIds: b.roleIds, passwordChanged: !!passwordHash } });
    await emitEvent(deps.store, tenantId(req), 'user.updated', { id: before.id });
    return ok(u && publicUser(u));
  });
  app.delete('/admin/users/:id', { preHandler: requirePermission('users.delete') }, async (req) => {
    // Disable rather than hard-delete: preserves ticket/audit history integrity.
    const before = await R(req).users.get(id(req));
    if (!before) throw notFound('User not found');
    if (before.id === principal(req).userId) throw badRequest('You cannot disable your own account');
    for (const rid of before.roleIds) { const r = await R(req).roles.get(rid); if (r) assertCanGrant(req, r.permissions); }
    await R(req).users.update(before.id, { status: 'disabled', updatedBy: principal(req).userId });
    await deps.store.platform.auth.revokeAllForUser(before.id);
    await audit(deps, req, { action: 'user.delete', entity: 'User', entityId: before.id, before: { status: before.status }, after: { status: 'disabled' } });
    await emitEvent(deps.store, tenantId(req), 'user.deleted', { id: before.id });
    return ok({ disabled: true });
  });

  // ---- roles (database-driven; nothing predefined)
  app.get('/admin/roles', { preHandler: requirePermission('roles.view') }, async (req) => ok(await R(req).roles.list()));
  app.post('/admin/roles', { preHandler: requirePermission('roles.manage') }, async (req, reply) => {
    const b = parse(roleCreate, req.body);
    assertCanGrant(req, b.permissions);
    if ((await R(req).roles.list()).some((r) => r.name.toLowerCase() === b.name.toLowerCase())) throw conflict('Role name already exists');
    const role = await R(req).roles.create({ id: newId(), name: b.name, description: b.description, landingPath: b.landingPath, permissionCodes: b.permissions, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'role.create', entity: 'Role', entityId: role.id, after: role });
    await emitEvent(deps.store, tenantId(req), 'role.changed', { id: role.id, change: 'created' });
    return reply.status(201).send(ok(role));
  });
  app.patch('/admin/roles/:id', { preHandler: requirePermission('roles.manage') }, async (req) => {
    const b = parse(roleUpdate, req.body);
    const before = await R(req).roles.get(id(req));
    if (!before) throw notFound('Role not found');
    assertCanGrant(req, before.permissions); // cannot edit a role stronger than yourself
    if (b.permissions) assertCanGrant(req, b.permissions);
    const role = await R(req).roles.update(before.id, { name: b.name, description: b.description, landingPath: b.landingPath, permissionCodes: b.permissions, updatedBy: principal(req).userId });
    await audit(deps, req, { action: 'role.update', entity: 'Role', entityId: before.id, before, after: role });
    await emitEvent(deps.store, tenantId(req), 'role.changed', { id: before.id, change: 'updated' });
    return ok(role);
  });
  app.delete('/admin/roles/:id', { preHandler: requirePermission('roles.manage') }, async (req) => {
    const before = await R(req).roles.get(id(req));
    if (!before) throw notFound('Role not found');
    assertCanGrant(req, before.permissions);
    if ((await R(req).roles.countUsers(before.id)) > 0) throw conflict('Role is assigned to users; reassign them first');
    await R(req).roles.delete(before.id);
    await audit(deps, req, { action: 'role.delete', entity: 'Role', entityId: before.id, before });
    await emitEvent(deps.store, tenantId(req), 'role.changed', { id: before.id, change: 'deleted' });
    return ok({ deleted: true });
  });

  // ---- API keys: the raw key is returned exactly once
  app.get('/admin/api-keys', { preHandler: requirePermission('apikeys.manage') }, async (req) =>
    ok((await R(req).apiKeys.list()).map((k) => publicKey(k as never))));
  app.post('/admin/api-keys', { preHandler: requirePermission('apikeys.manage') }, async (req, reply) => {
    const b = parse(keyCreate, req.body);
    assertCanGrant(req, b.permissions);
    const k = generateApiKey();
    const rec = await R(req).apiKeys.create({
      id: newId(), name: b.name, prefix: k.prefix, keyHash: k.hash, permissions: b.permissions,
      expiresAt: b.expiresInDays ? new Date(Date.now() + b.expiresInDays * 86400_000) : null, createdBy: principal(req).userId,
    });
    await audit(deps, req, { action: 'apikey.create', entity: 'ApiKey', entityId: rec.id, after: { name: b.name, permissions: b.permissions } });
    return reply.status(201).send(ok({ ...publicKey(rec as never), key: k.raw }));
  });
  app.delete('/admin/api-keys/:id', { preHandler: requirePermission('apikeys.manage') }, async (req) => {
    if (!(await R(req).apiKeys.revoke(id(req)))) throw notFound('API key not found');
    await audit(deps, req, { action: 'apikey.revoke', entity: 'ApiKey', entityId: id(req) });
    return ok({ revoked: true });
  });

  // ---- webhooks: signing secret returned once at creation; stored encrypted
  app.get('/admin/webhooks', { preHandler: requirePermission('webhooks.manage') }, async (req) =>
    ok((await R(req).webhooks.list()).map((h) => publicHook(h as never))));
  app.post('/admin/webhooks', { preHandler: requirePermission('webhooks.manage') }, async (req, reply) => {
    const b = parse(hookCreate, req.body);
    assertWebhookUrl(b.url, deps.cfg);
    const secret = `whsec_${randomToken(24)}`;
    const rec = await R(req).webhooks.create({ id: newId(), url: b.url, secretEnc: encrypt(secret, deps.cfg.encryptionKey), events: b.events, createdBy: principal(req).userId });
    await audit(deps, req, { action: 'webhook.create', entity: 'Webhook', entityId: rec.id, after: { url: b.url, events: b.events } });
    return reply.status(201).send(ok({ ...publicHook(rec as never), secret }));
  });
  app.patch('/admin/webhooks/:id', { preHandler: requirePermission('webhooks.manage') }, async (req) => {
    const b = parse(hookUpdate, req.body);
    if (b.url) assertWebhookUrl(b.url, deps.cfg);
    const rec = await R(req).webhooks.update(id(req), b);
    if (!rec) throw notFound('Webhook not found');
    await audit(deps, req, { action: 'webhook.update', entity: 'Webhook', entityId: rec.id, after: b });
    return ok(publicHook(rec as never));
  });
  app.delete('/admin/webhooks/:id', { preHandler: requirePermission('webhooks.manage') }, async (req) => {
    if (!(await R(req).webhooks.delete(id(req)))) throw notFound('Webhook not found');
    await audit(deps, req, { action: 'webhook.delete', entity: 'Webhook', entityId: id(req) });
    return ok({ deleted: true });
  });

  // ---- sign-in history (successful and failed attempts in this organization)
  app.get('/admin/login-history', { preHandler: requirePermission('audit.view') }, async (req) => {
    const q = parse(page.extend({ failed: z.enum(['true', 'false']).optional(), userId: z.string().uuid().optional() }), req.query);
    const r = await R(req).loginHistory.list({ limit: q.limit, offset: q.offset, failedOnly: q.failed === 'true', userId: q.userId });
    return ok(r.items, { total: r.total });
  });

  // ---- audit log
  app.get('/admin/audit-logs', { preHandler: requirePermission('audit.view') }, async (req) => {
    const r = await R(req).audit.list(parse(page, req.query));
    return ok(r.items, { total: r.total });
  });
}
