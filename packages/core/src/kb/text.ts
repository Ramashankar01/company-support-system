/* Text utilities for the knowledge base: slugs, Markdown -> plain text, chunking and a small language-light tokenizer. */

const STOP = new Set(('a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or our so than that the their them then there these they this to up us was we were what when where which who will with you your now just please should could would also about any some been being did am hello hi thanks thank get got need want').split(' '));

/** Lowercase word tokens with a very light stemmer. Good enough for English-like text; other languages still match exact words. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

export function stem(w: string): string {
  let s = w;
  if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 6 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 5 && s.endsWith('ed')) s = s.slice(0, -2);
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

export function termFrequencies(text: string): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const t of tokenize(text)) tf[t] = (tf[t] ?? 0) + 1;
  return tf;
}

export function slugify(title: string): string {
  const s = title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return s || 'article';
}

/** Markdown with the syntax removed, for embeddings and snippets. Links keep their text; code keeps its content. */
export function markdownToText(md: string): string {
  return md
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface Chunk { idx: number; heading: string; text: string }

/**
 * Splits an article into passages of roughly `target` characters, along headings and paragraphs, never across a heading.
 * Each chunk remembers its heading so the answer can say where it came from.
 */
export function chunkMarkdown(md: string, target = 700, max = 1000): Chunk[] {
  const sections: { heading: string; paras: string[] }[] = [{ heading: '', paras: [] }];
  for (const block of md.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const m = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(block.split('\n')[0]);
    if (m && block.split('\n').length === 1) { sections.push({ heading: markdownToText(m[1]), paras: [] }); continue; }
    const text = markdownToText(block);
    if (text) sections[sections.length - 1].paras.push(text);
  }

  const chunks: Chunk[] = [];
  const push = (heading: string, text: string) => { if (text.trim()) chunks.push({ idx: chunks.length, heading, text: text.trim() }); };
  for (const sec of sections) {
    let buf = '';
    for (const para of sec.paras) {
      // an over-long paragraph is cut at sentence boundaries
      const pieces = para.length <= max ? [para] : para.match(/[^.!?\n]+[.!?]*\s*/g) ?? [para];
      for (const piece of pieces) {
        if (buf && buf.length + piece.length > target) { push(sec.heading, buf); buf = ''; }
        buf += (buf ? '\n' : '') + piece;
        if (buf.length > max) { for (let i = 0; i < buf.length; i += max) push(sec.heading, buf.slice(i, i + max)); buf = ''; }
      }
    }
    push(sec.heading, buf);
  }
  return chunks;
}
