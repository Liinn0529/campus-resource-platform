import axios, { type AxiosInstance } from 'axios'
import { errorMessage, type Booking, type Envelope } from '../lib/api'
import type { ClassroomDetail, ClassroomRequest, Room, Ticket, TicketDetail } from '../workflows/types'
import { buildShanghaiIso, formatShanghaiDate, parseUserMessage } from './parser'
import type { AssistantResultItem, AssistantSlots, AssistantToolTrace, AssistantTurnOutcome, PendingDraft } from './types'

interface SeatAvailability {
  id: number
  code: string
  hasPowerOutlet: boolean
  available: boolean
}

interface AvailabilityPayload {
  roomId: number
  startAt: string
  endAt: string
  seats: SeatAvailability[]
}

function defaultSearchSlot(now: Date): { date: string; startHour: number; endHour: number } {
  const shifted = new Date(now.getTime() + 8 * 3_600_000)
  let hour = shifted.getUTCHours() + 1
  let addDays = 0
  if (hour >= 22) {
    hour = 9
    addDays = 1
  }
  return { date: formatShanghaiDate(now, addDays), startHour: hour, endHour: hour + 1 }
}

function matchRoom(rooms: Room[], keyword?: string): Room | null {
  if (!keyword) return rooms[0] ?? null
  const normalized = keyword.trim().toLowerCase()
  return (
    rooms.find((r) => r.code.toLowerCase() === normalized)
    ?? rooms.find((r) => r.name.toLowerCase().includes(normalized) || r.code.toLowerCase().includes(normalized))
    ?? null
  )
}

function extractApiError(error: unknown): { status?: number; code?: string; message: string; requestId?: string } {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { code?: string; message?: string; requestId?: string } | undefined
    return {
      status: error.response?.status,
      code: data?.code,
      message: data?.message ?? errorMessage(error),
      requestId: data?.requestId,
    }
  }
  return { message: error instanceof Error ? error.message : '操作失败，请稍后重试。' }
}

export class AssistantToolRunner {
  constructor(
    private readonly http: AxiosInstance,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private async fetchAllPages<T>(path: string, params: Record<string, string | number | boolean> = {}): Promise<{ items: T[]; status: number; requestId?: string }> {
    const items: T[] = []
    let offset = 0
    let status = 200
    let requestId: string | undefined
    while (true) {
      const response = await this.http.get<Envelope<T[]>>(path, { params: { ...params, limit: 100, offset } })
      status = response.status
      requestId = response.data.requestId
      items.push(...response.data.data)
      if (response.data.data.length < 100) return { items, status, requestId }
      offset += 100
    }
  }

  async handleMessage(input: string, pending: PendingDraft | null): Promise<AssistantTurnOutcome> {
    const now = this.clock()
    const parsed = parseUserMessage(input, pending, now)

    if (!parsed.tool) {
      return {
        kind: 'help',
        intentSummary: parsed.recognizedSummary,
        reply: '我可以通过平台公开 API 帮你完成 9 项业务操作：查空座、预约座位、查预约历史；提交/查询/取消整教室申请；提交/查询/取消物业报修。所有权限、冲突与状态均由后端业务服务实时决定。',
        missingFields: [],
        pendingDraft: null,
        trace: null,
        items: [],
      }
    }

    if (parsed.missingFields.length > 0) {
      return {
        kind: 'clarification',
        intentSummary: parsed.recognizedSummary,
        reply: parsed.followUpQuestion ?? '请补充必要参数后继续。',
        missingFields: parsed.missingFields,
        pendingDraft: {
          tool: parsed.tool,
          slots: parsed.slots,
          missingFields: parsed.missingFields,
        },
        trace: null,
        items: [],
      }
    }

    try {
      switch (parsed.tool) {
        case 'searchSeats':
          return await this.searchSeats(parsed.slots, parsed.recognizedSummary, now)
        case 'createReservation':
          return await this.createReservation(parsed.slots, parsed.recognizedSummary)
        case 'listReservationHistory':
          return await this.listReservationHistory(parsed.slots, parsed.recognizedSummary)
        case 'createClassroomApplication':
          return await this.createClassroomApplication(parsed.slots, parsed.recognizedSummary)
        case 'getClassroomApplication':
          return await this.getClassroomApplication(parsed.slots, parsed.recognizedSummary)
        case 'cancelClassroomApplication':
          return await this.cancelClassroomApplication(parsed.slots, parsed.recognizedSummary)
        case 'createRepairTicket':
          return await this.createRepairTicket(parsed.slots, parsed.recognizedSummary)
        case 'getRepairTicket':
          return await this.getRepairTicket(parsed.slots, parsed.recognizedSummary)
        case 'cancelRepairTicket':
          return await this.cancelRepairTicket(parsed.slots, parsed.recognizedSummary)
      }
    } catch (error) {
      const apiErr = extractApiError(error)
      const failedPath = axios.isAxiosError(error) && error.config?.url ? `/api/v1${error.config.url}` : '/api/v1'
      const failedMethod = axios.isAxiosError(error) && error.config?.method?.toUpperCase() === 'GET' ? 'GET' : 'POST'
      return {
        kind: 'error',
        intentSummary: parsed.recognizedSummary,
        reply: `业务 API 已拒绝该操作：${apiErr.message}`,
        missingFields: [],
        pendingDraft: null,
        trace: {
          tool: parsed.tool,
          method: failedMethod,
          endpoint: failedPath,
          params: { ...parsed.slots },
          httpStatus: apiErr.status,
          requestId: apiErr.requestId,
        },
        items: [],
        errorCode: apiErr.code,
      }
    }
  }

  private async searchSeats(slots: AssistantSlots, intentSummary: string, now: Date): Promise<AssistantTurnOutcome> {
    const roomsRes = await this.fetchAllPages<Room>('/reservation/rooms')
    const room = matchRoom(roomsRes.items, slots.roomKeyword)
    if (!room) {
      return {
        kind: 'error',
        intentSummary,
        reply: `未在可用空间目录中找到「${slots.roomKeyword ?? ''}」，请确认房间编号（如 A101、A201、B101、B201）。`,
        missingFields: [],
        pendingDraft: null,
        trace: { tool: 'searchSeats', method: 'GET', endpoint: '/api/v1/reservation/rooms', params: { roomKeyword: slots.roomKeyword }, httpStatus: roomsRes.status, requestId: roomsRes.requestId },
        items: [],
      }
    }
    const fallback = defaultSearchSlot(now)
    const date = slots.date ?? fallback.date
    const startHour = slots.startHour ?? fallback.startHour
    const endHour = slots.endHour ?? fallback.endHour
    const startAt = buildShanghaiIso(date, startHour)
    const endAt = buildShanghaiIso(date, endHour)
    const query: Record<string, string | number | boolean> = { startAt, endAt, limit: 100, offset: 0 }
    if (slots.hasPowerOutlet !== undefined) query.hasPowerOutlet = slots.hasPowerOutlet

    const resp = await this.http.get<Envelope<AvailabilityPayload>>(`/reservation/rooms/${room.id}/availability`, { params: query })
    const available = resp.data.data.seats.filter((s) => s.available)
    const trace: AssistantToolTrace = {
      tool: 'searchSeats',
      method: 'GET',
      endpoint: `/api/v1/reservation/rooms/${room.id}/availability`,
      params: { roomCode: room.code, startAt, endAt, ...(slots.hasPowerOutlet !== undefined ? { hasPowerOutlet: slots.hasPowerOutlet } : {}) },
      httpStatus: resp.status,
      requestId: resp.data.requestId,
    }
    const items: AssistantResultItem[] = available.slice(0, 10).map((seat) => ({
      title: `${room.name} · 座位 ${seat.code}`,
      status: 'AVAILABLE',
      meta: seat.hasPowerOutlet ? '带电源插座' : '无电源插座',
      link: `/student/rooms/${room.id}`,
    }))
    return {
      kind: 'success',
      intentSummary,
      reply: `已通过公开 API 查询 ${room.name}（${date} ${String(startHour).padStart(2, '0')}:00-${String(endHour).padStart(2, '0')}:00）：共 ${resp.data.data.seats.length} 个匹配座位，其中 ${available.length} 个当前可预约。`,
      missingFields: [],
      pendingDraft: null,
      trace,
      items,
    }
  }

  private async createReservation(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const roomsRes = await this.fetchAllPages<Room>('/reservation/rooms')
    const room = matchRoom(roomsRes.items, slots.roomKeyword)
    if (!room) {
      return {
        kind: 'error',
        intentSummary,
        reply: `未找到空间「${slots.roomKeyword}」，无法创建预约。`,
        missingFields: [],
        pendingDraft: null,
        trace: { tool: 'createReservation', method: 'GET', endpoint: '/api/v1/reservation/rooms', params: { roomKeyword: slots.roomKeyword }, httpStatus: roomsRes.status, requestId: roomsRes.requestId },
        items: [],
      }
    }
    const startAt = buildShanghaiIso(slots.date!, slots.startHour!)
    const endAt = buildShanghaiIso(slots.date!, slots.endHour!)
    const availResp = await this.http.get<Envelope<AvailabilityPayload>>(`/reservation/rooms/${room.id}/availability`, {
      params: { startAt, endAt, limit: 100, offset: 0 },
    })
    const seat = availResp.data.data.seats.find((s) => s.code.toUpperCase() === slots.seatCode!.toUpperCase())
    if (!seat) {
      return {
        kind: 'error',
        intentSummary,
        reply: `${room.name} 中不存在座位「${slots.seatCode}」。`,
        missingFields: [],
        pendingDraft: null,
        trace: { tool: 'createReservation', method: 'GET', endpoint: `/api/v1/reservation/rooms/${room.id}/availability`, params: { roomCode: room.code, seatCode: slots.seatCode }, httpStatus: availResp.status, requestId: availResp.data.requestId },
        items: [],
      }
    }
    const body = { roomId: room.id, seatId: seat.id, startAt, endAt }
    const resp = await this.http.post<Envelope<Booking>>('/reservations', body)
    const booking = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: `座位预约已由 M1 业务服务确认创建：预约 #${booking.id}（${room.name} ${seat.code}，状态 ${booking.status}）。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'createReservation',
        method: 'POST',
        endpoint: '/api/v1/reservations',
        params: body,
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: [{
        title: `预约 #${booking.id} · ${room.name} ${seat.code}`,
        status: booking.status,
        meta: `${slots.date} ${String(slots.startHour).padStart(2, '0')}:00-${String(slots.endHour).padStart(2, '0')}:00`,
        link: `/student/reservations/${booking.id}`,
      }],
    }
  }

  private async listReservationHistory(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const view = slots.reservationView ?? 'history'
    const resp = await this.http.get<Envelope<Booking[]>>('/reservations', { params: { view, limit: 20, offset: 0 } })
    const rows = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: rows.length
        ? `已查询到你的 ${view === 'current' ? '当前有效预约' : '历史预约'}共 ${rows.length} 条记录。`
        : `当前没有符合条件的${view === 'current' ? '有效预约' : '历史预约'}记录。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'listReservationHistory',
        method: 'GET',
        endpoint: '/api/v1/reservations',
        params: { view, limit: 20, offset: 0 },
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: rows.slice(0, 10).map((b) => ({
        title: `预约 #${b.id} · 房间 #${b.roomId} 座位 #${b.seatId}`,
        status: b.status,
        meta: `${b.startAt} ~ ${b.endAt}`,
        link: `/student/reservations/${b.id}`,
      })),
    }
  }

  private async createClassroomApplication(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const roomsRes = await this.fetchAllPages<Room>('/rooms')
    const classrooms = roomsRes.items.filter((r) => r.enabled && r.type === 'CLASSROOM')
    const room = matchRoom(classrooms, slots.roomKeyword)
    if (!room) {
      return {
        kind: 'error',
        intentSummary,
        reply: `未找到可申请的教室「${slots.roomKeyword}」（可用教室如 A201、B201；自习室不支持整教室申请）。`,
        missingFields: [],
        pendingDraft: null,
        trace: { tool: 'createClassroomApplication', method: 'GET', endpoint: '/api/v1/rooms', params: { roomKeyword: slots.roomKeyword }, httpStatus: roomsRes.status, requestId: roomsRes.requestId },
        items: [],
      }
    }
    const body = {
      roomId: room.id,
      startAt: buildShanghaiIso(slots.date!, slots.startHour!),
      endAt: buildShanghaiIso(slots.date!, slots.endHour!),
      purpose: slots.purpose!,
    }
    const resp = await this.http.post<Envelope<ClassroomRequest>>('/classroom-requests', body)
    const created = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: `整教室申请已提交至 M2 审批服务：申请 #${created.id}（${room.name}，当前状态 ${created.status}），后续将按两级审批链由真实审批人处理。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'createClassroomApplication',
        method: 'POST',
        endpoint: '/api/v1/classroom-requests',
        params: body,
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: [{
        title: `教室申请 #${created.id} · ${room.name}`,
        status: created.status,
        meta: `${slots.date} ${String(slots.startHour).padStart(2, '0')}:00-${String(slots.endHour).padStart(2, '0')}:00 · 用途：${created.purpose}`,
        link: '/student/classroom-applications',
      }],
    }
  }

  private async getClassroomApplication(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    if (slots.targetId !== undefined) {
      const resp = await this.http.get<Envelope<ClassroomDetail>>(`/classroom-requests/${slots.targetId}`)
      const req = resp.data.data.request
      return {
        kind: 'success',
        intentSummary,
        reply: `教室申请 #${req.id} 当前状态为 ${req.status}（房间 #${req.roomId}，用途：${req.purpose}）。`,
        missingFields: [],
        pendingDraft: null,
        trace: {
          tool: 'getClassroomApplication',
          method: 'GET',
          endpoint: `/api/v1/classroom-requests/${slots.targetId}`,
          params: { id: slots.targetId },
          httpStatus: resp.status,
          requestId: resp.data.requestId,
        },
        items: [{
          title: `教室申请 #${req.id}`,
          status: req.status,
          meta: `${req.startAt} ~ ${req.endAt} · ${req.purpose}`,
          link: '/student/classroom-applications',
        }],
      }
    }
    const resp = await this.http.get<Envelope<ClassroomRequest[]>>('/classroom-requests', { params: { view: 'mine', limit: 20, offset: 0 } })
    const rows = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: rows.length ? `已查询到你的教室申请共 ${rows.length} 条。` : '当前没有你的教室申请记录。',
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'getClassroomApplication',
        method: 'GET',
        endpoint: '/api/v1/classroom-requests',
        params: { view: 'mine', limit: 20, offset: 0 },
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: rows.slice(0, 10).map((r) => ({
        title: `教室申请 #${r.id} · 房间 #${r.roomId}`,
        status: r.status,
        meta: `${r.startAt} ~ ${r.endAt} · ${r.purpose}`,
        link: '/student/classroom-applications',
      })),
    }
  }

  private async cancelClassroomApplication(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const id = slots.targetId!
    const resp = await this.http.post<Envelope<ClassroomRequest>>(`/classroom-requests/${id}/cancel`)
    const updated = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: `教室申请 #${updated.id} 取消请求已由后端受理，最新状态：${updated.status}。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'cancelClassroomApplication',
        method: 'POST',
        endpoint: `/api/v1/classroom-requests/${id}/cancel`,
        params: { id },
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: [{
        title: `教室申请 #${updated.id}`,
        status: updated.status,
        meta: updated.purpose,
        link: '/student/classroom-applications',
      }],
    }
  }

  private async createRepairTicket(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const roomsRes = await this.fetchAllPages<Room>('/rooms')
    const room = matchRoom(roomsRes.items.filter((r) => r.enabled), slots.roomKeyword)
    if (!room) {
      return {
        kind: 'error',
        intentSummary,
        reply: `未找到报修房间「${slots.roomKeyword}」，请确认房间编号（如 A101、A201、B101、B201）。`,
        missingFields: [],
        pendingDraft: null,
        trace: { tool: 'createRepairTicket', method: 'GET', endpoint: '/api/v1/rooms', params: { roomKeyword: slots.roomKeyword }, httpStatus: roomsRes.status, requestId: roomsRes.requestId },
        items: [],
      }
    }
    const body = { roomId: room.id, description: slots.description! }
    const resp = await this.http.post<Envelope<Ticket>>('/maintenance-tickets', body)
    const ticket = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: `物业报修工单已创建：工单 #${ticket.id}（${room.name}，状态 ${ticket.status}）。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'createRepairTicket',
        method: 'POST',
        endpoint: '/api/v1/maintenance-tickets',
        params: body,
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: [{
        title: `维修工单 #${ticket.id} · ${room.name}`,
        status: ticket.status,
        meta: ticket.description,
        link: `/maintenance/${ticket.id}`,
      }],
    }
  }

  private async getRepairTicket(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    if (slots.targetId !== undefined) {
      const resp = await this.http.get<Envelope<TicketDetail>>(`/maintenance-tickets/${slots.targetId}`)
      const ticket = resp.data.data.ticket
      return {
        kind: 'success',
        intentSummary,
        reply: `维修工单 #${ticket.id} 当前状态为 ${ticket.status}（房间 #${ticket.roomId}，故障：${ticket.description}）。`,
        missingFields: [],
        pendingDraft: null,
        trace: {
          tool: 'getRepairTicket',
          method: 'GET',
          endpoint: `/api/v1/maintenance-tickets/${slots.targetId}`,
          params: { id: slots.targetId },
          httpStatus: resp.status,
          requestId: resp.data.requestId,
        },
        items: [{
          title: `维修工单 #${ticket.id}`,
          status: ticket.status,
          meta: ticket.description,
          link: `/maintenance/${ticket.id}`,
        }],
      }
    }
    const resp = await this.http.get<Envelope<Ticket[]>>('/maintenance-tickets', { params: { view: 'mine', limit: 20, offset: 0 } })
    const rows = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: rows.length ? `已查询到你的报修工单共 ${rows.length} 条。` : '当前没有你的报修工单记录。',
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'getRepairTicket',
        method: 'GET',
        endpoint: '/api/v1/maintenance-tickets',
        params: { view: 'mine', limit: 20, offset: 0 },
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: rows.slice(0, 10).map((t) => ({
        title: `维修工单 #${t.id} · 房间 #${t.roomId}`,
        status: t.status,
        meta: t.description,
        link: `/maintenance/${t.id}`,
      })),
    }
  }

  private async cancelRepairTicket(slots: AssistantSlots, intentSummary: string): Promise<AssistantTurnOutcome> {
    const id = slots.targetId!
    const resp = await this.http.post<Envelope<Ticket>>(`/maintenance-tickets/${id}/cancel`)
    const ticket = resp.data.data
    return {
      kind: 'success',
      intentSummary,
      reply: `报修工单 #${ticket.id} 取消已由后端处理，最新状态：${ticket.status}。`,
      missingFields: [],
      pendingDraft: null,
      trace: {
        tool: 'cancelRepairTicket',
        method: 'POST',
        endpoint: `/api/v1/maintenance-tickets/${id}/cancel`,
        params: { id },
        httpStatus: resp.status,
        requestId: resp.data.requestId,
      },
      items: [{
        title: `维修工单 #${ticket.id}`,
        status: ticket.status,
        meta: ticket.description,
        link: `/maintenance/${ticket.id}`,
      }],
    }
  }
}
