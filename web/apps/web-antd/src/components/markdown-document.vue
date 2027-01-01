<script lang="ts" setup>
import { computed, useId } from 'vue';

import { renderMarkdown } from '#/lib/markdown-render';
import { sanitizeMarkdownHtml } from '#/lib/markdown-sanitize';

const props = defineProps<{ fullWidthTables?: boolean; markdown: string }>();
const documentId = `markdown-${useId()}`;
const html = computed(() =>
  sanitizeMarkdownHtml(renderMarkdown(props.markdown || '', documentId, props.fullWidthTables)),
);

function followFragment(event: MouseEvent) {
  const article = event.currentTarget as HTMLElement;
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  const href = link?.getAttribute('href');
  if (!href?.startsWith('#')) return;
  event.preventDefault();
  try {
    const id = decodeURIComponent(href.slice(1));
    const target = [...article.querySelectorAll<HTMLElement>('[id]')]
      .find((element) => element.id === id);
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  } catch {
    // An invalid fragment must not break preview or navigate away from the editor.
  }
}
</script>

<template>
  <!-- HTML is sanitized with a strict allowlist before rendering. -->
  <!-- eslint-disable-next-line vue/no-v-html -->
  <article class="markdown-document" @click="followFragment" v-html="html"></article>
</template>
