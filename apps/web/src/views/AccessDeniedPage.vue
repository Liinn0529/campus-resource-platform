<script setup lang="ts">
import { useSessionStore } from '../stores/session'
const session = useSessionStore()
</script>

<template>
  <main class="not-found forbidden-page">
    <p class="eyebrow">
      访问控制
    </p>
    <h1>当前账号无权访问</h1>
    <p class="description">
      此页面要求的角色或权限不在当前账号范围内。菜单显隐仅用于导航，实际访问仍由服务端授权。
    </p>
    <RouterLink
      v-if="session.authenticated && session.landingPath !== '/forbidden'"
      :to="session.landingPath"
    >
      返回我的首页
    </RouterLink>
    <RouterLink
      to="/login"
      @click="session.logout()"
    >
      切换账号
    </RouterLink>
  </main>
</template>
