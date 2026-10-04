import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { KB_STATUSES, KB_VISIBILITIES } from '@cs/shared';
import { AppError, badRequest, conflict, markdownToText, newId, notFound } from '@cs/core';
import type { KbArticleRecord } from '@cs/core';
import { audit, ok, parse, principal, repos, requirePermission, tenantId, type Deps } from '../../context';

const tag = z.string().trim().toLowerCase().min(1).max(40);
const articleFields = {
  title: z.string().trim().min(3).max(200),
  body: z.string().max(50_000),
  tags: z.array(tag).max(20).transform((t) => [...new Set(t)]),
  categoryId: z.string().uuid().nullish(),
  visibility: z.enum(KB_VISIBILITIES),
};
const createBody = z.object({ ...articleFields, tags: articleFields.tags.default([]), body: articleFields.body.default(''), visibility: articleFields.visibility.default('public') });
const patchBody = z.object({ ...articleFields, note: z.string().trim().max(200).nullish() }).partial();
const listQuery = z.object({
  q: z.string().trim().max(200).optional(), category: z.string().uuid().optional(), tag: tag.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0),
});
const adminList = z.object({
  status: z.enum(KB_STATUSES).optional(), category: z.string().uuid().optional(), q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0),
});
const rateLimit = { rateLimit: { max: 20, timeWindow: '1 minute' } };

export async function kbRoutes(app: FastifyInstance, deps: Deps) {
  type Req = FastifyRequest;
  const R = (req: Req) => repos(deps, req).kb;
  const id = (req: { params: unknown }) => (req.params as { id: string }).id;
  const has = (req: Req, p: string) => principal(req).permissions.has(p);
  const reader = requirePermission('kb.read');
  /** Staff-only articles are visible to kb.read_internal holders (and article managers). */
  const internalOk = (req: Req) => has(req, 'kb.read_internal') || has(req, 'kb.manage');
  const visibilities = (req: Req) => (internalOk(req) ? ['public', 'internal'] : ['public']);
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) {
      if ((e as Error).name === 'AiProviderError') throw new AppError(502, 'ai_provider_error', (e as Error).message);
      throw e;
    }
  };

  /** What a reader may know about an article: the PUBLISHED version only. */
  const publicView = (a: KbArticleRecord, withBody: boolean) => ({
    id: a.id, slug: a.slug, title: a.publishedTitle ?? a.title, categoryId: a.categoryId, tags: a.publishedTags ?? a.tags, visibility: a.visibility,
    publishedAt: a.publishedAt, updatedAt: a.updatedAt, snippet: markdownToText(a.publishedBody ?? '').slice(0, 180),
    ...(withBody ? { body: a.publishedBody ?? '' } : {}),
  });
  const readable = (req: Req, a: KbArticleRecord | null): a is KbArticleRecord => !!a && a.status === 'published' && visibilities(req).includes(a.visibility);

  async function checkCategory(req: Req, categoryId: string | null | undefined) {
    if (categoryId && !(await R(req).categories.get(categoryId))) throw badRequest('Unknown category');
  }

  // ================= reading =================
  app.get('/kb/categories', { preHandler: reader }, async (req) => {
    const [cats, articles] = await Promise.all([R(req).categories.list(), R(req).articles.list({ publishedOnly: true, visibilities: visibilities(req), limit: 200 })]);
    const counts: Record<string, number> = {};
    for (const a of articles.items) { const k = a.categoryId ?? '__none__'; counts[k] = (counts[k] ?? 0) + 1; }
    return ok(cats.map((c) => ({ ...c, count: counts[c.id] ?? 0 })), { uncategorised: counts.__none__ ?? 0 });
  });

  app.get('/kb/articles', { preHandler: reader }, async (req) => {
    const q = parse(listQuery, req.query);
    if (q.q) {
      const hits = await deps.kb.search(tenantId(req), q.q, { includeInternal: internalOk(req), categoryId: q.category, limit: q.limit });
      const items = [];
      for (const h of hits) { // re-check against the article itself: the index is a cache, access rules are not
        const a = await R(req).articles.get(h.articleId);
        if (readable(req, a)) items.push({ ...publicView(a, false), snippet: h.snippet, score: h.score });
      }
      return ok(items, { total: items.length, search: true });
    }
    const r = await R(req).articles.list({ publishedOnly: true, visibilities: visibilities(req), categoryId: q.category, tag: q.tag, limit: q.limit, offset: q.offset });
    return ok(r.items.map((a) => publicView(a, false)), { total: r.total });
  });

  app.get('/kb/articles/:id', { preHandler: reader }, async (req) => {
    const ref = id(req);
    const a = (await R(req).articles.get(ref)) ?? (await R(req).articles.getBySlug(ref));
    if (!readable(req, a)) throw notFound('Article not found'); // drafts, archived and staff-only articles look the same as missing ones
    return ok(publicView(a, true));
  });

  app.post('/kb/ask', { preHandler: requirePermission('kb.ask'), config: rateLimit }, async (req) => {
    const b = parse(z.object({ question: z.string().trim().min(3).max(500) }), req.body);
    const r = await guard(() => deps.kb.ask(tenantId(req), b.question, { includeInternal: internalOk(req) }));
    await audit(deps, req, { action: 'kb.ask', entity: 'KbArticle', after: { grounded: r.grounded, sources: r.sources.map((s) => s.articleId) } });
    return ok(r);
  });

  app.get('/tickets/:id/kb', { preHandler: requirePermission('kb.read', 'tickets.view_all') }, async (req) => {
    const t = await repos(deps, req).tickets.get(id(req));
    if (!t) throw notFound('Ticket not found');
    const hits = await deps.kb.search(tenantId(req), `${t.subject}\n${t.description}`, { includeInternal: internalOk(req), limit: 5 });
    const out = [];
    for (const h of hits) { const a = await R(req).articles.get(h.articleId); if (readable(req, a)) out.push({ ...publicView(a, false), snippet: h.snippet }); }
    return ok(out);
  });

  // ================= authoring =================
  const manage = requirePermission('kb.manage');
  const head = (a: KbArticleRecord) => ({ ...a, hasUnpublishedChanges: a.status === 'published' && a.currentVersion !== a.publishedVersion });

  app.get('/admin/kb/articles', { preHandler: manage }, async (req) => {
    const q = parse(adminList, req.query);
    const r = await R(req).articles.list({ status: q.status, categoryId: q.category, titleContains: q.q, limit: q.limit, offset: q.offset });
    return ok(r.items.map(head), { total: r.total });
  });

  app.get('/admin/kb/articles/:id', { preHandler: manage }, async (req) => {
    const a = await R(req).articles.get(id(req));
    if (!a) throw notFound('Article not found');
    const versions = (await R(req).articles.versions(a.id)).map(({ body: _b, ...v }) => v);
    return ok({ ...head(a), versions });
  });

  app.get('/admin/kb/articles/:id/versions/:version', { preHandler: manage }, async (req) => {
    const v = await R(req).articles.getVersion(id(req), Number((req.params as { version: string }).version));
    if (!v) throw notFound('Version not found');
    return ok(v);
  });

  app.post('/admin/kb/articles', { preHandler: manage }, async (req, reply) => {
    const b = parse(createBody, req.body);
    await checkCategory(req, b.categoryId);
    const a = await R(req).articles.create({ id: newId(), slug: await deps.kb.uniqueSlug(tenantId(req), b.title), title: b.title, body: b.body, tags: b.tags, categoryId: b.categoryId ?? null, visibility: b.visibility, authorId: principal(req).userId });
    await audit(deps, req, { action: 'kb.create', entity: 'KbArticle', entityId: a.id, after: { title: a.title, visibility: a.visibility } });
    return reply.status(201).send(ok(head(a)));
  });

  app.patch('/admin/kb/articles/:id', { preHandler: manage }, async (req) => {
    const b = parse(patchBody, req.body);
    const cur = await R(req).articles.get(id(req));
    if (!cur) throw notFound('Article not found');
    if (b.categoryId !== undefined) await checkCategory(req, b.categoryId);
    const next = {
      title: b.title ?? cur.title, body: b.body ?? cur.body, tags: b.tags ?? cur.tags,
      categoryId: b.categoryId === undefined ? cur.categoryId : b.categoryId, visibility: b.visibility ?? cur.visibility,
    };
    const contentChanged = next.title !== cur.title || next.body !== cur.body || JSON.stringify(next.tags) !== JSON.stringify(cur.tags);
    let a: KbArticleRecord | null;
    if (contentChanged) a = await R(req).articles.saveContent(cur.id, { ...next, note: b.note ?? null, editedBy: principal(req).userId });
    else a = await R(req).articles.setMeta(cur.id, { categoryId: next.categoryId, visibility: next.visibility });
    if (!a) throw notFound('Article not found');
    // access rules apply to the live index immediately; content changes wait for an explicit publish
    if (a.status === 'published' && (next.visibility !== cur.visibility || next.categoryId !== cur.categoryId)) {
      await R(req).chunks.updateMeta(a.id, { visibility: a.visibility, categoryId: a.categoryId });
    }
    await audit(deps, req, { action: 'kb.update', entity: 'KbArticle', entityId: a.id, before: { visibility: cur.visibility, version: cur.currentVersion }, after: { visibility: a.visibility, version: a.currentVersion } });
    return ok(head(a));
  });

  app.post('/admin/kb/articles/:id/publish', { preHandler: manage }, async (req) => {
    const r = await guard(() => deps.kb.publish(tenantId(req), id(req)));
    await audit(deps, req, { action: 'kb.publish', entity: 'KbArticle', entityId: r.article.id, after: { version: r.article.publishedVersion, chunks: r.index.chunks, embedded: r.index.embedded } });
    return ok({ article: head(r.article), index: r.index });
  });

  app.post('/admin/kb/articles/:id/archive', { preHandler: manage }, async (req) => {
    const a = await deps.kb.archive(tenantId(req), id(req));
    await audit(deps, req, { action: 'kb.archive', entity: 'KbArticle', entityId: a.id });
    return ok(head(a));
  });

  app.post('/admin/kb/articles/:id/restore', { preHandler: manage }, async (req) => {
    const { version } = parse(z.object({ version: z.number().int().min(1) }), req.body);
    const cur = await R(req).articles.get(id(req));
    if (!cur) throw notFound('Article not found');
    const v = await R(req).articles.getVersion(cur.id, version);
    if (!v) throw notFound('Version not found');
    const a = await R(req).articles.saveContent(cur.id, { title: v.title, body: v.body, tags: v.tags, categoryId: cur.categoryId, visibility: cur.visibility, note: `Restored from version ${version}`, editedBy: principal(req).userId });
    await audit(deps, req, { action: 'kb.restore', entity: 'KbArticle', entityId: cur.id, after: { from: version, to: a?.currentVersion } });
    return ok(head(a!));
  });

  app.delete('/admin/kb/articles/:id', { preHandler: manage }, async (req) => {
    const cur = await R(req).articles.get(id(req));
    if (!cur) throw notFound('Article not found');
    await R(req).articles.delete(cur.id);
    await audit(deps, req, { action: 'kb.delete', entity: 'KbArticle', entityId: cur.id, before: { title: cur.title } });
    return ok({ deleted: true });
  });

  app.post('/admin/kb/reindex', { preHandler: manage, config: rateLimit }, async (req) => {
    const r = await guard(() => deps.kb.reindexAll(tenantId(req)));
    await audit(deps, req, { action: 'kb.reindex', entity: 'KbArticle', after: { articles: r.articles, chunks: r.chunks, embedded: r.embedded } });
    return ok(r);
  });

  // ---- categories
  const catBody = z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().uuid().nullish(), position: z.number().int().min(0).max(1000).optional() });
  app.post('/admin/kb/categories', { preHandler: manage }, async (req, reply) => {
    const b = parse(catBody, req.body);
    const all = await R(req).categories.list();
    if (b.parentId && !all.some((c) => c.id === b.parentId)) throw badRequest('Unknown parent category');
    if (all.some((c) => c.name.toLowerCase() === b.name.toLowerCase() && c.parentId === (b.parentId ?? null))) throw conflict('A category with this name already exists here');
    const c = await R(req).categories.create({ id: newId(), ...b, position: b.position ?? all.length + 1 });
    await audit(deps, req, { action: 'kb.category_create', entity: 'KbCategory', entityId: c.id, after: b });
    return reply.status(201).send(ok(c));
  });
  app.patch('/admin/kb/categories/:id', { preHandler: manage }, async (req) => {
    const b = parse(catBody.partial(), req.body);
    const all = await R(req).categories.list();
    const cur = all.find((c) => c.id === id(req));
    if (!cur) throw notFound('Category not found');
    if (b.parentId) {
      if (b.parentId === cur.id || !all.some((c) => c.id === b.parentId)) throw badRequest('Invalid parent category');
      for (let p = all.find((c) => c.id === b.parentId); p; p = all.find((c) => c.id === p!.parentId)) if (p.id === cur.id) throw badRequest('Category tree would form a loop');
    }
    const c = await R(req).categories.update(cur.id, b);
    await audit(deps, req, { action: 'kb.category_update', entity: 'KbCategory', entityId: cur.id, before: cur, after: b });
    return ok(c);
  });
  app.delete('/admin/kb/categories/:id', { preHandler: manage }, async (req) => {
    const all = await R(req).categories.list();
    const cur = all.find((c) => c.id === id(req));
    if (!cur) throw notFound('Category not found');
    if (all.some((c) => c.parentId === cur.id)) throw conflict('Category has subcategories');
    if ((await R(req).articles.list({ categoryId: cur.id, limit: 1 })).total > 0) throw conflict('Articles use this category; move them first');
    await R(req).categories.delete(cur.id);
    await audit(deps, req, { action: 'kb.category_delete', entity: 'KbCategory', entityId: cur.id, before: cur });
    return ok({ deleted: true });
  });
}
