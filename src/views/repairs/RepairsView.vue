<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import RepairTypeManager from '@/components/repairs/RepairTypeManager.vue'
import { errorMessage } from '@/lib/api'
import { formatDate, formatDateTime, relativeTime } from '@/lib/format'
import {
  getRepairMeta, listRepairs, REF_FIELD, REPAIR_STATUS_BADGE, REPAIR_STATUS_HINT, REPAIR_STATUS_LABEL,
  type RepairFilters, type RepairMeta, type RepairRow,
} from '@/services/repairs.api'
import { useFlashStore } from '@/stores/flash'

/**
 * รายการบันทึกงาน Before / After (Track#B) — BE กรองให้แล้วว่าเห็นรายการของใคร (auth/work-scope.ts ใน BE)
 * dev/ผู้คุมงาน = ทุกบริษัท · admin = ทั้งบริษัท · editor/viewer = เฉพาะที่ตัวเองลง
 * ตัวกรองบริษัทโชว์เฉพาะคนที่เห็นทุกบริษัท · "เฉพาะที่ฉันลง" ซ่อนเมื่อเห็นแค่ของตัวเองอยู่แล้ว
 * ปุ่ม "ประเภทงาน" เฉพาะ admin ขึ้นไป
 */
const PAGE_SIZE = 25

const filters = reactive<RepairFilters>({ q: '', status: '', type: '', company: '', from: '', to: '', mine: false, offset: 0 })
const meta = ref<RepairMeta | null>(null)
const rows = ref<RepairRow[]>([])
const total = ref(0)
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const page = computed(() => Math.floor((filters.offset ?? 0) / PAGE_SIZE) + 1)
const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
const photoMin = computed(() => meta.value?.photoMin ?? 3)
const showTypes = ref(false)

/** บอกผู้ใช้ว่ารายการนี้เป็นงานของใคร — BE เก่าไม่ส่ง scope = ไม่บอก */
const scopeNote = computed(() => {
  const m = meta.value
  if (!m?.scope) return null
  if (m.scope === 'all') return 'คุณเห็นงานของทุกบริษัท'
  if (m.scope === 'company') {
    return m.scopeCompany
      ? `คุณเห็นงานทั้งบริษัท ${m.scopeCompany}`
      : 'คุณยังไม่มีบริษัท — เห็นเฉพาะงานที่ตัวเองลง'
  }
  return 'คุณเห็นเฉพาะงานที่ตัวเองลง'
})

let seq = 0
let qTimer: ReturnType<typeof setTimeout> | undefined

async function load() {
  const my = ++seq
  loading.value = true
  error.value = null
  try {
    const data = await listRepairs({ ...filters, limit: PAGE_SIZE })
    if (my !== seq) return
    rows.value = data.jobs
    total.value = data.total
  } catch (err) {
    if (my === seq) error.value = errorMessage(err, 'โหลดรายการไม่สำเร็จ')
  } finally {
    if (my === seq) loading.value = false
  }
}

function resetPage() { filters.offset = 0 }
function clearFilters() {
  Object.assign(filters, { q: '', status: '', type: '', company: '', from: '', to: '', mine: false, offset: 0 })
}

async function loadMeta() {
  try {
    meta.value = await getRepairMeta()
  } catch {
    // รายการยังใช้ได้ — แค่ไม่มีตัวกรองบริษัท/ประเภท
  }
}

/** ประเภทงานเปลี่ยน — ชื่อในตารางมาจาก BE ต้องโหลดใหม่ทั้งสองก้อน */
function onTypesChanged() {
  void loadMeta()
  void load()
}

onMounted(() => {
  notice.value = useFlashStore().take()
  void loadMeta()
})

// ช่องค้นหาหน่วง 300 ms · ตัวกรองอื่นโหลดทันที
watch(() => filters.q, () => {
  clearTimeout(qTimer)
  qTimer = setTimeout(() => { resetPage(); void load() }, 300)
})
watch(() => [filters.status, filters.type, filters.company, filters.from, filters.to, filters.mine, filters.offset], () => { void load() }, { immediate: true })
</script>

<template>
  <AppLayout>
    <PageHeader title="บันทึกงาน Before / After" description="หลักฐานการเข้าทำงานต่อ Ticket หรือ Plan Work — รูปก่อน/หลังทำ และวิดีโอก่อนทำ ระหว่างทำ หลังทำ">
      <template #actions>
        <button v-if="meta?.canManageTypes" type="button" class="btn btn-ghost" @click="showTypes = true">ประเภทงาน</button>
        <RouterLink to="/repairs/new" class="btn btn-primary">บันทึกงาน</RouterLink>
      </template>
    </PageHeader>

    <div v-if="meta && !meta.driveReady" role="alert" class="alert alert-warning mb-4 text-sm">
      <span>ยังไม่ได้เชื่อม Google Drive — สร้างรายการได้ แต่ยังอัปโหลดรูป/วิดีโอไม่ได้ (แจ้งผู้ดูแลระบบ)</span>
    </div>

    <div class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body p-4">
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">ค้นหา</span>
            <input v-model="filters.q" type="search" placeholder="เลข Ticket / PW · เลขที่ RP-" class="input input-sm input-bordered w-full">
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">ประเภทงาน</span>
            <select v-model="filters.type" class="select select-sm select-bordered w-full" @change="resetPage">
              <option value="">ทุกประเภท</option>
              <option v-for="t in meta?.types ?? []" :key="t.id" :value="String(t.id)">{{ t.name }}{{ t.isActive ? '' : ' (ปิดใช้งาน)' }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">สถานะ</span>
            <select v-model="filters.status" class="select select-sm select-bordered w-full" @change="resetPage">
              <option value="">ทุกสถานะ</option>
              <option v-for="(label, s) in REPAIR_STATUS_LABEL" :key="s" :value="s">{{ label }}</option>
            </select>
          </label>
          <label v-if="meta?.scopeAll" class="flex flex-col gap-1">
            <span class="text-xs opacity-70">บริษัท</span>
            <select v-model="filters.company" class="select select-sm select-bordered w-full" aria-label="กรองตามบริษัท" @change="resetPage">
              <option value="">ทุกบริษัท</option>
              <option v-for="co in meta.companies" :key="co.id" :value="String(co.id)">{{ co.code }}</option>
              <option value="none">ไม่มีบริษัท</option>
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">วันที่ทำงาน ตั้งแต่</span>
            <input v-model="filters.from" type="date" class="input input-sm input-bordered w-full" @change="resetPage">
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs opacity-70">ถึง</span>
            <input v-model="filters.to" type="date" class="input input-sm input-bordered w-full" @change="resetPage">
          </label>
          <label v-if="meta?.scope !== 'own'" class="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm">
            <input v-model="filters.mine" type="checkbox" class="checkbox checkbox-sm" @change="resetPage">
            เฉพาะที่ฉันลง
          </label>
          <div class="self-end pb-1">
            <button type="button" class="btn btn-ghost btn-sm" @click="clearFilters">ล้างตัวกรอง</button>
          </div>
        </div>
        <p v-if="scopeNote" class="mt-2 text-xs opacity-70" data-testid="repair-scope-note">{{ scopeNote }}</p>
      </div>
    </div>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading && !rows.length" class="mt-10 flex justify-center">
      <span class="loading loading-spinner loading-lg opacity-60" />
    </div>

    <div v-else-if="!rows.length" class="card border border-base-300 bg-base-100">
      <div class="card-body text-sm opacity-70">ยังไม่มีรายการตามเงื่อนไขนี้ — กด "บันทึกงาน" เพื่อเริ่ม</div>
    </div>

    <template v-else>
      <div class="card overflow-x-auto border border-base-300 bg-base-100" :class="{ 'opacity-60': loading }">
        <table class="table table-sm">
          <thead>
            <tr>
              <th>เลขที่</th>
              <th>ประเภทงาน</th>
              <th>Ticket / PW</th>
              <th>วันที่ทำงาน</th>
              <th>บริษัท</th>
              <th>ผู้ลงข้อมูล</th>
              <th class="text-right">Before</th>
              <th class="text-right">After</th>
              <th class="text-right">วิดีโอ</th>
              <th>สถานะ</th>
              <th>แก้ล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.id" class="hover">
              <td class="whitespace-nowrap">
                <RouterLink :to="`/repairs/${r.id}`" class="link link-primary font-medium">{{ r.jobNo }}</RouterLink>
              </td>
              <td class="whitespace-nowrap">{{ r.jobTypeName }}</td>
              <td class="whitespace-nowrap font-mono" :title="REF_FIELD[r.refKind]?.label">{{ r.ticketNo }}</td>
              <td class="whitespace-nowrap">{{ formatDate(r.repairDate) }}</td>
              <td class="whitespace-nowrap">{{ r.companyCode ?? '—' }}</td>
              <td class="whitespace-nowrap">{{ r.createdByName }}</td>
              <td class="text-right" :class="{ 'text-warning': r.before < photoMin }">{{ r.before }}</td>
              <td class="text-right" :class="{ 'text-warning': r.after < photoMin }">{{ r.after }}</td>
              <td class="whitespace-nowrap text-right">
                {{ r.videos || '—' }}
                <span v-if="r.videosExpired" class="text-xs opacity-50" title="วิดีโอที่ระบบลบตามกำหนดแล้ว">(+{{ r.videosExpired }} ลบแล้ว)</span>
                <span class="text-xs" :class="r.videoPhases < 3 ? 'text-warning' : 'opacity-50'" title="ช่วงวิดีโอที่มีแล้ว: ก่อนทำ / ระหว่างทำ / หลังทำ">
                  · {{ r.videoPhases }}/3 ช่วง
                </span>
              </td>
              <td>
                <span class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[r.status]" :title="REPAIR_STATUS_HINT[r.status]">{{ REPAIR_STATUS_LABEL[r.status] }}</span>
              </td>
              <td class="whitespace-nowrap text-xs opacity-60" :title="formatDateTime(r.updatedAt)">{{ relativeTime(r.updatedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span class="opacity-70">ทั้งหมด {{ total.toLocaleString() }} รายการ · หน้า {{ page }} จาก {{ pages }}</span>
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

    <RepairTypeManager v-if="showTypes" @close="showTypes = false" @changed="onTypesChanged" />
  </AppLayout>
</template>
