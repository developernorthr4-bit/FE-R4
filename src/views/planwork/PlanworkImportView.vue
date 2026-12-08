<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import {
  CHANGE_LABEL, impactLabel, importPlanwork, previewPlanworkImport, readTextFile,
  type ImportPreview, type PlanWarning, type PreviewItem,
} from '@/services/planwork.api'
import { useFlashStore } from '@/stores/flash'

/**
 * นำเข้าแผนงานรายวัน (Admin ขึ้นไป) — วางข้อความหรือเลือกไฟล์ .txt → ดูตัวอย่าง → บันทึก
 *
 * นำเข้าทั้งข้อความ ไม่มีให้เลือกทีละงาน (ผู้ใช้ตกลง 2026-12-08 — ไม่งั้นเลี่ยง Overrun ได้โดยไม่ผ่าน dev)
 * ตอนบันทึก BE แยกข้อความใหม่เองอีกรอบ ไม่เชื่อผลตัวอย่าง · แก้ข้อความหลังดูตัวอย่าง = ต้องดูตัวอย่างใหม่
 */
const router = useRouter()
const flash = useFlashStore()

const text = ref('')
const planDate = ref('')
const fileName = ref<string | null>(null)
const preview = ref<ImportPreview | null>(null)
const previewWarnings = ref<PlanWarning[]>([])
const busy = ref<'preview' | 'save' | null>(null)
const error = ref<string | null>(null)

const ACTION_LABEL: Record<PreviewItem['action'], string> = { new: 'ใหม่', update: 'อัปเดต', same: 'เหมือนเดิม' }
const ACTION_BADGE: Record<PreviewItem['action'], string> = { new: 'badge-success', update: 'badge-warning', same: 'badge-ghost' }
const SOURCE_DATE_LABEL: Record<ImportPreview['planDateSource'], string> = {
  body: 'ตามที่เลือก',
  header: 'อ่านจากหัวข้อในข้อความ',
  today: 'ไม่พบวันที่ในข้อความ — ใช้วันนี้',
}

const warnings = computed(() => preview.value?.warnings ?? previewWarnings.value)
const timeRange = (s: string | null, e: string | null) => (s || e ? `${formatDateTime(s)} – ${formatDateTime(e)}` : '—')

// ข้อความ/วันที่เปลี่ยน = ตัวอย่างเดิมใช้ไม่ได้แล้ว
watch([text, planDate], () => {
  preview.value = null
  previewWarnings.value = []
})

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = null
  if (file.size > 3 * 1024 * 1024) { error.value = 'ไฟล์ใหญ่เกิน 3 MB — แผนงานรายวันไม่ควรใหญ่ขนาดนี้ ตรวจว่าเลือกไฟล์ถูก'; return }
  try {
    text.value = await readTextFile(file)
    fileName.value = file.name
  } catch (err) {
    error.value = errorMessage(err, 'อ่านไฟล์ไม่สำเร็จ')
  }
}

async function runPreview() {
  if (!text.value.trim()) { error.value = 'วางข้อความแผนงาน หรือเลือกไฟล์ .txt'; return }
  busy.value = 'preview'
  error.value = null
  try {
    preview.value = await previewPlanworkImport(text.value, planDate.value || null)
  } catch (err) {
    error.value = errorMessage(err, 'ดูตัวอย่างไม่สำเร็จ')
    const w = (err as { response?: { data?: { warnings?: PlanWarning[] } } }).response?.data?.warnings
    previewWarnings.value = Array.isArray(w) ? w : []
  } finally {
    busy.value = null
  }
}

async function save() {
  if (!preview.value) return
  busy.value = 'save'
  error.value = null
  try {
    const r = await importPlanwork(text.value, planDate.value || null)
    const c = r.counts
    flash.set(`นำเข้าแผนงานวันที่ ${formatDate(r.planDate)} แล้ว — ใหม่ ${c.created} · อัปเดต ${c.updated} · เหมือนเดิม ${c.unchanged} งาน`)
    await router.push('/planwork')
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = null
  }
}

function clearAll() {
  text.value = ''
  planDate.value = ''
  fileName.value = null
  error.value = null
}
</script>

<template>
  <AppLayout>
    <PageHeader title="นำเข้าแผนงาน" description="วางข้อความแผนงานรายวัน หรือเลือกไฟล์ .txt — ดูตัวอย่างก่อนบันทึก">
      <template #actions>
        <RouterLink to="/planwork" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink>
      </template>
    </PageHeader>

    <section class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-3 p-4">
        <div class="flex flex-wrap items-end gap-3">
          <label class="btn btn-sm">
            เลือกไฟล์ .txt
            <input type="file" accept=".txt,text/plain" class="hidden" data-testid="plan-file" @change="onFile">
          </label>
          <span v-if="fileName" class="text-sm opacity-70">{{ fileName }}</span>
          <label class="ml-auto flex flex-col gap-1">
            <span class="text-xs opacity-70">วันที่ของแผน (ไม่บังคับ)</span>
            <input v-model="planDate" type="date" class="input input-sm input-bordered">
          </label>
        </div>
        <label class="flex flex-col gap-1">
          <span class="text-sm font-medium">ข้อความแผนงาน</span>
          <textarea
            v-model="text" rows="12" spellcheck="false" data-testid="plan-text"
            class="textarea textarea-bordered w-full font-mono text-xs leading-relaxed"
            placeholder="CHANGE : CR202611103569&#10;SUBJECT : …&#10;SCHEDULED_START : 08-12-26 9:00&#10;SCHEDULED_FINISH : 08-12-26 20:00&#10;STATUS : Implement&#10;SERVICE_IMPACTED : Y&#10;…"
          />
        </label>
        <p class="text-xs opacity-60">
          รับทั้งแบบ CHANGE / SUBJECT / SCHEDULED_* และ ChangeID / Summary / Scheduled*Date · ส่วน "Planwork From ITSM In Progress" อัปเดตสถานะงานเดิม
          · ส่วน "LOCATION_OF_ACTIVITY Planwork (DN_PN)" ติดป้ายสถานีสำคัญ · นำเข้าเลขเดิมซ้ำ = อัปเดตเฉพาะช่องที่ข้อความใหม่มีค่า
        </p>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy !== null || !text.trim()" data-testid="plan-preview" @click="runPreview">
            <span v-if="busy === 'preview'" class="loading loading-spinner loading-xs" />
            ดูตัวอย่าง
          </button>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="busy !== null" @click="clearAll">ล้าง</button>
        </div>
      </div>
    </section>

    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <section v-if="warnings.length" class="card mb-4 border border-warning/40 bg-base-100">
      <div class="card-body gap-2 p-4">
        <h2 class="font-semibold text-warning">คำเตือน {{ warnings.length }} ข้อ</h2>
        <ul class="list-inside list-disc text-sm">
          <li v-for="(w, i) in warnings" :key="i">
            บรรทัด {{ w.line }}<template v-if="w.refNo"> · <span class="font-mono">{{ w.refNo }}</span></template> — {{ w.message }}
          </li>
        </ul>
      </div>
    </section>

    <template v-if="preview">
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <div class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span>วันที่ของแผน <b>{{ formatDate(preview.planDate) }}</b> <span class="opacity-60">({{ SOURCE_DATE_LABEL[preview.planDateSource] }})</span></span>
            <span>ทั้งหมด <b>{{ preview.counts.total }}</b> งาน</span>
            <span class="badge badge-success">ใหม่ {{ preview.counts.created }}</span>
            <span class="badge badge-warning">อัปเดต {{ preview.counts.updated }}</span>
            <span class="badge badge-ghost">เหมือนเดิม {{ preview.counts.unchanged }}</span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-primary btn-sm" :disabled="busy !== null" data-testid="plan-save" @click="save">
              <span v-if="busy === 'save'" class="loading loading-spinner loading-xs" />
              บันทึก {{ preview.counts.total }} งาน
            </button>
          </div>
        </div>
      </section>

      <div class="card overflow-x-auto border border-base-300 bg-base-100">
        <table class="table table-sm">
          <thead>
            <tr>
              <th />
              <th>เลขงาน</th>
              <th class="min-w-64">หัวข้อ</th>
              <th>เริ่ม – สิ้นสุด</th>
              <th>สถานะ ITSM</th>
              <th>กระทบ</th>
              <th class="text-right">สถานี/ลิงก์</th>
              <th>ที่เปลี่ยน</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="it in preview.items" :key="it.refNo" :data-testid="`preview-${it.refNo}`">
              <td><span class="badge badge-sm whitespace-nowrap" :class="ACTION_BADGE[it.action]">{{ ACTION_LABEL[it.action] }}</span></td>
              <td class="whitespace-nowrap font-mono">{{ it.refNo }}</td>
              <td>
                <div class="flex flex-wrap items-center gap-1">
                  <span v-if="it.keySite" class="badge badge-warning badge-sm whitespace-nowrap">สถานีสำคัญ{{ it.keyRegion ? ` · ${it.keyRegion}` : '' }}</span>
                  <span v-if="it.waived" class="badge badge-neutral badge-sm">ยกเว้นอยู่</span>
                  <span class="line-clamp-2" :title="it.subject ?? ''">{{ it.subject ?? '—' }}</span>
                </div>
                <span v-if="it.keyNote" class="text-xs opacity-60">{{ it.keyNote }}</span>
              </td>
              <td class="whitespace-nowrap text-xs">
                {{ timeRange(it.startAt, it.endAt) }}
                <span v-if="it.prev && it.changes.some((c) => c === 'startAt' || c === 'endAt')" class="block opacity-50">เดิม {{ timeRange(it.prev.startAt, it.prev.endAt) }}</span>
              </td>
              <td class="whitespace-nowrap text-xs">
                {{ it.itsmStatus ?? '—' }}
                <span v-if="it.prev && it.changes.includes('itsmStatus')" class="block opacity-50">เดิม {{ it.prev.itsmStatus ?? '—' }}</span>
              </td>
              <td class="whitespace-nowrap text-xs">{{ impactLabel(it.serviceImpact) }}</td>
              <td class="text-right text-xs">{{ it.elementCount || '—' }}</td>
              <td class="text-xs">{{ it.changes.map((c) => CHANGE_LABEL[c] ?? c).join(' · ') || (it.action === 'update' ? '' : '—') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </AppLayout>
</template>
