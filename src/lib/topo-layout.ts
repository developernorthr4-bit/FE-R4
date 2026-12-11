/**
 * จัดผังแบบชั้นด้วย ELK (layered) สำหรับหน้า "ผังโครงข่าย"
 *
 * ELK หนัก (ราว 1.5 MB) จึงรันใน Web Worker ของ elkjs เอง และโหลดเฉพาะตอนเปิดหน้านี้
 * ฟังก์ชันประกอบกราฟแยกไว้ให้ทดสอบใน node ด้วย elk.bundled ได้
 *
 * ชั้นได้จากการหันเส้นทุกเส้นจากระดับชั้นบน (rank น้อย) ลงล่าง แล้วให้ ELK จัดชั้นตามทิศเส้น
 * ไม่ใช้ partition — วัดกับข้อมูลจริง 2026-12-10 แล้ว partition ตาม rank ช้ากว่ามาก
 * (ผังใหญ่สุด 218 จุด 4.9 วิ → 0.2 วิ · ทั้งจังหวัดเชียงใหม่ 1,230 จุด 16 วิ → 0.6 วิ) และเส้นชี้ขึ้นเป็น 0 เท่ากัน
 * ข้อเสีย: จุดชั้นเดียวกันที่มีเส้นต่อกันเอง (เช่น PN-…-1 กับ PN-…-2) ตัวหนึ่งจะเหลื่อมลงหนึ่งแถว
 *
 * ผังที่มีหลายกลุ่ม (ภาพรวม) ELK จัดแต่ละกลุ่มแยกกัน ยอด PN ของกลุ่มหนึ่งจะไปอยู่แถวเดียวกับ RN
 * ของอีกกลุ่ม → ส่ง tops มาเพื่อเติมรากล่องหน + จุดคั่นตามระดับ ให้ PN ทุกกลุ่มอยู่แถวเดียวกัน
 */
import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'

export type LayoutNode = { id: string; width: number; height: number; rank: number }
export type LayoutEdge = { id: string; source: string; target: string }
/** ยอดของแต่ละกลุ่ม + จำนวนชั้นที่ต้องเว้นไว้ข้างบน (RN 0 · PN 1 · DN 2) */
export type LayoutTop = { id: string; depth: number }
/** จุดกึ่งกลางของแต่ละโหนด */
export type LayoutPositions = Map<string, { x: number; y: number }>

/** เกินนี้ใช้โหมดเร็ว — เชียงใหม่ทั้งจังหวัด 1,230 จุด ≈ 0.6 วิ (node) */
export const BIG_LAYOUT = 400

const HIDDEN = '__'

export function elkGraph(nodes: LayoutNode[], edges: LayoutEdge[], tops: LayoutTop[] = []): ElkNode {
  const big = nodes.length > BIG_LAYOUT
  const rank = new Map(nodes.map((n) => [n.id, n.rank]))
  const children: ElkNode[] = nodes.map((n) => ({ id: n.id, width: n.width, height: n.height }))
  const elkEdges: ElkExtendedEdge[] = edges.map((e) => {
    // หันจากชั้นบนลงล่าง — ชั้นเท่ากันปล่อยตามเดิม
    const flip = (rank.get(e.source) ?? 0) > (rank.get(e.target) ?? 0)
    return { id: e.id, sources: [flip ? e.target : e.source], targets: [flip ? e.source : e.target] }
  })
  if (tops.length > 1) {
    const root = `${HIDDEN}root`
    children.push({ id: root, width: 1, height: 1 })
    tops.forEach((top, t) => {
      let prev = root
      for (let d = 0; d < top.depth; d++) {
        const id = `${HIDDEN}${t}_${d}`
        children.push({ id, width: 1, height: 1 })
        elkEdges.push({ id: `${HIDDEN}e${t}_${d}`, sources: [prev], targets: [id] })
        prev = id
      }
      elkEdges.push({ id: `${HIDDEN}e${t}`, sources: [prev], targets: [top.id] })
    })
  }
  return {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.layered.spacing.nodeNodeBetweenLayers': '44',
      'elk.spacing.nodeNode': '14',
      'elk.spacing.componentComponent': '60',
      'elk.layered.thoroughness': big ? '1' : '2',
      // NETWORK_SIMPLEX ได้ผังแคบกว่าแต่ภาพรวมทั้งภาคใช้ 14.5 วิ · BRANDES_KOEPF 0.3 วิ (วัด 2026-12-10)
      'elk.layered.nodePlacement.strategy': big ? 'SIMPLE' : 'BRANDES_KOEPF',
      'elk.layered.crossingMinimization.greedySwitch.type': big ? 'OFF' : 'TWO_SIDED',
    },
    children,
    edges: elkEdges,
  }
}

export function readPositions(result: ElkNode): LayoutPositions {
  const out: LayoutPositions = new Map()
  for (const c of result.children ?? []) {
    if (c.id.startsWith(HIDDEN)) continue
    out.set(c.id, { x: (c.x ?? 0) + (c.width ?? 0) / 2, y: (c.y ?? 0) + (c.height ?? 0) / 2 })
  }
  return out
}

export async function layoutWith(
  elk: ELK, nodes: LayoutNode[], edges: LayoutEdge[], tops: LayoutTop[] = [],
): Promise<LayoutPositions> {
  if (nodes.length === 0) return new Map()
  return readPositions(await elk.layout(elkGraph(nodes, edges, tops)))
}

let elkPromise: Promise<ELK> | null = null

/** ELK ตัวเดียวทั้งหน้า ทำงานใน Web Worker — โหลดไฟล์ครั้งแรกที่เรียก */
function workerElk(): Promise<ELK> {
  elkPromise ??= Promise.all([
    import('elkjs/lib/elk-api.js'),
    import('elkjs/lib/elk-worker.min.js?url'),
  ]).then(([api, url]) => new api.default({ workerUrl: url.default }))
  return elkPromise
}

export async function layoutInWorker(nodes: LayoutNode[], edges: LayoutEdge[], tops: LayoutTop[] = []): Promise<LayoutPositions> {
  return layoutWith(await workerElk(), nodes, edges, tops)
}

/** ปิด worker ตอนออกจากหน้า — เรียกใหม่ครั้งหน้าจะสร้างให้เอง */
export function disposeLayoutWorker() {
  const pending = elkPromise
  elkPromise = null
  void pending?.then((elk) => elk.terminateWorker()).catch(() => {})
}

/**
 * พับแถวที่กว้างเกินเป็นหลายแถวย่อย — ใช้กับภาพรวมชั้นบนเท่านั้น
 *
 * ELK layered วางทุกจุดของชั้นเดียวกันไว้แถวเดียวเสมอ: DN ของเชียงใหม่ 27 ตัวอยู่ชั้นเดียว
 * ผังกว้าง 2,800 px ดูทั้งผังได้ซูม 0.43 ป้ายเล็กจนไม่วาด (วัด 2026-12-10)
 * จึงพับเองหลังจัด: คงลำดับซ้าย→ขวาเดิม เรียงชิดกลาง เลือกความกว้างที่ได้สัดส่วนใกล้ aspect (กว้าง/สูง)
 * ที่สุด · ถ้าพับแล้วไม่ดีขึ้น หรือผังแคบกว่า minWidth อยู่แล้ว (จอทั่วไปอ่านได้) คืนตำแหน่งเดิม
 * ผังใต้โหนด (ระดับ CPE) ไม่ใช้ เพราะต้องการให้ตัวแม่อยู่เหนือตัวลูกตามที่ ELK จัด
 * วัดภาพรวมรายจังหวัด 2026-12-10 (จอ 1,600 × 900): เชียงใหม่ซูม 0.43 → 0.78 · จังหวัดอื่น ≥ 0.9
 */
export function wrapRows(
  nodes: LayoutNode[], pos: LayoutPositions, aspect = 1.6, minWidth = 1200, gapX = 14, gapY = 44,
): LayoutPositions {
  const items = nodes
    .map((n) => ({ ...n, p: pos.get(n.id) }))
    .filter((n): n is LayoutNode & { p: { x: number; y: number } } => n.p !== undefined)
  if (items.length < 2) return pos
  // แถว = จุดกึ่งกลาง y ใกล้กัน (จุดในชั้นเดียวกันสูงต่างกันได้เล็กน้อย)
  items.sort((a, b) => a.p.y - b.p.y)
  const rows: (typeof items)[] = []
  for (const it of items) {
    const row = rows[rows.length - 1]
    if (row && it.p.y - row[0]!.p.y < 20) row.push(it)
    else rows.push([it])
  }
  for (const row of rows) row.sort((a, b) => a.p.x - b.p.x)
  const rowWidth = (row: typeof items) => row.reduce((s, n) => s + n.width, 0) + gapX * (row.length - 1)
  const rowHeight = (row: typeof items) => Math.max(...row.map((n) => n.height))

  // ขนาดเดิม
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const n of items) {
    minX = Math.min(minX, n.p.x - n.width / 2)
    maxX = Math.max(maxX, n.p.x + n.width / 2)
    minY = Math.min(minY, n.p.y - n.height / 2)
    maxY = Math.max(maxY, n.p.y + n.height / 2)
  }
  if (maxX - minX <= minWidth) return pos
  const score = (w: number, h: number) => Math.min(aspect / w, 1 / h) // ∝ ซูมที่ได้ตอนดูทั้งผัง
  const original = score(maxX - minX, maxY - minY)

  const chunksOf = (row: typeof items, limit: number) => {
    const chunks: (typeof items)[] = [[]]
    let w = 0
    for (const n of row) {
      const cur = chunks[chunks.length - 1]!
      if (cur.length > 0 && w + gapX + n.width > limit) {
        chunks.push([n])
        w = n.width
      } else {
        w += (cur.length ? gapX : 0) + n.width
        cur.push(n)
      }
    }
    return chunks
  }
  const sizeAt = (limit: number) => {
    let w = 0
    let h = 0
    rows.forEach((row, r) => {
      const chunks = chunksOf(row, limit)
      for (const c of chunks) w = Math.max(w, rowWidth(c))
      h += chunks.length * rowHeight(row) + (chunks.length - 1) * gapY * 0.5 + (r ? gapY : 0)
    })
    return { w, h }
  }

  const widest = Math.max(...items.map((n) => n.width))
  const full = Math.max(...rows.map(rowWidth))
  let best = { limit: Infinity, score: original }
  for (let k = 1; k <= 24; k++) {
    const limit = widest + ((full - widest) * k) / 24
    const { w, h } = sizeAt(limit)
    const sc = score(w, h)
    if (sc > best.score * 1.05) best = { limit, score: sc }
  }
  if (best.limit === Infinity) return pos

  const out: LayoutPositions = new Map()
  const cx = (minX + maxX) / 2
  let y = minY
  rows.forEach((row, r) => {
    if (r) y += gapY
    const h = rowHeight(row)
    chunksOf(row, best.limit).forEach((chunk, c) => {
      if (c) y += gapY * 0.5
      let x = cx - rowWidth(chunk) / 2
      for (const n of chunk) {
        out.set(n.id, { x: x + n.width / 2, y: y + h / 2 })
        x += n.width + gapX
      }
      y += h
    })
  })
  return out
}
