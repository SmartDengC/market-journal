import type { Page, Route } from '@playwright/test';

import { generateKeyPairSync } from 'node:crypto';

import { expect, test } from '@playwright/test';

const sessionUser = {
  loggedIn: true,
  user: { role: 'user', username: 'admin' },
};

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    body: JSON.stringify(body),
    contentType: 'application/json',
    status,
  });
}

async function mockTradingCloud(page: Page, loggedIn = true) {
  let authenticated = loggedIn;
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/session') {
      await json(route, authenticated ? sessionUser : { loggedIn: false, user: null });
      return;
    }
    if (path === '/api/auth/encryption-key') {
      const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      await json(route, {
        algorithm: 'RSA-OAEP-256',
        keyId: 'test-key',
        publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      });
      return;
    }
    if (path === '/api/auth/login') {
      authenticated = true;
      await json(route, sessionUser);
      return;
    }
    if (path === '/api/trading/trades') {
      await json(route, { page: 1, pageSize: 50, total: 0, totalPages: 0, trades: [] });
      return;
    }
    if (path === '/api/reviews') {
      await json(route, []);
      return;
    }
    await json(route, { detail: `Unhandled test endpoint: ${path}` }, 404);
  });
}

test('restores an unauthenticated deep link after login', async ({ page }) => {
  await mockTradingCloud(page, false);
  await page.goto('/trading/trades?status=open');

  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await page.getByLabel('账号').fill('admin');
  await page.getByLabel('密码').fill('secret');
  await page.getByRole('button', { name: /登\s*录/ }).click();

  await expect(page).toHaveURL(/\/trading\/trades\?status=open/);
  await expect(page.getByRole('heading', { name: '交易记录' })).toBeVisible();
});

test('uses the daily review archive as the home page', async ({ page }) => {
  await mockTradingCloud(page, false);
  const marketRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/market/')) {
      marketRequests.push(request.url());
    }
  });

  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('账号').fill('admin');
  await page.getByLabel('密码').fill('secret');
  await page.getByRole('button', { name: /登\s*录/ }).click();

  const dailyArchive = page.getByRole('heading', { name: '日复盘归档' });
  await expect(dailyArchive).toBeVisible();
  await expect(page).toHaveURL(/\/research\/daily(?:\?|$)/);
  await expect(page.getByRole('menuitem', { name: '复盘总览' })).toHaveCount(0);

  await page.getByRole('menuitem', { name: '周复盘', exact: true }).click();
  await expect(page.getByRole('heading', { name: '周复盘归档' })).toBeVisible();
  await page.getByRole('link', { name: /市场日记/ }).click();
  await expect(dailyArchive).toBeVisible();

  await page.goto('/research-root');
  await expect(dailyArchive).toBeVisible();
  await page.goto('/');
  await expect(dailyArchive).toBeVisible();
  expect(marketRequests).toEqual([]);
});

test('opens a protected SPA route directly and renders its empty state', async ({ page }) => {
  await mockTradingCloud(page);
  await page.goto('/trading/trades');

  await expect(page).toHaveURL(/\/trading\/trades$/);
  await expect(page.getByRole('heading', { name: '交易记录' })).toBeVisible();
  await expect(page.getByText('没有匹配的交易记录')).toBeVisible();
});

test('keeps archive pagination visible while scrolling both review lists', async ({ page }) => {
  await mockTradingCloud(page);
  await page.route((url) => url.pathname === '/api/reviews', async (route) => {
    const kind = new URL(route.request().url()).searchParams.get('kind');
    const stamp = '2026-08-30T10:00:00.000Z';
    await json(route, Array.from({ length: 21 }, (_, index) => {
      const label = `2026-${kind === 'weekly' ? 'W' : '08-'}${String(index + 1).padStart(2, '0')}`;
      return {
        content: '# 复盘', createdAt: stamp, dateLabel: label, id: `review-${index}`,
        kind, slug: label, title: `复盘 ${index + 1}`, updatedAt: stamp, version: 1,
      };
    }));
  });

  for (const [kind, label] of [['daily', '日'], ['weekly', '周']]) {
    await page.goto(`/research/${kind}`);
    const pagination = page.getByRole('navigation', { name: `${label}复盘分页` });
    const results = page.locator('.archive-results');
    const rows = page.locator('.archive-table tbody tr');
    await expect(rows).toHaveCount(20);
    await expect(pagination).toBeInViewport({ ratio: 1 });
    await expect(pagination.locator('.ant-pagination-options')).toBeVisible();

    const geometry = await results.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      const lastRow = element.querySelector('tbody tr:last-child')!;
      const footer = element.nextElementSibling!.getBoundingClientRect();
      return {
        footerBottomGap: window.innerHeight - footer.bottom,
        footerTop: footer.top,
        lastRowBottom: lastRow.getBoundingClientRect().bottom,
        scrollTop: element.scrollTop,
      };
    });
    await expect(pagination).toBeInViewport({ ratio: 1 });
    expect(geometry.scrollTop).toBeGreaterThan(0);
    expect(geometry.footerBottomGap).toBeLessThanOrEqual(64);
    expect(geometry.lastRowBottom).toBeLessThanOrEqual(geometry.footerTop + 1);
  }
});

test('legacy trading login redirects to the canonical login route', async ({ page }) => {
  await mockTradingCloud(page, false);
  await page.goto('/trading/login');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { name: '登录研究终端' })).toBeVisible();
});

test('renders the protected 404 fallback for an unknown SPA route', async ({ page }) => {
  await mockTradingCloud(page);
  await page.goto('/not-a-market-diary-route');

  await expect(page.getByText('抱歉，我们无法找到您要找的页面。')).toBeVisible();
});
