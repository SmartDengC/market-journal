<script lang="ts" setup>
import type { AccountSettings } from '#/api';
import type { TradingOptionsResponse } from '#/shared/types/trading';

import { onMounted, reactive, ref } from 'vue';

import {
  Alert,
  Button,
  Form,
  FormItem,
  Input,
  InputNumber,
  InputPassword,
  Skeleton,
} from 'ant-design-vue';

import { changePassword, fetchAccount, getTradingOptions, updateAccount, updateTradingOptions } from '#/api';
import PageFrame from '#/components/page-frame.vue';
import { errorMessage } from '#/lib/trading';

const data = ref<null | TradingOptionsResponse>(null);
const account = ref<AccountSettings | null>(null);
const loading = ref(true);
const failure = ref('');
const activeAction = ref('');
const status = ref('');
const statusTone = ref<'error' | 'success'>('success');
const rate = ref('7.2');
const sessionHours = ref<number>();
const passwordForm = reactive({
  confirmPassword: '',
  currentPassword: '',
  newPassword: '',
});

const confirmRules = [
  { message: '请再次输入新密码', required: true },
  {
    validator: async (_rule: unknown, value: string) => {
      if (value && value !== passwordForm.newPassword) {
        throw new Error('两次输入的新密码不一致');
      }
    },
  },
];

async function load() {
  const initial = data.value == null && account.value == null;
  if (initial) loading.value = true;
  failure.value = '';
  try {
    const [options, accountSettings] = await Promise.all([getTradingOptions(), fetchAccount()]);
    data.value = options;
    rate.value = options.settings.defaultUsdtCnyRate;
    account.value = accountSettings;
    sessionHours.value = accountSettings.sessionHours;
  } catch (error) {
    failure.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

async function perform(action: string, success: string, update: () => Promise<unknown>) {
  if (activeAction.value) return;
  activeAction.value = action;
  status.value = '';
  try {
    await update();
    status.value = success;
    statusTone.value = 'success';
    await load();
  } catch (error) {
    status.value = errorMessage(error);
    statusTone.value = 'error';
  } finally {
    activeAction.value = '';
  }
}

function saveRate() {
  return perform('rate', '默认汇率已保存；历史交易不会重算。', () => updateTradingOptions({ defaultUsdtCnyRate: rate.value }));
}

function saveSession() {
  const hours = sessionHours.value;
  if (hours == null || hours < 1 || hours > 720) {
    status.value = '会话时长须为 1–720 小时';
    statusTone.value = 'error';
    return;
  }
  return perform('session', '会话时长已保存，重新登录后生效。', () =>
    updateAccount({ sessionHours: hours }),
  );
}

function savePassword() {
  return perform('password', '密码已更新，其他设备需要重新登录。', async () => {
    await changePassword({
      currentPassword: passwordForm.currentPassword,
      newPassword: passwordForm.newPassword,
    });
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
  });
}

onMounted(load);
</script>

<template>
  <PageFrame kicker="SETTINGS" title="设置" subtitle="默认汇率与账号。">
    <Skeleton v-if="loading" active :paragraph="{ rows: 8 }" />
    <Alert v-else-if="failure" type="error" show-icon :message="failure" />
    <section v-else class="settings-stack">
      <Alert v-if="status" :type="statusTone" show-icon :message="status" />
      <article class="market-panel">
        <header class="panel-heading"><div><div class="page-kicker">FX SNAPSHOT</div><h2>默认 USDT/CNY 汇率</h2></div></header>
        <p class="muted">只用于新交易的默认值；每笔交易保存自己的汇率，修改这里不会改变历史盈亏。</p>
        <div class="settings-inline"><InputNumber v-model:value="rate" string-mode :min="0" :step="0.01" aria-label="默认汇率" /><Button type="primary" :loading="activeAction === 'rate'" @click="saveRate">保存汇率</Button></div>
      </article>
      <article v-if="account" class="market-panel">
        <header class="panel-heading"><div><div class="page-kicker">ACCOUNT</div><h2>账号</h2></div></header>
        <p class="muted">{{ account.passwordOverridden ? '登录密码已在本页修改。' : '登录密码仍使用部署时配置的初始密码。' }}</p>
        <Form class="account-form" layout="vertical" :required-mark="false" @finish="saveSession">
          <FormItem label="用户名">
            <Input :value="account.username" disabled />
          </FormItem>
          <FormItem label="会话时长（小时）">
            <InputNumber v-model:value="sessionHours" :min="1" :max="720" :precision="0" aria-label="会话时长" />
          </FormItem>
          <p class="muted">已登录的浏览器要到当前会话过期，或重新登录，才会使用新时长。</p>
          <Button html-type="submit" type="primary" :loading="activeAction === 'session'">保存会话时长</Button>
        </Form>
        <h3>修改密码</h3>
        <p class="muted">新密码为 8–20 个字符。修改成功后，其他已登录设备会退出，当前浏览器保持登录。</p>
        <Form class="account-form" :model="passwordForm" layout="vertical" :required-mark="false" @finish="savePassword">
          <FormItem label="当前密码" name="currentPassword" :rules="[{ required: true, message: '请输入当前密码' }]">
            <InputPassword v-model:value="passwordForm.currentPassword" autocomplete="current-password" />
          </FormItem>
          <FormItem label="新密码" name="newPassword" :rules="[{ required: true, message: '请输入新密码' }, { min: 8, max: 20, message: '新密码长度须为 8-20 位' }]">
            <InputPassword v-model:value="passwordForm.newPassword" autocomplete="new-password" />
          </FormItem>
          <FormItem label="确认新密码" name="confirmPassword" :rules="confirmRules">
            <InputPassword v-model:value="passwordForm.confirmPassword" autocomplete="new-password" />
          </FormItem>
          <Button html-type="submit" type="primary" :loading="activeAction === 'password'">更新密码</Button>
        </Form>
      </article>
    </section>
  </PageFrame>
</template>
