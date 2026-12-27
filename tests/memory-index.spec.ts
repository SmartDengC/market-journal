import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import memoryRoutes from '#/router/routes/modules/memory';
import MemoryIndex from '#/views/memory/index.vue';
import { readDraft, writeDraft } from '#/views/memory/memo-draft';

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
vi.mock('#/store', () => ({ useAuthStore: () => ({ currentUser: { username: 'admin' } }) }));
vi.mock('#/views/memory/memo-draft', async (importOriginal) => ({
  ...await importOriginal<typeof import('#/views/memory/memo-draft')>(),
  readDraft: vi.fn(),
  writeDraft: vi.fn(),
}));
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

describe('memory index', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-27T08:00:00+08:00'));
    vi.clearAllMocks();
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

    mount(MemoryIndex, { attachTo: document.body, global: { plugins: [router] } });
    await flushPromises();

    expect(api.listMemos).toHaveBeenCalledWith(
      { from: '2026-07-28', page: 1, pageSize: 20, q: undefined, to: '2026-08-27' },
      expect.any(AbortSignal),
    );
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
  });
});
