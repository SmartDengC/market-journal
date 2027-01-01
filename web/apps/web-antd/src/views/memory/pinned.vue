<script lang="ts" setup>
import type { Memo } from '#/shared/types/memory';

import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

import { PushpinOutlined, ReloadOutlined } from '@ant-design/icons-vue';
import { Button, Card, Empty, Image, Result, Skeleton, Tag, Tooltip } from 'ant-design-vue';

import { apiUrl, isCanceledRequest, listMemos } from '#/api';
import MarkdownDocument from '#/components/markdown-document.vue';
import { errorMessage, formatTradingDateTime } from '#/lib/trading';

const items = ref<Memo[]>([]);
const results = useTemplateRef<HTMLDivElement>('results');
const total = ref(0);
const loading = ref(true);
const error = ref('');
let controller: AbortController | undefined;

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

async function load() {
  controller?.abort();
  const nextController = new AbortController();
  controller = nextController;
  loading.value = true;
  error.value = '';
  try {
    const loaded: Memo[] = [];
    let targetPage = 1;
    let result;
    do {
      result = await listMemos(
        { page: targetPage, pageSize: 50, pinned: true },
        nextController.signal,
      );
      if (nextController.signal.aborted) return;
      loaded.push(...result.items);
      targetPage = result.page + 1;
    } while (result.hasMore);
    items.value = loaded;
    total.value = result.total;
    if (results.value) results.value.scrollTop = 0;
  } catch (error_) {
    if (!nextController.signal.aborted && !isCanceledRequest(error_)) {
      error.value = errorMessage(error_);
    }
  } finally {
    if (controller === nextController) {
      controller = undefined;
      loading.value = false;
    }
  }
}

onMounted(() => void load());
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <main id="main-content" class="memo-page">
    <Card class="terminal-panel archive-panel" :bordered="false">
      <header class="archive-card-toolbar">
        <div>
          <h1 id="memo-overview-title" class="archive-card-title">Memo 总览</h1>
          <p class="archive-card-subtitle">已固定的 Memo</p>
        </div>
        <Tooltip title="刷新列表" placement="top">
          <Button aria-label="刷新列表" :loading="loading" shape="circle" @click="load">
            <template #icon><ReloadOutlined /></template>
          </Button>
        </Tooltip>
      </header>

      <div
        ref="results"
        class="archive-results"
        role="region"
        aria-labelledby="memo-overview-title"
        :aria-busy="loading"
        tabindex="0"
      >
        <Skeleton v-if="loading" active :paragraph="{ rows: 10 }" />
        <Result v-else-if="error" status="error" title="读取固定 Memo 失败" :sub-title="error">
          <template #extra><Button @click="load">重试</Button></template>
        </Result>
        <Empty v-else-if="items.length === 0" class="archive-empty" description="暂无固定 Memo" />
        <div v-else class="memo-pinned-overview">
          <article v-for="item in items" :key="item.id" class="memo-pinned-card">
            <header class="memo-pinned-card-header">
              <div class="memo-list-meta">
                <Tag color="blue"><PushpinOutlined />已固定</Tag>
                <span class="archive-tabular">{{ formatTradingDateTime(item.createdAt) }}</span>
              </div>
              <span class="memo-pinned-version archive-tabular">v{{ item.version }}</span>
            </header>

            <MarkdownDocument v-if="item.text" :markdown="item.text" />
            <p v-else class="muted">这条 Memo 只有附件。</p>

            <section v-if="item.attachments.length > 0" class="memo-detail-attachments memo-pinned-attachments">
              <h3>附件</h3>
              <div v-for="attachment in item.attachments" :key="attachment.id" class="memo-attachment-card">
                <Image
                  v-if="attachment.contentType.startsWith('image/')"
                  :src="apiUrl(attachment.accessUrl)"
                  :alt="attachment.fileName"
                  :width="72"
                  :height="72"
                  preview
                />
                <div>
                  <strong>{{ attachment.fileName }}</strong>
                  <small>{{ formatBytes(attachment.size) }} · {{ formatTradingDateTime(attachment.createdAt) }}</small>
                </div>
                <Button type="link" :href="apiUrl(attachment.accessUrl)" target="_blank">打开</Button>
              </div>
            </section>
          </article>
        </div>
      </div>

      <footer class="archive-pagination">
        <span class="archive-total archive-tabular">共 <strong>{{ total }}</strong> 条记录</span>
      </footer>
    </Card>
  </main>
</template>
