import type { AssistantSlots, AssistantToolName, ParsedIntent, PendingDraft } from './types'

const SHANGHAI_OFFSET_MS = 8 * 3_600_000

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatShanghaiDate(date: Date, addDays = 0): string {
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS + addDays * 86_400_000)
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

export function buildShanghaiIso(dateStr: string, hour: number): string {
  return `${dateStr}T${pad2(hour)}:00:00+08:00`
}

function adjustHour(rawHour: number, period?: string): number | undefined {
  if (!Number.isInteger(rawHour) || rawHour < 0 || rawHour > 24) return undefined
  if (period === '下午' || period === '晚上' || period === '傍晚') {
    if (rawHour >= 1 && rawHour <= 11) return rawHour + 12
  }
  return rawHour
}

function parseChineseDigitHour(token: string): number | undefined {
  if (/^\d{1,2}$/.test(token)) return Number(token)
  const map: Record<string, number> = {
    零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
    十一: 11, 十二: 12,
  }
  return map[token]
}

export function extractSlots(input: string, now: Date = new Date()): AssistantSlots {
  const text = input.trim()
  const slots: AssistantSlots = {}

  // Date extraction (ISO YYYY-MM-DD or YYYY年M月D日 or 今天/明天/后天)
  const isoDate = text.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  const cnDate = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日?/)
  if (isoDate) {
    slots.date = `${isoDate[1]}-${pad2(Number(isoDate[2]))}-${pad2(Number(isoDate[3]))}`
  } else if (cnDate) {
    slots.date = `${cnDate[1]}-${pad2(Number(cnDate[2]))}-${pad2(Number(cnDate[3]))}`
  } else if (text.includes('后天')) {
    slots.date = formatShanghaiDate(now, 2)
  } else if (text.includes('明天') || text.includes('明日')) {
    slots.date = formatShanghaiDate(now, 1)
  } else if (text.includes('今天') || text.includes('今日')) {
    slots.date = formatShanghaiDate(now, 0)
  }

  // Time range extraction: 14:00-16:00, 14点到16点, 下午2点到4点, 上午9点至11点
  const colonRange = text.match(/(上午|中午|下午|晚上|傍晚)?\s*(\d{1,2}):00\s*(?:-|~|到|至)\s*(上午|中午|下午|晚上|傍晚)?\s*(\d{1,2}):00/)
  const cnRange = text.match(/(上午|中午|下午|晚上|傍晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*[点时]\s*(?:-|~|到|至)\s*(上午|中午|下午|晚上|傍晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*[点时]?/)
  if (colonRange) {
    const startPeriod = colonRange[1]
    const endPeriod = colonRange[3] ?? startPeriod
    slots.startHour = adjustHour(Number(colonRange[2]), startPeriod)
    slots.endHour = adjustHour(Number(colonRange[4]), endPeriod)
  } else if (cnRange) {
    const rawStart = parseChineseDigitHour(cnRange[2])
    const rawEnd = parseChineseDigitHour(cnRange[4])
    const startPeriod = cnRange[1]
    const endPeriod = cnRange[3] ?? startPeriod
    if (rawStart !== undefined) slots.startHour = adjustHour(rawStart, startPeriod)
    if (rawEnd !== undefined) slots.endHour = adjustHour(rawEnd, endPeriod)
  } else {
    const singleStart = text.match(/开始时间[：:\s]*(\d{1,2})(?::00|[点时])?/)
    const singleEnd = text.match(/结束时间[：:\s]*(\d{1,2})(?::00|[点时])?/)
    if (singleStart) slots.startHour = Number(singleStart[1])
    if (singleEnd) slots.endHour = Number(singleEnd[1])
    const startWithDuration = text.match(/(上午|中午|下午|晚上|傍晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,2})(?::00|\s*[点时])\s*(?:开始)?.*?(\d)\s*小时/)
    if (slots.startHour === undefined && startWithDuration) {
      const parsed = parseChineseDigitHour(startWithDuration[2])
      const adjusted = parsed !== undefined ? adjustHour(parsed, startWithDuration[1]) : undefined
      const hours = Number(startWithDuration[3])
      if (adjusted !== undefined && hours >= 1 && hours <= 8) {
        slots.startHour = adjusted
        slots.endHour = adjusted + hours
      }
    }
  }

  // Seat code extraction: S01, S10, 座位 S03
  const seatMatch = text.match(/\b(S\d{1,2})\b/i) ?? text.match(/座位\s*([A-Za-z]\d{1,2}|[A-Za-z0-9_-]{2,8})/)
  if (seatMatch) {
    slots.seatCode = seatMatch[1].toUpperCase()
  }

  // Room / area extraction: A101, A201, B101, B201, or explicit 区域/教室/房间：xxx
  const explicitRoom = text.match(/(?:区域|教室|房间|自习室)[：:]\s*([^\s，,。；;]+)/)
  const roomCode = text.match(/\b([A-Za-z]\d{3})\b/)
  if (explicitRoom) {
    slots.roomKeyword = explicitRoom[1].trim()
  } else if (roomCode) {
    slots.roomKeyword = roomCode[1].toUpperCase()
  }

  // Power outlet filter
  if (/无插座|不带插座|不要插座/.test(text)) {
    slots.hasPowerOutlet = false
  } else if (/有插座|带插座|需要插座|电源/.test(text)) {
    slots.hasPowerOutlet = true
  }

  // Numeric target ID: #12, 12号, 编号12, 工单12, 申请12
  const idMatch = text.match(/(?:#|编号\s*|工单\s*#?|申请\s*#?)(\d+)/) ?? text.match(/(\d+)\s*号/)
  if (idMatch) {
    slots.targetId = Number(idMatch[1])
  }

  // Purpose extraction for classroom applications
  const purposeMatch = text.match(/(?:用途|原因|事由)[：:\s]*([^。；;]+)/) ?? text.match(/(?:用于|用来)([^，,。；;]+)/)
  if (purposeMatch) {
    slots.purpose = purposeMatch[1].trim().replace(/^[：:]/, '')
  }

  // Description extraction for repair tickets
  const repairDescMatch =
    text.match(/(?:故障描述|问题描述|报修内容|故障|描述)[：:\s]*([^。；;]+)/)
    ?? text.match(/报修[：:]\s*([^。；;]+)/)
  if (repairDescMatch) {
    slots.description = repairDescMatch[1].trim().replace(/^[：:]/, '')
  } else if (/报修|坏了|故障|不亮|漏水|无法制冷|无法制热|维修/.test(text)) {
    const cleaned = text
      .replace(/^(?:帮我|请帮我|请|我要|我想)?(?:提交|发起|创建)?(?:物业)?报修[：:\s]*/, '')
      .replace(/\b[A-Za-z]\d{3}\b/, '')
      .replace(/^(?:教室|房间|自习室)\s*/, '')
      .trim()
    if (cleaned.length >= 2 && !/^(?:查询|查看|取消|我的)/.test(text)) {
      slots.description = cleaned
    }
  }

  // Reservation view
  if (/当前预约|进行中预约|有效预约/.test(text)) {
    slots.reservationView = 'current'
  } else if (/历史|记录/.test(text)) {
    slots.reservationView = 'history'
  }

  return slots
}

function detectTool(text: string): AssistantToolName | null {
  // M2 classroom applications
  if (/取消.*(?:教室申请|教室预约|申请)|撤销.*(?:教室申请|申请)/.test(text)) {
    return 'cancelClassroomApplication'
  }
  if (/(?:查询|查看|进展|状态|详情).*(?:教室申请|申请)|我的教室申请|教室申请\s*#?\d+/.test(text)) {
    return 'getClassroomApplication'
  }
  if (/申请.*教室|整教室|教室申请|借用教室/.test(text)) {
    return 'createClassroomApplication'
  }

  // M3 maintenance tickets
  if (/取消.*(?:报修|工单)|撤销.*(?:报修|工单)/.test(text)) {
    return 'cancelRepairTicket'
  }
  if (/(?:查询|查看|进展|状态|详情).*(?:报修|工单|维修)|我的报修|报修工单\s*#?\d+/.test(text)) {
    return 'getRepairTicket'
  }
  if (/报修|提交.*维修|故障上报|设备故障|坏了/.test(text)) {
    return 'createRepairTicket'
  }

  // M1 seat reservations
  if (/(?:预约历史|历史预约|我的预约|查看预约|预约记录)/.test(text)) {
    return 'listReservationHistory'
  }
  if (/(?:查|找|看|搜|有没有).*(?:空座|座位|自习室|插座)/.test(text)) {
    return 'searchSeats'
  }
  if (/(?:预约|订|抢).*(?:座|自习|S\d{1,2})/i.test(text) || /^预约\b/.test(text)) {
    return 'createReservation'
  }
  return null
}

function validateMissingFields(tool: AssistantToolName, slots: AssistantSlots): string[] {
  switch (tool) {
    case 'createClassroomApplication': {
      // REQ-AGENT-006: must never guess date, start time, end time, room/area, or purpose
      const missing: string[] = []
      if (!slots.date) missing.push('日期（例如：明天 或 2026-12-29）')
      if (slots.startHour === undefined) missing.push('开始时间（整点，例如：14:00）')
      if (slots.endHour === undefined) missing.push('结束时间（整点，例如：16:00）')
      if (!slots.roomKeyword) missing.push('区域/教室（例如：A201 或 B201）')
      if (!slots.purpose) missing.push('用途（例如：用途：软件工程小组答辩）')
      return missing
    }
    case 'createReservation': {
      const missing: string[] = []
      if (!slots.roomKeyword) missing.push('房间/自习室（例如：A101）')
      if (!slots.seatCode) missing.push('座位编号（例如：S01）')
      if (!slots.date) missing.push('日期（例如：明天 或 2026-12-29）')
      if (slots.startHour === undefined) missing.push('开始时间（整点，例如：14:00）')
      if (slots.endHour === undefined) missing.push('结束时间（整点，例如：15:00）')
      return missing
    }
    case 'createRepairTicket': {
      const missing: string[] = []
      if (!slots.roomKeyword) missing.push('报修房间（例如：B201）')
      if (!slots.description) missing.push('故障描述（例如：故障：空调无法制冷）')
      return missing
    }
    case 'cancelClassroomApplication':
      return slots.targetId === undefined ? ['教室申请编号（例如：#3 或 3号）'] : []
    case 'cancelRepairTicket':
      return slots.targetId === undefined ? ['报修工单编号（例如：#5 或 5号）'] : []
    case 'searchSeats':
    case 'listReservationHistory':
    case 'getClassroomApplication':
    case 'getRepairTicket':
      return []
  }
}

const TOOL_LABELS: Record<AssistantToolName, string> = {
  searchSeats: '查询可用座位 (searchSeats)',
  createReservation: '创建座位预约 (createReservation)',
  listReservationHistory: '查询预约记录 (listReservationHistory)',
  createClassroomApplication: '提交整教室申请 (createClassroomApplication)',
  getClassroomApplication: '查询教室申请 (getClassroomApplication)',
  cancelClassroomApplication: '取消教室申请 (cancelClassroomApplication)',
  createRepairTicket: '提交物业报修 (createRepairTicket)',
  getRepairTicket: '查询报修工单 (getRepairTicket)',
  cancelRepairTicket: '取消报修工单 (cancelRepairTicket)',
}

export function parseUserMessage(
  input: string,
  pending: PendingDraft | null,
  now: Date = new Date(),
): ParsedIntent {
  const text = input.trim()
  if (/^(?:重置|清空|取消当前对话|重新开始)$/.test(text)) {
    return {
      tool: null,
      slots: {},
      missingFields: [],
      recognizedSummary: '重置当前草稿会话',
    }
  }

  const detected = detectTool(text)
  const extracted = extractSlots(text, now)

  // If user is answering a follow-up clarification without switching to a different intent, merge slots.
  const activeTool = detected ?? pending?.tool ?? null
  if (!activeTool) {
    return {
      tool: null,
      slots: extracted,
      missingFields: [],
      recognizedSummary: '未匹配到受支持的业务意图',
    }
  }

  const shouldMerge = pending !== null && (detected === null || detected === pending.tool)
  const mergedSlots: AssistantSlots = shouldMerge
    ? { ...pending.slots, ...extracted }
    : extracted

  // When answering a classroom purpose follow-up directly with plain text (no prefix), capture purpose safely.
  if (
    shouldMerge
    && activeTool === 'createClassroomApplication'
    && !mergedSlots.purpose
    && pending.missingFields.length === 1
    && pending.missingFields[0].startsWith('用途')
    && text.length >= 2
  ) {
    mergedSlots.purpose = text
  }
  if (
    shouldMerge
    && activeTool === 'createRepairTicket'
    && !mergedSlots.description
    && pending.missingFields.length === 1
    && pending.missingFields[0].startsWith('故障描述')
    && text.length >= 2
  ) {
    mergedSlots.description = text
  }

  const missingFields = validateMissingFields(activeTool, mergedSlots)
  const followUpQuestion = missingFields.length
    ? `为避免臆测填充，执行「${TOOL_LABELS[activeTool]}」前请补充以下必填信息：${missingFields.join('、')}。`
    : undefined

  return {
    tool: activeTool,
    slots: mergedSlots,
    missingFields,
    followUpQuestion,
    recognizedSummary: TOOL_LABELS[activeTool],
  }
}
