import { api } from '../lib/api'
import type { NodeLevel } from '../lib/rings'
import type { TopologyGraphData } from '../lib/topo-graph'

/**
 * วงสื่อสัญญาณ (ring / chain / กลุ่มรากไม้)
 *
 * ข้อมูลหลักมาจาก Topology SVG · การแก้ด้วยมือ (dev/admin) อยู่ท้ายไฟล์
 * และบันทึกประวัติทุกครั้ง
 *
 * ไม่แคชผลไว้ ต่างจาก loadMapSites — วงมี 1,123 วง แต่การเปิดดูเป็นการเปิดทีละวง
 * ไม่ใช่การกางทั้งภาคพร้อมกัน แคชแล้วได้ความเสี่ยงเรื่องข้อมูลเก่ามากกว่าความเร็ว
 */

/** สมาชิกหนึ่งตัวในวง — หนึ่งแถว = อุปกรณ์ CPE หนึ่งตัว (1 สถานีมีได้หลายตัว) */
export type RingMember = {
  ringId: string
  memberId: string
  /** null = ไฟล์ต้นทางไม่ได้ให้ลำดับมา · ค่าซ้ำกันได้จริง (72 วง) */
  hopNo: number | null
  role: string | null
  /** manual = คนแก้ไว้เอง importer จะไม่เขียนทับ */
  roleSource: string
  cpeId: string
  cpeName: string
  neType: string | null
  mgmtIp: string | null
  cpeStatus: string
  siteId: string
  siteCode: string
  siteName: string | null
  siteGrade: string | null
  siteStatus: string
  provinceName: string | null
  lat: number | null
  lng: number | null
  /** รหัสโหนดสื่อสัญญาณที่วิ่งขึ้นไปหา — มีเฉพาะหัว/ปลายวง */
  uplinkA: string | null
  uplinkB: string | null
}

/**
 * ต้นทางของวง — สองชั้นที่ตอบคำถามคนละแบบ
 *   headNode   โหนดสื่อสัญญาณต้นทาง (DN/PN) — ล้มแล้ววงตายทั้งวง
 *   headSite   สถานีหัววง — จุดที่ทีมหน้างานเข้าไปไล่ก่อน
 *   tail*      ทางออกที่สองของวงปิด (วงเปิดจะเป็น null)
 * ทุกช่องเป็น null ได้ เพราะ 156 วงไม่มี head เลย (ไฟล์ไม่ได้ให้ uplink มา)
 */
export type RingSource = {
  headSiteId: string | null
  headSiteCode: string | null
  headCpeName: string | null
  headNode: string | null
  tailSiteId: string | null
  tailSiteCode: string | null
  tailNode: string | null
}

/** คำเตือนคุณภาพข้อมูลของวงนั้น — บอกตรง ๆ ดีกว่าให้หน้าจอเดาแทนไฟล์ */
export type RingWarnings = {
  noHead: boolean
  dupHop: boolean
}

/** หนึ่งแถวในรายการวง */
export type RingHeader = {
  id: string
  ringCode: string
  topoType: string | null
  isActive: boolean
  hopCount: number
  provinceId: number | null
  provinceName: string | null
  parentRingId: string | null
  parentRingCode: string | null
  memberCount: number
  /** น้อยกว่า memberCount ได้ ถ้าสถานีเดียวมี CPE หลายตัวในวงเดียวกัน */
  siteCount: number
  childCount: number
  /** จุดขึ้นโหนดชั้นบนจาก Topology — BE ตัวเก่าไม่ส่งมา */
  uplinkCount?: number
  headSiteId: string | null
  headSiteCode: string | null
  headCpeName: string | null
  sourceNode: string | null
}

/**
 * สถานีที่ค้น (?site=) เป็นอะไรในวงนี้ — มีเฉพาะตอนค้นด้วยรหัสสถานี
 * members = สถานีเป็นสมาชิกวง · nodes = สถานีเป็นที่ตั้งโหนดต้นทาง/ปลายทางของวง (เช่น DN-CMI1682-1)
 */
export type RingSiteMatch = {
  members: { siteCode: string; cpeName: string; hopNo: number | null; role: string | null }[]
  nodes: { nodeCode: string; siteCode: string; kind: 'rn' | 'pn' | 'dn' | 'other' }[]
}

export type RingPage = {
  rings: (RingHeader & { siteMatch?: RingSiteMatch })[]
  total: number
  limit: number
  offset: number
}

export type RingSummary = {
  total: number
  withoutHead: number
  children: number
  byTopo: { topoType: string | null; n: number }[]
  sitesWithRing: number
  /** สถานีที่ไม่มี CPE ในไฟล์ ring เลย — อธิบายว่าทำไมเปิดสถานีแล้วมักไม่เห็นวง */
  sitesWithoutRing: number
}

/**
 * uplink หนึ่งแถว = โหนดหนึ่งตัวที่ต่อกับสถานีสมาชิกหนึ่งแห่ง
 * lat/lng คือพิกัดของสถานีที่แยกจากชื่อโหนด ไม่ใช่พิกัดของตัวโหนด (ทะเบียนโหนดไม่มีพิกัด)
 */
export type RingUplink = {
  nodeCode: string
  kind: NodeLevel
  /** DN · DN1 · PN ตามที่ไฟล์เขียน · null = ชื่อไม่ได้บอกระดับ */
  prefix: string | null
  side: 'A' | 'B'
  siteCode: string | null
  /** null = รหัสที่แยกได้ไม่มีในทะเบียนสถานี */
  siteId: string | null
  lat: number | null
  lng: number | null
  /** BE ตัวเก่าไม่ส่งมา — แผนภาพถอยไปจับด้วย toSiteId */
  toCpeId?: string
  toSiteId: string
  toSiteCode: string
  toHopNo: number | null
  toLat: number | null
  toLng: number | null
}

/** RN/PN ของทั้งวงจากคอลัมน์ในไฟล์ — ไฟล์ไม่ได้บอกว่าต่อกับสมาชิกตัวไหน จึงไม่มีปลายทาง */
export type RingTopNode = {
  level: 'rn' | 'pn'
  nodeCode: string
  /** null = ค่าในไฟล์ไม่ใช่รหัสสถานีเต็ม เช่น MHS */
  siteCode: string | null
  siteId: string | null
  lat: number | null
  lng: number | null
}

/** เส้นเชื่อมจริงระหว่าง CPE สองตัวจาก Topology SVG */
export type RingLink = {
  aCpeId: string
  bCpeId: string
}

/**
 * ข้อมูลประกอบกล่องสถานีในแผนภาพวง คีย์ด้วย siteId (สมาชิก + สถานีของโหนดต้นทาง/ปลายทาง)
 * batteries = แบตที่ใช้งานอยู่ (active) แยกตามขนาด · level null = ไม่มีโหนดชั้นบน (NODEB)
 */
export type RingStation = {
  oltCodes: string[]
  batteries: { ah: number | null; qty: number }[]
  level: 'rn' | 'pn' | 'dn' | null
}

export type RingChild = {
  id: string
  ringCode: string
  topoType: string | null
  memberCount: number
  anchorSiteCode: string | null
}

export type RingDetail = RingHeader & {
  remark: string | null
  pnNode: string | null
  pnNodeType: string | null
  rnNode: string | null
  rnNodeType: string | null
  parentTopoType: string | null
  /** จุดที่วงนี้เกาะวงแม่ — อุปกรณ์ตัวนี้อยู่บนวงแม่ ไม่ใช่ในวงนี้ */
  anchorCpeName: string | null
  anchorSiteId: string | null
  anchorSiteCode: string | null
  source: RingSource
  warnings: RingWarnings
}

/** วงหนึ่งวงพร้อมสมาชิก — รูปแบบที่การ์ดในหน้าสถานีใช้ */
export type RingWithMembers = RingHeader & {
  source: RingSource
  warnings: RingWarnings
  members: RingMember[]
}

export type RingListParams = {
  /** แบบเดิม: รหัสวง หรือรหัสสถานีที่เป็นสมาชิก — หน้าเว็บตอนนี้ใช้ site/ring แทน */
  q?: string
  /** รหัสสถานี (มีคำนี้อยู่) — รวมวงที่สถานีเป็นโหนดต้นทาง/ปลายทาง */
  site?: string
  /** รหัสวง (มีคำนี้อยู่) */
  ring?: string
  province?: number
  topo?: string
  /** '1' = เอาเฉพาะวงที่ไฟล์ไม่ได้บอกต้นทาง (รายการงานค้าง) */
  noHead?: '1'
  limit?: number
  offset?: number
}

export async function listRings(params: RingListParams = {}): Promise<RingPage> {
  const res = await api.get<RingPage>('/rings', { params })
  return res.data
}

export async function getRingSummary(): Promise<RingSummary> {
  const res = await api.get<RingSummary>('/rings/summary')
  return res.data
}

export async function getRing(id: string): Promise<{
  ring: RingDetail
  members: RingMember[]
  children: RingChild[]
  /** BE ตัวเก่าไม่ส่งมา — หน้าจอต้องถอยเป็นอาเรย์ว่างเอง */
  links?: RingLink[]
  uplinks?: RingUplink[]
  ringNodes?: RingTopNode[]
  stations?: Record<string, RingStation>
}> {
  const res = await api.get<{
    ring: RingDetail
    members: RingMember[]
    children: RingChild[]
    links?: RingLink[]
    uplinks?: RingUplink[]
    ringNodes?: RingTopNode[]
    stations?: Record<string, RingStation>
  }>(`/rings/${id}`)
  return res.data
}

/** ข้อมูลแผนที่รวมทั้งภาค — tuple อ้างกันด้วยเลขลำดับเพื่อลดขนาด payload */
export type RingMapData = {
  /** [id, รหัส, ชนิด, จังหวัด] */
  rings: [string, string, string | null, number | null][]
  /** [siteId, รหัส, lat, lng, ลำดับวง[], จำนวน CPE] */
  stations: [string, string, number, number, number[], number][]
  /** [สถานี A, สถานี B, ลำดับวง] */
  links: [number, number, number][]
  /** [รหัสสถานี, ระดับสูงสุด, lat, lng, ชื่อโหนด[]] */
  nodes: [string, NodeLevel, number, number, string[]][]
  /** [ลำดับโหนด, ลำดับสถานี, ลำดับวง] */
  uplinks: [number, number, number][]
  /** จำนวนที่วาดไม่ได้เพราะไม่มีพิกัด */
  hidden: { stations: number; links: number; uplinks: number }
}

export async function getRingMap(): Promise<RingMapData> {
  const res = await api.get<RingMapData>('/rings/map')
  return res.data
}

/**
 * โครงข่าย Topology ทั้งภาคเป็นกราฟ (ไม่ใช้พิกัด) สำหรับหน้า /rings/graph
 * ราว 5,500 จุด 6,400 เส้น · 340 KB หลังบีบอัด — โหลดครั้งเดียวต่อการเปิดหน้า
 */
export async function getTopologyGraph(): Promise<TopologyGraphData> {
  const res = await api.get<TopologyGraphData>('/rings/graph')
  return res.data
}

/**
 * วงทั้งหมดของสถานีหนึ่ง พร้อมสมาชิกครบทุกวงในคำขอเดียว
 *
 * คืนเป็นอาเรย์เสมอ — 202 สถานีอยู่มากกว่าหนึ่งวง ถ้าหน้าจอสมมุติว่ามีวงเดียว
 * จะโชว์ไม่ครบแบบเงียบ ๆ ซึ่งแย่กว่าไม่โชว์เลย
 */
export async function getSiteRings(siteId: string): Promise<RingWithMembers[]> {
  const res = await api.get<{ rings: RingWithMembers[] }>(`/rings/by-site/${siteId}`)
  return res.data.rings
}

// ─────────────────────────────────────────────────────────────────────────────
// แก้ Topology ด้วยมือ (dev/admin) — BE routes/topology-edits.ts
// ทุกคำสั่งต้องมีเหตุผล · BE บันทึกประวัติใน transaction เดียวกับการแก้
// ─────────────────────────────────────────────────────────────────────────────

export type TopologyEditAction =
  | 'add_link' | 'remove_link' | 'rename_ring' | 'add_cpe' | 'add_node' | 'deactivate_cpe' | 'deactivate_node'

export type TopologyEdit = {
  id: number
  action: TopologyEditAction
  ringId: string | null
  /** รหัสวงปัจจุบัน (ไม่ใช่ตอนแก้) — null ถ้าวงถูกลบ */
  ringCode: string | null
  deviceId: string | null
  cpeName: string | null
  nodeId: number | null
  nodeCode: string | null
  oldValue: string | null
  newValue: string | null
  reason: string
  createdAt: string
  createdBy: string | null
  revertedAt: string | null
  revertedBy: string | null
  supersededAt: string | null
}

export type ManualCpe = {
  id: string
  cpeName: string
  siteId: string
  siteCode: string
  mgmtIp: string | null
  neType: string | null
  status: string
  createdAt: string
  linkCount: number
  ringCount: number
}

export type ManualNode = {
  id: number
  nodeCode: string
  nodeType: string | null
  siteId: string | null
  siteCode: string | null
  isActive: boolean
  linkCount: number
  useCount: number
}

export async function listTopologyEdits(params: {
  ringId?: string; deviceId?: string; nodeId?: number; limit?: number
} = {}): Promise<TopologyEdit[]> {
  const res = await api.get<{ edits: TopologyEdit[] }>('/rings/topology/edits', { params })
  return res.data.edits
}

export async function listManualTopology(): Promise<{ cpes: ManualCpe[]; nodes: ManualNode[] }> {
  const res = await api.get<{ cpes: ManualCpe[]; nodes: ManualNode[] }>('/rings/topology/manual')
  return res.data
}

export async function addTopologyCpe(body: {
  cpeName: string; siteId: string; mgmtIp?: string; neType?: string; reason: string
}) {
  const res = await api.post<{ cpe: { id: string; cpeName: string; siteId: string; siteCode: string } }>(
    '/rings/topology/cpes', body)
  return res.data.cpe
}

export async function addTopologyNode(body: {
  nodeCode: string; level: 'rn' | 'pn' | 'dn'; siteId: string; reason: string
}) {
  const res = await api.post<{ node: { id: number; nodeCode: string; siteId: string; siteCode: string } }>(
    '/rings/topology/nodes', body)
  return res.data.node
}

export async function deactivateTopologyCpe(id: string, reason: string) {
  await api.post(`/rings/topology/cpes/${id}/deactivate`, { reason })
}

export async function deactivateTopologyNode(id: number, reason: string) {
  await api.post(`/rings/topology/nodes/${id}/deactivate`, { reason })
}

export async function renameRing(id: string, ringCode: string, reason: string) {
  const res = await api.patch<{ ring: { id: string; ringCode: string; oldRingCode: string } }>(
    `/rings/topology/rings/${id}`, { ringCode, reason })
  return res.data.ring
}

// ─────────────────────────────────────────────────────────────────────────────
// แก้เส้นด้วยมือ (เฟส 2 · หน้า /rings/manage) — BE routes/topology-links.ts
// บันทึกเป็นชุด: ดูผลก่อน → บันทึกทั้งชุดใน transaction เดียว → ยกเลิกได้ทั้งชุด
// วงคำนวณใหม่ทันทีด้วยกติกาเดียวกับตอนนำเข้า SVG
// ─────────────────────────────────────────────────────────────────────────────

export type LinkEnd = { kind: 'cpe'; id: string } | { kind: 'node'; id: number }
export type LinkOp = { action: 'add_link' | 'remove_link'; a: LinkEnd; b: LinkEnd }

/** ปลายอีกด้านของเส้น — other = อุปกรณ์ที่ไม่มีตาราง (AG/Clock) แก้จากหน้านี้ไม่ได้ */
export type SiteLinkOther =
  | { kind: 'cpe'; id: string; name: string; siteId: string | null; siteCode: string | null; ringId: string | null; ringCode: string | null }
  | { kind: 'node'; id: number; name: string; level: string; siteCode: string | null }
  | { kind: 'other'; name: string }

export type SiteLink = {
  linkId: number | null
  editId: number | null
  /** ต่อด้วยมือ (ไม่ได้มาจาก SVG) */
  manual: boolean
  other: SiteLinkOther
}

export type SiteLinkCpe = {
  id: string
  cpeName: string
  status: string
  ring: { id: string; code: string; topoType: string | null } | null
  links: SiteLink[]
}

export type SiteLinks = {
  site: { id: string; siteCode: string; provinceName: string | null }
  cpes: SiteLinkCpe[]
}

export type LinkTargetCpe = {
  id: string; cpeName: string; siteId: string; siteCode: string; ringId: string | null; ringCode: string | null
}
export type LinkTargetNode = { id: number; nodeCode: string; level: string; siteCode: string | null }

export type LinkPreviewMember = {
  deviceId: string; cpeName: string; siteId: string | null; siteCode: string | null; hopNo: number | null; role: string | null
}
export type LinkPreviewRing = {
  /** null = วงใหม่ที่ยังไม่มีในฐาน */
  id: string | null
  code: string
  status: 'changed' | 'new' | 'reopened' | 'closed'
  topoType: string | null
  previousTopoType: string | null
  hasUplink: boolean
  notes: string[]
  before: LinkPreviewMember[]
  after: LinkPreviewMember[]
}
export type LinkPreview = {
  ops: { action: LinkOp['action']; a: LinkEnd & { name: string; siteCode: string | null }; b: LinkEnd & { name: string; siteCode: string | null } }[]
  rings: LinkPreviewRing[]
  /** วงที่ถูกคิดใหม่แต่ผลเหมือนเดิม */
  unchanged: number
  affectedDevices: number
  warnings: string[]
}

export type LinkBatch = {
  batchId: string
  createdAt: string
  createdBy: string | null
  reason: string
  revertedAt: string | null
  revertedBy: string | null
  canRevert: boolean
  /** ชุดที่ใหม่กว่าซึ่งแก้คู่เดียวกัน — ต้องยกเลิกก่อน */
  blockedBy: string[]
  items: { id: number; action: LinkOp['action']; aName: string | null; bName: string | null; aSite: string | null; bSite: string | null }[]
}

export async function getSiteLinks(siteId: string): Promise<SiteLinks> {
  const res = await api.get<SiteLinks>('/rings/topology/site-links', { params: { siteId } })
  return res.data
}

export async function searchLinkTargets(q: string): Promise<{ cpes: LinkTargetCpe[]; nodes: LinkTargetNode[] }> {
  const res = await api.get<{ cpes: LinkTargetCpe[]; nodes: LinkTargetNode[] }>('/rings/topology/targets', { params: { q } })
  return res.data
}

/** ไม่เขียนฐาน — รายการผิด (เส้นไม่มี/มีอยู่แล้ว) ได้ 400 พร้อม errors[{ index, message }] */
export async function previewLinkEdits(ops: LinkOp[]): Promise<LinkPreview> {
  const res = await api.post<LinkPreview>('/rings/topology/links/preview', { ops })
  return res.data
}

export async function saveLinkEdits(ops: LinkOp[], reason: string): Promise<LinkPreview & { batchId: string }> {
  const res = await api.post<LinkPreview & { batchId: string }>('/rings/topology/links', { ops, reason })
  return res.data
}

export async function listLinkBatches(params: { siteId?: string; limit?: number } = {}): Promise<LinkBatch[]> {
  const res = await api.get<{ batches: LinkBatch[] }>('/rings/topology/link-batches', { params })
  return res.data.batches
}

export async function revertLinkBatch(batchId: string): Promise<LinkPreview> {
  const res = await api.post<LinkPreview>(`/rings/topology/link-batches/${batchId}/revert`)
  return res.data
}
