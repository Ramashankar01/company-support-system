import { describe, expect, it } from 'vitest';
import { chunkMarkdown, markdownToText, slugify, stem, termFrequencies, tokenize } from '../src/kb/text';
import { cosine, rankChunks, retrieve, topPassages } from '../src/kb/retrieval';
import type { KbChunkRecord } from '../src/ports';

let n = 0;
/** Builds searchable chunks the way KbService.index does. */
function chunksOf(articleId: string, title: string, md: string, o: { visibility?: string; category?: string | null; embed?: (t: string) => number[] | null } = {}): KbChunkRecord[] {
  return chunkMarkdown(md).map((c) => {
    const text = c.heading ? `${c.heading}\n${c.text}` : c.text;
    return { id: `c${++n}`, articleId, idx: c.idx, text, terms: termFrequencies(`${title} ${c.heading} ${c.text}`), embedding: o.embed ? o.embed(text) : null, title, visibility: o.visibility ?? 'public', categoryId: o.category ?? null };
  });
}

describe('text utilities', () => {
  it('tokenizes with stop-word removal and light stemming so word forms match', () => {
    expect(tokenize('The prices were charged twice!')).toEqual(tokenize('price charge twice'));
    expect(stem('refunds')).toBe(stem('refund'));
    expect(stem('payments')).toBe('payment');
    expect(tokenize('Café résumé')).toEqual(['cafe', 'resum']); // accents folded
    expect(tokenize('a an the of')).toEqual([]);
  });
  it('slugifies safely', () => {
    expect(slugify('How do I reset my password?')).toBe('how-do-i-reset-my-password');
    expect(slugify('   !!!   ')).toBe('article');
    expect(slugify('Ünïcode & <script>alert(1)</script>')).toBe('unicode-script-alert-1-script');
  });
  it('strips Markdown to plain text', () => {
    const t = markdownToText('# Title\n\n**Bold** and [a link](https://x.test) with `code`.\n\n- one\n- two\n\n```js\nlet a = 1;\n```');
    expect(t).toContain('Bold and a link with code.');
    expect(t).toContain('one\ntwo');
    expect(t).toContain('let a = 1;');
    expect(t).not.toMatch(/[#*`\[\]]|https:/);
  });
  it('chunks along headings, keeps headings with their text and splits very long paragraphs', () => {
    const md = '# Refunds\n\nRefunds take five days.\n\n## Cards\n\nCard refunds go back to the card.\n\n## Cash\n\nCash refunds are paid in store.';
    const c = chunkMarkdown(md);
    expect(c.map((x) => x.heading)).toEqual(['Refunds', 'Cards', 'Cash']);
    expect(c[1].text).toContain('Card refunds');
    expect(c.every((x) => !x.text.includes('#'))).toBe(true);
    const long = chunkMarkdown(`# Long\n\n${'This is a sentence about delivery. '.repeat(120)}`);
    expect(long.length).toBeGreaterThan(3);
    expect(Math.max(...long.map((x) => x.text.length))).toBeLessThanOrEqual(1000);
    expect(chunkMarkdown('')).toEqual([]);
  });
});

describe('keyword ranking (BM25)', () => {
  const all = [
    ...chunksOf('refund', 'How refunds work', '# Refunds\n\nRefunds for card payments take five working days. Contact support if a refund is late.'),
    ...chunksOf('shipping', 'Shipping times', '# Delivery\n\nStandard delivery takes three days. Express delivery arrives next day.'),
    ...chunksOf('password', 'Reset your password', '# Password\n\nUse the forgot password link on the sign in page to reset your password by email.'),
  ];
  it('ranks the right article first and returns one best chunk per article', () => {
    const hits = retrieve(all, 'when will my refund arrive');
    expect(hits[0].articleId).toBe('refund');
    expect(new Set(hits.map((h) => h.articleId)).size).toBe(hits.length);
    expect(retrieve(all, 'forgot password email')[0].articleId).toBe('password');
    expect(retrieve(all, 'express delivery')[0].articleId).toBe('shipping');
  });
  it('matches word forms and weights the title', () => {
    expect(retrieve(all, 'refunded payments')[0].articleId).toBe('refund');
    const titled = chunksOf('t', 'Warranty claims', 'Bring the receipt.');
    expect(retrieve([...all, ...titled], 'warranty')[0].articleId).toBe('t');
  });
  it('returns nothing for unrelated, empty or stop-word-only queries', () => {
    expect(retrieve(all, 'quantum chromodynamics')).toEqual([]);
    expect(retrieve(all, '')).toEqual([]);
    expect(retrieve(all, 'the of and')).toEqual([]);
    expect(retrieve([], 'refund')).toEqual([]);
  });
  it('restricts to a category when asked', () => {
    const a = chunksOf('a', 'Billing refunds', 'Refund rules for billing.', { category: 'billing' });
    const b = chunksOf('b', 'Store refunds', 'Refund rules for stores.', { category: 'stores' });
    expect(retrieve([...a, ...b], 'refund rules', { categoryId: 'stores' }).map((h) => h.articleId)).toEqual(['b']);
  });
});

describe('answer passages', () => {
  const all = [
    ...chunksOf('refund', 'How refunds work', '# Timing\n\nRefunds for card payments take five working days.\n\n# Late refunds\n\nIf a refund is late, contact support with your order number.'),
    ...chunksOf('shipping', 'Shipping times', 'Standard delivery takes three days.'),
  ];
  it('requires enough of the question to be covered, so weak matches never reach the model', () => {
    expect(topPassages(all, 'how long does a card refund take').length).toBeGreaterThan(0);
    expect(topPassages(all, 'refund spaceship teleportation warp drive')).toEqual([]); // 1 of 4 terms matched
    expect(topPassages(all, 'tell me a joke')).toEqual([]);
  });
  it('limits passages per article and articles overall', () => {
    const p = topPassages(all, 'refund late support card payments', { perArticle: 1 });
    expect(p.filter((x) => x.articleId === 'refund')).toHaveLength(1);
    const many = Array.from({ length: 8 }, (_, i) => chunksOf(`a${i}`, `Refund policy ${i}`, 'Refund policy details for customers.')).flat();
    expect(new Set(topPassages(many, 'refund policy', { articles: 3 }).map((x) => x.articleId)).size).toBe(3);
  });
});

describe('hybrid retrieval with vectors', () => {
  it('cosine similarity behaves', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 0], [1, 0, 0])).toBe(0); // dimension mismatch is ignored, not trusted
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
  it('lets a semantic match surface when the wording differs, and fuses with keywords', () => {
    // "cancel" and "terminate" share no words but mean the same; the vectors say so
    const vec = (t: string) => (/terminate/i.test(t) ? [1, 0.1, 0] : /delivery/i.test(t) ? [0, 1, 0] : [0, 0, 1]);
    const all = [...chunksOf('terminate', 'Ending your plan', 'You can terminate your subscription at any time.', { embed: vec }), ...chunksOf('delivery', 'Delivery', 'Standard delivery takes three days.', { embed: vec })];
    expect(retrieve(all, 'how do I cancel my subscription')[0]?.articleId).not.toBe('delivery'); // keywords alone: only "subscription" overlaps
    const hybrid = rankChunks(all, 'how do I cancel', { queryEmbedding: [1, 0, 0] });
    expect(hybrid[0].articleId).toBe('terminate');
    expect(hybrid[0].vectorSim).toBeGreaterThan(0.9);
    // chunks without embeddings still compete on keywords
    const mixed = [...all, ...chunksOf('plain', 'Cancel guide', 'How to cancel an order.')];
    expect(rankChunks(mixed, 'cancel', { queryEmbedding: [1, 0, 0] }).map((h) => h.articleId)).toContain('plain');
    // a strong vector match alone can qualify a passage for answering
    expect(topPassages(all, 'cancel', { queryEmbedding: [1, 0, 0] }).map((h) => h.articleId)).toEqual(['terminate']);
  });
});
