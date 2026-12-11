import { api } from '../lib/api'
import type { PlanFileRow, PlanSystem } from '../lib/planwork-excel'

export type { PlanSystem } from '../lib/planwork-excel'

/**
 * แผนงาน (Planwork) + Overrun — BE src/routes/planwork.ts
 *
 * admin ขึ้นไปนำเข้าไฟล์ Excel ของ ITSM (งาน CRQ) / SCCD (งาน CR) — ตั้งแต่ 2026-12-11 แทนการวางข้อความแผนงานรายวัน
 * สถานะคำนวณสดที่ BE (กติกาใหม่ 2026-12-11 ดูสถานะต้นทาง): Closed = ปิดแล้ว > Cancelled/Canceled/Rejected = ยกเลิก
 * > dev ยกเว้น > ไม่มีเวลาสิ้นสุด > ยังไม่ Closed และเลยเวลาสิ้นสุด = Overrun > ยังไม่ถึงกำหนด
 * บันทึก Before / After ที่เลข PW ตรงกัน = ข้อมูลเสริม ไม่มีผลกับสถานะ
 */
export type PlanStatus = 'overrun' | 'waiting' | 'no_end' | 'closed' | 'waived' | 'cancelled'
export const PLAN_STATUSES: readonly PlanStatus[] = ['overrun', 'waiting', 'no_end', 'closed', 'waived', 'cancelled']

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  overrun: 'Overrun',
  waiting: 'ยังไม่ถึงกำหนด',
  no_end: 'ไม่มีกำหนดเสร็จ',
  closed: 'ปิดแล้ว',
  waived: 'ยกเว้น',
  cancelled: 'ยกเลิก',
}
export const PLAN_STATUS_BADGE: Record<PlanStatus, string> = {
  overrun: 'badge-error',
  waiting: 'badge-info badge-outline',
  no_end: 'badge-ghost',
  closed: 'badge-success',
  waived: 'badge-neutral',
  cancelled: 'badge-outline',
}
export const PLAN_STATUS_HINT: Record<PlanStatus, string> = {
  overrun: 'เลยเวลาสิ้นสุดตามแผนแล้ว แต่สถานะในระบบต้นทางยังไม่ Closed',
  waiting: 'ยังไม่ถึงเวลาสิ้นสุดตามแผน',
  no_end: 'ไม่มีเวลาสิ้นสุดในไฟล์ที่นำเข้า — ไม่นับ Overrun จนกว่าจะนำเข้าไฟล์ที่มีเวลา',
  closed: 'สถานะในระบบต้นทาง (ITSM / SCCD) เป็น Closed — ปิดหลังเลยกำหนดก็ไม่นับ Overrun',
  waived: 'dev ยกเว้นไว้ ไม่นับ Overrun',
  cancelled: 'สถานะในระบบต้นทาง (ITSM / SCCD) เป็น Cancelled หรือ Rejected — ไม่นับ Overrun',
}

/** ระบบต้นทาง — null = นำเข้าจากข้อความแผนงานแบบเดิม (เลิกใช้แล้ว) */
export const SOURCE_LABEL: Record<PlanSystem, string> = { itsm: 'ITSM', sccd: 'SCCD' }

/** CI ที่งาน SCCD กระทบ 1 รายการ */
export type PlanCi = { ci: string; type: string | null; desc: string | null }

export type PlanRow = {
  id: number
  refNo: string
  subject: string | null
  itsmStatus: string | null
  serviceImpact: boolean | null
  startAt: string | null
  endAt: string | null
  elementCount: number
  source: PlanSystem | null
  severity: string | null
  network: string | null
  implementerGroup: string | null
  category: string | null
  ciCount: number
  waivedAt: string | null
  lastSeenOn: string
  status: PlanStatus
  /** บันทึก Before / After ที่ส่งแล้ว */
  records: number
  /** ร่างที่ยังไม่กดส่ง (ไม่นับ) */
  drafts: number
}

export type PlanFilters = {
  q?: string
  status?: PlanStatus | ''
  from?: string
  to?: string
  offset?: number
  limit?: number
}

export type PlanList = {
  items: PlanRow[]
  total: number
  counts: Record<PlanStatus, number>
  all: number
  limit: number
  offset: number
  can: { import: boolean; waive: boolean; delete: boolean }
}

export async function listPlanwork(f: PlanFilters): Promise<PlanList> {
  const params: Record<string, string | number> = {}
  if (f.q?.trim()) params.q = f.q.trim()
  if (f.status) params.status = f.status
  if (f.from) params.from = f.from
  if (f.to) params.to = f.to
  if (f.limit) params.limit = f.limit
  if (f.offset) params.offset = f.offset
  return (await api.get<PlanList>('/planwork', { params })).data
}

export type PlanDetail = {
  plan: {
    id: number
    refNo: string
    subject: string | null
    reason: string | null
    itsmStatus: string | null
    serviceImpact: boolean | null
    startAt: string | null
    endAt: string | null
    elements: string[]
    keySite: boolean
    keyRegion: string | null
    keyNote: string | null
    keyDate: string | null
    source: PlanSystem | null
    location: string | null
    severity: string | null
    network: string | null
    impactedSubscribers: number | null
    outageStartAt: string | null
    outageEndAt: string | null
    cis: PlanCi[]
    changeClass: string | null
    category: string | null
    implementerGroup: string | null
    managerGroup: string | null
    actualStartAt: string | null
    actualEndAt: string | null
    completedAt: string | null
    firstSeenOn: string
    lastSeenOn: string
    waivedAt: string | null
    waiveReason: string | null
    waivedByName: string | null
    createdAt: string
    createdByName: string | null
    updatedAt: string
    updatedByName: string | null
    status: PlanStatus
  }
  /** บันทึก Before / After ทุกรายการที่เลขตรงกัน (ทุกบริษัท · รวมร่าง) */
  records: {
    id: string
    jobNo: string
    status: 'draft' | 'pending' | 'complete'
    repairDate: string
    submittedAt: string | null
    companyCode: string | null
    /** มีสิทธิ์เปิดหน้ารายการนั้นไหม */
    canOpen: boolean
  }[]
  /** สถานีในฐานที่รหัสอยู่ในหัวข้อ/สถานที่/รหัส CI หรือเป็นที่ตั้งของ OLT ใน CI */
  sites: { id: string; siteCode: string; siteName: string | null }[]
  /** รหัส CI → id สถานีที่ลิงก์ได้ (เฉพาะ CI ที่ลิงก์ได้) */
  ciSites: Record<string, string[]>
  can: { waive: boolean; delete: boolean }
}

export async function getPlanwork(refNo: string): Promise<PlanDetail> {
  return (await api.get<PlanDetail>(`/planwork/${encodeURIComponent(refNo)}`)).data
}

export async function waivePlanwork(refNo: string, reason: string): Promise<void> {
  await api.post(`/planwork/${encodeURIComponent(refNo)}/waive`, { reason })
}

export async function unwaivePlanwork(refNo: string): Promise<void> {
  await api.delete(`/planwork/${encodeURIComponent(refNo)}/waive`)
}

export async function deletePlanwork(refNo: string): Promise<void> {
  await api.delete(`/planwork/${encodeURIComponent(refNo)}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// นำเข้า
// ─────────────────────────────────────────────────────────────────────────────

export type ImportWarning = { file: PlanSystem; line: number; refNo: string | null; message: string }
export type ImportCounts = { total: number; created: number; updated: number; unchanged: number }
export type ImportFiles = Partial<Record<PlanSystem, { rows: number; jobs: number }>>

export type PreviewItem = {
  refNo: string
  source: PlanSystem
  /** แถวแรกใน Excel ที่ใช้ */
  line: number
  action: 'new' | 'update' | 'same'
  changes: string[]
  subject: string | null
  itsmStatus: string | null
  serviceImpact: boolean | null
  startAt: string | null
  endAt: string | null
  ciCount: number
  severity: string | null
  network: string | null
  implementerGroup: string | null
  waived: boolean
  prev: { subject: string | null; itsmStatus: string | null; startAt: string | null; endAt: string | null } | null
}

export type ImportPreview = {
  /** วันที่นำเข้า (เวลาไทย) = วันที่เห็นงานล่าสุด */
  today: string
  files: ImportFiles
  warnings: ImportWarning[]
  counts: ImportCounts
  items: PreviewItem[]
}

/** แถวจากไฟล์ (lib/planwork-excel.ts) — ระบบละ 1 ไฟล์ */
export type ImportPayload = Partial<Record<PlanSystem, PlanFileRow[]>>

/** ช่องที่เปลี่ยน (ชื่อจาก BE DIFF_FIELDS) → ภาษาไทย */
export const CHANGE_LABEL: Record<string, string> = {
  source: 'ระบบต้นทาง',
  subject: 'หัวข้อ',
  reason: 'เหตุผล',
  itsmStatus: 'สถานะ',
  serviceImpact: 'กระทบบริการ',
  startAt: 'เวลาเริ่ม',
  endAt: 'เวลาสิ้นสุด',
  location: 'สถานที่ทำงาน',
  severity: 'ความรุนแรง',
  network: 'MOBILE/ONLINE',
  impactedSubscribers: 'ผู้ใช้ที่กระทบ',
  outageStartAt: 'เริ่มดับ',
  outageEndAt: 'สิ้นสุดดับ',
  cis: 'CI',
  changeClass: 'Class',
  category: 'หมวด',
  implementerGroup: 'กลุ่มผู้ทำงาน',
  managerGroup: 'กลุ่ม Change Manager',
  actualStartAt: 'เริ่มจริง',
  actualEndAt: 'จบจริง',
  completedAt: 'ปิดงาน',
}

export async function previewPlanworkImport(payload: ImportPayload): Promise<ImportPreview> {
  return (await api.post<ImportPreview>('/planwork/import/preview', payload)).data
}

export async function importPlanwork(payload: ImportPayload): Promise<{ files: ImportFiles; warnings: ImportWarning[]; counts: ImportCounts }> {
  return (await api.post('/planwork/import', payload)).data
}

/** กระทบบริการ → ข้อความ */
export function impactLabel(v: boolean | null): string {
  return v === null ? '—' : v ? 'กระทบ' : 'ไม่กระทบ'
}
