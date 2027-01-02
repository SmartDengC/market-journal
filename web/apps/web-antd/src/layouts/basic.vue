<script lang="ts" setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';

import { Settings } from '@vben/icons';
import { BasicLayout, GlobalSearch, UserDropdown } from '@vben/layouts';
import { useAccessStore, useUserStore } from '@vben/stores';
import { openWindow } from '@vben/utils';

import { useAuthStore } from '#/store';

const router = useRouter();
const accessStore = useAccessStore();
const authStore = useAuthStore();
const userStore = useUserStore();

const avatar = '/favicon.svg';
const menus = computed(() => [
  {
    handler: () =>
      openWindow('https://github.com/SmartDengC/stock-exchange-reviews', {
        target: '_blank',
      }),
    icon: 'lucide:github',
    text: 'GitHub',
  },
]);

function handleLogout() {
  return authStore.logout();
}
</script>

<template>
  <BasicLayout
    @clear-preferences-and-logout="handleLogout"
    @click-logo="router.push('/')"
  >
    <template #global-search>
      <GlobalSearch :menus="accessStore.accessMenus" class="market-menu-search" />
    </template>
    <template #preferences>
      <div class="mr-1">
        <button
          type="button"
          class="inline-flex size-8 items-center justify-center rounded-full text-foreground/80 hover:bg-accent hover:text-accent-foreground"
          aria-label="设置"
          @click="router.push('/trading/settings')"
        >
          <Settings class="size-4 text-foreground" />
        </button>
      </div>
    </template>
    <template #user-dropdown>
      <UserDropdown
        :avatar
        :menus
        :text="userStore.userInfo?.realName"
        description="市场日记账户"
        tag-text="Terminal"
        @logout="handleLogout"
        @clear-preferences-and-logout="handleLogout"
      />
    </template>
  </BasicLayout>
</template>
