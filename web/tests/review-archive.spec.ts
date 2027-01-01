import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ReviewArchive from '#/components/review-archive.vue';
import DailyArchive from '#/views/research/daily.vue';
import ResearchReport from '#/views/research/report.vue';
import WeeklyArchive from '#/views/research/weekly.vue';

const api = vi.hoisted(() => ({
  deleteResearchReview: vi.fn(),
  getResearchReview: vi.fn(),
  isCanceledRequest: vi.fn(() => false),
  listResearchReviews: vi.fn(),
  saveResearchReview: vi.fn(),
}));

const mountedWrappers: { unmount: () => void }[] = [];

vi.mock('#/api', () => api);

const review = {
  content: '# 日复盘\n\n今天的市场观察。',
  createdAt: '2026-08-30T10:00:00.000Z',
  dateLabel: '2026-08-30',
  id: 'review-1',
  kind: 'daily' as const,
  slug: '2026-08-30',
  title: '周末前的市场观察',
  updatedAt: '2026-08-30T11:00:00.000Z',
  version: 1,
};

function clickElement(element: Element) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function mountArchive() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { component: ReviewArchive, name: 'DailyReviews', path: '/research/daily' },
      { name: 'ResearchReport', path: '/report/:kind/:slug' },
      { name: 'ResearchEdit', path: '/research/edit/:params(.*)*' },
    ],
  });
  await router.push('/research/daily');
  await router.isReady();
  const wrapper = mount(ReviewArchive, {
    attachTo: document.body,
    global: { plugins: [router] },
    props: { kind: 'daily' },
  });
  mountedWrappers.push(wrapper);
  await flushPromises();
  return { router, wrapper };
}

describe('research review archive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    api.listResearchReviews.mockResolvedValue([review]);
    api.getResearchReview.mockResolvedValue(review);
  });

  afterEach(() => {
    mountedWrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    document.body.innerHTML = '';
  });

  it('defaults the daily archive to querying all reviews without date bounds', async () => {
    await mountArchive();

    expect(api.listResearchReviews).toHaveBeenCalledWith(
      { dateFrom: undefined, dateTo: undefined, kind: 'daily', q: undefined },
      expect.any(AbortSignal),
    );
  });

  it('supports resetting filters and refreshing from the toolbar', async () => {
    const { router, wrapper } = await mountArchive();
    const searchInput = wrapper.get('input[placeholder="搜索标题或正文"]');
    await searchInput.setValue('黄金');
    const queryButton = wrapper.findAll('button').find((button) => /^查\s*询$/.test(button.text()));
    await queryButton!.trigger('click');
    await flushPromises();

    expect(api.listResearchReviews).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'daily', q: '黄金' }),
      expect.any(AbortSignal),
    );
    expect(router.currentRoute.value.query.q).toBe('黄金');

    const resetButton = wrapper.findAll('button').find((button) => /^重\s*置$/.test(button.text()));
    await resetButton!.trigger('click');
    await flushPromises();

    expect(api.listResearchReviews).toHaveBeenLastCalledWith(
      { dateFrom: undefined, dateTo: undefined, kind: 'daily', q: undefined },
      expect.any(AbortSignal),
    );
    expect(router.currentRoute.value.query.q).toBeUndefined();

    const refreshButton = wrapper.get('button[aria-label="刷新列表"]');
    await refreshButton.trigger('click');
    await flushPromises();

    expect(api.listResearchReviews).toHaveBeenCalledTimes(4);
  });

  it('shows the total record count in the pagination footer', async () => {
    api.listResearchReviews.mockResolvedValue([review]);
    const { wrapper } = await mountArchive();

    expect(wrapper.get('.archive-pagination .archive-total').text()).toContain('共 1 条记录');
  });

  it('opens the editor modal directly from the row edit icon with the latest review version', async () => {
    const latestReview = { ...review, content: '# 最新版本正文', version: 3 };
    api.getResearchReview.mockResolvedValueOnce(latestReview);
    const { wrapper } = await mountArchive();

    await wrapper.get('.archive-table tbody tr button[aria-label="编辑"]').trigger('click');
    await flushPromises();

    expect(api.getResearchReview).toHaveBeenCalledWith('daily', '2026-08-30');
    expect(document.body.querySelector('.business-modal')).toBeNull();
    expect(document.body.querySelector('.research-edit-modal')).not.toBeNull();
    expect(
      document.body.querySelector<HTMLTextAreaElement>('.research-edit-modal textarea')?.value,
    ).toBe('# 最新版本正文');
  });

  it('deletes a review directly from the row delete icon after confirmation', async () => {
    api.deleteResearchReview.mockResolvedValueOnce({ ok: true });
    const { wrapper } = await mountArchive();

    await wrapper.get('.archive-table tbody tr button[aria-label="删除"]').trigger('click');
    await flushPromises();

    const confirmButton = document.body.querySelector<HTMLButtonElement>(
      '.ant-modal-confirm-btns .ant-btn-dangerous',
    );
    expect(confirmButton).not.toBeNull();
    clickElement(confirmButton!);
    await flushPromises();

    expect(api.deleteResearchReview).toHaveBeenCalledWith('daily', '2026-08-30');
    expect(wrapper.findAll('.archive-table tbody tr')).toHaveLength(0);
    expect(wrapper.get('.archive-pagination .archive-total').text()).toContain('共 0 条记录');
  });

  it('shows 20 results per page and returns to page one after querying', async () => {
    api.listResearchReviews.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => ({
        ...review,
        id: `paginated-review-${index + 1}`,
        title: `市场复盘 ${index + 1}`,
      })),
    );
    const { wrapper } = await mountArchive();
    const rows = () => wrapper.findAll('.archive-table tbody tr');
    const next = () => wrapper.get('.ant-pagination-next button');
    const previous = () => wrapper.get('.ant-pagination-prev button');

    expect(rows()).toHaveLength(20);
    expect(previous().attributes('disabled')).toBeDefined();

    await next().trigger('click');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.text()).toContain('市场复盘 21');
    expect(next().attributes('disabled')).toBeDefined();

    await previous().trigger('click');
    expect(rows()).toHaveLength(20);
    expect(api.listResearchReviews).toHaveBeenCalledTimes(1);

    await next().trigger('click');
    const queryButton = wrapper.findAll('button').find((button) => /^查\s*询$/.test(button.text()));
    await queryButton!.trigger('click');
    await flushPromises();

    expect(api.listResearchReviews).toHaveBeenCalledTimes(2);
    expect(rows()).toHaveLength(20);
    expect(previous().attributes('disabled')).toBeDefined();
  });

  it('returns to page one when the page size changes', async () => {
    api.listResearchReviews.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) => ({
        ...review,
        id: `paginated-review-${index + 1}`,
        title: `市场复盘 ${index + 1}`,
      })),
    );
    const { wrapper } = await mountArchive();
    await wrapper.get('.ant-pagination-next button').trigger('click');
    await wrapper.get('.ant-pagination-options .ant-select-selector').trigger('mousedown');
    await flushPromises();

    const options = [...document.body.querySelectorAll('.ant-select-item-option')];
    expect(options.map((option) => option.textContent?.match(/\d+/)?.[0])).toEqual([
      '10', '20', '50', '100',
    ]);
    clickElement(options[0]!);
    await flushPromises();

    const rows = wrapper.findAll('.archive-table tbody tr');
    expect(rows).toHaveLength(10);
    expect(rows[0]!.text()).toContain('市场复盘 1');
    expect(wrapper.get('.ant-pagination-prev button').attributes('disabled')).toBeDefined();
    expect(api.listResearchReviews).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1])('keeps the page-size control available with %i results', async (count) => {
    api.listResearchReviews.mockResolvedValue(count === 0 ? [] : [review]);
    const { wrapper } = await mountArchive();

    expect(wrapper.get('.ant-pagination-options').text()).toContain('20');
    expect(wrapper.get('.ant-pagination-next button').attributes('disabled')).toBeDefined();
  });

  it.each([
    { archive: DailyArchive, kind: 'daily', slug: '2026-08-31' },
    { archive: WeeklyArchive, kind: 'weekly', slug: '2026-W36' },
  ] as const)('refreshes the $kind list once on every visit', async ({ archive, kind, slug }) => {
    const archivePath = `/research/${kind}`;
    const detailPath = `/report/${kind}/${slug}`;
    const newReview = { ...review, id: 'new-review', kind, slug, title: '新建的市场复盘' };
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { component: archive, path: archivePath },
        { component: ResearchReport, path: `/report/${kind}/:slug` },
      ],
    });
    api.listResearchReviews.mockResolvedValue([{ ...review, kind }]);
    api.getResearchReview.mockResolvedValue(newReview);
    await router.push(archivePath);
    const wrapper = mount(RouterView, { global: { plugins: [router] } });
    mountedWrappers.push(wrapper);
    await flushPromises();

    expect(api.listResearchReviews).toHaveBeenCalledTimes(1);
    expect(wrapper.get('.archive-table').text()).toContain(review.title);

    await router.push(detailPath);
    await flushPromises();
    api.listResearchReviews.mockResolvedValue([newReview]);
    const backButton = wrapper.findAll('button').find((button) => button.text() === '返回归档');
    await backButton!.trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe(archivePath);
    expect(api.listResearchReviews).toHaveBeenCalledTimes(2);
    expect(api.listResearchReviews).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind }),
      expect.any(AbortSignal),
    );
    expect(wrapper.get('.archive-table').text()).toContain(newReview.title);
  });

  it('opens the selected review in a centered dialog with rendered Markdown', async () => {
    const { router, wrapper } = await mountArchive();

    await wrapper.find('.archive-table tbody tr').trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/research/daily');
    expect(document.body.querySelector('.business-modal.ant-modal-centered')).not.toBeNull();
    expect(document.body.querySelector('.markdown-document')?.textContent).toContain(
      '今天的市场观察',
    );
  });

  it('opens the existing editor route from the review detail dialog', async () => {
    const { router, wrapper } = await mountArchive();

    await wrapper.find('.archive-table tbody tr').trigger('click');
    await flushPromises();
    clickElement(document.body.querySelector('.business-modal-heading .ant-btn')!);
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/research/daily');
    expect(document.body.querySelector('.research-edit-modal')).not.toBeNull();
    expect(document.body.querySelector<HTMLInputElement>('input[placeholder="例：2026 年第 33 周市场周报"]')?.value).toBe('周末前的市场观察');
  });

  it('keeps editor actions in the modal footer for long review content', async () => {
    const longReview = {
      ...review,
      content: `${review.content}\n\n${'长内容\n'.repeat(200)}`,
    };
    api.getResearchReview.mockResolvedValueOnce(longReview);
    const { wrapper } = await mountArchive();

    await wrapper.find('.archive-table tbody tr').trigger('click');
    await flushPromises();
    clickElement(document.body.querySelector('.business-modal-heading .ant-btn')!);
    await flushPromises();

    const modal = document.body.querySelector('.research-edit-modal')!;
    expect(modal.querySelector('.ant-modal-body textarea')).not.toBeNull();
    expect(modal.querySelector('.ant-modal-footer .ant-btn-primary')).not.toBeNull();
    expect(modal.querySelector('.ant-modal-footer .ant-btn-dangerous')).not.toBeNull();
  });

  it('saves edits in the modal and returns to the updated detail dialog', async () => {
    const { router, wrapper } = await mountArchive();
    api.saveResearchReview.mockResolvedValueOnce({ ...review, content: '# 已更新' });

    await wrapper.find('.archive-table tbody tr').trigger('click');
    await flushPromises();
    clickElement(document.body.querySelector('.business-modal-heading .ant-btn')!);
    await flushPromises();

    const titleInput = document.body.querySelector<HTMLInputElement>('input[placeholder="例：2026 年第 33 周市场周报"]')!;
    titleInput.value = '更新后的标题';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    const contentInput = document.body.querySelector<HTMLTextAreaElement>('.research-edit-modal textarea')!;
    contentInput.value = '# 已更新';
    contentInput.dispatchEvent(new Event('input', { bubbles: true }));
    clickElement(document.body.querySelector('.research-edit-modal .ant-btn-primary')!);
    await flushPromises();

    expect(api.saveResearchReview).toHaveBeenCalledWith('daily', '2026-08-30', {
      content: '# 已更新',
      dateLabel: '2026-08-30',
      title: '更新后的标题',
      version: 1,
    });
    expect(router.currentRoute.value.path).toBe('/research/daily');
    expect(document.body.querySelector('.markdown-document')?.textContent).toContain('已更新');
  });
});
