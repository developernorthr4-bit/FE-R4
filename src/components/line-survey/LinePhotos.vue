<script setup lang="ts">
import { computed, ref } from 'vue'
import { lineMediaUrl, type LineMedia } from '@/services/line-survey.api'
import type { LineUpload } from './useLineUploads'

/** รูปชุดหนึ่งของจุด (ก่อนแก้ / หลังแก้) — รูปในระบบ + ลิงก์ Drive เดิมจากไฟล์ + ที่กำลังอัปโหลด */
const props = defineProps<{
  title: string
  hint: string
  media: LineMedia[]
  /** ลิงก์เดิมจากไฟล์ Excel */
  links?: string[]
  /** แก้/ลบลิงก์ได้ */
  canUnlink?: boolean
  uploads: LineUpload[]
  /** จุดยังไม่ได้บันทึก — รูปรอขึ้นหลังกดบันทึก */
  waiting?: boolean
  max: number
  canAdd: boolean
  canRemove: (m: LineMedia) => boolean
}>()
const emit = defineEmits<{ add: [File[]]; remove: [LineMedia]; unlink: [string]; retry: [string]; cancel: [string] }>()

/** แถวที่กำลังอัปอยู่ในหน้านี้แสดงเป็นความคืบหน้าแล้ว ไม่ต้องแสดงซ้ำ */
const shown = computed(() => props.media.filter((m) => !props.uploads.some((u) => u.key === m.id)))
const used = computed(() => shown.value.length + (props.links?.length ?? 0) + props.uploads.length)
const room = computed(() => Math.max(0, props.max - used.value))
const note = ref<string | null>(null)

function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  note.value = files.length > room.value ? `ใส่ได้อีก ${room.value} รูป — ไม่ได้เพิ่ม ${files.length - room.value} รูป` : null
  if (files.length && room.value) emit('add', files.slice(0, room.value))
}
</script>

<template>
  <section class="card border border-base-300 bg-base-100">
    <div class="card-body gap-3 p-4">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="font-semibold">{{ title }}</h2>
        <span class="text-sm opacity-60">{{ used }}/{{ max }}</span>
        <label v-if="canAdd" class="btn btn-sm ml-auto" :class="{ 'btn-disabled': !room }">
          เพิ่มรูป
          <input type="file" accept="image/*" multiple class="hidden" :disabled="!room" @change="onFiles">
        </label>
      </div>
      <p class="text-xs opacity-60">{{ hint }}</p>
      <p v-if="note" class="text-xs text-warning">{{ note }}</p>

      <div v-if="used" class="grid grid-cols-3 gap-2 sm:grid-cols-5">
        <div v-for="(u, i) in links" :key="u" class="relative aspect-square">
          <a :href="u" target="_blank" rel="noopener noreferrer" class="flex size-full flex-col items-center justify-center gap-1 rounded-box border border-base-300 p-2 text-center text-xs hover:bg-base-200">
            <span class="font-medium">ลิงก์รูป {{ i + 1 }}</span><span class="opacity-60">เปิดใน Google</span>
          </a>
          <button v-if="canUnlink" type="button" class="btn btn-circle btn-xs absolute right-1 top-1" aria-label="ลบลิงก์" @click="emit('unlink', u)">✕</button>
        </div>
        <div v-for="m in shown" :key="m.id" class="relative aspect-square overflow-hidden rounded-box bg-base-200">
          <a v-if="m.src" :href="m.viewUrl ?? lineMediaUrl(m.src)" target="_blank" rel="noopener noreferrer">
            <img :src="lineMediaUrl(m.src)" :alt="m.fileName ?? title" class="size-full object-cover" loading="lazy">
          </a>
          <div v-else class="flex size-full items-center justify-center p-1 text-center text-xs text-warning">อัปโหลดค้าง — ลบแล้วเพิ่มใหม่</div>
          <button v-if="canRemove(m)" type="button" class="btn btn-circle btn-xs absolute right-1 top-1" aria-label="ลบรูป" @click="emit('remove', m)">✕</button>
        </div>
        <div v-for="u in uploads" :key="u.key" class="relative aspect-square overflow-hidden rounded-box bg-base-200">
          <img :src="u.preview" :alt="u.name" class="size-full object-cover" :class="{ 'opacity-40': !waiting || u.phase === 'error' }">
          <div v-if="!waiting || u.phase !== 'upload'" class="absolute inset-0 flex flex-col items-center justify-center gap-1 p-1 text-center text-xs">
          <template v-if="u.phase === 'error'">
            <span class="line-clamp-3 text-error">{{ u.error }}</span>
            <button v-if="!waiting" type="button" class="btn btn-xs" @click="emit('retry', u.key)">ลองใหม่</button>
          </template>
          <template v-else>
            <span class="loading loading-spinner loading-sm" />
            <span>{{ u.phase === 'prepare' ? 'ย่อรูป' : `${u.pct}%` }}</span>
          </template>
          </div>
          <button type="button" class="btn btn-circle btn-xs absolute right-1 top-1" aria-label="เอารูปออก" @click="emit('cancel', u.key)">✕</button>
        </div>
      </div>
      <p v-else class="text-sm opacity-60">ยังไม่มีรูป</p>
      <slot />
    </div>
  </section>
</template>
