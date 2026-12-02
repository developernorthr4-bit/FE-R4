<script setup lang="ts">
import { mediaUrl, type RepairMedia } from '@/services/repairs.api'
import type { UploadItem } from './useRepairUploads'

/**
 * รูป Before หรือ After ของบันทึกงาน — รูปที่ขึ้นแล้ว + รูปที่กำลังอัปโหลด (ฝั่งนี้) + แถวค้างจากรอบก่อน
 * แสดงผลอย่างเดียว · อัปโหลด/ลบอยู่ที่หน้าแม่ (รูปที่ขึ้นแล้วลบจาก lightbox)
 */
defineProps<{
  media: RepairMedia[]
  uploads?: UploadItem[]
  /** ลบแถวค้างนี้ได้ไหม — ไม่ส่ง = อ่านอย่างเดียว */
  canRemove?: (m: RepairMedia) => boolean
}>()
const emit = defineEmits<{ open: [RepairMedia]; remove: [RepairMedia]; retry: [string]; cancel: [string] }>()

const pct = (u: UploadItem) => (u.total ? Math.round((u.sent / u.total) * 100) : 0)
</script>

<template>
  <div class="grid grid-cols-3 gap-2 sm:grid-cols-4">
    <template v-for="m in media" :key="m.id">
      <button
        v-if="m.status === 'ready'" type="button"
        class="group relative aspect-square overflow-hidden rounded-box bg-base-200"
        :title="m.fileName ?? undefined" @click="emit('open', m)"
      >
        <img v-if="m.src" :src="mediaUrl(m.src)!" class="size-full object-cover transition group-hover:scale-105" loading="lazy" alt="">
      </button>
      <!-- แถวค้าง: เคยขอช่องแล้วไม่ได้อัปจนจบ (ปิดแท็บ/เน็ตหลุด) -->
      <div v-else class="relative flex aspect-square flex-col items-center justify-center gap-1 rounded-box border border-dashed border-warning p-1 text-center text-xs">
        <span class="text-warning">อัปโหลดค้าง</span>
        <span class="line-clamp-2 break-all opacity-60">{{ m.fileName ?? '' }}</span>
        <button v-if="canRemove?.(m)" type="button" class="btn btn-ghost btn-xs text-error" @click="emit('remove', m)">ลบ</button>
      </div>
    </template>

    <div
      v-for="u in uploads" :key="u.key"
      class="relative flex aspect-square flex-col items-center justify-center gap-1 rounded-box bg-base-200 p-1 text-center text-xs"
    >
      <template v-if="u.phase === 'error'">
        <span class="line-clamp-3 text-error">{{ u.error }}</span>
        <div class="flex gap-1">
          <button type="button" class="btn btn-ghost btn-xs" @click="emit('retry', u.key)">ลองใหม่</button>
          <button type="button" class="btn btn-ghost btn-xs" @click="emit('cancel', u.key)">ทิ้ง</button>
        </div>
      </template>
      <template v-else>
        <div class="radial-progress text-primary" :style="{ '--value': pct(u), '--size': '2.75rem', '--thickness': '4px' }" role="progressbar" :aria-valuenow="pct(u)">
          <span class="text-[0.65rem]">{{ u.phase === 'prepare' ? '…' : `${pct(u)}%` }}</span>
        </div>
        <span class="opacity-60">{{ u.phase === 'prepare' ? 'ย่อรูป' : u.phase === 'verify' ? 'ตรวจไฟล์' : 'อัปโหลด' }}</span>
      </template>
    </div>
  </div>
</template>
