import { reactive } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import memoryRoutes from '#/router/routes/modules/memory';
import MemoryIndex from '#/views/memory/index.vue';
import { clearDraft, readDraft, writeDraft } from '#/views/memory/memo-draft';

import { Modal } from '../apps/web-antd/node_modules/ant-design-vue';

const api = vi.hoisted(() => ({
  apiUrl: vi.fn((path: string) => `http://localhost:8000${path}`),
  deleteMemo: vi.fn(),
  getMemo: vi.fn(),
  isCanceledRequest: vi.fn(() => false),
  listMemos: vi.fn(),
  updateMemo: vi.fn(),
  uploadMemoAttachments: vi.fn(),
}));

vi.mock('#/api', () => api);
const auth = reactive<{ currentUser: null | { username: string } }>({ currentUser: null });
vi.mock('#/store', () => ({ useAuthStore: () => auth }));
vi.mock('#/views/memory/memo-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/views/memory/memo-draft')>();
  return {
    ...actual,
    clearDraft: vi.fn(async (username, id) => actual.clearResumeMarker(`memo-editor:${username}`, id)),
    readDraft: vi.fn(),
    writeDraft: vi.fn(async () => true),
  };
});
vi.mock('#/api/request', () => ({ apiUrl: (path: string) => `http://localhost:8000${path}` }));

function clickElement(element: Element) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function buttonText(button: HTMLButtonElement) {
  return button.textContent?.replaceAll(/\s/g, '') ?? '';
}

const listMemo = {
  attachments: [],
  createdAt: '2026-08-27T12:00:00.000Z',
  id: 'memo-1',
  pinned: false,
  sourceType: 'text' as const,
  text: '列表里的 Memo',
  updatedAt: '2026-08-27T12:00:00.000Z',
  version: 1,
};

const detailMemo = {
  ...listMemo,
  text: `# 弹框里的完整 Memo 详情

https://example.com/research/with-a-very-long-path-that-should-stay-inside-the-drawer

~~~text
some code
~~~

| 观察 | 结论 |
| --- | --- |
| 趋势 | 等待确认 |`,
};

const detailMemoWithAttachment = {
  ...detailMemo,
  attachments: [
    {
      accessUrl: '/api/memos/attachments/file-1',
      contentType: 'image/png',
      createdAt: '2026-08-27T12:01:00.000Z',
      fileName: 'chart.png',
      id: 'file-1',
      size: 68,
    },
  ],
  version: 2,
};

const resumeKey = 'memo-editor:admin';
const memoId = detailMemo.id;

async function mountTimeline() {
  api.listMemos.mockResolvedValue({ items: [listMemo], total: 1, page: 1, hasMore: false });
  const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
  await router.push('/memory');
  const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
  await flushPromises();
  return wrapper;
}

async function startEditing() {
  api.getMemo.mockResolvedValueOnce(detailMemo);
  const wrapper = await mountTimeline();
  await wrapper.find('.memo-list-item').trigger('click');
  await click('.business-modal-heading .ant-btn-primary');
  return wrapper;
}

async function click(selector: string) {
  clickElement(document.body.querySelector(selector)!);
  await flushPromises();
}

function enterText(text: string) {
  const textarea = document.querySelector<HTMLTextAreaElement>('.memo-modal-body textarea')!;
  textarea.value = text;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

const saveButton = '.memo-modal-actions .ant-btn-primary';
const retryButton = '.business-modal .ant-result-extra button';
const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('memory index', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-27T08:00:00+08:00'));
    vi.resetAllMocks();
    auth.currentUser = { username: 'admin' };
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
    document.body.innerHTML = '';
  });

  it('only restores the current account and warns when browser storage fails', async () => {
    sessionStorage.setItem('memo-editor:other', 'other-memo');
    api.listMemos.mockResolvedValue({ items: [], total: 0, page: 1, hasMore: false });
    api.getMemo.mockResolvedValue(detailMemo);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    const options = { attachTo: document.body, global: { plugins: [router] } };
    const wrapper = mount(MemoryIndex, options);
    await flushPromises();
    expect(api.getMemo).not.toHaveBeenCalled();
    wrapper.unmount();

    sessionStorage.setItem('memo-editor:admin', detailMemo.id);
    vi.mocked(readDraft).mockResolvedValueOnce({
      baseText: detailMemo.text, text: '本地草稿', files: [], version: 1,
    });
    vi.mocked(writeDraft).mockRejectedValueOnce(new Error('QuotaExceededError'));
    const restored = mount(MemoryIndex, options);
    await flushPromises();
    expect(readDraft).toHaveBeenCalledWith('admin', detailMemo.id);
    expect(document.querySelector('textarea')?.value).toBe('本地草稿');
    expect(document.body.textContent).toContain('本地草稿保存失败');
    restored.unmount();
  });

  it('loads the timeline with the default last thirty days date range', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();

    expect(api.listMemos).toHaveBeenCalledWith(
      { from: '2026-07-28', page: 1, pageSize: 20, q: undefined, to: '2026-08-27' },
      expect.any(AbortSignal),
    );
    wrapper.unmount();
  });

  it('allows clearing start and end dates before querying', async () => {
    api.listMemos.mockResolvedValue({
      hasMore: false,
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    const pickers = wrapper.findAllComponents({ name: 'ADatePicker' });
    pickers[0]!.vm.$emit('update:value', '');
    pickers[1]!.vm.$emit('update:value', '');
    await wrapper.find('.memo-filter-bar .ant-btn').trigger('click');
    await flushPromises();

    expect(api.listMemos).toHaveBeenLastCalledWith(
      { from: undefined, page: 1, pageSize: 20, q: undefined, to: undefined },
      expect.any(AbortSignal),
    );
    wrapper.unmount();
  });

  it('refreshes the applied filters on the current page and resets to the default range', async () => {
    api.listMemos
      .mockResolvedValueOnce({ items: [listMemo], total: 21, page: 2, hasMore: false })
      .mockResolvedValueOnce({ items: [listMemo], total: 21, page: 2, hasMore: false })
      .mockResolvedValueOnce({ items: [listMemo], total: 1, page: 1, hasMore: false });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory?from=2026-08-01&to=2026-08-05&q=已查询&page=2');
    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();

    const results = wrapper.get<HTMLDivElement>('.archive-results');
    expect(results.get('.memo-list-item').exists()).toBe(true);
    expect(wrapper.get('nav.archive-pagination').text()).toContain('共 21 条记录');
    const input = wrapper.get<HTMLInputElement>('input[placeholder="搜索 Memo 正文或附件名"]');
    await input.setValue('未提交的新关键词');
    const [fromPicker] = wrapper.findAllComponents({ name: 'ADatePicker' });
    fromPicker!.vm.$emit('update:value', '2026-08-02');
    results.element.scrollTop = 80;
    await wrapper.get('button[aria-label="刷新列表"]').trigger('click');
    await flushPromises();

    expect(api.listMemos).toHaveBeenLastCalledWith(
      { from: '2026-08-01', page: 2, pageSize: 20, q: '已查询', to: '2026-08-05' },
      expect.any(AbortSignal),
    );
    expect(results.element.scrollTop).toBe(0);
    expect(router.currentRoute.value.query.page).toBe('2');

    const reset = wrapper.findAll('.memo-filter-bar button').find((button) => buttonText(button.element) === '重置');
    await reset!.trigger('click');
    await flushPromises();

    expect(api.listMemos).toHaveBeenLastCalledWith(
      { from: '2026-07-28', page: 1, pageSize: 20, q: undefined, to: '2026-08-27' },
      expect.any(AbortSignal),
    );
    expect(router.currentRoute.value.query).toEqual({ from: '2026-07-28', to: '2026-08-27' });
    expect(input.element.value).toBe('');
    wrapper.unmount();
  });

  it('opens memo details in a centered dialog with rendered Markdown', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();

    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    expect(router.currentRoute.value.path).toBe('/memory');
    expect(api.getMemo).toHaveBeenCalledWith('memo-1');
    expect(document.body.querySelector('.business-modal.ant-modal-centered')).not.toBeNull();
    expect(document.body.querySelector('.markdown-document')?.textContent).toContain('弹框里的完整 Memo 详情');
    expect(document.body.querySelector('.memo-content-panel .markdown-document pre')).not.toBeNull();
    expect(document.body.querySelector('.memo-content-panel .markdown-document table')).not.toBeNull();
    expect(document.body.querySelector('.memo-modal-body textarea')).toBeNull();
    wrapper.unmount();
  });

  it('offers deletion in the detail dialog and leaves the memo untouched when canceled', async () => {
    api.listMemos.mockResolvedValue({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    const deleteButton = [...document.body.querySelectorAll<HTMLButtonElement>('.business-modal-heading button')]
      .find((button) => buttonText(button) === '删除');
    expect(deleteButton).toBeTruthy();
    expect(deleteButton?.classList.contains('ant-btn-dangerous')).toBe(true);
    clickElement(deleteButton!);
    await flushPromises();

    const cancelButton = [...document.body.querySelectorAll<HTMLButtonElement>('.ant-modal-confirm button')]
      .find((button) => buttonText(button) === '取消');
    expect(cancelButton).toBeTruthy();
    clickElement(cancelButton!);
    await flushPromises();

    expect(api.deleteMemo).not.toHaveBeenCalled();
    expect(document.body.querySelector('.business-modal.ant-modal-centered')).not.toBeNull();
    wrapper.unmount();
  });

  it('deletes the selected memo from the detail dialog and reloads the current page', async () => {
    sessionStorage.setItem('memo-editor:other', memoId);
    api.listMemos
      .mockResolvedValueOnce({
        hasMore: false,
        items: [listMemo],
        page: 1,
        pageSize: 20,
        total: 1,
      })
      .mockResolvedValueOnce({
        hasMore: false,
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    api.deleteMemo.mockResolvedValueOnce(undefined);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();
    sessionStorage.setItem(resumeKey, memoId);

    const deleteButton = [...document.body.querySelectorAll<HTMLButtonElement>('.business-modal-heading button')]
      .find((button) => buttonText(button) === '删除');
    clickElement(deleteButton!);
    await flushPromises();
    const confirmButton = [...document.body.querySelectorAll<HTMLButtonElement>('.ant-modal-confirm button')]
      .find((button) => buttonText(button) === '删除');
    clickElement(confirmButton!);
    await flushPromises();

    expect(api.deleteMemo).toHaveBeenCalledOnce();
    expect(api.deleteMemo).toHaveBeenCalledWith('memo-1');
    expect(clearDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, { deleted: true });
    expect(sessionStorage.getItem(resumeKey)).toBeNull();
    expect(sessionStorage.getItem('memo-editor:other')).toBe(memoId);
    expect(api.listMemos).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('.memo-detail-content')).toBeNull();
    expect(wrapper.find('.memo-list-item').exists()).toBe(false);
    wrapper.unmount();
  });

  it('does not expose deletion inside the memo editor', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();
    clickElement(document.body.querySelector('.business-modal-heading .ant-btn-primary')!);
    await flushPromises();

    const editorActions = [...document.body.querySelectorAll<HTMLButtonElement>('.ant-modal-footer .memo-modal-actions button')]
      .map(buttonText);
    expect(editorActions).toEqual(['关闭', '保存']);
    wrapper.unmount();
  });

  it('pins a memo from the detail dialog and updates its list marker', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    api.updateMemo.mockResolvedValueOnce({ ...detailMemo, pinned: true, version: 2 });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    clickElement(document.body.querySelector('.memo-pin-button')!);
    await flushPromises();

    expect(api.updateMemo).toHaveBeenCalledWith('memo-1', {
      pinned: true,
      text: detailMemo.text,
      version: 1,
    });
    expect(document.body.textContent).toContain('已固定');
    expect(router.currentRoute.value.path).toBe('/memory');
    wrapper.unmount();
  });

  it('unpins a memo from the detail dialog', async () => {
    const pinnedMemo = { ...listMemo, pinned: true };
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [pinnedMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce({ ...detailMemo, pinned: true });
    api.updateMemo.mockResolvedValueOnce({ ...detailMemo, pinned: false, version: 3 });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    clickElement(document.body.querySelector('.memo-pin-button')!);
    await flushPromises();

    expect(api.updateMemo).toHaveBeenCalledWith('memo-1', {
      pinned: false,
      text: detailMemo.text,
      version: 1,
    });
    expect(document.body.textContent).not.toContain('已固定');
    wrapper.unmount();
  });

  it('marks long list content as a bounded preview instead of clipping the card body', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [{
        ...listMemo,
        text: Array.from({ length: 8 }, (_, index) => `${index + 1}. 一段很长的 Memo 内容`).join('\n'),
      }],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();

    const preview = wrapper.find('.memo-list-preview');
    expect(preview.exists()).toBe(true);
    expect(preview.text()).toContain('1. 一段很长的 Memo 内容');
    wrapper.unmount();
  });

  it('opens the memo editor from the detail dialog and saves Markdown text', async () => {
    api.listMemos.mockResolvedValueOnce({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    api.updateMemo.mockResolvedValueOnce({ ...detailMemo, text: '# 已编辑', version: 2 });
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    clickElement(document.body.querySelector('.business-modal-heading .ant-btn-primary')!);
    await flushPromises();

    const editor = document.body.querySelector('.memo-modal-body textarea') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    editor.value = '# 已编辑';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    clickElement(document.body.querySelector('.memo-modal-actions .ant-btn-primary')!);
    await flushPromises();

    expect(api.updateMemo).toHaveBeenCalledWith('memo-1', { text: '# 已编辑', version: 1 });
    expect(document.body.querySelector('.memo-modal-body textarea')).toBeNull();
    wrapper.unmount();
  });

  it('uploads pending files from the memo detail modal and renders returned images', async () => {
    api.listMemos.mockResolvedValue({
      hasMore: false,
      items: [listMemo],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    api.getMemo.mockResolvedValueOnce(detailMemo);
    api.uploadMemoAttachments.mockResolvedValueOnce(detailMemoWithAttachment);
    const router = createRouter({ history: createMemoryHistory(), routes: memoryRoutes });
    await router.push('/memory');
    await router.isReady();

    const wrapper = mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();

    clickElement(document.body.querySelector('.business-modal-heading .ant-btn-primary')!);
    await flushPromises();

    const upload = wrapper.findComponent({ name: 'AUpload' });
    const uploadFile = new File(['png'], 'chart.png', { type: 'image/png' });
    upload.props('beforeUpload')(uploadFile);
    await flushPromises();
    clickElement(document.body.querySelector('.memo-modal-actions .ant-btn-primary')!);
    await flushPromises();

    expect(api.uploadMemoAttachments).toHaveBeenCalledWith('memo-1', [uploadFile]);
    expect(document.body.textContent).toContain('chart.png');
    expect(document.body.querySelector('.memo-detail-content img')?.getAttribute('src')).toBe('http://localhost:8000/api/memos/attachments/file-1');
    wrapper.unmount();
  });

  it('keeps a normal detail retry in detail and preserves another Memo’s marker', async () => {
    api.getMemo.mockRejectedValueOnce(httpError(503)).mockResolvedValueOnce(detailMemo);
    const wrapper = await mountTimeline();
    sessionStorage.setItem(resumeKey, 'other-memo');
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();
    expect(clearDraft).not.toHaveBeenCalled();

    await click(retryButton);
    expect(document.querySelector('.memo-detail-content')).not.toBeNull();
    expect(readDraft).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(resumeKey)).toBe('other-memo');
    wrapper.unmount();
  });

  it('retries automatic recovery and checks the marker again after reading the draft', async () => {
    api.getMemo.mockRejectedValueOnce(httpError(503)).mockResolvedValueOnce(detailMemo);
    sessionStorage.setItem(resumeKey, memoId);
    const wrapper = await mountTimeline();
    expect(sessionStorage.getItem(resumeKey)).toBe(memoId);
    vi.mocked(readDraft).mockImplementationOnce(async () => {
      sessionStorage.setItem(resumeKey, 'other-memo');
      return undefined;
    });

    await click(retryButton);
    expect(readDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId);
    expect(sessionStorage.getItem(resumeKey)).toBe('other-memo');
    expect(document.querySelector('.memo-detail-content')).not.toBeNull();
    wrapper.unmount();
  });

  it('cleans a missing Memo after 404 without touching another account', async () => {
    api.getMemo.mockRejectedValueOnce(httpError(404));
    sessionStorage.setItem(resumeKey, memoId);
    sessionStorage.setItem('memo-editor:other', memoId);
    const wrapper = await mountTimeline();
    expect(clearDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, { deleted: true });
    expect(sessionStorage.getItem(resumeKey)).toBeNull();
    expect(sessionStorage.getItem('memo-editor:other')).toBe(memoId);
    expect(readDraft).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays in detail when recovery confirms the server already saved everything', async () => {
    api.getMemo.mockResolvedValueOnce(detailMemoWithAttachment);
    sessionStorage.setItem(resumeKey, memoId);
    vi.mocked(readDraft).mockResolvedValueOnce({
      baseText: '旧正文',
      files: [new File(['x'.repeat(68)], 'chart.png')],
      text: detailMemoWithAttachment.text,
      uploadingFrom: [],
      version: 1,
    });
    const wrapper = await mountTimeline();
    expect(document.querySelector('.memo-detail-content')).not.toBeNull();
    expect(document.querySelector('.memo-modal-body textarea')).toBeNull();
    expect(clearDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, { deleted: false });
    expect(sessionStorage.getItem(resumeKey)).toBeNull();
    expect(api.updateMemo).not.toHaveBeenCalled();
    expect(api.uploadMemoAttachments).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('debounces autosave and flushes the latest authorized edit on unmount', async () => {
    const wrapper = await startEditing();
    enterText('先输入');
    enterText('防抖保存');
    expect(writeDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(260);
    expect(writeDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, expect.objectContaining({ text: '防抖保存' }));

    enterText('卸载前输入');
    wrapper.unmount();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(260);
    expect(writeDraft).toHaveBeenCalledTimes(2);
    expect(writeDraft).toHaveBeenLastCalledWith('admin', memoId, expect.objectContaining({ text: '卸载前输入' }));
    expect(sessionStorage.getItem(resumeKey)).toBe(memoId);
  });

  it('flushes before switching to another Memo and preserves the draft if deletion fails', async () => {
    const otherMemo = { ...detailMemo, id: 'memo-2' };
    const wrapper = await startEditing();
    enterText('切换前输入');
    api.listMemos.mockResolvedValueOnce({ items: [listMemo, otherMemo], total: 2, page: 1, hasMore: false });
    await wrapper.find('.memo-filter-bar .ant-btn').trigger('click');
    await flushPromises();
    api.getMemo.mockResolvedValueOnce(otherMemo).mockResolvedValueOnce(detailMemo);
    await wrapper.findAll('.memo-list-item')[1]!.trigger('click');
    await flushPromises();
    expect(writeDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, expect.objectContaining({ text: '切换前输入' }));

    await wrapper.findAll('.memo-list-item')[0]!.trigger('click');
    await flushPromises();
    const confirmation = vi.spyOn(Modal, 'confirm').mockReturnValue({ destroy: vi.fn(), update: vi.fn() });
    try {
      api.deleteMemo.mockRejectedValueOnce(httpError(503));
      await click('.business-modal-heading .ant-btn-dangerous');
      await expect(confirmation.mock.calls[0]![0].onOk?.()).rejects.toMatchObject({ status: 503 });
      expect(clearDraft).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(resumeKey)).toBe(memoId);
      await vi.advanceTimersByTimeAsync(260);
      expect(writeDraft).toHaveBeenCalledTimes(1);
    } finally {
      confirmation.mockRestore();
      wrapper.unmount();
    }
  });

  it('mounts safely without an account and keeps an expired editor’s draft scoped to its owner', async () => {
    sessionStorage.setItem(resumeKey, memoId);
    auth.currentUser = null;
    const signedOut = await mountTimeline();
    expect(api.getMemo).not.toHaveBeenCalled();
    expect(readDraft).not.toHaveBeenCalled();
    signedOut.unmount();
    sessionStorage.removeItem(resumeKey);

    auth.currentUser = { username: 'admin' };
    const editor = await startEditing();
    enterText('旧账号草稿');
    auth.currentUser = null;
    auth.currentUser = { username: 'other' };
    await flushPromises();
    expect(writeDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, expect.objectContaining({ text: '旧账号草稿' }));
    expect(sessionStorage.getItem(resumeKey)).toBe(memoId);
    expect(sessionStorage.getItem('memo-editor:other')).toBeNull();
    expect(document.querySelector('.memo-modal-body textarea')).toBeNull();
    editor.unmount();
  });

  it('writes drafts against the latest version after pinning and a text-only save', async () => {
    api.getMemo.mockResolvedValueOnce(detailMemo);
    api.updateMemo
      .mockResolvedValueOnce({ ...detailMemo, pinned: true, version: 2 })
      .mockResolvedValueOnce({ ...detailMemo, pinned: true, text: '已保存', version: 3 });
    const wrapper = await mountTimeline();
    await wrapper.find('.memo-list-item').trigger('click');
    await flushPromises();
    await click('.memo-pin-button');
    await click('.business-modal-heading .ant-btn-primary');
    enterText('已保存');
    await click(saveButton);
    expect(api.updateMemo).toHaveBeenLastCalledWith(memoId, { text: '已保存', version: 2 });
    expect(writeDraft).toHaveBeenLastCalledWith('admin', memoId, expect.objectContaining({ version: 2 }));

    await click('.business-modal-heading .ant-btn-primary');
    enterText('继续编辑');
    await vi.advanceTimersByTimeAsync(260);
    expect(writeDraft).toHaveBeenLastCalledWith('admin', memoId, expect.objectContaining({
      baseText: '已保存', text: '继续编辑', version: 3,
    }));
    wrapper.unmount();
  });

  it('reconciles an online 409 and keeps attachments when choosing the server text', async () => {
    const wrapper = await startEditing();
    const file = new File(['next'], 'next.png');
    wrapper.findComponent({ name: 'AUpload' }).props('beforeUpload')(file);
    enterText('本地修改');
    api.updateMemo.mockRejectedValueOnce(httpError(409));
    const latest = { ...detailMemo, text: '服务端修改', version: 2 };
    api.getMemo.mockResolvedValueOnce(latest);
    await click(saveButton);

    expect(document.querySelector<HTMLButtonElement>(saveButton)?.disabled).toBe(true);
    expect(document.querySelector('.memo-modal-body pre')?.textContent).toBe(latest.text);
    expect(document.querySelector<HTMLTextAreaElement>('.memo-modal-body textarea')?.value).toBe('本地修改');
    expect(writeDraft).toHaveBeenLastCalledWith('admin', memoId, expect.objectContaining({
      baseText: detailMemo.text, text: '本地修改', version: 1,
    }));

    await click('.memo-modal-body [role="alert"] button:nth-of-type(2)');
    expect(document.querySelector<HTMLTextAreaElement>('.memo-modal-body textarea')?.value).toBe(latest.text);
    expect(writeDraft).toHaveBeenLastCalledWith('admin', memoId, expect.objectContaining({
      baseText: latest.text, files: [file], text: latest.text, version: 2,
    }));
    api.uploadMemoAttachments.mockResolvedValueOnce({ ...latest, version: 3 });
    await click(saveButton);
    expect(api.updateMemo).toHaveBeenCalledTimes(1);
    expect(api.uploadMemoAttachments).toHaveBeenCalledExactlyOnceWith(memoId, [file]);
    wrapper.unmount();
  });

  it('rechecks attachment IDs on an in-page retry after an uncertain upload', async () => {
    const wrapper = await startEditing();
    const file = new File(['x'.repeat(68)], 'chart.png');
    const pending = new File(['pending'], 'next.png');
    const upload = wrapper.findComponent({ name: 'AUpload' }).props('beforeUpload');
    upload(file);
    upload(pending);
    api.uploadMemoAttachments.mockRejectedValueOnce(httpError(503));
    await click(saveButton);
    expect(api.uploadMemoAttachments).toHaveBeenCalledExactlyOnceWith(memoId, [file, pending]);
    expect(clearDraft).not.toHaveBeenCalled();

    api.getMemo.mockResolvedValueOnce(detailMemoWithAttachment);
    api.uploadMemoAttachments.mockResolvedValueOnce({ ...detailMemoWithAttachment, version: 3 });
    await click(saveButton);
    expect(api.getMemo).toHaveBeenCalledTimes(2);
    expect(api.updateMemo).not.toHaveBeenCalled();
    expect(api.uploadMemoAttachments).toHaveBeenLastCalledWith(memoId, [pending]);
    expect(clearDraft).toHaveBeenCalledExactlyOnceWith('admin', memoId, { deleted: false });
    await vi.advanceTimersByTimeAsync(260);
    expect(sessionStorage.getItem(resumeKey)).toBeNull();
    wrapper.unmount();
  });

  it('returns to detail on an online 409 when the server already has the submitted text', async () => {
    const wrapper = await startEditing();
    enterText('服务端已保存');
    api.updateMemo.mockRejectedValueOnce(httpError(409));
    api.getMemo.mockResolvedValueOnce({ ...detailMemo, text: '服务端已保存', version: 2 });
    await click(saveButton);
    expect(api.updateMemo).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.memo-detail-content')?.textContent).toContain('服务端已保存');
    expect(document.querySelector('.memo-modal-body textarea')).toBeNull();
    expect(sessionStorage.getItem(resumeKey)).toBeNull();
    wrapper.unmount();
  });
});
