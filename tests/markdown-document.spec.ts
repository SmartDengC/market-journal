import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import MarkdownDocument from '#/components/markdown-document.vue';

describe('MarkdownDocument', () => {
  it('renders Typora highlights instead of literal delimiters', () => {
    const wrapper = mount(MarkdownDocument, {
      props: { markdown: '领跌板块：==激光产业==；==美国中期选举11月3日举行==' },
    });

    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual([
      '激光产业',
      '美国中期选举11月3日举行',
    ]);
    expect(wrapper.text()).not.toContain('==');
    wrapper.unmount();
  });
});
