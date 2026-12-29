<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import LineMap from '@/components/line-survey/LineMap.vue'
import LinePointTable from '@/components/line-survey/LinePointTable.vue'
import { errorMessage } from '@/lib/api'
import {
  exportLine, getLineMeta, LINE_STATUS_LABEL, LINE_STATUSES, listLinePoints, mapLinePoints,
  type LineFilters, type LineMapPoint, type LineMeta, type LinePoint,
} from '@/services/line-survey.api'
import { useFlashStore } from '@/stores/flash'

/** จุดแก้ไขทุกเส้นทาง — ตาราง + แผนที่สีตามสถานะ ใช้ตัวกรองชุดเดียวกัน และ Export ตามที่กรอง */
const PAGE = 50
const EMPTY = { q: '', status: '', solution: '', province: '', team: '', company: '', from: '', to: '' } as const
const router = useRouter()
const filters = reactive<LineFilters>({ ...EMPTY })
const offset = ref(0)
const meta = ref<LineMeta | null>(null)
const points = ref<LinePoint[]>([])
const mapData = ref<{ points: LineMapPoint[]; capped: boolean }>({ points: [], capped: false })
const total = ref(0)
const loading = ref(true)
const exporting = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const scopeNote = computed(() => {
  const m = meta.value
  if (!m) return ''
  if (m.scope === 'all') return 'คุณเห็นจุดของทุกบริษัท'
  return m.scope === 'company' && m.scopeCompany ? `คุณเห็นจุดทั้งบริษัท ${m.scopeCompany}` : 'คุณเห็นเฉพาะจุดที่ตัวเองลง'
})

let seq = 0
async function load(withMap: boolean) {
  const my = ++seq
  loading.value = true
  error.value = null
  try {
    const [list, map] = await Promise.all([
      listLinePoints({ ...filters, limit: PAGE, offset: offset.value }), withMap ? mapLinePoints(filters) : Promise.resolve(null),
    ])
    if (my !== seq) return
    points.value = list.points
    total.value = list.total
    if (map) mapData.value = map
  } catch (err) {
    if (my === seq) error.value = errorMessage(err, 'โหลดจุดแก้ไขไม่สำเร็จ')
  } finally {
    if (my === seq) loading.value = false
  }
}
function go(d: number) { offset.value = Math.max(0, offset.value + d * PAGE); void load(false) }

async function doExport() {
  exporting.value = true
  error.value = null
  try { await exportLine(filters) } catch (err) { error.value = errorMessage(err, 'ส่งออกไม่สำเร็จ') } finally { exporting.value = false }
}

onMounted(async () => {
  notice.value = useFlashStore().take()
  void load(true)
  try { meta.value = await getLineMeta() } catch { /* ไม่มีตัวเลือกกรอง ตารางยังใช้ได้ */ }
})
let timer: ReturnType<typeof setTimeout> | undefined
watch(filters, () => { clearTimeout(timer); timer = setTimeout(() => { offset.value = 0; void load(true) }, 300) })
</script>

<template>
  <AppLayout>
    <PageHeader title="งานแก้ไขแนวสาย OLT" description="จุดแก้ไขที่ลงไว้ทั้งหมด">
      <template #actions>
        <RouterLink to="/line-survey/routes" class="btn btn-ghost btn-sm">เส้นทาง</RouterLink>
        <button type="button" class="btn btn-sm" :disabled="exporting || !total" @click="doExport"><span v-if="exporting" class="loading loading-spinner loading-xs" />ส่งออก Excel ตามที่กรอง</button>
        <RouterLink v-if="meta?.can.routes" to="/line-survey/import" class="btn btn-sm">นำเข้า Excel</RouterLink>
        <RouterLink to="/line-survey/points/new" class="btn btn-primary btn-sm">เพิ่มจุดแก้ไข</RouterLink>
      </template>
    </PageHeader>

    <div class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body p-4">
        <div class="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ค้นหา</span><input v-model="filters.q" type="search" placeholder="No. · OLT · สถานี · NNID" class="input input-sm input-bordered w-full"></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">สถานะ</span><select v-model="filters.status" data-testid="line-status" class="select select-sm select-bordered w-full"><option value="">ทุกสถานะ</option><option v-for="s in LINE_STATUSES" :key="s" :value="s">{{ LINE_STATUS_LABEL[s] }}</option></select></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Type Solution</span><select v-model="filters.solution" class="select select-sm select-bordered w-full"><option value="">ทุกแบบ</option><option v-for="s in meta?.solutions" :key="s.id" :value="String(s.id)">{{ s.name }}</option></select></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">จังหวัด</span><select v-model="filters.province" class="select select-sm select-bordered w-full"><option value="">ทุกจังหวัด</option><option v-for="v in meta?.provinces" :key="v">{{ v }}</option></select></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ทีม</span><select v-model="filters.team" class="select select-sm select-bordered w-full"><option value="">ทุกทีม</option><option v-for="v in meta?.teams" :key="v">{{ v }}</option></select></label>
          <label v-if="meta?.companies.length" class="flex flex-col gap-1"><span class="text-xs opacity-70">บริษัท</span><select v-model="filters.company" class="select select-sm select-bordered w-full"><option value="">ทุกบริษัท</option><option v-for="v in meta.companies" :key="v.id" :value="String(v.id)">{{ v.code }}</option><option value="none">ไม่มีบริษัท</option></select></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">สำรวจ ตั้งแต่</span><input v-model="filters.from" type="date" class="input input-sm input-bordered w-full"></label>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ถึง</span><input v-model="filters.to" type="date" class="input input-sm input-bordered w-full"></label>
          <button type="button" class="btn btn-ghost btn-sm self-end" @click="Object.assign(filters, EMPTY)">ล้างตัวกรอง</button>
        </div>
        <p class="text-xs opacity-70">{{ scopeNote }}</p>
      </div>
    </div>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>
    <LineMap class="mb-2" :points="mapData.points" @open="(id) => router.push(`/line-survey/points/${id}`)" />
    <p v-if="mapData.capped" class="mb-2 text-xs text-warning">แผนที่แสดงได้ไม่เกิน 3,000 จุดล่าสุด — กรองให้แคบลงเพื่อดูครบ</p>

    <div class="mb-2 mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span data-testid="line-total">ทั้งหมด {{ total.toLocaleString() }} จุด</span>
      <div v-if="total > PAGE" class="join">
        <button type="button" class="btn btn-sm join-item" :disabled="!offset || loading" @click="go(-1)">ก่อนหน้า</button>
        <button type="button" class="btn btn-sm join-item" :disabled="offset + PAGE >= total || loading" @click="go(1)">ถัดไป</button>
      </div>
    </div>
    <LinePointTable v-if="points.length" :points="points" :class="{ 'opacity-60': loading }" />
    <p v-else-if="!loading" class="text-sm opacity-70">ไม่มีจุดแก้ไขตามเงื่อนไขนี้</p>
  </AppLayout>
</template>
