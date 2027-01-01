<script lang="ts" setup>
import type { Memo } from '#/shared/types/memory';
import type { MemoDraft } from './memo-draft';

import { computed, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import {
  EditOutlined,
  PlusOutlined,
  PushpinOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons-vue';
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Image,
  Input,
  message,
  Modal,
  Pagination,
  Result,
  Skeleton,
  Tag,
  Tooltip,
  Upload,
} from 'ant-design-vue';

import {
  apiUrl,
  deleteMemo,
  getMemo,
  isCanceledRequest,
  listMemos,
  updateMemo,
  uploadMemoAttachments,
} from '#/api';
import MarkdownDocument from '#/components/markdown-document.vue';
import { confirmDiscardChanges } from '#/lib/confirm-discard-changes';
import { currentTradingDate, errorMessage, formatTradingDateTime } from '#/lib/trading';
import { useAuthStore } from '#/store';

import { clearDraft, clearResumeMarker, readDraft, reconcileDraft, writeDraft } from './memo-draft';

const route = useRoute();
const router = useRouter();
// Keep queued writes scoped to the owner even if a 401 clears the session.
const auth = useAuthStore();
const username = auth.currentUser?.username;
const resumeKey = `memo-editor:${username}`;
const accountActive = computed(() => Boolean(username && auth.currentUser?.username === username));
const DRAFT_DEBOUNCE_MS = 250;
const defaultTo = currentTradingDate();
const defaultFrom = shiftTradingDate(defaultTo, -30);
const query = ref(typeof route.query.q === 'string' ? route.query.q : '');
const from = ref(typeof route.query.from === 'string' ? route.query.from : defaultFrom);
const to = ref(typeof route.query.to === 'string' ? route.query.to : defaultTo);
const appliedFilters = ref({
  from: from.value || undefined,
  q: query.value || undefined,
  to: to.value || undefined,
});
const page = ref(Math.max(1, Number(route.query.page) || 1));
const pageSize = ref(20);
const items = ref<Memo[]>([]);
const total = ref(0);
const results = useTemplateRef<HTMLDivElement>('results');
const loading = ref(true);
const error = ref('');
const selectedMemoId = ref('');
const selectedMemo = ref<Memo | null>(null);
const detailOpen = ref(false);
const editOpen = ref(false);
const detailModel = reactive({ text: '' });
const detailInitialText = ref('');
const detailLoading = ref(false);
const detailSaving = ref(false);
const detailError = ref('');
const detailFiles = ref<File[]>([]);
const draftStatus = ref('');
const draftError = ref('');
const conflict = ref(false);
let uploadingFrom: string[] | undefined;
let baseVersion = 0;
let revision = 0;
let draftTimer: ReturnType<typeof setTimeout> | undefined;
let resumeOnRetry = false;
let detailRequest = 0;
let unmounted = false;
let controller: AbortController | undefined;

const detailDirty = computed(
  () => conflict.value || detailModel.text !== detailInitialText.value || detailFiles.value.length > 0
);

function currentDraft(): MemoDraft {
  return {
    baseText: detailInitialText.value,
    files: [...detailFiles.value],
    text: detailModel.text,
    uploadingFrom,
    version: baseVersion,
  };
}

async function storeDraft(id: string, draft?: MemoDraft | null) {
  if (!username || !id) return;
  const current = ++revision;
  if (id === selectedMemoId.value) draftStatus.value = draft ? '正在保存本地草稿…' : '';
  try {
    let saved = false;
    if (draft) {
      saved = await writeDraft(username, id, draft);
      if (saved) sessionStorage.setItem(resumeKey, id);
      else clearResumeMarker(resumeKey, id);
    } else {
      await clearDraft(username, id, { deleted: draft === null });
    }
    if (current !== revision || id !== selectedMemoId.value) return;
    draftError.value = '';
    draftStatus.value = saved ? '已保存到本地草稿' : '';
  } catch {
    if (current !== revision || id !== selectedMemoId.value) return;
    draftStatus.value = '';
    if (draft) draftError.value = '本地草稿保存失败，离开页面前请备份正文和附件。';
    else message.warning('无法清除本地草稿，请检查浏览器存储设置。');
  }
}

function cancelDraftTimer() {
  clearTimeout(draftTimer);
  draftTimer = undefined;
}

function persistDraft() {
  cancelDraftTimer();
  return storeDraft(selectedMemoId.value, detailDirty.value ? currentDraft() : undefined);
}

function flushDraft() {
  if (draftTimer !== undefined) void persistDraft();
}

watch([() => detailModel.text, detailFiles], () => {
  if (!accountActive.value || !editOpen.value || detailSaving.value) return;
  cancelDraftTimer();
  revision++;
  draftStatus.value = '正在保存本地草稿…';
  draftTimer = setTimeout(persistDraft, DRAFT_DEBOUNCE_MS);
}, { flush: 'sync' });

watch(accountActive, (active) => {
  if (!active) flushDraft();
}, { flush: 'sync' });

function flushHiddenDraft() {
  if (document.visibilityState === 'hidden') flushDraft();
}

function shiftTradingDate(value: string, days: number) {
  const date = new Date(`${value}T00:00:00+08:00`);
  date.setUTCDate(date.getUTCDate() + days);
  return currentTradingDate(date);
}

async function load(targetPage = page.value) {
  controller?.abort();
  const nextController = new AbortController();
  controller = nextController;
  loading.value = true;
  error.value = '';
  try {
    const result = await listMemos(
      {
        ...appliedFilters.value,
        page: targetPage,
        pageSize: pageSize.value,
      },
      nextController.signal
    );
    if (nextController.signal.aborted) return;
    items.value = result.items;
    page.value = result.page;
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

async function applyQuery() {
  appliedFilters.value = {
    from: from.value || undefined,
    q: query.value.trim() || undefined,
    to: to.value || undefined,
  };
  await changePage(1);
}

function resetFilters() {
  query.value = '';
  from.value = defaultFrom;
  to.value = defaultTo;
  return applyQuery();
}

async function changePage(value: number) {
  page.value = value;
  await router.replace({
    query: {
      ...appliedFilters.value,
      page: value > 1 ? String(value) : undefined,
    },
  });
  await load(value);
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function onDetailFiles(fileList: File[]) {
  const next = [...detailFiles.value];
  for (const file of fileList) {
    if (file.size > 20 * 1024 * 1024) {
      detailError.value = `${file.name} 不能超过 20 MB`;
      message.error(detailError.value);
      continue;
    }
    if (file.type.startsWith('audio/')) {
      detailError.value = '不支持音频附件';
      message.error(detailError.value);
      continue;
    }
    if (!next.some((item) => item.name === file.name && item.size === file.size)) next.push(file);
  }
  if ((selectedMemo.value?.attachments.length ?? 0) + next.length > 12) {
    detailError.value = '每条 Memo 最多上传 12 个附件';
    detailFiles.value = next.slice(
      0,
      Math.max(0, 12 - (selectedMemo.value?.attachments.length ?? 0))
    );
    message.error(detailError.value);
    return;
  }
  detailFiles.value = next;
  detailError.value = '';
}

async function openMemo(id: string, resume = false) {
  if (!accountActive.value || detailSaving.value) return;
  flushDraft();
  const request = ++detailRequest;
  resumeOnRetry = resume;
  selectedMemoId.value = id;
  detailOpen.value = true;
  editOpen.value = false;
  selectedMemo.value = null;
  detailModel.text = '';
  detailInitialText.value = '';
  detailError.value = '';
  detailFiles.value = [];
  detailLoading.value = true;
  try {
    const result = await fetchMemoDetails(id);
    if (request !== detailRequest || !accountActive.value) return;
    setMemoBase(result);
    if (resume) await editMemo(true);
  } catch (error_) {
    if (request === detailRequest) detailError.value = errorMessage(error_);
  } finally {
    if (request === detailRequest) detailLoading.value = false;
  }
}

function retryMemo() {
  void openMemo(selectedMemoId.value, resumeOnRetry);
}

function closeMemo() {
  if (detailSaving.value) return;
  detailRequest++;
  detailOpen.value = false;
}

async function closeEditor() {
  const memo = selectedMemo.value;
  if (!memo || detailSaving.value) return;
  if (detailDirty.value && !(await confirmDiscardChanges('Memo 还有未保存的修改，确定关闭吗？'))) return;
  if (unmounted || !accountActive.value || !editOpen.value || detailSaving.value || selectedMemo.value !== memo) return;
  editOpen.value = false;
  conflict.value = false;
  uploadingFrom = undefined;
  detailFiles.value = [];
  setMemoBase(memo);
  await persistDraft();
}

async function editMemo(resume = false) {
  const memo = selectedMemo.value;
  if (!memo || !username || !accountActive.value || detailSaving.value) return;
  const request = detailRequest;
  const canOpen = () => request === detailRequest && accountActive.value &&
    detailOpen.value && !detailSaving.value && selectedMemo.value === memo;
  draftError.value = '';
  draftStatus.value = '';
  conflict.value = false;
  uploadingFrom = undefined;
  setMemoBase(memo);
  try {
    const draft = await readDraft(username, memo.id);
    if (!canOpen()) return;
    if (draft) {
      restoreDraft(draft, memo);
      await persistDraft();
      if (!canOpen()) return;
      message.info(detailDirty.value ? '已恢复本地草稿' : 'Memo 已保存');
      if (!detailDirty.value && resume) return;
    } else if (resume) {
      clearResumeMarker(resumeKey, memo.id);
      return;
    }
  } catch {
    if (!canOpen()) return;
    draftError.value = '无法读取本地草稿，请检查浏览器存储设置。';
  }
  detailOpen.value = false;
  editOpen.value = true;
}

function setMemoBase(memo: Memo) {
  selectedMemo.value = memo;
  detailModel.text = memo.text;
  detailInitialText.value = memo.text;
  baseVersion = memo.version;
}

function restoreDraft(draft: MemoDraft, memo: Memo) {
  const restored = reconcileDraft(draft, memo);
  selectedMemo.value = memo;
  detailModel.text = restored.text;
  detailFiles.value = restored.files;
  conflict.value = restored.conflict;
  detailInitialText.value = restored.conflict ? draft.baseText : memo.text;
  baseVersion = restored.conflict ? draft.version : memo.version;
  uploadingFrom = undefined;
}

function resolveConflict(useServer: boolean) {
  if (!accountActive.value || detailSaving.value) return;
  const memo = selectedMemo.value!;
  detailInitialText.value = memo.text;
  baseVersion = memo.version;
  conflict.value = false;
  if (useServer) detailModel.text = memo.text;
  void persistDraft();
}

function clearMemo() {
  detailRequest++;
  selectedMemoId.value = '';
  selectedMemo.value = null;
  detailModel.text = '';
  detailInitialText.value = '';
  detailError.value = '';
  detailFiles.value = [];
}

async function fetchMemoDetails(id: string) {
  try {
    return await getMemo(id);
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 404) {
      if (id === selectedMemoId.value && editOpen.value) {
        cancelDraftTimer();
        editOpen.value = false;
        detailOpen.value = true;
        selectedMemo.value = null;
        resumeOnRetry = false;
      }
      await storeDraft(id, null);
    }
    throw error;
  }
}

function canSaveMemo() {
  return !unmounted && accountActive.value;
}

async function refreshEditorDraft(id: string) {
  const latest = await fetchMemoDetails(id);
  if (canSaveMemo()) {
    restoreDraft(currentDraft(), latest);
    await persistDraft();
  }
  return latest;
}

async function finishMemoSave() {
  message.success('Memo 已保存');
  editOpen.value = false;
  detailOpen.value = true;
  await load(page.value);
}

async function saveMemo() {
  const memo = selectedMemo.value;
  if (!memo || !accountActive.value || detailSaving.value || conflict.value) return;
  if (
    detailModel.text.trim().length === 0 &&
    memo.attachments.length === 0 &&
    detailFiles.value.length === 0
  ) {
    detailError.value = '正文或附件至少填写一项';
    message.error(detailError.value);
    return;
  }
  detailSaving.value = true;
  detailError.value = '';
  try {
    await persistDraft();
    if (!canSaveMemo()) return;
    let updated = memo;
    if (uploadingFrom) {
      updated = await refreshEditorDraft(memo.id);
      if (!canSaveMemo() || conflict.value) return;
    }
    if (detailModel.text !== detailInitialText.value) {
      updated = await updateMemo(memo.id, {
        text: detailModel.text,
        version: baseVersion,
      });
      if (!canSaveMemo()) return;
    }
    if (detailFiles.value.length > 0) {
      setMemoBase(updated);
      uploadingFrom = updated.attachments.map((item) => item.id);
      await persistDraft();
      if (!canSaveMemo()) return;
      updated = await uploadMemoAttachments(updated.id, detailFiles.value);
      if (!canSaveMemo()) return;
    }
    setMemoBase(updated);
    detailFiles.value = [];
    uploadingFrom = undefined;
    await persistDraft();
    if (canSaveMemo()) await finishMemoSave();
  } catch (error_) {
    if (!canSaveMemo()) return;
    if (error_ instanceof Error && 'status' in error_ && error_.status === 409) {
      try {
        await refreshEditorDraft(memo.id);
        if (!canSaveMemo() || conflict.value) return;
        if (!detailDirty.value) {
          await finishMemoSave();
          return;
        }
      } catch (refreshError) {
        error_ = refreshError;
      }
    }
    detailError.value = errorMessage(error_) || '保存 Memo 失败';
    message.error(detailError.value);
  } finally {
    detailSaving.value = false;
  }
}

async function toggleMemoPin() {
  if (!selectedMemo.value || !accountActive.value || detailSaving.value) return;
  detailSaving.value = true;
  detailError.value = '';
  const pinned = !selectedMemo.value.pinned;
  try {
    const updated = await updateMemo(selectedMemo.value.id, {
      pinned,
      text: selectedMemo.value.text,
      version: selectedMemo.value.version,
    });
    if (unmounted || !accountActive.value) return;
    setMemoBase(updated);
    items.value = [...items.value.filter((item) => item.id !== updated.id), updated].toSorted((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      if (left.id === updated.id) return -1;
      if (right.id === updated.id) return 1;
      return 0;
    });
    message.success(pinned ? 'Memo 已固定' : 'Memo 已取消固定');
  } catch (error_) {
    detailError.value = errorMessage(error_) || '更新 Memo 固定状态失败';
    message.error(detailError.value);
  } finally {
    detailSaving.value = false;
  }
}

function removeMemo() {
  const memo = selectedMemo.value;
  if (!memo || !accountActive.value || detailSaving.value) return;
  Modal.confirm({
    centered: true,
    cancelText: '取消',
    content: '删除后 Memo 和附件都无法恢复，请确认。',
    okButtonProps: { danger: true },
    okText: '删除',
    title: '删除这条 Memo？',
    async onOk() {
      if (unmounted || !accountActive.value || selectedMemo.value?.id !== memo.id || detailSaving.value) return;
      detailSaving.value = true;
      try {
        await deleteMemo(memo.id);
        cancelDraftTimer();
        await storeDraft(memo.id, null);
        if (unmounted || !accountActive.value) return;
        message.success('Memo 已删除');
        editOpen.value = false;
        detailOpen.value = false;
        clearMemo();
        await load(page.value);
      } finally {
        detailSaving.value = false;
      }
    },
  });
}

onMounted(() => {
  if (!accountActive.value) return;
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', flushHiddenDraft);
  void load();
  try {
    const id = sessionStorage.getItem(resumeKey);
    if (id) void openMemo(id, true);
  } catch {
    message.warning('无法读取本地草稿，请检查浏览器存储设置。');
  }
});
onBeforeUnmount(() => {
  unmounted = true;
  detailRequest++;
  flushDraft();
  controller?.abort();
  window.removeEventListener('pagehide', flushDraft);
  document.removeEventListener('visibilitychange', flushHiddenDraft);
});
</script>

<template>
  <main id="main-content" class="memo-page">
    <Card class="terminal-panel filter-panel archive-filter-card" :bordered="false">
      <div class="filters-grid archive-filter-bar memo-filter-bar">
        <Input
          v-model:value="query"
          aria-label="搜索 Memo 正文或附件名"
          class="archive-search-input"
          placeholder="搜索 Memo 正文或附件名"
          allow-clear
          @press-enter="applyQuery"
        >
          <template #prefix><SearchOutlined class="archive-search-icon" /></template>
        </Input>
        <DatePicker
          v-model:value="from"
          aria-label="开始日期"
          placeholder="开始日期"
          value-format="YYYY-MM-DD"
        />
        <DatePicker
          v-model:value="to"
          aria-label="结束日期"
          placeholder="结束日期"
          value-format="YYYY-MM-DD"
        />
        <div class="archive-filter-actions">
          <Button type="primary" @click="applyQuery"><SearchOutlined />查询</Button>
          <Button @click="resetFilters">重置</Button>
        </div>
      </div>
    </Card>

    <Card class="terminal-panel archive-panel" :bordered="false">
      <header class="archive-card-toolbar">
        <h1 id="memo-timeline-title" class="archive-card-title">Memo 时间流</h1>
        <div class="archive-toolbar-actions">
          <Button type="primary" @click="router.push('/memory/new')">
            <PlusOutlined />新建 Memo
          </Button>
          <Tooltip title="刷新列表" placement="top">
            <Button aria-label="刷新列表" :loading="loading" shape="circle" @click="load()">
              <template #icon><ReloadOutlined /></template>
            </Button>
          </Tooltip>
        </div>
      </header>

      <div
        ref="results"
        class="archive-results"
        role="region"
        aria-labelledby="memo-timeline-title"
        :aria-busy="loading"
        tabindex="0"
      >
        <Skeleton v-if="loading" active :paragraph="{ rows: 8 }" />
        <Result v-else-if="error" status="error" title="读取 Memo 失败" :sub-title="error">
          <template #extra><Button @click="load()">重试</Button></template>
        </Result>
        <Empty v-else-if="items.length === 0" class="archive-empty" description="还没有 Memo 记录" />
        <div v-else class="memory-stream">
          <button
            v-for="item in items"
            :key="item.id"
            type="button"
            class="memo-list-item"
            @click="openMemo(item.id)"
          >
            <div class="memo-list-meta">
              <Tag color="green">文本 Memo</Tag>
              <Tag v-if="item.pinned" color="blue"><PushpinOutlined />已固定</Tag>
              <span class="archive-tabular">{{ formatTradingDateTime(item.createdAt) }}</span>
            </div>
            <p class="memo-list-preview">{{ item.text || '这条 Memo 只有附件。' }}</p>
            <div v-if="item.attachments.length > 0" class="memo-attachment-summary">
              <span>{{ item.attachments.length }} 个附件</span>
              <span v-for="attachment in item.attachments.slice(0, 3)" :key="attachment.id">{{
                attachment.fileName
              }}</span>
            </div>
          </button>
        </div>
      </div>

      <nav class="archive-pagination" aria-label="Memo 时间流分页">
        <span class="archive-total archive-tabular">共 <strong>{{ total }}</strong> 条记录</span>
        <Pagination
          v-if="total > pageSize"
          :current="page"
          :disabled="loading || Boolean(error)"
          :page-size="pageSize"
          :total="total"
          :show-size-changer="false"
          responsive
          show-less-items
          @change="changePage"
        />
      </nav>
    </Card>

    <Modal
      :open="detailOpen && accountActive"
      centered
      :footer="null"
      wrap-class-name="business-modal"
      width="min(76rem, 96vw)"
      :destroy-on-close="true"
      @cancel="closeMemo"
    >
      <template #title>
        <div v-if="selectedMemo" class="business-modal-heading">
          <div class="detail-title">
            <span>MEMO · {{ formatTradingDateTime(selectedMemo.createdAt) }}</span>
            <strong>Memo 详情</strong>
          </div>
          <div class="business-modal-actions">
            <Button
              class="memo-pin-button"
              :disabled="detailLoading"
              :loading="detailSaving"
              @click="toggleMemoPin"
            >
              <PushpinOutlined />{{ selectedMemo.pinned ? '取消固定' : '固定' }}
            </Button>
            <Button type="primary" :disabled="detailSaving || detailLoading" @click="editMemo()"><EditOutlined />编辑</Button>
            <Button danger :disabled="detailSaving || detailLoading" @click="removeMemo">删除</Button>
          </div>
        </div>
        <span v-else>Memo 详情</span>
      </template>

      <Skeleton v-if="detailLoading" active :paragraph="{ rows: 8 }" />
      <Result
        v-else-if="detailError && !selectedMemo"
        status="error"
        title="读取 Memo 失败"
        :sub-title="detailError"
      >
        <template #extra><Button @click="retryMemo">重试</Button></template>
      </Result>
      <div v-else-if="selectedMemo" class="memo-detail-content">
        <section class="market-panel memo-content-panel">
          <div class="page-kicker">MEMO CONTENT</div>
          <MarkdownDocument :markdown="selectedMemo.text" />
        </section>
        <section v-if="selectedMemo.attachments.length > 0" class="market-panel memo-detail-attachments">
          <h3>附件</h3>
          <div
            v-for="attachment in selectedMemo.attachments"
            :key="attachment.id"
            class="memo-attachment-card"
          >
            <Image
              v-if="attachment.contentType.startsWith('image/')"
              :src="apiUrl(attachment.accessUrl)"
              :alt="attachment.fileName"
              :width="72"
              :height="72"
              preview
            />
            <div>
              <strong>{{ attachment.fileName }}</strong><small>{{ formatBytes(attachment.size) }} · {{ formatTradingDateTime(attachment.createdAt) }}</small>
            </div>
            <Button type="link" :href="apiUrl(attachment.accessUrl)" target="_blank">打开</Button>
          </div>
        </section>
      </div>
    </Modal>

    <Modal
      :open="editOpen && accountActive"
      centered
      width="min(46rem, 94vw)"
      :destroy-on-close="true"
      wrap-class-name="business-modal"
      @cancel="closeEditor"
    >
      <template #title>
        <div class="detail-title">
          <span>MEMO EDITOR</span>
          <strong>编辑 Memo</strong>
        </div>
      </template>

      <div v-if="selectedMemo" class="memo-modal-body">
        <div v-if="conflict" role="alert">
          <strong>服务端正文已更新，请对照下方草稿选择要保留的内容。</strong>
          <pre style="white-space: pre-wrap; overflow-wrap: anywhere">{{ selectedMemo.text }}</pre>
          <Button @click="resolveConflict(false)">保留草稿</Button>
          <Button @click="resolveConflict(true)">使用服务端正文</Button>
        </div>
        <textarea
          v-model="detailModel.text"
          :disabled="detailSaving"
          class="memo-editor-textarea"
          rows="10"
          placeholder="写下一段文字"
        ></textarea>
        <p v-if="draftError" class="form-alert" role="alert">{{ draftError }}</p>
        <span v-else-if="draftStatus" class="muted" role="status">{{ draftStatus }}</span>
        <p v-if="detailError" class="form-alert" role="alert">{{ detailError }}</p>
        <div class="memo-upload-row">
          <Upload
            :disabled="detailSaving"
            :before-upload="
              (file) => {
                onDetailFiles([file]);
                return false;
              }
            "
            :show-upload-list="false"
            :multiple="true"
          >
            <Button>添加图片/文件</Button>
          </Upload>
          <span class="muted">最多 12 个文件，单个不超过 20 MB</span>
        </div>
        <div v-if="detailFiles.length > 0" class="memo-pending-files">
          <Tag
            v-for="file in detailFiles"
            :key="`${file.name}-${file.size}`"
            :closable="!detailSaving"
            @close="detailFiles = detailFiles.filter((item) => item !== file)"
          >
            {{ file.name }} · {{ formatBytes(file.size) }}
          </Tag>
        </div>
        <div v-if="selectedMemo.attachments.length > 0" class="memo-detail-attachments">
          <h3>附件</h3>
          <div
            v-for="attachment in selectedMemo.attachments"
            :key="attachment.id"
            class="memo-attachment-card"
          >
            <Image
              v-if="attachment.contentType.startsWith('image/')"
              :src="apiUrl(attachment.accessUrl)"
              :alt="attachment.fileName"
              :width="72"
              :height="72"
              preview
            />
            <div>
              <strong>{{ attachment.fileName }}</strong><small>{{ formatBytes(attachment.size) }} · {{ formatTradingDateTime(attachment.createdAt) }}</small>
            </div>
            <Button type="link" :href="apiUrl(attachment.accessUrl)" target="_blank">打开</Button>
          </div>
        </div>
      </div>
      <template #footer>
        <div v-if="selectedMemo" class="memo-modal-actions">
          <Button @click="closeEditor">关闭</Button>
          <Button type="primary" :disabled="conflict" :loading="detailSaving" @click="saveMemo">保存</Button>
        </div>
      </template>
    </Modal>
  </main>
</template>
