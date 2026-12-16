import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type APIResponse, type Page, type Response } from '@playwright/test'
import type { Booking } from '../src/lib/api'
import type { ClassroomDetail, ClassroomRequest, Ticket, TicketDetail } from '../src/workflows/types'

const origin = process.env.ROLE4_E2E_ORIGIN ?? 'http://127.0.0.1:18084'
const enabled = process.env.RUN_INTEGRATED_E2E === '1'
const services = ['platform', 'reservation', 'classroom', 'maintenance'] as const
const sync = { timeout: 90_000, intervals: [300, 700, 1500, 2500] }
type Room = { id: number; name: string; seats: { id: number; code: string }[] }
type Interval = { startAt: string; endAt: string }

test.skip(!enabled, '仅在本机独立测试库中设置 RUN_INTEGRATED_E2E=1，详见 docs/review/integrated-e2e.md')
test.use({
  baseURL: origin, timezoneId: 'Asia/Shanghai', actionTimeout: 12_000,
  launchOptions: process.platform === 'win32' ? { channel: 'msedge' } : {},
  trace: 'off', screenshot: 'off', video: 'off',
})

function localPassword() {
  const url = new URL(origin)
  if (url.origin !== origin || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' ||
      Number(url.port) < 1024 || ['18080', '5173', '5174'].includes(url.port)) {
    throw new Error('ROLE4_E2E_ORIGIN 必须指向独立本机测试端口，禁止使用共享开发环境。')
  }
  const file = resolve(import.meta.dirname, '../../../.env')
  if (!process.env.DEV_SEED_PASSWORD && existsSync(file)) process.loadEnvFile(file)
  if (!process.env.DEV_SEED_PASSWORD) throw new Error('隔离库需要私有 DEV_SEED_PASSWORD')
  return process.env.DEV_SEED_PASSWORD
}

async function payload<T>(res: APIResponse | Response, expected = 200): Promise<T> {
  const path = new URL(res.url()).pathname
  const body = await res.json().catch(() => null)
  const code = typeof body?.code === 'string' && /^[A-Z_]+$/.test(body.code) ? body.code : ''
  expect(res.status(), `${path} ${code}`).toBe(expected)
  if (body?.data == null) throw new Error(`${path} 未返回 data`)
  return body.data as T
}

// Only call the public gateway as the user who actually signed in on this tab.
async function send(page: Page, path: string, method: string, data?: object) {
  const token = await page.evaluate(() => sessionStorage.getItem('campus.accessToken'))
  if (!token) throw new Error(`${method} ${path} 缺少当前用户会话`)
  return page.request.fetch(`/api/v1${path}`, {
    method, data, maxRedirects: 0, headers: { Authorization: `Bearer ${token}` },
  })
}

async function api<T>(page: Page, path: string, method = 'GET', data?: object, expected = 200) {
  return payload<T>(await send(page, path, method, data), expected)
}

function matching(method: string, path: string) {
  return (res: Response) => res.request().method() === method && new URL(res.url()).pathname === `/api/v1${path}`
}

async function submit<T>(page: Page, path: string, button: string, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(matching('POST', path), { timeout: 15_000 }),
    page.getByRole('button', { name: button, exact: true }).click(),
  ])
  return payload<T>(response, status)
}

async function login(page: Page, username: string, secret: string, landing: string) {
  await page.goto('/login')
  await expect(page).toHaveURL(origin + '/login')
  await page.getByLabel('用户名').fill(username)
  await page.getByLabel('密码').fill(secret)
  const session = await submit<{ user: { id: number; username: string } }>(page, '/auth/login', '登录')
  expect(session.user.username).toBe(username)
  await expect(page).toHaveURL(origin + landing)
  return session.user.id
}

async function direct(page: Page, path: string, heading: string | RegExp, endpoint?: string) {
  await test.step(`直达和刷新 ${path}`, async () => {
    for (const reload of [false, true]) {
      const [response] = await Promise.all([
        endpoint ? page.waitForResponse(matching('GET', endpoint), { timeout: 12_000 }) : undefined,
        reload ? page.reload() : page.goto(path),
      ])
      if (response) expect(response.status(), endpoint).toBe(200)
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
      await expect(page).toHaveURL(origin + path)
      await expect(page.locator('.inline-error, .el-alert--error')).toHaveCount(0)
    }
  })
}

async function verifyBuilds(page: Page) {
  await direct(page, '/', '服务运行状态')
  await expect(page.locator('.health-status strong')).toHaveText(services.map(() => 'UP'))
  await expect(page.locator('.service-card .commit')).toHaveCount(4)
  const revisions: Record<string, string> = {}
  for (const service of services) {
    const card = page.locator('.service-card').filter({ hasText: service + '-service' })
    const revision = await card.locator('.commit').innerText()
    expect(revision, service).toMatch(/^[a-f0-9]{40}([a-f0-9]{24})?(-dirty)?$/)
    revisions[service] = revision
  }
  if (process.env.ROLE4_EXPECTED_SHAS) {
    expect(revisions, '逐服务核对临时联调版本').toEqual(JSON.parse(process.env.ROLE4_EXPECTED_SHAS))
    console.log('多分支临时联调，仅核对每个服务的独立版本，不能证明已合并或云端同版', revisions)
  } else {
    expect(new Set(Object.values(revisions)).size, JSON.stringify(revisions)).toBe(1)
    console.log('本机四服务报告相同版本', revisions.platform)
  }
}

async function createRoom(admin: Page, buildingId: number, code: string): Promise<Room> {
  const room = await api<{ id: number; name: string }>(admin, '/rooms', 'POST',
    { buildingId, code, name: `QA教室-${code}`, type: 'CLASSROOM', enabled: true }, 201)
  const seats = []
  for (const label of ['A', 'B']) {
    seats.push(await api<{ id: number; code: string }>(admin, `/rooms/${room.id}/seats`, 'POST',
      { code: `${code}_${label}`, enabled: true, hasPowerOutlet: label === 'A' }, 201))
  }
  return { ...room, seats }
}

async function operator(admin: Page, role: string, scope?: number) {
  const username = `qa_${role}_${randomUUID().slice(0, 8)}`
  const password = randomUUID() + 'aA1!'
  const { id } = await api<{ id: number }>(admin, '/users', 'POST',
    { username, displayName: username, password, roleCodes: [role] }, 201)
  if (scope) await api(admin, `/users/${id}/room-scopes`, 'PUT', { roomIds: [scope] })
  const page = await admin.context().newPage()
  expect(await login(page, username, password, scope ? '/approvals' : '/maintenance')).toBe(id)
  return { page, id, username }
}

function nextSlot(): Interval {
  const hour = 3_600_000
  const start = (Math.floor(Date.now() / hour) + 3) * hour
  return { startAt: new Date(start).toISOString(), endAt: new Date(start + hour).toISOString() }
}

async function checkSeats(page: Page, room: Room, slot: Interval, free: boolean) {
  await page.goto(`/student/rooms/${room.id}`)
  await expect(page.getByRole('heading', { name: room.name })).toBeVisible()
  // datetime-local follows the browser's Shanghai time zone, independently of the test runner.
  const input = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16)
  await page.getByLabel('开始时间').fill(input(slot.startAt))
  await page.getByLabel('结束时间').fill(input(slot.endAt))
  await page.getByRole('button', { name: '查询座位' }).click()
  await expect(page.locator('.seat-tile')).toHaveCount(room.seats.length)
  for (const seat of room.seats) {
    await expect(page.locator('.seat-tile').filter({ hasText: seat.code })).toBeEnabled({ enabled: free })
  }
  if (!free) {
    await expect(page.getByRole('button', { name: '确认预约' })).toHaveCount(0)
    const conflict = await send(page, '/reservations', 'POST', { roomId: room.id, seatId: room.seats[0].id, ...slot })
    expect(conflict.status(), '整房占用时直接调用 M1 创建预约也必须失败').toBe(409)
    expect((await conflict.json()).code).toBe('RESERVATION_TIME_CONFLICT')
  }
}

async function waitForSync<T extends ClassroomRequest | Ticket>(read: () => Promise<T>, status: string) {
  await expect.poll(async () => {
    const row = await read()
    return { status: row.status, error: row.syncError ?? null }
  }, { ...sync, message: `等待真实占用同步至 ${status}，请核对 M1 凭据、服务连接和后台调度` })
    .toEqual({ status, error: null })
  const row = await read()
  expect(row.status).toBe(status)
  expect(row.occupancyId).toBeGreaterThan(0)
  return row
}

async function approve(page: Page, id: number, expected: string) {
  await direct(page, '/approvals', '我的审批待办', '/classroom-requests')
  await expect(page.locator(`a[href="/approvals/${id}"]`)).toBeVisible()
  const path = `/classroom-requests/${id}`
  await direct(page, `/approvals/${id}`, `教室申请 #${id}`, path)
  await page.getByRole('button', { name: /^批\s*准$/ }).click()
  await page.getByRole('dialog').locator('textarea').fill('已核验本次隔离测试的时段及权限')
  const result = await submit<ClassroomRequest>(page, path + '/approve', '确认提交')
  expect(result).toMatchObject({ id, status: expected })
}

async function maintenanceStep(page: Page, id: number, label: string, action: string, assignee?: string) {
  await page.goto(`/maintenance/${id}`)
  await page.getByRole('button', { name: label, exact: true }).click()
  const dialog = page.getByRole('dialog')
  if (assignee) {
    await dialog.locator('.el-select').click()
    await page.getByRole('option', { name: assignee, exact: true }).click()
  } else if (action !== 'start') {
    await dialog.locator('textarea').fill(`隔离验收 · ${label}`)
  }
  return submit<Ticket>(page, `/maintenance-tickets/${id}/${action}`, '确认提交')
}

async function audit(admin: Page, source: string, target: string, id: number, action: string) {
  await expect.poll(async () => {
    const events = await api<{ sourceService: string; targetId: string; action: string }[]>(
      admin, `/audit-events?targetType=${target}&limit=50`)
    return events.filter(e => e.sourceService === source && e.targetId === String(id) && e.action === action).length
  }, { ...sync, message: `核对 ${source} ${action} ${target} #${id} 的唯一审计投递` }).toBe(1)
  await admin.getByLabel('目标类型（可选）').fill(target)
  await admin.getByRole('button', { name: '查询', exact: true }).click()
  const row = admin.getByRole('row')
    .filter({ has: admin.getByRole('cell', { name: `${target} · ${id}`, exact: true }) })
    .filter({ has: admin.getByRole('cell', { name: action, exact: true }) })
  await expect(row).toHaveCount(1)
  await expect(row.locator('td').nth(3)).toContainText(source)
}

test('Role4 · 四服务版本、20 条路由、两级审批、维修返工与释放、移动预约及跨模块审计', async ({ page: student, context }) => {
  test.setTimeout(600_000)
  const password = localPassword()
  const admin = await context.newPage()
  await test.step('核实服务版本、匿名路由及学生权限边界', async () => {
    await verifyBuilds(student)
    await direct(student, '/login', '欢迎回来')
    await direct(student, '/role4-unknown', '页面不存在')
    await expect(student.getByText('404', { exact: true })).toBeVisible()
    await student.goto('/student/home')
    await expect(student).toHaveURL(/\/login\?/)
    expect(new URL(student.url()).searchParams.get('redirect')).toBe('/student/home')
    await login(student, 'demo_student_01', password, '/student/home')
    for (const denied of ['/admin/audit', '/approvals', '/maintenance']) {
      await student.goto(denied)
      await expect(student).toHaveURL(origin + '/forbidden')
      await expect(student.getByRole('heading', { name: '当前账号无权访问' })).toBeVisible()
    }
    expect((await send(student, '/audit-events', 'GET')).status()).toBe(403)
    await login(admin, 'demo_admin', password, '/student/home')
  })

  await test.step('管理员七页与学生列表逐页读取真实后端数据', async () => {
    for (const [name, title, endpoint] of [
      ['spaces', '楼宇维护', '/buildings'], ['rooms', '房间维护', '/managed-rooms'],
      ['seats', '座位维护', '/managed-rooms'], ['users', '用户管理', '/users'],
      ['roles', '角色与权限', '/roles'], ['settings', '系统设置', '/settings'], ['audit', '操作审计', '/audit-events'],
    ]) await direct(admin, '/admin/' + name, title, endpoint)
    await direct(student, '/student/home', /^你好，/, '/reservations')
    await direct(student, '/student/rooms', '选择学习空间', '/reservation/rooms')
    await direct(student, '/student/classroom-applications', '我的教室申请', '/classroom-requests')
    await direct(student, '/student/repairs', '我的报修', '/maintenance-tickets')
  })

  const run = randomUUID().slice(0, 10)
  const building = await api<{ id: number }>(admin, '/buildings', 'POST', { code: 'QA_' + run, name: '隔离验收楼' }, 201)
  const a = await createRoom(admin, building.id, 'A_' + run)
  const b = await createRoom(admin, building.id, 'B_' + run)
  const slot = nextSlot()
  const application = await test.step('A 教室由两名审批人分级审核，整间教室阻断学生预约', async () => {
    await checkSeats(student, a, slot, true)
    const first = await operator(admin, 'ROOM_ADMIN', a.id)
    const second = await operator(admin, 'DEPARTMENT_ADMIN', a.id)
    const request = await api<ClassroomRequest>(student, '/classroom-requests', 'POST',
      { roomId: a.id, ...slot, purpose: '隔离验收用途-' + run }, 201)
    expect(request.status).toBe('SUBMITTED')
    expect(new Set([first.id, second.id, request.applicantId]).size).toBe(3)
    await approve(first.page, request.id, 'APPROVING')
    await approve(second.page, request.id, 'APPROVED_PENDING_SYNC')
    const detail = () => api<ClassroomDetail>(student, `/classroom-requests/${request.id}`)
    const confirmed = await waitForSync(async () => (await detail()).request, 'APPROVED')
    expect((await detail()).steps.map(step => [step.actorId, step.status])).toEqual([
      [first.id, 'APPROVED'], [second.id, 'APPROVED'],
    ])
    await checkSeats(student, a, slot, false)
    return confirmed
  })

  const repair = await test.step('B 教室派单、返工及验收只释放本工单占用，A 教室仍不可约', async () => {
    await checkSeats(student, b, slot, true)
    const manager = await operator(admin, 'PROPERTY_MANAGER')
    const staff = await operator(admin, 'PROPERTY_STAFF')
    const { id } = await api<Ticket>(student, '/maintenance-tickets', 'POST',
      { roomId: b.id, description: '隔离验收报修-' + run }, 201)
    const read = async () => (await api<TicketDetail>(student, `/maintenance-tickets/${id}`)).ticket
    await direct(manager.page, '/maintenance', '维修工单', '/maintenance-tickets')
    await expect(manager.page.locator(`a[href="/maintenance/${id}"]`)).toBeVisible()
    await direct(student, `/maintenance/${id}`, `维修工单 #${id}`, `/maintenance-tickets/${id}`)
    expect(await maintenanceStep(manager.page, id, '指派', 'assign', staff.username))
      .toMatchObject({ status: 'ASSIGNED', assigneeId: staff.id })
    expect((await maintenanceStep(staff.page, id, '开始维修', 'start')).status).toBe('BLOCKING_ROOM')
    const { occupancyId } = await waitForSync(read, 'IN_PROGRESS')
    expect(occupancyId).not.toBe(application.occupancyId)
    await checkSeats(student, b, slot, false)
    expect((await maintenanceStep(staff.page, id, '提交完工', 'finish')).status).toBe('WAITING_ACCEPTANCE')
    expect(await maintenanceStep(student, id, '拒绝验收', 'reject-acceptance'))
      .toMatchObject({ status: 'IN_PROGRESS', repairCycle: 2, occupancyId })
    await checkSeats(student, b, slot, false)
    expect((await maintenanceStep(staff.page, id, '提交完工', 'finish')).status).toBe('WAITING_ACCEPTANCE')
    expect(await maintenanceStep(student, id, '通过验收', 'accept'))
      .toMatchObject({ status: 'WAITING_ACCEPTANCE', syncOperation: 'RELEASE', occupancyId })
    expect((await waitForSync(read, 'COMPLETED')).occupancyId).toBe(occupancyId)
    await checkSeats(student, b, slot, true)
    await checkSeats(student, a, slot, false)
    console.log(`M2 申请 #${application.id} 占用 #${application.occupancyId} 保持，M3 工单 #${id} 占用 #${occupancyId} 已释放`)
    return id
  })

  const booking = await test.step('375×812 学生端在已恢复的 B 教室预约，并核对取消历史', async () => {
    await student.setViewportSize({ width: 375, height: 812 })
    await direct(student, `/student/rooms/${b.id}`, b.name, '/reservation/rooms')
    await checkSeats(student, b, slot, true)
    expect(await student.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await student.locator('.seat-tile').filter({ hasText: b.seats[0].code }).click()
    const created = await submit<Booking>(student, '/reservations', '确认预约', 201)
    expect(created).toMatchObject({ roomId: b.id, seatId: b.seats[0].id, status: 'CREATED' })
    expect(Date.parse(created.startAt)).toBe(Date.parse(slot.startAt))
    await expect(student).toHaveURL(origin + '/student/reservations')
    await direct(student, '/student/reservations', /^你好，/, '/reservations')
    await expect(student.getByText(`预约 #${created.id}`, { exact: true })).toBeVisible()
    await direct(student, `/student/reservations/${created.id}`, '预约详情', `/reservations/${created.id}`)
    expect((await submit<Booking>(student, `/reservations/${created.id}/cancel`, '取消预约')).status).toBe('CANCELLED')
    await direct(student, '/student/history', /^你好，/, '/violations')
    const history = student.locator('.booking-card').filter({ has: student.getByText(`预约 #${created.id}`, { exact: true }) })
    await expect(history.locator('.status-pill')).toHaveText('CANCELLED')
    return created.id
  })

  await test.step('学生取消 A 教室已批准申请，核对原占用编号及双座位可用性', async () => {
    const path = `/classroom-requests/${application.id}`
    const result = await api<ClassroomRequest>(student, path + '/cancel', 'POST')
    expect(result.status).toBe('RELEASING')
    const released = await waitForSync(async () => (await api<ClassroomDetail>(student, path)).request, 'CANCELLED')
    expect(released.occupancyId).toBe(application.occupancyId)
    await checkSeats(student, a, slot, true)
  })

  await test.step('按本轮真实编号核对 D、M1、M2、M3 审计，排除旧记录和敏感正文', async () => {
    await admin.goto('/admin/audit')
    await audit(admin, 'platform-service', 'ROOM', b.id, 'ROOM_CREATE')
    await audit(admin, 'reservation-service', 'RESERVATION', booking, 'CREATED')
    await audit(admin, 'classroom-service', 'CLASSROOM_REQUEST', application.id, 'RELEASE_CONFIRMED')
    await expect(admin.locator('.audit-table')).not.toContainText('隔离验收用途-' + run)
    await audit(admin, 'maintenance-service', 'MAINTENANCE_TICKET', repair, 'RELEASE_CONFIRMED')
    await expect(admin.locator('.audit-table')).not.toContainText('隔离验收报修-' + run)
    console.log(`已验证本轮房间 #${b.id}、预约 #${booking}、教室申请 #${application.id}、维修工单 #${repair} 的审计记录`)
  })
})
