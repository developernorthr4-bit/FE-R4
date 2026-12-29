<script setup lang="ts">
import { LINE_STATUS_BADGE, LINE_STATUS_LABEL, pointCode, sheetDate, sheetStamp, type LinePoint } from '@/services/line-survey.api'

/**
 * ตารางจุดแก้ไข หน้าตาเดียวกับชีต "Tracking sheet P1" (ผู้ใช้ขอ 2026-12-29) — 20 คอลัมน์ ชื่อ ลำดับ สีหัวตรงกับไฟล์
 * ดูอย่างเดียว · คอลัมน์ "จุด" ซ้ายสุดมีเฉพาะบนเว็บ (กดเปิดจุด)
 * สีหัวเป็นสีของไฟล์ ไม่ตามธีม ตัวอักษรจึงต้องกำหนดเองด้วย (โหมดมืด)
 */
defineProps<{ points: LinePoint[] }>()

const Y = '#ffff00', O = '#ff9900', RED = '#ff0000', BLUE = '#0000ff'
const HEADS: { t: string; bg: string; fg?: string; w?: string }[] = [
  { t: 'วันที่', bg: Y }, { t: 'ชื่อ', bg: Y }, { t: 'Section OLT No.', bg: Y }, { t: 'Type Solution', bg: Y }, { t: 'ระยะ (m.)', bg: Y },
  { t: 'รายละเอียด', bg: Y, w: '16rem' },
  { t: 'Link รูป 1', bg: Y, fg: RED }, { t: 'Link รูป 2', bg: Y, fg: BLUE }, { t: 'Link รูป 3', bg: Y, fg: RED }, { t: 'Link รูป 4', bg: Y, fg: BLUE }, { t: 'Link รูป 5', bg: Y, fg: RED },
  { t: 'Plan แก้', bg: O }, { t: 'Actual', bg: O }, { t: 'Link แก้เสร็จ', bg: '#ffffff' }, { t: 'Remarks', bg: '#fce5cd', w: '12rem' },
  { t: 'Province', bg: Y }, { t: 'Lat', bg: Y }, { t: 'Long', bg: Y }, { t: 'NNID', bg: '#00ff00' }, { t: 'Status', bg: '#00ffff' },
]
</script>

<template>
  <div class="sheet isolate max-h-[70vh] overflow-auto rounded-box border border-base-300 bg-base-100">
    <table class="w-max min-w-full border-separate border-spacing-0 text-sm" data-testid="line-sheet">
      <thead>
        <tr>
          <th class="sticky left-0 top-0 z-20 bg-base-200">จุด</th>
          <th v-for="h in HEADS" :key="h.t" class="sticky top-0 z-10 whitespace-nowrap" :style="{ background: h.bg, color: h.fg ?? '#000000', minWidth: h.w }">{{ h.t }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in points" :key="p.id">
          <td class="sticky left-0 z-[5] whitespace-nowrap bg-base-100"><RouterLink :to="`/line-survey/points/${p.id}`" class="link link-primary font-medium">{{ pointCode(p) }}</RouterLink></td>
          <td class="whitespace-nowrap text-right">{{ sheetStamp(p.surveyedAt) }}</td>
          <td class="whitespace-nowrap text-center">{{ p.reporterName ?? p.companyCode }}</td>
          <td class="text-center" :title="`${p.oltName} → ${p.uplinkSite ?? '—'}`">{{ p.no }}</td>
          <td class="whitespace-nowrap text-center">{{ p.solutionName }}</td>
          <td class="text-center">{{ p.distanceM }}</td>
          <td class="max-w-80 whitespace-pre-line break-words">{{ p.detail }}</td>
          <td v-for="i in 5" :key="i" class="whitespace-nowrap text-center">
            <a v-if="(p.photos ?? p.photoUrls)[i - 1]" :href="(p.photos ?? p.photoUrls)[i - 1]" target="_blank" rel="noopener noreferrer" class="link link-primary">เปิดรูป</a>
          </td>
          <td class="whitespace-nowrap text-center">{{ sheetDate(p.planDate) }}</td>
          <td class="whitespace-nowrap text-center">{{ sheetDate(p.actualDate) }}</td>
          <td class="whitespace-nowrap text-center"><a v-if="p.doneLink" :href="p.doneLink" target="_blank" rel="noopener noreferrer" class="link link-primary">เปิดลิงก์</a></td>
          <td class="max-w-80 whitespace-pre-line break-words">{{ p.remarks }}</td>
          <td class="whitespace-nowrap">{{ p.province }}</td>
          <td class="text-right">{{ p.lat }}</td>
          <td class="text-right">{{ p.lng }}</td>
          <td class="whitespace-nowrap">{{ p.nnid }}</td>
          <td class="text-center"><span class="badge badge-sm whitespace-nowrap" :class="LINE_STATUS_BADGE[p.status]">{{ LINE_STATUS_LABEL[p.status] }}</span></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
/* เส้นตารางแบบ Excel — border-separate เพราะ border-collapse ทำให้เส้นของช่อง sticky หายตอนเลื่อน */
.sheet th,
.sheet td {
  border-right: 1px solid var(--color-base-300);
  border-bottom: 1px solid var(--color-base-300);
  padding: 0.375rem 0.625rem;
}
.sheet th { text-align: center; font-weight: 700; }
</style>
