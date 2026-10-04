import type { KbChunkRecord } from '../ports';
import { tokenize } from './text';

export interface RetrievalHit {
  articleId: string; title: string; chunkId: string; text: string; categoryId: string | null;
  score: number;
  /** Share of the query's distinct terms found in the chunk (0..1). */
  coverage: number;
  /** Cosine similarity when embeddings were used. */
  vectorSim: number | null;
}

export interface RetrieveOptions {
  /** Query embedding; when present, chunks with embeddings are also ranked by cosine similarity and the two rankings are fused. */
  queryEmbedding?: number[] | null;
  categoryId?: string | null;
}

const K1 = 1.5, B = 0.75, RRF_K = 60;

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Ranks every matching chunk: BM25 keyword scoring always, plus cosine similarity when both the query and the chunk have
 * embeddings, fused with reciprocal rank fusion. Pure and database-independent; a pgvector/ANN adapter can replace the vector
 * half later without touching callers.
 */
export function rankChunks(chunks: KbChunkRecord[], query: string, opts: RetrieveOptions = {}): RetrievalHit[] {
  const pool = opts.categoryId ? chunks.filter((c) => c.categoryId === opts.categoryId) : chunks;
  const qTerms = [...new Set(tokenize(query))];
  if (pool.length === 0 || (qTerms.length === 0 && !opts.queryEmbedding)) return [];

  const N = pool.length;
  const lens = pool.map((c) => Object.values(c.terms).reduce((s, n) => s + n, 0));
  const avg = lens.reduce((s, n) => s + n, 0) / N || 1;
  const df = new Map<string, number>();
  for (const t of qTerms) df.set(t, pool.reduce((n, c) => n + (c.terms[t] ? 1 : 0), 0));
  const bm25 = pool.map((c, i) => {
    let score = 0, matched = 0;
    for (const t of qTerms) {
      const tf = c.terms[t]; if (!tf) continue;
      matched++;
      const idf = Math.log(1 + (N - df.get(t)! + 0.5) / (df.get(t)! + 0.5));
      score += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * lens[i]) / avg)));
    }
    return { i, score, coverage: qTerms.length ? matched / qTerms.length : 0 };
  });
  const vec = opts.queryEmbedding ? pool.map((c) => (c.embedding ? cosine(opts.queryEmbedding!, c.embedding) : -1)) : null;

  const fused = new Map<number, number>();
  bm25.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 1 / (RRF_K + r + 1)));
  if (vec) {
    vec.map((sim, i) => ({ sim, i })).filter((x) => x.sim > 0).sort((a, b) => b.sim - a.sim).slice(0, 50)
      .forEach((x, r) => fused.set(x.i, (fused.get(x.i) ?? 0) + 1 / (RRF_K + r + 1)));
  }
  return [...fused.entries()].sort((a, b) => b[1] - a[1]).map(([i, score]) => ({
    articleId: pool[i].articleId, title: pool[i].title, chunkId: pool[i].id, text: pool[i].text, categoryId: pool[i].categoryId,
    score, coverage: bm25[i].coverage, vectorSim: vec && vec[i] >= 0 ? Math.round(vec[i] * 1000) / 1000 : null,
  }));
}

/** Best chunk per article, best article first. This is what search results show. */
export function retrieve(chunks: KbChunkRecord[], query: string, opts: RetrieveOptions & { limit?: number } = {}): RetrievalHit[] {
  const seen = new Set<string>(), out: RetrievalHit[] = [];
  for (const h of rankChunks(chunks, query, opts)) {
    if (seen.has(h.articleId)) continue;
    seen.add(h.articleId); out.push(h);
    if (out.length >= (opts.limit ?? 10)) break;
  }
  return out;
}

/**
 * Passages worth giving a language model: the top chunks, at most `perArticle` from one article and `articles` distinct articles.
 * A passage is only relevant if it covers enough of the question's terms (or is a strong vector match).
 */
export function topPassages(
  chunks: KbChunkRecord[], query: string,
  opts: RetrieveOptions & { articles?: number; perArticle?: number; minCoverage?: number; minVectorSim?: number } = {},
): RetrievalHit[] {
  const { articles = 4, perArticle = 2, minCoverage = 0.5, minVectorSim = 0.75 } = opts;
  const perCount = new Map<string, number>(), out: RetrievalHit[] = [];
  for (const h of rankChunks(chunks, query, opts)) {
    if (h.coverage < minCoverage && (h.vectorSim ?? 0) < minVectorSim) continue;
    const n = perCount.get(h.articleId) ?? 0;
    if (n >= perArticle || (n === 0 && perCount.size >= articles)) continue;
    perCount.set(h.articleId, n + 1); out.push(h);
  }
  return out;
}
