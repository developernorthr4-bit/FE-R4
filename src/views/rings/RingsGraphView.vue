<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import TopoGraphCanvas, { type CanvasEdge, type CanvasNode } from '@/components/rings/TopoGraphCanvas.vue'
import { errorMessage } from '@/lib/api'
import {
  NODE_LEVEL, NODE_LEVELS, RING_TOPOS, TOPO_BADGE, TOPO_COLOR, TOPO_COLOR_FALLBACK, TOPO_LABEL, type NodeLevel,
} from '@/lib/rings'
import { glyphPoints } from '@/lib/shape-marker'
import * as G from '@/lib/topo-graph'
import {
  BIG_LAYOUT, disposeLayoutWorker, layoutInWorker, wrapRows, type LayoutEdge, type LayoutNode, type LayoutPositions,
  type LayoutTop,
} from '@/lib/topo-layout'
import { loadProvinces, type Province } from '@/services/provinces.api'
import { getTopologyGraph } from '@/services/rings.api'
import { useAuthStore } from '@/stores/auth'

/**
 * ผังโครงข่ายแบบ node (ไม่ใช้พิกัด) — ผู้ใช้ขอ 2026-12-10 เพราะแผนที่รวม /rings/map มองโครงสร้างยาก
 *
 * ไม่วาดทั้งภาคแล้วให้ซูม — เลือกขอบเขตก่อนเสมอ:
 *   ภาพรวมชั้นบน   โหนด RN/PN/DN + เส้นระหว่างกัน (เส้นประ = ต่อกันผ่านสาย CPE/AG)
 *   ผังใต้โหนด     โหนดหนึ่งตัว + ทุกอย่างที่ห้อยใต้มัน · โหนดชั้นบนปลายอีกด้านวาดจาง
 *   ทั้งจังหวัด     ปุ่มกาง (เชียงใหม่ราว 1,200 จุด)
 * ค้นสถานี/วง/โหนดแล้วพาไปที่ผังนั้น · กดจุดแล้วเห็นทางขึ้น · "ถ้าตัวนี้ล่ม" คิดจากกราฟทั้งภาค
 *
 * ขอบเขตอยู่ใน query (?node= ?site= ?ring= ?cpe= ?x= ?province= &all=1) ปุ่มย้อนกลับจึงย้อนผังได้
 * และหน้าอื่นลิงก์เข้ามาได้ (/rings/:id → ?ring=)
 */
const route = useRoute()
const router = useRouter()

const graph = shallowRef<G.TopoGraph | null>(null)
const overview = shallowRef<G.Overview | null>(null)
const checks = shallowRef<G.DataChecks | null>(null)
const provinces = ref<Province[]>([])
const loading = ref(true)
const error = ref<string | null>(null)

const panelOpen = ref(true)
/** ปุ่มไปหน้าแก้เส้น (เฟส 2) ในแผงรายละเอียดของ CPE */
const canEditTopology = computed(() => useAuthStore().canDo('topology.edit'))
const showLeaf = ref(true)
const search = ref('')

const provinceName = computed(() => new Map(provinces.value.map((p) => [p.id, p.nameTh])))
const provinceOptions = computed(() => {
  const present = new Set(graph.value?.nodes.map((n) => n.province) ?? [])
  return provinces.value.filter((p) => present.has(p.id))
})

/* ---------- ขอบเขตจาก query ---------- */
type ViewState =
  | { mode: 'overview'; province: number | null }
  | { mode: 'province'; province: number }
  | { mode: 'scope'; start: number; focus: number[]; focusLabel: string | null; select: number | null }
  | { mode: 'missing'; message: string }

const queryText = (v: unknown) => (typeof v === 'string' && v ? v : null)

const view = computed<ViewState>(() => {
  const g = graph.value
  const q = route.query
  const province = Number(queryText(q.province)) || null
  if (!g) return { mode: 'overview', province }
  const find = (pred: (n: G.GNode) => boolean) => g.nodes.findIndex(pred)

  const nodeRef = queryText(q.node)
  if (nodeRef) {
    const i = find((n) => n.kind === 'up' && String(n.ref) === nodeRef)
    return i < 0 ? { mode: 'missing', message: 'ไม่พบโหนดนี้ในผัง' } : { mode: 'scope', start: i, focus: [], focusLabel: null, select: i }
  }
  const cpe = queryText(q.cpe)
  if (cpe) {
    const i = find((n) => n.kind === 'cpe' && n.ref === cpe)
    return i < 0 ? { mode: 'missing', message: 'ไม่พบ CPE นี้ในผัง' } : { mode: 'scope', start: i, focus: [i], focusLabel: null, select: i }
  }
  const x = queryText(q.x)
  if (x) {
    const i = find((n) => n.name === x && n.ref === null)
    return i < 0 ? { mode: 'missing', message: `ไม่พบ ${x} ในผัง` } : { mode: 'scope', start: i, focus: [i], focusLabel: null, select: i }
  }
  const site = queryText(q.site)
  if (site) {
    const nodes = g.nodes.filter((n) => n.kind === 'cpe' && G.siteIdOf(g, n) === site).map((n) => n.index)
    if (!nodes.length) return { mode: 'missing', message: 'สถานีนี้ไม่มี CPE ใน Topology' }
    const code = G.siteCodeOf(g, g.nodes[nodes[0]!]!)
    return { mode: 'scope', start: nodes[0]!, focus: nodes, focusLabel: `สถานี ${code}`, select: nodes[0]! }
  }
  const ring = queryText(q.ring)
  if (ring) {
    const ringIndex = g.data.rings.findIndex((r) => r[0] === ring)
    const nodes = ringIndex < 0 ? [] : g.nodes.filter((n) => n.ring === ringIndex).map((n) => n.index)
    if (!nodes.length) return { mode: 'missing', message: 'วงนี้ไม่มีสมาชิกใน Topology' }
    return { mode: 'scope', start: nodes[0]!, focus: nodes, focusLabel: `วง ${g.data.rings[ringIndex]![1]}`, select: null }
  }
  if (province && q.all === '1') return { mode: 'province', province }
  return { mode: 'overview', province }
})

function go(query: LocationQueryRaw) {
  void router.push({ path: '/rings/graph', query })
}

function openNode(i: number) {
  const n = graph.value?.nodes[i]
  if (!n) return
  if (n.kind === 'up') go({ node: String(n.ref) })
  else if (n.kind === 'cpe') go({ cpe: String(n.ref) })
  else go({ x: n.name })
}

const currentProvince = computed(() => {
  const v = view.value
  return v.mode === 'overview' || v.mode === 'province' ? v.province : null
})

const provinceModel = computed({
  get: () => (currentProvince.value === null ? '' : String(currentProvince.value)),
  set: (value: string) => go(value ? { province: value } : {}),
})

/* ---------- สิ่งที่วาด ---------- */
type DisplayEdge = {
  id: string
  a: number
  b: number
  classes: string
  label?: string
  graphEdge?: number
  overviewEdge?: G.OverviewEdge
  removed?: G.TopologyGraphData['removed'][number]
}

type Display = {
  key: string
  title: string
  core: Set<number>
  boundary: Set<number>
  edges: DisplayEdge[]
  overview: boolean
  /** ภาพรวมทั้งภาค: จัดทีละจังหวัดแล้วใส่กล่อง */
  groups: boolean
  center: number | null
}

const display = computed<Display | null>(() => {
  const g = graph.value
  const ov = overview.value
  const v = view.value
  if (!g || !ov || v.mode === 'missing') return null

  if (v.mode === 'overview') {
    const core = new Set(ov.ups.filter((i) => v.province === null || g.nodes[i]!.province === v.province))
    const boundary = new Set<number>()
    const edges: DisplayEdge[] = []
    ov.edges.forEach((e, k) => {
      const a = core.has(e.a)
      const b = core.has(e.b)
      if (!a && !b) return
      if (!a) boundary.add(e.a)
      if (!b) boundary.add(e.b)
      edges.push({
        id: `o${k}`,
        a: e.a,
        b: e.b,
        classes: `${e.direct ? 'up-up' : 'via'}${a && b ? '' : ' faded'}`,
        label: e.direct ? undefined : `ผ่าน ${e.via}`,
        overviewEdge: e,
      })
    })
    const name = v.province === null ? 'ทั้งภาค' : provinceName.value.get(v.province) ?? `จังหวัด ${v.province}`
    return {
      key: `ov:${v.province}`, title: `ภาพรวมชั้นบน · ${name}`, core, boundary, edges,
      overview: true, groups: v.province === null, center: null,
    }
  }

  let scope: G.Scope
  let center: number | null = null
  let title: string
  let key: string
  if (v.mode === 'province') {
    scope = G.scopeOfProvince(g, v.province)
    title = `ทั้งจังหวัด ${provinceName.value.get(v.province) ?? v.province}`
    key = `pv:${v.province}`
  } else {
    const around = G.scopeAround(g, v.start)
    scope = around.scope
    center = around.center
    title = center === null ? 'กลุ่มที่ไม่มีทางขึ้น' : `ผังใต้ ${g.nodes[center]!.name}`
    key = center === null ? `cp:${g.component[v.start]}` : `sc:${center}`
  }
  const core = new Set([...scope.core].filter((i) => showLeaf.value || g.nodes[i]!.kind !== 'leaf'))
  const boundary = new Set([...scope.boundary].filter((i) => showLeaf.value || g.nodes[i]!.kind !== 'leaf'))
  const shown = (i: number) => core.has(i) || boundary.has(i)
  const edges: DisplayEdge[] = []
  for (const e of G.edgesOfScope(g, scope)) {
    const edge = g.edges[e]!
    if (!shown(edge.a) || !shown(edge.b)) continue
    const bothUp = g.nodes[edge.a]!.kind === 'up' && g.nodes[edge.b]!.kind === 'up'
    const touchesBoundary = boundary.has(edge.a) || boundary.has(edge.b)
    edges.push({
      id: `e${e}`,
      a: edge.a,
      b: edge.b,
      classes: [bothUp ? 'up-up' : '', edge.manual ? 'manual' : '', touchesBoundary ? 'faded' : ''].filter(Boolean).join(' '),
      graphEdge: e,
    })
  }
  g.data.removed.forEach((r, k) => {
    if (shown(r[0]) && shown(r[1])) edges.push({ id: `r${k}`, a: r[0], b: r[1], classes: 'removed', removed: r })
  })
  return { key: `${key}:${showLeaf.value ? 1 : 0}`, title, core, boundary, edges, overview: false, groups: false, center }
})

/* ---------- รูป ป้าย ขนาด ---------- */
const LEVEL_SHAPE: Record<NodeLevel, string> = { rn: 'star', pn: 'rectangle', dn: 'diamond', other: 'triangle' }
const AG_COLOR = '#9ca3af'
const LEAF_COLOR = '#d1d5db'

function nodeColor(g: G.TopoGraph, n: G.GNode): string {
  if (n.kind === 'up') return NODE_LEVEL[n.level ?? 'other'].color
  if (n.kind === 'ag') return AG_COLOR
  if (n.kind === 'leaf') return LEAF_COLOR
  const topo = n.ring >= 0 ? g.data.rings[n.ring]![2] : null
  return (topo && TOPO_COLOR[topo]) || TOPO_COLOR_FALLBACK
}

function nodeLabel(g: G.TopoGraph, n: G.GNode, inOverview: boolean): string {
  if (inOverview && n.kind === 'up') return `${G.shortLabel(g, n)}\nCPE ${overview.value?.cpeCount.get(n.index) ?? 0}`
  return G.shortLabel(g, n)
}

/** กล่องรวมป้ายใต้รูป — ELK ต้องรู้ขนาดนี้ ไม่งั้นป้ายทับกัน */
function nodeBox(n: G.GNode, label: string) {
  const size = n.kind === 'up' ? (n.level === 'rn' ? 30 : 24) : n.kind === 'cpe' ? 16 : n.kind === 'ag' ? 12 : 8
  const lines = label.split('\n')
  const charW = n.kind === 'up' ? 6.8 : n.kind === 'leaf' ? 5 : 6.2
  const longest = Math.max(...lines.map((l) => l.length))
  const width = Math.min(190, Math.max(size + 10, longest * charW + 12))
  const height = size + 8 + lines.length * (n.kind === 'up' ? 14 : 12)
  return { size, width, height }
}

/* ---------- จัดผัง ---------- */
const shown = shallowRef<{ key: string; nodes: CanvasNode[]; edges: CanvasEdge[]; anchor: string | null } | null>(null)
const layoutBusy = ref(false)
const layoutError = ref<string | null>(null)
const layoutCache = new Map<string, Map<string, { x: number; y: number }>>()
let layoutToken = 0
const canvasRef = ref<InstanceType<typeof TopoGraphCanvas> | null>(null)

async function runLayout(d: Display) {
  const g = graph.value
  if (!g) return
  const token = ++layoutToken
  layoutError.value = null
  const ids = [...d.core, ...d.boundary]
  const boxes = new Map(ids.map((i) => {
    const label = nodeLabel(g, g.nodes[i]!, d.overview)
    return [i, { label, ...nodeBox(g.nodes[i]!, label) }]
  }))

  let positions = layoutCache.get(d.key)
  if (!positions) {
    layoutBusy.value = true
    try {
      // ภาพรวม: ชั้น = นับช่วงระหว่างโหนดชั้นบน (ov.depth) · เส้นระหว่างจุดชั้นเดียวกันไม่ใช้จัด (ยังวาด)
      // ไม่งั้น ELK ดันตัวหนึ่งลงแถวใหม่ทุกเส้น · ผังใต้โหนดใช้ rank เต็มตามเดิม
      const ov = overview.value!
      const rankOf = (i: number) => (d.overview ? ov.depth.get(i) ?? g.rank[i]! : g.rank[i]!)
      const plan: LayoutPlan = {
        node: (i) => ({ id: String(i), width: boxes.get(i)!.width, height: boxes.get(i)!.height, rank: rankOf(i) }),
        edges: (list) => (d.overview ? list.filter((e) => rankOf(e.a) !== rankOf(e.b)) : list).map(edgeOf),
        tops: (set, edges) => (d.overview ? topsOf(set, edges, rankOf) : []),
      }
      if (d.groups) {
        positions = await layoutByProvince(g, d, ids, plan, boxes)
      } else {
        const nodes = ids.map(plan.node)
        const edges = plan.edges(d.edges)
        positions = await layoutInWorker(nodes, edges, plan.tops(new Set(ids), edges))
        if (d.overview) positions = wrapRows(nodes, positions)
      }
      layoutCache.set(d.key, positions)
    } catch (err) {
      if (token === layoutToken) layoutError.value = errorMessage(err, 'จัดผังไม่สำเร็จ')
      return
    } finally {
      if (token === layoutToken) layoutBusy.value = false
    }
  }
  if (token !== layoutToken) return

  const groupId = (p: number | null) => `pv:${p ?? 'none'}`
  const groups: CanvasNode[] = !d.groups ? [] : [...new Set(ids.map((i) => g.nodes[i]!.province))].map((p) => ({
    id: groupId(p),
    label: p === null ? 'ไม่ระบุจังหวัด' : provinceName.value.get(p) ?? `จังหวัด ${p}`,
    shape: 'round-rectangle', color: '#64748b', size: 1, x: 0, y: 0, classes: 'group',
  }))
  const nodes: CanvasNode[] = [...groups, ...ids.map((i) => {
    const n = g.nodes[i]!
    const box = boxes.get(i)!
    const p = positions!.get(String(i)) ?? { x: 0, y: 0 }
    const comp = g.components[g.component[i]!]
    const classes = [
      `kind-${n.kind}`,
      d.boundary.has(i) ? 'faded' : '',
      n.manual ? 'manual' : '',
      comp && !comp.hasUp ? 'nouplink' : '',
    ].filter(Boolean).join(' ')
    return {
      id: `n${i}`,
      label: box.label,
      shape: n.kind === 'up' ? LEVEL_SHAPE[n.level ?? 'other'] : 'ellipse',
      color: nodeColor(g, n),
      size: box.size,
      // ELK ให้จุดกลางของกล่อง (รูป + ป้าย) — วางรูปไว้บนสุดของกล่อง ป้ายอยู่ข้างใต้
      x: p.x,
      y: p.y - box.height / 2 + box.size / 2,
      classes,
      parent: d.groups ? groupId(n.province) : undefined,
    }
  })]
  const edges: CanvasEdge[] = d.edges.map((e) => ({
    id: e.id, source: `n${e.a}`, target: `n${e.b}`, label: e.label, classes: e.classes,
  }))
  shown.value = { key: d.key, nodes, edges, anchor: !d.overview && d.center !== null ? `n${d.center}` : null }
  await nextTick()
  applyFocus()
}

/** ซูมไปหาสถานี/วงที่ค้น — เรียกซ้ำตอน canvas พร้อมครั้งแรก (cytoscape โหลดแยกก้อน อาจมาทีหลังผัง) */
function applyFocus() {
  const v = view.value
  if (v.mode === 'scope' && v.focus.length) canvasRef.value?.focusOn(v.focus.map((i) => `n${i}`))
}

const edgeOf = (e: DisplayEdge): LayoutEdge => ({ id: e.id, source: String(e.a), target: String(e.b) })

type LayoutPlan = {
  node: (i: number) => LayoutNode
  edges: (list: DisplayEdge[]) => LayoutEdge[]
  tops: (set: Set<number>, edges: LayoutEdge[]) => LayoutTop[]
}

/**
 * ภาพรวม: จุดที่ไม่มีเส้นจากชั้นบนกว่าในชุดนี้ = ยอดของชุด → ผูกกับรากล่องหนตามชั้นของตัวเอง
 * ไม่งั้น ELK วางไว้แถวแรก (เหนือ RN) — รวมยอดของกลุ่ม และในภาพรวมทั้งภาคคือ DN ที่ตัวแม่อยู่จังหวัดอื่น
 */
function topsOf(set: Set<number>, edges: LayoutEdge[], rankOf: (i: number) => number): LayoutTop[] {
  const below = new Set<number>()
  for (const e of edges) {
    const a = Number(e.source)
    const b = Number(e.target)
    below.add(rankOf(a) < rankOf(b) ? b : a)
  }
  return [...set].filter((i) => !below.has(i)).map((i) => ({ id: String(i), depth: rankOf(i) }))
}

/**
 * ภาพรวมทั้งภาค: จัดผังทีละจังหวัดแล้ววางกล่องเรียงเป็นตาราง
 * (จัดทีเดียวทั้งภาคได้แถบยาว 13,840 × 2,036 px ซูมให้เห็นทั้งหมดแล้วอ่านอะไรไม่ได้ — วัด 2026-12-10)
 * เส้นข้ามจังหวัดไม่ช่วยจัดผัง แต่ยังวาดตามจริง
 */
async function layoutByProvince(
  g: G.TopoGraph, d: Display, ids: number[], plan: LayoutPlan,
  boxes: Map<number, { width: number; height: number }>,
): Promise<LayoutPositions> {
  const byProvince = new Map<number | null, number[]>()
  for (const i of ids) {
    const p = g.nodes[i]!.province
    byProvince.set(p, [...(byProvince.get(p) ?? []), i])
  }
  const blocks = await Promise.all([...byProvince.values()].map(async (members) => {
    const set = new Set(members)
    const nodes = members.map(plan.node)
    const edges = plan.edges(d.edges.filter((e) => set.has(e.a) && set.has(e.b)))
    const pos = wrapRows(nodes, await layoutInWorker(nodes, edges, plan.tops(set, edges)))
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const i of members) {
      const p = pos.get(String(i))
      const b = boxes.get(i)!
      if (!p) continue
      minX = Math.min(minX, p.x - b.width / 2)
      maxX = Math.max(maxX, p.x + b.width / 2)
      minY = Math.min(minY, p.y - b.height / 2)
      maxY = Math.max(maxY, p.y + b.height / 2)
    }
    return { members, pos, minX, minY, w: maxX - minX, h: maxY - minY }
  }))
  // วางแบบชั้นวาง: กล่องสูงก่อน ซ้ายไปขวา ขึ้นแถวใหม่เมื่อเกินความกว้างเป้า (สัดส่วนราวจอ 1.7 : 1)
  // ช่องไฟเผื่อป้ายชื่อจังหวัดเหนือกล่อง
  const GAP = 240
  blocks.sort((a, b) => b.h - a.h || b.w - a.w)
  const area = blocks.reduce((sum, b) => sum + (b.w + GAP) * (b.h + GAP), 0)
  const target = Math.max(...blocks.map((b) => b.w), Math.sqrt(area * 1.7))
  const out: LayoutPositions = new Map()
  let x = 0
  let y = 0
  let rowH = 0
  for (const b of blocks) {
    if (x > 0 && x + b.w > target) {
      x = 0
      y += rowH + GAP
      rowH = 0
    }
    for (const i of b.members) {
      const p = b.pos.get(String(i))
      if (p) out.set(String(i), { x: p.x - b.minX + x, y: p.y - b.minY + y })
    }
    x += b.w + GAP
    rowH = Math.max(rowH, b.h)
  }
  return out
}

watch(display, (d) => {
  if (d) void runLayout(d)
})

/* ---------- เลือก · ไฮไลต์ · ถ้าล่ม ---------- */
type Selection = { type: 'node'; index: number } | { type: 'edge'; id: string } | null
const selection = shallowRef<Selection>(null)

watch(view, (v) => {
  selection.value = v.mode === 'scope' && v.select !== null ? { type: 'node', index: v.select } : null
})

function onSelect(id: string | null, type: 'node' | 'edge' | null) {
  if (!id || !type) selection.value = null
  else if (type === 'node') selection.value = { type: 'node', index: Number(id.slice(1)) }
  else selection.value = { type: 'edge', id }
}

function onOpen(id: string) {
  // ดับเบิลคลิกกล่องจังหวัดในภาพรวมทั้งภาค
  if (id.startsWith('pv:')) {
    const p = id.slice(3)
    if (p !== 'none') go({ province: p })
    return
  }
  const i = Number(id.slice(1))
  const d = display.value
  const n = graph.value?.nodes[i]
  if (!d || !n) return
  // ภาพรวม: เปิดผังใต้โหนด · ผังใต้โหนด: กดจุดจางแล้วย้ายไปผังของมัน
  if (d.overview || d.boundary.has(i) || (n.kind === 'up' && i !== d.center)) openNode(i)
}

const selectedNode = computed(() => {
  const s = selection.value
  const g = graph.value
  return s?.type === 'node' && g ? g.nodes[s.index] ?? null : null
})

const selectedEdge = computed(() => {
  const s = selection.value
  if (s?.type !== 'edge') return null
  return display.value?.edges.find((e) => e.id === s.id) ?? null
})

const paths = computed(() => {
  const g = graph.value
  const n = selectedNode.value
  if (!g || !n || n.kind === 'up') return []
  return G.uplinkPaths(g, n.index)
})

const topPath = computed(() => {
  const g = graph.value
  const n = selectedNode.value
  return g && n ? G.pathToTop(g, n.index) : null
})

const selectedComponent = computed(() => {
  const g = graph.value
  const n = selectedNode.value
  return g && n ? g.components[g.component[n.index]!] ?? null : null
})

type ImpactState = { label: string; nodes: Set<number>; edges: Set<number>; result: G.Impact }
const impact = shallowRef<ImpactState | null>(null)

function runImpactNode(i: number) {
  const g = graph.value
  if (!g) return
  impact.value = { label: `${g.nodes[i]!.name} ล่ม`, nodes: new Set([i]), edges: new Set(), result: G.impactOf(g, new Set([i])) }
}

function runImpactEdge(e: number) {
  const g = graph.value
  if (!g) return
  const edge = g.edges[e]!
  impact.value = {
    label: `เส้น ${g.nodes[edge.a]!.name} – ${g.nodes[edge.b]!.name} ขาด`,
    nodes: new Set(),
    edges: new Set([e]),
    result: G.impactOf(g, new Set(), new Set([e])),
  }
}

const impactOutside = computed(() => {
  const i = impact.value
  const d = display.value
  if (!i || !d) return 0
  return i.result.cpes.filter((k) => !d.core.has(k) && !d.boundary.has(k)).length
})

const IMPACT_SITE_LIMIT = 60

const dynamic = computed(() => {
  const g = graph.value
  const m = new Map<string, string>()
  if (!g) return m
  const add = (id: string, cls: string) => m.set(id, m.has(id) ? `${m.get(id)} ${cls}` : cls)
  const v = view.value
  if (v.mode === 'scope') for (const i of v.focus) add(`n${i}`, 'hl')
  for (const p of paths.value) {
    for (const i of p.nodes) add(`n${i}`, 'hl')
    for (const e of p.edges) add(`e${e}`, 'hl')
  }
  const imp = impact.value
  if (imp) {
    const affected = new Set(imp.result.affected)
    for (const i of imp.nodes) add(`n${i}`, 'failed')
    for (const e of imp.edges) add(`e${e}`, 'failed')
    for (const i of affected) add(`n${i}`, 'impact')
    for (const e of g.edges) {
      const a = affected.has(e.a) || imp.nodes.has(e.a)
      const b = affected.has(e.b) || imp.nodes.has(e.b)
      if (a && b && !imp.edges.has(e.index)) add(`e${e.index}`, 'impact')
    }
  }
  const s = selection.value
  if (s?.type === 'node') add(`n${s.index}`, 'sel')
  else if (s?.type === 'edge') add(s.id, 'sel')
  return m
})

/* ---------- ค้นหา ---------- */
const searchResults = computed(() => (graph.value ? G.searchGraph(graph.value, search.value) : []))

function pickResult(r: G.SearchResult) {
  const g = graph.value
  if (!g) return
  search.value = ''
  if (r.kind === 'site') {
    if (r.siteId) go({ site: r.siteId })
    else openNode(r.nodes[0]!)
  } else if (r.kind === 'ring') {
    go({ ring: g.data.rings[r.ring]![0] })
  } else {
    openNode(r.node)
  }
}

const KIND_LABEL: Record<G.GraphNodeKind, string> = {
  cpe: 'CPE',
  up: 'โหนดชั้นบน',
  ag: 'AG/AC (ทางผ่าน)',
  leaf: 'อุปกรณ์ปลายทาง',
}

function resultHint(r: G.SearchResult): string {
  if (r.kind === 'site') return r.nodes.length > 1 ? `สถานี · ${r.nodes.length} CPE` : 'สถานี'
  if (r.kind === 'ring') return 'วง'
  const n = graph.value?.nodes[r.node]
  return n?.kind === 'up' ? NODE_LEVEL[n.level ?? 'other'].short : KIND_LABEL[n?.kind ?? 'leaf']
}

/* ---------- ป้ายในแผงรายละเอียด ---------- */
function levelText(n: G.GNode): string {
  if (n.kind !== 'up') return KIND_LABEL[n.kind]
  const base = NODE_LEVEL[n.level ?? 'other'].label
  if (n.levelSource === 'rn-site') return `${base} (อนุมานจากที่ตั้งสถานี RN)`
  if (n.levelSource === 'manual') return `${base} (ตั้งด้วยมือ)`
  return base
}

const ringOf = (n: G.GNode) => (n.ring >= 0 ? graph.value?.data.rings[n.ring] ?? null : null)
const nodeName = (i: number) => graph.value?.nodes[i]?.name ?? ''
const legendTopos = RING_TOPOS
const nodeGlyph = (level: NodeLevel) => glyphPoints(
  ({ rn: 'star', pn: 'square', dn: 'diamond', other: 'triangle' } as const)[level],
)

const shownCounts = computed(() => {
  const d = display.value
  return d ? { nodes: d.core.size + d.boundary.size, edges: d.edges.length } : null
})

const provinceSize = computed(() => {
  const g = graph.value
  const p = currentProvince.value
  if (!g || p === null) return 0
  return g.nodes.filter((n) => n.province === p && g.adj[n.index]!.length > 0).length
})

const manualLinks = computed(() => graph.value?.edges.filter((e) => e.manual).length ?? 0)

/* ---------- เต็มจอ ---------- */
const wrap = ref<HTMLDivElement | null>(null)
const isFullscreen = ref(false)
const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled === true

async function toggleFullscreen() {
  const box = wrap.value
  if (!box) return
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await box.requestFullscreen()
  } catch {
    // บางบริบทไม่ยอมให้เข้าเต็มจอ — ยังใช้ขนาดปกติได้
  }
}

function onFullscreenChange() {
  isFullscreen.value = document.fullscreenElement !== null
  setTimeout(() => {
    canvasRef.value?.resize()
    canvasRef.value?.fit()
  }, 60)
}

onMounted(async () => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
  try {
    const [data, provinceRows] = await Promise.all([getTopologyGraph(), loadProvinces().catch(() => [])])
    provinces.value = provinceRows
    const g = G.buildGraph(data)
    overview.value = G.buildOverview(g)
    checks.value = G.dataChecks(g)
    graph.value = g
  } catch (err) {
    error.value = errorMessage(err, 'โหลดผังโครงข่ายไม่สำเร็จ')
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  disposeLayoutWorker()
})
</script>

<template>
  <AppLayout wide>
    <div ref="wrap" class="relative flex h-full w-full overflow-hidden bg-base-100">
      <!-- แผงควบคุม: จอกว้างเป็นแถบข้าง (ผังไม่ถูกบัง ดูทั้งผังได้เต็มพื้นที่) · จอแคบลอยทับ -->
      <aside
        v-if="panelOpen"
        class="absolute left-3 top-14 z-[800] flex max-h-[calc(100%-5rem)] w-80 max-w-[calc(100%-1.5rem)] flex-col gap-3 overflow-y-auto rounded-box border border-base-300 bg-base-100/95 p-3 text-sm shadow-lg lg:static lg:z-auto lg:max-h-none lg:max-w-none lg:shrink-0 lg:rounded-none lg:border-y-0 lg:border-l-0 lg:bg-base-100 lg:shadow-none"
      >
        <div>
          <h1 class="font-semibold">ผังโครงข่าย</h1>
          <div class="flex gap-3 text-xs opacity-70">
            <RouterLink to="/rings" class="link link-hover">← รายการวง</RouterLink>
            <RouterLink to="/rings/map" class="link link-hover">แผนที่รวม</RouterLink>
          </div>
        </div>

        <label class="flex flex-col">
          <span class="mb-1 block text-xs opacity-70">ค้นหารหัสสถานี วง หรือโหนด</span>
          <input v-model="search" type="search" class="input input-bordered input-sm w-full" placeholder="เช่น CMI0072 · DN-CMI0072">
        </label>
        <ul v-if="searchResults.length" class="-mt-2 flex max-h-64 flex-col overflow-y-auto rounded-field border border-base-300">
          <li v-for="(r, k) in searchResults" :key="k">
            <button type="button" class="flex w-full justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-base-200" @click="pickResult(r)">
              <span class="break-all font-mono">{{ r.label }}</span>
              <span class="shrink-0 opacity-60">{{ resultHint(r) }}</span>
            </button>
          </li>
        </ul>
        <p v-else-if="search.trim().length >= 2 && graph" class="-mt-2 text-xs opacity-60">ไม่พบใน Topology</p>

        <div class="flex flex-col gap-2 border-t border-base-300 pt-2">
          <p class="font-medium">{{ display?.title ?? (view.mode === 'missing' ? 'ไม่พบ' : '…') }}</p>
          <div class="flex flex-wrap items-end gap-2">
            <label class="flex flex-1 flex-col">
              <span class="mb-1 block text-xs opacity-70">จังหวัด</span>
              <select v-model="provinceModel" class="select select-bordered select-sm w-full">
                <option value="">ทุกจังหวัด</option>
                <option v-for="p in provinceOptions" :key="p.id" :value="String(p.id)">{{ p.nameTh }}</option>
              </select>
            </label>
            <button v-if="view.mode !== 'overview'" type="button" class="btn btn-sm" @click="go(currentProvince ? { province: String(currentProvince) } : {})">
              ภาพรวม
            </button>
          </div>
          <template v-if="currentProvince !== null">
            <button
              v-if="view.mode !== 'province'"
              type="button"
              class="btn btn-ghost btn-xs self-start"
              @click="go({ province: String(currentProvince), all: '1' })"
            >
              กางทั้งจังหวัด ({{ provinceSize.toLocaleString() }} จุด)
            </button>
            <p v-if="provinceSize > BIG_LAYOUT && view.mode !== 'province'" class="-mt-1 text-xs opacity-60">
              จุดเยอะ จัดผังใช้เวลาราว 1–3 วินาที และต้องซูมดูเอง
            </p>
          </template>
          <label class="label cursor-pointer justify-start gap-2 p-0 text-xs">
            <input v-model="showLeaf" type="checkbox" class="checkbox checkbox-xs">
            แสดงอุปกรณ์ปลายทาง (Clock GPS · 5G · EV)
          </label>
          <p v-if="shownCounts" class="text-xs opacity-60">
            แสดง {{ shownCounts.nodes.toLocaleString() }} จุด · {{ shownCounts.edges.toLocaleString() }} เส้น
            <template v-if="display?.groups"> · ดับเบิลคลิกกล่องจังหวัดเพื่อดูจังหวัดนั้น หรือโหนดเพื่อเปิดผังใต้โหนด</template>
            <template v-else-if="display?.overview"> · ดับเบิลคลิกโหนดเพื่อเปิดผังใต้โหนด</template>
            <template v-else> · จุดจาง = นอกผังนี้ ดับเบิลคลิกเพื่อไปผังของมัน</template>
          </p>
        </div>

        <!-- คำอธิบายสัญลักษณ์ -->
        <div class="flex flex-col gap-1 border-t border-base-300 pt-2 text-xs">
          <span v-for="level in NODE_LEVELS" :key="level" class="flex items-center gap-1.5">
            <svg viewBox="-10 -10 20 20" class="size-3.5" aria-hidden="true">
              <polygon :points="nodeGlyph(level)" :fill="NODE_LEVEL[level].color" />
            </svg>
            {{ NODE_LEVEL[level].label }}
          </span>
          <span class="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            <span v-for="t in legendTopos" :key="t" class="flex items-center gap-1">
              <span class="inline-block size-3 rounded-full" :style="{ background: TOPO_COLOR[t] }" />
              CPE {{ TOPO_LABEL[t] }}
            </span>
          </span>
          <span class="flex items-center gap-1.5">
            <span class="inline-block size-3 rounded-full border border-gray-700" :style="{ background: AG_COLOR }" />
            AG/AC (ทางผ่าน)
            <span class="ml-2 inline-block size-2 rounded-full" :style="{ background: LEAF_COLOR }" />
            ปลายทาง
          </span>
          <span class="flex items-center gap-1.5">
            <span class="inline-block w-6 border-t-2 border-dashed border-slate-400" /> ต่อกันผ่านสาย CPE/AG (ภาพรวม)
          </span>
          <span class="flex items-center gap-1.5">
            <span class="inline-block w-6 border-t-2 border-dashed border-purple-600" /> เส้นแก้ด้วยมือ
            <span class="ml-2 inline-block w-6 border-t-2 border-dotted border-red-500" /> เส้นที่ตัดด้วยมือ
          </span>
          <span class="flex items-center gap-1.5">
            <span class="inline-block size-3 rounded-full border-2 border-red-600" /> กลุ่มไม่มีทางขึ้น
          </span>
        </div>

        <!-- ตรวจข้อมูล -->
        <details v-if="checks" class="border-t border-base-300 pt-2 text-xs">
          <summary class="cursor-pointer font-medium">ตรวจข้อมูล Topology</summary>
          <div class="mt-2 flex flex-col gap-2">
            <div>
              <p>กลุ่มที่ไม่มีทางขึ้น (ไม่มีโหนดชั้นบนเลย) <b>{{ checks.noUplink.length }}</b> กลุ่ม</p>
              <ul class="ml-3 list-disc">
                <li v-for="c in checks.noUplink" :key="c.component">
                  <button type="button" class="link link-hover font-mono" @click="openNode(c.nodes[0]!)">
                    {{ c.nodes.map(nodeName).join(' – ') }}
                  </button>
                </li>
              </ul>
            </div>
            <div>
              <p>กลุ่มที่ขึ้นไม่ถึง RN ในข้อมูล SVG <b>{{ checks.noRn.length }}</b> กลุ่ม — ยอดคือ:</p>
              <ul class="ml-3 list-disc">
                <li v-for="c in checks.noRn" :key="c.component">
                  <button type="button" class="link link-hover break-all text-left font-mono" @click="openNode(c.tops[0]!)">
                    {{ c.tops.map(nodeName).join(' / ') }}
                  </button>
                  <span class="opacity-60"> ({{ c.size.toLocaleString() }} จุด)</span>
                </li>
              </ul>
            </div>
            <div>
              <p>โหนดชั้นบนที่ไม่มีเส้นใน SVG (มาจากไฟล์ ring อย่างเดียว · ไม่วาด) <b>{{ checks.isolatedUps.length }}</b> ตัว</p>
              <p class="max-h-24 overflow-y-auto break-all font-mono opacity-70">{{ checks.isolatedUps.map(nodeName).join(' · ') }}</p>
            </div>
            <div>
              <p>เพิ่มด้วยมือแต่ยังไม่ได้ต่อเส้น <b>{{ checks.unlinkedManual.length }}</b> ตัว</p>
              <p v-if="checks.unlinkedManual.length" class="break-all font-mono opacity-70">{{ checks.unlinkedManual.map(nodeName).join(' · ') }}</p>
            </div>
            <p>
              อุปกรณ์ที่ไม่มีตาราง: AG/AC {{ checks.ag }} · ปลายทาง {{ checks.leaf }}
              · เส้นแก้ด้วยมือ {{ manualLinks }} · เส้นที่ตัดด้วยมือ {{ graph?.data.removed.length ?? 0 }}
            </p>
          </div>
        </details>

        <p class="border-t border-base-300 pt-2 text-xs opacity-70">
          เส้นมาจากไฟล์ Topology SVG (+ ที่แก้ด้วยมือ) บอกว่าอะไรต่อกับอะไร แต่ไม่ได้บอกว่าตอนนี้สัญญาณวิ่งเส้นไหน
          หรือสายจริงยังใช้ได้หรือไม่
        </p>
      </aside>

      <div class="relative min-w-0 flex-1">
        <TopoGraphCanvas
          v-if="shown"
          ref="canvasRef"
          :nodes="shown.nodes"
          :edges="shown.edges"
          :dynamic="dynamic"
          :anchor="shown.anchor"
          @select="onSelect"
          @open="onOpen"
          @ready="applyFocus"
        />

        <button
          type="button"
          class="btn btn-sm absolute left-3 top-3 z-[810] shadow-lg"
          :aria-expanded="panelOpen"
          @click="panelOpen = !panelOpen"
        >
          {{ panelOpen ? 'ซ่อนแผง' : 'แสดงแผง' }}
        </button>

        <div class="absolute right-3 top-3 z-[800] flex gap-2">
          <button type="button" class="btn btn-sm shadow-lg" @click="canvasRef?.fit()">ดูทั้งผัง</button>
          <button v-if="canFullscreen" type="button" class="btn btn-sm shadow-lg" @click="toggleFullscreen">
            {{ isFullscreen ? '⤡ ย่อ' : '⤢ เต็มจอ' }}
          </button>
        </div>

        <!-- รายละเอียดที่เลือก + ถ้าล่ม -->
        <aside
          v-if="selectedNode || selectedEdge || impact"
          class="absolute bottom-6 right-3 z-[800] flex max-h-[65%] w-80 max-w-[calc(100%-1.5rem)] flex-col gap-2 overflow-y-auto rounded-box border border-base-300 bg-base-100/95 p-3 text-sm shadow-lg"
        >
          <template v-if="selectedNode && graph">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="break-all font-mono font-medium">{{ selectedNode.name }}</p>
                <p class="text-xs opacity-70">{{ levelText(selectedNode) }}<template v-if="selectedNode.manual"> · เพิ่มด้วยมือ</template></p>
              </div>
              <button type="button" class="btn btn-ghost btn-xs" aria-label="ปิดรายละเอียด" @click="selection = null">✕</button>
            </div>

            <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <template v-if="G.siteCodeOf(graph, selectedNode)">
                <dt class="opacity-60">สถานี</dt>
                <dd>
                  <RouterLink v-if="G.siteIdOf(graph, selectedNode)" :to="`/sites/${G.siteIdOf(graph, selectedNode)}/edit`" class="link link-hover font-mono">
                    {{ G.siteCodeOf(graph, selectedNode) }}
                  </RouterLink>
                  <span v-else class="font-mono">{{ G.siteCodeOf(graph, selectedNode) }} <span class="opacity-60">(ไม่มีในทะเบียน)</span></span>
                </dd>
              </template>
              <template v-if="selectedNode.province !== null">
                <dt class="opacity-60">จังหวัด</dt>
                <dd>{{ provinceName.get(selectedNode.province) ?? selectedNode.province }}</dd>
              </template>
              <template v-if="ringOf(selectedNode)">
                <dt class="opacity-60">วง</dt>
                <dd class="flex flex-wrap items-center gap-1">
                  <RouterLink :to="`/rings/${ringOf(selectedNode)![0]}`" class="link link-hover font-mono">{{ ringOf(selectedNode)![1] }}</RouterLink>
                  <span v-if="ringOf(selectedNode)![2]" class="badge badge-xs" :class="TOPO_BADGE[ringOf(selectedNode)![2]!]">
                    {{ TOPO_LABEL[ringOf(selectedNode)![2]!] ?? ringOf(selectedNode)![2] }}
                  </span>
                </dd>
              </template>
              <dt class="opacity-60">เส้นที่ต่อ</dt>
              <dd>{{ graph.adj[selectedNode.index]!.length }}</dd>
            </dl>

            <RouterLink
              v-if="canEditTopology && selectedNode.kind === 'cpe' && G.siteIdOf(graph, selectedNode)"
              :to="{ path: '/rings/manage', query: { site: G.siteIdOf(graph, selectedNode) } }"
              class="btn btn-outline btn-xs w-fit"
            >จัดการการเชื่อมต่อ →</RouterLink>

            <div v-if="selectedNode.kind !== 'up'" class="text-xs">
              <p class="font-medium">ทางขึ้น (ไฮไลต์สีน้ำเงิน)</p>
              <ul v-if="paths.length" class="ml-3 list-disc">
                <li v-for="p in paths" :key="p.up">
                  <button type="button" class="link link-hover break-all text-left font-mono" @click="openNode(p.up)">{{ nodeName(p.up) }}</button>
                  <span class="opacity-60"> · {{ p.hops }} ช่วง<template v-if="p.nodes.some((k) => graph!.nodes[k]!.kind === 'ag')"> ผ่าน AG</template></span>
                </li>
              </ul>
              <p v-else class="text-error">ไม่มีทางขึ้น — กลุ่มนี้ไม่มีโหนดชั้นบนเลย</p>
            </div>

            <div v-if="topPath && topPath.nodes.length > 1" class="text-xs">
              <p class="font-medium">ขึ้นถึงยอดผ่าน</p>
              <p class="break-all font-mono opacity-80">
                {{ topPath.nodes.filter((k) => graph!.nodes[k]!.kind === 'up').map(nodeName).join(' → ') }}
              </p>
              <p v-if="selectedComponent && !selectedComponent.hasRn" class="opacity-60">
                กลุ่มนี้ขึ้นไม่ถึง RN ในข้อมูล SVG — ยอดคือโหนดระดับสูงสุดของกลุ่ม
              </p>
            </div>

            <div class="flex flex-wrap gap-2">
              <button
                v-if="selectedNode.kind === 'up' && selectedNode.index !== display?.center"
                type="button"
                class="btn btn-primary btn-sm"
                @click="openNode(selectedNode.index)"
              >
                เปิดผังใต้โหนดนี้
              </button>
              <button
                v-else-if="selectedNode.kind !== 'up' && display && (display.overview || display.boundary.has(selectedNode.index) || view.mode === 'province')"
                type="button"
                class="btn btn-sm"
                @click="openNode(selectedNode.index)"
              >
                ไปผังของจุดนี้
              </button>
              <button type="button" class="btn btn-error btn-outline btn-sm" @click="runImpactNode(selectedNode.index)">
                ถ้าตัวนี้ล่ม
              </button>
            </div>
          </template>

          <template v-else-if="selectedEdge && graph">
            <div class="flex items-start justify-between gap-2">
              <p class="break-all font-mono text-xs font-medium">
                {{ nodeName(selectedEdge.a) }}<br>– {{ nodeName(selectedEdge.b) }}
              </p>
              <button type="button" class="btn btn-ghost btn-xs" aria-label="ปิดรายละเอียด" @click="selection = null">✕</button>
            </div>
            <p v-if="selectedEdge.overviewEdge" class="text-xs opacity-70">
              {{ selectedEdge.overviewEdge.direct ? 'ต่อกันตรง' : `ต่อกันผ่านสาย CPE/AG อย่างน้อย ${selectedEdge.overviewEdge.via} จุด` }}
            </p>
            <p v-else-if="selectedEdge.removed" class="text-xs opacity-70">
              เส้นจาก SVG #{{ selectedEdge.removed[2] }} ที่ถูกตัดด้วยมือ (รายการแก้ #{{ selectedEdge.removed[3] }}) — ไม่นับในผัง
            </p>
            <p v-else-if="selectedEdge.graphEdge !== undefined" class="text-xs opacity-70">
              <template v-if="graph.edges[selectedEdge.graphEdge]!.manual">เพิ่มด้วยมือ (รายการแก้ #{{ graph.edges[selectedEdge.graphEdge]!.id }})</template>
              <template v-else>จากไฟล์ SVG (เส้น #{{ graph.edges[selectedEdge.graphEdge]!.id }})</template>
            </p>
            <div class="flex flex-wrap gap-2">
              <template v-if="selectedEdge.overviewEdge">
                <button type="button" class="btn btn-sm" @click="openNode(selectedEdge.a)">ผังของ {{ NODE_LEVEL[graph.nodes[selectedEdge.a]!.level ?? 'other'].short }} บน</button>
                <button type="button" class="btn btn-sm" @click="openNode(selectedEdge.b)">ผังของอีกฝั่ง</button>
              </template>
              <button
                v-if="selectedEdge.graphEdge !== undefined"
                type="button"
                class="btn btn-error btn-outline btn-sm"
                @click="runImpactEdge(selectedEdge.graphEdge)"
              >
                ถ้าเส้นนี้ขาด
              </button>
            </div>
          </template>

          <div v-if="impact" class="flex flex-col gap-1 rounded-box border border-error/40 bg-error/5 p-2 text-xs">
            <div class="flex items-start justify-between gap-2">
              <p class="font-medium">ถ้า {{ impact.label }}</p>
              <button type="button" class="btn btn-ghost btn-xs" @click="impact = null">ล้างผล</button>
            </div>
            <p v-if="impact.result.cpes.length === 0">ไม่กระทบ CPE — ทุกตัวยังมีทางขึ้นอื่น</p>
            <p v-else>
              กระทบ <b>{{ impact.result.cpes.length.toLocaleString() }}</b> CPE
              ใน <b>{{ impact.result.sites.length.toLocaleString() }}</b> สถานี
              · {{ impact.result.rings.length.toLocaleString() }} วง (สีแดง)
              <template v-if="impactOutside"> · อยู่นอกผังนี้ {{ impactOutside.toLocaleString() }} CPE</template>
            </p>
            <ul v-if="impact.result.sites.length" class="flex flex-wrap gap-1">
              <li v-for="s in impact.result.sites.slice(0, IMPACT_SITE_LIMIT)" :key="s.code">
                <RouterLink v-if="s.siteId" :to="`/sites/${s.siteId}/edit`" class="badge badge-ghost badge-sm font-mono">{{ s.code }}</RouterLink>
                <span v-else class="badge badge-ghost badge-sm font-mono">{{ s.code }}</span>
              </li>
              <li v-if="impact.result.sites.length > IMPACT_SITE_LIMIT" class="opacity-60">
                และอีก {{ (impact.result.sites.length - IMPACT_SITE_LIMIT).toLocaleString() }} สถานี
              </li>
            </ul>
            <p class="opacity-60">คิดจากเส้นใน SVG ทั้งภาค รวมทางอ้อม — ไม่รู้ว่าสายจริงตอนนี้ใช้ได้หรือไม่</p>
          </div>
        </aside>

        <div
          v-if="view.mode === 'scope' && view.focusLabel"
          class="badge badge-info absolute bottom-6 left-1/2 z-[790] -translate-x-1/2 gap-2 shadow"
        >
          ไฮไลต์ {{ view.focusLabel }}
        </div>

        <div v-if="loading || layoutBusy" class="absolute inset-0 z-[790] flex items-center justify-center bg-base-100/50">
          <div class="flex flex-col items-center gap-2">
            <span class="loading loading-spinner loading-lg opacity-70" />
            <span class="text-xs opacity-70">{{ loading ? 'กำลังโหลดโครงข่าย…' : 'กำลังจัดผัง…' }}</span>
          </div>
        </div>
        <div
          v-if="error || layoutError || view.mode === 'missing'"
          class="alert absolute left-1/2 top-16 z-[820] w-auto max-w-[90%] -translate-x-1/2 text-sm"
          :class="error || layoutError ? 'alert-error' : 'alert-warning'"
        >
          <span>{{ error ?? layoutError ?? (view.mode === 'missing' ? view.message : '') }}</span>
          <button v-if="view.mode === 'missing'" type="button" class="btn btn-sm" @click="go({})">ไปภาพรวม</button>
        </div>
      </div>
    </div>
  </AppLayout>
</template>
