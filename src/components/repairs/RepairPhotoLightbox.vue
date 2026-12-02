<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { formatDateTime } from '@/lib/format'
import { formatBytes, MEDIA_KIND_LABEL, mediaUrl, type RepairMedia } from '@/services/repairs.api'

/**
 * ดูรูปใหญ่ — เลื่อนรูปก่อน/ถัดไปในชุดเดียวกันได้ (ปุ่มหรือลูกศรซ้าย/ขวา) · Esc หรือกดพื้นหลังเพื่อปิด
 * การลบจริงอยู่ที่หน้าแม่ (@delete)
 */
const props = defineProps<{ list: RepairMedia[]; index: number; canDelete?: boolean }>()
const emit = defineEmits<{ close: []; go: [number]; delete: [RepairMedia] }>()

const photo = computed(() => props.list[props.index] ?? null)
const hasPrev = computed(() => props.index > 0)
const hasNext = computed(() => props.index < props.list.length - 1)

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
  else if (e.key === 'ArrowLeft' && hasPrev.value) emit('go', props.index - 1)
  else if (e.key === 'ArrowRight' && hasNext.value) emit('go', props.index + 1)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="photo" class="modal modal-open" @click.self="emit('close')">
    <div class="modal-box max-w-5xl p-2">
      <div class="relative">
        <img v-if="photo.src" :src="mediaUrl(photo.src)!" class="max-h-[78vh] w-full rounded object-contain" alt="">
        <button
          v-if="hasPrev" type="button" class="btn btn-circle btn-sm absolute left-2 top-1/2 -translate-y-1/2 opacity-80"
          aria-label="รูปก่อนหน้า" @click="emit('go', index - 1)"
        >
          ‹
        </button>
        <button
          v-if="hasNext" type="button" class="btn btn-circle btn-sm absolute right-2 top-1/2 -translate-y-1/2 opacity-80"
          aria-label="รูปถัดไป" @click="emit('go', index + 1)"
        >
          ›
        </button>
      </div>
      <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-xs opacity-70">
        <span class="font-medium">{{ MEDIA_KIND_LABEL[photo.kind] }} · {{ index + 1 }}/{{ list.length }}</span>
        <span v-if="photo.takenAt">ถ่าย {{ formatDateTime(photo.takenAt) }}</span>
        <span v-if="photo.sizeBytes">{{ formatBytes(photo.sizeBytes) }}<template v-if="photo.width"> · {{ photo.width }}×{{ photo.height }}</template></span>
        <a
          v-if="photo.takenLat !== null && photo.takenLng !== null"
          :href="`https://www.google.com/maps?q=${photo.takenLat},${photo.takenLng}`" target="_blank" rel="noopener" class="link"
        >ตำแหน่งที่ถ่าย</a>
        <span class="ml-auto flex gap-1">
          <button v-if="canDelete" type="button" class="btn btn-ghost btn-xs text-error" @click="emit('delete', photo)">ลบรูป</button>
          <button type="button" class="btn btn-ghost btn-xs" @click="emit('close')">ปิด</button>
        </span>
      </div>
    </div>
  </div>
</template>
