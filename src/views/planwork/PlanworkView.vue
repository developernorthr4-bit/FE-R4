<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime, todayLocal } from '@/lib/format'
import {
  listPlanwork, PLAN_STATUS_BADGE, PLAN_STATUS_HINT, PLAN_STATUS_LABEL, PLAN_STATUSES,
  type PlanFilters, type PlanList, type PlanRow, type PlanStatus,
} from '@/services/planwork.api'
import { useFlashStore } from '@/stores/flash'

/**
 * แผนงาน (Planwork) + Overrun — รายการงาน CR/CRQ ที่นำเข้า พร้อมสถานะเทียบกับบันทึกงาน Before / After
 * ปุ่มสถานะด้านบนนับตามตัวกรองอื่น (ไม่รวมตัวกรองสถานะ) · ปุ่มนำเข้าเฉพาะ Admin ขึ้นไป (BE บอกใน can)
 */
const PAGE_SIZE = 50

const filters = reactive<PlanFilters>({ q: '', status: '', key: false, from: '', to: '', offset: 0 })
const data = ref<PlanList | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const rows = computed<PlanRow[]>(() => data.value?.items ?? [])
const total = computed(() => data.value?.total ?? 0)
const page = computed(() => Math.floor((filters.offset ?? 0) / PAGE_SIZE) + 1)
const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
const isToday = computed(() => filters.from === todayLocal() && filters.to === todayLocal())

let seq = 0
let qTimer: ReturnType<typeof setTimeout> | undefined

async function load() {
  const my = ++seq
  loading.value = true
  error.value = null
  try {
    const d = await listPlanwork({ ...filters, limit: PAGE_SIZE })
    if (my !== seq) return
    data.value = d
  } catch (err) {
    if (my === seq) error.value = errorMessage(err, 'โหลดแผนงานไม่สำเร็จ')
  } finally {
    if (my === seq) loading.value = false
  }
}

function resetPage() { filters.offset = 0 }
function setStatus(s: PlanStatus | '') {
  filters.status = filters.status === s ? '' : s
  resetPage()
}
function today() {
  const t = todayLocal()
  Object.assign(filters, { from: t, to: t, offset: 0 })
}
function clearFilters() {
  Object.assign(filters, { q: '', status: '', key: false, from: '', to: '', offset: 0 })
}

onMounted(() => { notice.value = useFlashStore().take() })

watch(() => filters.q, () => {
  clearTimeout(qTimer)
  qTimer = setTimeout(() => { resetPage(); void load() }, 300)
})
watch(() => [filters.status, filters.key, filters.from, filters.to, filters.offset], () => { void load() }, { immediate: true })
</script>

<template>
  <AppLayout>
    <PageHeader title="แผนงาน (Planwork)" description="งาน CR / CRQ จากแผนงานรายวัน — เลยเวลาสิ้นสุดแล้วยังไม่มีบันทึกงาน Before / After = Overrun">
      <template #actions>
        <RouterLink v-if="data?.can.import" to="/planwork/import" class="btn btn-primary">นำเข้าแผนงาน</RouterLink>
      </template>
    </PageHeader>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>

    <div class="mb-4 flex flex-wrap gap-2" role="group" aria-label="กรองตามสถานะ">
      <button
        type="button" class="btn btn-sm" :class="filters.status === '' ? 'btn-active' : 'btn-ghost border-base-300'"
        :aria-pressed="filters.status === ''" @click="setStatus('')"
      >
        ทั้งหมด <span class="badge badge-sm">{{ (data?.all ?? 0).toLocaleString() }}</span>
      </button>
      <button
        v-for="s in PLAN_STATUSES" :key="s" type="button" class="btn btn-sm"
        :class="filters.status === s ? 'btn-active' : 'btn-ghost border-base-300'"
        :aria-pressed="filters.status === s" :title="PLAN_STATUS_HINT[s]" :data-testid="`plan-chip-${s}`" @click="setStatus(s)"
      >
        {{ PLAN_STATUS_LABEL[s] }}
        <span class="badge badge-sm" :class="PLAN_STATUS_BADGE[s]">{{ (data?.counts[s] ?? 0).toLocaleString() }}</span>
      </button>
    </div>

    <div class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body p-4">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="flex flex-col gap-1 lg:col-span-2">
            <span class="text-xs opacity-70">ค้นหา</span>
            <input v-model="filters.q" type="search" placeholder="เลข CR / CRQ · หัวข้อ · รหัสสถานี" class="input input-sm input-bordered w-full">
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">วันที่ของงาน ตั้งแต่</span>
            <input v-model="filters.from" type="date" class="input input-sm input-bordered w-full" @change="resetPage">
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">ถึง</span>
            <input v-model="filters.to" type="date" class="input input-sm input-bordered w-full" @change="resetPage">
          </label>
          <label class="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm">
            <input v-model="filters.key" type="checkbox" class="checkbox checkbox-sm" @change="resetPage">
            เฉพาะงานในสถานีสำคัญ
          </label>
          <div class="flex flex-wrap gap-2 self-end pb-1 lg:col-span-3">
            <button type="button" class="btn btn-sm" :class="isToday ? 'btn-active' : 'btn-ghost'" @click="today">วันนี้</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="clearFilters">ล้างตัวกรอง</button>
          </div>
        </div>
        <p class="mt-2 text-xs opacity-60">วันที่ของงาน = ช่วงเริ่มถึงสิ้นสุดตามแผน (หรือวันที่ที่งานอยู่ในแผนที่นำเข้า) คร่อมวันที่เลือก</p>
      </div>
    </div>

    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading && !rows.length" class="mt-10 flex justify-center">
      <span class="loading loading-spinner loading-lg opacity-60" />
    </div>

    <div v-else-if="!rows.length" class="card border border-base-300 bg-base-100">
      <div class="card-body text-sm opacity-70">
        ไม่มีงานตามเงื่อนไขนี้<template v-if="data?.can.import"> — กด "นำเข้าแผนงาน" เพื่อเพิ่มงาน</template>
      </div>
    </div>

    <template v-else>
      <div class="card overflow-x-auto border border-base-300 bg-base-100" :class="{ 'opacity-60': loading }">
        <table class="table table-sm">
          <thead>
            <tr>
              <th>เลขงาน</th>
              <th>สถานะ</th>
              <th class="min-w-64">หัวข้อ</th>
              <th>เริ่ม / สิ้นสุด</th>
              <th>สถานะ ITSM</th>
              <th class="text-right">Before / After</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.id" class="hover" :data-testid="`plan-row-${r.refNo}`">
              <td class="whitespace-nowrap">
                <RouterLink :to="`/planwork/${r.refNo}`" class="link link-primary font-mono font-medium">{{ r.refNo }}</RouterLink>
              </td>
              <td>
                <span class="badge badge-sm whitespace-nowrap" :class="PLAN_STATUS_BADGE[r.status]" :title="PLAN_STATUS_HINT[r.status]">{{ PLAN_STATUS_LABEL[r.status] }}</span>
              </td>
              <td>
                <div class="flex flex-wrap items-center gap-1">
                  <span v-if="r.keySite" class="badge badge-warning badge-sm whitespace-nowrap" title="อยู่ในส่วน LOCATION_OF_ACTIVITY Planwork (DN_PN)">
                    สถานีสำคัญ{{ r.keyRegion ? ` · ${r.keyRegion}` : '' }}
                  </span>
                  <span class="line-clamp-2" :title="r.subject ?? ''">{{ r.subject ?? '—' }}</span>
                </div>
                <span v-if="r.elementCount" class="text-xs opacity-50">{{ r.elementCount.toLocaleString() }} สถานี/ลิงก์</span>
              </td>
              <td class="whitespace-nowrap text-xs">
                <div>{{ formatDateTime(r.startAt) }}</div>
                <div :class="{ 'font-semibold text-error': r.status === 'overrun' }">ถึง {{ formatDateTime(r.endAt) }}</div>
              </td>
              <td class="whitespace-nowrap text-xs">
                <div>{{ r.itsmStatus ?? '—' }}</div>
                <div v-if="r.serviceImpact !== null" class="opacity-60">{{ r.serviceImpact ? 'กระทบบริการ' : 'ไม่กระทบบริการ' }}</div>
              </td>
              <td class="whitespace-nowrap text-right">
                {{ r.records || '—' }}
                <span v-if="r.drafts" class="block text-xs text-warning" title="ช่างลงไว้แล้วแต่ยังไม่กดส่ง — ยังไม่นับ">ร่าง {{ r.drafts }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span class="opacity-70">ทั้งหมด {{ total.toLocaleString() }} งาน · หน้า {{ page }} จาก {{ pages }}</span>
        <div class="join">
          <button
            type="button" class="btn btn-sm join-item" :disabled="(filters.offset ?? 0) === 0"
            @click="filters.offset = Math.max((filters.offset ?? 0) - PAGE_SIZE, 0)"
          >
            ก่อนหน้า
          </button>
          <button
            type="button" class="btn btn-sm join-item" :disabled="(filters.offset ?? 0) + PAGE_SIZE >= total"
            @click="filters.offset = (filters.offset ?? 0) + PAGE_SIZE"
          >
            ถัดไป
          </button>
        </div>
      </div>
    </template>
  </AppLayout>
</template>
