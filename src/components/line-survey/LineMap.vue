<script setup lang="ts">
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { LINE_STATUS_COLOR, LINE_STATUS_LABEL, LINE_STATUSES, pointCode, type LineMapPoint } from '@/services/line-survey.api'

/**
 * แผนที่จุดแก้ไขแนวสาย — ดูหลายจุด (กด = เปิดจุด) หรือโหมดปักหมุด (pick) สำหรับฟอร์ม
 * ⚠️ ห้ามผูก :class กับ div ที่เป็น container ของ Leaflet (Vue เขียนทับ leaflet-container)
 */
const props = defineProps<{
  points?: LineMapPoint[]
  /** โหมดปักหมุด — แตะแผนที่แล้วส่งพิกัดออก */
  pick?: boolean
  pin?: { lat: number; lng: number } | null
}>()
const emit = defineEmits<{ open: [string]; pick: [{ lat: number; lng: number }] }>()

const el = ref<HTMLDivElement | null>(null)
let map: L.Map | null = null
let renderer: L.Canvas | null = null
let layer: L.LayerGroup | null = null
let ro: ResizeObserver | null = null

/** ข้อความในหมุดเป็น DOM ไม่ใช่ HTML — ชื่อ Type Solution มาจากไฟล์ที่คนอื่นพิมพ์ */
function tip(p: LineMapPoint): HTMLElement {
  const d = document.createElement('div')
  d.textContent = `${pointCode(p)} · ${p.solutionName} ${p.distanceM.toLocaleString()} ม. · ${LINE_STATUS_LABEL[p.status]}`
  return d
}

function draw(fit: boolean) {
  if (!map || !layer || !renderer) return
  layer.clearLayers()
  const at: L.LatLngTuple[] = []
  for (const p of props.points ?? []) {
    at.push([p.lat, p.lng])
    L.circleMarker([p.lat, p.lng], { radius: 8, color: '#ffffff', weight: 2, fillColor: LINE_STATUS_COLOR[p.status], fillOpacity: 1, renderer })
      .bindTooltip(tip(p)).on('click', () => emit('open', p.id)).addTo(layer)
  }
  if (props.pin) {
    at.push([props.pin.lat, props.pin.lng])
    L.circleMarker([props.pin.lat, props.pin.lng], { radius: 10, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, renderer, interactive: false }).addTo(layer)
  }
  if (fit && at.length) map.fitBounds(L.latLngBounds(at), { padding: [30, 30], maxZoom: 16, animate: false })
}

onMounted(() => {
  if (!el.value) return
  map = L.map(el.value, { preferCanvas: true, minZoom: 5, maxZoom: 19, zoomAnimationThreshold: 2 }).setView([18.8, 99.3], 7)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map)
  renderer = L.canvas({ padding: 0.3 })
  layer = L.layerGroup().addTo(map)
  map.on('click', (e) => {
    if (props.pick) emit('pick', { lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) })
  })
  ro = new ResizeObserver(() => map?.invalidateSize())
  ro.observe(el.value)
  draw(true)
})
onBeforeUnmount(() => { ro?.disconnect(); map?.remove(); map = null })

watch(() => props.points, () => draw(true))
// ปักหมุดเองไม่ต้องขยับแผนที่ — ขยับเฉพาะเมื่อหมุดอยู่นอกจอ (GPS / พิมพ์พิกัด)
watch(() => props.pin, (p) => draw(!!p && !!map && !map.getBounds().contains([p.lat, p.lng])))
</script>

<template>
  <div class="relative isolate overflow-hidden rounded-box border border-base-300">
    <div ref="el" class="h-80 w-full sm:h-96" />
    <div v-if="points" class="pointer-events-none absolute bottom-2 left-2 z-[500] flex flex-wrap gap-x-3 gap-y-1 rounded bg-base-100/90 px-2 py-1 text-xs">
      <span v-for="s in LINE_STATUSES" :key="s" class="flex items-center gap-1">
        <span class="size-2.5 rounded-full" :style="{ background: LINE_STATUS_COLOR[s] }" />{{ LINE_STATUS_LABEL[s] }}
      </span>
    </div>
  </div>
</template>
