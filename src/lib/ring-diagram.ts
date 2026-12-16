import type { NodeLevel } from './rings'
import type { RingLink, RingMember, RingUplink } from '../services/rings.api'

/**
 * แผนภาพวงแบบกล่อง (หน้า /rings/:id) — แปลงสมาชิก + เส้น + uplink เป็น "เส้นหลัก" กับ "กิ่ง"
 * ฟังก์ชันล้วน ไม่แตะ DOM จึงทดสอบใน node กับข้อมูลจริงได้
 *
 * ring/chain  เส้นหลักเรียงตาม hop ในฐาน (ใช้เลข hop เดิมให้ตรงกับหน้าอื่น — ผู้ใช้ตกลง 2026-12-16)
 *             ข้อมูลจริงไม่มี ring/chain ตัวไหนมีกิ่ง (ตรวจทุกเส้นใน SVG แล้ว 2026-12-16)
 * tree        ในฐานไม่มีเลข hop — เส้นหลักคือทางสั้นสุดระหว่างจุดขึ้นโหนดสองจุดที่ห่างกันที่สุด
 *             (มีจุดขึ้นโหนดจุดเดียว = ทางที่ไกลที่สุดจากจุดนั้น) แล้วนับ hop ตามเส้นนั้น
 *             สมาชิกที่เหลือเป็นกิ่ง เรียกว่า Spur ทั้งหมด (ผู้ใช้ตกลง 2026-12-16) ห้อยใต้สมาชิก
 *             บนเส้นหลักที่ใกล้ที่สุด · เส้นที่เกินจากโครงนี้ (เส้นวน) ติดไว้ที่กล่องว่า "ต่อกับ … ด้วย"
 *
 * กล่องสถานีโหนด (ต้นทาง/ปลายทาง) คือสถานีที่โหนด DN/PN ตั้งอยู่ — ถ้าสมาชิกปลายสายตั้งอยู่
 * สถานีเดียวกับโหนดแล้ว ไม่ต้องมีกล่องแยก (ข้อมูลจริง 95 จาก 1,313 ปลายสาย)
 */

export type UpRef = {
  nodeCode: string
  kind: NodeLevel
  /** null = แยกรหัสสถานีจากชื่อโหนดไม่ได้ */
  siteCode: string | null
  /** null = ไม่พบสถานีนี้ในทะเบียน */
  siteId: string | null
}

export type MemberBox = {
  type: 'member'
  key: string
  /** Hop 3 · Branch 6-1 · – (ไม่มีเส้นต่อกับเส้นหลัก) */
  label: string
  member: RingMember
  /** โหนดชั้นบนที่สมาชิกนี้ต่อขึ้นไป และไม่ได้วาดเป็นกล่องต้นทาง/ปลายทางแล้ว */
  ups: UpRef[]
  /** สถานีที่ต่อกันด้วยเส้นนอกโครงที่วาด (เส้นวน) */
  loops: string[]
  /** กิ่งเท่านั้น — ลึกจากเส้นหลักกี่ชั้น (1 = ห้อยจากเส้นหลักตรง ๆ) · เส้นหลัก = 0 */
  depth: number
  /** กิ่งเท่านั้น — ห้อยจากสถานีไหน เมื่อไม่ใช่กล่องที่อยู่ข้างบนติดกัน */
  from: string | null
}

export type NodeBox = {
  type: 'node'
  key: string
  /** ต้นทาง · ปลายทาง */
  label: string
  siteCode: string | null
  siteId: string | null
  /** หลายโหนดอยู่สถานีเดียวกันได้ (PN-…-1 กับ PN-…-2) */
  nodes: UpRef[]
  /** ระดับสูงสุดของโหนดในกล่องนี้ */
  level: NodeLevel
}

export type DiagramBox = MemberBox | NodeBox

export type RingDiagramModel = {
  main: DiagramBox[]
  /** กิ่งของกล่องบนเส้นหลัก (คีย์ = key ของกล่องนั้น) เรียงตามลำดับที่วาด */
  branches: Record<string, MemberBox[]>
  /** ปลายสายไม่ขึ้นโหนด (chain หรือ tree ที่ขึ้นโหนดจุดเดียว) */
  openEnd: boolean
  /** tree — เลข hop คำนวณจากเส้นทาง ไม่ได้มาจากฐาน */
  computedOrder: boolean
  /** สมาชิกที่ไม่มีเส้นต่อกับเส้นหลักในข้อมูล */
  detached: MemberBox[]
  branchCount: number
  /** จำนวนเส้นนอกโครง (เส้นวน) */
  loopCount: number
}

export type RingDiagramInput = {
  topoType: string | null
  members: RingMember[]
  links: RingLink[]
  uplinks: RingUplink[]
}

const LEVEL_ORDER: NodeLevel[] = ['rn', 'pn', 'dn', 'other']

const byName = (a: RingMember, b: RingMember) =>
  a.siteCode.localeCompare(b.siteCode) || a.cpeName.localeCompare(b.cpeName) || a.cpeId.localeCompare(b.cpeId)

export function buildRingDiagram(input: RingDiagramInput): RingDiagramModel {
  const { members, links, uplinks } = input
  const empty: RingDiagramModel = {
    main: [], branches: {}, openEnd: false, computedOrder: false, detached: [], branchCount: 0, loopCount: 0,
  }
  if (members.length === 0) return empty

  const byCpe = new Map(members.map((m) => [m.cpeId, m]))

  // ---- uplink ของแต่ละ CPE — BE ตัวเก่าไม่ส่ง toCpeId จึงถอยไปจับด้วยสถานี --------------
  const upsOf = new Map<string, UpRef[]>()
  for (const u of uplinks) {
    const cpeId = u.toCpeId && byCpe.has(u.toCpeId)
      ? u.toCpeId
      : members.find((m) => m.siteId === u.toSiteId)?.cpeId
    if (!cpeId) continue
    const list = upsOf.get(cpeId) ?? []
    if (!list.some((x) => x.nodeCode === u.nodeCode)) {
      list.push({ nodeCode: u.nodeCode, kind: u.kind, siteCode: u.siteCode, siteId: u.siteId })
    }
    upsOf.set(cpeId, list)
  }
  const ups = (cpeId: string) => upsOf.get(cpeId) ?? []

  // ---- เส้นระหว่างสมาชิก ---------------------------------------------------------------
  const adj = new Map<string, Set<string>>(members.map((m) => [m.cpeId, new Set<string>()]))
  for (const l of links) {
    if (l.aCpeId === l.bCpeId || !adj.has(l.aCpeId) || !adj.has(l.bCpeId)) continue
    adj.get(l.aCpeId)!.add(l.bCpeId)
    adj.get(l.bCpeId)!.add(l.aCpeId)
  }
  const neighbours = (id: string) => [...adj.get(id)!].map((x) => byCpe.get(x)!).sort(byName).map((m) => m.cpeId)

  // ---- เส้นหลัก -------------------------------------------------------------------------
  const tree = input.topoType === 'tree'
  const mainIds = tree ? treeMainPath([...members].sort(byName).map((m) => m.cpeId), neighbours, ups) : members.map((m) => m.cpeId)
  const onMain = new Set(mainIds)

  // ---- กิ่ง (tree) — BFS จากเส้นหลักตามลำดับ ตัวที่ห่างเท่ากันไปอยู่กับ hop ที่มาก่อน -------
  const parent = new Map<string, string>()
  if (tree) {
    const queue = [...mainIds]
    const seen = new Set(mainIds)
    while (queue.length) {
      const x = queue.shift()!
      for (const y of neighbours(x)) {
        if (seen.has(y)) continue
        seen.add(y)
        parent.set(y, x)
        queue.push(y)
      }
    }
  }
  const kids = new Map<string, string[]>()
  for (const [child, p] of parent) kids.set(p, [...(kids.get(p) ?? []), child])
  for (const list of kids.values()) list.sort((a, b) => byName(byCpe.get(a)!, byCpe.get(b)!))

  // ---- เส้นวน = เส้นที่ไม่อยู่ในโครง (เส้นหลักต่อกัน + เส้นที่กิ่งห้อย) -----------------------
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)
  const frame = new Set<string>()
  for (let i = 0; i + 1 < mainIds.length; i++) frame.add(pairKey(mainIds[i]!, mainIds[i + 1]!))
  for (const [child, p] of parent) frame.add(pairKey(child, p))
  const loopsOf = new Map<string, string[]>()
  const seenPairs = new Set<string>()
  let loopCount = 0
  for (const [a, set] of adj) {
    for (const b of set) {
      const key = pairKey(a, b)
      if (seenPairs.has(key)) continue
      seenPairs.add(key)
      if (frame.has(key)) continue
      // สมาชิกที่ไม่ต่อกับเส้นหลักเลยไม่นับเป็นเส้นวน — อยู่ในรายการ "ไม่มีเส้นต่อ" อยู่แล้ว
      const reached = (id: string) => onMain.has(id) || parent.has(id)
      if (!reached(a) || !reached(b)) continue
      loopCount++
      const label = (self: string, other: string) => {
        const o = byCpe.get(other)!
        return o.siteCode === byCpe.get(self)!.siteCode ? o.cpeName : o.siteCode
      }
      loopsOf.set(a, [...(loopsOf.get(a) ?? []), label(a, b)])
      loopsOf.set(b, [...(loopsOf.get(b) ?? []), label(b, a)])
    }
  }

  // ---- กล่องต้นทาง/ปลายทาง ----------------------------------------------------------------
  const headId = mainIds[0]!
  const tailId = mainIds[mainIds.length - 1]!
  const keptUps = new Map<string, UpRef[]>(mainIds.map((id) => [id, [...ups(id)]]))
  let startUps = ups(headId)
  let endUps = tailId === headId ? [] : ups(tailId)
  if (tailId === headId) {
    // สมาชิกตัวเดียวที่ขึ้นโหนดสองฝั่ง — สถานีแรกเป็นต้นทาง สถานีถัดไปเป็นปลายทาง
    // โหนดที่อยู่สถานีเดียวกับสมาชิกไม่เป็นกล่อง (คงเป็น ↑ ในกล่องสมาชิก) จึงข้ามก่อนแบ่ง
    const own = byCpe.get(headId)!.siteCode
    const groups = groupByStation(startUps).filter((g) => g[0]!.siteCode !== own)
    startUps = groups[0] ?? []
    endUps = groups[1] ?? []
  }
  const startBox = nodeBox('n:start', 'ต้นทาง', byCpe.get(headId)!, startUps, keptUps.get(headId)!)
  const endBox = nodeBox('n:end', 'ปลายทาง', byCpe.get(tailId)!, endUps, keptUps.get(tailId)!)

  const memberBox = (id: string, label: string, depth: number, from: string | null): MemberBox => ({
    type: 'member',
    key: `m:${byCpe.get(id)!.memberId}`,
    label,
    member: byCpe.get(id)!,
    ups: keptUps.get(id) ?? [...ups(id)],
    loops: [...new Set(loopsOf.get(id) ?? [])],
    depth,
    from,
  })

  const main: DiagramBox[] = []
  if (startBox) main.push(startBox)
  mainIds.forEach((id, i) => {
    const m = byCpe.get(id)!
    main.push(memberBox(id, `Hop ${tree ? i + 1 : (m.hopNo ?? '–')}`, 0, null))
  })
  if (endBox) main.push(endBox)

  // ---- กิ่งของแต่ละ hop — เรียงแบบลงลึกก่อน ให้กิ่งที่แตกต่ออยู่ใต้ตัวที่มันห้อย ---------------
  const branches: Record<string, MemberBox[]> = {}
  let branchCount = 0
  mainIds.forEach((id, i) => {
    const list: MemberBox[] = []
    const walk = (x: string, depth: number) => {
      const p = parent.get(x)!
      const prev = list[list.length - 1]
      const from = depth > 1 && prev?.member.cpeId !== p ? byCpe.get(p)!.siteCode : null
      list.push(memberBox(x, `Branch ${i + 1}-${list.length + 1}`, depth, from))
      for (const c of kids.get(x) ?? []) walk(c, depth + 1)
    }
    for (const c of kids.get(id) ?? []) walk(c, 1)
    if (list.length) {
      branches[`m:${byCpe.get(id)!.memberId}`] = list
      branchCount += list.length
    }
  })

  const detached = members
    .filter((m) => !onMain.has(m.cpeId) && !parent.has(m.cpeId))
    .sort(byName)
    .map((m) => memberBox(m.cpeId, '–', 0, null))

  // ring ปิดผ่านโหนดสองฝั่งเสมอ แม้สองโหนดอยู่สถานีเดียวกันจนเหลือกล่องต้นทางกล่องเดียว
  // ชนิดอื่นตัดสินจาก uplink ของปลายสายจริง (chain = หัวขึ้นโหนด ท้ายไม่ขึ้น)
  const startHasUp = startBox !== null || ups(headId).length > 0
  const endHasUp = endBox !== null || (tailId !== headId && ups(tailId).length > 0)
  const openEnd = input.topoType === 'ring' || input.topoType === 'subring' ? false : startHasUp && !endHasUp

  return {
    main,
    branches,
    openEnd,
    computedOrder: tree,
    detached,
    branchCount,
    loopCount,
  }
}

/**
 * ทางสั้นสุดระหว่างจุดขึ้นโหนดสองจุดที่ห่างกันที่สุด — ไล่ทุกคู่ตามลำดับรหัสสถานี
 * ยาวเท่ากันเอาคู่แรก ผลจึงเหมือนเดิมทุกครั้งที่เปิดหน้า
 * ขึ้นโหนดจุดเดียว (หรือคู่ไหนก็ไปไม่ถึงกัน) = ทางไกลสุดจากจุดนั้น · ไม่ขึ้นโหนดเลย = เริ่มจากตัวแรก
 */
function treeMainPath(
  ids: string[],
  neighbours: (id: string) => string[],
  ups: (id: string) => UpRef[],
): string[] {
  const bfs = (src: string) => {
    const prev = new Map<string, string | null>([[src, null]])
    const queue = [src]
    while (queue.length) {
      const x = queue.shift()!
      for (const y of neighbours(x)) {
        if (prev.has(y)) continue
        prev.set(y, x)
        queue.push(y)
      }
    }
    return prev
  }
  const pathTo = (prev: Map<string, string | null>, target: string) => {
    const path: string[] = []
    let cur: string | null = target
    while (cur !== null) {
      path.push(cur)
      cur = prev.get(cur) ?? null
    }
    return path.reverse()
  }
  const longest = (starts: string[], targetsOf: (s: string) => string[]) => {
    let best: string[] = []
    for (const s of starts) {
      const prev = bfs(s)
      for (const t of targetsOf(s)) {
        if (!prev.has(t)) continue
        const path = pathTo(prev, t)
        if (path.length > best.length) best = path
      }
    }
    return best
  }

  const upIds = ids.filter((id) => ups(id).length > 0)
  let best = upIds.length >= 2 ? longest(upIds, (s) => upIds.filter((t) => t !== s)) : []
  if (best.length < 2) best = longest(upIds.length ? upIds : [ids[0]!], () => ids)
  return best.length ? best : [ids[0]!]
}

/** รวม uplink ตามสถานีที่โหนดตั้งอยู่ — ชื่อโหนดที่แยกรหัสสถานีไม่ได้เป็นกลุ่มของตัวเอง */
function groupByStation(list: UpRef[]): UpRef[][] {
  const groups = new Map<string, UpRef[]>()
  for (const u of list) {
    const key = u.siteCode ?? `node:${u.nodeCode}`
    groups.set(key, [...(groups.get(key) ?? []), u])
  }
  return [...groups.values()]
}

/**
 * กล่องสถานีโหนดที่ปลายสาย — เอาสถานีแรกที่ไม่ใช่สถานีของสมาชิกเอง
 * uplink ที่ไม่ได้เป็นกล่องยังอยู่ในกล่องสมาชิก (kept) เป็น "↑ ชื่อโหนด"
 */
function nodeBox(key: string, label: string, member: RingMember, list: UpRef[], kept: UpRef[]): NodeBox | null {
  const group = groupByStation(list).find((g) => g[0]!.siteCode !== member.siteCode)
  if (!group) return null
  for (const u of group) {
    const i = kept.findIndex((k) => k.nodeCode === u.nodeCode)
    if (i >= 0) kept.splice(i, 1)
  }
  const level = LEVEL_ORDER.find((l) => group.some((u) => u.kind === l)) ?? 'other'
  return {
    type: 'node',
    key,
    label,
    siteCode: group[0]!.siteCode,
    siteId: group.find((u) => u.siteId)?.siteId ?? null,
    nodes: group,
    level,
  }
}
