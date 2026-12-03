import { api } from '../lib/api'
import type { Role, UserStatus } from '../lib/roles'

export type AdminUser = {
  id: string
  username: string
  email: string
  fullName: string | null
  phone: string | null
  /** รหัสบริษัท — แก้ไม่ได้จากหน้านี้ (dev ตั้งที่ /settings/permissions) */
  company: string | null
  companyId: number | null
  role: Role
  status: UserStatus
  provinceScope: number[] | null
  approvedAt: string | null
  lastLoginAt: string | null
  createdAt: string
  /** BE คำนวณตามกติกา role มาให้ — ใช้ปิดปุ่ม ไม่ใช่ด่านความปลอดภัย */
  manageable: boolean
}

export async function listUsers(status?: UserStatus | 'all') {
  const res = await api.get<{ users: AdminUser[]; assignableRoles: Role[] }>(
    '/users', { params: status && status !== 'all' ? { status } : {} },
  )
  return res.data
}

/** POST /users — dev สร้างบัญชีให้เอง (บัญชีทดสอบ) · email ว่าง = BE เติม <ชื่อผู้ใช้>@r4.test */
export type CreateUserInput = {
  username: string
  password: string
  fullName: string
  email: string
  phone: string
  companyId: number
  role: Role
  /** active = เข้าระบบได้ทันที · pending = ไว้ทดสอบขั้นอนุมัติ */
  status: 'active' | 'pending'
  /** null = ทุกจังหวัด */
  provinceScope: number[] | null
  groupId: number | null
}

export async function createUser(body: CreateUserInput) {
  const res = await api.post<{ user: AdminUser }>('/users', body)
  return res.data.user
}

export async function approveUser(id: string, role: Role, provinceScope: number[] | null) {
  const res = await api.post<{ user: AdminUser }>(`/users/${id}/approve`, { role, provinceScope })
  return res.data.user
}

export async function patchUser(id: string, patch: Partial<{
  role: Role; provinceScope: number[] | null
  fullName: string; phone: string
}>) {
  const res = await api.patch<{ user: AdminUser }>(`/users/${id}`, patch)
  return res.data.user
}

export async function rejectUser(id: string) {
  await api.delete(`/users/${id}`)
}

export async function suspendUser(id: string) {
  const res = await api.post<{ user: AdminUser }>(`/users/${id}/suspend`)
  return res.data.user
}

export async function activateUser(id: string) {
  const res = await api.post<{ user: AdminUser }>(`/users/${id}/activate`)
  return res.data.user
}

export async function createResetLink(id: string) {
  const res = await api.post<{ url: string; expiresAt: string; username: string }>(
    `/users/${id}/reset-link`,
  )
  return res.data
}
