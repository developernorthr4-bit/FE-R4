<script setup lang="ts">
import { reactive, ref } from 'vue'
import { errorMessage } from '@/lib/api'
import { saveLineRoute, type LineRoute, type LineRouteInput } from '@/services/line-survey.api'

/** เพิ่ม/แก้เส้นทาง (Admin ขึ้นไป) — ช่องตรงกับคอลัมน์ของชีต "P1  OLT to Uplink" */
const props = defineProps<{ route: LineRoute | null; phase?: string }>()
const emit = defineEmits<{ close: []; saved: [LineRoute] }>()

type TextKey = { [K in keyof LineRouteInput]: LineRouteInput[K] extends string | null ? K : never }[keyof LineRouteInput]
type NumKey = 'fileJointN' | 'fileJointM' | 'fileLiftN' | 'fileLiftM' | 'fileStrandN' | 'fileStrandM'
const TEXTS: [TextKey, string][] = [
  ['oltName', 'OLT Name *'], ['oltState', 'OLT State'], ['province', 'จังหวัด (อังกฤษ)'], ['district', 'อำเภอ (อังกฤษ)'], ['subdistrict', 'ตำบล (อังกฤษ)'],
  ['uplinkSite', 'Site Uplink'], ['nodeType', 'NodeType'], ['oltSite', 'OLT Site'], ['solution', 'Solution'], ['survey', 'Survey (Yes / No)'],
  ['team', 'Team'], ['planWk', 'Plan WK'], ['actualWk', 'Actual WK'], ['routeStatus', 'Route Status'], ['nnid', 'NNID'],
]
const NUMS: [NumKey, string][] = [
  ['fileJointN', 'เก็บหัวต่อ (จุด)'], ['fileJointM', 'ระยะเก็บหัวต่อ (ม.)'], ['fileLiftN', 'ยกแนวสาย (จุด)'],
  ['fileLiftM', 'ระยะยกแนวสาย (ม.)'], ['fileStrandN', 'คร่อมสาย TX2000 (จุด)'], ['fileStrandM', 'ระยะคร่อม TX2000 (ม.)'],
]
const r = props.route
const form = reactive<Record<string, string | number>>({
  phase: r?.phase ?? props.phase ?? 'P1', no: r?.no ?? '', remarks: r?.remarks ?? '',
  ...Object.fromEntries(TEXTS.map(([k]) => [k, r?.[k] ?? ''])),
  ...Object.fromEntries(NUMS.map(([k]) => [k, r?.[k] ?? 0])),
})
const busy = ref(false)
const error = ref<string | null>(null)

async function save() {
  busy.value = true
  error.value = null
  try {
    emit('saved', await saveLineRoute(r?.id ?? null, { ...form } as unknown as LineRouteInput))
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกเส้นทางไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="modal modal-open" role="dialog" aria-modal="true" aria-label="ข้อมูลเส้นทาง">
    <form class="modal-box max-w-4xl" @submit.prevent="save">
      <h3 class="mb-3 text-lg font-semibold">{{ r ? `แก้เส้นทาง ${r.phase}-${r.no}` : 'เพิ่มเส้นทาง' }}</h3>
      <div class="grid gap-3 sm:grid-cols-3">
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">เฟส *</span><input v-model="form.phase" class="input input-sm input-bordered w-full" required></label>
        <label class="flex flex-col gap-1"><span class="text-xs opacity-70">No. (Section OLT No.) *</span><input v-model="form.no" type="number" min="1" class="input input-sm input-bordered w-full" required></label>
        <label v-for="[k, label] in TEXTS" :key="k" class="flex flex-col gap-1">
          <span class="text-xs opacity-70">{{ label }}</span><input v-model="form[k]" class="input input-sm input-bordered w-full" :required="k === 'oltName'">
        </label>
      </div>
      <p class="mb-2 mt-4 text-xs opacity-70">ยอดตั้งต้น — ใช้เฉพาะแบบที่ยังไม่มีจุดในระบบ มีจุดแล้วระบบนับให้เอง</p>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label v-for="[k, label] in NUMS" :key="k" class="flex flex-col gap-1">
          <span class="text-xs opacity-70">{{ label }}</span><input v-model="form[k]" type="number" min="0" class="input input-sm input-bordered w-full" required>
        </label>
      </div>
      <label class="mt-3 flex flex-col gap-1"><span class="text-xs opacity-70">Remarks</span><textarea v-model="form.remarks" rows="2" class="textarea textarea-bordered w-full" /></label>
      <p v-if="error" role="alert" class="mt-3 text-sm text-error">{{ error }}</p>
      <div class="modal-action">
        <button type="button" class="btn btn-ghost btn-sm" @click="emit('close')">ยกเลิก</button>
        <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">บันทึก</button>
      </div>
    </form>
  </div>
</template>
