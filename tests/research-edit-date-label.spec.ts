import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import editView from '#/views/research/edit.vue';

const api = vi.hoisted(() => ({
  deleteResearchReview: vi.fn(),
  getResearchReview: vi.fn(),
  saveResearchReview: vi.fn(),
}));

vi.mock('#/api', () => api);

async function mountEditor(kind: 'daily' | 'weekly' = 'daily') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        component: editView,
        name: 'ResearchEdit',
        path: '/research/edit/:params(.*)*',
      },
      // save() 成功后会跳转 /report/...，需要一条路由承接避免警告。
      {
        component: { template: '<div />' },
        name: 'Report',
        path: '/report/:params(.*)*',
      },
    ],
  });
  await router.push(`/research/edit/${kind}`);
  await router.isReady();
  const wrapper = mount(editView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  return wrapper;
}

function setInput(selector: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(selector)!;
  expect(input).toBeTruthy();
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function clickSave() {
  // ant-design-vue 会给两字按钮插入空格（“保存”→“保 存”），先去空白再匹配。
  const saveButton = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.replaceAll(/\s/g, '') === '保存',
  )!;
  expect(saveButton).toBeTruthy();
  saveButton.click();
  await flushPromises();
}

function formAlert() {
  return document.body.querySelector('.form-alert')?.textContent ?? '';
}

describe('research edit daily date label', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    api.saveResearchReview.mockResolvedValue({
      slug: '2026-08-26',
      title: '',
      dateLabel: '',
      content: '',
    });
  });

  it('uses a date picker for the daily date label', async () => {
    const wrapper = await mountEditor();

    expect(wrapper.findComponent({ name: 'ADatePicker' }).exists()).toBe(true);
    expect(
      document.body.querySelector('input[placeholder="2026-08-26"]'),
    ).toBeNull();
    wrapper.unmount();
  });

  it('keeps the free-form date label input for weekly reviews', async () => {
    const wrapper = await mountEditor('weekly');

    expect(wrapper.findComponent({ name: 'ADatePicker' }).exists()).toBe(false);
    expect(
      document.body.querySelector(
        'input[placeholder="2026年8月10日-14日 或 2026-W33"]',
      ),
    ).toBeTruthy();
    wrapper.unmount();
  });

  it('blocks saving a new daily review when no date is selected', async () => {
    const wrapper = await mountEditor();
    await clickSave();

    expect(api.saveResearchReview).not.toHaveBeenCalled();
    expect(formAlert()).toContain('YYYY-MM-DD');
    wrapper.unmount();
  });

  it('saves with the ISO label as slug when the date label is valid', async () => {
    const wrapper = await mountEditor();
    setInput('input[placeholder="例：2026 年第 33 周市场周报"]', '8 月 26 日市场复盘');
    wrapper
      .findComponent({ name: 'ADatePicker' })
      .vm.$emit('update:value', '2026-08-26');
    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea')!;
    textarea.value = '# 复盘内容';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();

    const slugInput = document.body.querySelector<HTMLInputElement>('input[disabled]');
    expect(slugInput?.value).toBe('2026-08-26');
    await clickSave();

    expect(formAlert()).toBe('');
    expect(api.saveResearchReview).toHaveBeenCalledTimes(1);
    expect(api.saveResearchReview).toHaveBeenCalledWith(
      'daily',
      '2026-08-26',
      expect.objectContaining({ dateLabel: '2026-08-26' }),
    );
    wrapper.unmount();
  });
});
