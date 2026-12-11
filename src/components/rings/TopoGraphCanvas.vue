<script lang="ts">
/**
 * ตัววาดผังโครงข่ายด้วย Cytoscape.js (canvas) — ตำแหน่งมาจากผู้เรียก (จัดด้วย ELK แล้ว)
 *
 * ผู้เรียกคุมการเลือกเอง: แตะจุด/เส้นแล้วส่ง select ขึ้นไป · สีไฮไลต์/เลือกส่งลงมาทาง dynamic
 * ลากย้ายจุดได้แต่ไม่จำตำแหน่ง (ผู้ใช้ตกลง 2026-12-10)
 */
export type CanvasNode = {
  id: string
  label: string
  /** ellipse · star · rectangle · diamond · triangle */
  shape: string
  color: string
  /** ขนาดรูป (px ที่ซูม 1) */
  size: number
  x: number
  y: number
  /** class ประจำตัว เช่น kind-up · faded · manual · group (กล่องจังหวัด) */
  classes: string
  /** id ของกล่องที่ครอบ (กล่องจังหวัดในภาพรวมทั้งภาค) */
  parent?: string
}

export type CanvasEdge = {
  id: string
  source: string
  target: string
  label?: string
  classes: string
}
</script>

<script setup lang="ts">
// โหลด cytoscape (≈ 430 KB) แยกก้อนตอนเปิดผัง — ใช้เฉพาะชนิดตอน compile
import type cytoscape from 'cytoscape'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'

const props = defineProps<{
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  /** class ที่เปลี่ยนบ่อย (เลือก · ไฮไลต์ · ถ้าล่ม) — id → class คั่นด้วยช่องว่าง */
  dynamic: Map<string, string>
  /**
   * จุดเริ่มดู — ถ้าดูทั้งผังแล้วเล็กจนอ่านป้ายไม่ได้ ให้เปิดที่จุดนี้ (ไว้บนกลางจอ) ด้วยซูมที่อ่านได้แทน
   * ผังใต้โหนดส่งโหนดยอดมา · ภาพรวมไม่ส่ง (ดูทั้งผังเสมอ)
   */
  anchor?: string | null
}>()

const emit = defineEmits<{
  select: [id: string | null, type: 'node' | 'edge' | null]
  open: [id: string]
  /** วาดครั้งแรกเสร็จ (หลังโหลด cytoscape) */
  ready: []
}>()

const el = ref<HTMLDivElement | null>(null)
const cy = shallowRef<cytoscape.Core | null>(null)
const baseClass = new Map<string, string>()

const STYLE: cytoscape.StylesheetJson = [
  {
    selector: 'node',
    style: {
      shape: 'data(shape)' as never,
      width: 'data(size)',
      height: 'data(size)',
      'background-color': 'data(color)',
      'border-width': 1.5,
      'border-color': '#ffffff',
      label: 'data(label)',
      'font-size': 10,
      'text-valign': 'bottom',
      'text-halign': 'center',
      'text-margin-y': 3,
      color: '#111827',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.8,
      'text-background-padding': '1px',
      'text-wrap': 'wrap',
      'text-max-width': '180px',
      'min-zoomed-font-size': 6,
    },
  },
  { selector: 'node.kind-up', style: { 'font-size': 11, 'font-weight': 'bold', 'border-width': 2 } },
  { selector: 'node.kind-ag', style: { 'border-color': '#374151', 'font-size': 9 } },
  { selector: 'node.kind-leaf', style: { 'font-size': 8, color: '#6b7280' } },
  { selector: 'node.faded', style: { opacity: 0.4 } },
  { selector: 'node.manual', style: { 'border-color': '#9333ea', 'border-style': 'dashed', 'border-width': 3 } },
  { selector: 'node.nouplink', style: { 'border-color': '#dc2626', 'border-width': 2 } },
  {
    selector: 'node.hl',
    style: { 'border-color': '#1d4ed8', 'border-width': 4, 'z-index': 20, opacity: 1 },
  },
  {
    selector: 'node.impact',
    style: { 'background-color': '#dc2626', 'border-color': '#7f1d1d', 'border-width': 2, 'z-index': 15, opacity: 1 },
  },
  {
    selector: 'node.failed',
    style: { 'background-color': '#111827', 'border-color': '#dc2626', 'border-width': 4, 'z-index': 25, opacity: 1 },
  },
  {
    selector: 'node.sel',
    style: { 'overlay-color': '#2563eb', 'overlay-opacity': 0.25, 'overlay-padding': 7, 'z-index': 30, opacity: 1 },
  },
  {
    selector: 'edge',
    style: {
      width: 1.5,
      'line-color': '#9ca3af',
      'curve-style': 'straight',
      'font-size': 9,
      color: '#475569',
      'text-background-color': '#ffffff',
      'text-background-opacity': 0.8,
      'min-zoomed-font-size': 7,
    },
  },
  { selector: 'edge[label]', style: { label: 'data(label)' } },
  { selector: 'edge.up-up', style: { 'line-color': '#475569', width: 2.5 } },
  { selector: 'edge.via', style: { 'line-style': 'dashed', 'line-color': '#94a3b8', width: 1.5 } },
  { selector: 'edge.manual', style: { 'line-color': '#9333ea', 'line-style': 'dashed', width: 3 } },
  { selector: 'edge.removed', style: { 'line-color': '#ef4444', 'line-style': 'dotted', width: 2, opacity: 0.7 } },
  { selector: 'edge.faded', style: { opacity: 0.35 } },
  { selector: 'edge.hl', style: { 'line-color': '#1d4ed8', width: 4, 'z-index': 20, opacity: 1 } },
  { selector: 'edge.impact', style: { 'line-color': '#f87171', width: 3, opacity: 1 } },
  { selector: 'edge.failed', style: { 'line-color': '#dc2626', 'line-style': 'dashed', width: 5, opacity: 1, 'z-index': 25 } },
  { selector: 'edge.sel', style: { 'overlay-color': '#2563eb', 'overlay-opacity': 0.25, 'overlay-padding': 5, 'z-index': 30 } },
  {
    // กล่องจังหวัด (compound) — ขนาดตามลูกอัตโนมัติ ป้ายใหญ่ให้เห็นตอนซูมออกสุด
    selector: 'node.group',
    style: {
      'background-color': '#64748b',
      'background-opacity': 0.05,
      'border-width': 1.5,
      'border-style': 'dashed',
      'border-color': '#94a3b8',
      padding: '40px',
      'font-size': 56,
      'font-weight': 'bold',
      color: '#334155',
      'text-valign': 'top',
      'text-halign': 'center',
      'text-margin-y': -10,
      'text-background-opacity': 0,
      'text-max-width': '2000px',
      'min-zoomed-font-size': 0,
    },
  },
]

function rebuild() {
  const c = cy.value
  if (!c) return
  c.startBatch()
  c.elements().remove()
  baseClass.clear()
  const elements: cytoscape.ElementDefinition[] = []
  for (const n of props.nodes) {
    baseClass.set(n.id, n.classes)
    elements.push({
      group: 'nodes',
      data: { id: n.id, label: n.label, shape: n.shape, color: n.color, size: n.size, ...(n.parent ? { parent: n.parent } : {}) },
      position: { x: n.x, y: n.y },
      classes: n.classes,
    })
  }
  for (const e of props.edges) {
    baseClass.set(e.id, e.classes)
    elements.push({
      group: 'edges',
      data: { id: e.id, source: e.source, target: e.target, ...(e.label ? { label: e.label } : {}) },
      classes: e.classes,
    })
  }
  c.add(elements)
  c.endBatch()
  applyDynamic()
  start()
}

/** อ่านป้ายได้ราวซูมนี้ขึ้นไป (ป้าย 10–11px × ซูม ≥ 6px) */
const READABLE_ZOOM = 0.6

/** มุมมองแรกหลังวาด: ดูทั้งผัง — ถ้าเล็กเกินอ่านและมีจุดเริ่ม ไปที่จุดเริ่มแทน */
function start() {
  const c = cy.value
  if (!c) return
  fit()
  const anchor = props.anchor ? c.getElementById(props.anchor) : null
  if (!anchor || anchor.empty() || c.zoom() >= READABLE_ZOOM) return
  c.zoom(0.85)
  const p = anchor.renderedPosition()
  c.panBy({ x: c.width() / 2 - p.x, y: 90 - p.y })
}

function applyDynamic() {
  const c = cy.value
  if (!c) return
  c.batch(() => {
    c.elements().forEach((ele) => {
      const id = ele.id()
      const dyn = props.dynamic.get(id)
      ele.classes(dyn ? `${baseClass.get(id) ?? ''} ${dyn}` : baseClass.get(id) ?? '')
    })
  })
}

function fit() {
  const c = cy.value
  if (!c || c.elements().length === 0) return
  c.fit(undefined, 40)
  // ผังเล็กอย่าซูมเกินจนตัวใหญ่ล้นจอ
  if (c.zoom() > 1.4) {
    c.zoom(1.4)
    c.center()
  }
}

/** ซูมไปหาจุด/เส้นชุดหนึ่ง */
function focusOn(ids: string[]) {
  const c = cy.value
  if (!c || ids.length === 0) return
  const eles = c.collection()
  for (const id of ids) {
    const ele = c.getElementById(id)
    if (ele.nonempty()) eles.merge(ele)
  }
  if (eles.empty()) return
  c.fit(eles, 80)
  if (c.zoom() > 1.4) {
    c.zoom(1.4)
    c.center(eles)
  }
}

function resize() {
  cy.value?.resize()
}

defineExpose({ fit, focusOn, resize, start })

let disposed = false

onMounted(async () => {
  const { default: cytoscape } = await import('cytoscape')
  if (!el.value || disposed) return
  const c = cytoscape({
    container: el.value,
    style: STYLE,
    layout: { name: 'preset' },
    minZoom: 0.02,
    maxZoom: 4,
    boxSelectionEnabled: false,
    autounselectify: true,
    pixelRatio: 'auto',
  })
  // แตะกล่องจังหวัด = แตะพื้น · ดับเบิลคลิกกล่อง = เปิดจังหวัดนั้น (ผู้เรียกตัดสินจาก id)
  c.on('tap', 'node', (e) => emit('select', e.target.hasClass('group') ? null : e.target.id(), e.target.hasClass('group') ? null : 'node'))
  c.on('tap', 'edge', (e) => emit('select', e.target.id(), 'edge'))
  c.on('tap', (e) => {
    if (e.target === c) emit('select', null, null)
  })
  c.on('dbltap', 'node', (e) => emit('open', e.target.id()))
  cy.value = c
  rebuild()
  // แผงข้างซ่อน/แสดง หรือหมุนจอ — ให้ canvas รู้ขนาดใหม่
  resizeObserver = new ResizeObserver(() => c.resize())
  resizeObserver.observe(el.value)
  emit('ready')
})

let resizeObserver: ResizeObserver | null = null

onBeforeUnmount(() => {
  disposed = true
  resizeObserver?.disconnect()
  cy.value?.destroy()
  cy.value = null
})

watch(() => [props.nodes, props.edges], rebuild)
watch(() => props.dynamic, applyDynamic)
</script>

<template>
  <div ref="el" class="h-full w-full" />
</template>
