<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { DiagramBox, MemberBox, RingDiagramModel } from '@/lib/ring-diagram'
import type { RingStation } from '@/services/rings.api'
import type { TicketCompare } from '@/lib/ticket-compare'
import type { SiteTicketCount } from '@/services/tickets.api'
import RingDiagramBox from './RingDiagramBox.vue'

/**
 * วาดแผนภาพวงแบบกล่องเรียงเป็นงู (แถวคู่ซ้าย→ขวา แถวคี่ขวา→ซ้าย) ตามรูปตัวอย่างของผู้ใช้
 * `Topo/Topo Graph Ex1.png` · `Ex2.png` — กิ่ง (Spur) ห้อยใต้กล่องที่แตกออกไป
 *
 * กล่องเป็น HTML ปกติ (ข้อความหลายบรรทัด ธีมสว่าง/มืด แคปหน้าจอได้ตรงตามที่เห็น)
 * เส้นลูกศรเป็น SVG ที่คำนวณจากตำแหน่งกล่องจริงหลังวาดเสร็จ
 * เส้นเลี้ยวลงแถวถัดไปวิ่งในช่องข้าง (gutter) จึงไม่ทับกล่อง Spur ที่อยู่ใต้กล่องปลายแถว
 */
const props = defineProps<{
  model: RingDiagramModel
  stations: Record<string, RingStation>
  /** null = ไม่แสดง Ticket · Map = จำนวนต่อ siteId (ไม่มีในแผนที่ = 0 ใบ) */
  tickets: Map<string, SiteTicketCount & { compare?: TicketCompare }> | null
  months: number
  selectedSiteId: string | null
}>()
const emit = defineEmits<{ select: [siteId: string] }>()

const CARD_W = 200
const GAP_X = 44
const GUTTER = 30
/** ความสูงจากขอบบนกล่องถึงเส้นลูกศร — แนวเดียวกับบรรทัดรหัสสถานี */
const ARROW_Y = 30
const MAX_COLS = 6

const markerId = `ring-arrow-${useId()}`
const root = ref<HTMLDivElement | null>(null)
const grid = ref<HTMLDivElement | null>(null)
const width = ref(0)

const cols = computed(() => {
  const usable = width.value - 2 * GUTTER + GAP_X
  return Math.max(1, Math.min(MAX_COLS, Math.floor(usable / (CARD_W + GAP_X))))
})

type Item = { key: string; box: DiagramBox | null }
const items = computed<Item[]>(() => [
  ...props.model.main.map((box) => ({ key: box.key, box })),
  ...(props.model.openEnd ? [{ key: 'open-end', box: null }] : []),
])

/** แถวคู่วางซ้ายไปขวา แถวคี่ขวาไปซ้าย — เลี้ยวลงที่ฝั่งเดียวกันเสมอ */
const placed = computed(() => items.value.map((item, i) => {
  const row = Math.floor(i / cols.value)
  const j = i % cols.value
  const col = row % 2 === 0 ? j : cols.value - 1 - j
  return { ...item, row, col }
}))

const branchesOf = (key: string): MemberBox[] => props.model.branches[key] ?? []

const siteIdOf = (box: DiagramBox) => (box.type === 'member' ? box.member.siteId : box.siteId)
const stationOf = (box: DiagramBox) => {
  const id = siteIdOf(box)
  return id ? props.stations[id] : undefined
}
const ticketOf = (box: DiagramBox): (SiteTicketCount & { compare?: TicketCompare }) | null | undefined => {
  const id = siteIdOf(box)
  if (!props.tickets || !id) return undefined
  return props.tickets.get(id) ?? null
}
function select(box: DiagramBox) {
  const id = siteIdOf(box)
  if (id) emit('select', id)
}

const gridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${cols.value}, ${CARD_W}px)`,
  columnGap: `${GAP_X}px`,
  justifyContent: 'center',
}))

/* ---------- เส้นลูกศร ---------- */
const els = new Map<string, HTMLElement>()
function setEl(key: string, el: unknown) {
  if (el instanceof HTMLElement) els.set(key, el)
  else els.delete(key)
}

const paths = ref<string[]>([])
const svgSize = ref({ w: 0, h: 0 })

function computePaths() {
  const r = root.value
  if (!r) return
  const base = r.getBoundingClientRect()
  const rect = (key: string) => {
    const b = els.get(key)?.getBoundingClientRect()
    if (!b) return null
    return { l: b.left - base.left, r: b.right - base.left, t: b.top - base.top, b: b.bottom - base.top }
  }
  const out: string[] = []
  const list = placed.value
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i]!
    const b = list[i + 1]!
    const ra = rect(a.key)
    const rb = rect(b.key)
    if (!ra || !rb) continue
    const ya = ra.t + ARROW_Y
    const yb = rb.t + ARROW_Y
    if (a.row === b.row) {
      out.push(rb.l >= ra.r ? `M${ra.r},${ya} H${rb.l - 2}` : `M${ra.l},${ya} H${rb.r + 2}`)
      continue
    }
    // เลี้ยวลงแถวถัดไป — ไปทางขวาเมื่อแถวนี้วิ่งซ้ายไปขวา (หรือมีคอลัมน์เดียว)
    const right = cols.value === 1 || a.row % 2 === 0
    if (right) {
      const x = Math.max(ra.r, rb.r) + GUTTER / 2
      out.push(`M${ra.r},${ya} H${x} V${yb} H${rb.r + 2}`)
    } else {
      const x = Math.min(ra.l, rb.l) - GUTTER / 2
      out.push(`M${ra.l},${ya} H${x} V${yb} H${rb.l - 2}`)
    }
  }
  for (const p of list) {
    const box = rect(`b:${p.key}`)
    const card = rect(p.key)
    if (box && card) out.push(`M${(card.l + card.r) / 2},${card.b} V${box.t - 2}`)
  }
  paths.value = out
  svgSize.value = { w: r.clientWidth, h: r.clientHeight }
}

let frame = 0
function schedule() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (root.value) width.value = root.value.clientWidth
    void nextTick(computePaths)
  })
}

let observer: ResizeObserver | null = null
onMounted(() => {
  if (root.value) width.value = root.value.clientWidth
  observer = new ResizeObserver(schedule)
  if (root.value) observer.observe(root.value)
  if (grid.value) observer.observe(grid.value)
  schedule()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
watch(() => [props.model, props.tickets, props.stations, props.selectedSiteId, cols.value], schedule)
</script>

<template>
  <div ref="root" class="relative w-full" :style="{ paddingLeft: `${GUTTER}px`, paddingRight: `${GUTTER}px` }">
    <div ref="grid" class="grid" :style="gridStyle">
      <template v-for="p in placed" :key="p.key">
        <div
          :ref="(el) => setEl(p.key, el)"
          class="self-stretch"
          :class="p.row > 0 ? 'mt-10' : ''"
          :style="{ gridRow: 2 * p.row + 1, gridColumn: p.col + 1 }"
        >
          <RingDiagramBox
            v-if="p.box"
            :box="p.box"
            :station="stationOf(p.box)"
            :ticket="ticketOf(p.box)"
            :months="months"
            :selected="!!selectedSiteId && siteIdOf(p.box) === selectedSiteId"
            @select="select(p.box)"
          />
          <div
            v-else
            class="flex h-full min-h-16 items-center justify-center rounded-box border border-dashed border-base-content/30 px-3 text-center text-xs opacity-70"
          >
            ปลายเปิด<br>ไม่ขึ้นโหนด
          </div>
        </div>

        <div
          v-if="p.box && branchesOf(p.key).length"
          :ref="(el) => setEl(`b:${p.key}`, el)"
          class="mt-7 flex flex-col gap-1.5 self-start rounded-box border border-dashed border-info/50 bg-info/5 p-1.5"
          :style="{ gridRow: 2 * p.row + 2, gridColumn: p.col + 1 }"
        >
          <p class="px-1 text-[11px] font-semibold text-info">Spur · {{ branchesOf(p.key).length }} สถานี</p>
          <div
            v-for="b in branchesOf(p.key)" :key="b.key"
            :class="b.depth > 1 ? 'border-l-2 border-info/40 pl-1.5' : ''"
            :style="{ marginLeft: `${Math.min(b.depth - 1, 3) * 6}px` }"
            :title="b.depth > 1 ? `ลึกจากเส้นหลัก ${b.depth} ชั้น` : undefined"
          >
            <RingDiagramBox
              :box="b"
              :station="stationOf(b)"
              :ticket="ticketOf(b)"
              :months="months"
              :selected="!!selectedSiteId && b.member.siteId === selectedSiteId"
              @select="select(b)"
            />
          </div>
        </div>
      </template>
    </div>

    <svg
      class="pointer-events-none absolute left-0 top-0 overflow-visible text-info"
      :width="svgSize.w" :height="svgSize.h" aria-hidden="true"
    >
      <defs>
        <marker :id="markerId" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="currentColor" />
        </marker>
      </defs>
      <path
        v-for="(d, i) in paths" :key="i" :d="d"
        fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"
        :marker-end="`url(#${markerId})`"
      />
    </svg>
  </div>
</template>
