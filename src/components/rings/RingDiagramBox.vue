<script setup lang="ts">
import { computed } from 'vue'
import { ASSET_STATUS_LABEL, type AssetStatus } from '@/lib/assets'
import type { DiagramBox } from '@/lib/ring-diagram'
import { NODE_LEVEL } from '@/lib/rings'
import { SITE_GRADE_BADGE, SITE_STATUS_LABEL, type SiteStatus } from '@/lib/sites'
import { compareSummary, fmtAverage, isHigh, type TicketCompare } from '@/lib/ticket-compare'
import type { RingStation } from '@/services/rings.api'
import type { SiteTicketCount } from '@/services/tickets.api'

/**
 * กล่องสถานีหนึ่งกล่องในแผนภาพวง — สมาชิกของวง หรือสถานีที่โหนดต้นทาง/ปลายทางตั้งอยู่
 * กดแล้วให้หน้าแม่เปิดรายละเอียดสถานี + Ticket ใต้แผนภาพ (ไม่ออกจากหน้า เพื่อแคปทั้งหน้าได้)
 */
const props = defineProps<{
  box: DiagramBox
  /** BE ตัวเก่าไม่ส่งมา — ไม่มีก็ไม่แสดงบรรทัด OLT/แบต */
  station?: RingStation
  /** undefined = ไม่แสดงป้าย Ticket (ไม่มีสิทธิ์หรือยังโหลดไม่เสร็จ) · null = ไม่มี Ticket ในช่วงนี้ */
  ticket?: (SiteTicketCount & { compare?: TicketCompare }) | null
  months?: number
  selected: boolean
}>()
const emit = defineEmits<{ select: [] }>()

const member = computed(() => (props.box.type === 'member' ? props.box.member : null))
const siteId = computed(() => (props.box.type === 'member' ? props.box.member.siteId : props.box.siteId))
const siteCode = computed(() => (props.box.type === 'member' ? props.box.member.siteCode : props.box.siteCode))
const isBranch = computed(() => props.box.type === 'member' && props.box.depth > 0)

/** ระดับของสถานี — กล่องโหนดใช้ระดับของโหนดเอง · สมาชิกใช้โหนดที่ตั้งอยู่ในสถานี · ไม่มี = NODEB */
const level = computed(() => (props.box.type === 'node' ? props.box.level : props.station?.level ?? null))
const levelText = computed(() => {
  const l = level.value
  if (!l) return 'NODEB'
  return l === 'other' ? 'โหนด' : NODE_LEVEL[l].short
})
const levelColor = computed(() => (level.value ? NODE_LEVEL[level.value].color : null))

/** สถานีหรือ CPE ไม่อยู่ในสถานะใช้งาน = กรอบส้ม พร้อมเหตุผล */
const issues = computed(() => {
  const m = member.value
  if (!m) return []
  const out: string[] = []
  if (m.siteStatus !== 'active') out.push(`สถานี${SITE_STATUS_LABEL[m.siteStatus as SiteStatus] ?? m.siteStatus}`)
  if (m.cpeStatus !== 'active') out.push(`CPE ${ASSET_STATUS_LABEL[m.cpeStatus as AssetStatus] ?? m.cpeStatus}`)
  return out
})

/** ชื่อ CPE แสดงเมื่อไม่ใช่ชื่อปกติของสถานี (เช่นสถานีที่มี CPE สองตัวในวงเดียวกัน) */
const cpeNote = computed(() => {
  const m = member.value
  if (!m) return null
  const norm = m.cpeName.replace(/[_\s]+/g, '-').toUpperCase()
  return norm === `CPE-${m.siteCode}` ? null : m.cpeName
})

const oltText = computed(() => {
  const codes = props.station?.oltCodes ?? []
  if (!codes.length) return null
  return `OLT ${codes[0]}${codes.length > 1 ? ` +${codes.length - 1}` : ''}`
})

const batteryText = computed(() => {
  const list = props.station?.batteries
  if (!list) return null
  if (!list.length) return 'แบต: ไม่มีข้อมูล'
  return `แบต ${list.map((b) => `${b.ah ?? '?'}Ah×${b.qty}`).join(' · ')}`
})

const ticketTitle = computed(() => {
  const t = props.ticket
  if (t === undefined) return ''
  const n = t?.n ?? 0
  const c = t?.compare
  return `Ticket ${props.months ?? ''} เดือน: ${n} ใบ${t?.slaOver ? ` · เกิน SLA ${t.slaOver}` : ''}`
    + (c ? `\nเฉลี่ยสถานีแบบเดียวกัน ${fmtAverage(c.total.average)} ใบ · ${compareSummary(c)}` : '')
})
const ticketClass = computed(() => {
  if (!props.ticket?.n) return 'badge-ghost opacity-70'
  const level = props.ticket.compare?.total.level
  return level === 'very_high' ? 'badge-error' : level === 'high' ? 'badge-warning' : 'badge-primary'
})
const ticketRatio = computed(() => {
  const ratio = props.ticket?.compare?.total.ratio
  return ratio === null || ratio === undefined ? '' : ` · ${fmtAverage(ratio)}×`
})
/** งานที่สูงกว่าค่าเฉลี่ยของสถานีแบบเดียวกัน */
const highCauses = computed(() => {
  const c = props.ticket?.compare
  if (!c) return []
  return [{ label: 'ไฟฟ้า', item: c.power }, { label: 'Fiber', item: c.fiber }].filter((x) => isHigh(x.item))
})

const nodesText = computed(() => {
  if (props.box.type !== 'node') return null
  const names = props.box.nodes.map((n) => n.nodeCode)
  return names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]
})

const frame = computed(() => {
  if (issues.value.length) return 'border-warning border-l-4 border-l-warning bg-warning/5'
  if (props.box.type === 'node') return 'border-base-300 border-l-4'
  return 'border-base-300 border-l-4 border-l-success'
})
</script>

<template>
  <button
    type="button"
    class="flex h-full w-full flex-col gap-0.5 rounded-box border bg-base-100 px-2.5 py-2 text-left shadow-sm transition"
    :class="[
      frame,
      isBranch ? 'border-dashed' : '',
      selected ? 'ring-2 ring-primary ring-offset-1 ring-offset-base-100' : '',
      siteId ? 'cursor-pointer hover:border-primary' : 'cursor-default',
    ]"
    :style="box.type === 'node' && levelColor ? { borderLeftColor: levelColor } : undefined"
    :disabled="!siteId"
    :title="siteId ? 'กดเพื่อดูรายละเอียดสถานีและ Ticket ใต้แผนภาพ' : 'ไม่พบสถานีนี้ในทะเบียน'"
    @click="emit('select')"
  >
    <div class="flex items-center justify-between gap-2">
      <span class="whitespace-nowrap text-[11px] opacity-60">{{ box.label }}</span>
      <span
        class="badge badge-xs shrink-0 font-semibold"
        :class="levelColor ? 'border-0 text-white' : 'badge-ghost'"
        :style="levelColor ? { background: levelColor } : undefined"
      >{{ levelText }}</span>
    </div>

    <p class="font-mono text-base font-semibold leading-tight">{{ siteCode ?? '—' }}</p>
    <p v-if="cpeNote" class="truncate font-mono text-[11px] opacity-60" :title="cpeNote">{{ cpeNote }}</p>
    <p v-if="nodesText" class="truncate font-mono text-[11px] opacity-70" :title="box.type === 'node' ? box.nodes.map((n) => n.nodeCode).join('\n') : ''">
      {{ nodesText }}
    </p>
    <p v-if="box.type === 'node' && !box.siteId" class="text-[11px] text-warning">ไม่พบในทะเบียนสถานี</p>

    <p v-if="box.type === 'member' && box.from" class="text-[11px] opacity-70">ต่อจาก {{ box.from }}</p>
    <p v-if="oltText" class="truncate font-mono text-[11px]" :title="station?.oltCodes.join('\n')">{{ oltText }}</p>
    <p v-if="batteryText" class="truncate text-[11px]" :class="station?.batteries.length ? '' : 'opacity-50'" :title="batteryText">
      {{ batteryText }}
    </p>
    <template v-if="box.type === 'member'">
      <p v-for="u in box.ups" :key="u.nodeCode" class="truncate font-mono text-[11px] text-info" :title="`ขึ้นโหนด ${u.nodeCode}`">
        ↑ {{ u.nodeCode }}
      </p>
      <p v-if="box.loops.length" class="truncate text-[11px] text-info" :title="`มีเส้นต่อกับ ${box.loops.join(', ')} ด้วย`">
        ↔ ต่อกับ {{ box.loops.join(', ') }} ด้วย
      </p>
    </template>
    <p v-for="text in issues" :key="text" class="text-[11px] text-warning">{{ text }}</p>

    <div v-if="member?.siteGrade || ticket !== undefined" class="mt-auto flex flex-wrap items-center gap-1 pt-1">
      <span v-if="member?.siteGrade" class="badge badge-xs" :class="SITE_GRADE_BADGE[member.siteGrade] ?? 'badge-neutral'">
        เกรด {{ member.siteGrade }}
      </span>
      <span
        v-if="ticket !== undefined"
        class="badge badge-xs"
        :class="ticketClass"
        :title="ticketTitle"
      >Ticket {{ ticket?.n ?? 0 }}{{ ticketRatio }}</span>
      <span
        v-for="x in highCauses" :key="x.label"
        class="badge badge-outline badge-xs"
        :class="x.item.level === 'very_high' ? 'badge-error' : 'badge-warning'"
        :title="`${x.label} ${x.item.count} ใบ · เฉลี่ย ${fmtAverage(x.item.average)} ใบ`"
      >{{ x.label }} {{ x.item.level === 'very_high' ? 'สูงมาก' : 'สูง' }}</span>
    </div>
  </button>
</template>
