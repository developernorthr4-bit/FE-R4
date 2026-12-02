import { api, apiBaseUrl } from '../lib/api'

/**
 * งานเข้าซ่อม Track#B — หลักฐาน Before / After ของการเข้าซ่อม 1 ครั้ง (BE src/routes/repairs.ts)
 *
 * ไฟล์ไม่ผ่าน BE: startMediaUpload() ได้ช่องอัปโหลดของ Google → lib/drive-upload.ts ส่งไฟล์ตรง
 * → completeMedia() ให้ BE ตรวจกับ Drive · ใครเห็นรายการไหน BE ตัดสินตามบริษัท (มองไม่เห็น = 404)
 */
export type RepairStatus = 'draft' | 'submitted'
export type RepairMediaKind = 'before' | 'after' | 'video'
export type RepairMediaStatus = 'pending' | 'ready' | 'expired'

export const REPAIR_STATUS_LABEL: Record<RepairStatus, string> = { draft: 'ร่าง', submitted: 'ส่งแล้ว' }
export const REPAIR_STATUS_BADGE: Record<RepairStatus, string> = { draft: 'badge-ghost', submitted: 'badge-success' }
export const MEDIA_KIND_LABEL: Record<RepairMediaKind, string> = {
  before: 'ก่อนทำงาน (Before)', after: 'หลังทำงาน (After)', video: 'วิดีโอระหว่างทำงาน',
}

export type RepairMeta = {
  driveReady: boolean
  photoMin: number
  photoMax: number
  videoRetentionDays: number
  /** เห็นทุกบริษัท (dev / บริษัทผู้คุมงาน) — โชว์ตัวกรองบริษัท */
  scopeAll: boolean
  companies: { id: number; code: string }[]
}

export type RepairRow = {
  id: string
  jobNo: string
  ticketNo: string
  repairDate: string
  status: RepairStatus
  companyId: number | null
  companyCode: string | null
  createdBy: string
  createdByName: string
  before: number
  after: number
  videos: number
  videosExpired: number
  submittedAt: string | null
  updatedAt: string
}

export type RepairJob = {
  id: string
  jobNo: string
  ticketNo: string
  repairDate: string
  companyId: number | null
  companyCode: string | null
  status: RepairStatus
  lat: number | null
  lng: number | null
  note: string | null
  driveFolderId: string | null
  submittedAt: string | null
  createdBy: string
  createdByName: string
  createdAt: string
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: string
}

export type RepairMedia = {
  id: string
  kind: RepairMediaKind
  status: RepairMediaStatus
  fileName: string | null
  mimeType: string
  sizeBytes: number
  width: number | null
  height: number | null
  durationSec: number | null
  takenAt: string | null
  takenLat: number | null
  takenLng: number | null
  uploadedBy: string | null
  createdAt: string
  uploadedAt: string | null
  expiredAt: string | null
  /** รูป: path สัมพัทธ์ของ BE (ลิงก์เซ็นชั่วคราว) — ใช้ผ่าน mediaUrl() */
  src: string | null
  /** วิดีโอ: ลิงก์เปิดใน Google Drive */
  viewUrl: string | null
  /** วิดีโอ: วันที่ระบบจะลบ */
  expiresAt: string | null
}

export type RepairDetail = {
  job: RepairJob
  media: RepairMedia[]
  can: { edit: boolean; delete: boolean; submit: boolean }
  driveReady: boolean
  videoRetentionDays: number
}

export type RepairInput = {
  ticketNo: string
  repairDate: string
  lat: number | null
  lng: number | null
  note: string
}

export type RepairFilters = {
  q?: string
  status?: RepairStatus | ''
  company?: string
  from?: string
  to?: string
  mine?: boolean
  offset?: number
  limit?: number
}

/** ลิงก์รูปจาก path ที่ BE ส่งมา — BE ไม่รู้โดเมนตัวเองหลัง proxy ของ Render จึงต่อฝั่งนี้ */
export function mediaUrl(src: string | null): string | null {
  return src ? `${apiBaseUrl}${src}` : null
}

export async function getRepairMeta(): Promise<RepairMeta> {
  return (await api.get<RepairMeta>('/repairs/meta')).data
}

export async function listRepairs(f: RepairFilters): Promise<{ jobs: RepairRow[]; total: number; scopeAll: boolean }> {
  const params: Record<string, string | number> = {}
  if (f.q?.trim()) params.q = f.q.trim()
  if (f.status) params.status = f.status
  if (f.company) params.company = f.company
  if (f.from) params.from = f.from
  if (f.to) params.to = f.to
  if (f.mine) params.mine = 1
  if (f.limit) params.limit = f.limit
  if (f.offset) params.offset = f.offset
  return (await api.get('/repairs', { params })).data
}

function toBody(input: RepairInput) {
  return {
    ticketNo: input.ticketNo,
    repairDate: input.repairDate,
    lat: input.lat,
    lng: input.lng,
    note: input.note.trim() || null,
  }
}

export async function createRepair(input: RepairInput): Promise<RepairJob> {
  return (await api.post<{ job: RepairJob }>('/repairs', toBody(input))).data.job
}

export async function getRepair(id: string): Promise<RepairDetail> {
  return (await api.get<RepairDetail>(`/repairs/${id}`)).data
}

export async function updateRepair(id: string, input: RepairInput): Promise<RepairJob> {
  return (await api.patch<{ job: RepairJob }>(`/repairs/${id}`, toBody(input))).data.job
}

export async function deleteRepair(id: string): Promise<void> {
  await api.delete(`/repairs/${id}`)
}

export async function submitRepair(id: string): Promise<RepairJob> {
  return (await api.post<{ job: RepairJob }>(`/repairs/${id}/submit`)).data.job
}

export type MediaStartInput = {
  id?: string
  kind: RepairMediaKind
  mimeType: string
  sizeBytes: number
  fileName?: string | null
  takenAt?: string | null
  lat?: number | null
  lng?: number | null
  width?: number | null
  height?: number | null
  durationSec?: number | null
}

/** ขอช่องอัปโหลด — uploadUrl = null แปลว่าไฟล์นี้ขึ้นครบไปแล้ว (ส่งซ้ำด้วย id เดิม) */
export async function startMediaUpload(jobId: string, input: MediaStartInput): Promise<{ media: RepairMedia; uploadUrl: string | null }> {
  return (await api.post(`/repairs/${jobId}/media`, input)).data
}

export async function completeMedia(jobId: string, mediaId: string, driveFileId?: string | null): Promise<RepairMedia> {
  return (await api.post<{ media: RepairMedia }>(`/repairs/${jobId}/media/${mediaId}/complete`, { driveFileId: driveFileId ?? null })).data.media
}

export async function deleteMedia(jobId: string, mediaId: string): Promise<void> {
  await api.delete(`/repairs/${jobId}/media/${mediaId}`)
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

/** วินาที → "4:05" / "1:02:30" */
export function formatClip(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return ''
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`
}
