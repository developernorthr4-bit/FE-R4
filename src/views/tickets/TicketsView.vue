<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import BarList from '@/components/charts/BarList.vue'
import StatTile from '@/components/charts/StatTile.vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatDay } from '@/lib/format'
import { loadProvinces, type Province } from '@/services/provinces.api'
import type { Breakdown } from '@/lib/format'
import {
  AFFECT_LABEL, exportTickets, fmtDowntime, fmtDowntimeTotal, LEVEL_BADGE, LEVEL_LABEL, LINK_LEVELS, linkCode, listTickets, loadTicketLookups,
  lookupMap, lookupsOf, METHOD_LABEL, relinkTickets, SEVERITY_LEVELS, shortClass, sortSeverities,
  type Affect, type LinkLevel, type TicketFilters, type TicketLookups, type TicketPage,
} from '@/services/tickets.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * Ticket แจ้งเสียทั้งภาค (Online + Mobile รวมกัน) — หน้า optIn เปิดให้รายคนที่ /settings/permissions
 *
 * ตัวเลข "จับคู่ได้ที่ชั้นไหน" ไม่โดนตัวกรองชั้นของตัวเอง → กดสลับชั้นแล้วยังเห็นว่าชั้นอื่นมีกี่ใบ
 * ?site=<uuid> มาจากการ์ด Ticket ในหน้าสถานี (รวม Ticket ของ OLT/L1/L2 ใต้สถานี)
 */
const PAGE_SIZE = 50
/** เกินนี้เตือนก่อนส่งออก เพราะอาจใช้เวลาหลายนาที */
const EXPORT_WARN_ROWS = 50_000

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const flash = useFlashStore()

const lookups = ref<TicketLookups | null>(null)
const provinces = ref<Province[]>([])
const page = ref<TicketPage | null>(null)

/**
 * โชว์คอลัมน์ "ซ่อม CM" เมื่อ BE ส่ง `cmRepairs` มา = ผู้ใช้มีสิทธิ์หน้า faults
 * ดูจากข้อมูลที่ได้จริง ไม่ใช่จาก canPage ฝั่งเว็บ เพราะ canPage ปล่อยผ่าน
 * เมื่อ BE ตัวเก่ายังไม่ส่ง pages มา (แบบเดียวกับ SiteTicketsCard)
 */
const showCm = computed(() => page.value?.rows.some((r) => r.cmRepairs !== undefined) ?? false)
const loading = ref(true)
const error = ref<string | null>(null)

/* ?ticket=<เลข> มาจากลิงก์ในหน้าจุดซ่อม */
const ticket = ref(typeof route.query.ticket === 'string' ? route.query.ticket : '')
const subject = ref('')
const from = ref('')
const to = ref('')
const province = ref('')
const category = ref('')
const problemGroup = ref('')
const owner = ref('')
const network = ref('')
const slaOver = ref<'' | '1' | '0'>('')
const affect = ref<'' | Affect>('')
/** เลือกได้หลายระดับ — ต้อง reassign อาเรย์ใหม่ทุกครั้ง ไม่ push ทับ ไม่งั้น watch ไม่ยิง */
const severity = ref<string[]>([])
/** ?link=site มาจากปุ่ม "ดูทั้งหมด" ของการ์ดสถานีที่เลือกนับเฉพาะตัวสถานี */
const link = ref<'' | LinkLevel>(LINK_LEVELS.find((l) => l === route.query.link) ?? '')
const site = ref(typeof route.query.site === 'string' ? route.query.site : '')
const siteLabel = ref(typeof route.query.siteCode === 'string' ? route.query.siteCode : '')
const offset = ref(0)

/**
 * กราฟวัดด้วยอะไร — จำนวนใบ หรือเวลาดาวน์รวม
 *
 * ต้องมีสองหน่วยเพราะมันตอบไม่เหมือนกัน (วัด 2026-10-16): Hardware Defected
 * 8,802 ใบ แต่ดาวน์รวม 24.7M นาที ≈ เท่า Power System ที่ใบมากกว่า 6 เท่า
 * — ถ้านับแต่จำนวนใบ ของที่กระทบนานที่สุดจะไม่โผล่เลย
 */
const byDuration = ref(false)

const names = computed(() => lookupMap(lookups.value))
const name = (id: number | null) => (id === null ? undefined : names.value.get(id))

/** ตัวกรองบนจอ — ตารางกับการส่งออกใช้ฟังก์ชันนี้ร่วมกัน ไฟล์จึงตรงกับจอเสมอ */
function currentFilters(): TicketFilters {
  const num = (v: string) => (v ? Number(v) : undefined)
  return {
    ticket: ticket.value.trim() || undefined,
    subject: subject.value.trim() || undefined,
    from: from.value || undefined,
    to: to.value || undefined,
    province: num(province.value),
    site: site.value || undefined,
    category: num(category.value),
    problemGroup: num(problemGroup.value),
    owner: num(owner.value),
    network: num(network.value),
    slaOver: slaOver.value || undefined,
    affect: affect.value || undefined,
    severity: severity.value.length ? severity.value.join(',') : undefined,
    link: link.value || undefined,
  }
}

/**
 * เลขคำขอล่าสุด — ผลของคำขอเก่าที่ตอบช้ากว่าต้องถูกทิ้ง
 * ไม่งั้นพิมพ์ค้นหาต่อเนื่องแล้วตารางอาจแสดงผลของคำค้นก่อนหน้า
 */
let loadSeq = 0

async function load() {
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  try {
    const result = await listTickets({ ...currentFilters(), limit: PAGE_SIZE, offset: offset.value })
    if (seq === loadSeq) page.value = result
  } catch (err) {
    if (seq === loadSeq) error.value = errorMessage(err, 'โหลดรายการ Ticket ไม่สำเร็จ')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

onMounted(async () => {
  const [lk, provs] = await Promise.allSettled([loadTicketLookups(), loadProvinces()])
  if (lk.status === 'fulfilled') lookups.value = lk.value
  if (provs.status === 'fulfilled') provinces.value = provs.value
  await load()
})

/* เปลี่ยนตัวกรองต้องกลับหน้าแรก — ถ้า offset เป็น 0 อยู่แล้ว watch ไม่ยิง จึงเรียก load() เอง */
/**
 * กล่องตารางเลื่อนได้ในตัว (สูงไม่เกิน 75vh) — ชุดแถวเปลี่ยนแล้วต้องกลับบนสุด/ซ้ายสุด
 * ไม่งั้นหน้าใหม่เปิดมาค้างกลางตารางตรงที่เลื่อนไว้ของหน้าเดิม
 */
const tableBox = ref<HTMLElement | null>(null)
function scrollTableTop() {
  tableBox.value?.scrollTo({ top: 0, left: 0 })
}

function reload() {
  if (offset.value !== 0) offset.value = 0
  else { scrollTableTop(); void load() }
}
watch(offset, () => { scrollTableTop(); void load() })
watch([from, to, province, category, problemGroup, owner, network, slaOver, affect, severity, link, site], reload)
let timer: ReturnType<typeof setTimeout> | undefined
/** ล้างตัวกรองแล้วไม่ต้องหน่วง — clearFilters สั่งโหลดเอง */
let skipDebounce = false
watch([ticket, subject], () => {
  clearTimeout(timer)
  if (skipDebounce) {
    skipDebounce = false
    return
  }
  timer = setTimeout(reload, 300)
})

/**
 * ตัวกรองที่ทำงานอยู่ — ป้ายกรองสถานีนับเป็นหนึ่งด้วย (มันก็คือตัวกรอง)
 * ชิประดับนับเป็น 1 ไม่ใช่นับตามจำนวนชิป เพราะเลขนี้ตอบว่า "มีกี่เงื่อนไข" ไม่ใช่ "กี่ค่า"
 */
const activeFilterCount = computed(() =>
  [
    ticket.value.trim(), subject.value.trim(), from.value, to.value, province.value, category.value, problemGroup.value,
    owner.value, network.value, slaOver.value, affect.value, link.value, site.value,
  ].filter(Boolean).length + (severity.value.length ? 1 : 0),
)

/** มีตัวที่อยู่ใน watch รวมทำงานอยู่ไหม — ใช้ตัดสินว่าต้องเรียก reload() เองหรือไม่ */
const watchedFilterActive = () => !!(
  from.value || to.value || province.value || category.value || problemGroup.value
  || owner.value || network.value || slaOver.value || affect.value || link.value
  || site.value || severity.value.length
)

function clearFilters() {
  // ช่องข้อความมี watcher หน่วง 300 ms ของตัวเอง — ต้องข้าม ไม่งั้นโหลดซ้ำหลังล้างเสร็จ
  clearTimeout(timer)
  skipDebounce = !!(ticket.value || subject.value)
  const hadWatched = watchedFilterActive()
  ticket.value = ''
  subject.value = ''
  from.value = ''
  to.value = ''
  province.value = ''
  category.value = ''
  problemGroup.value = ''
  owner.value = ''
  network.value = ''
  slaOver.value = ''
  affect.value = ''
  severity.value = []
  link.value = ''
  if (site.value) clearSite()
  else if (route.query.ticket) router.replace({ query: {} })
  // Vue รวม watcher ของตัวกรองที่เปลี่ยนในรอบเดียวกันให้เป็นการโหลดครั้งเดียวอยู่แล้ว
  // แต่ถ้ามีแค่ช่องข้อความ (ซึ่งไม่อยู่ใน watch รวม) จะไม่มีใครสั่งโหลด ต้องเรียกเอง
  if (!hadWatched) reload()
}

function clearSite() {
  site.value = ''
  siteLabel.value = ''
  router.replace({ query: {} })
}

const relinking = ref(false)
async function relink() {
  relinking.value = true
  try {
    const r = await relinkTickets()
    flash.set(`จับคู่ใหม่แล้ว — ตรวจใบที่ยังไม่ได้ ${r.checked.toLocaleString()} · จับได้เพิ่ม ${r.linked.toLocaleString()} · ไล่ต้นไม้ใหม่ ${r.rolled.toLocaleString()}`)
    lookups.value = await loadTicketLookups(true)
    await load()
  } catch (err) {
    error.value = errorMessage(err, 'จับคู่ใหม่ไม่สำเร็จ')
  } finally {
    relinking.value = false
  }
}

const exporting = ref(false)
async function exportExcel() {
  const total = page.value?.total ?? 0
  if (total > EXPORT_WARN_ROWS && !window.confirm(`ส่งออก ${total.toLocaleString()} ใบ อาจใช้เวลาหลายนาที และต้องเปิดหน้านี้ไว้จนเสร็จ\n\nดำเนินการต่อ?`)) return
  exporting.value = true
  error.value = null
  try {
    await exportTickets(currentFilters())
    flash.set(`ส่งออกแล้ว ${total.toLocaleString()} ใบ`)
  } catch (err) {
    error.value = errorMessage(err, 'ส่งออก Excel ไม่สำเร็จ')
  } finally {
    exporting.value = false
  }
}

const rangeFrom = computed(() => (page.value?.total ? offset.value + 1 : 0))
const rangeTo = computed(() => Math.min(offset.value + PAGE_SIZE, page.value?.total ?? 0))
const linkedTotal = computed(() => {
  const b = page.value?.summary.byLevel
  return b ? LINK_LEVELS.reduce((n, l) => n + b[l], 0) : 0
})
/**
 * แปลงสรุปจาก BE เป็นรูปแบบที่ BarList กิน (ใช้ร่วมกับหน้า Dashboard)
 * ชื่อกลุ่มมาจาก lookups ที่โหลดไว้แล้ว — BE ส่งแต่ id ไม่ join 19 รอบต่อคำขอ
 */
const problemRows = computed<Breakdown[]>(() =>
  (page.value?.summary.byProblemGroup ?? []).map((b) => ({
    id: b.id,
    name: (b.id !== null ? name(b.id) : undefined) ?? 'ไม่ระบุกลุ่ม',
    count: b.n,
    durationMin: Math.round(b.downMin),
  })),
)
const problemTotal = computed(() => problemRows.value.reduce((n, b) => n + b.count, 0))

/** กดแท่งแล้วกรองตามกลุ่มนั้น · กดแท่งเดิมซ้ำ = ล้างตัวกรอง */
function pickProblemGroup(id: number) {
  problemGroup.value = problemGroup.value === String(id) ? '' : String(id)
}

/*
 * ปุ่ม SA/NSA กับชิประดับพูดเรื่องเดียวกันคนละความละเอียด — ให้เลือกอย่างใดอย่างหนึ่ง
 * ถ้าปล่อยให้ใช้พร้อมกันแบบ AND จะเกิดสภาพตาย: เลือก NSA3 ไว้แล้วกดไทล์ SA = 0 ใบ
 * โดยไม่มีอะไรบนจอบอกว่าทำไม (BE ยังรับซ้อนกันได้ตามปกติ กันไว้ที่ชั้นหน้าจอ)
 */
function toggleAffect(a: Affect) {
  affect.value = affect.value === a ? '' : a
  if (affect.value) severity.value = []
}

function toggleSeverity(sv: string) {
  const next = severity.value.includes(sv)
    ? severity.value.filter((x) => x !== sv)
    : [...severity.value, sv]
  severity.value = next
  if (next.length) affect.value = ''
}

/**
 * ชิปที่จะแสดง — เอาจากที่ BE นับมาจริง เรียง SA ก่อน NSA
 * BE ตัวเก่าไม่ส่ง `bySeverity` → ถอยไปใช้รายการค่าคงที่ 8 ค่า (ไม่มีตัวเลขบนชิป)
 */
const severityChips = computed<string[]>(() => {
  const counts = page.value?.summary.bySeverity
  const keys = counts ? Object.keys(counts) : []
  // รวมค่าที่เลือกอยู่เข้าไปด้วย ไม่งั้นชิปที่เลือกแล้วนับได้ 0 จะหายไปจากจอ กดปลดไม่ได้
  const all = new Set<string>([...keys, ...severity.value])
  return all.size ? sortSeverities([...all]) : [...SEVERITY_LEVELS]
})
const severityCount = (sv: string) => page.value?.summary.bySeverity?.[sv]

/** เฉลี่ยต่อใบอ่านมีความหมายกว่าเลขรวมล้วน ๆ — ใช้ fmtDowntime เดิมเพราะค่าต่อใบไม่มหาศาล */
const avgDownHint = computed(() => {
  const p = page.value
  if (!p?.total || p.summary.downMin === undefined) return undefined
  return `เฉลี่ย ${fmtDowntime(Math.round(p.summary.downMin / p.total))} ต่อใบ`
})

</script>

<template>
  <AppLayout>
    <PageHeader
      title="Ticket แจ้งเสีย"
      description="Ticket จาก NOC (Online + Mobile) ผูกกับสถานี / OLT / L1 / L2"
    >
      <template #actions>
        <button v-if="auth.canDo('tickets.import')" type="button" class="btn btn-ghost btn-sm" :disabled="relinking" title="จับคู่ใบที่ยังไม่ได้ใหม่ — ใช้หลังเพิ่ม L1/L2/สถานีเข้าทะเบียน" @click="relink">
          <span v-if="relinking" class="loading loading-spinner loading-xs" />จับคู่ใหม่
        </button>
        <RouterLink v-if="auth.canDo('tickets.import')" to="/tickets/import" class="btn btn-primary btn-sm">นำเข้าไฟล์</RouterLink>
      </template>
    </PageHeader>

    <p v-if="lookups" class="mb-3 text-xs opacity-70">
      ในระบบ {{ lookups.stats.total.toLocaleString() }} ใบ · เปิดตั้งแต่ {{ formatDay(lookups.stats.firstOpened) }} ถึง {{ formatDay(lookups.stats.lastOpened) }}
      <template v-if="lookups.lastImport"> · นำเข้าล่าสุด {{ formatDateTime(lookups.lastImport.finishedAt) }} ({{ lookups.lastImport.fileName }})</template>
    </p>

    <!-- กันลืมว่าทำไมใบเก่าหายไป — ทุกคนที่เข้าหน้านี้เห็นผล archive ครั้งล่าสุด ไม่ใช่แค่ admin -->
    <p v-if="lookups?.archive" class="mb-3 text-xs">
      <span class="opacity-70">
        เก็บรายใบ {{ lookups.archive.months }} เดือน (ปิดงานก่อน {{ lookups.archive.before }} เข้าเกณฑ์ลบ)
      </span>
      <template v-if="lookups.archive.last">
        · <span class="opacity-70">ลบครั้งล่าสุด {{ formatDateTime(lookups.archive.last.at) }} จำนวน {{ lookups.archive.last.deleted.toLocaleString() }} ใบ (ก่อน {{ lookups.archive.last.before }})</span>
      </template>
      <template v-if="lookups.archive.pending">
        · <span class="text-warning">ค้าง archive {{ lookups.archive.pending.toLocaleString() }} ใบ</span>
      </template>
      <RouterLink v-if="auth.canDo('tickets.archive')" to="/tickets/archive" class="link link-hover ml-1">จัดการ</RouterLink>
    </p>

    <div v-if="page" class="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
      <button
        v-for="l in LINK_LEVELS" :key="l" type="button" class="text-left"
        :class="link === l ? 'ring-2 ring-primary rounded-box' : ''"
        @click="link = link === l ? '' : l"
      >
        <StatTile :label="l === 'none' ? 'จับคู่ไม่ได้' : `เกิดที่${LEVEL_LABEL[l]}`" :value="page.summary.byLevel[l].toLocaleString()" goodWhen="neutral"
          :hint="linkedTotal ? `${((page.summary.byLevel[l] / linkedTotal) * 100).toFixed(1)}%` : undefined" />
      </button>
      <!--
        ผลต่อบริการ — ตัวนับไม่โดนตัวกรองของตัวเอง (BE ส่ง byAffect จาก where ที่ตัด affect ออก)
        จึงกดสลับ SA ↔ NSA ไปมาได้ ไม่ใช่กดแล้วเหลือใบเดียวบนจอ
      -->
      <button v-if="page.summary.byAffect" type="button" class="text-left" :class="affect === 'sa' ? 'ring-2 ring-primary rounded-box' : ''" @click="toggleAffect('sa')">
        <StatTile :label="AFFECT_LABEL.sa" :value="page.summary.byAffect.sa.toLocaleString()" goodWhen="neutral" hint="SA1–SA4" />
      </button>
      <button v-if="page.summary.byAffect" type="button" class="text-left" :class="affect === 'nsa' ? 'ring-2 ring-primary rounded-box' : ''" @click="toggleAffect('nsa')">
        <StatTile :label="AFFECT_LABEL.nsa" :value="page.summary.byAffect.nsa.toLocaleString()" goodWhen="neutral" hint="NSA1–NSA4" />
      </button>
      <button type="button" class="text-left" :class="slaOver === '1' ? 'ring-2 ring-primary rounded-box' : ''" @click="slaOver = slaOver === '1' ? '' : '1'">
        <StatTile label="เกิน SLA" :value="page.summary.slaOver.toLocaleString()" goodWhen="neutral" hint="ปิดงานช้ากว่าเวลาที่รับไว้" />
      </button>
      <!-- กดกรองไม่ได้ (ไม่ใช่หมวด) จึงไม่ห่อปุ่ม · BE เก่าไม่ส่ง downMin = ซ่อนไป -->
      <StatTile
        v-if="page.summary.downMin !== undefined"
        label="เวลาดาวน์รวม" :value="fmtDowntimeTotal(page.summary.downMin)" goodWhen="neutral"
        :hint="avgDownHint"
      />
    </div>

    <!--
      กราฟเหตุเสีย — แท่งนอนสีเดียว (BarList ตัวเดียวกับหน้า Dashboard)
      ไม่ใช้กราฟวงกลมเพราะอันดับ 1–2 ต่างกันไม่มาก (Power System 54,547 vs Fiber Optic 27,673
      และสลับอันดับเมื่อกรอง SA) ค่าที่ใกล้กันแยกด้วยมุมไม่ออก
    -->
    <div v-if="problemRows.length" class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-2 p-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 class="card-title text-base">เหตุเสียแยกตามกลุ่มปัญหา</h2>
            <p class="text-xs opacity-60">
              ขยับตามตัวกรองทุกตัว (ยกเว้นตัวกรองกลุ่มสาเหตุเอง) · กดแท่งเพื่อกรอง กดซ้ำเพื่อล้าง
            </p>
          </div>
          <div class="join">
            <button type="button" class="btn join-item btn-xs" :class="byDuration ? '' : 'btn-active'" @click="byDuration = false">จำนวนใบ</button>
            <button type="button" class="btn join-item btn-xs" :class="byDuration ? 'btn-active' : ''" @click="byDuration = true">เวลาดาวน์รวม</button>
          </div>
        </div>
        <BarList
          :items="problemRows" :limit="8" :byDuration="byDuration" clickable
          :activeId="problemGroup ? Number(problemGroup) : null"
          empty-text="ไม่มีใบตามตัวกรองนี้" class="mt-1"
          @select="pickProblemGroup"
        />
        <p v-if="problemTotal" class="text-xs opacity-60">
          รวม {{ problemTotal.toLocaleString() }} ใบใน {{ problemRows.length }} กลุ่ม
          <span v-if="byDuration"> · เวลาดาวน์รวมคิดจากคอลัมน์ DOWN_TIME_MINUTE ของไฟล์ NOC</span>
        </p>
      </div>
    </div>

    <div v-if="site" class="mb-3">
      <span class="badge badge-outline gap-2">
        เฉพาะสถานี {{ siteLabel || site }} (รวม OLT/L1/L2 ใต้สถานี)
        <button type="button" class="opacity-70 hover:opacity-100" aria-label="ล้าง" @click="clearSite">✕</button>
      </span>
    </div>

    <div class="mb-4 flex flex-wrap items-end gap-3">
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">Ticket</span>
        <input v-model="ticket" type="search" class="input input-bordered input-sm w-44" placeholder="เลข Ticket">
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">Subject</span>
        <input v-model="subject" type="search" class="input input-bordered input-sm w-56" placeholder="รหัสสถานี / ข้อความ" title="ค้นจากข้อความใน Subject และรหัสสถานีที่ผูกไว้ ใบระดับ OLT/L1/L2 จึงอาจไม่มีรหัสนี้ในข้อความ">
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">เปิดตั้งแต่</span>
        <input v-model="from" type="date" class="input input-bordered input-sm">
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">ถึง</span>
        <input v-model="to" type="date" class="input input-bordered input-sm">
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">จังหวัด</span>
        <select v-model="province" class="select select-bordered select-sm w-40">
          <option value="">ทุกจังหวัด</option>
          <option v-for="p in provinces" :key="p.id" :value="String(p.id)">{{ p.nameTh }}</option>
        </select>
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">หมวด</span>
        <select v-model="category" class="select select-bordered select-sm w-44">
          <option value="">ทั้งหมด</option>
          <option v-for="l in lookupsOf(lookups, 'category')" :key="l.id" :value="String(l.id)">{{ l.value }}</option>
        </select>
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">กลุ่มสาเหตุ</span>
        <select v-model="problemGroup" class="select select-bordered select-sm w-44">
          <option value="">ทั้งหมด</option>
          <option v-for="l in lookupsOf(lookups, 'problem_group')" :key="l.id" :value="String(l.id)">{{ l.value }}</option>
        </select>
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">ทีมรับผิดชอบ</span>
        <select v-model="owner" class="select select-bordered select-sm w-56">
          <option value="">ทุกทีม</option>
          <option v-for="l in lookupsOf(lookups, 'owner_group')" :key="l.id" :value="String(l.id)">{{ l.value }}</option>
        </select>
      </label>
      <label class="form-control">
        <span class="label-text mb-1 block text-sm">ค่าย</span>
        <select v-model="network" class="select select-bordered select-sm w-28">
          <option value="">ทั้งหมด</option>
          <option v-for="l in lookupsOf(lookups, 'network')" :key="l.id" :value="String(l.id)">{{ l.value }}</option>
        </select>
      </label>
      <button
        v-if="activeFilterCount" type="button" class="btn btn-ghost btn-sm"
        title="ล้างตัวกรองทั้งหมดรวมทั้งป้ายกรองสถานี" @click="clearFilters"
      >
        ล้างตัวกรอง ({{ activeFilterCount }})
      </button>
      <!-- ระหว่างโหลดกดไม่ได้ เลขบนปุ่มจะได้ตรงกับชุดที่ส่งออกจริง -->
      <button
        type="button" class="btn btn-outline btn-sm" :disabled="exporting || loading || !page?.total"
        title="ส่งออกทุกใบตามตัวกรองปัจจุบัน ไม่ใช่แค่หน้าที่เห็น" @click="exportExcel"
      >
        <span v-if="exporting" class="loading loading-spinner loading-xs" />
        {{ exporting ? 'กำลังส่งออก…' : `ส่งออก Excel (${(page?.total ?? 0).toLocaleString()} ใบ)` }}
      </button>
    </div>

    <!--
      ระดับความรุนแรง — ชิปกดสลับ เลือกได้หลายระดับ
      ไม่ใช้ <select multiple> (ต้องกด Ctrl บนเดสก์ท็อป กดบนมือถือยาก) และไม่ใช้ dropdown ติ๊ก
      (ต้องจัดการคลิกนอกกรอบ) — ค่ามีแค่ 8 ค่าตายตัว ชิปเห็นหมดในครั้งเดียว
      และยังเห็นการแบ่ง SA/NSA ซึ่งเป็นสาระของเรื่องนี้
    -->
    <div class="mb-1 flex flex-wrap items-center gap-2">
      <span class="label-text text-sm">ระดับความรุนแรง</span>
      <button
        v-for="sv in severityChips" :key="sv" type="button"
        class="btn btn-xs" :class="severity.includes(sv) ? 'btn-primary' : 'btn-outline'"
        @click="toggleSeverity(sv)"
      >
        {{ sv }}
        <span v-if="severityCount(sv) !== undefined" class="font-normal opacity-70">
          {{ severityCount(sv)!.toLocaleString() }}
        </span>
      </button>
      <button v-if="severity.length" type="button" class="btn btn-ghost btn-xs" @click="severity = []">ล้างระดับ</button>
    </div>
    <p class="mb-4 text-xs opacity-60">
      SA = กระทบบริการ · NSA = ไม่กระทบบริการ (คนละเรื่องกับ "เกิน SLA" ที่วัดว่าปิดงานทันเวลาที่รับไว้หรือไม่) ·
      เลือกระดับแล้วปุ่ม SA/NSA ด้านบนจะถูกล้าง เพราะเป็นตัวกรองเรื่องเดียวกันคนละความละเอียด
    </p>

    <div v-if="error" class="alert alert-error mb-3 text-sm">{{ error }}</div>
    <p v-if="loading && !page" class="text-sm opacity-70">กำลังโหลด…</p>

    <template v-if="page">
      <!--
        เลื่อนได้ในกล่อง (สูงไม่เกิน 75vh) ให้แถบเลื่อนซ้าย-ขวาอยู่ในจอเสมอ — เดิมต้องเลื่อนลงสุด 50 แถวก่อน
        table-pin-rows = หัวตารางติดบน (thead sticky z-1)
        คอลัมน์ Ticket ติดซ้ายด้วย sticky left-0 เอง — 🪤 ไม่ใช้ table-pin-cols ของ DaisyUI
        เพราะมันปัก "ทุก th ในแถว" รวมหัวคอลัมน์ทุกช่องใน thead → เลื่อนขวาแล้วหัวคอลัมน์ซ้อนกันที่ขอบซ้าย
        🪤 ช่องที่ปักต้องมี z-[1] และ thead ต้อง z-[2]: ช่องอื่นในแถวที่ใส่ opacity-* (เช่น opacity-60) สร้างชั้นวาดของตัวเอง
        ระดับเดียวกับ sticky ที่ไม่มี z-index แล้วอยู่ทีหลังใน DOM → วาดทับช่องที่ปัก ข้อความซ้อนกันเหมือนพื้นใส
      -->
      <div ref="tableBox" class="max-h-[75vh] overflow-auto rounded-lg border border-base-300" :class="loading ? 'opacity-60' : ''">
        <table class="table table-sm table-pin-rows">
          <thead class="z-[2]">
            <tr>
              <th class="sticky left-0 z-[1] bg-base-100">Ticket</th>
              <th>Subject</th>
              <th>เปิด</th>
              <th>ปิด</th>
              <th>ประเภท</th>
              <th>สาเหตุ / วิธีแก้</th>
              <th>เกิดที่</th>
              <th>จังหวัด</th>
              <th class="text-right">Downtime</th>
              <th>SLA</th>
              <!-- โชว์เฉพาะคนที่มีสิทธิ์หน้า faults (BE ไม่ส่ง cmRepairs มาเลยถ้าไม่มีสิทธิ์) -->
              <th v-if="showCm">ซ่อม CM</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in page.rows" :key="r.ticketNo" class="hover align-top">
              <td class="sticky left-0 z-[1] whitespace-nowrap bg-base-100">
                <!-- แท็บใหม่ — ตัวกรองหน้านี้ไม่อยู่ใน URL เปิดแท็บเดิมแล้วย้อนกลับตัวกรองจะหาย -->
                <div class="font-mono text-xs">
                  <RouterLink :to="`/tickets/${r.ticketNo}`" target="_blank" class="link link-primary">{{ r.ticketNo }}</RouterLink>
                  <span v-if="r.severity" class="badge badge-ghost badge-xs ml-1">{{ r.severity }}</span>
                </div>
              </td>
              <td class="min-w-64 max-w-md whitespace-normal break-words text-xs">{{ r.subject ?? '—' }}</td>
              <td class="whitespace-nowrap text-xs">{{ formatDateTime(r.openedAt) }}</td>
              <td class="whitespace-nowrap text-xs">{{ formatDateTime(r.closedAt) }}</td>
              <td class="text-xs">
                <div>{{ shortClass(name(r.classId)) }}</div>
                <div class="opacity-60">{{ name(r.categoryId) ?? '' }}</div>
              </td>
              <td class="max-w-64 text-xs">
                <div>{{ name(r.problemGroupId) ?? '—' }}<template v-if="name(r.subCauseId)"> · {{ name(r.subCauseId) }}</template></div>
                <div class="opacity-60">{{ name(r.remedyId) ?? '' }}</div>
              </td>
              <td class="whitespace-nowrap text-xs">
                <span class="badge badge-xs" :class="LEVEL_BADGE[r.linkLevel]" :title="r.linkMethod ? METHOD_LABEL[r.linkMethod] : ''">{{ LEVEL_LABEL[r.linkLevel] }}</span>
                <span v-if="linkCode(r)" class="ml-1 font-mono">{{ linkCode(r) }}</span>
                <span v-else class="ml-1 font-mono opacity-50" title="รหัสในไฟล์">{{ r.siteRaw ?? r.ciName ?? '' }}</span>
                <div v-if="r.siteId && r.linkLevel !== 'site'" class="mt-0.5">
                  <RouterLink :to="`/sites/${r.siteId}/edit`" class="link link-hover font-mono opacity-70">สถานี {{ r.siteCode }}</RouterLink>
                </div>
                <div v-else-if="r.siteId" class="mt-0.5">
                  <RouterLink :to="`/sites/${r.siteId}/edit`" class="link link-hover opacity-70">เปิดสถานี</RouterLink>
                </div>
              </td>
              <td class="text-xs">{{ r.provinceName ?? '—' }}</td>
              <td class="whitespace-nowrap text-right text-xs">{{ fmtDowntime(r.downTimeMin) }}</td>
              <td>
                <span v-if="r.slaOver === true" class="badge badge-error badge-xs">เกิน</span>
                <span v-else-if="r.slaOver === false" class="badge badge-success badge-xs">ทัน</span>
                <span v-else class="opacity-40">—</span>
              </td>
              <td v-if="showCm" class="whitespace-nowrap text-xs">
                <template v-if="r.cmRepairs?.length">
                  <RouterLink
                    v-for="cm in r.cmRepairs" :key="cm.id"
                    :to="`/faults/${cm.id}`"
                    class="link link-primary mr-1 block font-mono"
                  >{{ cm.cmNo }}</RouterLink>
                </template>
                <span v-else class="opacity-40">—</span>
              </td>
            </tr>
            <tr v-if="!page.rows.length">
              <td :colspan="showCm ? 10 : 9" class="py-6 text-center text-sm opacity-70">ไม่พบ Ticket ตามเงื่อนไขนี้</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span class="opacity-70">แสดง {{ rangeFrom }}–{{ rangeTo }} จาก {{ page.total.toLocaleString() }}</span>
        <div class="join">
          <button type="button" class="btn btn-sm join-item" :disabled="offset === 0" @click="offset = Math.max(offset - PAGE_SIZE, 0)">ก่อนหน้า</button>
          <button type="button" class="btn btn-sm join-item" :disabled="offset + PAGE_SIZE >= page.total" @click="offset = offset + PAGE_SIZE">ถัดไป</button>
        </div>
      </div>
    </template>
  </AppLayout>
</template>
