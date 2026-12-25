<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import {
  COMPARE_BADGE, COMPARE_CRITERIA, COMPARE_LABEL, compareSummary, compareTickets, fmtAverage, fmtRatio, MIN_EXCESS,
} from '@/lib/ticket-compare'
import {
  fmtDowntime, getSiteTickets, LEVEL_BADGE, LEVEL_LABEL, LINK_LEVELS, linkCode, loadTicketLookups, lookupMap,
  TICKET_SCOPE_LABEL, TICKET_SCOPES, type SiteTickets, type TicketLookups, type TicketScope,
} from '@/services/tickets.api'

/**
 * Ticket แจ้งเสียของสถานี — รวม Ticket ของ OLT/L1/L2 ที่อยู่ใต้สถานีนี้ด้วย
 * (BE เติม site_id "ขึ้นต้นไม้" ตอนนำเข้า) ป้ายบอกว่าแต่ละใบเกิดที่ชั้นไหน
 *
 * ผู้เรียกเป็นคนตัดสินว่าแสดงไหม (สิทธิ์หน้า tickets — optIn เปิดให้รายคน)
 */
const props = defineProps<{
  siteId: string
  siteCode?: string
  /** ส่งมา = ผู้เรียกคุมช่วงเวลาเอง (แผนภาพวง) และซ่อนตัวเลือกช่วงในการ์ด */
  months?: number
  /** ส่งมา = ผู้เรียกคุมขอบเขตการนับเอง และซ่อนตัวเลือกในการ์ด */
  scope?: TicketScope
}>()

const MONTH_OPTIONS = [3, 6, 12] as const
const months = ref<number>(props.months ?? 6)
watch(() => props.months, (v) => { if (v) months.value = v })
const scope = ref<TicketScope>(props.scope ?? 'all')
watch(() => props.scope, (v) => { if (v) scope.value = v })
const data = ref<SiteTickets | null>(null)
const lookups = ref<TicketLookups | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)

/** สลับตัวเลือกเร็ว ๆ แล้วคำตอบเก่ามาทีหลัง ต้องไม่ทับของใหม่ */
let seq = 0
async function reload() {
  const mine = ++seq
  loading.value = true
  error.value = null
  try {
    const [d, lk] = await Promise.all([getSiteTickets(props.siteId, months.value, scope.value), loadTicketLookups()])
    if (mine !== seq) return
    data.value = d
    lookups.value = lk
  } catch (err) {
    if (mine !== seq) return
    error.value = errorMessage(err, 'โหลด Ticket ของสถานีไม่สำเร็จ')
  } finally {
    if (mine === seq) loading.value = false
  }
}

onMounted(reload)
watch([months, scope], reload)
defineExpose({ reload })

const names = computed(() => lookupMap(lookups.value))
const name = (id: number | null) => (id === null ? 'ไม่ระบุ' : names.value.get(id) ?? '—')

/** เดือนที่ไม่มี Ticket ก็ต้องโชว์เป็นศูนย์ ไม่งั้นแท่งดูต่อกันเหมือนไม่มีช่องว่าง */
const monthBars = computed(() => {
  const d = data.value
  if (!d) return []
  const have = new Map(d.byMonth.map((m) => [m.month, m]))
  const out: { month: string; label: string; n: number; slaOver: number }[] = []
  const now = new Date()
  for (let i = d.months - 1; i >= 0; i--) {
    const t = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`
    const m = have.get(key)
    out.push({ month: key, label: t.toLocaleDateString('th-TH', { month: 'short' }), n: m?.n ?? 0, slaOver: m?.slaOver ?? 0 })
  }
  return out
})
const maxMonth = computed(() => Math.max(1, ...monthBars.value.map((m) => m.n)))
const causeMax = computed(() => Math.max(1, ...(data.value?.byCause ?? []).map((c) => c.n)))

/** ค่าเฉลี่ยของสถานีแบบเดียวกัน — null เมื่อ BE ตัวเก่าไม่ส่งมาหรือคำนวณไม่ได้ */
const average = computed(() => {
  const d = data.value
  if (!d?.averages || d.hasOlt === undefined) return null
  return d.hasOlt ? d.averages.olt : d.averages.noOlt
})
const peerLabel = computed(() => (data.value?.hasOlt ? 'สถานีที่มี OLT' : 'สถานีที่ไม่มี OLT'))
const compare = computed(() => {
  const d = data.value
  if (!d || !average.value) return null
  return compareTickets({ n: d.total, power: d.power ?? 0, fiber: d.fiber ?? 0 }, average.value)
})
const compareRows = computed(() => {
  const c = compare.value
  return c ? [
    { key: 'total', label: 'รวม', item: c.total },
    { key: 'power', label: 'ไฟฟ้า', item: c.power },
    { key: 'fiber', label: 'Fiber Optic', item: c.fiber },
  ] : []
})
/** ข้อความบนการ์ดอ้างขอบเขตของข้อมูลที่โหลดมาแล้ว ไม่ใช่ตัวเลือกที่เพิ่งกด */
const siteOnly = computed(() => data.value?.scope === 'site')
const listLink = computed(() => ({
  path: '/tickets',
  query: {
    site: props.siteId,
    ...(props.siteCode ? { siteCode: props.siteCode } : {}),
    ...(siteOnly.value ? { link: 'site' } : {}),
  },
}))
</script>

<template>
  <section class="card border border-base-300 bg-base-100">
    <div class="card-body gap-3 p-4">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="text-base font-semibold">
          Ticket แจ้งเสีย
        </h2>
        <div class="flex flex-wrap items-center gap-2">
          <select v-if="props.scope === undefined && data?.scope" v-model="scope" class="select select-bordered select-xs w-auto" aria-label="ขอบเขตการนับ Ticket">
            <option v-for="s in TICKET_SCOPES" :key="s" :value="s">นับ{{ TICKET_SCOPE_LABEL[s] }}</option>
          </select>
          <select v-if="props.months === undefined" v-model.number="months" class="select select-bordered select-xs" aria-label="ย้อนหลัง">
            <option v-for="m in MONTH_OPTIONS" :key="m" :value="m">ย้อนหลัง {{ m }} เดือน</option>
          </select>
          <span v-else class="text-xs opacity-70">ย้อนหลัง {{ months }} เดือน</span>
          <RouterLink :to="listLink" class="btn btn-ghost btn-xs">ดูทั้งหมด →</RouterLink>
        </div>
      </div>

      <div v-if="error" class="alert alert-error text-sm">{{ error }}</div>
      <p v-else-if="loading && !data" class="text-sm opacity-70">กำลังโหลด…</p>

      <template v-else-if="data">
        <p v-if="!data.total" class="text-sm opacity-70">ไม่มี Ticket ในช่วง {{ data.months }} เดือนที่ผ่านมา {{ siteOnly ? '(นับเฉพาะตัวสถานี ไม่รวม OLT/L1/L2)' : '(ทั้งที่สถานีและ OLT/L1/L2 ใต้สถานีนี้)' }}<template v-if="average">
          · {{ peerLabel }}เฉลี่ย {{ fmtAverage(average.n) }} ใบ</template></p>

        <template v-else>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <span class="font-semibold">{{ data.total.toLocaleString() }} ใบ</span>
            <template v-for="l in LINK_LEVELS" :key="l">
              <span v-if="data.byLevel[l]" class="badge badge-sm" :class="LEVEL_BADGE[l]">เกิดที่{{ LEVEL_LABEL[l] }} {{ data.byLevel[l] }}</span>
            </template>
          </div>

          <!-- เทียบกับค่าเฉลี่ยต่อสถานี -->
          <div v-if="compare && average" class="rounded-box bg-base-200 p-3">
            <p class="text-sm font-semibold">{{ compareSummary(compare) }}</p>
            <p class="text-xs opacity-70" :title="COMPARE_CRITERIA">
              เทียบกับค่าเฉลี่ยของ{{ peerLabel }} ทั้งภาค {{ average.sites.toLocaleString() }} แห่ง · {{ data.months }} เดือน<template v-if="data.scope"> · นับ{{ TICKET_SCOPE_LABEL[data.scope] }}</template>
            </p>
            <div class="mt-1 flex flex-wrap items-start gap-x-6 gap-y-2">
            <div class="max-w-full overflow-x-auto">
              <table class="table table-xs mt-1 w-auto">
                <thead>
                  <tr><th>งาน</th><th class="text-right">สถานีนี้</th><th class="text-right">เฉลี่ย</th><th class="text-right">เทียบเฉลี่ย</th><th>ผล</th></tr>
                </thead>
                <tbody>
                  <tr v-for="r in compareRows" :key="r.key">
                    <td>{{ r.label }}</td>
                    <td class="text-right font-semibold">{{ r.item.count.toLocaleString() }}</td>
                    <td class="text-right">{{ fmtAverage(r.item.average) }}</td>
                    <td class="whitespace-nowrap text-right">{{ fmtRatio(r.item) }}</td>
                    <td class="whitespace-nowrap">
                      <span class="badge badge-sm" :class="COMPARE_BADGE[r.item.level]">{{ COMPARE_LABEL[r.item.level] }}</span>
                      <span v-if="r.item.level === 'near' && (r.item.ratio ?? 0) >= 1.5" class="ml-1 opacity-60">เกินไม่ถึง {{ MIN_EXCESS }} ใบ</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="min-w-0 flex-1 basis-64 border-l-2 border-base-300 pl-3 text-xs">
              <p class="font-semibold">วิธีคำนวณค่าเฉลี่ย</p>
              <p>Ticket ทั้งหมดของ{{ peerLabel }} ÷ {{ average.sites.toLocaleString() }} สถานี</p>
              <ul class="mt-1 list-disc space-y-0.5 pl-4 opacity-70">
                <li>เฉพาะสถานีที่ใช้งานใน 15 จังหวัดภาคเหนือ · สถานีที่ไม่มี Ticket นับเป็น 0</li>
                <li>{{ data.months }} เดือนรวมเดือนนี้ ตามวันที่เปิดใบ</li>
                <li>{{ siteOnly ? 'นับเฉพาะใบของตัวสถานี ไม่รวม OLT/L1/L2' : 'นับรวมใบของ OLT/L1/L2 ใต้สถานี' }}</li>
                <li>ไฟฟ้า = Power System · Fiber = Fiber Optic Fault · รวม = ทุกกลุ่มปัญหา</li>
              </ul>
            </div>
            </div>
            <p class="mt-1 text-[11px] opacity-60">{{ COMPARE_CRITERIA }}</p>
          </div>

          <div class="grid gap-4 md:grid-cols-2">
            <!-- จำนวนต่อเดือน — แดงเข้มคือส่วนที่เกิน SLA -->
            <div>
              <p class="mb-1 text-xs opacity-70">ต่อเดือน (ส่วนสีแดง = เกิน SLA)</p>
              <div class="flex h-28 items-end gap-1">
                <div v-for="m in monthBars" :key="m.month" class="flex flex-1 flex-col items-center gap-1" :title="`${m.month}: ${m.n} ใบ · เกิน SLA ${m.slaOver}`">
                  <span class="text-[10px] opacity-70">{{ m.n || '' }}</span>
                  <div class="flex w-full flex-col justify-end overflow-hidden rounded-t bg-base-200" :style="{ height: `${(m.n / maxMonth) * 80}px` }">
                    <div class="w-full bg-error/70" :style="{ height: m.n ? `${(m.slaOver / m.n) * 100}%` : '0' }" />
                    <div class="w-full flex-1 bg-primary/60" />
                  </div>
                  <span class="text-[10px] opacity-70">{{ m.label }}</span>
                </div>
              </div>
            </div>

            <div>
              <p class="mb-1 text-xs opacity-70">กลุ่มสาเหตุ</p>
              <ul class="space-y-1 text-xs">
                <li v-for="c in data.byCause" :key="String(c.problemGroupId)" class="flex items-center gap-2">
                  <span class="w-36 truncate" :title="name(c.problemGroupId)">{{ name(c.problemGroupId) }}</span>
                  <div class="h-2 flex-1 rounded bg-base-200">
                    <div class="h-2 rounded bg-primary/60" :style="{ width: `${(c.n / causeMax) * 100}%` }" />
                  </div>
                  <span class="w-8 text-right">{{ c.n }}</span>
                </li>
              </ul>
            </div>
          </div>

          <div class="overflow-x-auto">
            <table class="table table-xs">
              <thead>
                <tr><th>เปิด</th><th>Ticket</th><th>เกิดที่</th><th>สาเหตุ</th><th class="text-right">Downtime</th><th>SLA</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in data.recent" :key="r.ticketNo" class="align-top">
                  <td class="whitespace-nowrap">{{ formatDateTime(r.openedAt) }}</td>
                  <td class="max-w-56">
                    <RouterLink :to="`/tickets/${r.ticketNo}`" class="link link-primary font-mono">{{ r.ticketNo }}</RouterLink>
                    <div class="truncate opacity-60" :title="r.subject ?? ''">{{ r.subject }}</div>
                  </td>
                  <td class="whitespace-nowrap">
                    <span class="badge badge-xs" :class="LEVEL_BADGE[r.linkLevel]">{{ LEVEL_LABEL[r.linkLevel] }}</span>
                    <span v-if="r.linkLevel !== 'site'" class="ml-1 font-mono">{{ linkCode(r) }}</span>
                  </td>
                  <td class="max-w-48 truncate" :title="name(r.subCauseId)">{{ name(r.problemGroupId) }}</td>
                  <td class="whitespace-nowrap text-right">{{ fmtDowntime(r.downTimeMin) }}</td>
                  <td>
                    <span v-if="r.slaOver === true" class="badge badge-error badge-xs">เกิน</span>
                    <span v-else-if="r.slaOver === false" class="badge badge-success badge-xs">ทัน</span>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="data.total > data.recent.length" class="mt-1 text-xs opacity-60">แสดง {{ data.recent.length }} ใบล่าสุด — กด "ดูทั้งหมด" เพื่อกรองต่อ</p>
          </div>
        </template>
      </template>
    </div>
  </section>
</template>
