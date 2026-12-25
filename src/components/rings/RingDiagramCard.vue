<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import SiteTicketsCard from '@/components/sites/SiteTicketsCard.vue'
import { errorMessage } from '@/lib/api'
import { formatDate, todayLocal } from '@/lib/format'
import { buildRingDiagram, type DiagramBox, type MemberBox } from '@/lib/ring-diagram'
import { NODE_LEVEL, TOPO_LABEL } from '@/lib/rings'
import { SITE_GRADE_BADGE } from '@/lib/sites'
import {
  COMPARE_BADGE, COMPARE_CRITERIA, COMPARE_LABEL, compareSummary, compareTickets, fmtAverage, sumCounts,
  type TicketCompare, type TicketCounts,
} from '@/lib/ticket-compare'
import type { RingDetail, RingLink, RingMember, RingStation, RingUplink } from '@/services/rings.api'
import {
  getSitesTicketCounts, TICKET_SCOPE_LABEL, TICKET_SCOPES, type SiteAverage, type SiteTicketCount, type TicketScope,
} from '@/services/tickets.api'
import { useAuthStore } from '@/stores/auth'
import RingDiagram from './RingDiagram.vue'
import RingDiagramBox from './RingDiagramBox.vue'

/**
 * การ์ดแผนภาพวงในหน้า /rings/:id — แผนภาพเป็นค่าเริ่มต้น ตารางสมาชิกเดิมอยู่ในปุ่มสลับ (slot "table")
 *
 * ผู้ใช้ขอ 2026-12-16: บางครั้งต้องนำเสนอผู้บริหาร จึงต้องเห็นรายละเอียดครบในหน้าเดียวแล้วแคปลงสไลด์
 * → กดกล่องแล้วรายละเอียดสถานี + Ticket เปิดใต้แผนภาพในการ์ดเดียวกัน (ไม่ออกจากหน้า)
 *   หัวการ์ดมีรหัสวง ชนิด จังหวัด ยอด Ticket และวันที่ของข้อมูล ภาพที่แคปจึงอ่านรู้เรื่องได้เอง
 *   ปุ่มเต็มจอซ่อนเมนูของแอปให้แคปได้สะอาด
 *
 * Ticket แสดงเฉพาะคนที่มีสิทธิ์หน้า tickets (optIn) — เงื่อนไขเดียวกับการ์ดในหน้าสถานี
 */
const props = defineProps<{
  ring: RingDetail
  members: RingMember[]
  links: RingLink[]
  uplinks: RingUplink[]
  /** BE ตัวเก่าไม่ส่งมา — กล่องจะไม่มีบรรทัด OLT/แบต/ระดับ */
  stations: Record<string, RingStation>
}>()

const auth = useAuthStore()
const showTickets = computed(() => auth.canPage('tickets'))
const canEditTopology = computed(() => auth.canDo('topology.edit'))

const MONTH_OPTIONS = [3, 6, 12] as const
const view = ref<'diagram' | 'table'>('diagram')
const months = ref<number>(6)
const scope = ref<TicketScope>('all')
/** ขอบเขตของตัวเลขที่แสดงอยู่ — undefined = BE ตัวเก่าที่ไม่รู้จักตัวกรองนี้ (ซ่อนตัวเลือก) */
const loadedScope = ref<TicketScope>()
const selectedSiteId = ref<string | null>(null)

const model = computed(() => buildRingDiagram({
  topoType: props.ring.topoType,
  members: props.members,
  links: props.links,
  uplinks: props.uplinks,
}))

/** ทุกกล่องในแผนภาพ — เส้นหลัก กิ่ง และตัวที่ไม่มีเส้นต่อ */
const allBoxes = computed<DiagramBox[]>(() => [
  ...model.value.main,
  ...Object.values(model.value.branches).flat(),
  ...model.value.detached,
])
const siteIdOf = (box: DiagramBox) => (box.type === 'member' ? box.member.siteId : box.siteId)
const siteIds = computed(() => [...new Set(allBoxes.value.map(siteIdOf).filter((id): id is string => !!id))])

/* ---------- Ticket ---------- */
const tickets = ref<Map<string, SiteTicketCount & { compare?: TicketCompare }> | null>(null)
/** ค่าเฉลี่ยที่ใช้เทียบของแต่ละสถานี (ตามที่มี/ไม่มี OLT) — null = BE ตัวเก่าหรือคำนวณไม่ได้ */
const averageOf = ref<((siteId: string) => SiteAverage | null) | null>(null)
const countsOf = (s: SiteTicketCount | undefined): TicketCounts =>
  ({ n: s?.n ?? 0, power: s?.power ?? 0, fiber: s?.fiber ?? 0 })
const ticketError = ref<string | null>(null)
let ticketSeq = 0

async function loadTickets() {
  const seq = ++ticketSeq
  ticketError.value = null
  if (!showTickets.value || siteIds.value.length === 0) {
    tickets.value = null
    return
  }
  try {
    const res = await getSitesTicketCounts(siteIds.value, months.value, scope.value)
    if (seq !== ticketSeq) return
    const { averages, oltSiteIds } = res
    const withOlt = new Set(oltSiteIds)
    const average = averages && oltSiteIds
      ? (id: string) => (withOlt.has(id) ? averages.olt : averages.noOlt)
      : null
    averageOf.value = average
    loadedScope.value = res.scope
    tickets.value = new Map(res.sites.map((s) => {
      const avg = average?.(s.siteId)
      return [s.siteId, avg ? { ...s, compare: compareTickets(countsOf(s), avg) } : s]
    }))
  } catch (err) {
    if (seq !== ticketSeq) return
    tickets.value = null
    ticketError.value = errorMessage(err, 'โหลดจำนวน Ticket ไม่สำเร็จ')
  }
}
watch([() => siteIds.value.join(','), months, scope, showTickets], loadTickets, { immediate: true })

/**
 * ยอดรวมบนหัวการ์ดนับเฉพาะสถานีที่เป็นสมาชิกวง — สถานีโหนดต้นทาง/ปลายทางเป็นสถานีหลัก (DN/PN)
 * ที่มี Ticket ของงานอื่นปนมาก (ข้อมูลจริง CMI-T0001: สองกล่องปลายรวม 751 จาก 961 ใบ)
 * รวมเข้าไปแล้วตัวเลขที่เอาไปนำเสนอจะดูเหมือนวงนี้มีปัญหาเกินจริง · กล่องโหนดยังมีป้ายของตัวเอง
 */
const memberSiteIds = computed(() => [...new Set(props.members.map((m) => m.siteId))])
const ticketTotal = computed(() => {
  const map = tickets.value
  if (!map) return null
  let n = 0
  let slaOver = 0
  for (const id of memberSiteIds.value) {
    n += map.get(id)?.n ?? 0
    slaOver += map.get(id)?.slaOver ?? 0
  }
  return { n, slaOver }
})

/**
 * ทั้งวงเทียบกับยอดที่ควรเป็น = ผลบวกค่าเฉลี่ยตามชนิดของแต่ละสถานีในวง
 * (ขอบเขตเดียวกับ ticketTotal — ไม่รวมสถานีโหนดปลายสาย)
 */
const ringCompare = computed(() => {
  const map = tickets.value
  const average = averageOf.value
  if (!map || !average || !memberSiteIds.value.length) return null
  const expected = memberSiteIds.value.map(average)
  if (!expected.every((a): a is SiteAverage => a !== null)) return null
  return compareTickets(sumCounts(memberSiteIds.value.map((id) => countsOf(map.get(id)))), sumCounts(expected))
})
const ringCompareRows = computed(() => {
  const c = ringCompare.value
  return c ? [
    { label: 'รวม', item: c.total },
    { label: 'ไฟฟ้า', item: c.power },
    { label: 'Fiber', item: c.fiber },
  ] : []
})

/* ---------- สถานีที่เลือก ---------- */
const selectedBoxes = computed(() => allBoxes.value.filter((b) => siteIdOf(b) === selectedSiteId.value))
const selectedMembers = computed(() => selectedBoxes.value
  .filter((b): b is MemberBox => b.type === 'member')
  .map((b) => b.member))
const selected = computed(() => {
  const id = selectedSiteId.value
  if (!id) return null
  const member = selectedMembers.value[0] ?? null
  const node = selectedBoxes.value.find((b) => b.type === 'node')
  const siteCode = member?.siteCode ?? (node?.type === 'node' ? node.siteCode : null) ?? '—'
  const nodes = [
    ...selectedBoxes.value.flatMap((b) => (b.type === 'node' ? b.nodes : b.ups)),
  ].map((u) => u.nodeCode)
  return {
    siteId: id,
    siteCode,
    siteName: member?.siteName ?? null,
    grade: member?.siteGrade ?? null,
    province: member?.provinceName ?? null,
    station: props.stations[id],
    labels: [...new Set(selectedBoxes.value.map((b) => b.label))],
    cpes: selectedMembers.value.map((m) => m.cpeName),
    nodes: [...new Set(nodes)],
  }
})

function onSelect(siteId: string) {
  selectedSiteId.value = selectedSiteId.value === siteId ? null : siteId
}

// เปลี่ยนวง (กดลิงก์วงแม่/วงลูก) — ล้างสถานีที่เลือกของวงเดิม
watch(() => props.ring.id, () => { selectedSiteId.value = null })

/* ---------- เต็มจอ ---------- */
const wrap = ref<HTMLElement | null>(null)
const isFullscreen = ref(false)
const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled === true
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await wrap.value?.requestFullscreen()
  } catch {
    // บางบริบทไม่ยอมให้เข้าเต็มจอ — ใช้ขนาดปกติต่อได้
  }
}
function onFullscreenChange() {
  isFullscreen.value = document.fullscreenElement !== null && document.fullscreenElement === wrap.value
}
document.addEventListener('fullscreenchange', onFullscreenChange)
onBeforeUnmount(() => document.removeEventListener('fullscreenchange', onFullscreenChange))

const today = formatDate(todayLocal())
const batteryText = (list: RingStation['batteries']) =>
  list.map((b) => `${b.ah ?? '?'}Ah × ${b.qty} ก้อน`).join(' · ')
</script>

<template>
  <section
    ref="wrap"
    class="card border border-base-300 bg-base-100"
    :class="isFullscreen ? 'overflow-auto rounded-none' : ''"
  >
    <div class="card-body gap-3 p-4">
      <!-- หัวการ์ด — ใส่ข้อมูลพอให้ภาพที่แคปไปอ่านรู้เรื่องได้เอง -->
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="flex flex-wrap items-baseline gap-x-2 text-base font-semibold">
            <span class="font-mono text-lg">{{ ring.ringCode }}</span>
            <span class="text-sm font-normal opacity-70">
              {{ TOPO_LABEL[ring.topoType ?? ''] ?? ring.topoType ?? 'ไม่ระบุชนิด' }}
              · {{ ring.provinceName ?? 'ไม่ระบุจังหวัด' }}
              · {{ ring.siteCount }} สถานี
              <template v-if="model.branchCount"> · Spur {{ model.branchCount }} สถานี</template>
            </span>
          </h2>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs opacity-80">
            <span>ข้อมูล ณ {{ today }}</span>
            <template v-if="showTickets">
              <span
                v-if="ticketTotal" class="font-medium"
                title="นับเฉพาะสถานีที่อยู่ในวง — สถานีโหนดต้นทาง/ปลายทางมีป้ายบนกล่องของตัวเองแต่ไม่รวมในยอดนี้"
              >
                Ticket ย้อนหลัง {{ months }} เดือน<template v-if="loadedScope"> (นับ{{ TICKET_SCOPE_LABEL[loadedScope] }})</template> · สถานีในวง {{ memberSiteIds.length }} แห่ง
                รวม {{ ticketTotal.n.toLocaleString() }} ใบ
                <template v-if="ticketTotal.slaOver"> · เกิน SLA {{ ticketTotal.slaOver.toLocaleString() }}</template>
              </span>
              <span v-else-if="ticketError" class="text-error">{{ ticketError }}</span>
              <span v-else class="opacity-60">กำลังนับ Ticket…</span>
            </template>
          </p>
          <p
            v-if="showTickets && ringCompare" class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
            :title="`ค่าเฉลี่ย = ผลบวกค่าเฉลี่ยของสถานีแบบเดียวกัน (มี/ไม่มี OLT ทั้งภาค) ตามจำนวนสถานีในวง\n${COMPARE_CRITERIA}`"
          >
            <span class="font-medium">{{ compareSummary(ringCompare, 'ค่าเฉลี่ย') }}</span>
            <span v-for="r in ringCompareRows" :key="r.label" class="flex items-center gap-1">
              {{ r.label }} {{ r.item.count.toLocaleString() }} ใบ (เฉลี่ย {{ fmtAverage(r.item.average) }})
              <span class="badge badge-xs" :class="COMPARE_BADGE[r.item.level]">
                {{ r.item.ratio === null ? '' : `${fmtAverage(r.item.ratio)}× ` }}{{ COMPARE_LABEL[r.item.level] }}
              </span>
            </span>
            <span class="basis-full text-[11px] opacity-60">
              ค่าเฉลี่ยของวง = ผลบวกค่าเฉลี่ยของแต่ละสถานีในวง ตามกลุ่มมี/ไม่มี OLT ทั้งภาค (กดกล่องสถานีเพื่อดูวิธีคำนวณ)
            </span>
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="join">
            <button
              type="button" class="btn join-item btn-sm"
              :class="view === 'diagram' ? 'btn-active btn-primary' : ''"
              @click="view = 'diagram'"
            >แผนภาพ</button>
            <button
              type="button" class="btn join-item btn-sm"
              :class="view === 'table' ? 'btn-active btn-primary' : ''"
              @click="view = 'table'"
            >ตาราง</button>
          </div>
          <select
            v-if="showTickets && view === 'diagram' && loadedScope" v-model="scope"
            class="select select-bordered select-sm w-auto" aria-label="ขอบเขตการนับ Ticket"
          >
            <option v-for="s in TICKET_SCOPES" :key="s" :value="s">นับ{{ TICKET_SCOPE_LABEL[s] }}</option>
          </select>
          <select
            v-if="showTickets && view === 'diagram'" v-model.number="months"
            class="select select-bordered select-sm w-auto" aria-label="ช่วงของ Ticket"
          >
            <option v-for="m in MONTH_OPTIONS" :key="m" :value="m">Ticket {{ m }} เดือน</option>
          </select>
          <button
            v-if="canFullscreen && view === 'diagram'" type="button" class="btn btn-sm"
            :title="isFullscreen ? 'ออกจากเต็มจอ' : 'เต็มจอ — เหมาะกับการแคปลงสไลด์'"
            @click="toggleFullscreen"
          >{{ isFullscreen ? '⤡ ย่อ' : '⤢ เต็มจอ' }}</button>
        </div>
      </div>

      <slot v-if="view === 'table'" name="table" />

      <template v-else>
        <p v-if="!members.length" class="py-6 text-center text-sm opacity-70">วงนี้ไม่มีสมาชิกที่ยังใช้งานอยู่</p>

        <template v-else>
          <div class="overflow-x-auto py-2">
            <RingDiagram
              :model="model"
              :stations="stations"
              :tickets="showTickets ? tickets : null"
              :months="months"
              :selected-site-id="selectedSiteId"
              @select="onSelect"
            />
          </div>

          <div v-if="model.detached.length" class="rounded-box border border-dashed border-warning/60 p-2">
            <p class="mb-2 text-xs text-warning">
              {{ model.detached.length }} สถานีไม่มีเส้นต่อกับเส้นหลักในข้อมูล Topology
            </p>
            <div class="flex flex-wrap gap-2">
              <div v-for="b in model.detached" :key="b.key" class="w-[200px]">
                <RingDiagramBox
                  :box="b"
                  :station="stations[b.member.siteId]"
                  :ticket="showTickets && tickets ? tickets.get(b.member.siteId) ?? null : undefined"
                  :months="months"
                  :selected="b.member.siteId === selectedSiteId"
                  @select="onSelect(b.member.siteId)"
                />
              </div>
            </div>
          </div>

          <!-- คำอธิบาย -->
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-[11px] opacity-70">
            <span class="flex items-center gap-1"><span class="inline-block h-3 w-1 rounded bg-success" />ปกติ</span>
            <span class="flex items-center gap-1"><span class="inline-block size-3 rounded border-2 border-warning" />สถานีหรือ CPE ไม่อยู่ในสถานะใช้งาน</span>
            <span class="flex items-center gap-1"><span class="inline-block size-3 rounded border border-dashed border-info" />Spur = สายแยกที่ไม่ปิดเป็นวง</span>
            <span v-for="l in (['rn', 'pn', 'dn'] as const)" :key="l" class="flex items-center gap-1">
              <span class="badge badge-xs border-0 text-white" :style="{ background: NODE_LEVEL[l].color }">{{ NODE_LEVEL[l].short }}</span>
              สถานีที่มีโหนด {{ NODE_LEVEL[l].label }}
            </span>
            <span class="flex items-center gap-1"><span class="badge badge-ghost badge-xs">NODEB</span>สถานีที่ไม่มีโหนด PN/DN</span>
            <span>↑ = ขึ้นโหนดชั้นบน</span>
            <span v-if="model.loopCount">↔ = มีเส้นต่อเพิ่ม (เส้นวน)</span>
          </div>
          <p v-if="showTickets && averageOf" class="text-[11px] opacity-70">
            × = กี่เท่าของค่าเฉลี่ยสถานีแบบเดียวกัน (มี/ไม่มี OLT) ทั้งภาค · {{ COMPARE_CRITERIA }}
          </p>
          <p v-if="model.computedOrder" class="text-[11px] opacity-60">
            กลุ่มรากไม้ไม่มีเลข hop ในฐาน — เส้นหลักคือเส้นทางระหว่างจุดขึ้นโหนดสองจุดที่ห่างกันที่สุด
            และนับ hop ตามเส้นนั้น · ทิศลูกศรเป็นลำดับการอ่าน ไม่ใช่ทิศที่สัญญาณวิ่งจริง
          </p>
          <p v-else class="text-[11px] opacity-60">
            เรียงตามเลข hop ในฐาน · ทิศลูกศรเป็นลำดับการอ่าน ไม่ใช่ทิศที่สัญญาณวิ่งจริง
          </p>

          <!-- รายละเอียดสถานีที่เลือก -->
          <p v-if="!selected" class="rounded-box bg-base-200 px-3 py-2 text-xs opacity-80">
            กดกล่องสถานีเพื่อดูรายละเอียด<template v-if="showTickets">และ Ticket ที่เกิดขึ้น</template>ตรงนี้
          </p>
          <div v-else class="rounded-box border border-primary/40 bg-base-100 p-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-lg font-semibold">{{ selected.siteCode }}</span>
                  <span v-if="selected.siteName" class="text-sm opacity-80">{{ selected.siteName }}</span>
                  <span
                    v-if="selected.station?.level" class="badge badge-sm border-0 text-white"
                    :style="{ background: NODE_LEVEL[selected.station.level].color }"
                  >{{ NODE_LEVEL[selected.station.level].short }}</span>
                  <span v-else class="badge badge-ghost badge-sm">NODEB</span>
                  <span v-if="selected.grade" class="badge badge-sm" :class="SITE_GRADE_BADGE[selected.grade] ?? 'badge-neutral'">
                    เกรด {{ selected.grade }}
                  </span>
                </p>
                <p class="text-xs opacity-70">
                  {{ selected.labels.join(' · ') }}<template v-if="selected.province"> · {{ selected.province }}</template>
                </p>
              </div>
              <div class="flex gap-2">
                <RouterLink :to="`/sites/${selected.siteId}/edit`" class="btn btn-ghost btn-xs">เปิดหน้าสถานี →</RouterLink>
                <RouterLink
                  v-if="canEditTopology && selected.cpes.length" :to="{ path: '/rings/manage', query: { site: selected.siteId } }"
                  class="btn btn-ghost btn-xs"
                >จัดการการเชื่อมต่อ</RouterLink>
                <button type="button" class="btn btn-ghost btn-xs" @click="selectedSiteId = null">ปิด ✕</button>
              </div>
            </div>

            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <template v-if="selected.cpes.length">
                <dt class="opacity-60">CPE ในวงนี้</dt>
                <dd class="break-all font-mono">{{ selected.cpes.join(', ') }}</dd>
              </template>
              <template v-if="selected.nodes.length">
                <dt class="opacity-60">โหนดชั้นบน</dt>
                <dd class="break-all font-mono">{{ selected.nodes.join(', ') }}</dd>
              </template>
              <template v-if="selected.station">
                <dt class="opacity-60">OLT</dt>
                <dd class="break-all font-mono">{{ selected.station.oltCodes.join(', ') || '—' }}</dd>
                <dt class="opacity-60">แบตที่ใช้งาน</dt>
                <dd>{{ batteryText(selected.station.batteries) || 'ไม่มีข้อมูล' }}</dd>
              </template>
            </dl>

            <div class="mt-3">
              <SiteTicketsCard
                v-if="showTickets"
                :key="`${selected.siteId}|${months}|${scope}`"
                :site-id="selected.siteId"
                :site-code="selected.siteCode"
                :months="months"
                :scope="scope"
              />
              <p v-else class="text-xs opacity-60">Ticket ดูได้เฉพาะผู้ที่ได้รับสิทธิ์หน้า Ticket แจ้งเสีย</p>
            </div>
          </div>
        </template>
      </template>
    </div>
  </section>
</template>
