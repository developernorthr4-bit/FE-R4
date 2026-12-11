<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import {
  deletePlanwork, getPlanwork, impactLabel, PLAN_STATUS_BADGE, PLAN_STATUS_HINT, PLAN_STATUS_LABEL, SOURCE_LABEL, unwaivePlanwork, waivePlanwork,
  type PlanCi, type PlanDetail,
} from '@/services/planwork.api'
import { REPAIR_STATUS_BADGE, REPAIR_STATUS_HINT, REPAIR_STATUS_LABEL } from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * งานในแผน 1 งาน — ข้อมูลจากไฟล์ ITSM / SCCD ที่นำเข้า (แถวเก่า: ข้อความแผนงาน) + บันทึกงาน Before / After ที่เลขตรงกัน (ทุกบริษัท · ข้อมูลเสริม ไม่มีผลกับสถานะ ตั้งแต่ 2026-12-11)
 * SCCD: CI ที่กระทบ แยกกลุ่มตามประเภท — CI ที่เป็นรหัสสถานี หรือ OLT ที่รู้ว่าอยู่สถานีไหน ลิงก์ไปหน้าสถานี
 * dev: ยกเว้น (ต้องมีเหตุผล) / ยกเลิกยกเว้น / ลบงานออกจากแผน
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const flash = useFlashStore()

const refNo = String(route.params.refNo)
const detail = ref<PlanDetail | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const busy = ref(false)
const waiveReason = ref('')
const confirmDelete = ref(false)

const plan = computed(() => detail.value?.plan ?? null)
const canSites = computed(() => auth.canPage(['sites', 'sites-manage']))
const submitted = computed(() => (detail.value?.records ?? []).filter((r) => r.status !== 'draft').length)
const sourceLabel = computed(() => (plan.value?.source ? SOURCE_LABEL[plan.value.source] : 'ข้อความแผนงาน (แบบเดิม)'))
const siteById = computed(() => new Map((detail.value?.sites ?? []).map((s) => [s.id, s])))

/** CI แยกกลุ่มตามประเภท — กลุ่มใหญ่ก่อน */
const ciGroups = computed(() => {
  const m = new Map<string, PlanCi[]>()
  for (const c of plan.value?.cis ?? []) {
    const k = c.type ?? 'ไม่ระบุประเภท'
    const list = m.get(k)
    if (list) list.push(c)
    else m.set(k, [c])
  }
  return [...m.entries()].map(([type, items]) => ({ type, items })).sort((a, b) => b.items.length - a.items.length || a.type.localeCompare(b.type))
})
const linkedCis = computed(() => Object.keys(detail.value?.ciSites ?? {}).length)
const ciSitesOf = (ci: string) => (detail.value?.ciSites[ci] ?? []).map((id) => siteById.value.get(id)).filter((s) => !!s)

async function load() {
  try {
    detail.value = await getPlanwork(refNo)
  } catch (err) {
    error.value = errorMessage(err, 'โหลดงานไม่สำเร็จ')
  } finally {
    loading.value = false
  }
}

async function doWaive() {
  const reason = waiveReason.value.trim()
  if (!reason) { error.value = 'กรุณาใส่เหตุผลที่ยกเว้น'; return }
  busy.value = true
  error.value = null
  notice.value = null
  try {
    await waivePlanwork(refNo, reason)
    waiveReason.value = ''
    notice.value = 'ยกเว้นแล้ว — งานนี้ไม่นับ Overrun'
    await load()
  } catch (err) {
    error.value = errorMessage(err, 'ยกเว้นไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function doUnwaive() {
  busy.value = true
  error.value = null
  notice.value = null
  try {
    await unwaivePlanwork(refNo)
    notice.value = 'ยกเลิกการยกเว้นแล้ว'
    await load()
  } catch (err) {
    error.value = errorMessage(err, 'ยกเลิกการยกเว้นไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function doDelete() {
  busy.value = true
  error.value = null
  try {
    await deletePlanwork(refNo)
    flash.set(`ลบ ${refNo} ออกจากแผนงานแล้ว`)
    await router.push('/planwork')
  } catch (err) {
    error.value = errorMessage(err, 'ลบไม่สำเร็จ')
    busy.value = false
  }
}

onMounted(() => {
  notice.value = flash.take()
  void load()
})
</script>

<template>
  <AppLayout>
    <PageHeader :title="refNo" :description="plan?.subject ?? 'แผนงาน'">
      <template #actions>
        <RouterLink to="/planwork" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink>
      </template>
    </PageHeader>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading" class="mt-10 flex justify-center">
      <span class="loading loading-spinner loading-lg opacity-60" />
    </div>

    <template v-else-if="detail && plan">
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <div class="flex flex-wrap items-center gap-2">
            <span class="badge whitespace-nowrap" :class="PLAN_STATUS_BADGE[plan.status]" data-testid="plan-status">{{ PLAN_STATUS_LABEL[plan.status] }}</span>
            <span class="text-sm opacity-70">{{ PLAN_STATUS_HINT[plan.status] }}</span>
          </div>
          <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt class="text-xs opacity-60">เริ่ม</dt>
              <dd>{{ formatDateTime(plan.startAt) }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">สิ้นสุด (ScheduledEndDate)</dt>
              <dd :class="{ 'font-semibold text-error': plan.status === 'overrun' }">{{ formatDateTime(plan.endAt) }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">สถานะใน {{ plan.source ? SOURCE_LABEL[plan.source] : 'ITSM' }}</dt>
              <dd data-testid="plan-src-status">{{ plan.itsmStatus ?? '—' }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">กระทบบริการ</dt>
              <dd>{{ impactLabel(plan.serviceImpact) }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">ระบบต้นทาง</dt>
              <dd>{{ sourceLabel }}</dd>
            </div>
            <template v-if="plan.source === 'sccd'">
              <div>
                <dt class="text-xs opacity-60">ความรุนแรง · เครือข่าย</dt>
                <dd>{{ [plan.severity, plan.network].filter(Boolean).join(' · ') || '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">ผู้ใช้ที่กระทบ</dt>
                <dd>{{ plan.impactedSubscribers === null ? '—' : `${plan.impactedSubscribers.toLocaleString()} ราย` }}</dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">ช่วงเวลาดับ</dt>
                <dd>
                  <template v-if="plan.outageStartAt || plan.outageEndAt">{{ formatDateTime(plan.outageStartAt) }} – {{ formatDateTime(plan.outageEndAt) }}</template>
                  <template v-else>—</template>
                </dd>
              </div>
              <div class="sm:col-span-2 lg:col-span-4">
                <dt class="text-xs opacity-60">สถานที่ทำงาน (LOCATION_OF_ACTIVITY)</dt>
                <dd class="break-words" data-testid="plan-location">{{ plan.location ?? '—' }}</dd>
              </div>
            </template>
            <template v-if="plan.source === 'itsm'">
              <div>
                <dt class="text-xs opacity-60">Class</dt>
                <dd>{{ plan.changeClass ?? '—' }}</dd>
              </div>
              <div class="sm:col-span-2">
                <dt class="text-xs opacity-60">หมวด (Tier1 / Tier2 / Tier3)</dt>
                <dd class="break-words">{{ plan.category ?? '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">กลุ่มผู้ทำงาน</dt>
                <dd class="break-words" data-testid="plan-impl-group">{{ plan.implementerGroup ?? '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">กลุ่ม Change Manager</dt>
                <dd class="break-words">{{ plan.managerGroup ?? '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">เริ่มจริง – จบจริง</dt>
                <dd>
                  <template v-if="plan.actualStartAt || plan.actualEndAt">{{ formatDateTime(plan.actualStartAt) }} – {{ formatDateTime(plan.actualEndAt) }}</template>
                  <template v-else>—</template>
                </dd>
              </div>
              <div>
                <dt class="text-xs opacity-60">ปิดงานใน ITSM</dt>
                <dd>{{ formatDateTime(plan.completedAt) }}</dd>
              </div>
            </template>
            <div v-if="plan.keySite">
              <dt class="text-xs opacity-60">สถานีสำคัญ (DN_PN)</dt>
              <dd>
                <span class="badge badge-warning badge-sm">{{ plan.keyRegion ?? 'สถานีสำคัญ' }}</span>
                <span v-if="plan.keyDate" class="ml-1 text-xs opacity-60">แผน {{ formatDate(plan.keyDate) }}</span>
                <span v-if="plan.keyNote" class="block font-mono text-xs">{{ plan.keyNote }}</span>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">{{ plan.source ? 'อยู่ในไฟล์ที่นำเข้าวันที่' : 'อยู่ในแผนวันที่' }}</dt>
              <dd>
                {{ formatDate(plan.firstSeenOn) }}<template v-if="plan.lastSeenOn !== plan.firstSeenOn"> – {{ formatDate(plan.lastSeenOn) }}</template>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">นำเข้าล่าสุด</dt>
              <dd>{{ formatDateTime(plan.updatedAt) }}<template v-if="plan.updatedByName"> · {{ plan.updatedByName }}</template></dd>
            </div>
            <div v-if="plan.subject" class="sm:col-span-2 lg:col-span-4">
              <dt class="text-xs opacity-60">หัวข้อ</dt>
              <dd class="break-words">{{ plan.subject }}</dd>
            </div>
            <div v-if="plan.reason" class="sm:col-span-2 lg:col-span-4">
              <dt class="text-xs opacity-60">{{ plan.source === 'sccd' ? 'เหตุผล (REASON_FOR_CHANGE)' : 'รายละเอียด' }}</dt>
              <dd class="whitespace-pre-line">{{ plan.reason }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">
            บันทึกงาน Before / After <span class="text-sm font-normal opacity-60">ส่งแล้ว {{ submitted }} รายการ</span>
          </h2>
          <p class="text-xs opacity-60" data-testid="plan-records-note">ข้อมูลเสริม — ไม่มีผลกับ Overrun (Overrun ดูจากสถานะในระบบต้นทาง)</p>
          <p v-if="!detail.records.length" class="text-sm opacity-70">
            ยังไม่มีบันทึกงานที่ใช้เลข <span class="font-mono">{{ plan.refNo }}</span> — ช่างลงที่หน้า "บันทึกงาน Before / After" โดยเลือกประเภทงานแบบ PW แล้วกรอกเลขนี้
          </p>
          <div v-else class="overflow-x-auto">
            <table class="table table-sm">
              <thead>
                <tr><th>เลขที่</th><th>วันที่ทำงาน</th><th>บริษัท</th><th>สถานะ</th><th>ส่งเมื่อ</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in detail.records" :key="r.id">
                  <td class="whitespace-nowrap">
                    <RouterLink v-if="r.canOpen" :to="`/repairs/${r.id}`" class="link link-primary font-medium">{{ r.jobNo }}</RouterLink>
                    <template v-else>{{ r.jobNo }}</template>
                  </td>
                  <td class="whitespace-nowrap">{{ formatDate(r.repairDate) }}</td>
                  <td class="whitespace-nowrap">{{ r.companyCode ?? 'ไม่มีบริษัท' }}</td>
                  <td>
                    <span class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[r.status]" :title="REPAIR_STATUS_HINT[r.status]">{{ REPAIR_STATUS_LABEL[r.status] }}</span>
                    <span v-if="r.status === 'draft'" class="ml-1 text-xs text-warning">ยังไม่กดส่ง</span>
                  </td>
                  <td class="whitespace-nowrap text-xs">{{ formatDateTime(r.submittedAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section v-if="plan.waivedAt || detail.can.waive" class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">ยกเว้น Overrun</h2>
          <div v-if="plan.waivedAt" class="text-sm">
            <p>ยกเว้นเมื่อ {{ formatDateTime(plan.waivedAt) }}<template v-if="plan.waivedByName"> โดย {{ plan.waivedByName }}</template></p>
            <p class="mt-1 whitespace-pre-line"><span class="opacity-60">เหตุผล:</span> {{ plan.waiveReason }}</p>
            <button v-if="detail.can.waive" type="button" class="btn btn-ghost btn-sm mt-2" :disabled="busy" data-testid="plan-unwaive" @click="doUnwaive">
              ยกเลิกการยกเว้น
            </button>
          </div>
          <template v-else>
            <p class="text-sm opacity-70">ปิดไม่ให้นับ Overrun ทั้งที่สถานะในระบบต้นทางยังไม่ Closed — เฉพาะ Dev · ต้องใส่เหตุผล</p>
            <textarea
              v-model="waiveReason" rows="2" maxlength="500" class="textarea textarea-bordered w-full text-sm"
              placeholder="เช่น งานยกเลิก · ไม่ใช่งานลงพื้นที่ของทีม" data-testid="plan-waive-reason"
            />
            <div>
              <button type="button" class="btn btn-sm btn-neutral" :disabled="busy || !waiveReason.trim()" data-testid="plan-waive" @click="doWaive">
                ยกเว้น (ไม่นับ Overrun)
              </button>
            </div>
          </template>
        </div>
      </section>

      <section v-if="plan.cis.length" class="card mb-4 border border-base-300 bg-base-100" data-testid="plan-cis">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">
            CI ที่กระทบ <span class="text-sm font-normal opacity-60">{{ plan.cis.length.toLocaleString() }} รายการ<template v-if="linkedCis"> · ลิงก์สถานีได้ {{ linkedCis.toLocaleString() }}</template></span>
          </h2>
          <div class="flex flex-wrap gap-1 text-xs">
            <span v-for="g in ciGroups" :key="g.type" class="badge badge-ghost badge-sm">{{ g.type }} {{ g.items.length.toLocaleString() }}</span>
          </div>
          <details
            v-for="g in ciGroups" :key="g.type" class="rounded-box border border-base-300"
            :open="ciGroups.length === 1 || g.items.length <= 10" :data-testid="`ci-group-${g.type}`"
          >
            <summary class="cursor-pointer px-3 py-2 text-sm font-medium">
              {{ g.type }} <span class="font-normal opacity-60">{{ g.items.length.toLocaleString() }} รายการ</span>
            </summary>
            <div class="overflow-x-auto px-1 pb-2">
              <table class="table table-xs">
                <thead><tr><th>CI</th><th>คำอธิบาย</th><th>สถานีในระบบ</th></tr></thead>
                <tbody>
                  <tr v-for="c in g.items" :key="c.ci">
                    <td class="whitespace-nowrap font-mono">{{ c.ci }}</td>
                    <td class="min-w-48 break-words">{{ c.desc ?? '—' }}</td>
                    <td class="whitespace-nowrap">
                      <template v-for="s in ciSitesOf(c.ci)" :key="s.id">
                        <RouterLink v-if="canSites" :to="`/sites/${s.id}/edit`" class="link link-primary mr-2 font-mono">{{ s.siteCode }}</RouterLink>
                        <span v-else class="mr-2 font-mono">{{ s.siteCode }}</span>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </section>

      <section v-if="detail.sites.length" class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">สถานีในระบบ <span class="text-sm font-normal opacity-60">{{ detail.sites.length }} สถานี</span></h2>
          <div class="flex flex-wrap gap-2">
            <template v-for="s in detail.sites" :key="s.id">
              <RouterLink v-if="canSites" :to="`/sites/${s.id}/edit`" class="badge badge-outline gap-1 py-3 hover:border-primary">
                <span class="font-mono">{{ s.siteCode }}</span><span v-if="s.siteName" class="opacity-60">{{ s.siteName }}</span>
              </RouterLink>
              <span v-else class="badge badge-outline gap-1 py-3">
                <span class="font-mono">{{ s.siteCode }}</span><span v-if="s.siteName" class="opacity-60">{{ s.siteName }}</span>
              </span>
            </template>
          </div>
        </div>
      </section>

      <section v-if="plan.elements.length" class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">สถานี / ลิงก์ในแผน <span class="text-sm font-normal opacity-60">{{ plan.elements.length.toLocaleString() }} รายการ</span></h2>
          <ul class="grid gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-2 lg:grid-cols-4">
            <li v-for="e in plan.elements" :key="e" class="break-all">{{ e }}</li>
          </ul>
        </div>
      </section>

      <section v-if="detail.can.delete" class="card mb-4 border border-error/30 bg-base-100">
        <div class="card-body gap-2 p-4">
          <h2 class="font-semibold">ลบงานออกจากแผน</h2>
          <p class="text-sm opacity-70">เฉพาะ Dev — ใช้เมื่อนำเข้าผิด · นำเข้าไฟล์ที่มีเลขนี้อีกครั้ง งานจะกลับมาเป็นงานใหม่</p>
          <div v-if="!confirmDelete">
            <button type="button" class="btn btn-sm btn-outline btn-error" :disabled="busy" data-testid="plan-delete" @click="confirmDelete = true">ลบงานนี้</button>
          </div>
          <div v-else role="alert" class="alert alert-warning text-sm">
            <span>ลบ <b class="font-mono">{{ plan.refNo }}</b> ออกจากแผนงาน? บันทึกงาน Before / After ที่ใช้เลขนี้ไม่ถูกลบ</span>
            <div class="flex gap-2">
              <button type="button" class="btn btn-sm btn-error" :disabled="busy" data-testid="plan-delete-confirm" @click="doDelete">ยืนยันลบ</button>
              <button type="button" class="btn btn-sm btn-ghost" :disabled="busy" @click="confirmDelete = false">ยกเลิก</button>
            </div>
          </div>
        </div>
      </section>
    </template>
  </AppLayout>
</template>
