import type { Locator } from '@playwright/test';

import { expect, test } from '@playwright/test';

async function expectFullWidthTables(markdown: Locator) {
  const metrics = await markdown.evaluate((article) => {
    const wrappers = [...article.querySelectorAll<HTMLElement>('.markdown-table-scroll')];
    return {
      width: article.getBoundingClientRect().width,
      clientWidth: article.clientWidth,
      scrollWidth: article.scrollWidth,
      tables: wrappers.map((wrapper) => ({
        width: wrapper.getBoundingClientRect().width,
        clientWidth: wrapper.clientWidth,
        scrollWidth: wrapper.scrollWidth,
        tableWidth: wrapper.querySelector('table')!.getBoundingClientRect().width,
      })),
    };
  });
  expect(metrics.tables).toHaveLength(2);
  expect(Math.abs(metrics.tables[0]!.tableWidth - metrics.width)).toBeLessThanOrEqual(1);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  for (const table of metrics.tables) {
    expect(Math.abs(table.width - metrics.width)).toBeLessThanOrEqual(1);
  }
  expect(metrics.tables[1]!.scrollWidth).toBeGreaterThan(metrics.tables[1]!.clientWidth);
  const wide = markdown.locator('.markdown-table-scroll').last();
  const endReached = await wide.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    return Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft) <= 1;
  });
  expect(endReached).toBe(true);
}

const sessionUser = {
  loggedIn: true,
  user: { role: 'user', username: 'admin' },
};

const review = {
  id: 'review-1',
  kind: 'daily',
  slug: '2026-08-26',
  title: '2026年8月26日（周二）多市场复盘',
  dateLabel: '2026-08-26',
  content: [
    '# 2026年8月26日（周二）多市场复盘',
    '',
    '2026-08-26',
    '',
    '## 2026年8月26日（周三）多市场复盘',
    '',
    '- 头号主线：英伟达+美债 → 油价两连跌',
    '',
    '> 黄金小结：地缘冲突升级反成利空。',
    '',
    '| 指数 | 收盘 | 涨跌幅 |',
    '|------|---:|---:|',
    '| 上证指数 | 3912.52 | +0.59% |',
  ].join('\n'),
};

test.describe('markdown document rendering', () => {
  test('renders markdown headings as h1/h2, not literal # text', async ({ page }) => {
    await page.route('**/api/auth/session', async (route) => {
      await route.fulfill({ json: sessionUser });
    });
    await page.route('**/api/reviews/daily/2026-08-26', async (route) => {
      await route.fulfill({ json: review });
    });

    await page.goto('/report/daily/2026-08-26', { waitUntil: 'networkidle' });

    await page.waitForSelector('.markdown-document');
    await expect(page.locator('.markdown-table-scroll')).toHaveCount(1);

    const html = await page.evaluate(
      () => document.querySelector('.markdown-document')?.innerHTML ?? '',
    );

    // Headings must become real elements, not literal markdown markers.
    expect(html).toMatch(/<h1\s[^>]*id=/);
    expect(html).toContain('</h1>');
    expect(html).toMatch(/<h2\s[^>]*id=/);
    expect(html).toContain('<blockquote>');
    expect(html).toContain('<table>');
    expect(html).not.toContain('# 2026年8月26日');
    expect(html).not.toContain('## 2026年8月26日');
  });

  for (const kind of ['daily', 'weekly']) {
    test(`renders Typora text and local navigation in ${kind} reading and preview`, async ({ page }, testInfo) => {
      const content = [
        '[toc]',
        '# 市场概览',
        '领跌：==激光产业==；==美国中期选举11月3日举行==。H~2~O 与 x^2^。说明[^注]。',
        '[查看后文](#风险观察)',
        '- [x] 已完成',
        '- [ ] 待处理',
        '| 市场 | 变化 |\n|---|---:|\n| A股 | +1% |',
        `| ${Array.from({ length: 8 }, (_, i) => `指标${i + 1}`).join(' | ')} |\n| ${Array.from({ length: 8 }, () => '---:').join(' | ')} |\n| ${Array.from({ length: 8 }, (_, i) => `LONG_MARKET_IDENTIFIER_${i + 1}`).join(' | ')} |`,
        '~~删除~~ [外链](https://example.com)',
        '<span style="position:fixed" onclick="alert(1)">安全内容</span><a href="javascript:alert(1)">危险链接</a><script>alert(1)</script>',
        ...Array.from({ length: 30 }, (_, i) => `市场观察第 ${i + 1} 段。`),
        '## 风险观察',
        '风险正文。',
        '## 风险观察',
        '重复标题正文。',
        '[^注]: **脚注内容**',
      ].join('\n\n');
      const fixture = { ...review, content, kind, version: 1 };
      await page.route('**/api/auth/session', (route) => route.fulfill({ json: sessionUser }));
      await page.route('**/api/reviews?**', (route) => route.fulfill({ json: [fixture] }));
      await page.route(`**/api/reviews/${kind}/${review.slug}`, (route) => route.fulfill({ json: fixture }));
      await page.goto(`/research/${kind}?dateFrom=2026-08-26&dateTo=2026-08-26`);
      await page.getByRole('button', { name: '阅读', exact: true }).click();
      const detail = page.getByRole('dialog', { name: /多市场复盘/ });
      await expect(detail.locator('mark')).toHaveText(['激光产业', '美国中期选举11月3日举行']);
      await expect(detail.locator('sub')).toHaveText('2');
      await expect(detail.locator('input[type="checkbox"][disabled]')).toHaveCount(2);
      await expect(detail.locator('table')).toHaveCount(2);
      await expect(detail.locator('td').last()).toHaveCSS('text-align', 'right');
      await expect(detail.locator('.ant-modal-content')).toBeInViewport({ ratio: 1 });
      await expectFullWidthTables(detail.locator('.markdown-document'));
      await expect(detail.locator('s')).toHaveText('删除');
      await expect(detail.locator('.markdown-document [style], .markdown-document [onclick], .markdown-document script, .markdown-document a[href^="javascript:"]')).toHaveCount(0);
      await expect(detail.getByRole('link', { name: '外链', exact: true })).toHaveAttribute('target', '_blank');

      await detail.getByRole('button', { name: /编辑/ }).click();
      const modal = page.locator('.research-edit-modal');
      await modal.getByText('预览', { exact: true }).click();
      const preview = modal.locator('.markdown-document');
      await expect(preview.locator('mark')).toHaveCount(2);
      await expectFullWidthTables(preview);
      const originalUrl = page.url();
      const fixedFields = await modal.locator('.research-editor-fields').boundingBox();
      const headings = await preview.locator('h1, h2').evaluateAll((els) => els.map((el) => el.id));
      expect(new Set(headings).size).toBe(3);
      await preview.locator('.markdown-toc').getByRole('link', { name: '风险观察', exact: true }).first().click();
      await expect(preview.locator('h2').first()).toBeInViewport();
      expect(page.url()).toBe(originalUrl);
      expect(await modal.locator('.research-editor-fields').boundingBox()).toEqual(fixedFields);

      const ref = preview.locator('.footnote-ref a');
      await ref.click();
      await expect(preview.locator('.footnote-item')).toBeInViewport();
      await preview.locator('.footnote-backref').click();
      await expect(ref).toBeInViewport();
      expect(page.url()).toBe(originalUrl);
      await expect(ref).not.toHaveAttribute('target', '_blank');

      await modal.getByText('编辑', { exact: true }).click();
      await expect(modal.locator('textarea')).toHaveValue(content);
      await modal.getByText('预览', { exact: true }).click();
      const lightBackground = await preview.locator('mark').first().evaluate((el) => getComputedStyle(el).backgroundColor);
      await modal.getByRole('button', { name: '关 闭', exact: true }).click();
      // The header theme switch is hidden at mobile breakpoints.
      const viewport = page.viewportSize()!;
      if (viewport.width < 768) await page.setViewportSize({ width: 1280, height: viewport.height });
      await page.getByRole('button', { name: 'dark', exact: true }).click();
      if (viewport.width < 768) await page.setViewportSize(viewport);
      await page.getByRole('button', { name: '阅读', exact: true }).click();
      await expect(detail.locator('mark')).toHaveCount(2);
      const darkBackground = await detail.locator('mark').first().evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(darkBackground).not.toBe(lightBackground);
      expect(darkBackground).not.toBe('rgba(0, 0, 0, 0)');
      await expect(detail.locator('.ant-modal-content')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath('typora-dark.png') });
    });
  }
});
