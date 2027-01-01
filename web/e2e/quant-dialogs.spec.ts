import type { Locator } from '@playwright/test';

import { expect, test } from '@playwright/test';

const strategy = {
  backtests: [],
  explanation: `# 策略说明\n\n${'完整策略内容。\n\n'.repeat(50)}`,
  fileName: 'FirstStrategy.py',
  id: 'strategy-1',
  isExample: false,
  latestBacktest: null,
  name: 'FirstStrategy',
  sourceCode: 'class FirstStrategy: pass',
  summary: '趋势策略',
  timeframe: '5m',
  updatedAt: '2026-09-13T00:00:00Z',
  version: 1,
};

async function expectCentered(dialog: Locator) {
  const viewport = dialog.page().viewportSize()!;
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => {
    const { x, y, width, height } = (await dialog.boundingBox())!;
    return Math.max(
      Math.abs(x + width / 2 - viewport.width / 2),
      Math.abs(y + height / 2 - viewport.height / 2),
    );
  }).toBeLessThanOrEqual(2);
}

test('centers long Quant details and restores them after edit and delete dialogs close', async ({ page }) => {
  await page.route('**/api/auth/session', (route) => route.fulfill({
    json: { loggedIn: true, user: { role: 'user', username: 'admin' } },
  }));
  await page.route('**/api/quant/strategies', (route) => route.fulfill({ json: [strategy] }));
  await page.route('**/api/quant/strategies/strategy-1', (route) => route.fulfill({ json: strategy }));

  await page.goto('/quant/strategies');
  await page.getByTestId('strategy-detail-strategy-1').click();
  const detail = page.getByRole('dialog', { name: /FirstStrategy/ });
  await expectCentered(detail.locator('.ant-modal-content'));

  const newBacktest = detail.getByRole('button', { name: '新增回测' });
  await newBacktest.scrollIntoViewIfNeeded();
  await expect(newBacktest).toBeInViewport();
  const editButton = detail.getByRole('button', { name: /编\s*辑/ });
  await expect(editButton).toBeInViewport();
  await editButton.click();

  const editor = page.getByRole('dialog', { name: '编辑量化策略' });
  await expectCentered(editor.locator('.ant-modal-content'));
  await expect.poll(() => editor.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(detail).toBeVisible();

  await detail.getByRole('button', { name: /删\s*除/ }).click();
  const confirm = page.locator('.ant-modal-confirm');
  await expect(confirm.getByText('删除量化策略？')).toBeVisible();
  await expectCentered(confirm.locator('.ant-modal-content'));
  await confirm.getByRole('button', { name: /取\s*消/ }).click();
  await expect(confirm).toBeHidden();
  await expect(detail).toBeVisible();
});
