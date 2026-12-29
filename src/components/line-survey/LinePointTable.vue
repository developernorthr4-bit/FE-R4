<script setup lang="ts">
import { formatDate, formatDateTime } from '@/lib/format'
import { LINE_STATUS_BADGE, LINE_STATUS_LABEL, pointCode, type LinePoint } from '@/services/line-survey.api'

/** ตารางจุดแก้ไข — ใช้ทั้งหน้ารวมและหน้าเส้นทาง */
defineProps<{ points: LinePoint[]; hideRoute?: boolean }>()
</script>

<template>
  <div class="card overflow-x-auto border border-base-300 bg-base-100">
    <table class="table table-sm">
      <thead>
        <tr>
          <th>จุด</th><th v-if="!hideRoute">OLT → Uplink</th><th>Type Solution</th><th class="text-right">ระยะ (ม.)</th><th class="min-w-48">รายละเอียด</th>
          <th>สำรวจเมื่อ</th><th>ชื่อ</th><th class="text-right">รูป</th><th>Plan แก้</th><th>Actual</th><th>สถานะ</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in points" :key="p.id" class="hover">
          <td class="whitespace-nowrap"><RouterLink :to="`/line-survey/points/${p.id}`" class="link link-primary font-medium">{{ pointCode(p) }}</RouterLink></td>
          <td v-if="!hideRoute" class="whitespace-nowrap font-mono text-xs">{{ p.oltName }} → {{ p.uplinkSite ?? '—' }}</td>
          <td class="whitespace-nowrap">{{ p.solutionName }}</td>
          <td class="text-right">{{ p.distanceM.toLocaleString() }}</td>
          <td><span class="line-clamp-2" :title="p.detail ?? ''">{{ p.detail ?? '—' }}</span></td>
          <td class="whitespace-nowrap text-xs">{{ formatDateTime(p.surveyedAt) }}</td>
          <td class="whitespace-nowrap">{{ p.reporterName ?? p.createdByName ?? '—' }}</td>
          <td class="whitespace-nowrap text-right" title="ก่อนแก้ / หลังแก้">{{ p.before }} / {{ p.after || (p.doneLink ? 'ลิงก์' : 0) }}</td>
          <td class="whitespace-nowrap">{{ p.planDate ? formatDate(p.planDate) : '—' }}</td>
          <td class="whitespace-nowrap">{{ p.actualDate ? formatDate(p.actualDate) : '—' }}</td>
          <td><span class="badge badge-sm whitespace-nowrap" :class="LINE_STATUS_BADGE[p.status]">{{ LINE_STATUS_LABEL[p.status] }}</span></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
