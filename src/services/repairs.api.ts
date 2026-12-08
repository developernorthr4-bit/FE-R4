import { api, apiBaseUrl } from '../lib/api'

/**
 * บันทึกงาน Before / After (Track#B) — หลักฐานการเข้าทำงาน 1 ครั้ง (BE src/routes/repairs.ts)
 *
 * ไฟล์ไม่ผ่าน BE: startMediaUpload() ได้ช่องอัปโหลดของ Google → lib/drive-upload.ts ส่งไฟล์ตรง
 * → completeMedia() ให้ BE ตรวจกับ Drive · ใครเห็นรายการไหน BE ตัดสินตามบริษัท (มองไม่เห็น = 404)
 * วิดีโอยาววางเป็นลิงก์ Google Drive/Photos/YouTube แทนได้ (addVideoLink)
 */
export type RepairStatus = 'draft' | 'pending' | 'complete'
export type RepairMediaKind = 'before' | 'after' | 'video'
export type RepairMediaStatus = 'pending' | 'ready' | 'expired'
export type VideoPhase = 'before' | 'during' | 'after'
export type RefKind = 'ticket' | 'pw'

export const REPAIR_STATUS_LABEL: Record<RepairStatus, string> = { draft: 'ร่าง', pending: 'Pending', complete: 'ครบแล้ว' }
export const REPAIR_STATUS_BADGE: Record<RepairStatus, string> = { draft: 'badge-ghost', pending: 'badge-warning', complete: 'badge-success' }
export const REPAIR_STATUS_HINT: Record<RepairStatus, string> = {
  draft: 'ยังไม่ได้กดส่ง',
  pending: 'ส่งแล้ว แต่หลักฐานยังไม่ครบ — เพิ่มครบแล้วระบบเปลี่ยนเป็น "ครบแล้ว" เอง',
  complete: 'ส่งแล้วและหลักฐานครบ',
}
export const MEDIA_KIND_LABEL: Record<RepairMediaKind, string> = {
  before: 'รูปก่อนทำ (Before)', after: 'รูปหลังทำ (After)', video: 'วิดีโอ',
}
export const VIDEO_PHASES: readonly VideoPhase[] = ['before', 'during', 'after']
export const VIDEO_PHASE_LABEL: Record<VideoPhase, string> = { before: 'วิดีโอก่อนทำ', during: 'วิดีโอระหว่างทำ', after: 'วิดีโอหลังทำ' }

export const REF_KIND_LABEL: Record<RefKind, string> = { ticket: 'Ticket (TT / INC)', pw: 'Plan Work (PW)' }
/** ป้ายช่องเลขอ้างอิงตามชนิด */
export const REF_FIELD: Record<RefKind, { label: string; placeholder: string; short: string }> = {
  ticket: { label: 'เลข Ticket', placeholder: 'เช่น INC000101106259 หรือ TT…', short: 'Ticket' },
  pw: { label: 'เลข Plan Work (PW)', placeholder: 'เช่น CR202610103790 หรือ CRQ000006456357', short: 'PW' },
}

/** สำเนากติกาของ BE (routes/repairs.ts TICKET_RE / PW_RE) — ตรวจก่อนส่งให้รู้ทันที BE ตรวจซ้ำเสมอ */
export function normRef(v: string): string {
  return v.trim().toUpperCase().replace(/\s+/g, '')
}
export function refError(kind: RefKind, v: string): string | null {
  if (kind === 'pw') {
    if (!v) return 'กรุณากรอกเลข Plan Work (PW)'
    return /^CRQ?\d{12}$/.test(v) ? null : 'เลข PW ต้องเป็น CR หรือ CRQ ตามด้วยตัวเลข 12 หลัก เช่น CR202610103790 · CRQ000006456357'
  }
  if (!v) return 'กรุณากรอกเลข Ticket'
  return /^(?:TT|INC)[A-Z0-9._-]{3,29}$/.test(v) ? null : 'เลข Ticket ต้องขึ้นต้นด้วย TT หรือ INC (ใช้ได้ A–Z 0–9 . _ - ยาวไม่เกิน 32 ตัว)'
}

/** กรอบประเทศไทยคร่าว ๆ — สำเนาของ BE (TH_BOUNDS) */
const TH = { latMin: 5.5, latMax: 20.5, lngMin: 97.3, lngMax: 105.7 }

/**
 * อ่านพิกัดที่พิมพ์/วาง → { lat, lng } · ว่าง = null · อ่านไม่ออก/นอกประเทศไทย = ข้อความผิดพลาด
 * รับ "18.7883, 98.9853" · "18.7883 98.9853" · ลิงก์ Google Maps ที่มี @lat,lng หรือ ?q=lat,lng
 */
export function parseLatLng(text: string): { lat: number; lng: number } | null | string {
  const t = text.trim()
  if (!t) return null
  const num = String.raw`(-?\d{1,3}(?:\.\d+)?)`
  const m = t.match(new RegExp(String.raw`@${num},${num}`))
    ?? t.match(new RegExp(String.raw`[?&](?:q|query|ll|destination)=${num}(?:,|%2C)\s*${num}`, 'i'))
    ?? t.match(new RegExp(String.raw`^${num}\s*[,\s]\s*${num}$`))
  if (!m) return 'อ่านพิกัดไม่ออก — ใส่แบบ 18.788300, 98.985300 (ละติจูด, ลองจิจูด)'
  const lat = Number(m[1])
  const lng = Number(m[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'อ่านพิกัดไม่ออก'
  if (lat < TH.latMin || lat > TH.latMax || lng < TH.lngMin || lng > TH.lngMax) {
    return 'พิกัดอยู่นอกประเทศไทย — ตรวจว่าใส่ละติจูด (5–20) ก่อนลองจิจูด (97–106)'
  }
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
}

export function formatLatLng(lat: number | null, lng: number | null): string {
  return lat === null || lng === null ? '' : `${lat.toFixed(6)}, ${lng.toFixed(6)}`
}

/** ลิงก์วิดีโอที่ BE รับ — ตรวจคร่าว ๆ ฝั่งนี้ BE ตรวจจริง */
const LINK_HOSTS = new Set([
  'drive.google.com', 'docs.google.com', 'photos.google.com', 'photos.app.goo.gl',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
])
export function linkError(v: string): string | null {
  const t = v.trim()
  if (!t) return 'กรุณาวางลิงก์วิดีโอ'
  let u: URL
  try { u = new URL(t) } catch { return 'ลิงก์ไม่ถูกต้อง — คัดลอกจากปุ่ม "แชร์" / "คัดลอกลิงก์" มาวาง' }
  if (u.protocol !== 'https:') return 'ลิงก์ต้องขึ้นต้นด้วย https://'
  return LINK_HOSTS.has(u.hostname.toLowerCase()) ? null : 'รับเฉพาะลิงก์ Google Drive, Google Photos หรือ YouTube'
}

export type RepairJobType = {
  id: number
  name: string
  refKind: RefKind
  sortOrder: number
  isActive: boolean
  /** มีเฉพาะจาก GET /repairs/types */
  jobCount?: number
}

export type RepairScope = 'all' | 'company' | 'own'

export type RepairMeta = {
  driveReady: boolean
  photoMin: number
  photoMax: number
  videoRetentionDays: number
  /** เห็นทุกบริษัท (dev / บริษัทผู้คุมงาน) — โชว์ตัวกรองบริษัท */
  scopeAll: boolean
  /** ระดับการเห็น (BE รุ่นก่อน 2026-12-03 ไม่ส่ง) — all ทุกงาน · company admin เห็นทั้งบริษัท · own เฉพาะงานที่ตัวเองลง */
  scope?: RepairScope
  /** รหัสบริษัทของผู้ใช้ — ไม่มีบริษัท = null */
  scopeCompany?: string | null
  companies: { id: number; code: string }[]
  /** ทุกประเภทรวมที่ปิดใช้งาน — ฟอร์มสร้างใหม่เลือกได้เฉพาะ isActive */
  types: RepairJobType[]
  canManageTypes: boolean
}

export type Completeness = {
  before: number
  after: number
  videos: Record<VideoPhase, number>
  missing: string[]
  complete: boolean
}

/**
 * สำเนาของ completeness() ใน BE — ใช้แสดงสิ่งที่ขาดสด ๆ ระหว่างอัปโหลด
 * สถานะจริงของรายการยังมาจาก BE เสมอ (jobStatus ในคำตอบของ complete/ลิงก์/ลบ)
 */
export function completenessOf(media: RepairMedia[], photoMin: number): Completeness {
  const photos = (k: 'before' | 'after') => media.filter((m) => m.kind === k && m.status === 'ready').length
  const before = photos('before')
  const after = photos('after')
  const videos = Object.fromEntries(VIDEO_PHASES.map((p) => [
    p, media.filter((m) => m.kind === 'video' && m.phase === p && m.status !== 'pending').length,
  ])) as Record<VideoPhase, number>
  const missing: string[] = []
  if (before < photoMin) missing.push(`รูปก่อนทำ ${before}/${photoMin}`)
  if (after < photoMin) missing.push(`รูปหลังทำ ${after}/${photoMin}`)
  for (const p of VIDEO_PHASES) if (!videos[p]) missing.push(VIDEO_PHASE_LABEL[p])
  return { before, after, videos, missing, complete: missing.length === 0 }
}

export type RepairRow = {
  id: string
  jobNo: string
  jobTypeId: number
  jobTypeName: string
  refKind: RefKind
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
  /** ช่วงวิดีโอที่มีแล้ว 0–3 */
  videoPhases: number
  submittedAt: string | null
  updatedAt: string
}

export type RepairJob = {
  id: string
  jobNo: string
  jobTypeId: number
  jobTypeName: string
  refKind: RefKind
  /** เลขอ้างอิง — Ticket หรือ PW ตามประเภทงาน (ชื่อช่องคงเดิมจากตอนมีแต่ Ticket) */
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
  /** วิดีโอเท่านั้น */
  phase: VideoPhase | null
  status: RepairMediaStatus
  fileName: string | null
  /** ลิงก์ไม่มีชนิดไฟล์/ขนาด */
  mimeType: string | null
  sizeBytes: number | null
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
  /** วิดีโอแบบลิงก์ที่ช่างวางเอง */
  linkUrl: string | null
  /** วิดีโอ: ลิงก์เปิดใน Google Drive หรือลิงก์ที่วางไว้ */
  viewUrl: string | null
  /** วิดีโอไฟล์: วันที่ระบบจะลบ */
  expiresAt: string | null
}

export type RepairDetail = {
  job: RepairJob
  media: RepairMedia[]
  completeness: Completeness
  /** edit = แก้ข้อมูลหลัก/ลบไฟล์ · add = เพิ่มไฟล์/ลิงก์ (เจ้าของเพิ่มได้เสมอแม้ครบแล้ว) */
  can: { edit: boolean; delete: boolean; add: boolean; submit: boolean }
  driveReady: boolean
  videoRetentionDays: number
}

export type RepairInput = {
  jobTypeId: number | null
  ticketNo: string
  repairDate: string
  lat: number | null
  lng: number | null
  note: string
}

export type RepairFilters = {
  q?: string
  status?: RepairStatus | ''
  type?: string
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
  if (f.type) params.type = f.type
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
    jobTypeId: input.jobTypeId,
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

export async function submitRepair(id: string): Promise<{ job: RepairJob; completeness: Completeness }> {
  return (await api.post<{ job: RepairJob; completeness: Completeness }>(`/repairs/${id}/submit`)).data
}

export type PlanworkHint = { refNo: string; subject: string | null; itsmStatus: string | null; startAt: string | null; endAt: string | null }

/**
 * เลข PW นี้อยู่ในแผนงานที่นำเข้าไว้ไหม (BE GET /repairs/pw/:no) — คำใบ้ใต้ช่องเลข กันพิมพ์ผิด ไม่บังคับ
 * BE ตัวก่อนหน้ายังไม่มี route นี้ (404) → ถือว่าไม่รู้ (undefined) ไม่ใช่ "ไม่พบ"
 */
export async function lookupPlanworkRef(no: string): Promise<PlanworkHint | null | undefined> {
  try {
    return (await api.get<{ plan: PlanworkHint | null }>(`/repairs/pw/${encodeURIComponent(no)}`)).data.plan
  } catch {
    return undefined
  }
}

export async function listRepairTypes(): Promise<RepairJobType[]> {
  return (await api.get<{ types: RepairJobType[] }>('/repairs/types')).data.types
}

export async function createRepairType(input: { name: string; refKind: RefKind; sortOrder: number }): Promise<RepairJobType> {
  return (await api.post<{ type: RepairJobType }>('/repairs/types', input)).data.type
}

export async function updateRepairType(id: number, patch: Partial<Pick<RepairJobType, 'name' | 'refKind' | 'sortOrder' | 'isActive'>>): Promise<RepairJobType> {
  return (await api.patch<{ type: RepairJobType }>(`/repairs/types/${id}`, patch)).data.type
}

export type MediaStartInput = {
  id?: string
  kind: RepairMediaKind
  /** วิดีโอต้องมี */
  phase?: VideoPhase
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

/** jobStatus = สถานะรายการหลังไฟล์นี้ขึ้น (pending ↔ complete ระบบคิดใหม่เอง) */
export async function completeMedia(jobId: string, mediaId: string, driveFileId?: string | null): Promise<{ media: RepairMedia; jobStatus: RepairStatus }> {
  return (await api.post(`/repairs/${jobId}/media/${mediaId}/complete`, { driveFileId: driveFileId ?? null })).data
}

export async function addVideoLink(
  jobId: string, input: { id?: string; phase: VideoPhase; url: string; title?: string | null },
): Promise<{ media: RepairMedia; jobStatus: RepairStatus }> {
  return (await api.post(`/repairs/${jobId}/links`, input)).data
}

/** BE ตัวก่อนหน้าตอบ 204 ไม่มี jobStatus → undefined */
export async function deleteMedia(jobId: string, mediaId: string): Promise<RepairStatus | undefined> {
  const data = (await api.delete<{ jobStatus?: RepairStatus } | ''>(`/repairs/${jobId}/media/${mediaId}`)).data
  return typeof data === 'object' && data ? data.jobStatus : undefined
}

/** ชื่อที่แสดงของลิงก์วิดีโอ — ชื่อที่ตั้งไว้ หรือชื่อโดเมน */
export function linkLabel(m: Pick<RepairMedia, 'fileName' | 'linkUrl'>): string {
  if (m.fileName) return m.fileName
  try {
    const h = new URL(m.linkUrl ?? '').hostname.replace(/^www\./, '')
    return h.includes('youtu') ? 'วิดีโอ YouTube' : h.includes('photos') ? 'วิดีโอ Google Photos' : 'วิดีโอ Google Drive'
  } catch {
    return 'ลิงก์วิดีโอ'
  }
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
