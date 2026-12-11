<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { readPlanworkFile, type PlanFile, type PlanSystem } from '@/lib/planwork-excel'
import {
  CHANGE_LABEL, impactLabel, importPlanwork, previewPlanworkImport, SOURCE_LABEL,
  type ImportPayload, type ImportPreview, type ImportWarning, type PreviewItem,
} from '@/services/planwork.api'
import { useFlashStore } from '@/stores/flash'

/**
 * นำเข้าแผนงาน (Admin ขึ้นไป) — เลือกไฟล์ Excel ของ ITSM และ/หรือ SCCD → ดูตัวอย่าง (อัตโนมัติ) → บันทึก
 * ผู้ใช้ขอ 2026-12-11 — แทนการวางข้อความแผนงานรายวัน (เลิกใช้)
 *
 * ระบบดูหัวตารางเองว่าไฟล์ไหนเป็นของระบบไหน · ระบบละ 1 ไฟล์ (เลือกไฟล์ระบบเดิมอีกครั้ง = แทนไฟล์เดิม)
 * นำเข้าทั้งไฟล์ ไม่มีให้เลือกทีละงาน (ผู้ใช้ตกลง 2026-12-08 — ไม่งั้นเลี่ยง Overrun ได้โดยไม่ผ่าน dev)
 * ตอนบันทึก BE แปลงแถวใหม่เองอีกรอบ ไม่เชื่อผลตัวอย่าง
 */
const router = useRouter()
const flash = useFlashStore()

const SYSTEMS: readonly PlanSystem[] = ['itsm', 'sccd']
const files = ref<Partial<Record<PlanSystem, PlanFile>>>({})
const reading = ref(false)
const preview = ref<ImportPreview | null>(null)
const previewWarnings = ref<ImportWarning[]>([])
const busy = ref<'preview' | 'save' | null>(null)
const error = ref<string | null>(null)

const ACTION_LABEL: Record<PreviewItem['action'], string> = { new: 'ใหม่', update: 'อัปเดต', same: 'เหมือนเดิม' }
const ACTION_BADGE: Record<PreviewItem['action'], string> = { new: 'badge-success', update: 'badge-warning', same: 'badge-ghost' }

const hasFiles = computed(() => SYSTEMS.some((k) => files.value[k]))
const warnings = computed(() => preview.value?.warnings ?? previewWarnings.value)
const timeRange = (s: string | null, e: string | null) => (s || e ? `${formatDateTime(s)} – ${formatDateTime(e)}` : '—')

function payload(): ImportPayload {
  const p: ImportPayload = {}
  for (const k of SYSTEMS) {
    const f = files.value[k]
    if (f) p[k] = f.rows
  }
  return p
}

function subLine(it: PreviewItem): string {
  if (it.source === 'itsm') return it.implementerGroup ?? ''
  return [it.severity, it.network, it.ciCount ? `CI ${it.ciCount.toLocaleString()}` : null].filter(Boolean).join(' · ')
}

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const list = [...(input.files ?? [])]
  input.value = ''
  if (!list.length) return
  error.value = null
  reading.value = true
  let gotNew = false
  try {
    const read: PlanFile[] = []
    const problems: string[] = []
    for (const f of list) {
      try {
        read.push(await readPlanworkFile(f))
      } catch (err) {
        problems.push(err instanceof Error ? err.message : `${f.name}: อ่านไฟล์ไม่สำเร็จ`)
      }
    }
    for (const k of SYSTEMS) {
      const same = read.filter((f) => f.kind === k)
      if (same.length > 1) problems.push(`เลือกไฟล์ ${SOURCE_LABEL[k]} มา ${same.length} ไฟล์พร้อมกัน (${same.map((f) => f.name).join(', ')}) — เลือกได้ระบบละ 1 ไฟล์`)
      else if (same.length === 1) {
        files.value = { ...files.value, [k]: same[0] }
        gotNew = true
      }
    }
    if (problems.length) error.value = problems.join(' · ')
  } finally {
    reading.value = false
  }
  if (gotNew) await runPreview()
}

function removeFile(k: PlanSystem) {
  const next = { ...files.value }
  delete next[k]
  files.value = next
  preview.value = null
  previewWarnings.value = []
  if (hasFiles.value) void runPreview()
}

async function runPreview() {
  if (!hasFiles.value) return
  busy.value = 'preview'
  preview.value = null
  previewWarnings.value = []
  try {
    preview.value = await previewPlanworkImport(payload())
  } catch (err) {
    error.value = [error.value, errorMessage(err, 'ดูตัวอย่างไม่สำเร็จ')].filter(Boolean).join(' · ')
    const w = (err as { response?: { data?: { warnings?: ImportWarning[] } } }).response?.data?.warnings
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
    const r = await importPlanwork(payload())
    const c = r.counts
    const from = SYSTEMS.filter((k) => r.files[k]).map((k) => `${SOURCE_LABEL[k]} ${r.files[k]!.jobs.toLocaleString()} งาน`).join(' + ')
    flash.set(`นำเข้าแผนงานแล้ว (${from}) — ใหม่ ${c.created} · อัปเดต ${c.updated} · เหมือนเดิม ${c.unchanged} งาน`)
    await router.push('/planwork')
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = null
  }
}

function clearAll() {
  files.value = {}
  preview.value = null
  previewWarnings.value = []
  error.value = null
}
</script>

<template>
  <AppLayout>
    <PageHeader title="นำเข้าแผนงาน" description="ไฟล์ Excel ที่ส่งออกจาก ITSM (งาน CRQ) และ SCCD (งาน CR) — ดูตัวอย่างก่อนบันทึก">
      <template #actions>
        <RouterLink to="/planwork" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink>
      </template>
    </PageHeader>

    <section class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-3 p-4">
        <div class="flex flex-wrap items-center gap-3">
          <label class="btn btn-primary btn-sm" :class="{ 'btn-disabled': reading || busy !== null }">
            <span v-if="reading" class="loading loading-spinner loading-xs" />
            เลือกไฟล์ .xlsx
            <input
              type="file" multiple accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="hidden"
              data-testid="plan-files" :disabled="reading || busy !== null" @change="onFiles"
            >
          </label>
          <button v-if="hasFiles" type="button" class="btn btn-ghost btn-sm" :disabled="busy !== null" @click="clearAll">ล้าง</button>
        </div>

        <ul class="grid gap-2 sm:grid-cols-2">
          <li
            v-for="k in SYSTEMS" :key="k" :data-testid="`plan-file-${k}`"
            class="flex items-start gap-2 rounded-box border p-3 text-sm"
            :class="files[k] ? 'border-primary/40 bg-primary/5' : 'border-dashed border-base-300 opacity-70'"
          >
            <span class="badge badge-sm" :class="files[k] ? 'badge-primary' : 'badge-ghost'">{{ SOURCE_LABEL[k] }}</span>
            <div v-if="files[k]" class="min-w-0 flex-1">
              <div class="break-all font-medium">{{ files[k]!.name }}</div>
              <div class="text-xs opacity-70">
                {{ files[k]!.rows.length.toLocaleString() }} แถว = {{ files[k]!.jobs.toLocaleString() }} งาน
                <template v-if="k === 'sccd'"> (1 แถว = 1 CI ที่กระทบ)</template>
              </div>
            </div>
            <span v-else class="flex-1 text-xs">ยังไม่ได้เลือกไฟล์ {{ SOURCE_LABEL[k] }} ({{ k === 'itsm' ? 'งาน CRQ' : 'งาน CR' }})</span>
            <button
              v-if="files[k]" type="button" class="btn btn-ghost btn-xs" :disabled="busy !== null"
              :aria-label="`เอาไฟล์ ${SOURCE_LABEL[k]} ออก`" @click="removeFile(k)"
            >
              ✕
            </button>
          </li>
        </ul>

        <p class="text-xs opacity-60">
          เลือกทีละไฟล์หรือพร้อมกันได้ ระบบดูหัวตารางเองว่าเป็นไฟล์ของระบบไหน · เลือกไฟล์ระบบเดิมอีกครั้ง = แทนไฟล์เดิม
          · เลขงานที่มีอยู่แล้ว = ค่าจากไฟล์ทับทุกช่อง (การยกเว้นของ Dev ไม่หาย) · งานที่ไม่อยู่ในไฟล์รอบนี้คงไว้ตามเดิม
          · ชื่อคนและเบอร์โทรในไฟล์ไม่ถูกส่งเข้าระบบ
        </p>
        <div v-if="hasFiles && !preview && busy === null">
          <button type="button" class="btn btn-sm" data-testid="plan-preview" @click="runPreview">ดูตัวอย่าง</button>
        </div>
      </div>
    </section>

    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <div v-if="busy === 'preview'" class="mb-4 flex items-center gap-2 text-sm opacity-70">
      <span class="loading loading-spinner loading-sm" /> กำลังเทียบกับงานในระบบ…
    </div>

    <section v-if="warnings.length" class="card mb-4 border border-warning/40 bg-base-100" data-testid="plan-warnings">
      <div class="card-body gap-2 p-4">
        <h2 class="font-semibold text-warning">คำเตือน {{ warnings.length }} ข้อ</h2>
        <ul class="list-inside list-disc text-sm">
          <li v-for="(w, i) in warnings" :key="i">
            {{ SOURCE_LABEL[w.file] }} แถว {{ w.line }}<template v-if="w.refNo"> · <span class="font-mono">{{ w.refNo }}</span></template> — {{ w.message }}
          </li>
        </ul>
      </div>
    </section>

    <template v-if="preview">
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4">
          <div class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" data-testid="plan-counts">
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
              <th>สถานะ</th>
              <th>กระทบ</th>
              <th>ที่เปลี่ยน</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="it in preview.items" :key="it.refNo" :data-testid="`preview-${it.refNo}`">
              <td><span class="badge badge-sm whitespace-nowrap" :class="ACTION_BADGE[it.action]">{{ ACTION_LABEL[it.action] }}</span></td>
              <td class="whitespace-nowrap">
                <span class="font-mono">{{ it.refNo }}</span>
                <span class="block text-xs opacity-50">{{ SOURCE_LABEL[it.source] }} แถว {{ it.line }}</span>
              </td>
              <td>
                <div class="flex flex-wrap items-center gap-1">
                  <span v-if="it.waived" class="badge badge-neutral badge-sm">ยกเว้นอยู่</span>
                  <span class="line-clamp-2" :title="it.subject ?? ''">{{ it.subject ?? '—' }}</span>
                </div>
                <span v-if="subLine(it)" class="text-xs opacity-60">{{ subLine(it) }}</span>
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
              <td class="text-xs">{{ it.changes.map((c) => CHANGE_LABEL[c] ?? c).join(' · ') || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </AppLayout>
</template>
