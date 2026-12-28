import axios, { AxiosError, AxiosHeaders, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it } from 'vitest'
import { parseUserMessage } from '../src/assistant/parser'
import { AssistantToolRunner } from '../src/assistant/runner'

interface MockCall {
  method: string
  url: string
  params?: Record<string, unknown>
  data?: unknown
}

function makeClient(handler: (call: MockCall, config: InternalAxiosRequestConfig) => { status?: number; body: unknown }) {
  const calls: MockCall[] = []
  const adapter: AxiosAdapter = async (config) => {
    const data = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
    const call: MockCall = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      params: config.params as Record<string, unknown> | undefined,
      data,
    }
    calls.push(call)
    const res = handler(call, config)
    const status = res.status ?? 200
    if (status >= 400) {
      throw new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, undefined, {
        status,
        statusText: 'Error',
        headers: new AxiosHeaders(),
        config,
        data: res.body,
      })
    }
    return {
      status,
      statusText: 'OK',
      headers: new AxiosHeaders(),
      config,
      data: res.body,
    }
  }
  const client = axios.create({ baseURL: '/api/v1', adapter })
  return { client, calls }
}

const FIXED_NOW = new Date('2026-12-28T02:00:00Z') // 2026-12-28 10:00 Asia/Shanghai

describe('Phase 15 Smart Assistant (REQ-AGENT-001..007)', () => {
  it('asks for all missing fields on incomplete classroom application without calling API (REQ-AGENT-006)', async () => {
    const { client, calls } = makeClient(() => ({ body: { data: [], requestId: 'req-unused' } }))
    const runner = new AssistantToolRunner(client, () => FIXED_NOW)

    const turn1 = await runner.handleMessage('我想申请教室', null)
    expect(turn1.kind).toBe('clarification')
    expect(turn1.missingFields).toHaveLength(5)
    expect(turn1.missingFields.join(' ')).toContain('日期')
    expect(turn1.missingFields.join(' ')).toContain('开始时间')
    expect(turn1.missingFields.join(' ')).toContain('结束时间')
    expect(turn1.missingFields.join(' ')).toContain('区域')
    expect(turn1.missingFields.join(' ')).toContain('用途')
    expect(calls).toHaveLength(0)

    const turn2 = await runner.handleMessage('明天 A201 14:00-16:00', turn1.pendingDraft)
    expect(turn2.kind).toBe('clarification')
    expect(turn2.missingFields).toHaveLength(1)
    expect(turn2.missingFields[0]).toContain('用途')
    expect(calls).toHaveLength(0)
  })

  it('merges multi-turn follow-up slots and executes createClassroomApplication via public API', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.method === 'GET' && call.url === '/rooms') {
        return { body: { data: [{ id: 2, code: 'A201', name: '演示教室 A201', type: 'CLASSROOM', enabled: true }], requestId: 'req-rooms' } }
      }
      if (call.method === 'POST' && call.url === '/classroom-requests') {
        return {
          status: 201,
          body: {
            data: { id: 18, applicantId: 2, roomId: 2, startAt: '2026-12-29T14:00:00+08:00', endAt: '2026-12-29T16:00:00+08:00', purpose: '软件工程答辩', status: 'SUBMITTED' },
            requestId: 'req-create-m2',
          },
        }
      }
      throw new Error(`Unexpected call: ${call.method} ${call.url}`)
    })
    const runner = new AssistantToolRunner(client, () => FIXED_NOW)

    const t1 = await runner.handleMessage('帮我申请明天 A201 教室', null)
    expect(t1.kind).toBe('clarification')
    const t2 = await runner.handleMessage('14:00-16:00，用途：软件工程答辩', t1.pendingDraft)
    expect(t2.kind).toBe('success')
    expect(t2.trace?.tool).toBe('createClassroomApplication')
    expect(t2.trace?.endpoint).toBe('/api/v1/classroom-requests')
    expect(t2.trace?.httpStatus).toBe(201)
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /rooms', 'POST /classroom-requests'])
  })

  it('supports all three M1 tools: searchSeats, createReservation, listReservationHistory (REQ-AGENT-003)', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url === '/reservation/rooms') {
        return { body: { data: [{ id: 1, code: 'A101', name: '演示自习室 A101', type: 'STUDY_ROOM', enabled: true }], requestId: 'r1' } }
      }
      if (call.url === '/reservation/rooms/1/availability') {
        return {
          body: {
            data: {
              roomId: 1,
              startAt: '2026-12-29T14:00:00+08:00',
              endAt: '2026-12-29T16:00:00+08:00',
              seats: [{ id: 101, code: 'S01', hasPowerOutlet: true, available: true }],
            },
            requestId: 'r2',
          },
        }
      }
      if (call.method === 'POST' && call.url === '/reservations') {
        return {
          status: 201,
          body: { data: { id: 42, userId: 2, roomId: 1, seatId: 101, startAt: '2026-12-29T14:00:00+08:00', endAt: '2026-12-29T15:00:00+08:00', status: 'CREATED' }, requestId: 'r3' },
        }
      }
      if (call.method === 'GET' && call.url === '/reservations') {
        return {
          body: { data: [{ id: 42, userId: 2, roomId: 1, seatId: 101, startAt: '2026-12-29T14:00:00+08:00', endAt: '2026-12-29T15:00:00+08:00', status: 'CREATED' }], requestId: 'r4' },
        }
      }
      throw new Error(`Unexpected call: ${call.method} ${call.url}`)
    })
    const runner = new AssistantToolRunner(client, () => FIXED_NOW)

    const search = await runner.handleMessage('查询明天 14:00-16:00 A101 带插座的空座', null)
    expect(search.kind).toBe('success')
    expect(search.trace?.tool).toBe('searchSeats')
    expect(search.items).toHaveLength(1)

    const book = await runner.handleMessage('帮我预约明天 14:00-15:00 A101 的 S01 座位', null)
    expect(book.kind).toBe('success')
    expect(book.trace?.tool).toBe('createReservation')
    expect(book.reply).toContain('#42')

    const hist = await runner.handleMessage('查看我的预约历史', null)
    expect(hist.kind).toBe('success')
    expect(hist.trace?.tool).toBe('listReservationHistory')
    expect(hist.items[0].title).toContain('#42')
    expect(calls.every((c) => c.url.startsWith('/'))).toBe(true)
  })

  it('supports get/cancel classroom application and all three M3 repair tools (REQ-AGENT-004, REQ-AGENT-005)', async () => {
    const { client } = makeClient((call) => {
      if (call.url === '/rooms') {
        return { body: { data: [{ id: 4, code: 'B201', name: '演示教室 B201', type: 'CLASSROOM', enabled: true }], requestId: 'm0' } }
      }
      if (call.method === 'GET' && call.url === '/classroom-requests/18') {
        return { body: { data: { request: { id: 18, roomId: 2, startAt: '2026-12-29T14:00:00+08:00', endAt: '2026-12-29T16:00:00+08:00', purpose: '答辩', status: 'SUBMITTED' }, steps: [], actions: [], events: [] }, requestId: 'm1' } }
      }
      if (call.method === 'POST' && call.url === '/classroom-requests/18/cancel') {
        return { body: { data: { id: 18, purpose: '答辩', status: 'CANCELLED' }, requestId: 'm2' } }
      }
      if (call.method === 'POST' && call.url === '/maintenance-tickets') {
        return { status: 201, body: { data: { id: 9, roomId: 4, description: '空调无法制冷', status: 'REPORTED' }, requestId: 'm3' } }
      }
      if (call.method === 'GET' && call.url === '/maintenance-tickets/9') {
        return { body: { data: { ticket: { id: 9, roomId: 4, description: '空调无法制冷', status: 'REPORTED' }, events: [], review: null }, requestId: 'm4' } }
      }
      if (call.method === 'POST' && call.url === '/maintenance-tickets/9/cancel') {
        return { body: { data: { id: 9, description: '空调无法制冷', status: 'CANCELLED' }, requestId: 'm5' } }
      }
      throw new Error(`Unexpected call: ${call.method} ${call.url}`)
    })
    const runner = new AssistantToolRunner(client, () => FIXED_NOW)

    const getApp = await runner.handleMessage('查询教室申请 #18', null)
    expect(getApp.kind).toBe('success')
    expect(getApp.trace?.tool).toBe('getClassroomApplication')

    const cancelApp = await runner.handleMessage('取消教室申请 #18', null)
    expect(cancelApp.kind).toBe('success')
    expect(cancelApp.trace?.tool).toBe('cancelClassroomApplication')

    const createTicket = await runner.handleMessage('提交报修：B201 故障：空调无法制冷', null)
    expect(createTicket.kind).toBe('success')
    expect(createTicket.trace?.tool).toBe('createRepairTicket')

    const getTicket = await runner.handleMessage('查询报修工单 #9', null)
    expect(getTicket.kind).toBe('success')
    expect(getTicket.trace?.tool).toBe('getRepairTicket')

    const cancelTicket = await runner.handleMessage('取消报修工单 #9', null)
    expect(cancelTicket.kind).toBe('success')
    expect(cancelTicket.trace?.tool).toBe('cancelRepairTicket')
  })

  it('surfaces real backend 403 and 409 rejections transparently without faking success (REQ-AGENT-002, REQ-AGENT-007)', async () => {
    const { client } = makeClient((call) => {
      if (call.url === '/reservation/rooms') {
        return { body: { data: [{ id: 1, code: 'A101', name: '演示自习室 A101', type: 'STUDY_ROOM', enabled: true }], requestId: 'e1' } }
      }
      if (call.url === '/reservation/rooms/1/availability') {
        return { body: { data: { roomId: 1, seats: [{ id: 101, code: 'S01', hasPowerOutlet: true, available: false }] }, requestId: 'e2' } }
      }
      if (call.method === 'POST' && call.url === '/reservations') {
        return { status: 409, body: { code: 'RESERVATION_TIME_CONFLICT', message: '该时段座位已被占用', requestId: 'e3' } }
      }
      if (call.method === 'POST' && call.url === '/classroom-requests/99/cancel') {
        return { status: 403, body: { code: 'FORBIDDEN', message: '当前账号无权取消他人申请', requestId: 'e4' } }
      }
      throw new Error(`Unexpected call: ${call.method} ${call.url}`)
    })
    const runner = new AssistantToolRunner(client, () => FIXED_NOW)

    const conflict = await runner.handleMessage('预约明天 14:00-15:00 A101 的 S01 座位', null)
    expect(conflict.kind).toBe('error')
    expect(conflict.trace?.httpStatus).toBe(409)
    expect(conflict.errorCode).toBe('RESERVATION_TIME_CONFLICT')

    const forbidden = await runner.handleMessage('取消教室申请 #99', null)
    expect(forbidden.kind).toBe('error')
    expect(forbidden.trace?.httpStatus).toBe(403)
    expect(forbidden.errorCode).toBe('FORBIDDEN')
  })

  it('parses Chinese period expressions like 下午2点到4点 cleanly', () => {
    const parsed = parseUserMessage('申请明天下午2点到4点 A201 教室，用途：课程讨论', null, FIXED_NOW)
    expect(parsed.tool).toBe('createClassroomApplication')
    expect(parsed.slots.date).toBe('2026-12-29')
    expect(parsed.slots.startHour).toBe(14)
    expect(parsed.slots.endHour).toBe(16)
    expect(parsed.missingFields).toEqual([])
  })
})
