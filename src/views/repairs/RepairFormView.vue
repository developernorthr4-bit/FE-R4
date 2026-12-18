<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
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
  addVideoLink, completenessOf, createRepair, deleteMedia, deleteRepair, formatLatLng, getRepair, getRepairMeta, linkError, lookupPlanworkRef,
  MEDIA_KIND_LABEL, normRef, parseLatLng, REF_FIELD, refError, REPAIR_STATUS_BADGE, REPAIR_STATUS_HINT, REPAIR_STATUS_LABEL,
  submitRepair, updateRepair, VIDEO_PHASE_LABEL, VIDEO_PHASES,
  type PlanworkHint, type RepairDetail, type RepairJobType, type RepairMedia, type RepairMeta, type RepairStatus, type VideoPhase,
} from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * บันทึก/แก้ไขบันทึกงาน Before / After — /repairs/new และ /repairs/:id/edit
 *
 * ต้องบันทึกข้อมูลหลักก่อน (ได้เลข RP-) ถึงจะเพิ่มไฟล์ได้ เพราะไฟล์ต้องมีรายการให้เกาะ
 * และโฟลเดอร์บน Drive ตั้งชื่อตามเลขอ้างอิง + เลขที่ — หน้าใหม่จึงเป็นฟอร์มสั้น ๆ แล้วพามาหน้าแก้ต่อทันที
 *
 * ไฟล์ส่งตรงจากเบราว์เซอร์ไป Google Drive (useRepairUploads) · วิดีโอยาววางเป็นลิงก์ได้ · ผู้ลง/บริษัท BE ใส่เอง
 * ส่งได้แม้หลักฐานยังไม่ครบ → Pending · สถานะ pending/complete มาจาก BE ทุกครั้งที่ไฟล์เปลี่ยน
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

const form = reactive({ jobTypeId: null as number | null, ticketNo: '', repairDate: todayLocal(), coord: '', note: '' })
const coordError = ref<string | null>(null)
const today = todayLocal()

const job = computed(() => detail.value?.job ?? null)
const can = computed(() => detail.value?.can ?? { edit: isNew.value, delete: false, add: false, submit: false })
const photoMin = computed(() => meta.value?.photoMin ?? 3)
const photoMax = computed(() => meta.value?.photoMax ?? 10)
const retentionDays = computed(() => detail.value?.videoRetentionDays ?? meta.value?.videoRetentionDays ?? 30)
const driveReady = computed(() => detail.value?.driveReady ?? meta.value?.driveReady ?? false)
const canUpload = computed(() => !isNew.value && can.value.add && driveReady.value)
/** ลิงก์ไม่ต้องพึ่ง Drive */
const canLink = computed(() => !isNew.value && can.value.add)

/** ตัวเลือกประเภท: ที่เปิดใช้ + ประเภทเดิมของรายการ (แม้ปิดใช้งานไปแล้ว) */
const typeOptions = computed<RepairJobType[]>(() => {
  const all = meta.value?.types ?? []
  return all.filter((t) => t.isActive || t.id === job.value?.jobTypeId)
})
const selectedType = computed(() => (meta.value?.types ?? []).find((t) => t.id === form.jobTypeId) ?? null)
const refKind = computed(() => selectedType.value?.refKind ?? job.value?.refKind ?? 'ticket')
const refField = computed(() => REF_FIELD[refKind.value])

/**
 * เลข PW ที่กรอกอยู่ในแผนงานที่นำเข้าไว้ไหม (หน้า /planwork) — คำใบ้กันพิมพ์ผิด ไม่บังคับ
 * เลขผิด = บันทึกไม่โผล่ในหน้ารายละเอียดของแผนงาน (ไม่มีผลกับ Overrun แล้ว ตั้งแต่ 2026-12-11) · undefined = ยังไม่รู้ · null = ไม่พบในแผน
 */
const pwHint = ref<PlanworkHint | null | undefined>(undefined)
let pwTimer: ReturnType<typeof setTimeout> | undefined
let pwSeq = 0
watch(() => [refKind.value, normRef(form.ticketNo)] as const, ([kind, no]) => {
  clearTimeout(pwTimer)
  pwHint.value = undefined
  const my = ++pwSeq
  if (kind !== 'pw' || refError('pw', no)) return
  pwTimer = setTimeout(async () => {
    const r = await lookupPlanworkRef(no)
    if (my === pwSeq) pwHint.value = r
  }, 300)
}, { immediate: true })

const coordParsed = computed(() => parseLatLng(form.coord))
const mapLink = computed(() => {
  const p = coordParsed.value
  return p && typeof p === 'object' ? `https://www.google.com/maps?q=${p.lat},${p.lng}` : null
})

const uploads = useRepairUploads(jobId, (m, jobStatus) => {
  if (!detail.value) return
  const list = detail.value.media.filter((x) => x.id !== m.id)
  detail.value.media = [...list, m]
  setStatus(jobStatus)
})

const media = computed(() => detail.value?.media ?? [])
const comp = computed(() => completenessOf(media.value, photoMin.value))
/** ไฟล์จาก BE ที่ไม่ได้กำลังอัปอยู่ในหน้านี้ (กันโชว์ซ้ำกับแถบความคืบหน้า) */
const shown = (kind: 'before' | 'after') => media.value.filter((m) => m.kind === kind && !uploads.keys.value.has(m.id))
const shownVideos = (p: VideoPhase) => media.value.filter((m) => m.kind === 'video' && m.phase === p && !uploads.keys.value.has(m.id))
const readyOf = (kind: 'before' | 'after') => media.value.filter((m) => m.kind === kind && m.status === 'ready')
const uploadsOf = (kind: 'before' | 'after') => uploads.items.value.filter((u) => u.kind === kind)
/** ที่ว่างของรูปแต่ละชุด — นับทั้งที่ขึ้นแล้ว ค้าง และกำลังอัป (เหมือนที่ BE นับ) */
const roomOf = (kind: 'before' | 'after') =>
  photoMax.value - shown(kind).filter((m) => m.status !== 'expired').length - uploads.countOf(kind)
const pendingServer = computed(() => media.value.filter((m) => m.status === 'pending' && !uploads.keys.value.has(m.id)).length)

/** ลบได้: คนแก้ได้ลบทุกอย่าง · คนอื่น (เจ้าของรายการที่ครบแล้ว) ทิ้งได้แค่ไฟล์ค้างที่ตัวเองอัป */
function canRemove(m: RepairMedia): boolean {
  return can.value.edit || (m.status === 'pending' && m.uploadedBy === auth.user?.id)
}

/**
 * สถานะเปลี่ยนระหว่างอยู่ในหน้า (ไฟล์สุดท้ายทำให้ครบ / ลบจนขาด) → ปรับสิทธิ์ตามกติกาเดียวกับ BE `canEdit`:
 * editor+ แก้ได้เสมอ · เจ้าของแก้ได้จนกว่าจะครบ — ไม่งั้นเจ้าของยังเห็นช่องแก้ได้แล้วกดบันทึกเจอ 403
 */
function setStatus(s: RepairStatus | undefined) {
  const d = detail.value
  if (!s || !d || d.job.status === s) return
  d.job = { ...d.job, status: s }
  if (auth.canDo('repairs.edit-any') || d.job.createdBy !== auth.user?.id) return
  const edit = s !== 'complete'
  d.can = { ...d.can, edit, delete: edit, submit: edit && s === 'draft' }
}

// ─── โหลด ─────────────────────────────────────────────────────────────────────

function fillForm(d: RepairDetail) {
  form.jobTypeId = d.job.jobTypeId
  form.ticketNo = d.job.ticketNo
  form.repairDate = d.job.repairDate
  form.coord = formatLatLng(d.job.lat, d.job.lng)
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
  if (m.status === 'fulfilled') {
    meta.value = m.value
    // รายการใหม่: มีประเภทเดียวเลือกให้เลย · หลายประเภทให้เลือกเอง (กันลืมเปลี่ยนแล้วกรอกเลขผิดชนิด)
    const active = m.value.types.filter((t) => t.isActive)
    if (isNew.value && form.jobTypeId === null && active.length === 1) form.jobTypeId = active[0]!.id
  }
})

// ─── ข้อมูลหลัก ───────────────────────────────────────────────────────────────

function useGps() {
  if (!('geolocation' in navigator)) { error.value = 'เบราว์เซอร์นี้ไม่รองรับการหาตำแหน่ง — พิมพ์พิกัดเองได้'; return }
  gpsBusy.value = true
  navigator.geolocation.getCurrentPosition(
    (p) => {
      form.coord = formatLatLng(Number(p.coords.latitude.toFixed(6)), Number(p.coords.longitude.toFixed(6)))
      checkCoord()
      gpsBusy.value = false
    },
    () => { error.value = 'หาตำแหน่งไม่ได้ — อนุญาตการเข้าถึงตำแหน่ง หรือพิมพ์พิกัดเอง'; gpsBusy.value = false },
    { enableHighAccuracy: true, timeout: 15_000 },
  )
}

/** ออกจากช่องพิกัด: ตรวจ + จัดรูปให้เป็นแบบเดียวกัน (วางลิงก์ Google Maps แล้วเหลือแค่ตัวเลข) */
function checkCoord() {
  const p = coordParsed.value
  if (typeof p === 'string') { coordError.value = p; return }
  coordError.value = null
  if (p) form.coord = formatLatLng(p.lat, p.lng)
}

/** เลขที่กรอกเป็นรูปแบบของอีกชนิด — บอกให้เปลี่ยนประเภทงาน แทนที่จะบอกแค่ว่าผิด */
function refHint(kind: 'ticket' | 'pw', v: string): string | null {
  const err = refError(kind, v)
  if (!err) return null
  const other = kind === 'ticket' ? 'pw' : 'ticket'
  if (v && !refError(other, v)) {
    return kind === 'ticket'
      ? 'เลขนี้เป็นรูปแบบ Plan Work (PW) — เลือกประเภทงานที่ใช้เลข PW'
      : 'เลขนี้เป็นรูปแบบ Ticket — เลือกประเภทงานที่ใช้เลข Ticket'
  }
  return err
}

async function saveHeader() {
  error.value = null
  notice.value = null
  form.ticketNo = normRef(form.ticketNo)
  if (!form.jobTypeId) { error.value = 'กรุณาเลือกประเภทงาน'; return }
  // รายการเก่าที่เลขไม่ตรงกติกาใหม่ แก้ช่องอื่นได้ถ้าไม่ได้แตะเลข/ประเภท (BE ตรวจแบบเดียวกัน)
  const refTouched = isNew.value || form.ticketNo !== job.value?.ticketNo || form.jobTypeId !== job.value?.jobTypeId
  const refMsg = refTouched ? refHint(refKind.value, form.ticketNo) : null
  if (refMsg) { error.value = refMsg; return }
  if (!form.repairDate) { error.value = 'กรุณาเลือกวันที่ทำงาน'; return }
  const p = coordParsed.value
  if (typeof p === 'string') { coordError.value = p; error.value = p; return }
  const input = {
    jobTypeId: form.jobTypeId,
    ticketNo: form.ticketNo,
    repairDate: form.repairDate,
    lat: p?.lat ?? null,
    lng: p?.lng ?? null,
    note: form.note,
  }
  saving.value = true
  try {
    if (isNew.value) {
      const created = await createRepair(input)
      flash.set(`สร้างรายการ ${created.jobNo} แล้ว — เพิ่มรูป Before / After และวิดีโอต่อได้เลย`)
      await router.replace(`/repairs/${created.id}/edit`)
      return
    }
    const updated = await updateRepair(jobId.value!, input)
    if (detail.value) {
      const t = selectedType.value
      detail.value.job = {
        ...detail.value.job, ...updated, lat: input.lat, lng: input.lng,
        ...(t ? { jobTypeName: t.name, refKind: t.refKind } : {}),
      }
    }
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
  if (room <= 0) { error.value = `${MEDIA_KIND_LABEL[kind]}ครบ ${photoMax.value} รูปแล้ว — ลบรูปเดิมก่อนเพิ่มใหม่`; return }
  if (files.length > room) error.value = `เลือกมา ${files.length} รูป แต่เพิ่มได้อีก ${room} รูป — อัปโหลดเฉพาะ ${room} รูปแรก`
  void uploads.addPhotos(kind, files.slice(0, room))
}

function onVideos(p: VideoPhase, ev: Event) {
  const files = takeFiles(ev)
  if (files.length) void uploads.addVideos(p, files)
}

// ลิงก์วิดีโอ — เปิดได้ทีละช่วง
const link = reactive({ phase: null as VideoPhase | null, url: '', title: '', error: null as string | null, busy: false })

function openLink(p: VideoPhase) {
  Object.assign(link, { phase: p, url: '', title: '', error: null, busy: false })
}

async function saveLink() {
  if (!jobId.value || !link.phase) return
  const err = linkError(link.url)
  if (err) { link.error = err; return }
  link.busy = true
  link.error = null
  try {
    const r = await addVideoLink(jobId.value, { id: crypto.randomUUID(), phase: link.phase, url: link.url.trim(), title: link.title.trim() || null })
    if (detail.value) detail.value.media = [...detail.value.media.filter((x) => x.id !== r.media.id), r.media]
    setStatus(r.jobStatus)
    link.phase = null
  } catch (e) {
    link.error = errorMessage(e, 'เพิ่มลิงก์ไม่สำเร็จ')
  } finally {
    link.busy = false
  }
}

const lightbox = ref<{ list: RepairMedia[]; index: number } | null>(null)
function openPhoto(m: RepairMedia) {
  const list = readyOf(m.kind as 'before' | 'after')
  lightbox.value = { list, index: Math.max(0, list.findIndex((x) => x.id === m.id)) }
}

const removing = ref(false)
async function removeMedia(m: RepairMedia) {
  if (!jobId.value || removing.value) return
  removing.value = true
  error.value = null
  try {
    setStatus(await deleteMedia(jobId.value, m.id))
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
    const r = await submitRepair(jobId.value)
    flash.set(r.completeness.complete
      ? `ส่งรายการ ${r.job.jobNo} แล้ว — หลักฐานครบ`
      : `ส่งรายการ ${r.job.jobNo} แล้ว — สถานะ Pending (ยังขาด: ${r.completeness.missing.join(' · ')})`)
    await router.push(`/repairs/${r.job.id}`)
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
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  clearTimeout(pwTimer)
})
onBeforeRouteLeave(() => {
  if (!uploads.busy.value) return true
  return window.confirm('ยังอัปโหลดไม่เสร็จ — ออกจากหน้านี้แล้วไฟล์ที่ค้างจะต้องเลือกใหม่ ออกเลยไหม?')
})
</script>

<template>
  <AppLayout>
    <PageHeader
      :title="isNew ? 'บันทึกงานใหม่' : job ? `แก้ไข ${job.jobNo}` : 'แก้ไขบันทึกงาน'"
      :description="isNew ? 'เลือกประเภทงาน กรอกเลขอ้างอิงกับวันที่ทำงานก่อน แล้วเพิ่มรูปและวิดีโอในขั้นถัดไป' : job?.jobTypeName ?? 'บันทึกงาน Before / After'"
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
        <span v-if="can.add">รายการนี้ครบแล้ว — แก้ข้อมูลหรือลบไฟล์ได้เฉพาะ Editor ขึ้นไป · เพิ่มรูป/วิดีโอได้</span>
        <span v-else>แก้ได้เฉพาะเจ้าของรายการหรือ Editor ขึ้นไป</span>
      </div>

      <!-- ข้อมูลหลัก -->
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-4 p-4">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="font-semibold">ข้อมูลหลัก</h2>
            <span v-if="job" class="badge badge-sm whitespace-nowrap" :class="REPAIR_STATUS_BADGE[job.status]" :title="REPAIR_STATUS_HINT[job.status]">
              {{ REPAIR_STATUS_LABEL[job.status] }}
            </span>
          </div>
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">ประเภทงาน <span class="text-error">*</span></span>
              <select v-model="form.jobTypeId" class="select select-bordered select-sm w-full" :disabled="!can.edit || saving || !meta">
                <option :value="null" disabled>— เลือกประเภทงาน —</option>
                <option v-for="t in typeOptions" :key="t.id" :value="t.id">{{ t.name }}{{ t.isActive ? '' : ' (ปิดใช้งาน)' }}</option>
              </select>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">{{ refField.label }} <span class="text-error">*</span></span>
              <input
                v-model="form.ticketNo" type="text" maxlength="32" class="input input-bordered input-sm w-full font-mono uppercase"
                :placeholder="refField.placeholder" :disabled="!can.edit || saving" autocomplete="off"
              >
              <span v-if="pwHint" class="line-clamp-2 text-xs text-success" :title="pwHint.subject ?? ''" data-testid="pw-hint">
                ตรงกับแผนงาน: {{ pwHint.subject ?? pwHint.refNo }}
              </span>
              <span v-else-if="pwHint === null" class="text-xs text-warning" data-testid="pw-hint">ไม่พบในแผนงานที่นำเข้า — ตรวจเลขอีกครั้ง</span>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">วันที่ทำงาน <span class="text-error">*</span></span>
              <input v-model="form.repairDate" type="date" :max="today" class="input input-bordered input-sm w-full" :disabled="!can.edit || saving">
            </label>
            <div class="flex flex-col gap-1">
              <span class="text-sm font-medium">ผู้ลงข้อมูล · บริษัท</span>
              <span class="flex min-h-8 items-center text-sm opacity-80">
                {{ job?.createdByName ?? auth.user?.fullName ?? auth.user?.username }} ·
                {{ job ? (job.companyCode ?? 'ไม่มีบริษัท') : (auth.user?.company ?? 'ยังไม่มีบริษัท') }}
              </span>
            </div>
          </div>
          <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div class="flex flex-col gap-1">
              <label for="repair-coord" class="text-sm font-medium">พิกัดหน้างาน (ไม่บังคับ)</label>
              <div class="flex flex-wrap items-center gap-2">
                <input
                  id="repair-coord" v-model="form.coord" type="text" inputmode="decimal" autocomplete="off"
                  class="input input-bordered input-sm min-w-0 flex-1 font-mono" :class="{ 'input-error': coordError }"
                  placeholder="ละติจูด, ลองจิจูด เช่น 18.788300, 98.985300" :disabled="!can.edit || saving"
                  @blur="checkCoord" @input="coordError = null"
                >
                <template v-if="can.edit">
                  <button type="button" class="btn btn-ghost btn-xs" :disabled="gpsBusy || saving" @click="useGps">
                    <span v-if="gpsBusy" class="loading loading-spinner loading-xs" />ตำแหน่งปัจจุบัน
                  </button>
                  <button v-if="form.coord" type="button" class="btn btn-ghost btn-xs" :disabled="saving" @click="form.coord = ''; coordError = null">ล้าง</button>
                </template>
              </div>
              <span v-if="coordError" class="text-xs text-error">{{ coordError }}</span>
              <span v-else class="text-xs opacity-60">
                พิมพ์เอง วางจาก Google Maps (ตัวเลขหรือลิงก์) หรือกดตำแหน่งปัจจุบัน
                <a v-if="mapLink" :href="mapLink" target="_blank" rel="noopener" class="link">· ดูบนแผนที่</a>
              </span>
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
          <span>ยังไม่ได้เชื่อม Google Drive — ยังอัปโหลดรูป/วิดีโอไม่ได้ (แจ้งผู้ดูแลระบบ) · วางลิงก์วิดีโอได้ตามปกติ</span>
        </div>
        <div v-if="job.status === 'pending' && comp.missing.length" role="status" class="alert alert-warning mb-4 text-sm">
          <span>Pending — ยังขาด: {{ comp.missing.join(' · ') }} · เพิ่มครบแล้วสถานะเปลี่ยนเป็น "ครบแล้ว" เอง</span>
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
                :media="shown(kind)" :uploads="uploadsOf(kind)" :can-remove="canRemove"
                @open="openPhoto" @remove="removeMedia" @retry="uploads.retry" @cancel="uploads.cancel"
              />
              <p v-if="!shown(kind).length && !uploadsOf(kind).length" class="text-xs opacity-60">ยังไม่มีรูป</p>
            </div>
          </section>
        </div>

        <!-- วิดีโอ 3 ช่วง -->
        <p class="mb-2 text-xs opacity-70">
          วิดีโอต้องมีครบ 3 ช่วง ช่วงละอย่างน้อย 1 · ไฟล์ที่อัปขึ้นระบบจะถูกลบเองเมื่อครบ {{ retentionDays }} วัน ·
          วิดีโอยาวแนะนำอัปไว้ใน Google Drive / Google Photos / YouTube ของตัวเองแล้ว "วางลิงก์" (ลิงก์ไม่หมดอายุ)
        </p>
        <div class="mb-4 grid gap-4 lg:grid-cols-3">
          <section v-for="p in VIDEO_PHASES" :key="p" class="card border border-base-300 bg-base-100">
            <div class="card-body gap-3 p-4">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold">{{ VIDEO_PHASE_LABEL[p] }}</h2>
                <span class="badge badge-sm whitespace-nowrap" :class="comp.videos[p] ? 'badge-success' : 'badge-warning'">{{ comp.videos[p] }}</span>
                <span class="ml-auto flex flex-wrap gap-1">
                  <label v-if="canUpload" class="btn btn-primary btn-xs">
                    + ไฟล์
                    <input type="file" accept="video/*" multiple class="hidden" @change="onVideos(p, $event)">
                  </label>
                  <button v-if="canLink && link.phase !== p" type="button" class="btn btn-outline btn-primary btn-xs" @click="openLink(p)">+ ลิงก์</button>
                </span>
              </div>

              <div v-if="link.phase === p" class="flex flex-col gap-2 rounded-box border border-primary/40 p-3">
                <label class="flex flex-col gap-1">
                  <span class="text-xs font-medium">ลิงก์วิดีโอ</span>
                  <input
                    v-model="link.url" type="url" inputmode="url" class="input input-bordered input-sm w-full"
                    placeholder="https://drive.google.com/…" :disabled="link.busy" @input="link.error = null"
                  >
                </label>
                <label class="flex flex-col gap-1">
                  <span class="text-xs font-medium">ชื่อ (ไม่บังคับ)</span>
                  <input v-model="link.title" type="text" maxlength="200" class="input input-bordered input-sm w-full" :disabled="link.busy">
                </label>
                <p class="text-xs text-warning">
                  ตั้งการแชร์เป็น "ทุกคนที่มีลิงก์ดูได้" ก่อนคัดลอกลิงก์ — ไม่งั้นคนอื่นเปิดไม่ได้
                </p>
                <span v-if="link.error" class="text-xs text-error">{{ link.error }}</span>
                <div class="flex justify-end gap-2">
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="link.busy" @click="link.phase = null">ยกเลิก</button>
                  <BaseButton size="sm" :loading="link.busy" @click="saveLink">เพิ่มลิงก์</BaseButton>
                </div>
              </div>

              <RepairVideoList
                :media="shownVideos(p)" :uploads="uploads.ofVideoPhase(p)" :can-remove="canRemove" :retention-days="retentionDays"
                @remove="removeMedia" @retry="uploads.retry" @cancel="uploads.cancel"
              />
              <p v-if="!shownVideos(p).length && !uploads.ofVideoPhase(p).length && link.phase !== p" class="text-xs opacity-60">ยังไม่มีวิดีโอ</p>
            </div>
          </section>
        </div>

        <!-- ส่ง / ลบ -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <button v-if="can.delete" type="button" class="btn btn-ghost btn-sm text-error" :disabled="uploads.busy.value" @click="confirm = 'delete'">
            ลบรายการนี้
          </button>
          <span v-else />
          <div v-if="can.submit" class="flex flex-wrap items-center justify-end gap-2">
            <span v-if="uploads.busy.value" class="text-xs opacity-70">รออัปโหลดให้เสร็จก่อน</span>
            <span v-else-if="comp.missing.length" class="text-xs opacity-70">ยังขาด: {{ comp.missing.join(' · ') }} — ส่งได้ สถานะจะเป็น Pending</span>
            <button type="button" class="btn btn-success" :disabled="uploads.busy.value" @click="confirm = 'submit'">ส่งรายการ</button>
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
          <div class="flex flex-col gap-2 py-3 text-sm">
            <p>
              รูปก่อนทำ {{ comp.before }} · รูปหลังทำ {{ comp.after }} ·
              วิดีโอ ก่อนทำ {{ comp.videos.before }} / ระหว่างทำ {{ comp.videos.during }} / หลังทำ {{ comp.videos.after }}
            </p>
            <p v-if="comp.complete" class="text-success">หลักฐานครบ — สถานะจะเป็น "ครบแล้ว"</p>
            <p v-else class="text-warning">
              ยังขาด: {{ comp.missing.join(' · ') }}<br>
              ส่งได้ — สถานะจะเป็น Pending แล้วเพิ่มทีหลังได้ ระบบเปลี่ยนเป็น "ครบแล้ว" เองเมื่อครบ
            </p>
            <p v-if="pendingServer" class="opacity-70">ไฟล์ที่อัปโหลดค้าง {{ pendingServer }} ไฟล์จะไม่ถูกนับ</p>
            <p class="opacity-70">เมื่อครบแล้ว แก้ข้อมูล/ลบไฟล์ได้เฉพาะ Editor ขึ้นไป</p>
          </div>
        </template>
        <template v-else>
          <h3 class="text-lg font-semibold text-error">ลบรายการ {{ job.jobNo }}?</h3>
          <p class="py-3 text-sm">
            รูปและวิดีโอทั้งหมด ({{ media.length }} รายการ) จะถูกลบออกจาก Google Drive ถาวร กู้คืนไม่ได้
            (วิดีโอแบบลิงก์ไม่ถูกแตะ — อยู่ในบัญชีของเจ้าของลิงก์)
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
