import type { Env, Token } from 'markdown-it';

import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import mark from 'markdown-it-mark';
import sub from 'markdown-it-sub';
import sup from 'markdown-it-sup';
import taskLists from 'markdown-it-task-lists';

interface Heading {
  children: Heading[];
  id: string;
  level: number;
  text: string;
}

interface RenderContext extends Env {
  docId: string;
  fullWidthTables: boolean;
  headings: Heading[];
  prefix: string;
}

const parser = new MarkdownIt({ breaks: false, html: true, linkify: true })
  .use(mark)
  .use(sub)
  .use(sup)
  .use(footnote)
  .use(taskLists);

for (const type of ['table_open', 'table_close']) {
  parser.renderer.rules[type] = (tokens, index, options, env, renderer) => {
    const tag = renderer.renderToken(tokens, index, options);
    if (!env?.fullWidthTables) return tag;
    return type === 'table_open'
      ? `<div class="markdown-table-scroll">${tag}`
      : `${tag}</div>\n`;
  };
}

// Preserve table alignment without allowing arbitrary inline styles through sanitization.
for (const type of ['th_open', 'td_open']) {
  parser.renderer.rules[type] = (tokens, index, options, _env, renderer) => {
    const token = tokens[index]!;
    const alignment = String(token.attrGet('style') ?? '').match(/^text-align:(left|center|right)$/);
    if (alignment) {
      token.attrs = token.attrs?.filter(([name]) => name !== 'style') ?? null;
      token.attrSet('align', alignment[1]!);
    }
    return renderer.renderToken(tokens, index, options);
  };
}

function headingText(tokens: Token[]): string {
  return tokens.map((token) => {
    if (token.type === 'image') return headingText(token.children ?? []);
    if (token.type === 'softbreak' || token.type === 'hardbreak') return ' ';
    return token.type === 'text' || token.type === 'code_inline' ? token.content : '';
  }).join('');
}

function slugify(text: string) {
  return text.trim().toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, '-') || 'section';
}

// A block token keeps literal markers in code, escaped text and inline prose intact.
parser.block.ruler.before('paragraph', 'review_toc', (state, startLine, _endLine, silent) => {
  const start = state.bMarks[startLine]! + state.tShift[startLine]!;
  const line = state.src.slice(start, state.eMarks[startLine]);
  if (state.sCount[startLine]! - state.blkIndent >= 4 || !/^\[toc\]\s*$/i.test(line)) return false;
  if (!silent) {
    const token = state.push('review_toc', '', 0);
    token.block = true;
    token.map = [startLine, startLine + 1];
    state.line = startLine + 1;
  }
  return true;
}, { alt: ['paragraph'] });

parser.core.ruler.push('review_headings', (state) => {
  const context = state.env as RenderContext;
  const ids = new Set<string>();
  const targets = new Map<string, string>();

  state.tokens.forEach((token, index) => {
    if (token.type !== 'heading_open') return;
    const text = headingText(state.tokens[index + 1]?.children ?? []);
    const base = slugify(text);
    let slug = base;
    let suffix = 0;
    while (ids.has(slug)) slug = `${base}-${++suffix}`;
    ids.add(slug);
    const id = `${context.prefix}-heading-${slug}`;
    targets.set(slug, id);
    token.attrSet('id', id);
    token.attrSet('tabindex', '-1');
    context.headings.push({ children: [], id, level: Number(token.tag.slice(1)), text });
  });

  // Rewrite source links as well as generated TOC links into this document's namespace.
  for (const token of state.tokens) {
    for (const inline of token.children ?? []) {
      const href = inline.type === 'link_open' ? inline.attrGet('href') : null;
      if (typeof href !== 'string' || !href.startsWith('#')) continue;
      try {
        const target = targets.get(decodeURIComponent(href.slice(1)));
        if (target) inline.attrSet('href', `#${target}`);
      } catch {
        // Malformed fragments remain inert rather than interrupting the whole preview.
      }
    }
  }
});

parser.renderer.rules.review_toc = (_tokens, _index, _options, environment) => {
  const env = environment as RenderContext;
  if (env.headings.length === 0) return '';
  const root: Heading = { children: [], id: '', level: 0, text: '' };
  const stack = [root];
  for (const heading of env.headings) {
    const node = { ...heading, children: [] };
    while (stack.at(-1)!.level >= node.level) stack.pop();
    stack.at(-1)!.children.push(node);
    stack.push(node);
  }
  const escape = parser.utils.escapeHtml;
  const list = (headings: Heading[]): string => `<ul>${headings.map((heading) =>
    `<li><a href="#${escape(heading.id)}">${escape(heading.text)}</a>${heading.children.length ? list(heading.children) : ''}</li>`,
  ).join('')}</ul>`;
  return `<nav class="markdown-toc" aria-label="目录">${list(root.children)}</nav>\n`;
};

/** Parse Markdown once per render; the consumer must sanitize the resulting HTML. */
export function renderMarkdown(markdown: string, prefix: string, fullWidthTables = false): string {
  return parser.render(markdown, { docId: prefix, fullWidthTables, headings: [], prefix } satisfies RenderContext);
}
