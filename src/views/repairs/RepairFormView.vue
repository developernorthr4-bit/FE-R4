<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import RepairPhotoGrid from '@/components/repairs/RepairPhotoGrid.vue'
import RepairPhotoLightbox from '@/components/repairs/RepairPhotoLightbox.vue'
import RepairVideoList from '@/components/repairs/RepairVideoList.vue'
import { useRepairUploads } from '@/components/repairs/useRepairUploads'
import BaseButton from '@/components/ui/BaseButton.vue'
import { errorMessage } from '@/lib/api'
import { todayLocal } from '@/lib/format'
import {
  createRepair, deleteMedia, deleteRepair, getRepair, getRepairMeta, MEDIA_KIND_LABEL, REPAIR_STATUS_BADGE,
  REPAIR_STATUS_LABEL, submitRepair, updateRepair,
  type RepairDetail, type RepairMedia, type RepairMediaKind, type RepairMeta,
} from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * บันทึก/แก้ไขการเข้าซ่อม — /repairs/new และ /repairs/:id/edit
 *
 * ต้องบันทึกข้อมูลหลักก่อน (ได้เลข RP-) ถึงจะเพิ่มไฟล์ได้ เพราะไฟล์ต้องมีรายการให้เกาะ
 * และโฟลเดอร์บน Drive ตั้งชื่อตาม Ticket + เลขที่ — หน้าใหม่จึงเป็นฟอร์มสั้น ๆ แล้วพามาหน้าแก้ต่อทันที
 *
 * ไฟล์ส่งตรงจากเบราว์เซอร์ไป Google Drive (useRepairUploads) · ผู้ลง/บริษัท BE ใส่เอง
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const flash = useFlashStore()

const isNew = computed(() => route.name === 'repair-new')
const jobId = ref<string | null>(isNew.value ? null : String(route.params.id))

const meta = ref<RepairMeta | null>(null)
const detail = ref<RepairDetail | null>(null)
const loading = ref(!isNew.value)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const saving = ref(false)
const gpsBusy = ref(false)

const form = reactive({ ticketNo: '', repairDate: todayLocal(), lat: null as number | null, lng: null as number | null, note: '' })
const today = todayLocal()

const job = computed(() => detail.value?.job ?? null)
const can = computed(() => detail.value?.can ?? { edit: isNew.value, delete: false, submit: false })
const photoMin = computed(() => meta.value?.photoMin ?? 3)
const photoMax = computed(() => meta.value?.photoMax ?? 10)
const driveReady = computed(() => detail.value?.driveReady ?? meta.value?.driveReady ?? false)
const canUpload = computed(() => !isNew.value && can.value.edit && driveReady.value)

const uploads = useRepairUploads(jobId, (m) => {
  if (!detail.value) return
  const list = detail.value.media.filter((x) => x.id !== m.id)
  detail.value.media = [...list, m]
})

const media = computed(() => detail.value?.media ?? [])
/** ไฟล์จาก BE ที่ไม่ได้กำลังอัปอยู่ในหน้านี้ (กันโชว์ซ้ำกับแถบความคืบหน้า) */
const shown = (kind: RepairMediaKind) => media.value.filter((m) => m.kind === kind && !uploads.keys.value.has(m.id))
const readyOf = (kind: RepairMediaKind) => media.value.filter((m) => m.kind === kind && m.status === 'ready')
const uploadsOf = (kind: RepairMediaKind) => uploads.items.value.filter((u) => u.kind === kind)
/** ที่ว่างของรูปแต่ละชุด — นับทั้งที่ขึ้นแล้ว ค้าง และกำลังอัป (เหมือนที่ BE นับ) */
const roomOf = (kind: 'before' | 'after') =>
  photoMax.value - shown(kind).filter((m) => m.status !== 'expired').length - uploads.countOf(kind)

const pendingServer = computed(() => media.value.filter((m) => m.status === 'pending' && !uploads.keys.value.has(m.id)).length)
const submitBlockers = computed(() => {
  const out: string[] = []
  for (const kind of ['before', 'after'] as const) {
    const n = readyOf(kind).length
    if (n < photoMin.value) out.push(`รูป${kind === 'before' ? 'ก่อนทำงาน' : 'หลังทำงาน'} ${n}/${photoMin.value}`)
  }
  if (uploads.busy.value) out.push('กำลังอัปโหลด')
  if (pendingServer.value) out.push(`ไฟล์ค้าง ${pendingServer.value} ไฟล์ (ลบออกก่อน)`)
  return out
})

// ─── โหลด ─────────────────────────────────────────────────────────────────────

function fillForm(d: RepairDetail) {
  form.ticketNo = d.job.ticketNo
  form.repairDate = d.job.repairDate
  form.lat = d.job.lat
  form.lng = d.job.lng
  form.note = d.job.note ?? ''
}

async function load() {
  if (!jobId.value) return
  loading.value = true
  error.value = null
  try {
    const d = await getRepair(jobId.value)
    detail.value = d
    fillForm(d)
  } catch (err) {
    error.value = errorMessage(err, 'โหลดรายการไม่สำเร็จ')
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  notice.value = flash.take()
  const [m] = await Promise.allSettled([getRepairMeta(), load()])
  if (m.status === 'fulfilled') meta.value = m.value
})

// ─── ข้อมูลหลัก ───────────────────────────────────────────────────────────────

function useGps() {
  if (!('geolocation' in navigator)) { error.value = 'เบราว์เซอร์นี้ไม่รองรับการหาตำแหน่ง'; return }
  gpsBusy.value = true
  navigator.geolocation.getCurrentPosition(
    (p) => { form.lat = Number(p.coords.latitude.toFixed(6)); form.lng = Number(p.coords.longitude.toFixed(6)); gpsBusy.value = false },
    () => { error.value = 'หาตำแหน่งไม่ได้ — อนุญาตการเข้าถึงตำแหน่ง หรือข้ามช่องนี้ได้'; gpsBusy.value = false },
    { enableHighAccuracy: true, timeout: 15_000 },
  )
}

async function saveHeader() {
  error.value = null
  notice.value = null
  form.ticketNo = form.ticketNo.trim().toUpperCase().replace(/\s+/g, '')
  if (!form.ticketNo) { error.value = 'กรุณากรอกเลข Ticket'; return }
  if (!form.repairDate) { error.value = 'กรุณาเลือกวันที่ซ่อม'; return }
  saving.value = true
  try {
    if (isNew.value) {
      const created = await createRepair(form)
      flash.set(`สร้างรายการ ${created.jobNo} แล้ว — เพิ่มรูป Before / After และวิดีโอต่อได้เลย`)
      await router.replace(`/repairs/${created.id}/edit`)
      return
    }
    const updated = await updateRepair(jobId.value!, form)
    if (detail.value) detail.value.job = { ...detail.value.job, ...updated, lat: form.lat, lng: form.lng }
    notice.value = 'บันทึกข้อมูลหลักแล้ว'
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    saving.value = false
  }
}

// ─── ไฟล์ ─────────────────────────────────────────────────────────────────────

function takeFiles(ev: Event): File[] {
  const input = ev.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  return files
}

function onPhotos(kind: 'before' | 'after', ev: Event) {
  const files = takeFiles(ev)
  if (!files.length) return
  error.value = null
  const room = roomOf(kind)
  if (room <= 0) { error.value = `รูป${kind === 'before' ? 'ก่อนทำงาน' : 'หลังทำงาน'}ครบ ${photoMax.value} รูปแล้ว — ลบรูปเดิมก่อนเพิ่มใหม่`; return }
  if (files.length > room) error.value = `เลือกมา ${files.length} รูป แต่เพิ่มได้อีก ${room} รูป — อัปโหลดเฉพาะ ${room} รูปแรก`
  void uploads.addPhotos(kind, files.slice(0, room))
}

function onVideos(ev: Event) {
  const files = takeFiles(ev)
  if (files.length) void uploads.addVideos(files)
}

const lightbox = ref<{ list: RepairMedia[]; index: number } | null>(null)
function openPhoto(m: RepairMedia) {
  const list = readyOf(m.kind)
  lightbox.value = { list, index: Math.max(0, list.findIndex((x) => x.id === m.id)) }
}

const removing = ref(false)
async function removeMedia(m: RepairMedia) {
  if (!jobId.value || removing.value) return
  removing.value = true
  error.value = null
  try {
    await deleteMedia(jobId.value, m.id)
    if (detail.value) detail.value.media = detail.value.media.filter((x) => x.id !== m.id)
    if (lightbox.value) {
      const list = lightbox.value.list.filter((x) => x.id !== m.id)
      lightbox.value = list.length ? { list, index: Math.min(lightbox.value.index, list.length - 1) } : null
    }
  } catch (err) {
    error.value = errorMessage(err, 'ลบไฟล์ไม่สำเร็จ')
  } finally {
    removing.value = false
  }
}

// ─── ส่ง / ลบ ────────────────────────────────────────────────────────────────

const confirm = ref<'submit' | 'delete' | null>(null)
const acting = ref(false)

async function doSubmit() {
  if (!jobId.value) return
  acting.value = true
  error.value = null
  try {
    const j = await submitRepair(jobId.value)
    flash.set(`ส่งรายการ ${j.jobNo} แล้ว`)
    await router.push(`/repairs/${j.id}`)
  } catch (err) {
    error.value = errorMessage(err, 'ส่งไม่สำเร็จ')
    confirm.value = null
  } finally {
    acting.value = false
  }
}

async function doDelete() {
  if (!jobId.value || !job.value) return
  acting.value = true
  error.value = null
  try {
    const no = job.value.jobNo
    await deleteRepair(jobId.value)
    flash.set(`ลบรายการ ${no} แล้ว`)
    await router.push('/repairs')
  } catch (err) {
    error.value = errorMessage(err, 'ลบไม่สำเร็จ')
    confirm.value = null
  } finally {
    acting.value = false
  }
}

// ─── กันออกจากหน้ากลางคันอัปโหลด ──────────────────────────────────────────────

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!uploads.busy.value) return
  e.preventDefault()
  e.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))
onBeforeRouteLeave(() => {
  if (!uploads.busy.value) return true
  return window.confirm('ยังอัปโหลดไม่เสร็จ — ออกจากหน้านี้แล้วไฟล์ที่ค้างจะต้องเลือกใหม่ ออกเลยไหม?')
})
</script>

<template>
  <AppLayout>
    <PageHeader
      :title="isNew ? 'บันทึกการเข้าซ่อม' : job ? `แก้ไข ${job.jobNo}` : 'แก้ไขการเข้าซ่อม'"
      :description="isNew ? 'กรอก Ticket กับวันที่ซ่อมก่อน แล้วเพิ่มรูป Before / After และวิดีโอในขั้นถัดไป' : 'รูปก่อนทำ รูปหลังทำ และวิดีโอระหว่างทำ — เก็บบน Google Drive'"
    >
      <template #actions>
        <RouterLink v-if="job" :to="`/repairs/${job.id}`" class="btn btn-ghost btn-sm">ดูรายการ</RouterLink>
        <RouterLink to="/repairs" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink>
      </template>
    </PageHeader>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="loading" class="mt-10 flex justify-center">
      <span class="loading loading-spinner loading-lg opacity-60" />
    </div>

    <template v-else-if="isNew || job">
      <div v-if="!isNew && !can.edit" role="status" class="alert mb-4 text-sm">
        <span>รายการนี้ส่งแล้ว — แก้ได้เฉพาะผู้บันทึกข้อมูล (editor) ขึ้นไป</span>
      </div>

      <!-- ข้อมูลหลัก -->
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-4 p-4">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="font-semibold">ข้อมูลหลัก</h2>
            <span v-if="job" class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[job.status]">{{ REPAIR_STATUS_LABEL[job.status] }}</span>
          </div>
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">เลข Ticket <span class="text-error">*</span></span>
              <input
                v-model="form.ticketNo" type="text" maxlength="32" class="input input-bordered input-sm w-full font-mono uppercase"
                placeholder="เช่น INC000101106259" :disabled="!can.edit || saving" autocomplete="off"
              >
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">วันที่ซ่อม <span class="text-error">*</span></span>
              <input v-model="form.repairDate" type="date" :max="today" class="input input-bordered input-sm w-full" :disabled="!can.edit || saving">
            </label>
            <div class="flex flex-col gap-1">
              <span class="text-sm font-medium">ผู้ลงข้อมูล</span>
              <span class="flex min-h-8 items-center text-sm opacity-80">{{ job?.createdByName ?? auth.user?.fullName ?? auth.user?.username }}</span>
            </div>
            <div class="flex flex-col gap-1">
              <span class="text-sm font-medium">บริษัท</span>
              <span class="flex min-h-8 items-center text-sm opacity-80">
                {{ job ? (job.companyCode ?? 'ไม่มีบริษัท') : (auth.user?.company ?? 'ยังไม่มีบริษัท') }}
              </span>
            </div>
          </div>
          <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div class="flex flex-col gap-1">
              <span class="text-sm font-medium">พิกัดหน้างาน (ไม่บังคับ)</span>
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <span v-if="form.lat !== null && form.lng !== null" class="font-mono">{{ form.lat.toFixed(6) }}, {{ form.lng.toFixed(6) }}</span>
                <span v-else class="opacity-60">ยังไม่ได้ระบุ</span>
                <template v-if="can.edit">
                  <button type="button" class="btn btn-ghost btn-xs" :disabled="gpsBusy || saving" @click="useGps">
                    <span v-if="gpsBusy" class="loading loading-spinner loading-xs" />ใช้ตำแหน่งปัจจุบัน
                  </button>
                  <button v-if="form.lat !== null" type="button" class="btn btn-ghost btn-xs" :disabled="saving" @click="form.lat = null; form.lng = null">ล้าง</button>
                </template>
              </div>
            </div>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">หมายเหตุ (ไม่บังคับ)</span>
              <textarea v-model="form.note" rows="2" maxlength="2000" class="textarea textarea-bordered textarea-sm w-full" :disabled="!can.edit || saving" />
            </label>
          </div>
          <div v-if="can.edit" class="flex justify-end">
            <BaseButton size="sm" :loading="saving" @click="saveHeader">{{ isNew ? 'บันทึกแล้วเพิ่มรูปต่อ' : 'บันทึกข้อมูลหลัก' }}</BaseButton>
          </div>
        </div>
      </section>

      <template v-if="!isNew && job">
        <div v-if="!driveReady" role="alert" class="alert alert-warning mb-4 text-sm">
          <span>ยังไม่ได้เชื่อม Google Drive — ยังอัปโหลดรูป/วิดีโอไม่ได้ (แจ้งผู้ดูแลระบบ)</span>
        </div>

        <!-- Before | After -->
        <div class="mb-4 grid gap-4 md:grid-cols-2">
          <section v-for="kind in (['before', 'after'] as const)" :key="kind" class="card border border-base-300 bg-base-100">
            <div class="card-body gap-3 p-4">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold">{{ MEDIA_KIND_LABEL[kind] }}</h2>
                <span
                  class="badge badge-sm whitespace-nowrap"
                  :class="readyOf(kind).length >= photoMin ? 'badge-success' : 'badge-warning'"
                >{{ readyOf(kind).length }}/{{ photoMax }}</span>
                <span v-if="readyOf(kind).length < photoMin" class="text-xs opacity-70">ต้องมีอย่างน้อย {{ photoMin }} รูป</span>
                <label v-if="canUpload && roomOf(kind) > 0" class="btn btn-primary btn-sm ml-auto">
                  + เพิ่มรูป
                  <input type="file" accept="image/*" multiple class="hidden" @change="onPhotos(kind, $event)">
                </label>
              </div>
              <RepairPhotoGrid
                :media="shown(kind)" :uploads="uploadsOf(kind)" :can-delete="can.edit"
                @open="openPhoto" @remove="removeMedia" @retry="uploads.retry" @cancel="uploads.cancel"
              />
              <p v-if="!shown(kind).length && !uploadsOf(kind).length" class="text-xs opacity-60">ยังไม่มีรูป</p>
            </div>
          </section>
        </div>

        <!-- วิดีโอ -->
        <section class="card mb-4 border border-base-300 bg-base-100">
          <div class="card-body gap-3 p-4">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="font-semibold">{{ MEDIA_KIND_LABEL.video }}</h2>
              <span class="text-xs opacity-70">ไม่จำกัดจำนวน · ระบบลบเองเมื่อครบ {{ meta?.videoRetentionDays ?? 30 }} วันหลังอัปโหลด</span>
              <label v-if="canUpload" class="btn btn-primary btn-sm ml-auto">
                + เพิ่มวิดีโอ
                <input type="file" accept="video/*" multiple class="hidden" @change="onVideos">
              </label>
            </div>
            <RepairVideoList
              :media="shown('video')" :uploads="uploadsOf('video')" :can-delete="can.edit"
              :retention-days="meta?.videoRetentionDays ?? 30"
              @remove="removeMedia" @retry="uploads.retry" @cancel="uploads.cancel"
            />
            <p v-if="!shown('video').length && !uploadsOf('video').length" class="text-xs opacity-60">ยังไม่มีวิดีโอ (ไม่บังคับ)</p>
          </div>
        </section>

        <!-- ส่ง / ลบ -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <button v-if="can.delete" type="button" class="btn btn-ghost btn-sm text-error" :disabled="uploads.busy.value" @click="confirm = 'delete'">
            ลบรายการนี้
          </button>
          <span v-else />
          <div v-if="can.submit" class="flex flex-wrap items-center justify-end gap-2">
            <span v-if="submitBlockers.length" class="text-xs opacity-70">ยังส่งไม่ได้: {{ submitBlockers.join(' · ') }}</span>
            <button type="button" class="btn btn-success" :disabled="submitBlockers.length > 0" @click="confirm = 'submit'">ส่งรายการ</button>
          </div>
        </div>
      </template>
    </template>

    <RepairPhotoLightbox
      v-if="lightbox" :list="lightbox.list" :index="lightbox.index" :can-delete="can.edit"
      @close="lightbox = null" @go="(i) => lightbox && (lightbox.index = i)" @delete="removeMedia"
    />

    <div v-if="confirm && job" class="modal modal-open" @click.self="!acting && (confirm = null)">
      <div class="modal-box">
        <template v-if="confirm === 'submit'">
          <h3 class="text-lg font-semibold">ส่งรายการ {{ job.jobNo }}?</h3>
          <p class="py-3 text-sm">
            Before {{ readyOf('before').length }} รูป · After {{ readyOf('after').length }} รูป · วิดีโอ {{ readyOf('video').length }} ไฟล์
            <br>หลังส่ง แก้ไข/ลบได้เฉพาะผู้บันทึกข้อมูล (editor) ขึ้นไป
          </p>
        </template>
        <template v-else>
          <h3 class="text-lg font-semibold text-error">ลบรายการ {{ job.jobNo }}?</h3>
          <p class="py-3 text-sm">
            รูปและวิดีโอทั้งหมด ({{ media.length }} ไฟล์) จะถูกลบออกจาก Google Drive ถาวร กู้คืนไม่ได้
          </p>
        </template>
        <div class="modal-action">
          <button type="button" class="btn btn-ghost" :disabled="acting" @click="confirm = null">ยกเลิก</button>
          <BaseButton v-if="confirm === 'submit'" :loading="acting" @click="doSubmit">ยืนยันส่ง</BaseButton>
          <BaseButton v-else variant="error" :loading="acting" @click="doDelete">ลบถาวร</BaseButton>
        </div>
      </div>
    </div>
  </AppLayout>
</template>
