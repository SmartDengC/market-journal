<script lang="ts" setup>
import {
  FileTextOutlined,
  LineChartOutlined,
  SafetyOutlined,
} from '@ant-design/icons-vue';
</script>

<template>
  <main class="login-shell">
    <div class="login-container">
      <section class="login-intro" aria-label="市场日记简介">
        <div class="login-brand">
          <img
            alt="市场日记"
            class="login-brand-logo"
            src="/favicon.svg"
          />
          <div>
            <div class="login-brand-name">市场日记</div>
            <div class="login-brand-sub">个人市场研究终端</div>
          </div>
        </div>

        <div class="login-intro-copy">
          <h2 class="login-intro-title">回到你的复盘现场</h2>
          <p class="login-intro-desc">
            在一个安静、可控的个人工作台里，把每日市场观察、逐笔交易与行为复盘沉淀为可追溯的经验。
          </p>
        </div>

        <ul class="login-points">
          <li>
            <FileTextOutlined class="login-points-icon" aria-hidden="true" />
            <span>日报与周报研究归档，完整留存当日判断与复盘脉络</span>
          </li>
          <li>
            <SafetyOutlined class="login-points-icon" aria-hidden="true" />
            <span>逐笔交易、日复盘与截图证据统一管理，会话认证保护</span>
          </li>
          <li>
            <LineChartOutlined class="login-points-icon" aria-hidden="true" />
            <span>按市场、策略、情绪与错误标签统计长期执行表现</span>
          </li>
        </ul>
      </section>

      <RouterView />
    </div>
  </main>
</template>
