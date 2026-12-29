<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import LineMap from '@/components/line-survey/LineMap.vue'
import LinePointTable from '@/components/line-survey/LinePointTable.vue'
import LineRouteEditor from '@/components/line-survey/LineRouteEditor.vue'
import { errorMessage } from '@/lib/api'
import {
  deleteLineRoute, exportLine, getLineRoute, listLinePoints, mapLinePoints, SUM_KEYS, SUM_LABEL,
  type LineMapPoint, type LinePoint, type LineRoute,
} from '@/services/line-survey.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/** เส้นทางเดียว — ข้อมูลจากชีตเส้นทาง + ยอด 3 แบบ + จุดที่มองเห็น */
const id = String(useRoute().params.id)
const router = useRouter()
const auth = useAuthStore()
const route = ref<LineRoute | null>(null)
const points = ref<LinePoint[]>([])
const mapPoints = ref<LineMapPoint[]>([])
const loading = ref(true)
const busy = ref(false)
const editing = ref(false)
const confirming = ref(false)
const error = ref<string | null>(null)
const canManage = computed(() => auth.canDo('line-survey.routes'))
const hidden = computed(() => (route.value ? route.value.points - points.value.length : 0))

const facts = computed(() => {
  const r = route.value
  if (!r) return []
  return ([
    ['OLT State', r.oltState], ['พื้นที่', [r.subdistrict, r.district, r.province].filter(Boolean).join(' · ')], ['NNID', r.nnid],
    ['Site Uplink', r.uplinkSite], ['NodeType', r.nodeType], ['OLT Site', r.oltSite], ['Solution', r.solution], ['Survey', r.survey],
    ['Team', r.team], ['Plan / Actual WK', `${r.planWk ?? '—'} / ${r.actualWk ?? '—'}`], ['Route Status', r.routeStatus], ['Remarks', r.remarks],
  ] as const).map(([k, v]) => ({ k, v: v || '—' }))
})

async function load() {
  loading.value = true
  error.value = null
  try {
    const [r, p, m] = await Promise.all([getLineRoute(id), listLinePoints({ routeId: id, limit: 200 }), mapLinePoints({ routeId: id })])
    route.value = r
    points.value = p.points
    mapPoints.value = m.points
  } catch (err) {
    error.value = errorMessage(err, 'โหลดเส้นทางไม่สำเร็จ')
  } finally {
    loading.value = false
  }
}

async function run(fn: () => Promise<unknown>, fallback: string) {
  busy.value = true
  error.value = null
  try { await fn() } catch (err) { error.value = errorMessage(err, fallback) } finally { busy.value = false; confirming.value = false }
}
const doExport = () => run(() => exportLine({ routeId: id }), 'ส่งออกไม่สำเร็จ')
const remove = () => run(async () => {
  await deleteLineRoute(id)
  useFlashStore().set(`ลบเส้นทาง ${route.value?.phase}-${route.value?.no} แล้ว`)
  await router.push('/line-survey/routes')
}, 'ลบไม่สำเร็จ')

onMounted(load)
</script>

<template>
  <AppLayout>
    <PageHeader :title="route ? `เส้นทาง ${route.phase}-${route.no}` : 'เส้นทาง'" :description="route ? `${route.oltName} → ${route.uplinkSite ?? '—'}` : ''">
      <template #actions>
        <RouterLink to="/line-survey/routes" class="btn btn-ghost btn-sm">รายการเส้นทาง</RouterLink>
        <template v-if="route">
          <button type="button" class="btn btn-sm" :disabled="busy" @click="doExport">ส่งออก Excel</button>
          <button v-if="canManage" type="button" class="btn btn-sm" @click="editing = true">แก้เส้นทาง</button>
          <template v-if="canManage && !route.points">
            <button v-if="!confirming" type="button" class="btn btn-ghost btn-sm text-error" @click="confirming = true">ลบ</button>
            <button v-else type="button" class="btn btn-error btn-sm" :disabled="busy" @click="remove">ยืนยันลบเส้นทาง</button>
          </template>
          <RouterLink :to="{ path: '/line-survey/points/new', query: { route: id } }" class="btn btn-primary btn-sm">เพิ่มจุดแก้ไข</RouterLink>
        </template>
      </template>
    </PageHeader>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>
    <div v-if="loading && !route" class="mt-10 flex justify-center"><span class="loading loading-spinner loading-lg opacity-60" /></div>

    <template v-if="route">
      <div class="mb-4 grid gap-3 sm:grid-cols-3">
        <div v-for="k in SUM_KEYS" :key="k" class="card border border-base-300 bg-base-100">
          <div class="card-body gap-1 p-4">
            <span class="text-sm opacity-70">{{ SUM_LABEL[k] }}</span>
            <span class="text-xl font-semibold">{{ route.sums[k].n }} จุด · {{ route.sums[k].m.toLocaleString() }} ม.</span>
            <span v-if="route.mismatch.includes(k)" class="text-xs text-warning">ไม่ตรงกับไฟล์ ({{ route.file[k].n }} จุด · {{ route.file[k].m.toLocaleString() }} ม.)</span>
          </div>
        </div>
      </div>
      <dl class="card mb-4 grid grid-cols-2 gap-x-6 gap-y-3 border border-base-300 bg-base-100 p-4 text-sm sm:grid-cols-4">
        <div v-for="f in facts" :key="f.k"><dt class="text-xs opacity-60">{{ f.k }}</dt><dd class="break-words">{{ f.v }}</dd></div>
      </dl>
      <LineMap v-if="mapPoints.length" class="mb-4" :points="mapPoints" @open="(pid) => router.push(`/line-survey/points/${pid}`)" />
      <LinePointTable v-if="points.length" :points="points" />
      <p v-else class="text-sm opacity-70">ยังไม่มีจุดแก้ไขที่คุณมองเห็นในเส้นทางนี้</p>
      <p v-if="hidden > 0" class="mt-2 text-xs opacity-70">ยอดข้างบนนับรวมอีก {{ hidden }} จุดที่ไม่ได้แสดงในตาราง (คุณไม่มีสิทธิ์เห็น)</p>
    </template>
    <LineRouteEditor v-if="editing && route" :route="route" @close="editing = false" @saved="(r) => { route = r; editing = false }" />
  </AppLayout>
</template>
