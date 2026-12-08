import { api } from '../lib/api'

/**
 * แผนงาน (Planwork) + Overrun — BE src/routes/planwork.ts
 *
 * admin ขึ้นไปนำเข้าข้อความแผนงานรายวัน (วาง/ไฟล์ .txt) · สถานะคำนวณสดที่ BE:
 * มีบันทึก Before / After ที่เลข PW ตรงกันและกดส่งแล้ว = มีแล้ว > dev ยกเว้น > ไม่มีเวลาสิ้นสุด
 * > เลยเวลาสิ้นสุด = Overrun > ยังไม่ถึงกำหนด
 */
export type PlanStatus = 'overrun' | 'waiting' | 'no_end' | 'done' | 'waived'
export const PLAN_STATUSES: readonly PlanStatus[] = ['overrun', 'waiting', 'no_end', 'done', 'waived']

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  overrun: 'Overrun',
  waiting: 'ยังไม่ถึงกำหนด',
  no_end: 'ไม่มีกำหนดเสร็จ',
  done: 'มี Before / After แล้ว',
  waived: 'ยกเว้น',
}
export const PLAN_STATUS_BADGE: Record<PlanStatus, string> = {
  overrun: 'badge-error',
  waiting: 'badge-info badge-outline',
  no_end: 'badge-ghost',
  done: 'badge-success',
  waived: 'badge-neutral',
}
export const PLAN_STATUS_HINT: Record<PlanStatus, string> = {
  overrun: 'เลยเวลาสิ้นสุดตามแผนแล้ว แต่ยังไม่มีบันทึกงาน Before / After ที่ส่งแล้ว',
  waiting: 'ยังไม่ถึงเวลาสิ้นสุดตามแผน',
  no_end: 'ไม่มีเวลาสิ้นสุดในข้อความที่นำเข้า — ไม่นับ Overrun จนกว่าจะนำเข้าข้อความที่มีเวลา',
  done: 'มีบันทึกงาน Before / After ที่เลข PW ตรงกันและกดส่งแล้ว',
  waived: 'dev ยกเว้นไว้ ไม่นับ Overrun',
}

export type PlanRow = {
  id: number
  refNo: string
  subject: string | null
  itsmStatus: string | null
  serviceImpact: boolean | null
  startAt: string | null
  endAt: string | null
  elementCount: number
  keySite: boolean
  keyRegion: string | null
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
  key?: boolean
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
  if (f.key) params.key = 1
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
  /** สถานีในฐานที่รหัสอยู่ในรายการ/หัวข้อ */
  sites: { id: string; siteCode: string; siteName: string | null }[]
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

export type PlanSource = 'detail' | 'in_progress' | 'key'
export type PlanWarning = { line: number; refNo: string | null; message: string }
export type ImportCounts = { total: number; created: number; updated: number; unchanged: number }

export type PreviewItem = {
  refNo: string
  line: number
  action: 'new' | 'update' | 'same'
  changes: string[]
  sources: PlanSource[]
  subject: string | null
  itsmStatus: string | null
  serviceImpact: boolean | null
  startAt: string | null
  endAt: string | null
  elementCount: number
  keySite: boolean
  keyRegion: string | null
  keyNote: string | null
  waived: boolean
  prev: { subject: string | null; itsmStatus: string | null; startAt: string | null; endAt: string | null } | null
}

export type ImportPreview = {
  planDate: string
  planDateSource: 'body' | 'header' | 'today'
  headerDates: string[]
  warnings: PlanWarning[]
  counts: ImportCounts
  items: PreviewItem[]
}

/** ช่องที่เปลี่ยน (ชื่อจาก BE DIFF_FIELDS) → ภาษาไทย */
export const CHANGE_LABEL: Record<string, string> = {
  subject: 'หัวข้อ',
  reason: 'รายละเอียด',
  itsmStatus: 'สถานะ',
  serviceImpact: 'กระทบบริการ',
  startAt: 'เวลาเริ่ม',
  endAt: 'เวลาสิ้นสุด',
  elements: 'รายชื่อสถานี',
  keySite: 'สถานีสำคัญ',
  keyRegion: 'ภาค',
  keyNote: 'สถานีในส่วนสถานีสำคัญ',
}

export async function previewPlanworkImport(text: string, planDate: string | null): Promise<ImportPreview> {
  return (await api.post<ImportPreview>('/planwork/import/preview', { text, planDate })).data
}

export async function importPlanwork(text: string, planDate: string | null): Promise<{ planDate: string; warnings: PlanWarning[]; counts: ImportCounts }> {
  return (await api.post('/planwork/import', { text, planDate })).data
}

/**
 * อ่านไฟล์ .txt — UTF-8 ก่อน ถ้าไม่ใช่ UTF-8 (Notepad รุ่นเก่าบันทึกเป็น ANSI ภาษาไทย) ลอง windows-874
 */
export async function readTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('windows-874').decode(buf)
  }
}

/** กระทบบริการ → ข้อความ */
export function impactLabel(v: boolean | null): string {
  return v === null ? '—' : v ? 'กระทบ' : 'ไม่กระทบ'
}
