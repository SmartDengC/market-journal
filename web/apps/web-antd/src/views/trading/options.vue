<script lang="ts" setup>
import type {
  TradingOption,
  TradingOptionKind,
  TradingOptionsResponse,
} from '#/shared/types/trading';

import { computed, onMounted, reactive, ref, watch } from 'vue';

import {
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons-vue';
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Form,
  FormItem,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Select,
  Skeleton,
  Switch,
  Tooltip,
} from 'ant-design-vue';

import {
  deleteTradingOption,
  getTradingOptions,
  updateTradingOption,
  updateTradingOptions,
} from '#/api';
import { errorMessage } from '#/lib/trading';

const kindLabels: Record<TradingOptionKind, string> = {
  emotion: '情绪',
  error_tag: '错误标签',
  instrument_code: '证券代码',
  strategy: '策略',
  symbol: '标的',
  timeframe: '周期',
};
const kindOptions = Object.entries(kindLabels).map(([value, label]) => ({ label, value }));
const kindFilterOptions = [{ label: '全部分类', value: '' }, ...kindOptions];
const statusOptions = [
  { label: '全部状态', value: '' },
  { label: '启用', value: 'active' },
  { label: '停用', value: 'inactive' },
];

type StatusFilter = '' | 'active' | 'inactive';
type FormMode = 'create' | 'edit' | 'view';

const data = ref<null | TradingOptionsResponse>(null);
const loading = ref(true);
const refreshing = ref(false);
const failure = ref('');
const activeAction = ref('');
const deleting = ref(false);
const status = ref('');
const statusTone = ref<'error' | 'success'>('success');
const page = ref(1);
const pageSize = ref(20);
const selectedIds = ref<string[]>([]);

const draft = reactive({ kind: '' as TradingOptionKind | '', query: '', status: '' as StatusFilter });
const applied = reactive({ kind: '' as TradingOptionKind | '', query: '', status: '' as StatusFilter });

const filteredOptions = computed(() => {
  let items = data.value?.options ?? [];
  const query = applied.query.toLowerCase();
  if (query) items = items.filter((item) => item.label.toLowerCase().includes(query));
  if (applied.kind) items = items.filter((item) => item.kind === applied.kind);
  if (applied.status === 'active') items = items.filter((item) => item.active);
  if (applied.status === 'inactive') items = items.filter((item) => !item.active);
  return items;
});

const pageRows = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return filteredOptions.value.slice(start, start + pageSize.value);
});

const allPageSelected = computed(
  () => pageRows.value.length > 0 && pageRows.value.every((item) => selectedIds.value.includes(item.id)),
);
const somePageSelected = computed(
  () => pageRows.value.some((item) => selectedIds.value.includes(item.id)) && !allPageSelected.value,
);

watch(filteredOptions, (items) => {
  const pages = Math.max(1, Math.ceil(items.length / pageSize.value));
  if (page.value > pages) page.value = pages;
});

watch(pageSize, () => {
  page.value = 1;
});

const modalOpen = ref(false);
const mode = ref<FormMode>('create');
const editing = ref<TradingOption | null>(null);
const saving = ref(false);
const formError = ref('');
const form = reactive<{ active: boolean; kind: TradingOptionKind; label: string; sortOrder: number }>({
  active: true,
  kind: 'strategy',
  label: '',
  sortOrder: 0,
});

const modalTitle = computed(() => {
  if (mode.value === 'view') return '查看字段';
  return mode.value === 'edit' ? '编辑字段' : '新增字段';
});

function isChecked(event: unknown) {
  return Boolean((event as { target?: { checked?: boolean } }).target?.checked);
}

function setSelected(id: string, checked: boolean) {
  selectedIds.value = checked
    ? [...new Set([...selectedIds.value, id])]
    : selectedIds.value.filter((item) => item !== id);
}

function togglePage(checked: boolean) {
  const ids = pageRows.value.map((item) => item.id);
  selectedIds.value = checked
    ? [...new Set([...selectedIds.value, ...ids])]
    : selectedIds.value.filter((id) => !ids.includes(id));
}

function runSearch() {
  applied.query = draft.query.trim();
  applied.kind = draft.kind;
  applied.status = draft.status;
  page.value = 1;
}

function resetSearch() {
  draft.query = '';
  draft.kind = '';
  draft.status = '';
  runSearch();
}

function fillForm(item: TradingOption | null) {
  formError.value = '';
  form.kind = item?.kind ?? 'strategy';
  form.label = item?.label ?? '';
  form.sortOrder = item?.sortOrder ?? (data.value?.options.length ?? 0);
  form.active = item?.active ?? true;
}

function openCreate() {
  mode.value = 'create';
  editing.value = null;
  fillForm(null);
  modalOpen.value = true;
}

function openForm(item: TradingOption, next: FormMode) {
  mode.value = next;
  editing.value = item;
  fillForm(item);
  modalOpen.value = true;
}

async function saveOption() {
  if (mode.value === 'view') return;
  const label = form.label.trim();
  if (!label) {
    formError.value = '请输入字段名称。';
    return;
  }
  formError.value = '';
  saving.value = true;
  status.value = '';
  try {
    if (editing.value && mode.value === 'edit') {
      await updateTradingOption(editing.value.id, {
        active: form.active,
        kind: form.kind,
        label,
        sortOrder: form.sortOrder,
      });
    } else {
      await updateTradingOptions({
        options: [{ active: form.active, kind: form.kind, label, sortOrder: form.sortOrder }],
      });
    }
    modalOpen.value = false;
    status.value = mode.value === 'edit' ? '字段已更新。' : '字段已新增。';
    statusTone.value = 'success';
    await load();
  } catch (error) {
    status.value = errorMessage(error);
    statusTone.value = 'error';
  } finally {
    saving.value = false;
  }
}

function toggleOption(item: TradingOption) {
  if (activeAction.value) return;
  activeAction.value = item.id;
  status.value = '';
  updateTradingOption(item.id, {
    active: !item.active,
    kind: item.kind,
    label: item.label,
    sortOrder: item.sortOrder,
  })
    .then(async () => {
      status.value = `${item.label}已${item.active ? '停用' : '启用'}。`;
      statusTone.value = 'success';
      await load();
    })
    .catch((error) => {
      status.value = errorMessage(error);
      statusTone.value = 'error';
    })
    .finally(() => {
      activeAction.value = '';
    });
}

async function deleteIds(ids: string[], success: string) {
  deleting.value = true;
  status.value = '';
  try {
    for (const id of ids) await deleteTradingOption(id);
    selectedIds.value = selectedIds.value.filter((id) => !ids.includes(id));
    status.value = success;
    statusTone.value = 'success';
    await load();
  } catch (error) {
    status.value = errorMessage(error);
    statusTone.value = 'error';
    await load();
  } finally {
    deleting.value = false;
  }
}

function removeOption(item: TradingOption) {
  Modal.confirm({
    cancelText: '取消',
    centered: true,
    content: `确认删除「${item.label}」？此操作不可撤销。`,
    okText: '确认删除',
    okType: 'danger',
    title: '删除确认',
    onOk: () => deleteIds([item.id], '字段已删除。'),
  });
}

function removeSelected() {
  const count = selectedIds.value.length;
  Modal.confirm({
    cancelText: '取消',
    centered: true,
    content: `确认批量删除已勾选的 ${count} 条记录？此操作不可撤销。`,
    okText: '确认删除',
    okType: 'danger',
    title: '批量删除确认',
    onOk: () => deleteIds([...selectedIds.value], `已删除 ${count} 条字段。`),
  });
}

async function load() {
  if (data.value) refreshing.value = true;
  else loading.value = true;
  failure.value = '';
  try {
    data.value = await getTradingOptions();
    const ids = new Set(data.value.options.map((item) => item.id));
    selectedIds.value = selectedIds.value.filter((id) => ids.has(id));
  } catch (error) {
    const message = errorMessage(error);
    if (data.value) {
      status.value = message;
      statusTone.value = 'error';
    } else {
      failure.value = message;
    }
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="data-config-page">
    <Alert v-if="status" :type="statusTone" show-icon :message="status" />

    <section class="market-panel data-config-filter">
      <Input
        v-model:value="draft.query"
        allow-clear
        placeholder="搜索字段名称"
        aria-label="搜索字段名称"
        @press-enter="runSearch"
      />
      <Select v-model:value="draft.kind" aria-label="字段分类" :options="kindFilterOptions" />
      <Select v-model:value="draft.status" aria-label="字段状态" :options="statusOptions" />
      <div class="data-config-filter-actions">
        <Button type="primary" @click="runSearch">查询</Button>
        <Button @click="resetSearch">重置</Button>
      </div>
    </section>

    <section class="market-panel ledger-panel">
      <div class="data-config-toolbar">
        <div>
          <h2>数据配置</h2>
          <p>维护交易录入时使用的下拉选项。</p>
        </div>
        <div class="data-config-toolbar-actions">
          <Button type="primary" @click="openCreate"><PlusOutlined />新增</Button>
          <Button v-if="selectedIds.length" danger :loading="deleting" @click="removeSelected">
            <DeleteOutlined />批量删除 ({{ selectedIds.length }})
          </Button>
          <Tooltip title="刷新列表">
            <Button shape="circle" aria-label="刷新列表" :loading="refreshing" @click="load">
              <ReloadOutlined v-if="!refreshing" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <Skeleton v-if="loading" active :paragraph="{ rows: 8 }" />
      <Alert v-else-if="failure && !data" type="error" show-icon :message="failure">
        <template #extra><Button @click="load">重试</Button></template>
      </Alert>
      <template v-else>
        <div class="ledger-table-wrap">
          <table class="ledger-table">
            <thead>
              <tr>
                <th class="data-config-check">
                  <Checkbox
                    :checked="allPageSelected"
                    :disabled="pageRows.length === 0"
                    :indeterminate="somePageSelected"
                    aria-label="选择本页"
                    @change="togglePage(isChecked($event))"
                  />
                </th>
                <th>字段分类</th>
                <th>字段名称</th>
                <th>排序</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in pageRows" :key="item.id">
                <td class="data-config-check">
                  <Checkbox
                    :checked="selectedIds.includes(item.id)"
                    :aria-label="`选择${item.label}`"
                    @change="setSelected(item.id, isChecked($event))"
                  />
                </td>
                <td>{{ kindLabels[item.kind] }}</td>
                <td><strong>{{ item.label }}</strong></td>
                <td>{{ item.sortOrder }}</td>
                <td>
                  <Switch
                    :checked="item.active"
                    :loading="activeAction === item.id"
                    @change="toggleOption(item)"
                  />
                </td>
                <td>
                  <div class="data-config-actions">
                    <Tooltip title="查看">
                      <Button type="text" aria-label="查看" @click="openForm(item, 'view')">
                        <EyeOutlined />
                      </Button>
                    </Tooltip>
                    <Tooltip title="编辑">
                      <Button type="text" aria-label="编辑" @click="openForm(item, 'edit')">
                        <EditOutlined />
                      </Button>
                    </Tooltip>
                    <Tooltip title="删除">
                      <Button type="text" class="is-delete" aria-label="删除" @click="removeOption(item)">
                        <DeleteOutlined />
                      </Button>
                    </Tooltip>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Empty
          v-if="filteredOptions.length === 0"
          description="暂无数据记录"
          :image="Empty.PRESENTED_IMAGE_SIMPLE"
        />
        <div v-else class="ledger-pagination data-config-pagination">
          <span>共 <strong>{{ filteredOptions.length }}</strong> 条记录</span>
          <Pagination
            v-model:current="page"
            v-model:page-size="pageSize"
            :page-size-options="['10', '20', '50']"
            show-size-changer
            :total="filteredOptions.length"
          />
        </div>
      </template>
    </section>

    <Modal
      v-model:open="modalOpen"
      centered
      wrap-class-name="business-modal"
      :title="modalTitle"
      :confirm-loading="saving"
      :ok-button-props="{ disabled: mode === 'view' }"
      @ok="saveOption"
    >
      <template v-if="mode === 'view'" #footer>
        <Button @click="modalOpen = false">关闭</Button>
        <Button type="primary" @click="mode = 'edit'">编辑</Button>
      </template>
      <Alert v-if="formError" class="data-config-form-error" type="error" show-icon :message="formError" />
      <Form layout="vertical">
        <FormItem label="字段分类">
          <Select v-model:value="form.kind" :disabled="mode === 'view'" :options="kindOptions" />
        </FormItem>
        <FormItem label="字段名称">
          <Input
            v-model:value="form.label"
            :disabled="mode === 'view'"
            placeholder="例：趋势突破"
            @press-enter="saveOption"
          />
        </FormItem>
        <FormItem label="排序">
          <InputNumber v-model:value="form.sortOrder" :disabled="mode === 'view'" :min="0" style="width: 100%;" />
        </FormItem>
        <FormItem label="状态">
          <Switch v-model:checked="form.active" :disabled="mode === 'view'" />
        </FormItem>
      </Form>
    </Modal>
  </div>
</template>
