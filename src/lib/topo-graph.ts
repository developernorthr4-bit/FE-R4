/**
 * กราฟโครงข่าย Topology สำหรับหน้า "ผังโครงข่าย" (/rings/graph) — TS ล้วน ไม่แตะ DOM/Vue
 *
 * แยกออกมาเพื่อให้ทดสอบใน node ได้ และให้เฟส 2 (ต่อ/ตัดเส้นด้วยมือ) เรียกคำนวณใหม่ได้หลังแก้
 *
 * ชนิดจุด (มาจาก BE routes/topology-graph.ts)
 *   cpe   อุปกรณ์ CPE · up โหนดชั้นบน (RN/PN/DN/อื่น)
 *   ag    AG/AC — เป็นทางผ่านได้ (น่าน/ลำปางมี CPE ที่ขึ้นโหนดชั้นบนผ่าน AG)
 *   leaf  ปลายทางจริง เช่น ClockGPS — ไม่ใช่ทางผ่าน ไม่ไล่ต่อจากจุดนี้
 *
 * "ระดับชั้น" (rank) = ระยะตามเส้นจริงจากยอดของกลุ่ม + ชั้นของยอด (RN 0 · PN 1 · DN 2 · อื่น/ไม่มีทางขึ้น 3)
 *   ยอด = โหนด RN ในกลุ่ม · ไม่มี RN ใช้โหนดชั้นบนระดับสูงสุดในกลุ่ม · ไม่มีโหนดชั้นบนเลย = กลุ่มไม่มีทางขึ้น
 *   บวกชั้นของยอดเพื่อให้ PN ของกลุ่มที่ขึ้นไม่ถึง RN อยู่แถวเดียวกับ PN ที่อยู่ใต้ RN
 *
 * ทุกอย่างคิดจากเส้นใน SVG (+ การแก้ด้วยมือ) ไม่รู้ว่าตอนนี้สายจริงใช้ได้หรือสัญญาณวิ่งเส้นไหน
 */
import type { NodeLevel } from './rings'

export type GraphNodeKind = 'cpe' | 'up' | 'ag' | 'leaf'
export type LevelSource = 'name' | 'manual' | 'rn-site'

/** รูปแบบที่ BE ส่งมา (columnar อ้างกันด้วยเลขลำดับ) */
export type TopologyGraphData = {
  /** [id, รหัส, ชนิด, จังหวัด] */
  rings: [string, string, string | null, number | null][]
  /** [siteId (null = ไม่มีในทะเบียน), รหัส, จังหวัด] */
  sites: [string | null, string, number | null][]
  /** [ชนิด, ชื่อ, id อุปกรณ์/โหนด, ลำดับสถานี, ลำดับวง, จังหวัด, ระดับ, ที่มาของระดับ, เพิ่มด้วยมือ] */
  nodes: [GraphNodeKind, string, string | number | null, number, number, number | null, NodeLevel | null, LevelSource | null, 0 | 1][]
  /** [จุด A, จุด B, id (SVG = topology_links.id · แก้มือ = topology_edits.id), แก้มือ] */
  links: [number, number, number, 0 | 1][]
  /** เส้น SVG ที่ถูกตัดด้วยมือ [จุด A, จุด B, topology_links.id, topology_edits.id] */
  removed: [number, number, number, number][]
  /** สถานี RN ของวง (จากไฟล์ ring) */
  rnSites: string[]
}

export type GNode = {
  index: number
  kind: GraphNodeKind
  name: string
  /** uuid อุปกรณ์ (cpe) · id โหนด (up) · null (ag/leaf ไม่มีตาราง) */
  ref: string | number | null
  site: number
  ring: number
  /** จังหวัด — โหนดที่ไม่รู้จังหวัดใช้จังหวัดส่วนใหญ่ของจุดข้างเคียง */
  province: number | null
  level: NodeLevel | null
  levelSource: LevelSource | null
  manual: boolean
}

export type GEdge = { index: number; a: number; b: number; id: number; manual: boolean }

export type TopoGraph = {
  data: TopologyGraphData
  nodes: GNode[]
  edges: GEdge[]
  /** จุด i → ลำดับเส้นที่ต่ออยู่ */
  adj: number[][]
  /** ระยะจากยอดของกลุ่ม + ชั้นของยอด · -1 = ไม่อยู่ในกลุ่มใด (จุดไม่มีเส้น) */
  rank: number[]
  component: number[]
  components: ComponentInfo[]
  /** ยอดสำหรับคิด "ถ้าตัวนี้ล่ม" — RN หรือโหนดชั้นบนระดับสูงสุดของกลุ่มที่ไม่มี RN */
  roots: number[]
}

export type ComponentInfo = {
  index: number
  size: number
  /** มี RN ในกลุ่ม */
  hasRn: boolean
  /** มีโหนดชั้นบนในกลุ่ม — ไม่มี = กลุ่มไม่มีทางขึ้น */
  hasUp: boolean
  /** ยอดที่ใช้จัดชั้น */
  tops: number[]
}

const LEVEL_ORDER: Record<NodeLevel, number> = { rn: 0, pn: 1, dn: 2, other: 3 }
/** กลุ่มที่ไม่มีโหนดชั้นบน วางต่ำกว่า DN */
const NO_UPLINK_DEPTH = 3

export const isTransit = (n: GNode) => n.kind !== 'leaf'
export const otherEnd = (e: GEdge, i: number) => (e.a === i ? e.b : e.a)

export function siteCodeOf(g: TopoGraph, n: GNode): string | null {
  return n.site >= 0 ? g.data.sites[n.site]![1] : null
}

export function siteIdOf(g: TopoGraph, n: GNode): string | null {
  return n.site >= 0 ? g.data.sites[n.site]![0] : null
}

/** ป้ายสั้นบนผัง — CPE ใช้รหัสสถานี (ชื่อ CPE-xxx ยาวโดยไม่ได้อะไรเพิ่ม) */
/**
 * ชื่อโหนดชั้นบนในไฟล์ต่อท้ายชื่อเราเตอร์ (DN-CMI0034-1-CMICMI0201M · PN-SKT8528-1_SSRSTI2700M)
 * ป้ายบนผังตัดท่อนนั้นทิ้งให้สั้นพอจะอ่านได้ตอนซูมออก — ชื่อเต็มอยู่ในแผงรายละเอียดและค้นได้
 * ชื่อที่ไม่ตรงรูปนี้ (CMICMI5403M_CMI1000 · DN1-CMI0068) ใช้ตามเดิม
 */
const UP_SHORT = /^((?:PN|DN|GRP|GP|GM)\d?-[A-Z]{3}(?:[A-Z0-9]\d{3,}|\([A-Z0-9]+\))(?:-\d+)?)[-_].+$/

export function shortLabel(g: TopoGraph, n: GNode): string {
  if (n.kind === 'up') return UP_SHORT.exec(n.name)?.[1] ?? n.name
  if (n.kind !== 'cpe') return n.name
  const code = siteCodeOf(g, n)
  if (!code) return n.name
  const rest = n.name.replace(/^CPE-?/i, '')
  return rest === code ? code : rest
}

// ─────────────────────────────────────────────────────────────────────────────
// สร้างกราฟ
// ─────────────────────────────────────────────────────────────────────────────

export function buildGraph(data: TopologyGraphData): TopoGraph {
  const nodes: GNode[] = data.nodes.map((n, index) => ({
    index,
    kind: n[0],
    name: n[1],
    ref: n[2],
    site: n[3],
    ring: n[4],
    province: n[5],
    level: n[6],
    levelSource: n[7],
    manual: n[8] === 1,
  }))
  const edges: GEdge[] = []
  const adj: number[][] = nodes.map(() => [])
  for (const [a, b, id, manual] of data.links) {
    if (a === b || !nodes[a] || !nodes[b]) continue
    const index = edges.length
    edges.push({ index, a, b, id, manual: manual === 1 })
    adj[a]!.push(index)
    adj[b]!.push(index)
  }

  const g: TopoGraph = {
    data, nodes, edges, adj, rank: [], component: [], components: [], roots: [],
  }
  fillProvinces(g)
  computeComponents(g)
  return g
}

/** จังหวัดของจุดที่ BE ไม่รู้ (สถานีไม่อยู่ในทะเบียน) = จังหวัดส่วนใหญ่ของจุดข้างเคียง ไล่ 3 รอบผ่าน AG */
function fillProvinces(g: TopoGraph) {
  for (let round = 0; round < 3; round++) {
    let changed = false
    for (const n of g.nodes) {
      if (n.province !== null) continue
      const count = new Map<number, number>()
      for (const e of g.adj[n.index]!) {
        const p = g.nodes[otherEnd(g.edges[e]!, n.index)]!.province
        if (p !== null) count.set(p, (count.get(p) ?? 0) + 1)
      }
      let best: number | null = null
      let bestCount = 0
      for (const [p, c] of count) {
        if (c > bestCount || (c === bestCount && best !== null && p < best)) {
          best = p
          bestCount = c
        }
      }
      if (best !== null) {
        n.province = best
        changed = true
      }
    }
    if (!changed) break
  }
}

type BfsOptions = {
  /** จุดที่ห้ามผ่าน/ห้ามเข้า */
  skipNode?: (i: number) => boolean
  skipEdge?: (e: number) => boolean
  /** เข้าได้แต่ไม่ไล่ต่อ (ค่าเริ่มต้น: ปลายทาง leaf) */
  stopAt?: (i: number) => boolean
}

/**
 * BFS หลายจุดเริ่ม — คืนระยะและเส้นที่เดินมา (ไว้ย้อนหาเส้นทาง)
 * ไม่ไล่ต่อจาก leaf เสมอ เพราะ Clock/5G ไม่ใช่ทางผ่าน
 */
export function bfs(g: TopoGraph, starts: number[], opt: BfsOptions = {}) {
  const dist = new Array<number>(g.nodes.length).fill(-1)
  const via = new Array<number>(g.nodes.length).fill(-1)
  const queue: number[] = []
  for (const s of starts) {
    if (dist[s] !== -1 || opt.skipNode?.(s)) continue
    dist[s] = 0
    queue.push(s)
  }
  // จุดเริ่มเดินออกได้เสมอ แม้เป็น leaf หรือเข้าเงื่อนไข stopAt
  const startCount = queue.length
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!
    if (head >= startCount && (!isTransit(g.nodes[i]!) || opt.stopAt?.(i))) continue
    for (const e of g.adj[i]!) {
      if (opt.skipEdge?.(e)) continue
      const j = otherEnd(g.edges[e]!, i)
      if (dist[j] !== -1 || opt.skipNode?.(j)) continue
      dist[j] = dist[i]! + 1
      via[j] = e
      queue.push(j)
    }
  }
  return { dist, via, order: queue }
}

/** ย้อนจาก end กลับไปหาจุดเริ่มตามเส้นที่ BFS เดินมา */
export function tracePath(g: TopoGraph, via: number[], end: number) {
  const nodes = [end]
  const edges: number[] = []
  let i = end
  while (via[i]! >= 0) {
    const e = via[i]!
    edges.push(e)
    i = otherEnd(g.edges[e]!, i)
    nodes.push(i)
  }
  return { nodes: nodes.reverse(), edges: edges.reverse() }
}

function computeComponents(g: TopoGraph) {
  const n = g.nodes.length
  g.component = new Array<number>(n).fill(-1)
  g.rank = new Array<number>(n).fill(-1)
  g.components = []
  g.roots = []

  for (let start = 0; start < n; start++) {
    if (g.component[start] !== -1 || g.adj[start]!.length === 0) continue
    // ไล่ทั้งกลุ่ม — ผ่าน leaf ได้แต่ไม่ไล่ต่อจาก leaf (จุดเริ่มเป็น leaf ก็ยังเดินไปหาข้างเคียงได้)
    const { order } = bfs(g, [start])
    const index = g.components.length
    for (const i of order) g.component[i] = index

    const ups = order.filter((i) => g.nodes[i]!.kind === 'up')
    const rn = ups.filter((i) => g.nodes[i]!.level === 'rn')
    let tops: number[]
    if (rn.length) {
      tops = rn
    } else if (ups.length) {
      const best = Math.min(...ups.map((i) => LEVEL_ORDER[g.nodes[i]!.level ?? 'other']))
      tops = ups.filter((i) => LEVEL_ORDER[g.nodes[i]!.level ?? 'other'] === best)
    } else {
      // กลุ่มไม่มีทางขึ้น: ใช้ปลายสาย (มีเส้นเดียว) ชื่อน้อยสุดเป็นยอด ให้ผังห้อยลงเป็นสาย
      const ends = order.filter((i) => g.adj[i]!.length <= 1 && isTransit(g.nodes[i]!))
      const pool = ends.length ? ends : order
      tops = [pool.reduce((a, b) => (g.nodes[a]!.name <= g.nodes[b]!.name ? a : b))]
    }
    const offset = ups.length ? LEVEL_ORDER[g.nodes[tops[0]!]!.level ?? 'other'] : NO_UPLINK_DEPTH
    const { dist } = bfs(g, tops)
    for (const i of order) g.rank[i] = dist[i]! + offset
    if (ups.length) g.roots.push(...tops)
    g.components.push({ index, size: order.length, hasRn: rn.length > 0, hasUp: ups.length > 0, tops })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ขอบเขตที่แสดงบนผัง
// ─────────────────────────────────────────────────────────────────────────────

export type Scope = {
  /** จุดในผัง */
  core: Set<number>
  /** จุดนอกผังที่ต่อกับผังโดยตรง — วาดจาง กดแล้วไปดูผังของจุดนั้น */
  boundary: Set<number>
}

/**
 * ผังใต้โหนดชั้นบน = โหนดนั้น + ทุกจุดที่ไปถึงได้โดยไม่ผ่านโหนดชั้นบนตัวอื่น
 * โหนดชั้นบนที่ไปเจอเป็นขอบ (วงที่ต่อสองฝั่ง ปลายอีกฝั่งจะเป็นขอบ)
 */
export function scopeOfUp(g: TopoGraph, up: number): Scope {
  const core = new Set<number>([up])
  const boundary = new Set<number>()
  const queue = [up]
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!
    if (i !== up && !isTransit(g.nodes[i]!)) continue
    for (const e of g.adj[i]!) {
      const j = otherEnd(g.edges[e]!, i)
      if (core.has(j) || boundary.has(j)) continue
      if (g.nodes[j]!.kind === 'up') {
        boundary.add(j)
        continue
      }
      core.add(j)
      queue.push(j)
    }
  }
  return { core, boundary }
}

/** โหนดชั้นบนที่ใกล้ที่สุดของจุดนี้ โดยไม่ผ่านโหนดชั้นบนตัวอื่น — null = กลุ่มไม่มีทางขึ้น */
export function nearestUp(g: TopoGraph, start: number): number | null {
  if (g.nodes[start]!.kind === 'up') return start
  const { order } = bfs(g, [start], { stopAt: (i) => g.nodes[i]!.kind === 'up' })
  let best: number | null = null
  for (const i of order) {
    if (g.nodes[i]!.kind === 'up') {
      best = i
      break
    }
  }
  return best
}

/**
 * ผังรอบจุดใดก็ได้: ผังใต้โหนดชั้นบนที่ใกล้ที่สุด
 * กลุ่มที่ไม่มีโหนดชั้นบนเลยใช้ทั้งกลุ่ม
 */
export function scopeAround(g: TopoGraph, start: number): { scope: Scope; center: number | null } {
  const up = nearestUp(g, start)
  if (up !== null) return { scope: scopeOfUp(g, up), center: up }
  const comp = g.component[start]!
  const core = new Set<number>()
  if (comp < 0) core.add(start)
  else g.component.forEach((c, i) => { if (c === comp) core.add(i) })
  return { scope: { core, boundary: new Set() }, center: null }
}

/** ทั้งจังหวัด + จุดจังหวัดอื่นที่ต่อเข้ามาตรง ๆ เป็นขอบ */
export function scopeOfProvince(g: TopoGraph, province: number): Scope {
  const core = new Set<number>()
  for (const n of g.nodes) {
    if (n.province === province && g.adj[n.index]!.length > 0) core.add(n.index)
  }
  return { core, boundary: boundaryOf(g, core) }
}

export function boundaryOf(g: TopoGraph, core: Set<number>): Set<number> {
  const boundary = new Set<number>()
  for (const i of core) {
    for (const e of g.adj[i]!) {
      const j = otherEnd(g.edges[e]!, i)
      if (!core.has(j)) boundary.add(j)
    }
  }
  return boundary
}

/** เส้นที่วาดในผัง = มีปลายอย่างน้อยหนึ่งด้านในผัง และอีกด้านอยู่ในผังหรือเป็นขอบ */
export function edgesOfScope(g: TopoGraph, scope: Scope): number[] {
  const out: number[] = []
  for (const e of g.edges) {
    const a = scope.core.has(e.a)
    const b = scope.core.has(e.b)
    if ((a && (b || scope.boundary.has(e.b))) || (b && scope.boundary.has(e.a))) out.push(e.index)
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// ภาพรวมชั้นบน
// ─────────────────────────────────────────────────────────────────────────────

export type OverviewEdge = {
  a: number
  b: number
  /** true = ต่อกันตรง · false = ต่อกันผ่านสาย CPE/AG */
  direct: boolean
  /** จำนวนจุด CPE/AG ที่อยู่ระหว่างทาง (เฉพาะแบบผ่านสาย) */
  via: number
}

export type Overview = {
  ups: number[]
  edges: OverviewEdge[]
  /** CPE ใต้โหนดแต่ละตัว (นับจากผังใต้โหนด — สายที่ต่อสองฝั่งนับทั้งสองฝั่ง) */
  cpeCount: Map<number, number>
  /**
   * ชั้นของภาพรวม = นับช่วงระหว่างโหนดชั้นบนด้วยกัน (เส้นตรงหรือผ่านสายนับ 1) จากยอดของกลุ่ม
   * ยอดเริ่มที่ระดับของตัวเอง (RN 0 · PN 1 · DN 2 · อื่น 3) — ไม่ใช้ rank เต็มที่นับผ่าน CPE ทีละตัว
   * เพราะ DN ที่อยู่ปลายสาย CPE ยาวจะตกไปแถวที่ 10+ (เชียงใหม่ได้ 16 แถว อ่านไม่ได้ — วัด 2026-12-10)
   */
  depth: Map<number, number>
}

/**
 * ภาพรวม = โหนดชั้นบนทุกตัวที่มีเส้น + เส้นระหว่างกัน
 * โหนดที่ต่อกันผ่านสาย CPE หรือ AG (เช่น วงที่ต่อสองฝั่ง · แกน AG ของน่าน) ได้เส้นประหนึ่งเส้น
 * ไม่งั้น DN ของน่านจะดูเหมือนลอยอยู่ ไม่ได้ต่อกับ PN
 */
export function buildOverview(g: TopoGraph): Overview {
  const ups = g.nodes.filter((n) => n.kind === 'up' && g.adj[n.index]!.length > 0).map((n) => n.index)
  const pairs = new Map<string, OverviewEdge>()
  const cpeCount = new Map<number, number>()
  const key = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`)

  for (const u of ups) {
    const scope = scopeOfUp(g, u)
    let cpes = 0
    for (const i of scope.core) if (g.nodes[i]!.kind === 'cpe') cpes++
    cpeCount.set(u, cpes)

    for (const e of g.adj[u]!) {
      const v = otherEnd(g.edges[e]!, u)
      if (g.nodes[v]!.kind !== 'up') continue
      pairs.set(key(u, v), { a: Math.min(u, v), b: Math.max(u, v), direct: true, via: 0 })
    }
    // ต่อผ่านสาย: เดินจาก u ผ่านจุดที่ไม่ใช่โหนดชั้นบน ไปเจอโหนดชั้นบนตัวอื่น
    const { dist } = bfs(g, [u], {
      stopAt: (i) => i !== u && g.nodes[i]!.kind === 'up',
    })
    for (const v of scope.boundary) {
      const k = key(u, v)
      if (pairs.get(k)?.direct) continue
      const hops = dist[v]! - 1
      if (hops < 1) continue
      const existing = pairs.get(k)
      if (!existing || hops < existing.via) pairs.set(k, { a: Math.min(u, v), b: Math.max(u, v), direct: false, via: hops })
    }
  }
  const edges = [...pairs.values()]
  return { ups, edges, cpeCount, depth: overviewDepth(g, ups, edges) }
}

/** BFS หลายต้นทางบนกราฟภาพรวม ยอดแต่ละกลุ่มเริ่มที่ rank ของตัวเอง (= ระดับ) */
function overviewDepth(g: TopoGraph, ups: number[], edges: OverviewEdge[]): Map<number, number> {
  const adj = new Map<number, number[]>(ups.map((u) => [u, []]))
  for (const e of edges) {
    adj.get(e.a)?.push(e.b)
    adj.get(e.b)?.push(e.a)
  }
  const depth = new Map<number, number>()
  const buckets: number[][] = []
  const push = (i: number, d: number) => (buckets[d] ??= []).push(i)
  const upSet = new Set(ups)
  for (const c of g.components) for (const t of c.tops) if (upSet.has(t)) push(t, g.rank[t]!)
  for (let d = 0; d < buckets.length; d++) {
    for (const i of buckets[d] ?? []) {
      if (depth.has(i)) continue
      depth.set(i, d)
      for (const j of adj.get(i) ?? []) if (!depth.has(j)) push(j, d + 1)
    }
  }
  // กลุ่มที่ยอดไม่ใช่โหนดชั้นบน (ไม่ควรมีในภาพรวม) — ใช้ rank เดิม
  for (const u of ups) if (!depth.has(u)) depth.set(u, g.rank[u]!)
  return depth
}

// ─────────────────────────────────────────────────────────────────────────────
// ทางขึ้น · ถ้าตัวนี้ล่ม
// ─────────────────────────────────────────────────────────────────────────────

export type UplinkPath = { up: number; nodes: number[]; edges: number[]; hops: number }

/**
 * ทางขึ้นของจุดหนึ่ง = ทางสั้นสุดไปหาโหนดชั้นบนแต่ละตัวที่ไปถึงได้โดยไม่ผ่านโหนดชั้นบนตัวอื่น
 * วงปิดได้ 2 ทาง · กลุ่มรากไม้ได้หลายทาง · สายเปิดได้ 1 ทาง
 */
export function uplinkPaths(g: TopoGraph, start: number): UplinkPath[] {
  if (g.nodes[start]!.kind === 'up') return []
  const { order, via, dist } = bfs(g, [start], { stopAt: (i) => g.nodes[i]!.kind === 'up' })
  return order
    .filter((i) => g.nodes[i]!.kind === 'up')
    .map((up) => ({ up, ...tracePath(g, via, up), hops: dist[up]! }))
    .sort((a, b) => a.hops - b.hops || g.nodes[a.up]!.name.localeCompare(g.nodes[b.up]!.name))
}

/** ทางสั้นสุดจากจุดนี้ขึ้นไปถึงยอดของกลุ่ม (RN ถ้ามี) — null = ไม่มีทางขึ้น */
export function pathToTop(g: TopoGraph, start: number): { nodes: number[]; edges: number[] } | null {
  const comp = g.components[g.component[start]!]
  if (!comp || !comp.hasUp) return null
  const tops = new Set(comp.tops)
  if (tops.has(start)) return { nodes: [start], edges: [] }
  const { order, via } = bfs(g, [start], { stopAt: (i) => tops.has(i) })
  const top = order.find((i) => tops.has(i))
  return top === undefined ? null : tracePath(g, via, top)
}

export type Impact = {
  /** จุดที่ไม่เหลือทางขึ้นถึงยอดของกลุ่ม (ไม่รวมตัวที่ล่มเอง) */
  affected: number[]
  cpes: number[]
  /** รหัสสถานีที่กระทบ เรียงตามรหัส */
  sites: { code: string; siteId: string | null }[]
  /** ลำดับวงที่มีสมาชิกกระทบ */
  rings: number[]
}

/**
 * ถ้าจุด/เส้นเหล่านี้ล่ม ใครไม่เหลือทางขึ้น — คิดจากกราฟทั้งภาค ไม่ใช่แค่ผังที่เห็น จึงนับทางอ้อมด้วย
 * จุดที่ไม่มีทางขึ้นอยู่แล้วก่อนล่ม (กลุ่มไม่มีทางขึ้น) ไม่นับว่ากระทบ
 */
export function impactOf(g: TopoGraph, failedNodes: Set<number>, failedEdges: Set<number> = new Set()): Impact {
  const before = bfs(g, g.roots).dist
  const after = bfs(g, g.roots.filter((r) => !failedNodes.has(r)), {
    skipNode: (i) => failedNodes.has(i),
    skipEdge: (e) => failedEdges.has(e),
  }).dist
  const affected: number[] = []
  for (let i = 0; i < g.nodes.length; i++) {
    if (before[i]! >= 0 && after[i]! < 0 && !failedNodes.has(i)) affected.push(i)
  }
  const cpes = affected.filter((i) => g.nodes[i]!.kind === 'cpe')
  const siteMap = new Map<string, string | null>()
  const rings = new Set<number>()
  for (const i of cpes) {
    const n = g.nodes[i]!
    const code = siteCodeOf(g, n)
    if (code) siteMap.set(code, siteIdOf(g, n))
    if (n.ring >= 0) rings.add(n.ring)
  }
  return {
    affected,
    cpes,
    sites: [...siteMap].map(([code, siteId]) => ({ code, siteId })).sort((a, b) => a.code.localeCompare(b.code)),
    rings: [...rings],
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ค้นหา · ตรวจข้อมูล
// ─────────────────────────────────────────────────────────────────────────────

export type SearchResult =
  | { kind: 'site'; label: string; siteId: string | null; nodes: number[] }
  | { kind: 'ring'; label: string; ring: number; nodes: number[] }
  | { kind: 'node'; label: string; node: number }

export function searchGraph(g: TopoGraph, query: string, limit = 6): SearchResult[] {
  const q = query.trim().toUpperCase()
  if (q.length < 2) return []
  const bySite = new Map<string, { siteId: string | null; nodes: number[] }>()
  const byRing = new Map<number, number[]>()
  const named: SearchResult[] = []
  for (const n of g.nodes) {
    if (n.kind === 'cpe') {
      const code = siteCodeOf(g, n)
      if (code && code.toUpperCase().includes(q)) {
        if (!bySite.has(code)) bySite.set(code, { siteId: siteIdOf(g, n), nodes: [] })
        bySite.get(code)!.nodes.push(n.index)
      }
      if (n.ring >= 0 && g.data.rings[n.ring]![1].toUpperCase().includes(q)) {
        if (!byRing.has(n.ring)) byRing.set(n.ring, [])
        byRing.get(n.ring)!.push(n.index)
      }
    } else if (n.name.toUpperCase().includes(q) && named.length < limit) {
      named.push({ kind: 'node', label: n.name, node: n.index })
    }
  }
  // ตรงทั้งคำขึ้นก่อน
  const exactFirst = <T extends { label: string }>(list: T[]) =>
    list.sort((a, b) => Number(b.label.toUpperCase() === q) - Number(a.label.toUpperCase() === q) || a.label.localeCompare(b.label))
  const sites = exactFirst([...bySite].map(([code, v]): SearchResult & { kind: 'site' } => ({ kind: 'site', label: code, ...v }))).slice(0, limit)
  const rings = exactFirst([...byRing].map(([ring, nodes]): SearchResult & { kind: 'ring' } => ({
    kind: 'ring', label: g.data.rings[ring]![1], ring, nodes,
  }))).slice(0, limit)
  return [...sites, ...rings, ...exactFirst(named)]
}

export type DataChecks = {
  /** กลุ่มที่ไม่มีโหนดชั้นบนเลย — ลำดับกลุ่ม + จุดในกลุ่ม */
  noUplink: { component: number; nodes: number[] }[]
  /** กลุ่มที่มีโหนดชั้นบนแต่ขึ้นไม่ถึง RN — ยอดของกลุ่ม */
  noRn: { component: number; tops: number[]; size: number }[]
  /** โหนดชั้นบนที่ไม่มีเส้นใน SVG (มาจากไฟล์ ring อย่างเดียว) */
  isolatedUps: number[]
  /** CPE/โหนดที่เพิ่มด้วยมือแต่ยังไม่ได้ต่อเส้น */
  unlinkedManual: number[]
  ag: number
  leaf: number
}

export function dataChecks(g: TopoGraph): DataChecks {
  const noUplink: DataChecks['noUplink'] = []
  const noRn: DataChecks['noRn'] = []
  const members = new Map<number, number[]>()
  g.component.forEach((c, i) => {
    if (c < 0) return
    if (!members.has(c)) members.set(c, [])
    members.get(c)!.push(i)
  })
  for (const comp of g.components) {
    if (!comp.hasUp) noUplink.push({ component: comp.index, nodes: members.get(comp.index) ?? [] })
    else if (!comp.hasRn) noRn.push({ component: comp.index, tops: comp.tops, size: comp.size })
  }
  noRn.sort((a, b) => b.size - a.size)
  return {
    noUplink,
    noRn,
    isolatedUps: g.nodes.filter((n) => n.kind === 'up' && g.adj[n.index]!.length === 0 && !n.manual).map((n) => n.index),
    unlinkedManual: g.nodes.filter((n) => n.manual && g.adj[n.index]!.length === 0).map((n) => n.index),
    ag: g.nodes.filter((n) => n.kind === 'ag').length,
    leaf: g.nodes.filter((n) => n.kind === 'leaf').length,
  }
}
