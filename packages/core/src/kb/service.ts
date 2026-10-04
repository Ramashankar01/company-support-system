import { newId } from '../crypto';
import { badRequest, notFound } from '../errors';
import { emitEvent } from '../integrations';
import type { AiService, KnowledgeSource } from '../ai/service';
import type { DataStore, KbArticleRecord, KbChunkRecord } from '../ports';
import { chunkMarkdown, slugify, termFrequencies } from './text';
import { retrieve, topPassages, type RetrievalHit } from './retrieval';

const CHUNK_CAP = 20_000;

export interface SearchResult { articleId: string; title: string; snippet: string; categoryId: string | null; score: number }
export interface AskResult {
  answer: string; grounded: boolean; model: string | null;
  sources: { articleId: string; title: string; snippet: string }[];
}
export interface IndexResult { chunks: number; embedded: boolean; warning: string | null }

const snippet = (text: string, n = 220) => (text.length > n ? `${text.slice(0, n).trimEnd()}…` : text);

/**
 * Knowledge-base use cases on top of the storage and AI ports: publishing (which builds the search index), search,
 * and grounded question answering. Visibility is enforced here: callers say whether internal articles may be seen,
 * and only chunks of published, permitted articles are ever searched or sent to a language model.
 */
export class KbService {
  constructor(private store: DataStore, private ai: AiService) {}

  /** Unique slug within the tenant, derived from the title. */
  async uniqueSlug(tenantId: string, title: string): Promise<string> {
    const repos = this.store.forTenant(tenantId).kb.articles;
    const base = slugify(title);
    for (let i = 0; i < 50; i++) {
      const slug = i === 0 ? base : `${base}-${i + 1}`;
      if (!(await repos.getBySlug(slug))) return slug;
    }
    return `${base}-${newId().slice(0, 8)}`;
  }

  /** Rebuilds the search index for one article from its PUBLISHED content. Draft edits are never indexed. */
  async index(tenantId: string, a: KbArticleRecord): Promise<IndexResult> {
    const repos = this.store.forTenant(tenantId).kb.chunks;
    if (a.status !== 'published' || a.publishedBody === null || a.publishedTitle === null) {
      await repos.deleteForArticle(a.id);
      return { chunks: 0, embedded: false, warning: null };
    }
    const title = a.publishedTitle;
    const parts = chunkMarkdown(a.publishedBody);
    // the title and heading are part of what makes a passage findable
    const inputs = parts.map((c) => ({ idx: c.idx, text: c.heading ? `${c.heading}\n${c.text}` : c.text, terms: termFrequencies(`${title} ${c.heading} ${c.text}`) }));
    let vectors: number[][] | null = null, warning: string | null = null;
    try { vectors = await this.ai.embedTexts(tenantId, inputs.map((c) => `${title}\n${c.text}`)); }
    catch (e) { warning = `Embeddings failed (${(e as Error).message}); the article is searchable by keywords only.`; }
    await repos.replaceForArticle(
      { articleId: a.id, title, visibility: a.visibility, categoryId: a.categoryId },
      inputs.map((c, i) => ({ ...c, embedding: vectors?.[i] ?? null })),
    );
    return { chunks: inputs.length, embedded: !!vectors, warning };
  }

  async publish(tenantId: string, id: string): Promise<{ article: KbArticleRecord; index: IndexResult }> {
    const repos = this.store.forTenant(tenantId).kb.articles;
    const cur = await repos.get(id);
    if (!cur) throw notFound('Article not found');
    if (!cur.body.trim()) throw badRequest('An article needs content before it can be published');
    const article = (await repos.publish(id, cur.currentVersion))!;
    const index = await this.index(tenantId, article);
    await emitEvent(this.store, tenantId, 'kb.article_published', { id: article.id, slug: article.slug, title: article.publishedTitle, visibility: article.visibility });
    return { article, index };
  }

  async archive(tenantId: string, id: string): Promise<KbArticleRecord> {
    const repos = this.store.forTenant(tenantId).kb;
    const a = await repos.articles.archive(id);
    if (!a) throw notFound('Article not found');
    await repos.chunks.deleteForArticle(id);
    return a;
  }

  /** Re-chunks and re-embeds every published article (e.g. after turning embeddings on). */
  async reindexAll(tenantId: string) {
    const repos = this.store.forTenant(tenantId).kb.articles;
    let articles = 0, chunks = 0, embedded = 0; const warnings: string[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repos.list({ status: 'published', limit: 100, offset });
      for (const a of page.items) {
        const r = await this.index(tenantId, a);
        articles++; chunks += r.chunks; if (r.embedded) embedded += r.chunks; if (r.warning) warnings.push(`${a.title}: ${r.warning}`);
      }
      if (offset + 100 >= page.total) break;
    }
    return { articles, chunks, embedded, warnings: warnings.slice(0, 10) };
  }

  private async loadChunks(tenantId: string, includeInternal: boolean): Promise<KbChunkRecord[]> {
    return this.store.forTenant(tenantId).kb.chunks.searchable(includeInternal, CHUNK_CAP);
  }

  /** The question as a vector, only if the index has vectors and an embedding model is configured. Any failure means keyword-only. */
  private async queryVector(tenantId: string, chunks: KbChunkRecord[], q: string): Promise<number[] | null> {
    if (!chunks.some((c) => c.embedding)) return null;
    try { return (await this.ai.embedTexts(tenantId, [q]))?.[0] ?? null; } catch { return null; }
  }

  async search(tenantId: string, query: string, o: { includeInternal: boolean; categoryId?: string | null; limit?: number }): Promise<SearchResult[]> {
    const chunks = await this.loadChunks(tenantId, o.includeInternal);
    const queryEmbedding = await this.queryVector(tenantId, chunks, query);
    return retrieve(chunks, query, { queryEmbedding, categoryId: o.categoryId, limit: o.limit ?? 10 })
      .map((h) => ({ articleId: h.articleId, title: h.title, snippet: snippet(h.text), categoryId: h.categoryId, score: Math.round(h.score * 1000) / 1000 }));
  }

  /** Passages for context (replies, answers): relevant enough to cite, from permitted articles only. */
  async passages(tenantId: string, query: string, o: { includeInternal: boolean; articles?: number; perArticle?: number; minCoverage?: number }): Promise<RetrievalHit[]> {
    const chunks = await this.loadChunks(tenantId, o.includeInternal);
    const queryEmbedding = await this.queryVector(tenantId, chunks, query);
    return topPassages(chunks, query, { queryEmbedding, ...o });
  }

  async contextForTicket(tenantId: string, ticketText: string, includeInternal: boolean): Promise<KnowledgeSource[]> {
    const hits = await this.passages(tenantId, ticketText, { includeInternal, articles: 3, perArticle: 1, minCoverage: 0.3 });
    return hits.map((h) => ({ title: h.title, text: h.text }));
  }

  /**
   * Answers a question from the knowledge base. If nothing relevant is found the model is NOT called, so it cannot make something up.
   * Sources shown to the asker are the articles the answer cited (or, if it cited none, the related articles it was given).
   */
  async ask(tenantId: string, question: string, o: { includeInternal: boolean }): Promise<AskResult> {
    const q = question.trim();
    if (q.length < 3) throw badRequest('Ask a question of at least 3 characters');
    await this.ai.resolve(tenantId, 'knowledge_search'); // 409 with a clear message if AI or the feature is off
    const hits = await this.passages(tenantId, q, { includeInternal: o.includeInternal });
    if (hits.length === 0) {
      return { answer: 'I could not find anything about that in our help articles. Please contact support and we will help you.', grounded: false, model: null, sources: [] };
    }
    const r = await this.ai.answerFromKnowledge(tenantId, q, hits.map((h) => ({ title: h.title, text: h.text })));
    const pick = (r.cited.length ? r.cited.map((n) => hits[n - 1]) : hits).filter(Boolean);
    const seen = new Set<string>();
    const sources = pick.filter((h) => !seen.has(h.articleId) && seen.add(h.articleId)).map((h) => ({ articleId: h.articleId, title: h.title, snippet: snippet(h.text, 160) }));
    return { answer: r.answer, grounded: r.cited.length > 0, model: r.model, sources };
  }
}

