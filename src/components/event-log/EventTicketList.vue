<script setup lang="ts">
import type { EventTicketLine } from '@/services/event-log.api'
import { fmtDowntime } from '@/services/tickets.api'

/** ตาราง Ticket SA1/SA2 รายใบบน Dashboard สัปดาห์ — เลข Ticket เปิดหน้ารายละเอียดในแท็บใหม่ */
defineProps<{ rows: EventTicketLine[]; codeOf: ReadonlyMap<number, string>; emptyText: string }>()

function openedText(iso: string): string {
  return new Date(iso).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}
</script>

<template>
  <p v-if="!rows.length" class="py-3 text-center text-sm opacity-60">{{ emptyText }}</p>
  <div v-else class="overflow-x-auto">
    <table class="table table-sm">
      <thead>
        <tr>
          <th>เปิด</th>
          <th>จังหวัด</th>
          <th>ระดับ</th>
          <th>Ticket</th>
          <th class="min-w-64">หัวเรื่อง</th>
          <th>กู้คืนใน</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.ticketNo">
          <td class="whitespace-nowrap tabular-nums">{{ openedText(r.openedAt) }}</td>
          <td class="whitespace-nowrap font-medium">{{ codeOf.get(r.provinceId) ?? '—' }}</td>
          <td>
            <span class="badge badge-sm whitespace-nowrap" :class="r.severity === 'SA1' ? 'badge-error' : 'badge-warning'">{{ r.severity }}</span>
          </td>
          <td class="whitespace-nowrap">
            <RouterLink :to="`/tickets/${r.ticketNo}`" target="_blank" class="link link-primary font-mono text-xs">{{ r.ticketNo }}</RouterLink>
          </td>
          <td class="break-words">{{ r.subject ?? '—' }}</td>
          <td class="whitespace-nowrap tabular-nums">
            <template v-if="r.restoreMin !== null">{{ fmtDowntime(r.restoreMin) }}</template>
            <span v-else class="text-base-content/70" title="ยังไม่กู้คืน หรือเวลากู้คืนในไฟล์ไม่ถูกต้อง">ไม่ทราบ</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
