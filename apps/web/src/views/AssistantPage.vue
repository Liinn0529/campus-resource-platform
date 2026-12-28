<script setup lang="ts">
import { computed, ref } from 'vue'
import { api } from '../lib/api'
import { useSessionStore } from '../stores/session'
import { AssistantToolRunner } from '../assistant/runner'
import type { AssistantTurnOutcome, PendingDraft } from '../assistant/types'

interface MessageItem {
  id: number
  sender: 'user' | 'assistant'
  text: string
  outcome?: AssistantTurnOutcome
}

const session = useSessionStore()
const runner = new AssistantToolRunner(api)

const input = ref('')
const busy = ref(false)
const pendingDraft = ref<PendingDraft | null>(null)
const nextId = ref(2)
const messages = ref<MessageItem[]>([
  {
    id: 1,
    sender: 'assistant',
    text: '你好，我是受控校园资源业务助手。我只负责把你的自然语言解析为结构化意图并调用平台公开 REST API（沿用当前登录账号的真实后端权限，绝不直连数据库、不猜测必填参数）。你可以直接输入需求或点击下方快捷示例体验。',
  },
])

const roleSummary = computed(() => (session.user?.roles.join(' / ') || '未分配角色'))

const quickPrompts = [
  { label: '查空座（带插座）', text: '查询明天 14:00-16:00 A101 带插座的空座' },
  { label: '预约座位', text: '帮我预约明天 14:00-15:00 A101 的 S01 座位' },
  { label: '查预约历史', text: '查看我的预约历史' },
  { label: '教室申请（触发缺参追问）', text: '我想申请明天的 A201 教室' },
  { label: '补全申请参数', text: '14:00-16:00，用途：软件工程课程小组答辩' },
  { label: '查我的教室申请', text: '查询我的教室申请' },
  { label: '提交物业报修', text: '提交报修：B201 空调故障无法制冷' },
  { label: '查我的报修工单', text: '查询我的报修工单' },
]

async function sendMessage(preset?: string) {
  const text = (preset ?? input.value).trim()
  if (!text || busy.value) return
  input.value = ''
  messages.value.push({ id: nextId.value++, sender: 'user', text })
  busy.value = true
  try {
    const outcome = await runner.handleMessage(text, pendingDraft.value)
    pendingDraft.value = outcome.pendingDraft
    messages.value.push({
      id: nextId.value++,
      sender: 'assistant',
      text: outcome.reply,
      outcome,
    })
  } finally {
    busy.value = false
  }
}

function resetDraft() {
  pendingDraft.value = null
}
</script>

<template>
  <main class="student-page catalog-page assistant-page">
    <p class="eyebrow">
      附加能力 · 受控自然语言业务助手
    </p>
    <h1>智能业务助手</h1>
    <p class="description">
      仅执行「自然语言 → 意图识别 → 公开 API 工具调用 → 结构化结果」；当前身份：<strong>{{ session.user?.displayName }}</strong>（<code>{{ roleSummary }}</code>）。所有鉴权、并发冲突、审批与工单状态均由后端业务服务决定。
    </p>

    <section
      class="assistant-tools-bar"
      aria-label="支持的公开工具清单"
    >
      <span class="assistant-badge">M1: searchSeats / createReservation / listReservationHistory</span>
      <span class="assistant-badge">M2: create / get / cancelClassroomApplication</span>
      <span class="assistant-badge">M3: create / get / cancelRepairTicket</span>
    </section>

    <section
      class="assistant-prompts"
      aria-label="快捷示例"
    >
      <button
        v-for="item in quickPrompts"
        :key="item.label"
        type="button"
        class="outline-button assistant-chip"
        :disabled="busy"
        @click="sendMessage(item.text)"
      >
        {{ item.label }}
      </button>
    </section>

    <div
      v-if="pendingDraft"
      class="assistant-pending"
      role="status"
    >
      <div>
        <strong>待补全草稿：{{ pendingDraft.tool }}</strong>
        <span>仍需补充：{{ pendingDraft.missingFields.join('、') }}</span>
      </div>
      <button
        type="button"
        class="text-button"
        @click="resetDraft"
      >
        清空草稿
      </button>
    </div>

    <section
      class="assistant-thread"
      aria-label="对话记录"
    >
      <article
        v-for="msg in messages"
        :key="msg.id"
        class="assistant-message"
        :class="msg.sender"
      >
        <header class="assistant-message-head">
          <strong>{{ msg.sender === 'user' ? (session.user?.displayName ?? '我') : '智能助手' }}</strong>
          <span
            v-if="msg.outcome"
            class="status-pill"
            :class="msg.outcome.kind"
          >
            {{ msg.outcome.intentSummary }}
          </span>
        </header>
        <p class="assistant-text">
          {{ msg.text }}
        </p>

        <ul
          v-if="msg.outcome?.missingFields.length"
          class="assistant-missing-list"
        >
          <li
            v-for="field in msg.outcome.missingFields"
            :key="field"
          >
            缺少参数：{{ field }}
          </li>
        </ul>

        <div
          v-if="msg.outcome?.trace"
          class="assistant-trace"
        >
          <div class="assistant-trace-row">
            <span>工具调用</span>
            <code>{{ msg.outcome.trace.tool }}</code>
          </div>
          <div class="assistant-trace-row">
            <span>公开 API</span>
            <code>{{ msg.outcome.trace.method }} {{ msg.outcome.trace.endpoint }}</code>
          </div>
          <div class="assistant-trace-row">
            <span>后端状态</span>
            <code>HTTP {{ msg.outcome.trace.httpStatus ?? 'N/A' }}<template v-if="msg.outcome.errorCode"> · {{ msg.outcome.errorCode }}</template></code>
          </div>
          <div
            v-if="msg.outcome.trace.requestId"
            class="assistant-trace-row"
          >
            <span>Request ID</span>
            <code>{{ msg.outcome.trace.requestId }}</code>
          </div>
        </div>

        <div
          v-if="msg.outcome?.items.length"
          class="assistant-items"
        >
          <div
            v-for="(item, idx) in msg.outcome.items"
            :key="idx"
            class="assistant-item-card"
          >
            <div>
              <strong>{{ item.title }}</strong>
              <p>{{ item.meta }}</p>
            </div>
            <div class="assistant-item-actions">
              <span
                v-if="item.status"
                class="status-pill"
              >{{ item.status }}</span>
              <RouterLink
                v-if="item.link"
                :to="item.link"
              >
                查看详情
              </RouterLink>
            </div>
          </div>
        </div>
      </article>
    </section>

    <form
      class="assistant-composer"
      @submit.prevent="sendMessage()"
    >
      <label
        class="sr-only"
        for="assistant-input"
      >输入自然语言业务指令</label>
      <input
        id="assistant-input"
        v-model="input"
        type="text"
        placeholder="例如：帮我查明天 14:00-16:00 A101 带插座的空座，或：申请明天 14:00-16:00 A201 教室，用途：小组讨论"
        :disabled="busy"
      >
      <button
        type="submit"
        class="primary-button"
        :disabled="busy || !input.trim()"
      >
        {{ busy ? '调用 API 中…' : '发送指令' }}
      </button>
    </form>
  </main>
</template>
