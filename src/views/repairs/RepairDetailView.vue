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
  getRepair, MEDIA_KIND_LABEL, REPAIR_STATUS_BADGE, REPAIR_STATUS_LABEL,
  type RepairDetail, type RepairMedia, type RepairMediaKind,
} from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * ดูการเข้าซ่อม 1 ครั้ง — Before | After วางข้างกัน (มือถือเรียงบน-ล่าง) + วิดีโอเปิดใน Google Drive
 * อ่านอย่างเดียว · แก้/เพิ่มไฟล์ที่ /repairs/:id/edit
 */
const route = useRoute()
const auth = useAuthStore()

const detail = ref<RepairDetail | null>(null)
const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const job = computed(() => detail.value?.job ?? null)
const ready = (kind: RepairMediaKind) => (detail.value?.media ?? []).filter((m) => m.kind === kind && m.status === 'ready')
const videos = computed(() => (detail.value?.media ?? []).filter((m) => m.kind === 'video' && m.status !== 'pending'))
const pending = computed(() => (detail.value?.media ?? []).filter((m) => m.status === 'pending').length)
/** ลิงก์ไปหน้า Ticket เฉพาะคนที่มีสิทธิ์หน้านั้น (optIn) — ไม่มีใบในระบบก็ได้หน้า "ไม่พบ" ซึ่งยอมรับได้ */
const ticketLink = computed(() => (job.value && auth.canPage('tickets') ? `/tickets/${encodeURIComponent(job.value.ticketNo)}` : null))

const lightbox = ref<{ list: RepairMedia[]; index: number } | null>(null)
function openPhoto(m: RepairMedia) {
  const list = ready(m.kind)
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
    <PageHeader :title="job ? `${job.jobNo} · ${job.ticketNo}` : 'การเข้าซ่อม'" description="หลักฐานการเข้าซ่อม Before / After">
      <template #actions>
        <RouterLink v-if="job && detail?.can.edit" :to="`/repairs/${job.id}/edit`" class="btn btn-primary btn-sm">
          {{ job.status === 'draft' ? 'แก้ไข / เพิ่มไฟล์' : 'แก้ไข' }}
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
              <dt class="text-xs opacity-60">Ticket</dt>
              <dd class="font-mono">
                <RouterLink v-if="ticketLink" :to="ticketLink" class="link link-primary">{{ job.ticketNo }}</RouterLink>
                <template v-else>{{ job.ticketNo }}</template>
              </dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">วันที่ซ่อม</dt>
              <dd>{{ formatDate(job.repairDate) }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">สถานะ</dt>
              <dd class="flex flex-wrap items-center gap-2">
                <span class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[job.status]">{{ REPAIR_STATUS_LABEL[job.status] }}</span>
                <span v-if="job.submittedAt" class="text-xs opacity-60">{{ formatDateTime(job.submittedAt) }}</span>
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
            <div v-if="job.note" class="sm:col-span-2 lg:col-span-3">
              <dt class="text-xs opacity-60">หมายเหตุ</dt>
              <dd class="whitespace-pre-line">{{ job.note }}</dd>
            </div>
            <div>
              <dt class="text-xs opacity-60">แก้ล่าสุด</dt>
              <dd>{{ formatDateTime(job.updatedAt) }}<template v-if="job.updatedByName"> · {{ job.updatedByName }}</template></dd>
            </div>
          </dl>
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

      <section class="card border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h2 class="font-semibold">{{ MEDIA_KIND_LABEL.video }}</h2>
          <RepairVideoList :media="videos" :retention-days="detail.videoRetentionDays" />
          <p v-if="!videos.length" class="text-xs opacity-60">ไม่มีวิดีโอ</p>
        </div>
      </section>
    </template>

    <RepairPhotoLightbox
      v-if="lightbox" :list="lightbox.list" :index="lightbox.index"
      @close="lightbox = null" @go="(i) => lightbox && (lightbox.index = i)"
    />
  </AppLayout>
</template>
