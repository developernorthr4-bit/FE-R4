<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import LineRouteEditor from '@/components/line-survey/LineRouteEditor.vue'
import { errorMessage } from '@/lib/api'
import {
  exportLine, getLineMeta, listLineRoutes, SUM_KEYS, SUM_LABEL, type LineFilters, type LineMeta, type LineRoute,
} from '@/services/line-survey.api'
import { useFlashStore } from '@/stores/flash'

/** เส้นทาง OLT → Uplink ทั้งหมด (ชีต "P1  OLT to Uplink") — ยอดนับจากจุดในระบบ แบบที่ยังไม่มีจุดใช้เลขจากไฟล์ */
const router = useRouter()
const filters = reactive<LineFilters>({ q: '', phase: '', province: '', team: '', week: '' })
const work = ref<'' | 'overdue' | 'open' | 'mismatch'>('')
const meta = ref<LineMeta | null>(null)
const rows = ref<LineRoute[]>([])
const loading = ref(true)
const exporting = ref(false)
const adding = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const shown = computed(() => rows.value.filter((r) =>
  work.value === 'overdue' ? r.overdue > 0 : work.value === 'open' ? r.points > r.done : work.value === 'mismatch' ? r.mismatch.length > 0 : true))
const total = computed(() => SUM_KEYS.map((k) => ({
  k, n: shown.value.reduce((s, r) => s + r.sums[k].n, 0), m: shown.value.reduce((s, r) => s + r.sums[k].m, 0),
})))

let seq = 0
async function load() {
  const my = ++seq
  loading.value = true
  error.value = null
  try {
    const list = await listLineRoutes(filters)
    if (my === seq) rows.value = list
  } catch (err) {
    if (my === seq) error.value = errorMessage(err, 'โหลดเส้นทางไม่สำเร็จ')
  } finally {
    if (my === seq) loading.value = false
  }
}

async function doExport() {
  exporting.value = true
  error.value = null
  try { await exportLine(filters) } catch (err) { error.value = errorMessage(err, 'ส่งออกไม่สำเร็จ') } finally { exporting.value = false }
}

onMounted(async () => {
  notice.value = useFlashStore().take()
  void load()
  try { meta.value = await getLineMeta() } catch { /* ตารางยังใช้ได้ แค่ไม่มีตัวเลือกกรอง */ }
})
let timer: ReturnType<typeof setTimeout> | undefined
watch(filters, () => { clearTimeout(timer); timer = setTimeout(load, 300) })
</script>

<template>
  <AppLayout>
    <PageHeader title="งานแก้ไขแนวสาย OLT" description="เส้นทาง OLT → Uplink ที่เข้าสำรวจ และยอดจุดที่ต้องแก้">
      <template #actions>
        <RouterLink to="/line-survey/points" class="btn btn-ghost btn-sm">จุดแก้ไขทั้งหมด</RouterLink>
        <button type="button" class="btn btn-sm" :disabled="exporting || !rows.length" data-testid="line-export" @click="doExport">
          <span v-if="exporting" class="loading loading-spinner loading-xs" />ส่งออก Excel
        </button>
        <RouterLink v-if="meta?.can.routes" to="/line-survey/import" class="btn btn-sm">นำเข้า Excel</RouterLink>
        <button v-if="meta?.can.routes" type="button" class="btn btn-sm" @click="adding = true">เพิ่มเส้นทาง</button>
        <RouterLink to="/line-survey/points/new" class="btn btn-primary btn-sm">เพิ่มจุดแก้ไข</RouterLink>
      </template>
    </PageHeader>

    <div class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ค้นหา</span><input v-model="filters.q" type="search" placeholder="No. · OLT · สถานี · NNID" class="input input-sm input-bordered w-full"></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">เฟส</span><select v-model="filters.phase" class="select select-sm select-bordered w-full"><option value="">ทุกเฟส</option><option v-for="v in meta?.phases" :key="v">{{ v }}</option></select></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">จังหวัด</span><select v-model="filters.province" class="select select-sm select-bordered w-full"><option value="">ทุกจังหวัด</option><option v-for="v in meta?.provinces" :key="v">{{ v }}</option></select></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ทีม</span><select v-model="filters.team" class="select select-sm select-bordered w-full"><option value="">ทุกทีม</option><option v-for="v in meta?.teams" :key="v">{{ v }}</option></select></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Plan WK</span><select v-model="filters.week" class="select select-sm select-bordered w-full"><option value="">ทุกสัปดาห์</option><option v-for="v in meta?.weeks" :key="v">{{ v }}</option></select></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">งานแก้ไข</span><select v-model="work" class="select select-sm select-bordered w-full"><option value="">ทั้งหมด</option><option value="open">ยังแก้ไม่ครบ</option><option value="overdue">มีจุดเลยแผน</option><option value="mismatch">ยอดไม่ตรงไฟล์</option></select></label>
      </div>
    </div>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading && !rows.length" class="mt-10 flex justify-center"><span class="loading loading-spinner loading-lg opacity-60" /></div>
    <div v-else-if="!shown.length" class="card border border-base-300 bg-base-100">
      <div class="card-body text-sm opacity-70">ไม่มีเส้นทางตามเงื่อนไขนี้<template v-if="meta?.can.routes && !meta.phases.length"> — เริ่มด้วยการนำเข้าไฟล์ Excel</template></div>
    </div>
    <template v-else>
      <p class="mb-2 text-sm">
        {{ shown.length.toLocaleString() }} เส้นทาง
        <span v-for="t in total" :key="t.k" class="opacity-70"> · {{ SUM_LABEL[t.k] }} {{ t.n.toLocaleString() }} จุด {{ t.m.toLocaleString() }} ม.</span>
      </p>
      <div class="card overflow-x-auto border border-base-300 bg-base-100" :class="{ 'opacity-60': loading }">
        <table class="table table-sm">
          <thead>
            <tr>
              <th>No.</th><th>OLT</th><th>Uplink</th><th>จังหวัด</th><th>ทีม</th><th>Plan / Actual WK</th>
              <th v-for="k in SUM_KEYS" :key="k" class="text-right">{{ SUM_LABEL[k] }}</th><th>แก้แล้ว</th><th>Route Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in shown" :key="r.id" class="hover">
              <td class="whitespace-nowrap"><RouterLink :to="`/line-survey/routes/${r.id}`" class="link link-primary font-medium">{{ r.phase }}-{{ r.no }}</RouterLink></td>
              <td class="whitespace-nowrap font-mono text-xs">{{ r.oltName }}</td>
              <td class="whitespace-nowrap font-mono text-xs">{{ r.uplinkSite ?? '—' }}</td>
              <td class="whitespace-nowrap text-xs">{{ r.province ?? '—' }}</td>
              <td class="whitespace-nowrap">{{ r.team ?? '—' }}</td>
              <td class="whitespace-nowrap">{{ r.planWk ?? '—' }} / {{ r.actualWk ?? '—' }}</td>
              <td v-for="k in SUM_KEYS" :key="k" class="whitespace-nowrap text-right">
                <template v-if="r.sums[k].n">{{ r.sums[k].n }} จุด · {{ r.sums[k].m.toLocaleString() }} ม.</template><span v-else class="opacity-40">—</span>
                <span v-if="r.mismatch.includes(k)" class="block text-xs text-warning">ไฟล์: {{ r.file[k].n }} จุด · {{ r.file[k].m.toLocaleString() }} ม.</span>
              </td>
              <td class="whitespace-nowrap">
                <template v-if="r.points">{{ r.done }}/{{ r.points }}</template><span v-else class="opacity-40">—</span>
                <span v-if="r.overdue" class="badge badge-error badge-sm ml-1">เลยแผน {{ r.overdue }}</span>
              </td>
              <td class="whitespace-nowrap">{{ r.routeStatus ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <LineRouteEditor v-if="adding" :route="null" :phase="meta?.phases.at(-1)" @close="adding = false" @saved="(r) => router.push(`/line-survey/routes/${r.id}`)" />
  </AppLayout>
</template>
