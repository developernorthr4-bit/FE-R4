import { api, apiBaseUrl } from '../lib/api'
import { downloadFile } from '../lib/download'

/**
 * งานแก้ไขแนวสาย OLT → Uplink (BE src/routes/line-survey.ts)
 * เส้นทาง = เฟส + No. (ชีต "P1  OLT to Uplink") · จุด = 1 แถวของ "Tracking sheet P1"
 */
export type LineStatus = 'wait_plan' | 'wait_fix' | 'overdue' | 'done'
export const LINE_STATUSES: readonly LineStatus[] = ['wait_plan', 'wait_fix', 'overdue', 'done']
export const LINE_STATUS_LABEL: Record<LineStatus, string> = { wait_plan: 'รอวางแผน', wait_fix: 'รอแก้', overdue: 'เลยแผน', done: 'เสร็จ' }
export const LINE_STATUS_BADGE: Record<LineStatus, string> = { wait_plan: 'badge-ghost', wait_fix: 'badge-warning', overdue: 'badge-error', done: 'badge-success' }
/** สีหมุดบนแผนที่ (canvas ใช้คลาสไม่ได้) */
export const LINE_STATUS_COLOR: Record<LineStatus, string> = { wait_plan: '#6b7280', wait_fix: '#f59e0b', overdue: '#dc2626', done: '#16a34a' }

export type SumKey = 'joint' | 'lift' | 'strand'
export const SUM_KEYS: readonly SumKey[] = ['joint', 'lift', 'strand']
export const SUM_LABEL: Record<SumKey, string> = { joint: 'เก็บหัวต่อ', lift: 'ยกแนวสาย', strand: 'คร่อมสาย TX2000' }
export type Sums = Record<SumKey, { n: number; m: number }>

export type LineMeta = {
  driveReady: boolean
  photoMax: number
  afterMax: number
  solutions: { id: number; name: string; sumKey: SumKey | null }[]
  phases: string[]
  provinces: string[]
  teams: string[]
  weeks: string[]
  scope: 'all' | 'company' | 'own'
  scopeCompany: string | null
  companies: { id: number; code: string }[]
  can: { routes: boolean; manageAny: boolean }
}

export type LineRouteInput = {
  phase: string
  no: number
  oltName: string
  oltState: string | null
  province: string | null
  district: string | null
  subdistrict: string | null
  uplinkSite: string | null
  nodeType: string | null
  oltSite: string | null
  solution: string | null
  survey: string | null
  remarks: string | null
  team: string | null
  planWk: string | null
  actualWk: string | null
  routeStatus: string | null
  nnid: string | null
  fileJointN: number
  fileJointM: number
  fileLiftN: number
  fileLiftM: number
  fileStrandN: number
  fileStrandM: number
}

export type LineRoute = LineRouteInput & {
  id: string
  /** ยอดที่ใช้จริง (จากจุด หรือจากไฟล์ถ้ายังไม่มีจุด) */
  sums: Sums
  file: Sums
  /** แบบที่ยอดจากจุดไม่ตรงกับไฟล์ */
  mismatch: SumKey[]
  points: number
  done: number
  overdue: number
}

export type LinePoint = {
  id: string
  routeId: string
  phase: string
  no: number
  seqNo: number
  oltName: string
  uplinkSite: string | null
  surveyedAt: string
  reporterName: string | null
  companyCode: string | null
  createdByName: string | null
  solutionId: number
  solutionName: string
  distanceM: number
  detail: string | null
  lat: number | null
  lng: number | null
  province: string | null
  nnid: string | null
  planDate: string | null
  actualDate: string | null
  remarks: string | null
  photoUrls: string[]
  /** ช่อง Link รูป 1–5 (ลิงก์ + รูปในระบบ) — มีเฉพาะในรายการ · BE รุ่นเก่าไม่ส่งมา */
  photos?: string[]
  doneUrl: string | null
  doneLink: string | null
  before: number
  after: number
  status: LineStatus
  updatedAt: string
}

export type LineMedia = {
  id: string
  kind: 'before' | 'after'
  status: 'pending' | 'ready'
  fileName: string | null
  uploadedBy: string | null
  src: string | null
  viewUrl: string | null
}

export type LineDetail = {
  point: LinePoint
  media: LineMedia[]
  can: { edit: boolean; delete: boolean; plan: boolean; addBefore?: boolean; addAfter: boolean }
  driveReady: boolean
}

export type LineMapPoint = Pick<LinePoint, 'id' | 'phase' | 'no' | 'seqNo' | 'solutionName' | 'distanceM' | 'status'> & { lat: number; lng: number }

export type LineFilters = {
  q?: string
  phase?: string
  province?: string
  team?: string
  week?: string
  routeId?: string
  status?: LineStatus | ''
  solution?: string
  company?: string
  from?: string
  to?: string
}

const clean = (f: object) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== undefined && v !== null))

/** วันที่-เวลาแบบชีต "28/8/2026, 11:38:50" (เวลาไทย) */
export function sheetStamp(iso: string): string {
  const t = new Date(new Date(iso).getTime() + 7 * 3600_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${t.getUTCDate()}/${t.getUTCMonth() + 1}/${t.getUTCFullYear()}, ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`
}
/** 2026-09-24 → 24/9/2026 */
export const sheetDate = (d: string | null) => (d ? d.split('-').map(Number).reverse().join('/') : '')

export const pointCode = (p: { phase: string; no: number; seqNo: number }) => `${p.phase}-${p.no}/${p.seqNo}`
export const lineMediaUrl = (src: string) => `${apiBaseUrl}${src}`

/** ลิงก์ที่วางเองรับเฉพาะ Google Drive / Photos (BE ตรวจซ้ำ) */
export function isGoogleLink(s: string): boolean {
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && ['drive.google.com', 'photos.google.com', 'photos.app.goo.gl'].includes(u.hostname)
  } catch {
    return false
  }
}

export async function getLineMeta(): Promise<LineMeta> {
  return (await api.get<LineMeta>('/line-survey/meta')).data
}
export async function listLineRoutes(f: LineFilters = {}): Promise<LineRoute[]> {
  return (await api.get<{ routes: LineRoute[] }>('/line-survey/routes', { params: clean(f) })).data.routes
}
export async function getLineRoute(id: string): Promise<LineRoute> {
  return (await api.get<{ route: LineRoute }>(`/line-survey/routes/${id}`)).data.route
}
export async function saveLineRoute(id: string | null, input: LineRouteInput): Promise<LineRoute> {
  const res = id ? await api.patch<{ route: LineRoute }>(`/line-survey/routes/${id}`, input) : await api.post<{ route: LineRoute }>('/line-survey/routes', input)
  return res.data.route
}
export async function deleteLineRoute(id: string): Promise<void> {
  await api.delete(`/line-survey/routes/${id}`)
}

export async function listLinePoints(f: LineFilters & { limit?: number; offset?: number }): Promise<{ points: LinePoint[]; total: number }> {
  return (await api.get('/line-survey/points', { params: clean(f) })).data
}
export async function mapLinePoints(f: LineFilters): Promise<{ points: LineMapPoint[]; capped: boolean }> {
  return (await api.get('/line-survey/points/map', { params: clean(f) })).data
}
export async function getLinePoint(id: string): Promise<LineDetail> {
  return (await api.get<LineDetail>(`/line-survey/points/${id}`)).data
}

export type LinePointInput = {
  routeId: string
  solutionId: number
  distanceM: number
  detail: string
  /** ไม่ส่งพิกัด = ไม่แก้ (จุดที่นำเข้าอาจไม่มีพิกัด) */
  lat?: number
  lng?: number
  planDate?: string | null
  actualDate: string | null
  doneUrl: string
  remarks: string
  /** ลิงก์รูปที่เจอ (Google Drive / Photos) — นับรวมกับรูปที่อัปโหลด */
  photoUrls?: string[]
}
export async function createLinePoint(input: LinePointInput & { id: string }): Promise<LineDetail> {
  return (await api.post<LineDetail>('/line-survey/points', input)).data
}
export async function updateLinePoint(id: string, input: Partial<LinePointInput>): Promise<LineDetail> {
  return (await api.patch<LineDetail>(`/line-survey/points/${id}`, input)).data
}
export async function deleteLinePoint(id: string): Promise<void> {
  await api.delete(`/line-survey/points/${id}`)
}

export type LineMediaInput = { id: string; kind: 'before' | 'after'; mimeType: string; sizeBytes: number; fileName: string }
export async function startLineMedia(pointId: string, input: LineMediaInput): Promise<{ media: LineMedia; uploadUrl: string | null }> {
  return (await api.post(`/line-survey/points/${pointId}/media`, input)).data
}
export async function completeLineMedia(pointId: string, mediaId: string, driveFileId: string | null): Promise<LineDetail> {
  return (await api.post<LineDetail>(`/line-survey/points/${pointId}/media/${mediaId}/complete`, { driveFileId })).data
}
export async function deleteLineMedia(pointId: string, mediaId: string): Promise<LineDetail> {
  return (await api.delete<LineDetail>(`/line-survey/points/${pointId}/media/${mediaId}`)).data
}

export type LineImportCounts = { routes: { new: number; update: number; same: number }; points: { new: number; skip: number } }
export type LineImportPreview = {
  counts: LineImportCounts
  warnings: { sheet: string; line: number; message: string }[]
  routes: { phase: string; no: number; oltName: string; province: string | null; uplinkSite: string | null; action: 'new' | 'update' | 'same'; changes: string[] }[]
  points: { phase: string; no: number; surveyedAt: string; solutionName: string; distanceM: number; detail: string | null; companyCode: string | null; action: 'new' | 'skip' }[]
}
const RAW = { headers: { 'Content-Type': 'application/octet-stream' } }
export async function previewLineImport(file: File): Promise<LineImportPreview> {
  return (await api.post<LineImportPreview>('/line-survey/import/preview', file, RAW)).data
}
export async function importLine(file: File): Promise<LineImportCounts> {
  return (await api.post<{ counts: LineImportCounts }>('/line-survey/import', file, RAW)).data.counts
}

export async function exportLine(f: LineFilters): Promise<void> {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  await downloadFile('/line-survey/export', { params: clean(f), fallbackName: `line-survey_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx` })
}
