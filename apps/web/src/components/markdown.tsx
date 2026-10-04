import { Fragment, type CSSProperties, type ReactNode } from 'react';

/**
 * Minimal, safe Markdown renderer. It builds React elements directly (never raw HTML, never dangerouslySetInnerHTML), so article text
 * cannot inject markup or scripts. Links are limited to http(s), mailto and site-relative paths; images are shown as their alt text.
 *
 * The block parser is written so that every pass consumes at least one line: a malformed document can produce odd output but can
 * never hang the tab (this renderer also runs on every keystroke in the article editor's live preview).
 */

/** Longest document the renderer will format. The API accepts 50 000 characters; the live preview may hold more while someone pastes. */
const MAX_CHARS = 100_000;

export type LinkKind = 'web' | 'mail' | 'site';

/**
 * Decides whether a URL from an article may become a link, and what kind it is. Returns null for anything else.
 * - Backslashes are refused everywhere: browsers read "/\evil.example" as "//evil.example" (off-site), and "\" is a "/" in web URLs.
 * - Site-relative links must start with a single "/" ("//host" is protocol-relative and leaves the site).
 * - Control characters and whitespace are refused (browsers silently strip some of them, which can hide a scheme).
 */
export function classifyUrl(raw: string): LinkKind | null {
  const u = raw.trim();
  if (!u || u.length > 2000) return null;
  if (/[\u0000-\u0020\u007f-\u009f\\\u2028\u2029]/.test(u)) return null;
  if (/^https?:\/\/[^/?#]/i.test(u)) {
    try {
      const p = new URL(u);
      return (p.protocol === 'http:' || p.protocol === 'https:') && p.hostname && !p.username && !p.password ? 'web' : null;
    } catch { return null; }
  }
  if (/^mailto:[^?#]+/i.test(u)) return 'mail';
  if (u.startsWith('/') && !u.startsWith('//')) return 'site';
  return null;
}

/** Bounded quantifiers keep a hostile line such as "[[[[[[…" from making the inline pass quadratic. */
const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(!?\[[^\][]{0,200}\]\([^)\s]{0,1000}\))/g;
const LINK = /^(!?)\[([^\][]*)\]\(([^)\s]*)\)$/;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = new RegExp(INLINE.source, 'g');
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0], key = `${keyBase}-${i++}`;
    if (m[1]) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    else {
      const link = LINK.exec(tok);
      if (!link) out.push(tok);
      else if (link[1]) out.push(link[2] ?? ''); // image: alt text only
      else {
        const url = link[3] ?? '', label = link[2] || url, kind = classifyUrl(url);
        if (kind === 'web') out.push(<a key={key} href={url} target="_blank" rel="noopener noreferrer nofollow">{label}</a>);
        else if (kind === 'mail') out.push(<a key={key} href={url} rel="noopener noreferrer nofollow">{label}</a>);
        else if (kind === 'site') out.push(<a key={key} href={url}>{label}</a>);
        else out.push(label); // not a link we trust: show the text only
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/* ------------------------------------------------------------------------------------------------ block parser */

export type Block =
  | { t: 'code'; text: string }
  | { t: 'h'; level: number; text: string }
  | { t: 'list'; ordered: boolean; items: string[] }
  | { t: 'quote'; text: string }
  | { t: 'p'; lines: string[] };

// These are the only tests used to decide what a line is, both to start a block and to end a paragraph, so the two can never disagree.
// ([\s\S]* rather than .* : "." refuses line terminators and a line that matched nowhere used to stall the parser.)
const HEADING = /^(#{1,6})\s+([\s\S]*)$/;
const UL = /^\s*[-*+]\s+/;
const OL = /^\s*\d+[.)]\s+/;
const QUOTE = /^\s*>\s?/;
const FENCE = /^```/;
const startsBlock = (line: string) => HEADING.test(line) || FENCE.test(line) || UL.test(line) || OL.test(line) || QUOTE.test(line);

export function parseBlocks(source: string): Block[] {
  // One kind of line break only. "\r", U+2028 and U+2029 end a line for the browser but not for "$" and ".", which is what used to loop forever.
  const text = (source.length > MAX_CHARS ? source.slice(0, MAX_CHARS) : source).replace(/\r\n|\r|\u2028|\u2029|\u0085/g, '\n');
  const lines = text.split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const before = i;
    const line = lines[i] ?? '';
    let h: RegExpExecArray | null;
    if (!line.trim()) {
      i++;
    } else if (FENCE.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) code.push(lines[i++] ?? '');
      i++; // the closing fence (or one past the end when it is missing)
      blocks.push({ t: 'code', text: code.join('\n') });
    } else if ((h = HEADING.exec(line))) {
      const body = (h[2] ?? '').replace(/\s+#+\s*$/, '').trim();
      if (body) blocks.push({ t: 'h', level: Math.min(6, (h[1] ?? '#').length + 1), text: body }); // the page title is the h1, so body headings start at h2
      i++;
    } else if (UL.test(line) || OL.test(line)) {
      const marker = OL.test(line) ? OL : UL;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i] ?? '')) items.push((lines[i++] ?? '').replace(marker, ''));
      blocks.push({ t: 'list', ordered: marker === OL, items });
    } else if (QUOTE.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) quote.push((lines[i++] ?? '').replace(QUOTE, ''));
      blocks.push({ t: 'quote', text: quote.join(' ') });
    } else {
      const para: string[] = [line];
      i++; // the first line is always taken, whatever it looks like
      while (i < lines.length && (lines[i] ?? '').trim() && !startsBlock(lines[i] ?? '')) para.push(lines[i++] ?? '');
      blocks.push({ t: 'p', lines: para });
    }
    if (i <= before) i = before + 1; // belt and braces: every pass must make progress
  }
  if (source.length > MAX_CHARS) blocks.push({ t: 'p', lines: ['… (the rest of this text is not shown)'] });
  return blocks;
}

/* ------------------------------------------------------------------------------------------------ rendering */

const HEADING_STYLE: Record<number, CSSProperties> = {
  2: { margin: '24px 0 8px', fontSize: 19 },
  3: { margin: '20px 0 6px', fontSize: 16 },
  4: { margin: '16px 0 6px', fontSize: 15 },
  5: { margin: '14px 0 4px', fontSize: 14 },
  6: { margin: '14px 0 4px', fontSize: 13 },
};

function renderBlock(b: Block, k: number): ReactNode {
  switch (b.t) {
    case 'code':
      return <pre key={k} tabIndex={0}><code>{b.text}</code></pre>;
    case 'h': {
      const Tag = `h${b.level}` as 'h2';
      return <Tag key={k} style={HEADING_STYLE[b.level]}>{inline(b.text, `h${k}`)}</Tag>;
    }
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul';
      return <Tag key={k} style={{ paddingLeft: 22, margin: '8px 0' }}>{b.items.map((t, n) => <li key={n}>{inline(t, `l${k}-${n}`)}</li>)}</Tag>;
    }
    case 'quote':
      return <blockquote key={k}>{inline(b.text, `q${k}`)}</blockquote>;
    case 'p':
      return <p key={k} style={{ margin: '8px 0' }}>{b.lines.map((t, n) => <Fragment key={n}>{n > 0 && ' '}{inline(t, `p${k}-${n}`)}</Fragment>)}</p>;
  }
}

export function Markdown({ source }: { source: string }) {
  return <div className="md">{parseBlocks(source).map(renderBlock)}</div>;
}
