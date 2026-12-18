import { api } from '../lib/api'
import type { Role, UserStatus } from '../lib/roles'

export type AdminUser = {
  id: string
  username: string
  email: string
  fullName: string | null
  phone: string | null
  /** รหัสบริษัท — dev เปลี่ยนได้ที่กล่องแก้ไข (companyId) หรือที่ /settings/permissions */
  company: string | null
  companyId: number | null
  /** กลุ่มสิทธิ์รายหน้า */
  groupId: number | null
  role: Role
  status: UserStatus
  provinceScope: number[] | null
  approvedAt: string | null
  lastLoginAt: string | null
  createdAt: string
  /** BE คำนวณตามกติกา role มาให้ — ใช้ปิดปุ่ม ไม่ใช่ด่านความปลอดภัย */
  manageable: boolean
}

/** companyScope = รหัสบริษัทเมื่อเห็นเฉพาะบริษัทตัวเอง · null = เห็นทุกบริษัท · undefined = BE รุ่นก่อน */
export async function listUsers(status?: UserStatus | 'all') {
  const res = await api.get<{ users: AdminUser[]; assignableRoles: Role[]; companyScope?: string | null }>(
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

/**
 * ช่องข้อมูลบัญชี — dev เท่านั้น (ผู้ใช้ตัดสิน 2026-12-08 · BE ตอบ 403 ถ้า admin ส่งมา)
 * ส่งเฉพาะช่องที่เปลี่ยน · phone '' = ลบเบอร์ · companyId/groupId null = ถอดออก
 * password = ตั้งรหัสใหม่ → BE ตัดเซสชันเดิมทุกเครื่อง + ลิงก์รีเซ็ตที่ค้าง
 */
export type AccountEdits = Partial<{
  username: string
  email: string
  fullName: string
  phone: string
  companyId: number | null
  groupId: number | null
  password: string
}>

/** อนุมัติ — dev ส่ง account มาด้วยได้ (แก้ชื่อที่สะกดผิดแล้วอนุมัติในคำขอเดียว) */
export async function approveUser(
  id: string, role: Role, provinceScope: number[] | null, account: AccountEdits = {},
) {
  const res = await api.post<{ user: AdminUser }>(`/users/${id}/approve`, { ...account, role, provinceScope })
  return res.data.user
}

export async function patchUser(id: string, patch: AccountEdits & Partial<{
  role: Role; provinceScope: number[] | null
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
