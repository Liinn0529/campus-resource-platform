<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import { computed, onMounted, onUnmounted } from 'vue'
import { useSessionStore } from './stores/session'
import { statusLabel } from './workflows/policy'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const syncExamples = computed(() => {
  if (['classroom-applications', 'approvals', 'approval-detail'].includes(String(route.name))) {
    return [statusLabel('APPROVED_PENDING_SYNC'), statusLabel('RELEASING')]
  }
  if (['student-repairs', 'maintenance', 'maintenance-detail'].includes(String(route.name))) {
    return [statusLabel('BLOCKING_ROOM'), statusLabel('WAITING_ACCEPTANCE', 'RELEASE')]
  }
  return []
})
const canViewReservations = computed(() => session.user?.permissions.includes('reservation:view:self') ?? false)
const canViewSpaces = computed(() => session.user?.permissions.includes('space:view') ?? false)
const isStudent = computed(() => session.user?.roles.includes('STUDENT') ?? false)

async function logout() {
  session.logout()
  await router.replace('/login')
}

function handleSessionExpired() {
  if (!session.user) return
  session.logout()
  void router.replace({ path: '/login', query: { redirect: route.fullPath } })
}

onMounted(() => globalThis.window.addEventListener('campus:session-expired', handleSessionExpired))
onUnmounted(() => globalThis.window.removeEventListener('campus:session-expired', handleSessionExpired))
</script>

<template>
  <div
    v-if="route.meta.requiresAuth"
    class="app-frame"
  >
    <header class="app-header">
      <RouterLink
        class="identity"
        :to="session.landingPath"
      >
        <span class="identity-mark">校</span><span>校园资源服务平台</span>
      </RouterLink>
      <nav aria-label="主导航">
        <template v-if="route.path.startsWith('/admin')">
          <RouterLink
            v-if="canViewSpaces"
            to="/student/rooms"
          >
            房间查询
          </RouterLink>
          <RouterLink
            v-for="link in session.adminLinks"
            :key="link.path"
            :to="link.path"
          >
            {{ link.label }}
          </RouterLink>
        </template>
        <template v-else>
          <RouterLink
            v-if="canViewReservations"
            to="/student/home"
          >
            首页
          </RouterLink><RouterLink
            v-if="canViewReservations"
            to="/student/reservations"
          >
            我的预约
          </RouterLink><RouterLink
            v-if="canViewSpaces"
            to="/student/rooms"
          >
            预约座位
          </RouterLink><RouterLink
            v-if="canViewReservations"
            to="/student/history"
          >
            预约历史
          </RouterLink>
          <RouterLink
            v-if="isStudent"
            to="/student/classroom-applications"
          >
            教室申请
          </RouterLink>
          <RouterLink
            v-if="isStudent"
            to="/student/repairs"
          >
            物业报修
          </RouterLink>
          <RouterLink
            v-if="session.canApprove"
            to="/approvals"
          >
            教室审批
          </RouterLink>
          <RouterLink
            v-if="session.canManageMaintenance"
            to="/maintenance"
          >
            维修工单
          </RouterLink>
          <RouterLink
            v-if="session.adminLinks.length"
            :to="session.adminLinks[0].path"
          >
            管理
          </RouterLink>
          <RouterLink to="/assistant">
            智能助手
          </RouterLink>
        </template>
      </nav>
      <div class="account">
        <span>{{ session.user?.displayName }}</span><button
          class="text-button"
          @click="logout"
        >
          退出
        </button>
      </div>
    </header>
    <details
      v-if="syncExamples.length"
      :key="route.path"
      class="sync-guide"
    >
      <summary>如何判断房间占用或释放是否成功？</summary>
      <div>
        <span
          v-for="label in syncExamples"
          :key="label"
          class="sync-pending"
        >{{ label }}</span>
        <span class="sync-failed">{{ statusLabel('SYNC_FAILED') }}</span>
      </div>
      <p>黄色表示正在处理，红色表示同步失败。请在详情中确认结果，失败时联系管理员核实。</p>
    </details>
    <RouterView />
    <footer class="app-footer">
      校园资源服务平台
    </footer>
  </div>
  <RouterView v-else />
</template>
