<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import RepairPhotoGrid from '@/components/repairs/RepairPhotoGrid.vue'
import RepairPhotoLightbox from '@/components/repairs/RepairPhotoLightbox.vue'
import RepairVideoList from '@/components/repairs/RepairVideoList.vue'
import { errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import {
  getRepair, MEDIA_KIND_LABEL, REF_FIELD, REPAIR_STATUS_BADGE, REPAIR_STATUS_HINT, REPAIR_STATUS_LABEL, VIDEO_PHASE_LABEL, VIDEO_PHASES,
  type RepairDetail, type RepairMedia, type VideoPhase,
} from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * ดูบันทึกงาน 1 ครั้ง — รูป Before | After วางข้างกัน (มือถือเรียงบน-ล่าง) + วิดีโอ 3 ช่วง
 * อ่านอย่างเดียว · แก้/เพิ่มไฟล์ที่ /repairs/:id/edit
 */
const route = useRoute()
const auth = useAuthStore()

const detail = ref<RepairDetail | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const job = computed(() => detail.value?.job ?? null)
const ref_ = computed(() => (job.value ? REF_FIELD[job.value.refKind] ?? REF_FIELD.ticket : REF_FIELD.ticket))
const ready = (kind: 'before' | 'after') => (detail.value?.media ?? []).filter((m) => m.kind === kind && m.status === 'ready')
const videosOf = (p: VideoPhase) => (detail.value?.media ?? []).filter((m) => m.kind === 'video' && m.phase === p && m.status !== 'pending')
const pending = computed(() => (detail.value?.media ?? []).filter((m) => m.status === 'pending').length)
/** ลิงก์ไปหน้า Ticket เฉพาะงานที่อ้าง Ticket และคนที่มีสิทธิ์หน้านั้น (optIn) — ไม่มีใบในระบบก็ได้หน้า "ไม่พบ" ซึ่งยอมรับได้ */
const ticketLink = computed(() => (job.value?.refKind === 'ticket' && auth.canPage('tickets') ? `/tickets/${encodeURIComponent(job.value.ticketNo)}` : null))
const missing = computed(() => (job.value && job.value.status !== 'complete' ? detail.value?.completeness?.missing ?? [] : []))

const lightbox = ref<{ list: RepairMedia[]; index: number } | null>(null)
function openPhoto(m: RepairMedia) {
  const list = ready(m.kind as 'before' | 'after')
  lightbox.value = { list, index: Math.max(0, list.findIndex((x) => x.id === m.id)) }
}

onMounted(async () => {
  notice.value = useFlashStore().take()
  try {
    detail.value = await getRepair(String(route.params.id))
  } catch (err) {
    error.value = errorMessage(err, 'โหลดรายการไม่สำเร็จ')
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <AppLayout>
    <PageHeader :title="job ? `${job.jobNo} · ${job.ticketNo}` : 'บันทึกงาน'" :description="job ? job.jobTypeName : 'บันทึกงาน Before / After'">
      <template #actions>
        <RouterLink v-if="job && (detail?.can.edit || detail?.can.add)" :to="`/repairs/${job.id}/edit`" class="btn btn-primary btn-sm">
          {{ detail?.can.edit ? 'แก้ไข / เพิ่มไฟล์' : 'เพิ่มไฟล์' }}
        </RouterLink>
        <RouterLink to="/repairs" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink>
      </template>
    </PageHeader>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading" class="mt-10 flex justify-center">
      <span class="loading loading-spinner loading-lg opacity-60" />
    </div>

    <template v-else-if="detail && job">
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body p-4">
          <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt class="text-xs opacity-60">ประเภทงาน</dt>
              <dd>{{ job.jobTypeName }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">{{ ref_.label }}</dt>
              <dd class="font-mono">
                <RouterLink v-if="ticketLink" :to="ticketLink" class="link link-primary">{{ job.ticketNo }}</RouterLink>
                <template v-else>{{ job.ticketNo }}</template>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">วันที่ทำงาน</dt>
              <dd>{{ formatDate(job.repairDate) }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">สถานะ</dt>
              <dd class="flex flex-wrap items-center gap-2">
                <span class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[job.status]" :title="REPAIR_STATUS_HINT[job.status]">{{ REPAIR_STATUS_LABEL[job.status] }}</span>
                <span v-if="job.submittedAt" class="text-xs opacity-60">ส่ง {{ formatDateTime(job.submittedAt) }}</span>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">บริษัท · ผู้ลงข้อมูล</dt>
              <dd>{{ job.companyCode ?? 'ไม่มีบริษัท' }} · {{ job.createdByName }}</dd>
            </div>
            <div v-if="job.lat !== null && job.lng !== null">
              <dt class="text-xs opacity-60">พิกัดหน้างาน</dt>
              <dd>
                <a :href="`https://www.google.com/maps?q=${job.lat},${job.lng}`" target="_blank" rel="noopener" class="link font-mono">
                  {{ job.lat.toFixed(6) }}, {{ job.lng.toFixed(6) }}
                </a>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">แก้ล่าสุด</dt>
              <dd>{{ formatDateTime(job.updatedAt) }}<template v-if="job.updatedByName"> · {{ job.updatedByName }}</template></dd>
            </div>
            <div v-if="job.note" class="sm:col-span-2 lg:col-span-4">
              <dt class="text-xs opacity-60">หมายเหตุ</dt>
              <dd class="whitespace-pre-line">{{ job.note }}</dd>
            </div>
          </dl>
          <div v-if="missing.length" role="status" class="alert alert-warning mt-3 text-sm">
            <span>{{ job.status === 'draft' ? 'ยังขาด' : 'Pending — ยังขาด' }}: {{ missing.join(' · ') }}</span>
          </div>
          <p v-if="pending" class="mt-2 text-xs text-warning">มีไฟล์อัปโหลดค้าง {{ pending }} ไฟล์ — ไปที่หน้าแก้ไขเพื่อลบหรืออัปโหลดใหม่</p>
        </div>
      </section>

      <div class="mb-4 grid gap-4 md:grid-cols-2">
        <section v-for="kind in (['before', 'after'] as const)" :key="kind" class="card border border-base-300 bg-base-100">
          <div class="card-body gap-3 p-4">
            <h2 class="font-semibold">
              {{ MEDIA_KIND_LABEL[kind] }} <span class="text-sm font-normal opacity-60">{{ ready(kind).length }} รูป</span>
            </h2>
            <RepairPhotoGrid :media="ready(kind)" @open="openPhoto" />
            <p v-if="!ready(kind).length" class="text-xs opacity-60">ยังไม่มีรูป</p>
          </div>
        </section>
      </div>

      <div class="grid gap-4 lg:grid-cols-3">
        <section v-for="p in VIDEO_PHASES" :key="p" class="card border border-base-300 bg-base-100">
          <div class="card-body gap-3 p-4">
            <h2 class="font-semibold">
              {{ VIDEO_PHASE_LABEL[p] }} <span class="text-sm font-normal opacity-60">{{ videosOf(p).length }} รายการ</span>
            </h2>
            <RepairVideoList :media="videosOf(p)" :retention-days="detail.videoRetentionDays" />
            <p v-if="!videosOf(p).length" class="text-xs opacity-60">ยังไม่มีวิดีโอ</p>
          </div>
        </section>
      </div>
    </template>

    <RepairPhotoLightbox
      v-if="lightbox" :list="lightbox.list" :index="lightbox.index"
      @close="lightbox = null" @go="(i) => lightbox && (lightbox.index = i)"
    />
  </AppLayout>
</template>
