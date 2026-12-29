<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { importLine, previewLineImport, type LineImportPreview } from '@/services/line-survey.api'
import { useFlashStore } from '@/stores/flash'

/** นำเข้าไฟล์แบบ Survey/Template.xlsx (Admin ขึ้นไป) — BE อ่านไฟล์เองทั้งตอนดูตัวอย่างและตอนบันทึก */
const router = useRouter()
const file = ref<File | null>(null)
const preview = ref<LineImportPreview | null>(null)
const busy = ref<'preview' | 'save' | null>(null)
const error = ref<string | null>(null)
const LABEL = { new: 'ใหม่', update: 'อัปเดต', same: 'เหมือนเดิม', skip: 'มีแล้ว — ข้าม' } as const
const BADGE = { new: 'badge-success', update: 'badge-warning', same: 'badge-ghost', skip: 'badge-ghost' } as const
const changedRoutes = computed(() => preview.value?.routes.filter((r) => r.action !== 'same') ?? [])
const todo = computed(() => {
  const c = preview.value?.counts
  return c ? c.routes.new + c.routes.update + c.points.new : 0
})

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const f = input.files?.[0] ?? null
  input.value = ''
  if (!f) return
  file.value = f
  preview.value = null
  error.value = null
  busy.value = 'preview'
  try { preview.value = await previewLineImport(f) } catch (err) { error.value = errorMessage(err, 'อ่านไฟล์ไม่สำเร็จ') } finally { busy.value = null }
}

async function save() {
  if (!file.value) return
  busy.value = 'save'
  error.value = null
  try {
    const c = await importLine(file.value)
    useFlashStore().set(`นำเข้าแล้ว — เส้นทางใหม่ ${c.routes.new} อัปเดต ${c.routes.update} · จุดใหม่ ${c.points.new} (มีแล้ว ${c.points.skip})`)
    await router.push('/line-survey')
  } catch (err) {
    error.value = errorMessage(err, 'นำเข้าไม่สำเร็จ')
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <AppLayout>
    <PageHeader title="นำเข้างานแก้ไขแนวสาย" description="ไฟล์ Excel ที่มีชีต Tracking sheet P1 และ/หรือ P1  OLT to Uplink">
      <template #actions><RouterLink to="/line-survey" class="btn btn-ghost btn-sm">กลับรายการ</RouterLink></template>
    </PageHeader>
    <section class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-3 p-4">
        <div class="flex flex-wrap items-center gap-3">
          <label class="btn btn-primary btn-sm" :class="{ 'btn-disabled': busy !== null }">เลือกไฟล์ .xlsx<input type="file" accept=".xlsx" class="hidden" data-testid="line-file" :disabled="busy !== null" @change="onFile"></label>
          <span v-if="file" class="break-all text-sm">{{ file.name }}</span>
          <span v-if="busy === 'preview'" class="loading loading-spinner loading-sm" />
        </div>
        <p class="text-xs opacity-60">เส้นทางที่มีอยู่แล้ว = ค่าจากไฟล์ทับทุกช่อง · จุดที่มีอยู่แล้ว (เส้นทางและวันที่-เวลาเดียวกัน) = ข้าม ไม่ทับงานที่แก้ในระบบ · ของที่ไม่อยู่ในไฟล์คงไว้</p>
      </div>
    </section>
    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <template v-if="preview">
      <section class="card mb-4 border border-base-300 bg-base-100">
        <div class="card-body gap-3 p-4 text-sm">
          <div class="flex flex-wrap gap-x-6 gap-y-1" data-testid="line-counts">
            <span>เส้นทาง: ใหม่ <b>{{ preview.counts.routes.new }}</b> · อัปเดต <b>{{ preview.counts.routes.update }}</b> · เหมือนเดิม {{ preview.counts.routes.same }}</span>
            <span>จุดแก้ไข: ใหม่ <b>{{ preview.counts.points.new }}</b> · มีแล้ว {{ preview.counts.points.skip }}</span>
          </div>
          <div><button type="button" class="btn btn-primary btn-sm" :disabled="busy !== null || !todo" data-testid="line-import-save" @click="save"><span v-if="busy === 'save'" class="loading loading-spinner loading-xs" />{{ todo ? 'บันทึกเข้าระบบ' : 'ไม่มีอะไรต้องบันทึก' }}</button></div>
        </div>
      </section>
      <details v-if="preview.warnings.length" class="card mb-4 border border-warning/40 bg-base-100 p-4" open>
        <summary class="cursor-pointer font-semibold text-warning">คำเตือน {{ preview.warnings.length }} ข้อ</summary>
        <ul class="mt-2 max-h-72 list-inside list-disc overflow-y-auto text-sm"><li v-for="(w, i) in preview.warnings" :key="i">{{ w.sheet }} แถว {{ w.line }} — {{ w.message }}</li></ul>
      </details>
      <div v-if="preview.points.length" class="card mb-4 max-h-96 overflow-auto border border-base-300 bg-base-100">
        <table class="table table-sm table-pin-rows">
          <thead><tr><th /><th>เส้นทาง</th><th>วันที่</th><th>Type Solution</th><th class="text-right">ระยะ (ม.)</th><th>รายละเอียด</th><th>บริษัท</th></tr></thead>
          <tbody><tr v-for="(p, i) in preview.points" :key="i">
            <td><span class="badge badge-sm whitespace-nowrap" :class="BADGE[p.action]">{{ LABEL[p.action] }}</span></td><td class="whitespace-nowrap">{{ p.phase }}-{{ p.no }}</td>
            <td class="whitespace-nowrap">{{ formatDateTime(p.surveyedAt) }}</td><td class="whitespace-nowrap">{{ p.solutionName }}</td><td class="text-right">{{ p.distanceM }}</td><td>{{ p.detail }}</td><td>{{ p.companyCode ?? '—' }}</td>
          </tr></tbody>
        </table>
      </div>
      <div v-if="changedRoutes.length" class="card max-h-96 overflow-auto border border-base-300 bg-base-100">
        <table class="table table-sm table-pin-rows">
          <thead><tr><th /><th>เส้นทาง</th><th>OLT</th><th>Uplink</th><th>จังหวัด</th><th>ช่องที่เปลี่ยน</th></tr></thead>
          <tbody><tr v-for="r in changedRoutes" :key="`${r.phase}-${r.no}`">
            <td><span class="badge badge-sm" :class="BADGE[r.action]">{{ LABEL[r.action] }}</span></td><td class="whitespace-nowrap">{{ r.phase }}-{{ r.no }}</td><td class="font-mono text-xs">{{ r.oltName }}</td>
            <td class="font-mono text-xs">{{ r.uplinkSite ?? '—' }}</td><td>{{ r.province ?? '—' }}</td><td class="text-xs">{{ r.changes.join(', ') || '—' }}</td>
          </tr></tbody>
        </table>
      </div>
    </template>
  </AppLayout>
</template>
