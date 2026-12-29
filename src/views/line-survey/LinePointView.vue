<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import LineMap from '@/components/line-survey/LineMap.vue'
import LinePhotos from '@/components/line-survey/LinePhotos.vue'
import { useLineUploads } from '@/components/line-survey/useLineUploads'
import { errorMessage } from '@/lib/api'
import { todayLocal } from '@/lib/format'
import {
  createLinePoint, deleteLineMedia, deleteLinePoint, getLineMeta, getLinePoint, isGoogleLink, sheetStamp, LINE_STATUS_BADGE, LINE_STATUS_LABEL, listLineRoutes, pointCode, updateLinePoint,
  type LineDetail, type LineMedia, type LineMeta, type LinePointInput, type LineRoute,
} from '@/services/line-survey.api'
import { formatLatLng, parseLatLng } from '@/services/repairs.api'
import { useAuthStore } from '@/stores/auth'
import { useFlashStore } from '@/stores/flash'

/**
 * จุดแก้ไข 1 จุด — เพิ่มใหม่ (/points/new) และดู/แก้ (/points/:id)
 * จุดใหม่: เลือกรูปไว้ก่อนได้ กดบันทึกครั้งเดียว = สร้างจุดแล้วอัปรูปต่อในหน้าเดิม · รูปที่เจอวางเป็นลิงก์ Google แทนได้
 * ปิดงาน = ใส่ Actual + รูปหลังแก้ (หรือลิงก์)
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const flash = useFlashStore()

const id = ref<string | null>(route.name === 'line-point-new' ? null : String(route.params.id))
/** id ของจุดใหม่ออกครั้งเดียวต่อหน้า — กดบันทึกซ้ำตอนเน็ตหลุดไม่เกิดจุดซ้ำ */
const newId = crypto.randomUUID()
const meta = ref<LineMeta | null>(null)
const routes = ref<LineRoute[]>([])
const detail = ref<LineDetail | null>(null)
const loading = ref(true)
const busy = ref(false)
const gpsBusy = ref(false)
const confirming = ref(false)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)

const form = reactive({ routeText: '', solutionId: '' as number | '', distanceM: '' as number | '', detail: '', coord: '', planDate: '', actualDate: '', doneUrl: '', remarks: '', photoUrls: [] as string[] })
const linkText = ref('')
const today = todayLocal()

const point = computed(() => detail.value?.point ?? null)
const canEdit = computed(() => (id.value ? detail.value?.can.edit ?? false : true))
const canPlan = computed(() => canEdit.value && auth.canDo('line-survey.manage-any'))
const driveReady = computed(() => detail.value?.driveReady ?? meta.value?.driveReady ?? false)

const routeLabel = (r: LineRoute) => `${r.phase}-${r.no} · ${r.oltName} → ${r.uplinkSite ?? '—'}`
/** รับทั้งที่เลือกจากรายการ และพิมพ์แค่ "86" / "P1-86" (เลขซ้ำหลายเฟสต้องพิมพ์เฟสด้วย) */
const picked = computed<LineRoute | null>(() => {
  const t = form.routeText.trim().toUpperCase()
  if (!t) return null
  const code = t.split(' ')[0]!
  const hits = routes.value.filter((r) => `${r.phase}-${r.no}` === code || String(r.no) === code)
  return hits.length === 1 ? hits[0]! : null
})
const coord = computed(() => parseLatLng(form.coord))
const pin = computed(() => (coord.value && typeof coord.value === 'object' ? coord.value : null))
const missing = computed(() => {
  const p = point.value
  if (!p || p.status === 'done') return null
  const need = [!p.actualDate && 'วันที่แก้เสร็จ (Actual)', !p.after && !p.doneUrl && 'รูปหลังแก้ หรือลิงก์แก้เสร็จ'].filter(Boolean)
  return need.length ? `จะเป็น "เสร็จ" เมื่อมี ${need.join(' และ ')}` : null
})

function apply(d: LineDetail, fill: boolean) {
  detail.value = d
  form.photoUrls = [...d.point.photoUrls]
  if (!fill) return
  const p = d.point
  const r = routes.value.find((x) => x.id === p.routeId)
  Object.assign(form, {
    routeText: r ? routeLabel(r) : `${p.phase}-${p.no}`, solutionId: p.solutionId, distanceM: p.distanceM, detail: p.detail ?? '', coord: formatLatLng(p.lat, p.lng),
    planDate: p.planDate ?? '', actualDate: p.actualDate ?? '', doneUrl: p.doneUrl ?? '', remarks: p.remarks ?? '',
  })
}

// รูปขึ้นเสร็จ: อัปเดตสถานะ/รูป แต่ไม่ทับช่องที่กำลังพิมพ์อยู่
const up = useLineUploads(id, (d) => {
  apply(d, false)
  if (!up.items.value.length) notice.value = 'อัปโหลดรูปครบแล้ว'
})
const mediaOf = (k: 'before' | 'after') => (detail.value?.media ?? []).filter((m) => m.kind === k)
const uploadsOf = (k: 'before' | 'after') => up.items.value.filter((u) => u.kind === k)
const beforeRoom = computed(() => (meta.value?.photoMax ?? 5) - form.photoUrls.length - uploadsOf('before').length
  - mediaOf('before').filter((m) => !up.items.value.some((u) => u.key === m.id)).length)

/** ย้ายลิงก์จากช่องพิมพ์เข้ารายการ (วางหลายลิงก์คั่นด้วยเว้นวรรค/ขึ้นบรรทัดได้) — คืน false พร้อมบอกเหตุผลถ้าไม่ผ่าน */
function takeLinks(): boolean {
  const add = [...new Set(linkText.value.split(/\s+/).filter(Boolean))].filter((u) => !form.photoUrls.includes(u))
  if (add.some((u) => !isGoogleLink(u))) { error.value = 'ลิงก์รูปรับเฉพาะ Google Drive หรือ Google Photos (ขึ้นต้นด้วย https://)'; return false }
  if (add.length > beforeRoom.value) { error.value = `รูปจุดที่เจอใส่ได้อีก ${Math.max(0, beforeRoom.value)} รูป (นับรวมลิงก์)`; return false }
  form.photoUrls.push(...add)
  linkText.value = ''
  return true
}
/** จุดที่บันทึกแล้ว: ลิงก์มีผลทันทีเหมือนการเพิ่ม/ลบรูป · จุดใหม่: รอไปพร้อมปุ่มบันทึก */
async function saveLinks() {
  if (!id.value) return
  busy.value = true
  try {
    apply(await updateLinePoint(id.value, { photoUrls: form.photoUrls }), false)
  } catch (err) {
    form.photoUrls = [...(point.value?.photoUrls ?? [])]
    error.value = errorMessage(err, 'บันทึกลิงก์ไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}
async function addLink() {
  error.value = null
  if (linkText.value.trim() && takeLinks()) await saveLinks()
}
async function unlink(u: string) {
  error.value = null
  form.photoUrls = form.photoUrls.filter((x) => x !== u)
  await saveLinks()
}
const canRemove = (m: LineMedia) => canEdit.value || (m.status === 'pending' && m.uploadedBy === auth.user?.id)

async function load() {
  loading.value = true
  error.value = null
  try {
    const [m, rs, d] = await Promise.all([getLineMeta(), listLineRoutes(), id.value ? getLinePoint(id.value) : Promise.resolve(null)])
    meta.value = m
    routes.value = rs
    if (d) apply(d, true)
    else {
      const r = rs.find((x) => x.id === route.query.route)
      if (r) form.routeText = routeLabel(r)
    }
  } catch (err) {
    error.value = errorMessage(err, 'โหลดข้อมูลไม่สำเร็จ')
  } finally {
    loading.value = false
  }
}

function useGps() {
  if (!('geolocation' in navigator)) { error.value = 'เบราว์เซอร์นี้หาตำแหน่งไม่ได้ — ปักหมุดหรือพิมพ์พิกัดเอง'; return }
  gpsBusy.value = true
  navigator.geolocation.getCurrentPosition(
    (p) => { form.coord = formatLatLng(p.coords.latitude, p.coords.longitude); gpsBusy.value = false },
    () => { error.value = 'หาตำแหน่งไม่ได้ — อนุญาตการเข้าถึงตำแหน่ง หรือปักหมุดเอง'; gpsBusy.value = false },
    { enableHighAccuracy: true, timeout: 15_000 },
  )
}

async function save() {
  notice.value = null
  error.value = null
  if (!picked.value) { error.value = 'เลือกเส้นทางจากรายการ (ถ้าเลขซ้ำหลายเฟส พิมพ์เฟสด้วย เช่น P1-86)'; return }
  if (form.solutionId === '') { error.value = 'กรุณาเลือก Type Solution'; return }
  if (form.distanceM === '') { error.value = 'กรุณากรอกระยะ (เมตร)'; return }
  if (typeof coord.value === 'string') { error.value = coord.value; return }
  // จุดที่นำเข้าแบบไม่มีพิกัด แก้ช่องอื่นได้โดยยังไม่ใส่พิกัด · จุดใหม่ต้องมี
  if (!pin.value && !(id.value && point.value?.lat === null)) { error.value = 'ต้องมีพิกัดของจุด — ใช้ GPS หรือแตะบนแผนที่'; return }
  if (form.doneUrl.trim() && form.doneUrl.trim() !== point.value?.doneUrl && !isGoogleLink(form.doneUrl.trim())) { error.value = 'Link แก้เสร็จ รับเฉพาะ Google Drive หรือ Google Photos'; return }
  if (linkText.value.trim() && !takeLinks()) return
  const input: LinePointInput = {
    routeId: picked.value.id, solutionId: form.solutionId, distanceM: form.distanceM, detail: form.detail,
    ...(pin.value ?? {}),
    ...(canPlan.value ? { planDate: form.planDate || null } : {}),
    actualDate: form.actualDate || null, doneUrl: form.doneUrl, remarks: form.remarks,
    ...(form.photoUrls.join('\n') !== (point.value?.photoUrls ?? []).join('\n') ? { photoUrls: form.photoUrls } : {}),
  }
  busy.value = true
  try {
    if (id.value) {
      apply(await updateLinePoint(id.value, input), true)
      notice.value = 'บันทึกแล้ว'
    } else {
      const d = await createLinePoint({ ...input, id: newId })
      id.value = d.point.id
      apply(d, true)
      // เปลี่ยน URL เองแทน router.replace — หน้านี้ตั้ง remountOnParams ถ้าให้ router ทำ คิวรูปในหน่วยความจำจะหาย
      // state.current ต้องตรงกับ URL ใหม่ ไม่งั้น vue-router เขียน /points/new กลับตอนออกจากหน้า
      const path = `/line-survey/points/${d.point.id}`
      window.history.replaceState({ ...window.history.state, current: path }, '', path)
      notice.value = `บันทึกจุด ${pointCode(d.point)} แล้ว${up.items.value.length ? ' — กำลังอัปโหลดรูป อย่าเพิ่งปิดหน้านี้' : ''}`
      window.scrollTo({ top: 0 })
      up.start()
    }
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function removePhoto(m: LineMedia) {
  if (!id.value) return
  error.value = null
  try { apply(await deleteLineMedia(id.value, m.id), false) } catch (err) { error.value = errorMessage(err, 'ลบรูปไม่สำเร็จ') }
}

async function removePoint() {
  if (!id.value || !point.value) return
  busy.value = true
  try {
    await deleteLinePoint(id.value)
    flash.set(`ลบจุด ${pointCode(point.value)} แล้ว`)
    await router.push('/line-survey/points')
  } catch (err) {
    error.value = errorMessage(err, 'ลบไม่สำเร็จ')
  } finally {
    busy.value = false
    confirming.value = false
  }
}

const warnUnload = (e: BeforeUnloadEvent) => { if (up.items.value.length) e.preventDefault() }
let leaveAsked = false
onBeforeRouteLeave(() => {
  if (!up.items.value.length) return true
  // รูปที่ยังไม่ได้บันทึก หรืออัปไม่สำเร็จ — เตือนครั้งเดียว กดออกซ้ำ = ทิ้ง
  if (!id.value || !up.busy.value) {
    if (leaveAsked) return true
    leaveAsked = true
    error.value = 'มีรูปที่ยังไม่ได้ขึ้นระบบ — กดออกอีกครั้งถ้าจะทิ้งรูป'
    window.scrollTo({ top: 0 })
    return false
  }
  error.value = 'กำลังอัปโหลดรูปอยู่ — รอให้เสร็จหรือกดทิ้งก่อนออกจากหน้านี้'
  return false
})
onMounted(() => { notice.value = flash.take(); window.addEventListener('beforeunload', warnUnload); void load() })
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnUnload))
</script>

<template>
  <AppLayout>
    <PageHeader :title="point ? `จุดแก้ไข ${pointCode(point)}` : id ? 'จุดแก้ไข' : 'เพิ่มจุดแก้ไข'" :description="point ? `${point.oltName} → ${point.uplinkSite ?? '—'}` : ''">
      <template #actions>
        <RouterLink v-if="point" :to="`/line-survey/routes/${point.routeId}`" class="btn btn-ghost btn-sm">ดูเส้นทาง</RouterLink>
        <RouterLink to="/line-survey/points" class="btn btn-ghost btn-sm">จุดทั้งหมด</RouterLink>
        <template v-if="detail?.can.delete">
          <button v-if="!confirming" type="button" class="btn btn-ghost btn-sm text-error" @click="confirming = true">ลบจุด</button>
          <button v-else type="button" class="btn btn-error btn-sm" :disabled="busy || up.busy.value" @click="removePoint">ยืนยันลบจุดและรูปทั้งหมด</button>
        </template>
      </template>
    </PageHeader>

    <div v-if="notice" role="status" class="alert alert-success mb-4 text-sm"><span>{{ notice }}</span></div>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>
    <div v-if="loading" class="mt-10 flex justify-center"><span class="loading loading-spinner loading-lg opacity-60" /></div>

    <div v-else-if="!id || point" class="grid gap-4">
      <div v-if="point" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span class="badge" :class="LINE_STATUS_BADGE[point.status]" data-testid="line-point-status">{{ LINE_STATUS_LABEL[point.status] }}</span>
        <span v-if="missing" class="opacity-70">{{ missing }}</span>
      </div>

      <form class="grid gap-4" @submit.prevent="save">
        <h2 class="font-semibold">ส่วนสำรวจ</h2>
        <fieldset :disabled="!canEdit || busy" class="card border border-base-300 bg-base-100"><div class="card-body gap-4 p-4">
          <div class="grid gap-3 sm:grid-cols-3">
            <div class="flex flex-col gap-1"><span class="text-xs opacity-70">วันที่</span><span>{{ point ? sheetStamp(point.surveyedAt) : 'ลงให้เองตอนบันทึก' }}</span></div>
            <div class="flex flex-col gap-1"><span class="text-xs opacity-70">ชื่อ</span><span>{{ point ? point.reporterName ?? point.companyCode ?? '—' : auth.user?.company ?? '—' }}</span></div>
            <label class="flex flex-col gap-1 sm:col-span-3">
              <span class="text-xs opacity-70">Section OLT No. (เส้นทาง) *</span>
              <input v-model="form.routeText" list="line-routes" autocomplete="off" placeholder="พิมพ์ No. หรือชื่อ OLT แล้วเลือก" class="input input-bordered w-full" data-testid="line-route-input">
              <datalist id="line-routes"><option v-for="r in routes" :key="r.id" :value="routeLabel(r)" /></datalist>
              <span v-if="picked" class="text-xs opacity-70">{{ picked.oltName }} → {{ picked.uplinkSite ?? '—' }}</span>
            </label>
            <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Type Solution *</span>
              <select v-model="form.solutionId" class="select select-bordered w-full" data-testid="line-solution"><option value="" disabled>เลือก</option><option v-for="s in meta?.solutions" :key="s.id" :value="s.id">{{ s.name }}</option></select></label>
            <label class="flex flex-col gap-1"><span class="text-xs opacity-70">ระยะ (m.) *</span><input v-model="form.distanceM" type="number" min="0" step="1" inputmode="numeric" class="input input-bordered w-full" data-testid="line-distance"></label>
          </div>
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">รายละเอียด</span><textarea v-model="form.detail" rows="2" maxlength="2000" class="textarea textarea-bordered w-full" /></label>

        </div></fieldset>

        <div v-if="!driveReady" role="alert" class="alert alert-warning text-sm"><span>ยังไม่ได้เชื่อม Google Drive — อัปโหลดรูปไม่ได้ วางเป็นลิงก์แทนได้ (แจ้งผู้ดูแลระบบ)</span></div>
        <LinePhotos
          title="Link รูป 1–5 (รูปจุดที่เจอ)" hint="ไม่บังคับ · รูปเปิดได้ทุกคนที่มีลิงก์"
          :media="mediaOf('before')" :links="form.photoUrls" :can-unlink="canEdit && !busy" :uploads="uploadsOf('before')" :waiting="!id" :max="meta?.photoMax ?? 5"
          :can-add="(id ? detail?.can.addBefore ?? canEdit : true) && driveReady" :can-remove="canRemove"
          @add="(f) => up.add('before', f)" @remove="removePhoto" @unlink="unlink" @retry="up.retry" @cancel="up.cancel"
        >
          <div v-if="canEdit && (beforeRoom > 0 || linkText)" class="flex flex-col gap-1">
            <span class="text-xs opacity-70">หรือวางลิงก์ Google Drive / Google Photos</span>
            <div class="flex gap-2">
              <input v-model="linkText" inputmode="url" placeholder="https://drive.google.com/…" aria-label="ลิงก์รูปจุดที่เจอ" class="input input-bordered min-w-0 flex-1" data-testid="line-link" @keydown.enter.prevent="addLink">
              <button type="button" class="btn" :disabled="busy || !linkText.trim()" data-testid="line-link-add" @click="addLink">เพิ่มลิงก์</button>
            </div>
            <span class="text-xs opacity-60">เปิดแชร์ลิงก์เป็น "ทุกคนที่มีลิงก์" ก่อนวาง ไม่งั้นคนอื่นเปิดไม่ได้</span>
          </div>
        </LinePhotos>

        <fieldset :disabled="!canEdit || busy" class="card border border-base-300 bg-base-100"><div class="card-body gap-4 p-4">
          <div class="flex flex-col gap-2">
            <span class="text-xs opacity-70">Lat, Long * — กดใช้ตำแหน่งปัจจุบัน แตะบนแผนที่ หรือวางพิกัด / ลิงก์ Google Maps</span>
            <div class="flex flex-wrap gap-2">
              <input v-model="form.coord" placeholder="19.856200, 99.805000" aria-label="พิกัด" class="input input-bordered min-w-56 flex-1" data-testid="line-coord">
              <button type="button" class="btn" :disabled="gpsBusy" @click="useGps"><span v-if="gpsBusy" class="loading loading-spinner loading-xs" />ใช้ตำแหน่งปัจจุบัน</button>
            </div>
            <span v-if="typeof coord === 'string'" class="text-xs text-error">{{ coord }}</span>
            <LineMap :pick="canEdit" :pin="pin" @pick="(c) => (form.coord = formatLatLng(c.lat, c.lng))" />
          </div>
          <p class="text-sm"><span class="text-xs opacity-70">Province</span> {{ point?.province ?? picked?.province ?? '—' }} <span class="ml-4 text-xs opacity-70">NNID</span> {{ point?.nnid ?? picked?.nnid ?? '—' }}</p>
        </div></fieldset>

        <h2 class="mt-2 font-semibold">ส่วนแก้งาน <span class="text-sm font-normal opacity-60">— กรอกทีหลังได้</span></h2>
        <fieldset :disabled="!canEdit || busy" class="card border border-base-300 bg-base-100"><div class="card-body gap-4 p-4">
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Plan แก้</span>
              <input v-model="form.planDate" type="date" :disabled="!canPlan" class="input input-bordered w-full" data-testid="line-plan">
              <span v-if="canEdit && !canPlan" class="text-xs opacity-60">ใส่ได้เฉพาะ Editor ขึ้นไป</span></label>
            <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Actual (วันที่แก้เสร็จ)</span><input v-model="form.actualDate" type="date" :max="today" class="input input-bordered w-full" data-testid="line-actual"></label>
          </div>
        </div></fieldset>

        <LinePhotos
          title="Link แก้เสร็จ (รูปหลังแก้)" hint="ใส่เมื่อแก้เสร็จแล้ว · ในตารางและ Excel ออกเป็นลิงก์โฟลเดอร์ · รูปเปิดได้ทุกคนที่มีลิงก์"
          :media="mediaOf('after')" :uploads="uploadsOf('after')" :waiting="!id" :max="meta?.afterMax ?? 10"
          :can-add="(id ? detail?.can.addAfter ?? false : true) && driveReady" :can-remove="canRemove"
          @add="(f) => up.add('after', f)" @remove="removePhoto" @retry="up.retry" @cancel="up.cancel"
        >
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">หรือวางลิงก์ (Google Drive / Google Photos)</span>
            <input v-model="form.doneUrl" :disabled="!canEdit || busy" type="url" placeholder="https://drive.google.com/…" class="input input-bordered w-full" data-testid="line-done-url">
            <span class="text-xs opacity-60">เปิดแชร์เป็น "ทุกคนที่มีลิงก์" ก่อนวาง · ถ้ามีรูปหลังแก้ในระบบด้วย Excel จะออกเป็นโฟลเดอร์รูปในระบบ</span></label>
          <a v-if="point?.doneLink" :href="point.doneLink" target="_blank" rel="noopener noreferrer" class="link w-fit text-sm">เปิดรูปแก้เสร็จใน Google Drive</a>
        </LinePhotos>

        <fieldset :disabled="!canEdit || busy" class="card border border-base-300 bg-base-100"><div class="card-body p-4">
          <label class="flex flex-col gap-1"><span class="text-xs opacity-70">Remarks</span><input v-model="form.remarks" maxlength="2000" class="input input-bordered w-full"></label>
        </div></fieldset>

        <div v-if="canEdit"><button type="submit" class="btn btn-primary" :disabled="busy" data-testid="line-save"><span v-if="busy" class="loading loading-spinner loading-xs" />{{ !id && up.items.value.length ? 'บันทึก และอัปโหลดรูป' : 'บันทึก' }}</button></div>
        <p v-else class="text-sm opacity-70">ดูได้อย่างเดียว — จุดที่เสร็จแล้วหรือจุดของคนอื่น แก้ได้เฉพาะ Editor ขึ้นไป</p>
      </form>
    </div>
  </AppLayout>
</template>
