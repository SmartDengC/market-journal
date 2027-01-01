<script lang="ts" setup>
import type { ResearchReview } from '#/types/research';

import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons-vue';
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Form,
  FormItem,
  Input,
  Modal,
  Pagination,
  Result,
  Segmented,
  Skeleton,
  Textarea,
  Tooltip,
} from 'ant-design-vue';

import {
  deleteResearchReview,
  getResearchReview,
  isCanceledRequest,
  listResearchReviews,
  saveResearchReview,
} from '#/api';
import MarkdownDocument from '#/components/markdown-document.vue';
import { confirmDiscardChanges } from '#/lib/confirm-discard-changes';
import { sortResearchReviewsByArchiveIdentifier } from '#/lib/reviews';
import { errorMessage, formatTradingDateTime } from '#/lib/trading';

const props = defineProps<{ kind: 'daily' | 'weekly' }>();
const route = useRoute();
const router = useRouter();
const reviews = ref<ResearchReview[]>([]);
const page = ref(1);
const pageSize = ref(20);
const pageSizeOptions = ['10', '20', '50', '100'];
const results = useTemplateRef<HTMLDivElement>('results');
const visibleReviews = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return reviews.value.slice(start, start + pageSize.value);
});
const selectedReview = ref<null | ResearchReview>(null);
const detailOpen = ref(false);
const detailLoading = ref(false);
const detailError = ref('');
const editorOpen = ref(false);
const editorLoading = ref(false);
const editorSaving = ref(false);
const editorError = ref('');
const editorMode = ref<'edit' | 'preview'>('edit');
const editorVersion = ref<number>();
const editorModel = ref({ content: '', dateLabel: '', title: '' });
const loading = ref(true);
const error = ref('');
const query = ref(typeof route.query.q === 'string' ? route.query.q : '');
const dateFrom = ref(
  typeof route.query.dateFrom === 'string' ? route.query.dateFrom : '',
);
const dateTo = ref(
  typeof route.query.dateTo === 'string' ? route.query.dateTo : '',
);
let refreshController: AbortController | undefined;

const kindLabel = computed(() => (props.kind === 'weekly' ? '周' : '日'));

function resetFilters() {
  query.value = '';
  dateFrom.value = '';
  dateTo.value = '';
  return refresh();
}

function handleQueryChange(event: Event) {
  if (event.type === 'click' && !query.value) {
    refresh();
  }
}

function changePage(nextPage: number, nextPageSize: number) {
  page.value = nextPageSize === pageSize.value ? nextPage : 1;
  pageSize.value = nextPageSize;
}

watch([page, pageSize], () => {
  if (results.value) results.value.scrollTop = 0;
});

async function refresh() {
  refreshController?.abort();
  const controller = new AbortController();
  refreshController = controller;
  loading.value = true;
  error.value = '';
  try {
    const result = await listResearchReviews({
      dateFrom: dateFrom.value || undefined,
      dateTo: dateTo.value || undefined,
      kind: props.kind,
      q: query.value || undefined,
    }, controller.signal);
    if (controller.signal.aborted) return;
    // 对 weekly 复盘按周号降序排序（最新的周在前面）
    // daily 复盘保持接口返回的原始顺序
    const sortedReviews = sortResearchReviewsByArchiveIdentifier(
      result,
      props.kind,
    );
    reviews.value = sortedReviews;
    page.value = 1;
    await router.replace({
      query: {
        dateFrom: dateFrom.value || undefined,
        dateTo: dateTo.value || undefined,
        q: query.value || undefined,
      },
    });
  } catch (error_) {
    if (!isCanceledRequest(error_)) error.value = errorMessage(error_);
  } finally {
    if (refreshController === controller) {
      refreshController = undefined;
      loading.value = false;
    }
  }
}

async function openReview(review: ResearchReview) {
  selectedReview.value = review;
  detailOpen.value = true;
  detailLoading.value = true;
  detailError.value = '';
  try {
    selectedReview.value = await getResearchReview(review.kind, review.slug);
  } catch (error_) {
    detailError.value = errorMessage(error_);
  } finally {
    detailLoading.value = false;
  }
}

const editorDirty = computed(
  () =>
    Boolean(selectedReview.value) &&
    (editorModel.value.content !== selectedReview.value?.content ||
      editorModel.value.dateLabel !== selectedReview.value?.dateLabel ||
      editorModel.value.title !== selectedReview.value?.title),
);

function isValidIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year = 0, month = 0, day = 0] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function openEditor() {
  if (!selectedReview.value) return;
  detailOpen.value = false;
  editorModel.value = {
    content: selectedReview.value.content,
    dateLabel: selectedReview.value.dateLabel,
    title: selectedReview.value.title,
  };
  editorVersion.value = selectedReview.value.version;
  editorMode.value = 'edit';
  editorLoading.value = false;
  editorError.value = '';
  editorOpen.value = true;
}

async function editReview(review: ResearchReview) {
  selectedReview.value = review;
  detailOpen.value = false;
  editorModel.value = {
    content: review.content,
    dateLabel: review.dateLabel,
    title: review.title,
  };
  editorVersion.value = review.version;
  editorMode.value = 'edit';
  editorError.value = '';
  editorOpen.value = true;
  editorLoading.value = true;
  try {
    const latest = await getResearchReview(review.kind, review.slug);
    if (selectedReview.value?.id !== review.id) return;
    selectedReview.value = latest;
    editorModel.value = {
      content: latest.content,
      dateLabel: latest.dateLabel,
      title: latest.title,
    };
    editorVersion.value = latest.version;
  } catch (error_) {
    if (selectedReview.value?.id !== review.id) return;
    editorError.value = errorMessage(error_);
  } finally {
    if (selectedReview.value?.id === review.id) editorLoading.value = false;
  }
}

async function closeEditor() {
  if (editorDirty.value && !(await confirmDiscardChanges('复盘还有未保存的修改，确定关闭吗？'))) return;
  editorLoading.value = false;
  editorOpen.value = false;
}

async function saveEditor() {
  const review = selectedReview.value;
  if (!review || editorSaving.value || editorLoading.value) return;
  editorError.value = '';
  if (props.kind === 'daily' && !isValidIsoDate(editorModel.value.dateLabel.trim())) {
    editorError.value = '日期标签必须为 YYYY-MM-DD 格式的真实日期，例如 2026-08-26。';
    return;
  }
  if (!editorModel.value.title.trim() || !editorModel.value.content.trim()) {
    editorError.value = '标题和复盘内容不能为空。';
    return;
  }
  editorSaving.value = true;
  try {
    const updated = await saveResearchReview(review.kind, review.slug, {
      content: editorModel.value.content,
      dateLabel: editorModel.value.dateLabel,
      title: editorModel.value.title,
      version: editorVersion.value,
    });
    selectedReview.value = updated;
    reviews.value = reviews.value.map((item) => (item.id === updated.id ? updated : item));
    editorOpen.value = false;
    detailOpen.value = true;
  } catch (error_) {
    editorError.value = errorMessage(error_);
  } finally {
    editorSaving.value = false;
  }
}

function removeReview(target?: ResearchReview) {
  const review = target ?? selectedReview.value;
  if (!review) return;
  Modal.confirm({
    centered: true,
    cancelText: '取消',
    content: `删除「${review.title}」后无法从界面恢复，请确认这份复盘已经不再需要。`,
    okButtonProps: { danger: true },
    okText: '删除',
    title: '删除这份复盘？',
    async onOk() {
      await deleteResearchReview(review.kind, review.slug);
      if (selectedReview.value?.id === review.id) {
        editorOpen.value = false;
        editorLoading.value = false;
        detailOpen.value = false;
        selectedReview.value = null;
      }
      reviews.value = reviews.value.filter((item) => item.id !== review.id);
      const lastPage = Math.max(1, Math.ceil(reviews.value.length / pageSize.value));
      page.value = Math.min(page.value, lastPage);
    },
  });
}

onMounted(refresh);
onBeforeUnmount(() => refreshController?.abort());
</script>

<template>
  <main id="main-content" class="review-archive-page">
    <Card class="terminal-panel filter-panel archive-filter-card" :bordered="false">
      <div class="filters-grid archive-filter-bar">
        <Input
          v-model:value="query"
          allow-clear
          class="archive-search-input"
          placeholder="搜索标题或正文"
          @change="handleQueryChange"
          @press-enter="refresh"
        >
          <template #prefix><SearchOutlined class="archive-search-icon" /></template>
        </Input>
        <DatePicker
          v-model:value="dateFrom"
          allow-clear
          value-format="YYYY-MM-DD"
          placeholder="开始日期"
        />
        <DatePicker
          v-model:value="dateTo"
          allow-clear
          value-format="YYYY-MM-DD"
          placeholder="结束日期"
        />
        <div class="archive-filter-actions">
          <Button type="primary" @click="refresh"><SearchOutlined />查询</Button>
          <Button @click="resetFilters">重置</Button>
        </div>
      </div>
    </Card>

    <Card class="terminal-panel archive-panel" :bordered="false">
      <div class="archive-card-toolbar">
        <div class="archive-card-heading">
          <h1 class="archive-card-title">{{ kindLabel }}复盘归档</h1>
          <p class="archive-card-subtitle">
            共 {{ reviews.length }} 篇{{ kindLabel }}度研究，支持按日期和关键词筛选。
          </p>
        </div>
        <div class="archive-toolbar-actions">
          <Button type="primary" @click="router.push(`/research/edit/${kind}`)">
            <PlusOutlined />新建{{ kindLabel }}复盘
          </Button>
          <Tooltip title="刷新列表" placement="top">
            <Button
              aria-label="刷新列表"
              :loading="loading"
              shape="circle"
              @click="refresh"
            >
              <template #icon><ReloadOutlined /></template>
            </Button>
          </Tooltip>
        </div>
      </div>

      <div ref="results" class="archive-results">
        <Skeleton v-if="loading" active :paragraph="{ rows: 6 }" />
        <Result v-else-if="error" status="error" title="读取复盘失败" :sub-title="error">
          <template #extra><Button @click="refresh">重试</Button></template>
        </Result>
        <table v-else-if="reviews.length > 0" class="archive-table">
          <thead>
            <tr>
              <th class="archive-col-slug">标识</th>
              <th>标题</th>
              <th class="archive-col-date">日期</th>
              <th class="archive-col-updated">更新时间</th>
              <th class="archive-action-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in visibleReviews" :key="item.id" @click="openReview(item)">
              <td class="archive-col-slug">
                <span class="archive-code-badge archive-tabular">{{ item.slug }}</span>
              </td>
              <td class="archive-col-title" :title="item.title">{{ item.title }}</td>
              <td class="archive-col-date archive-tabular">{{ item.dateLabel }}</td>
              <td class="archive-col-updated archive-tabular">{{ formatTradingDateTime(item.updatedAt) }}</td>
              <td class="archive-action-col" @click.stop>
                <div class="archive-row-actions">
                  <Tooltip title="查看" placement="top" :mouse-enter-delay="0.3">
                    <button
                      type="button"
                      class="archive-action-icon is-view"
                      aria-label="查看"
                      @click.stop="openReview(item)"
                    >
                      <EyeOutlined />
                    </button>
                  </Tooltip>
                  <Tooltip title="编辑" placement="top" :mouse-enter-delay="0.3">
                    <button
                      type="button"
                      class="archive-action-icon is-edit"
                      aria-label="编辑"
                      @click.stop="editReview(item)"
                    >
                      <EditOutlined />
                    </button>
                  </Tooltip>
                  <Tooltip title="删除" placement="top" :mouse-enter-delay="0.3">
                    <button
                      type="button"
                      class="archive-action-icon is-delete"
                      aria-label="删除"
                      @click.stop="removeReview(item)"
                    >
                      <DeleteOutlined />
                    </button>
                  </Tooltip>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <Empty v-else class="archive-empty" :description="`暂无${kindLabel}复盘数据`">
          <Button type="primary" @click="router.push(`/research/edit/${kind}`)">
            <PlusOutlined />新建{{ kindLabel }}复盘
          </Button>
        </Empty>
      </div>
      <nav class="archive-pagination" :aria-label="`${kindLabel}复盘分页`">
        <span class="archive-total archive-tabular">
          共 <strong>{{ reviews.length }}</strong> 条记录
        </span>
        <Pagination
          :current="page"
          :disabled="loading || Boolean(error)"
          :page-size="pageSize"
          :page-size-options="pageSizeOptions"
          :total="reviews.length"
          responsive
          show-less-items
          show-size-changer
          @change="changePage"
        />
      </nav>
    </Card>

    <Modal
      v-model:open="detailOpen"
      centered
      :footer="null"
      wrap-class-name="business-modal archive-dialog"
      width="min(76rem, 96vw)"
      :destroy-on-close="true"
    >
      <template v-if="selectedReview" #title>
        <div class="business-modal-heading">
          <div class="detail-title">
            <span>{{ selectedReview.kind === 'weekly' ? '周复盘' : '日复盘' }} · {{ selectedReview.dateLabel }}</span>
            <strong>{{ selectedReview.title }}</strong>
          </div>
          <Button type="primary" @click="openEditor"><EditOutlined />编辑</Button>
        </div>
      </template>

      <Skeleton v-if="detailLoading" active :paragraph="{ rows: 12 }" />
      <Result v-else-if="detailError" status="error" title="读取复盘详情失败" :sub-title="detailError">
        <template #extra><Button @click="selectedReview && openReview(selectedReview)">重试</Button></template>
      </Result>
      <MarkdownDocument v-else-if="selectedReview" full-width-tables :markdown="selectedReview.content" />
    </Modal>

    <Modal
      :open="editorOpen"
      centered
      width="min(58rem, 94vw)"
      wrap-class-name="research-edit-modal archive-dialog"
      @cancel="closeEditor"
    >
      <template #title>
        <div class="detail-title">
          <span>RESEARCH EDITOR</span>
          <strong>编辑{{ kindLabel }}复盘</strong>
        </div>
      </template>

      <div class="research-editor-body">
        <Skeleton v-if="editorLoading" active :paragraph="{ rows: 10 }" />
        <template v-else>
          <Form :model="editorModel" layout="vertical">
            <div class="research-editor-fields">
              <FormItem label="标题" required>
                <Input v-model:value="editorModel.title" placeholder="例：2026 年第 33 周市场周报" />
              </FormItem>
              <FormItem label="日期标签">
                <Input
                  v-model:value="editorModel.dateLabel"
                  :placeholder="kind === 'weekly' ? '2026年8月10日-14日 或 2026-W33' : '2026-08-26'"
                />
              </FormItem>
              <FormItem label="编号">
                <Input :value="selectedReview?.slug" disabled />
              </FormItem>
            </div>
          </Form>

          <Segmented
            v-model:value="editorMode"
            :options="[
              { label: '编辑', value: 'edit' },
              { label: '预览', value: 'preview' },
            ]"
          />
          <div class="research-editor-content">
            <Textarea
              v-if="editorMode === 'edit'"
              v-model:value="editorModel.content"
              :auto-size="{ minRows: 20 }"
              placeholder="粘贴或输入 Markdown 内容"
            />
            <div v-else class="preview-surface">
              <MarkdownDocument full-width-tables :markdown="editorModel.content" />
            </div>
          </div>
          <p v-if="editorError" class="form-alert" role="alert">{{ editorError }}</p>
        </template>
      </div>

      <template #footer>
        <div class="research-editor-actions">
          <Button danger @click="removeReview()">删除</Button>
          <Button @click="closeEditor">关闭</Button>
          <Button type="primary" :disabled="editorLoading" :loading="editorSaving" @click="saveEditor">保存</Button>
        </div>
      </template>
    </Modal>
  </main>
</template>
