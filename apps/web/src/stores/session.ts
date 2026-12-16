import { defineStore } from 'pinia'
import { api, clearAccessToken, restoreAccessToken, setAccessToken, type CurrentUser, type Envelope } from '../lib/api'

interface LoginData { accessToken: string; tokenType: string; expiresAt: string; user: CurrentUser }

export const useSessionStore = defineStore('session', {
  state: () => ({ user: null as CurrentUser | null, ready: false }),
  getters: {
    authenticated: (state) => Boolean(state.user),
    adminLinks({ user }) {
      if (!user) return []
      return [
        { path: '/admin/spaces', label: '楼宇', permission: 'space:manage', role: 'SYSTEM_ADMIN' },
        { path: '/admin/rooms', label: '房间', permission: 'space:manage' },
        { path: '/admin/seats', label: '座位', permission: 'space:manage' },
        { path: '/admin/users', label: '用户', permission: 'user:manage', role: 'SYSTEM_ADMIN' },
        { path: '/admin/roles', label: '角色', permission: 'role:manage', role: 'SYSTEM_ADMIN' },
        { path: '/admin/settings', label: '参数', permission: 'settings:manage', role: 'SYSTEM_ADMIN' },
        { path: '/admin/audit', label: '审计', permission: 'audit:view', role: 'SYSTEM_ADMIN' },
      ].filter((link) => user.permissions.includes(link.permission) && (!link.role || user.roles.includes(link.role)))
    },
    canApprove({ user }): boolean {
      return !!user && user.permissions.includes('classroom:approve') &&
        user.roles.some(role => role === 'ROOM_ADMIN' || role === 'DEPARTMENT_ADMIN')
    },
    canManageMaintenance({ user }): boolean {
      return !!user && (user.roles.includes('PROPERTY_STAFF') ||
        (user.roles.includes('PROPERTY_MANAGER') && user.permissions.includes('maintenance:assign')))
    },
    landingPath(): string {
      const user = this.user
      if (!user) return '/login'
      const { permissions } = user
      if (this.canApprove) return '/approvals'
      if (this.canManageMaintenance) return '/maintenance'
      if (permissions.includes('reservation:view:self')) return '/student/home'
      if (this.adminLinks[0]) return this.adminLinks[0].path
      return permissions.includes('space:view') ? '/student/rooms' : '/forbidden'
    },
  },
  actions: {
    async login(input: { username: string; password: string }): Promise<void> {
      const response = await api.post<Envelope<LoginData>>('/auth/login', input)
      setAccessToken(response.data.data.accessToken)
      this.user = response.data.data.user
      this.ready = true
    },
    async refreshMe(): Promise<void> {
      const token = restoreAccessToken()
      if (!token) { this.user = null; this.ready = true; return }
      try {
        const response = await api.get<Envelope<CurrentUser>>('/me')
        this.user = response.data.data
      } catch {
        this.logout()
      } finally {
        this.ready = true
      }
    },
    logout() {
      clearAccessToken()
      this.user = null
    },
  },
})
