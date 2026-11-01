import { PrismaClient } from '@prisma/client';
import type {
  AiAnalysisRecord, AiConfigRecord, ApiKeyRecord, DataStore, KbArticleRecord, KbVersionRecord, DepartmentRecord, FieldRecord, HierarchyLevelRecord, TicketRecord, TicketPatch, PlatformRepos, RoleRecord, TenantScopedRepos, UserRecord, WebhookRecord,
} from '@cs/core';
import { scopedClient } from './tenantScope';

/* eslint-disable @typescript-eslint/no-explicit-any */
const asArr = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);
const toUser = (u: any): UserRecord => ({
  id: u.id, tenantId: u.tenantId, email: u.email, name: u.name, passwordHash: u.passwordHash, status: u.status,
  isPlatformAdmin: u.isPlatformAdmin, failedLogins: u.failedLogins, lockedUntil: u.lockedUntil, mfaEnabled: u.mfaEnabled, createdAt: u.createdAt,
});
const toRole = (r: any): RoleRecord => ({
  id: r.id, tenantId: r.tenantId, name: r.name, description: r.description, landingPath: r.landingPath,
  permissions: (r.permissions ?? []).map((p: any) => p.permission.code),
});
const ROLE_INCLUDE = { permissions: { include: { permission: true } } };
const toDept = (d: any): DepartmentRecord => ({
  id: d.id, tenantId: d.tenantId, name: d.name, code: d.code, description: d.description, managerId: d.managerId, status: d.status, memberCount: d._count?.members ?? 0,
});
const toLevel = (l: any): HierarchyLevelRecord => ({
  id: l.id, tenantId: l.tenantId, name: l.name, position: l.position, description: l.description,
  escalationTimeoutMinutes: l.escalationTimeoutMinutes, escalatesToId: l.escalatesToId,
});
const toTicket = (t: any): TicketRecord => ({ ...t, fieldValues: (t.fieldValues ?? {}) as Record<string, unknown> });
const toField = (f: any): FieldRecord => ({ ...f, options: asArr(f.options) });

/** Generic CRUD over a small per-tenant config table (statuses, priorities, categories, fields). */
function configRepo(db: any, model: string, map: (r: any) => any = (r) => r, prep: (d: any) => any = (d) => d) {
  return {
    list: async () => (await db[model].findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })).map(map),
    get: async (id: string) => { const r = await db[model].findFirst({ where: { id } }); return r ? map(r) : null; },
    create: async (d: any) => map(await db[model].create({ data: prep(d) })),
    update: async (id: string, d: any) => {
      if (!(await db[model].findFirst({ where: { id } }))) return null;
      return map(await db[model].update({ where: { id }, data: prep(d) }));
    },
    delete: async (id: string) => (await db[model].deleteMany({ where: { id } })).count > 0,
  };
}
const toAiConfig = (c: any): AiConfigRecord => ({ ...c, features: asArr(c.features) });
const toAnalysis = (a: any): AiAnalysisRecord => ({
  ...a, suggestions: (a.suggestions ?? {}) as AiAnalysisRecord['suggestions'], sentimentTrend: (Array.isArray(a.sentimentTrend) ? a.sentimentTrend : []) as number[],
  riskFactors: (Array.isArray(a.riskFactors) ? a.riskFactors : []) as AiAnalysisRecord['riskFactors'],
});
const FACT_SELECT = {
  id: true, createdAt: true, resolvedAt: true, firstResponseAt: true, statusId: true, priorityId: true, categoryId: true, departmentId: true, assigneeId: true,
  levelId: true, requesterId: true, slaPolicyId: true, firstResponseDueAt: true, resolutionDueAt: true, firstResponseBreachedAt: true, resolutionBreachedAt: true,
  firstResponseWarnedAt: true, resolutionWarnedAt: true, reopenCount: true,
};
const toArticle = (a: any): KbArticleRecord => ({ ...a, tags: asArr(a.tags), publishedTags: a.publishedTags ? asArr(a.publishedTags) : null });
const toVersion = (v: any): KbVersionRecord => ({ ...v, tags: asArr(v.tags) });
const toKey = (k: any): ApiKeyRecord => ({ ...k, permissions: asArr(k.permissions) });
const toHook = (h: any): WebhookRecord => ({ ...h, events: asArr(h.events) });

function tenantRepos(prisma: PrismaClient, tenantId: string): TenantScopedRepos {
  const db = scopedClient(prisma, tenantId) as any;

  async function permissionIds(codes: string[]) {
    const rows = await prisma.permission.findMany({ where: { code: { in: codes } } });
    return rows.map((r) => r.id);
  }

  return {
    users: {
      async get(id) {
        const u = await db.user.findFirst({ where: { id }, include: { roles: true } });
        return u ? { ...toUser(u), roleIds: u.roles.map((r: any) => r.roleId) } : null;
      },
      async list({ limit = 50, offset = 0 }) {
        const [rows, total] = await Promise.all([
          db.user.findMany({ include: { roles: true }, orderBy: { createdAt: 'asc' }, take: Math.min(limit, 200), skip: offset }),
          db.user.count({}),
        ]);
        return { items: rows.map((u: any) => ({ ...toUser(u), roleIds: u.roles.map((r: any) => r.roleId) })), total };
      },
      async findByEmail(email) {
        const u = await db.user.findFirst({ where: { email } });
        return u ? toUser(u) : null;
      },
      async names(ids) {
        const unique = [...new Set(ids.filter(Boolean))].slice(0, 500);
        if (!unique.length) return {};
        const rows = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
        return Object.fromEntries(rows.map((r: { id: string; name: string }) => [r.id, r.name]));
      },
      async create(d) {
        const u = await db.user.create({
          data: { id: d.id, email: d.email, name: d.name, passwordHash: d.passwordHash, createdBy: d.createdBy ?? null, roles: { create: d.roleIds.map((roleId) => ({ roleId })) } },
        });
        return toUser(u);
      },
      async update(id, d) {
        const existing = await db.user.findFirst({ where: { id } });
        if (!existing) return null;
        const data: any = { updatedBy: d.updatedBy ?? null };
        if (d.name !== undefined) data.name = d.name;
        if (d.status !== undefined) data.status = d.status;
        if (d.passwordHash !== undefined) data.passwordHash = d.passwordHash;
        if (d.roleIds) data.roles = { deleteMany: {}, create: d.roleIds.map((roleId) => ({ roleId })) };
        return toUser(await db.user.update({ where: { id }, data }));
      },
    },
    roles: {
      async get(id) {
        const r = await db.role.findFirst({ where: { id }, include: ROLE_INCLUDE });
        return r ? toRole(r) : null;
      },
      async list() {
        return (await db.role.findMany({ include: ROLE_INCLUDE, orderBy: { name: 'asc' } })).map(toRole);
      },
      async create(d) {
        const ids = await permissionIds(d.permissionCodes);
        const r = await db.role.create({
          data: { id: d.id, name: d.name, description: d.description ?? null, landingPath: d.landingPath, createdBy: d.createdBy ?? null, permissions: { create: ids.map((permissionId) => ({ permissionId })) } },
          include: ROLE_INCLUDE,
        });
        return toRole(r);
      },
      async update(id, d) {
        const existing = await db.role.findFirst({ where: { id } });
        if (!existing) return null;
        const data: any = { updatedBy: d.updatedBy ?? null };
        if (d.name !== undefined) data.name = d.name;
        if (d.description !== undefined) data.description = d.description;
        if (d.landingPath !== undefined) data.landingPath = d.landingPath;
        if (d.permissionCodes) {
          const ids = await permissionIds(d.permissionCodes);
          data.permissions = { deleteMany: {}, create: ids.map((permissionId) => ({ permissionId })) };
        }
        return toRole(await db.role.update({ where: { id }, data, include: ROLE_INCLUDE }));
      },
      async delete(id) {
        const r = await db.role.deleteMany({ where: { id } });
        return r.count > 0;
      },
      async countUsers(id) {
        const role = await db.role.findFirst({ where: { id } });
        return role ? prisma.userRole.count({ where: { roleId: id } }) : 0;
      },
    },
    departments: {
      async list() { return (await db.department.findMany({ include: { _count: { select: { members: true } } }, orderBy: { name: 'asc' } })).map(toDept); },
      async get(id) { const d = await db.department.findFirst({ where: { id }, include: { _count: { select: { members: true } } } }); return d ? toDept(d) : null; },
      async create(d) {
        const r = await db.department.create({ data: { id: d.id, name: d.name, code: d.code, description: d.description ?? null, managerId: d.managerId ?? null, createdBy: d.createdBy ?? null }, include: { _count: { select: { members: true } } } });
        return toDept(r);
      },
      async update(id, d) {
        if (!(await db.department.findFirst({ where: { id } }))) return null;
        const r = await db.department.update({ where: { id }, data: d, include: { _count: { select: { members: true } } } });
        return toDept(r);
      },
      async delete(id) { return (await db.department.deleteMany({ where: { id } })).count > 0; },
      async listMembers(id) {
        const rows = await db.departmentMember.findMany({ where: { departmentId: id }, orderBy: { createdAt: 'asc' } });
        return rows.map((m: any) => ({ departmentId: m.departmentId, userId: m.userId, levelId: m.levelId }));
      },
      async setMember(id, userId, levelId) {
        const n = await db.departmentMember.updateMany({ where: { departmentId: id, userId }, data: { levelId } });
        if (n.count === 0) await db.departmentMember.create({ data: { departmentId: id, userId, levelId } });
      },
      async removeMember(id, userId) { return (await db.departmentMember.deleteMany({ where: { departmentId: id, userId } })).count > 0; },
      countMembersAtLevel: (levelId) => db.departmentMember.count({ where: { levelId } }),
    },
    hierarchy: {
      async list() { return (await db.hierarchyLevel.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] })).map(toLevel); },
      async get(id) { const l = await db.hierarchyLevel.findFirst({ where: { id } }); return l ? toLevel(l) : null; },
      async create(d) {
        const last = await db.hierarchyLevel.findFirst({ orderBy: { position: 'desc' } });
        return toLevel(await db.hierarchyLevel.create({
          data: { id: d.id, name: d.name, description: d.description ?? null, escalationTimeoutMinutes: d.escalationTimeoutMinutes ?? null, escalatesToId: d.escalatesToId ?? null, position: (last?.position ?? 0) + 1, createdBy: d.createdBy ?? null },
        }));
      },
      async update(id, d) {
        if (!(await db.hierarchyLevel.findFirst({ where: { id } }))) return null;
        return toLevel(await db.hierarchyLevel.update({ where: { id }, data: d }));
      },
      async delete(id) {
        await db.hierarchyLevel.updateMany({ where: { escalatesToId: id }, data: { escalatesToId: null } });
        return (await db.hierarchyLevel.deleteMany({ where: { id } })).count > 0;
      },
      async reorder(ids) {
        for (let i = 0; i < ids.length; i++) await db.hierarchyLevel.updateMany({ where: { id: ids[i] }, data: { position: i + 1 } });
      },
    },
    ticketConfig: {
      slaPolicies: configRepo(db, 'slaPolicy') as any,
      routingRules: configRepo(db, 'routingRule') as any,
      statuses: configRepo(db, 'ticketStatus') as any,
      priorities: configRepo(db, 'ticketPriority') as any,
      categories: configRepo(db, 'ticketCategory') as any,
      fields: configRepo(db, 'ticketField', toField, (d) => ('options' in d || 'key' in d ? { ...d, options: d.options ?? [] } : d)) as any,
      async setDefault(table, id) {
        const model = table === 'statuses' ? 'ticketStatus' : 'ticketPriority';
        await db[model].updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
        await db[model].updateMany({ where: { id }, data: { isDefault: true } });
      },
      countTicketsUsing: (column, id) => db.ticket.count({ where: { [column]: id } }),
    },
    tickets: {
      async create(d) {
        for (let attempt = 0; ; attempt++) {
          const last = await db.ticket.findFirst({ orderBy: { number: 'desc' } });
          try {
            return toTicket(await db.ticket.create({ data: { ...d, categoryId: d.categoryId ?? null, departmentId: d.departmentId ?? null, number: (last?.number ?? 0) + 1 } }));
          } catch (e: any) {
            if (e?.code !== 'P2002' || attempt >= 5) throw e; // number collision with a concurrent create: retry
          }
        }
      },
      async get(id) { const t = await db.ticket.findFirst({ where: { id } }); return t ? toTicket(t) : null; },
      async list(q) {
        const where: any = {};
        if (q.requesterId) where.requesterId = q.requesterId;
        if (q.assigneeId) where.assigneeId = q.assigneeId;
        if (q.unassigned) where.assigneeId = null;
        if (q.statusId) where.statusId = q.statusId;
        if (q.priorityId) where.priorityId = q.priorityId;
        if (q.categoryId) where.categoryId = q.categoryId;
        if (q.departmentId) where.departmentId = q.departmentId;
        if (q.statusKind) {
          const ids = (await db.ticketStatus.findMany({ where: { kind: q.statusKind } })).map((x: any) => x.id);
          where.statusId = q.statusId ? (ids.includes(q.statusId) ? q.statusId : '__none__') : { in: ids };
        }
        if (q.levelId) where.levelId = q.levelId;
        const and: any[] = [];
        if (q.search) {
          const n = Number(q.search.replace(/^#/, ''));
          and.push({ OR: [{ subject: { contains: q.search } }, ...(Number.isInteger(n) ? [{ number: n }] : [])] });
        }
        if (q.slaState) {
          const openIds = (await db.ticketStatus.findMany({ where: { kind: { in: ['open', 'waiting'] } } })).map((x: any) => x.id);
          and.push({ statusId: { in: openIds } });
          and.push(q.slaState === 'breached'
            ? { OR: [{ firstResponseBreachedAt: { not: null } }, { resolutionBreachedAt: { not: null } }] }
            : { OR: [{ firstResponseWarnedAt: { not: null }, firstResponseBreachedAt: null }, { resolutionWarnedAt: { not: null }, resolutionBreachedAt: null }] });
        }
        if (q.risk) {
          const minScore = q.risk === 'high' ? 70 : q.risk === 'medium' ? 40 : 0;
          const maxScore = q.risk === 'high' ? 100 : q.risk === 'medium' ? 69 : 39;
          const matches = await db.ticketAiAnalysis.findMany({
            where: { riskScore: { gte: minScore, lte: maxScore } },
            select: { ticketId: true },
          });
          const ids = matches.map((m: any) => m.ticketId);
          and.push({ id: { in: ids } });
        }
        if (and.length) where.AND = and;
        const [rows, total] = await Promise.all([
          db.ticket.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(q.limit ?? 50, 200), skip: q.offset ?? 0 }),
          db.ticket.count({ where }),
        ]);
        return { items: rows.map(toTicket), total };
      },
      async update(id, d) {
        if (!(await db.ticket.findFirst({ where: { id } }))) return null;
        return toTicket(await db.ticket.update({ where: { id }, data: d }));
      },
      addMessage: (d) => db.ticketMessage.create({ data: d }),
      listMessages: (ticketId, includeInternal) => db.ticketMessage.findMany({ where: { ticketId, ...(includeInternal ? {} : { kind: { not: 'internal' } }) }, orderBy: { createdAt: 'asc' } }),
      addAttachment: (d) => db.ticketAttachment.create({ data: { ...d, messageId: d.messageId ?? null, uploadedBy: d.uploadedBy ?? null } }),
      listAttachments: (ticketId) => db.ticketAttachment.findMany({ where: { ticketId }, orderBy: { createdAt: 'asc' } }),
      getAttachment: (ticketId, id) => db.ticketAttachment.findFirst({ where: { id, ticketId } }),
      async listActive(limit) {
        const ids = (await db.ticketStatus.findMany({ where: { kind: { in: ['open', 'waiting'] } } })).map((x: any) => x.id);
        return (await db.ticket.findMany({ where: { statusId: { in: ids } }, orderBy: { createdAt: 'asc' }, take: limit })).map(toTicket);
      },
      addEscalation: (d) => db.ticketEscalation.create({ data: { ...d, actorId: d.actorId ?? null } }),
      listEscalations: (ticketId) => db.ticketEscalation.findMany({ where: { ticketId }, orderBy: { createdAt: 'asc' } }),
      async openCountByAssignee(userIds) {
        const ids = (await db.ticketStatus.findMany({ where: { kind: { in: ['open', 'waiting'] } } })).map((x: any) => x.id);
        const out: Record<string, number> = Object.fromEntries(userIds.map((u) => [u, 0]));
        const groups = await db.ticket.groupBy({ by: ['assigneeId'], where: { assigneeId: { in: userIds }, statusId: { in: ids } }, _count: { _all: true } });
        for (const g of groups) out[g.assigneeId] = g._count._all;
        return out;
      },
    },
    ai: {
      async getConfig() { const c = await db.aiConfig.findFirst({}); return c ? toAiConfig(c) : null; },
      async saveConfig(id, d) {
        const existing = await db.aiConfig.findFirst({});
        const data: any = { ...d };
        if (d.features) data.features = d.features;
        if (existing) return toAiConfig(await db.aiConfig.update({ where: { id: existing.id }, data }));
        return toAiConfig(await db.aiConfig.create({ data: { id, features: [], ...data } }));
      },
      async recordUsage(d) { await db.aiUsage.create({ data: d }); },
      async usageSummary(since) {
        const rows = await db.aiUsage.groupBy({ by: ['feature', 'ok'], where: { createdAt: { gte: since } }, _count: { _all: true }, _sum: { promptTokens: true, completionTokens: true } });
        const out = new Map<string, any>();
        for (const r of rows) {
          const e = out.get(r.feature) ?? { feature: r.feature, calls: 0, failures: 0, promptTokens: 0, completionTokens: 0 };
          e.calls += r._count._all; if (!r.ok) e.failures += r._count._all;
          e.promptTokens += r._sum.promptTokens ?? 0; e.completionTokens += r._sum.completionTokens ?? 0;
          out.set(r.feature, e);
        }
        return [...out.values()];
      },
      async getAnalysis(ticketId) { const a = await db.ticketAiAnalysis.findFirst({ where: { ticketId } }); return a ? toAnalysis(a) : null; },
      async saveAnalysis(d) {
        const existing = await db.ticketAiAnalysis.findFirst({ where: { ticketId: d.ticketId } });
        const { id, ...rest } = d;
        if (existing) return toAnalysis(await db.ticketAiAnalysis.update({ where: { id: existing.id }, data: rest }));
        return toAnalysis(await db.ticketAiAnalysis.create({ data: { id, ...rest } }));
      },
      async usageRows(from, to, cap) { return db.aiUsage.findMany({ where: { createdAt: { gte: from, lt: to } }, select: { createdAt: true, feature: true, ok: true, promptTokens: true, completionTokens: true, latencyMs: true }, orderBy: { createdAt: 'asc' }, take: cap }); },
      async setRiskAlerted(ticketId, at) { await db.ticketAiAnalysis.updateMany({ where: { ticketId }, data: { riskAlertedAt: at } }); },
      async riskScores(ticketIds) {
        if (ticketIds.length === 0) return {};
        const rows = await db.ticketAiAnalysis.findMany({ where: { ticketId: { in: ticketIds } }, select: { ticketId: true, riskScore: true } });
        return Object.fromEntries(rows.map((r: any) => [r.ticketId, r.riskScore]));
      },
    },
    analytics: {
      async ticketsInRange(from, to, cap) {
        const rows = await db.ticket.findMany({
          where: { OR: [{ createdAt: { gte: from, lt: to } }, { resolvedAt: { gte: from, lt: to } }] }, select: FACT_SELECT, orderBy: { createdAt: 'asc' }, take: cap + 1,
        });
        return { facts: rows.slice(0, cap), truncated: rows.length > cap };
      },
      async activeTickets(cap) {
        const ids = (await db.ticketStatus.findMany({ where: { kind: { in: ['open', 'waiting'] } } })).map((x: any) => x.id);
        return db.ticket.findMany({ where: { statusId: { in: ids } }, select: FACT_SELECT, take: cap });
      },
      async ownTicketKinds(requesterId) {
        const statuses = await db.ticketStatus.findMany({});
        const kind = new Map<string, string>(statuses.map((s: any) => [s.id, s.kind]));
        const groups = await db.ticket.groupBy({ by: ['statusId'], where: { requesterId }, _count: { _all: true } });
        const out: Record<string, number> = { open: 0, waiting: 0, resolved: 0, closed: 0 };
        for (const g of groups) { const k = kind.get(g.statusId) ?? 'open'; out[k] = (out[k] ?? 0) + g._count._all; }
        return out;
      },
      async escalationsInRange(from, to) {
        return (await db.ticketEscalation.findMany({ where: { createdAt: { gte: from, lt: to } }, select: { ticketId: true, createdAt: true, auto: true } }));
      },
      async analysesFor(ticketIds) {
        const out: Record<string, { sentiment: string; sentimentScore: number; riskScore: number }> = {};
        for (let i = 0; i < ticketIds.length; i += 500) {
          const rows = await db.ticketAiAnalysis.findMany({ where: { ticketId: { in: ticketIds.slice(i, i + 500) } }, select: { ticketId: true, sentiment: true, sentimentScore: true, riskScore: true } });
          for (const r of rows) out[r.ticketId] = { sentiment: r.sentiment, sentimentScore: r.sentimentScore, riskScore: r.riskScore };
        }
        return out;
      },
      async ratingsInRange(from, to) { return db.ticketRating.findMany({ where: { createdAt: { gte: from, lt: to } } }); },
      async riskPredictions(from, to, cap) {
        const an = await db.ticketAiAnalysis.findMany({ where: { firstAnalysedAt: { gte: from, lt: to }, firstRiskScore: { not: null } }, select: { ticketId: true, firstRiskScore: true, firstAnalysedAt: true }, take: cap });
        if (an.length === 0) return [];
        const statuses = new Map<string, string>((await db.ticketStatus.findMany({})).map((s: any) => [s.id, s.kind]));
        const out: any[] = [];
        for (let i = 0; i < an.length; i += 500) {
          const chunk = an.slice(i, i + 500), ids = chunk.map((a: any) => a.ticketId);
          const [tickets, escs] = await Promise.all([
            db.ticket.findMany({ where: { id: { in: ids } }, select: { id: true, statusId: true } }),
            db.ticketEscalation.findMany({ where: { ticketId: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { ticketId: true, createdAt: true, auto: true } }),
          ]);
          const kind = new Map<string, string>(tickets.map((t: any) => [t.id, statuses.get(t.statusId) ?? 'open']));
          for (const a of chunk) {
            const e = escs.find((x: any) => x.ticketId === a.ticketId && x.createdAt > a.firstAnalysedAt);
            if (kind.has(a.ticketId)) out.push({ ticketId: a.ticketId, firstRiskScore: a.firstRiskScore, firstAnalysedAt: a.firstAnalysedAt, statusKind: kind.get(a.ticketId), escalatedAt: e?.createdAt ?? null, escalatedAuto: e ? e.auto : null });
          }
        }
        return out;
      },
      async ticketRecordsInRange(from, to, cap) { return (await db.ticket.findMany({ where: { createdAt: { gte: from, lt: to } }, orderBy: { createdAt: 'asc' }, take: cap })).map(toTicket); },
    },
    ratings: {
      async get(ticketId) { return (await db.ticketRating.findFirst({ where: { ticketId } })) ?? null; },
      async save(d) {
        const existing = await db.ticketRating.findFirst({ where: { ticketId: d.ticketId } });
        if (existing) return db.ticketRating.update({ where: { id: existing.id }, data: { rating: d.rating, comment: d.comment, userId: d.userId } });
        return db.ticketRating.create({ data: d });
      },
    },
    kb: {
      categories: configRepo(db, 'kbCategory') as any,
      articles: {
        async get(id) { const a = await db.kbArticle.findFirst({ where: { id } }); return a ? toArticle(a) : null; },
        async getBySlug(slug) { const a = await db.kbArticle.findFirst({ where: { slug } }); return a ? toArticle(a) : null; },
        async list(q) {
          const where: any = {};
          if (q.status) where.status = q.status;
          if (q.publishedOnly) where.status = 'published';
          if (q.categoryId) where.categoryId = q.categoryId;
          if (q.visibilities) where.visibility = { in: q.visibilities };
          if (q.titleContains) where.title = { contains: q.titleContains };
          const limit = Math.min(q.limit ?? 50, 200), offset = q.offset ?? 0;
          if (q.tag) { // JSON array filters differ per database, so tags are matched in memory
            const all = (await db.kbArticle.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 2000 })).map(toArticle).filter((a: KbArticleRecord) => a.tags.includes(q.tag!));
            return { items: all.slice(offset, offset + limit), total: all.length };
          }
          const [rows, total] = await Promise.all([db.kbArticle.findMany({ where, orderBy: { updatedAt: 'desc' }, take: limit, skip: offset }), db.kbArticle.count({ where })]);
          return { items: rows.map(toArticle), total };
        },
        async create(d) {
          const a = await db.kbArticle.create({ data: { id: d.id, slug: d.slug, title: d.title, body: d.body, tags: d.tags, categoryId: d.categoryId ?? null, visibility: d.visibility, authorId: d.authorId ?? null, updatedBy: d.authorId ?? null } });
          await db.kbArticleVersion.create({ data: { id: crypto.randomUUID(), articleId: d.id, version: 1, title: d.title, body: d.body, tags: d.tags, editedBy: d.authorId ?? null, note: 'Created' } });
          return toArticle(a);
        },
        async saveContent(id, d) {
          const cur = await db.kbArticle.findFirst({ where: { id } });
          if (!cur) return null;
          const version = cur.currentVersion + 1;
          await db.kbArticleVersion.create({ data: { id: crypto.randomUUID(), articleId: id, version, title: d.title, body: d.body, tags: d.tags, note: d.note ?? null, editedBy: d.editedBy ?? null } });
          return toArticle(await db.kbArticle.update({ where: { id }, data: { title: d.title, body: d.body, tags: d.tags, categoryId: d.categoryId, visibility: d.visibility, currentVersion: version, updatedBy: d.editedBy ?? null } }));
        },
        async setMeta(id, d) {
          if (!(await db.kbArticle.findFirst({ where: { id } }))) return null;
          return toArticle(await db.kbArticle.update({ where: { id }, data: d }));
        },
        async publish(id, version) {
          const v = await db.kbArticleVersion.findFirst({ where: { articleId: id, version } });
          if (!v || !(await db.kbArticle.findFirst({ where: { id } }))) return null;
          return toArticle(await db.kbArticle.update({ where: { id }, data: { status: 'published', publishedVersion: version, publishedTitle: v.title, publishedBody: v.body, publishedTags: v.tags, publishedAt: new Date() } }));
        },
        async archive(id) {
          if (!(await db.kbArticle.findFirst({ where: { id } }))) return null;
          return toArticle(await db.kbArticle.update({ where: { id }, data: { status: 'archived' } }));
        },
        async versions(id) { return (await db.kbArticleVersion.findMany({ where: { articleId: id }, orderBy: { version: 'desc' } })).map(toVersion); },
        async getVersion(id, version) { const v = await db.kbArticleVersion.findFirst({ where: { articleId: id, version } }); return v ? toVersion(v) : null; },
        async delete(id) {
          await db.kbChunk.deleteMany({ where: { articleId: id } });
          await db.kbArticleVersion.deleteMany({ where: { articleId: id } });
          return (await db.kbArticle.deleteMany({ where: { id } })).count > 0;
        },
        async countByCategory() {
          const g = await db.kbArticle.groupBy({ by: ['categoryId'], where: { status: 'published' }, _count: { _all: true } });
          return Object.fromEntries(g.map((x: any) => [x.categoryId ?? '__none__', x._count._all]));
        },
      },
      chunks: {
        async replaceForArticle(meta, chunks) {
          await db.kbChunk.deleteMany({ where: { articleId: meta.articleId } });
          if (chunks.length === 0) return;
          await db.kbChunk.createMany({ data: chunks.map((c) => ({ id: crypto.randomUUID(), articleId: meta.articleId, idx: c.idx, text: c.text, terms: c.terms, embedding: c.embedding ?? undefined, hasEmbedding: !!c.embedding, title: meta.title, visibility: meta.visibility, categoryId: meta.categoryId })) });
        },
        async deleteForArticle(articleId) { await db.kbChunk.deleteMany({ where: { articleId } }); },
        async updateMeta(articleId, meta) { await db.kbChunk.updateMany({ where: { articleId }, data: meta }); },
        async searchable(includeInternal, cap) {
          const rows = await db.kbChunk.findMany({ where: { visibility: { in: includeInternal ? ['public', 'internal'] : ['public'] } }, take: cap });
          return rows.map((c: any) => ({ id: c.id, articleId: c.articleId, idx: c.idx, text: c.text, terms: (c.terms ?? {}) as Record<string, number>, embedding: Array.isArray(c.embedding) ? (c.embedding as number[]) : null, title: c.title, visibility: c.visibility, categoryId: c.categoryId }));
        },
        async countMissingEmbeddings() { return db.kbChunk.count({ where: { hasEmbedding: false } }); },
      },
    },
    notifications: {
      inbox: {
        async list(userId, q) {
          const where: any = { userId };
          if (q.unreadOnly) where.readAt = null;
          const [items, total] = await Promise.all([
            db.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(q.limit ?? 30, 100), skip: q.offset ?? 0 }),
            db.notification.count({ where }),
          ]);
          return { items, total };
        },
        unreadCount: (userId) => db.notification.count({ where: { userId, readAt: null } }),
        create: (d) => db.notification.create({ data: { ...d, link: d.link ?? null, ticketId: d.ticketId ?? null } }),
        async markRead(userId, id) { return (await db.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } })).count > 0; },
        async markAllRead(userId) { return (await db.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } })).count; },
      },
      templates: configRepo(db, 'notificationTemplate') as any,
      rules: configRepo(db, 'notificationRule') as any,
    },
    apiKeys: {
      async list() { return (await db.apiKey.findMany({ orderBy: { createdAt: 'desc' } })).map(toKey); },
      async create(d) {
        return toKey(await db.apiKey.create({ data: { id: d.id, name: d.name, prefix: d.prefix, keyHash: d.keyHash, permissions: d.permissions, expiresAt: d.expiresAt ?? null, createdBy: d.createdBy ?? null } }));
      },
      async revoke(id) {
        const r = await db.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
        return r.count > 0;
      },
    },
    webhooks: {
      async list() { return (await db.webhook.findMany({ orderBy: { createdAt: 'desc' } })).map(toHook); },
      async get(id) { const h = await db.webhook.findFirst({ where: { id } }); return h ? toHook(h) : null; },
      async create(d) {
        return toHook(await db.webhook.create({ data: { id: d.id, url: d.url, secretEnc: d.secretEnc, events: d.events, createdBy: d.createdBy ?? null } }));
      },
      async update(id, d) {
        if (!(await db.webhook.findFirst({ where: { id } }))) return null;
        return toHook(await db.webhook.update({ where: { id }, data: d }));
      },
      async delete(id) { return (await db.webhook.deleteMany({ where: { id } })).count > 0; },
      async subscribedTo(event) {
        const all = await db.webhook.findMany({ where: { active: true } });
        return all.map(toHook).filter((h: WebhookRecord) => h.events.includes(event) || h.events.includes('*'));
      },
    },
    loginHistory: {
      async list(q) {
        const where: any = {};
        if (q.userId) where.userId = q.userId;
        if (q.failedOnly) where.success = false;
        const [items, total] = await Promise.all([
          db.loginHistory.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(q.limit ?? 50, 200), skip: q.offset ?? 0 }),
          db.loginHistory.count({ where }),
        ]);
        return { items, total };
      },
    },
    audit: {
      async write(d) {
        await db.auditLog.create({
          data: { id: crypto.randomUUID(), actorId: d.actorId ?? null, actorType: d.actorType ?? 'user', action: d.action, entity: d.entity, entityId: d.entityId ?? null, before: d.before ?? undefined, after: d.after ?? undefined, ip: d.ip ?? null },
        });
      },
      async list({ limit = 50, offset = 0 }) {
        const [items, total] = await Promise.all([
          db.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(limit, 200), skip: offset }),
          db.auditLog.count({}),
        ]);
        return { items, total };
      },
    },
  };
}

function platformRepos(prisma: PrismaClient): PlatformRepos {
  const p = prisma as any;
  const full = async (id: string) => {
    const u = await p.user.findUnique({ where: { id }, include: { roles: { include: { role: { include: ROLE_INCLUDE } } } } });
    return u ? { ...toUser(u), roles: u.roles.map((ur: any) => toRole(ur.role)) } : null;
  };
  return {
    tenants: {
      get: (id) => p.tenant.findUnique({ where: { id } }),
      getBySlug: (slug) => p.tenant.findUnique({ where: { slug } }),
      async list({ limit = 50, offset = 0 }) {
        const [items, total] = await Promise.all([p.tenant.findMany({ orderBy: { createdAt: 'asc' }, take: Math.min(limit, 200), skip: offset }), p.tenant.count()]);
        return { items, total };
      },
      create: (d) => p.tenant.create({ data: { id: d.id, slug: d.slug, name: d.name, planId: d.planId ?? null, createdBy: d.createdBy ?? null } }),
      async update(id, d) {
        if (!(await p.tenant.findUnique({ where: { id } }))) return null;
        return p.tenant.update({ where: { id }, data: d });
      },
      getSettings: (tenantId) => p.tenantSettings.findUnique({ where: { tenantId } }),
      async upsertSettings(tenantId, d, updatedBy) {
        const defaults = { branding: {}, locale: { timezone: 'UTC', language: 'en' }, businessHours: {}, authSettings: {} };
        return p.tenantSettings.upsert({
          where: { tenantId },
          create: { id: crypto.randomUUID(), tenantId, ...defaults, ...d, updatedBy: updatedBy ?? null },
          update: { ...d, updatedBy: updatedBy ?? null },
        });
      },
    },
    plans: {
      getByCode: (code) => p.plan.findUnique({ where: { code } }),
      list: () => p.plan.findMany(),
    },
    permissions: { list: () => p.permission.findMany({ orderBy: [{ group: 'asc' }, { code: 'asc' }] }) },
    auth: {
      async findPlatformAdmin(email) { const u = await p.user.findFirst({ where: { email, isPlatformAdmin: true } }); return u ? toUser(u) : null; },
      async findUsersByEmail(email) { return (await p.user.findMany({ where: { email, isPlatformAdmin: false } })).map(toUser); },
      async findUserInTenant(tenantId, email) { const u = await p.user.findFirst({ where: { tenantId, email } }); return u ? toUser(u) : null; },
      getUser: full,
      async recordLoginFailure(userId, lockUntil) {
        await p.user.update({ where: { id: userId }, data: { failedLogins: { increment: 1 }, lockedUntil: lockUntil } });
      },
      async recordLoginSuccess(userId) { await p.user.update({ where: { id: userId }, data: { failedLogins: 0, lockedUntil: null } }); },
      async createSession(s) { await p.refreshSession.create({ data: { ...s, ip: s.ip ?? null, userAgent: s.userAgent ?? null } }); },
      findSessionByHash: (tokenHash) => p.refreshSession.findUnique({ where: { tokenHash } }),
      async revokeSession(id) { await p.refreshSession.update({ where: { id }, data: { revokedAt: new Date() } }); },
      async revokeFamily(familyId) { await p.refreshSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } }); },
      async revokeAllForUser(userId) { await p.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }); },
      async logLogin(d) { await p.loginHistory.create({ data: { ...d, reason: d.reason ?? null, ip: d.ip ?? null, userAgent: d.userAgent ?? null } }); },
      async findApiKeyByHash(keyHash) { const k = await p.apiKey.findUnique({ where: { keyHash } }); return k ? toKey(k) : null; },
      async touchApiKey(id) { await p.apiKey.update({ where: { id }, data: { lastUsedAt: new Date() } }); },
      async setPassword(userId, passwordHash) { await p.user.update({ where: { id: userId }, data: { passwordHash, failedLogins: 0, lockedUntil: null } }); },
      async listSessions(userId) {
        return p.refreshSession.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true, familyId: true, ip: true, userAgent: true, createdAt: true, expiresAt: true } });
      },
      async revokeSessionOf(userId, sessionId) {
        const s = await p.refreshSession.findFirst({ where: { id: sessionId, userId } });
        if (!s) return false;
        await p.refreshSession.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
        return true;
      },
      async getMfaState(userId) {
        const u = await p.user.findUnique({ where: { id: userId }, select: { mfaEnabled: true, mfaSecretEnc: true, mfaRecoveryCodes: true, mfaLastStep: true } });
        return u ? { enabled: u.mfaEnabled, secretEnc: u.mfaSecretEnc, recoveryHashes: Array.isArray(u.mfaRecoveryCodes) ? (u.mfaRecoveryCodes as string[]) : [], lastStep: u.mfaLastStep } : null;
      },
      async startMfaEnrollment(userId, secretEnc) { await p.user.update({ where: { id: userId }, data: { mfaSecretEnc: secretEnc, mfaEnabled: false, mfaRecoveryCodes: [], mfaLastStep: null } }); },
      async enableMfa(userId, recoveryHashes, step) { await p.user.update({ where: { id: userId }, data: { mfaEnabled: true, mfaRecoveryCodes: recoveryHashes, mfaLastStep: step } }); },
      async disableMfa(userId) { await p.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaRecoveryCodes: [], mfaLastStep: null } }); },
      async consumeRecoveryCode(userId, hash) {
        const u = await p.user.findUnique({ where: { id: userId }, select: { mfaRecoveryCodes: true } });
        const codes = Array.isArray(u?.mfaRecoveryCodes) ? (u!.mfaRecoveryCodes as string[]) : [];
        if (!codes.includes(hash)) return false;
        // conditional update on the exact previous value: a concurrent second use of the same code fails
        const res = await p.user.updateMany({ where: { id: userId, mfaRecoveryCodes: { equals: codes as never } }, data: { mfaRecoveryCodes: codes.filter((c) => c !== hash) } });
        return res.count === 1;
      },
      async setMfaLastStep(userId, step) { await p.user.update({ where: { id: userId }, data: { mfaLastStep: step } }); },
    },
    webhookDeliveries: {
      async enqueue(d) { await p.webhookDelivery.create({ data: { ...d, payload: d.payload as any, nextAttemptAt: new Date() } }); },
      due: (now, limit) => p.webhookDelivery.findMany({ where: { status: 'pending', nextAttemptAt: { lte: now } }, orderBy: { createdAt: 'asc' }, take: limit }),
      async markResult(id, r) { await p.webhookDelivery.update({ where: { id }, data: r }); },
      async getWebhook(id) { const h = await p.webhook.findUnique({ where: { id } }); return h ? toHook(h) : null; },
    },
    audit: {
      async write(tenantId, d) {
        await p.auditLog.create({
          data: { id: crypto.randomUUID(), tenantId, actorId: d.actorId ?? null, actorType: d.actorType ?? 'user', action: d.action, entity: d.entity, entityId: d.entityId ?? null, before: d.before ?? undefined, after: d.after ?? undefined, ip: d.ip ?? null },
        });
      },
    },
    stats: {
      async dbPing() { const t = Date.now(); await p.$queryRaw`SELECT 1`; return Date.now() - t; },
      async overview(now) {
        const d30 = new Date(now.getTime() - 30 * 86_400_000), d1 = new Date(now.getTime() - 86_400_000);
        const [tenants, users, tickets, tickets30, ai30, aiFailed, attach, whFailed, whPending, uT, tT, aT, sT] = await Promise.all([
          p.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
          p.user.count({ where: { isPlatformAdmin: false } }),
          p.ticket.count(), p.ticket.count({ where: { createdAt: { gte: d30 } } }),
          p.aiUsage.aggregate({ where: { createdAt: { gte: d30 } }, _count: { _all: true }, _sum: { promptTokens: true, completionTokens: true } }),
          p.aiUsage.count({ where: { createdAt: { gte: d1 }, ok: false } }),
          p.ticketAttachment.aggregate({ _sum: { size: true } }),
          p.webhookDelivery.count({ where: { status: 'failed' } }), p.webhookDelivery.count({ where: { status: 'pending' } }),
          p.user.groupBy({ by: ['tenantId'], where: { isPlatformAdmin: false }, _count: { _all: true } }),
          p.ticket.groupBy({ by: ['tenantId'], _count: { _all: true } }),
          p.aiUsage.groupBy({ by: ['tenantId'], where: { createdAt: { gte: d30 } }, _sum: { promptTokens: true, completionTokens: true } }),
          p.ticketAttachment.groupBy({ by: ['tenantId'], _sum: { size: true } }),
        ]);
        const per = new Map<string, { tenantId: string; users: number; tickets: number; aiTokens30d: number; storageBytes: number }>();
        const row = (id: string) => { let r = per.get(id); if (!r) { r = { tenantId: id, users: 0, tickets: 0, aiTokens30d: 0, storageBytes: 0 }; per.set(id, r); } return r; };
        for (const g of uT) if (g.tenantId) row(g.tenantId).users = g._count._all;
        for (const g of tT) row(g.tenantId).tickets = g._count._all;
        for (const g of aT) row(g.tenantId).aiTokens30d = (g._sum.promptTokens ?? 0) + (g._sum.completionTokens ?? 0);
        for (const g of sT) row(g.tenantId).storageBytes = g._sum.size ?? 0;
        return {
          tenantsByStatus: Object.fromEntries(tenants.map((t: any) => [t.status, t._count._all])), users, ticketsTotal: tickets, tickets30d: tickets30,
          aiCalls30d: ai30._count._all, aiTokens30d: (ai30._sum.promptTokens ?? 0) + (ai30._sum.completionTokens ?? 0), aiFailed24h: aiFailed,
          storageBytes: attach._sum.size ?? 0, webhooksFailed: whFailed, webhooksPending: whPending, perTenant: [...per.values()],
        };
      },
    },
    seed: {
      async syncPermissions(items) {
        for (const i of items) {
          await p.permission.upsert({ where: { code: i.code }, create: { id: crypto.randomUUID(), ...i }, update: { group: i.group, description: i.description } });
        }
      },
      upsertPlan: (d) => p.plan.upsert({ where: { code: d.code }, create: { id: crypto.randomUUID(), ...d, limits: d.limits as any }, update: { name: d.name, limits: d.limits as any } }),
    },
  };
}

export function createPrismaStore(url = process.env.DATABASE_URL ?? 'file:./dev.db'): DataStore {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  if (url.startsWith('file:')) {
    // SQLite tuning: readers no longer block the writer (WAL), writers wait instead of failing with "database is locked",
    // and a crash cannot corrupt the file. Settings persist in the database file / apply per connection as noted.
    void (async () => {
      await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL');
      await prisma.$queryRawUnsafe('PRAGMA busy_timeout=5000');
      await prisma.$queryRawUnsafe('PRAGMA synchronous=NORMAL');
    })().catch(() => undefined);
  }
  return {
    platform: platformRepos(prisma),
    forTenant: (tenantId) => tenantRepos(prisma, tenantId),
    disconnect: () => prisma.$disconnect(),
  };
}
