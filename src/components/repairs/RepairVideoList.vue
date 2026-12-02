<script setup lang="ts">
import { formatDay } from '@/lib/format'
import { formatBytes, formatClip, linkLabel, type RepairMedia } from '@/services/repairs.api'
import type { UploadItem } from './useRepairUploads'

/**
 * วิดีโอ 1 ช่วง (ก่อนทำ / ระหว่างทำ / หลังทำ) — ไฟล์เปิดดูใน Google Drive (ไม่ส่งผ่าน BE) ระบบลบเองเมื่อครบกำหนด
 * ลิงก์ที่ช่างวางเองเปิดตามลิงก์ ไม่หมดอายุ · แสดงผลอย่างเดียว อัปโหลด/วางลิงก์/ลบอยู่ที่หน้าแม่
 */
defineProps<{
  media: RepairMedia[]
  uploads?: UploadItem[]
  /** ลบรายการนี้ได้ไหม — ไม่ส่ง = อ่านอย่างเดียว */
  canRemove?: (m: RepairMedia) => boolean
  retentionDays: number
}>()
const emit = defineEmits<{ remove: [RepairMedia]; retry: [string]; cancel: [string] }>()

const pct = (u: UploadItem) => (u.total ? Math.round((u.sent / u.total) * 100) : 0)
</script>

<template>
  <ul class="flex flex-col gap-2">
    <li
      v-for="m in media" :key="m.id"
      class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-box border border-base-300 px-3 py-2 text-sm"
    >
      <template v-if="m.linkUrl">
        <span class="badge badge-info badge-sm whitespace-nowrap">ลิงก์</span>
        <span class="min-w-0 flex-1 truncate" :title="m.linkUrl">{{ linkLabel(m) }}</span>
        <a :href="m.linkUrl" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-xs">เปิดลิงก์</a>
      </template>
      <template v-else>
        <span class="min-w-0 flex-1 truncate" :title="m.fileName ?? undefined">{{ m.fileName ?? 'วิดีโอ' }}</span>
        <span class="text-xs opacity-60">
          <template v-if="m.sizeBytes">{{ formatBytes(m.sizeBytes) }}</template><template v-if="m.durationSec"> · {{ formatClip(m.durationSec) }}</template>
        </span>
        <template v-if="m.status === 'ready'">
          <span v-if="m.expiresAt" class="text-xs opacity-60">ลบอัตโนมัติ {{ formatDay(m.expiresAt) }}</span>
          <a v-if="m.viewUrl" :href="m.viewUrl" target="_blank" rel="noopener" class="btn btn-primary btn-xs">เปิดใน Google Drive</a>
        </template>
        <span v-else-if="m.status === 'expired'" class="badge badge-ghost badge-sm whitespace-nowrap">
          วิดีโอถูกลบตามกำหนด ({{ retentionDays }} วัน)
        </span>
        <span v-else class="badge badge-warning badge-sm whitespace-nowrap">อัปโหลดค้าง</span>
      </template>
      <button v-if="canRemove?.(m) && m.status !== 'expired'" type="button" class="btn btn-ghost btn-xs text-error" @click="emit('remove', m)">ลบ</button>
    </li>

    <li
      v-for="u in uploads" :key="u.key"
      class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-box border border-base-300 bg-base-200/50 px-3 py-2 text-sm"
    >
      <span class="min-w-0 flex-1 truncate">{{ u.name }}</span>
      <template v-if="u.phase === 'error'">
        <span class="text-xs text-error">{{ u.error }}</span>
        <button type="button" class="btn btn-ghost btn-xs" @click="emit('retry', u.key)">ลองใหม่</button>
        <button type="button" class="btn btn-ghost btn-xs" @click="emit('cancel', u.key)">ทิ้ง</button>
      </template>
      <template v-else>
        <progress class="progress progress-primary w-32" :value="pct(u)" max="100" />
        <span class="w-24 text-xs opacity-70">
          {{ u.phase === 'verify' ? 'ตรวจไฟล์…' : `${pct(u)}% · ${formatBytes(u.total)}` }}
        </span>
        <button v-if="u.phase === 'upload'" type="button" class="btn btn-ghost btn-xs" @click="emit('cancel', u.key)">ยกเลิก</button>
      </template>
    </li>
  </ul>
</template>
