import { describe, expect, it } from 'vitest';

import { renderMarkdown } from '#/lib/markdown-render';

function documentFor(markdown: string, prefix = 'review') {
  const container = document.createElement('div');
  container.innerHTML = renderMarkdown(markdown, prefix);
  return container;
}

describe('review Markdown rendering', () => {
  it('opts into scrollable tables without changing the default rendering', () => {
    const source = '| 市场 | 变化 |\n|---|---:|\n| A股 | +1% |';
    const doc = document.createElement('div');
    doc.innerHTML = renderMarkdown(source, 'review', true);
    expect(doc.querySelector('.markdown-table-scroll > table td')?.textContent).toBe('A股');
    expect(doc.querySelector('.markdown-table-scroll td[align="right"]')?.textContent).toBe('+1%');
    expect(documentFor(source).querySelector('.markdown-table-scroll')).toBeNull();
  });

  it('supports highlights containing bold text and links, and sub/superscripts', () => {
    const doc = documentFor('==**重点**与[来源](https://example.com)== H~2~O x^2^');
    expect(doc.querySelector('mark strong')?.textContent).toBe('重点');
    expect(doc.querySelector('mark a')?.getAttribute('href')).toBe('https://example.com');
    expect(doc.querySelector('sub')?.textContent).toBe('2');
    expect(doc.querySelector('sup')?.textContent).toBe('2');
  });

  it('leaves code, escaped delimiters and incomplete highlights literal', () => {
    const doc = documentFor('`==行内==`\n\n```md\n==代码==\n[toc]\n```\n\n\\=\\=转义\\=\\=\n\n==未闭合');
    expect(doc.querySelector('mark')).toBeNull();
    expect(doc.querySelector('nav')).toBeNull();
    expect(doc.querySelector('pre code')?.textContent).toContain('[toc]');
    expect(doc.textContent).toContain('==转义==');
    expect(doc.textContent).toContain('==未闭合');
  });

  it('builds a nested case-insensitive TOC with unique Chinese heading targets', () => {
    const doc = documentFor('前言\n[ToC]\n\n# **市场**\n\n### 子项\n\n## 市场\n\n## 市场-1\n\n[查看](#市场)');
    const headings = [...doc.querySelectorAll('h1,h2,h3')];
    const ids = headings.map((heading) => heading.id);
    expect(new Set(ids).size).toBe(4);
    expect(doc.querySelector('nav a')?.textContent).toBe('市场');
    expect(doc.querySelector('nav li ul li a')?.textContent).toBe('子项');
    for (const link of doc.querySelectorAll('nav a')) {
      expect(ids).toContain(link.getAttribute('href')?.slice(1));
    }
    expect([...doc.querySelectorAll('a')].find((a) => a.textContent === '查看')?.hash).toBe(`#${ids[0]}`);
  });

  it('does not treat escaped, inline or code TOC markers as a directory', () => {
    const doc = documentFor('正文 [toc]\n\n`[toc]`\n\n\\[toc]\n\n# 标题');
    expect(doc.querySelector('nav')).toBeNull();
  });

  it('isolates heading and footnote IDs between document instances', () => {
    const source = '# 市场\n\n说明[^注]\n\n[^注]: **脚注内容**';
    const first = documentFor(source, 'first');
    const second = documentFor(source, 'second');
    const firstIds = [...first.querySelectorAll('[id]')].map((el) => el.id);
    const secondIds = [...second.querySelectorAll('[id]')].map((el) => el.id);
    expect(firstIds.length).toBeGreaterThanOrEqual(3);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
    expect(first.querySelector('.footnote-item strong')?.textContent).toBe('脚注内容');
    for (const link of first.querySelectorAll('a[href^="#"]')) {
      expect(firstIds).toContain(link.getAttribute('href')?.slice(1));
    }
  });

  it('preserves tables, readonly tasks, strikethrough, links and images', () => {
    const doc = documentFor('| 市场 | 变化 |\n|---|---:|\n| A股 | +1% |\n\n- [x] 已完成\n- [ ] 待处理\n\n~~删除~~ [链接](https://example.com) ![截图](https://example.com/chart.png)');
    expect(doc.querySelector('td')?.textContent).toBe('A股');
    expect(doc.querySelectorAll('td')[1]?.getAttribute('align')).toBe('right');
    expect(doc.querySelectorAll('input[disabled]')).toHaveLength(2);
    expect(doc.querySelectorAll('input[checked]')).toHaveLength(1);
    expect(doc.querySelector('s')?.textContent).toBe('删除');
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('https://example.com/chart.png');
  });

  it('preserves soft line breaks and handles empty documents', () => {
    expect(renderMarkdown('', 'empty')).toBe('');
    expect(documentFor('[toc]').querySelector('nav')).toBeNull();
    expect(documentFor('第一行\n第二行').querySelector('br')).toBeNull();
  });
});
