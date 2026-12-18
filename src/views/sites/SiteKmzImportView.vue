<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { saveBlob } from '@/lib/download'
import { todayLocal } from '@/lib/format'
import {
  guessKind, KMZ_KIND_LABEL, KMZ_KIND_SHORT, KMZ_KINDS, mergeKmz, readKmzFile,
  type KmzFileEntry, type KmzRow,
} from '@/lib/kmz'
import { SITE_STATUS_LABEL, type SiteStatus } from '@/lib/sites'
import {
  finishKmzImport, previewKmzRows, sendKmzRows, startKmzImport,
  type KmzApplyResult, type KmzChange, type KmzField, type KmzMode, type KmzOptions, type KmzPlan,
} from '@/services/sites.api'
import { useFlashStore } from '@/stores/flash'

/**
 * อัปเดตสถานีจากไฟล์ KMZ ของค่าย (admin+) — ผู้ใช้ขอ 2026-12-18
 *
 * ขั้นตอน: เลือกไฟล์ (หลายไฟล์ได้) → ตรวจก่อนอัปเดต (BE เทียบกับฐาน ไม่เขียน) → เลือกว่าจะอัปเดตช่องไหน
 * แบบไหน → อัปเดต (ส่งทีละ 1,000 แถว BE คำนวณใหม่จากฐาน ณ ตอนนั้นทุกก้อน)
 *
 * เบราว์เซอร์แตก zip + อ่าน KML เอง (lib/kmz.ts) เหตุผลเดียวกับนำเข้าเกรด — Render free ไม่ต้องแบกไฟล์
 * กติกาทั้งหมดอยู่ที่ BE src/import/site-kmz.ts
 */

/** ต้องตรงกับ KMZ_IMPORT_CHUNK ของ BE (พรีวิวยังไม่มี batch ให้ถามขนาดก้อน) */
const CHUNK = 1000
/** แถวที่โชว์ต่อแท็บ — ที่เหลือดูในไฟล์ส่งออก */
const SHOW = 200

const flash = useFlashStore()

type FileItem = KmzFileEntry & { size: number }
const files = ref<FileItem[]>([])
const reading = ref(false)
const error = ref<string | null>(null)

const plan = ref<KmzPlan | null>(null)
const previewing = ref(false)
const progress = ref({ sent: 0, total: 0 })

const options = reactive<KmzOptions>({ coords: 'fill', name: 'fill', operator: 'fill', status: true, create: true })

const applying = ref(false)
const confirmOpen = ref(false)
const result = ref<KmzApplyResult | null>(null)

type Tab = KmzField | 'create' | 'other'
const tab = ref<Tab>('coords')

const FIELD_LABEL: Record<KmzField, string> = { coords: 'พิกัด', name: 'ชื่อสถานี', operator: 'ค่าย', status: 'สถานะ' }
const MODE_LABEL: Record<KmzMode, string> = { skip: 'ไม่อัปเดต', fill: 'เติมเฉพาะที่ว่าง', overwrite: 'ทับเมื่อต่างจากไฟล์' }
const MODES: KmzMode[] = ['skip', 'fill', 'overwrite']

const merged = computed(() => mergeKmz(files.value))
const allKinded = computed(() => files.value.length > 0 && files.value.every((f) => f.kind))
const pinCount = computed(() => files.value.reduce((n, f) => n + f.rows.length, 0))
/**
 * มีไฟล์ cancel แต่ไม่มีไฟล์ ONAIR ในชุดเดียวกัน — กติกา "ONAIR ชนะ cancel" ยุบซ้ำได้เฉพาะไฟล์ที่เลือกพร้อมกัน
 * รหัสที่ DTAC ปิดแล้วแต่ TRUE ใช้รหัสเดิมต่อ (เจอ 14 รหัสในไฟล์ 11122026) จะถูกตั้งเป็นยกเลิกใช้งาน
 */
const cancelWithoutOnair = computed(() =>
  files.value.some((f) => f.kind === 'cancel') && !files.value.some((f) => f.kind === 'onair'))
const busy = computed(() => reading.value || previewing.value || applying.value)

// เปลี่ยนไฟล์หรือชนิดไฟล์ = ผลพรีวิวเดิมใช้ไม่ได้แล้ว
watch(files, () => { plan.value = null; result.value = null }, { deep: true })

async function onFiles(ev: Event) {
  const input = ev.target as HTMLInputElement
  const picked = Array.from(input.files ?? [])
  input.value = ''
  if (!picked.length) return
  reading.value = true
  error.value = null
  const failed: string[] = []
  try {
    for (const f of picked) {
      try {
        const rows = await readKmzFile(f)
        if (!rows.length) { failed.push(`${f.name} (ไม่มีหมุด)`); continue }
        const item: FileItem = { name: f.name, kind: guessKind(f.name), rows, size: f.size }
        const at = files.value.findIndex((x) => x.name === f.name)
        if (at >= 0) files.value.splice(at, 1, item)
        else files.value.push(item)
      } catch (err) {
        failed.push(`${f.name} (${errorMessage(err, 'อ่านไม่ได้')})`)
      }
    }
    if (failed.length) error.value = `อ่านไม่ได้: ${failed.join(' · ')}`
  } finally {
    reading.value = false
  }
}

function removeFile(i: number) {
  files.value.splice(i, 1)
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

async function runPreview() {
  if (!allKinded.value || busy.value) return
  const rows = merged.value.rows
  previewing.value = true
  error.value = null
  result.value = null
  plan.value = null
  progress.value = { sent: 0, total: rows.length }
  const agg: KmzPlan = { total: 0, matched: 0, changes: [], creates: [], notCreated: [], deleted: [], skipped: [] }
  try {
    for (const part of chunks(rows, CHUNK)) {
      const p = await previewKmzRows(part)
      agg.total += p.total
      agg.matched += p.matched
      agg.changes.push(...p.changes)
      agg.creates.push(...p.creates)
      agg.notCreated.push(...p.notCreated)
      agg.deleted.push(...p.deleted)
      agg.skipped.push(...p.skipped)
      progress.value.sent += part.length
    }
    plan.value = agg
    tab.value = 'coords'
  } catch (err) {
    error.value = errorMessage(err, 'ตรวจไม่สำเร็จ')
  } finally {
    previewing.value = false
  }
}

// ─── สรุปผลพรีวิว ────────────────────────────────────────────────────────────

function picked(c: KmzChange): boolean {
  if (c.field === 'status') return options.status
  const mode = options[c.field]
  return mode === 'overwrite' || (mode === 'fill' && c.type === 'fill')
}

const byField = computed(() => {
  const m: Record<KmzField, KmzChange[]> = { coords: [], name: [], operator: [], status: [] }
  for (const c of plan.value?.changes ?? []) m[c.field].push(c)
  m.coords.sort((a, b) => (b.meters ?? -1) - (a.meters ?? -1))
  return m
})

const count = (f: KmzField, type: 'fill' | 'diff') => byField.value[f].filter((c) => c.type === type).length

const coordBuckets = computed(() => {
  const d = byField.value.coords.filter((c) => c.type === 'diff').map((c) => c.meters ?? 0)
  return { near: d.filter((m) => m < 50).length, mid: d.filter((m) => m >= 50 && m < 500).length, far: d.filter((m) => m >= 500).length }
})

const statusText = (v: string | null) => (v ? SITE_STATUS_LABEL[v as SiteStatus] ?? v : '—')
const shown = (c: KmzChange, v: string | null) => (c.field === 'status' ? statusText(v) : v ?? '—')

const statusMoves = computed(() => {
  const m = new Map<string, number>()
  for (const c of byField.value.status) {
    const k = `${statusText(c.from)} → ${statusText(c.to)}`
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1])
})

/**
 * สถานีใหม่ — เอาแถวที่ควรตรวจขึ้นก่อน: หาจังหวัดไม่ได้ → จังหวัดขัดกับสถานีใกล้สุด → จังหวัดจากสถานีใกล้สุด
 * (แท็บโชว์แค่ 200 แถวแรก ถ้าเรียงตามไฟล์ แถวพวกนี้จมอยู่ท้ายรายการ)
 */
const createsSorted = computed(() => {
  const rank = (c: KmzPlan['creates'][number]) => (c.provinceId === null ? 0 : c.conflict ? 1 : c.provinceSource === 'nearest' ? 2 : 3)
  return [...(plan.value?.creates ?? [])].sort((a, b) => rank(a) - rank(b))
})
const createsOk = computed(() => plan.value?.creates.filter((c) => c.provinceId !== null) ?? [])
const createsNoProvince = computed(() => plan.value?.creates.filter((c) => c.provinceId === null) ?? [])
const conflicts = computed(() => plan.value?.creates.filter((c) => c.conflict) ?? [])

const pickedChanges = computed(() => plan.value?.changes.filter(picked) ?? [])
const sitesToUpdate = computed(() => new Set(pickedChanges.value.map((c) => c.code)).size)
const willCreate = computed(() => (options.create ? createsOk.value.length : 0))
const nothingToDo = computed(() => sitesToUpdate.value === 0 && willCreate.value === 0)

/** select ของ HTML คืนสตริงเสมอ — สถานะเป็น boolean จึงต้องมีตัวแปลงคั่น */
const statusValue = computed({
  get: () => (options.status ? 'yes' : 'no'),
  set: (v: string) => { options.status = v === 'yes' },
})

// ─── ส่งออก xlsx ─────────────────────────────────────────────────────────────

async function exportXlsx() {
  const p = plan.value
  if (!p) return
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const add = (name: string, rows: Record<string, unknown>[]) => {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ '': 'ไม่มีรายการ' }]), name)
  }
  const yes = (b: boolean) => (b ? 'ใช่' : 'ไม่')

  add('สรุป', [
    { หัวข้อ: 'ไฟล์', ค่า: files.value.map((f) => `${f.name} (${f.kind ? KMZ_KIND_SHORT[f.kind] : '?'})`).join(' · ') },
    { หัวข้อ: 'หมุดทั้งหมด', ค่า: pinCount.value },
    { หัวข้อ: 'หลังยุบรหัสซ้ำ', ค่า: merged.value.rows.length },
    { หัวข้อ: 'จับคู่สถานีในระบบ', ค่า: p.matched },
    ...(['coords', 'name', 'operator'] as const).map((f) => ({
      หัวข้อ: `${FIELD_LABEL[f]} (${MODE_LABEL[options[f]]})`,
      ค่า: `ว่างอยู่ ${count(f, 'fill')} · ต่างจากไฟล์ ${count(f, 'diff')}`,
    })),
    { หัวข้อ: `สถานะ (${options.status ? 'อัปเดต' : 'ไม่อัปเดต'})`, ค่า: `เปลี่ยน ${byField.value.status.length}` },
    { หัวข้อ: 'สถานีที่จะอัปเดต', ค่า: sitesToUpdate.value },
    { หัวข้อ: 'สถานีใหม่ (สร้างได้ / หาจังหวัดไม่ได้)', ค่า: `${createsOk.value.length} / ${createsNoProvince.value.length}` },
    { หัวข้อ: 'cancel ที่ไม่มีในระบบ (ไม่สร้าง)', ค่า: p.notCreated.length },
    { หัวข้อ: 'ตรงกับสถานีที่ลบแล้ว (ไม่แตะ)', ค่า: p.deleted.length },
    { หัวข้อ: 'ข้าม', ค่า: p.skipped.length },
    { หัวข้อ: 'รหัสซ้ำข้ามไฟล์', ค่า: merged.value.duplicates.length },
  ])
  for (const f of ['coords', 'name', 'operator', 'status'] as const) {
    add(FIELD_LABEL[f], byField.value[f].map((c) => ({
      รหัส: c.code,
      ไฟล์: KMZ_KIND_SHORT[c.kind],
      แบบ: c.type === 'fill' ? 'ของเดิมว่าง' : 'ต่างจากของเดิม',
      เดิม: shown(c, c.from),
      ใหม่: shown(c, c.to),
      ...(f === 'coords' ? { 'ระยะ (ม.)': c.meters ?? '' } : {}),
      จะอัปเดต: yes(picked(c)),
    })))
  }
  add('สถานีใหม่', p.creates.map((c) => ({
    รหัส: c.code,
    ไฟล์: KMZ_KIND_SHORT[c.kind],
    ชื่อ: c.name ?? '',
    lat: c.lat ?? '',
    lng: c.lng ?? '',
    ค่าย: c.operator ?? '',
    สถานะ: statusText(c.status),
    จังหวัด: c.province ?? 'หาไม่ได้',
    ที่มาจังหวัด: c.provinceSource === 'prefix' ? 'รหัส' : c.provinceSource === 'nearest' ? 'สถานีใกล้สุด' : '',
    'สถานีใกล้สุดอยู่จังหวัด (ถ้าไม่ตรง)': c.conflict ?? '',
    จะสร้าง: yes(options.create && c.provinceId !== null),
  })))
  add('รหัสซ้ำข้ามไฟล์', merged.value.duplicates.map((d) => ({ รหัส: d.code, ใช้: d.kept, ตัดทิ้ง: d.dropped })))
  add('ข้าม', p.skipped.map((s) => ({ 'REF LOC_ID': s.ref, เหตุผล: s.reason })))
  add('ลบแล้ว', p.deleted.map((d) => ({ รหัส: d.code, ไฟล์: KMZ_KIND_SHORT[d.kind] })))
  add('cancel ไม่มีในระบบ', p.notCreated.map((d) => ({ รหัส: d.code })))

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  saveBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `sites-kmz-preview_${todayLocal()}.xlsx`)
}

// ─── อัปเดตจริง ──────────────────────────────────────────────────────────────

async function run() {
  confirmOpen.value = false
  const rows: KmzRow[] = merged.value.rows
  if (!rows.length || busy.value) return
  applying.value = true
  error.value = null
  result.value = null
  const sum: KmzApplyResult = { sites: 0, coords: 0, name: 0, operator: 0, status: 0, created: 0, notCreated: 0 }
  const opt: KmzOptions = { ...options }
  let batchId: string | null = null
  let ok = true
  progress.value = { sent: 0, total: rows.length }
  try {
    const started = await startKmzImport(files.value.map((f) => f.name).join(' + '))
    batchId = started.batchId
    for (const part of chunks(rows, started.chunk || CHUNK)) {
      const r = await sendKmzRows(batchId, part, opt)
      for (const k of Object.keys(sum) as (keyof KmzApplyResult)[]) sum[k] += r[k]
      progress.value.sent += part.length
    }
    result.value = sum
  } catch (err) {
    ok = false
    error.value = errorMessage(err, `อัปเดตไม่สำเร็จ — ส่งไปแล้ว ${progress.value.sent.toLocaleString()} จาก ${progress.value.total.toLocaleString()} แถว (ก้อนที่ส่งไปแล้วบันทึกอยู่ในระบบ กดซ้ำได้ ไม่ทำข้อมูลซ้ำ)`)
  } finally {
    if (batchId) {
      try {
        await finishKmzImport(batchId, { ...sum, totalRows: progress.value.total, skipped: plan.value?.skipped.length ?? 0, ok })
      } catch { /* batch ค้างสถานะ ไม่กระทบข้อมูล */ }
    }
    applying.value = false
  }
  if (ok) {
    // ผลพรีวิวเดิมล้าสมัยแล้ว — กดตรวจใหม่ได้ถ้าอยากเห็นว่าเหลืออะไรต่าง
    plan.value = null
    flash.set(`อัปเดตจาก KMZ แล้ว — แก้ ${sum.sites.toLocaleString()} สถานี · สร้างใหม่ ${sum.created.toLocaleString()}`)
  }
}

const listRows = computed(() => (tab.value === 'coords' || tab.value === 'name' || tab.value === 'operator' || tab.value === 'status')
  ? byField.value[tab.value]
  : [])
</script>

<template>
  <AppLayout>
    <PageHeader title="อัปเดตสถานีจาก KMZ" description="ไฟล์ ONAIR / ONProgress / site cancel ของค่าย — ตรวจผลก่อน แล้วค่อยเลือกว่าจะอัปเดตอะไร">
      <template #actions>
        <RouterLink to="/sites/manage" class="btn btn-ghost btn-sm">← จัดการสถานี</RouterLink>
      </template>
    </PageHeader>

    <div role="alert" class="alert alert-info mb-4 text-sm">
      <div>
        <p class="font-semibold">สิ่งที่จะเกิดขึ้น</p>
        <ul class="ml-4 list-disc text-xs opacity-90">
          <li>ตัด <code>D_</code> / <code>T_</code> ออกเป็นรหัสสถานี · D = DTAC · T = TRUE (ค่ายเอาจาก ONAIR / ONProgress เท่านั้น)</li>
          <li>สถานะ: ONAIR = ใช้งานอยู่ · ONProgress = วางแผนไว้ · cancel = ยกเลิกใช้งาน — สถานีที่ปิดซ่อมบำรุงอยู่และยังอยู่ใน ONAIR คงสถานะเดิม</li>
          <li>รหัสเดียวกันอยู่หลายไฟล์ → ใช้ ONAIR ก่อน ONProgress ก่อน cancel</li>
          <li>รหัสที่ยังไม่มีในระบบ → สร้างใหม่จาก ONAIR / ONProgress เท่านั้น แบบ <b>ยังไม่ตรวจสอบ</b> (จังหวัดจาก 3 ตัวแรกของรหัส ถ้าแปลไม่ออกใช้จังหวัดของสถานีที่ใกล้ที่สุด)</li>
          <li>ไม่แตะ: สถานีที่ไม่อยู่ในไฟล์ · สถานีที่ลบแล้ว · ตู้ แบต อุปกรณ์ เกรด · ยังไม่อ่านช่อง TOWER TYPE / SYSTEM ONAIR LIST / PARENT ID</li>
          <li>สถานีที่เปลี่ยนเป็นยกเลิกใช้งาน ยังแสดงในรายงานและแผนที่ตามเดิม</li>
        </ul>
      </div>
    </div>

    <!-- ① เลือกไฟล์ -->
    <div class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-3 p-4">
        <label class="flex flex-col gap-1">
          <span class="text-xs opacity-70">ไฟล์ .kmz หรือ .kml (เลือกหลายไฟล์พร้อมกันได้ · เลือกเพิ่มทีหลังได้)</span>
          <input
            type="file" accept=".kmz,.kml" multiple
            class="file-input file-input-bordered file-input-sm w-full max-w-md"
            :disabled="busy" @change="onFiles"
          >
        </label>
        <div v-if="reading" class="flex items-center gap-2 text-sm"><span class="loading loading-spinner loading-sm" />กำลังอ่านไฟล์…</div>

        <div v-if="files.length" class="overflow-x-auto">
          <table class="table table-sm">
            <thead>
              <tr><th>ไฟล์</th><th class="text-right">หมุด</th><th>ชนิด</th><th /></tr>
            </thead>
            <tbody>
              <tr v-for="(f, i) in files" :key="f.name">
                <td class="max-w-36 truncate sm:max-w-64" :title="f.name">{{ f.name }}</td>
                <td class="text-right tabular-nums">{{ f.rows.length.toLocaleString() }}</td>
                <td>
                  <select
                    v-model="f.kind" class="select select-xs select-bordered min-w-44"
                    :class="!f.kind && 'select-warning'" :disabled="busy"
                  >
                    <option :value="null" disabled>— เลือกชนิด —</option>
                    <option v-for="k in KMZ_KINDS" :key="k" :value="k">{{ KMZ_KIND_LABEL[k] }}</option>
                  </select>
                </td>
                <td class="text-right">
                  <button type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="removeFile(i)">เอาออก</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="cancelWithoutOnair" role="alert" class="alert alert-warning alert-soft text-sm">
          มีไฟล์ cancel แต่ไม่มีไฟล์ ONAIR — รหัสที่ค่ายหนึ่งยกเลิกแต่อีกค่ายยังใช้รหัสเดิมอยู่ (อยู่ใน ONAIR ด้วย)
          จะถูกตั้งเป็นยกเลิกใช้งาน ควรเลือกไฟล์ ONAIR ทั้งสองค่ายพร้อมกันในรอบเดียว
        </div>

        <div v-if="files.length" class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm opacity-80">
            รวม {{ pinCount.toLocaleString() }} หมุด · หลังยุบรหัสซ้ำ <b>{{ merged.rows.length.toLocaleString() }}</b> สถานี
            <span v-if="merged.duplicates.length"> (ซ้ำข้ามไฟล์ {{ merged.duplicates.length.toLocaleString() }})</span>
            <span v-if="!allKinded" class="text-warning"> · เลือกชนิดให้ครบทุกไฟล์ก่อน</span>
          </p>
          <button type="button" class="btn btn-primary btn-sm" :disabled="!allKinded || busy" @click="runPreview">
            <span v-if="previewing" class="loading loading-spinner loading-xs" />ตรวจก่อนอัปเดต
          </button>
        </div>

        <div v-if="previewing || applying">
          <progress class="progress progress-primary w-full" :value="progress.sent" :max="progress.total" />
          <p class="mt-1 text-xs opacity-70">
            {{ applying ? 'อัปเดตแล้ว' : 'ตรวจแล้ว' }} {{ progress.sent.toLocaleString() }} / {{ progress.total.toLocaleString() }} แถว
            <template v-if="applying"> — อย่าปิดหน้านี้</template>
          </p>
        </div>
      </div>
    </div>

    <div v-if="error" role="alert" class="alert alert-error mb-4 text-sm"><span>{{ error }}</span></div>

    <!-- ② ผลตรวจ + ตัวเลือก -->
    <div v-if="plan" class="card mb-4 border border-base-300 bg-base-100">
      <div class="card-body gap-4 p-4">
        <h2 class="text-sm font-semibold">ผลตรวจ — เทียบกับข้อมูลในระบบตอนนี้ (ยังไม่ได้เขียนอะไร)</h2>

        <div class="flex flex-wrap gap-2 text-xs">
          <span class="badge badge-outline whitespace-nowrap">จับคู่สถานีในระบบ {{ plan.matched.toLocaleString() }}</span>
          <span class="badge badge-outline whitespace-nowrap">สถานีใหม่ {{ plan.creates.length.toLocaleString() }}</span>
          <span class="badge badge-outline whitespace-nowrap">cancel ที่ไม่มีในระบบ (ไม่สร้าง) {{ plan.notCreated.length.toLocaleString() }}</span>
          <span v-if="plan.deleted.length" class="badge badge-outline whitespace-nowrap">ตรงกับที่ลบแล้ว (ไม่แตะ) {{ plan.deleted.length.toLocaleString() }}</span>
          <span v-if="plan.skipped.length" class="badge badge-warning badge-outline whitespace-nowrap">ข้าม {{ plan.skipped.length.toLocaleString() }}</span>
        </div>

        <div class="overflow-x-auto">
          <table class="table table-sm">
            <thead>
              <tr>
                <th>ช่อง</th>
                <th class="text-right">ของเดิมว่าง</th>
                <th class="text-right">ต่างจากไฟล์</th>
                <th>อัปเดตแบบ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in (['coords', 'name', 'operator'] as const)" :key="f">
                <td class="whitespace-nowrap">
                  {{ FIELD_LABEL[f] }}
                  <span v-if="f === 'operator'" class="text-xs opacity-60"> (ONAIR / ONProgress)</span>
                </td>
                <td class="text-right tabular-nums">{{ count(f, 'fill').toLocaleString() }}</td>
                <td class="text-right tabular-nums">
                  {{ count(f, 'diff').toLocaleString() }}
                  <div v-if="f === 'coords' && count(f, 'diff')" class="text-xs whitespace-nowrap opacity-60">
                    &lt;50 ม. {{ coordBuckets.near }} · 50–500 ม. {{ coordBuckets.mid }} · ≥500 ม. {{ coordBuckets.far }}
                  </div>
                </td>
                <td>
                  <select v-model="options[f]" class="select select-xs select-bordered min-w-40" :disabled="busy">
                    <option v-for="m in MODES" :key="m" :value="m">{{ MODE_LABEL[m] }}</option>
                  </select>
                </td>
              </tr>
              <tr>
                <td>สถานะ</td>
                <td class="text-right opacity-40">—</td>
                <td class="text-right tabular-nums">
                  {{ byField.status.length.toLocaleString() }}
                  <div v-for="[k, n] in statusMoves" :key="k" class="text-xs whitespace-nowrap opacity-60">{{ k }} · {{ n }}</div>
                </td>
                <td>
                  <select v-model="statusValue" class="select select-xs select-bordered min-w-40" :disabled="busy">
                    <option value="no">ไม่อัปเดต</option>
                    <option value="yes">อัปเดตตามไฟล์</option>
                  </select>
                </td>
              </tr>
              <tr>
                <td>สถานีใหม่</td>
                <td colspan="2" class="text-right text-xs">
                  สร้างได้ <b>{{ createsOk.length.toLocaleString() }}</b>
                  <span v-if="createsNoProvince.length" class="text-warning"> · หาจังหวัดไม่ได้ {{ createsNoProvince.length }}</span>
                </td>
                <td>
                  <label class="flex cursor-pointer items-center gap-2">
                    <input v-model="options.create" type="checkbox" class="checkbox checkbox-sm" :disabled="busy">
                    <span class="text-xs">สร้าง (ยังไม่ตรวจสอบ)</span>
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="conflicts.length" role="alert" class="alert alert-warning text-xs">
          <span>
            สถานีใหม่ {{ conflicts.length }} แห่ง จังหวัดจากรหัสไม่ตรงกับจังหวัดของสถานีที่ใกล้ที่สุด — ใช้จังหวัดจากรหัส
            ดูรายชื่อได้ที่แท็บ "สถานีใหม่" แล้วค่อยแก้ทีละสถานีหลังสร้าง
          </span>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2">
          <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="exportXlsx">ส่งออกรายการ (.xlsx)</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="busy || nothingToDo" @click="confirmOpen = true">
            อัปเดต {{ sitesToUpdate.toLocaleString() }} สถานี<template v-if="willCreate"> · สร้างใหม่ {{ willCreate.toLocaleString() }}</template>
          </button>
        </div>

        <!-- รายละเอียด -->
        <div>
          <div role="tablist" class="tabs tabs-box tabs-sm w-fit flex-wrap">
            <button
              v-for="f in (['coords', 'name', 'operator', 'status'] as const)" :key="f" type="button" role="tab"
              class="tab" :class="tab === f && 'tab-active'" @click="tab = f"
            >
              {{ FIELD_LABEL[f] }} ({{ byField[f].length.toLocaleString() }})
            </button>
            <button type="button" role="tab" class="tab" :class="tab === 'create' && 'tab-active'" @click="tab = 'create'">
              สถานีใหม่ ({{ plan.creates.length.toLocaleString() }})
            </button>
            <button type="button" role="tab" class="tab" :class="tab === 'other' && 'tab-active'" @click="tab = 'other'">อื่น ๆ</button>
          </div>

          <div class="mt-2 max-h-[60vh] overflow-auto rounded-box border border-base-300">
            <table v-if="tab !== 'create' && tab !== 'other'" class="table table-xs table-pin-rows">
              <thead>
                <tr>
                  <th>รหัส</th><th>ไฟล์</th><th>แบบ</th><th>เดิม</th><th>ใหม่</th>
                  <th v-if="tab === 'coords'" class="text-right">ระยะ (ม.)</th>
                  <th>จะอัปเดต</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="c in listRows.slice(0, SHOW)" :key="c.code" :class="!picked(c) && 'opacity-50'">
                  <td class="font-medium whitespace-nowrap">{{ c.code }}</td>
                  <td class="whitespace-nowrap">{{ KMZ_KIND_SHORT[c.kind] }}</td>
                  <td class="whitespace-nowrap">{{ c.type === 'fill' ? 'ของเดิมว่าง' : 'ต่าง' }}</td>
                  <td class="max-w-56 truncate" :title="shown(c, c.from)">{{ shown(c, c.from) }}</td>
                  <td class="max-w-56 truncate" :title="shown(c, c.to)">{{ shown(c, c.to) }}</td>
                  <td v-if="tab === 'coords'" class="text-right tabular-nums">{{ c.meters?.toLocaleString() ?? '' }}</td>
                  <td>{{ picked(c) ? 'ใช่' : '—' }}</td>
                </tr>
                <tr v-if="!listRows.length"><td colspan="7" class="opacity-60">ไม่มีรายการ</td></tr>
              </tbody>
            </table>

            <table v-else-if="tab === 'create'" class="table table-xs table-pin-rows">
              <thead>
                <tr><th>รหัส</th><th>ไฟล์</th><th>ชื่อ</th><th>ค่าย</th><th>จังหวัด</th><th>พิกัด</th></tr>
              </thead>
              <tbody>
                <tr v-for="c in createsSorted.slice(0, SHOW)" :key="c.code" :class="(!options.create || c.provinceId === null) && 'opacity-50'">
                  <td class="font-medium whitespace-nowrap">{{ c.code }}</td>
                  <td class="whitespace-nowrap">{{ KMZ_KIND_SHORT[c.kind] }}</td>
                  <td class="max-w-56 truncate" :title="c.name ?? ''">{{ c.name ?? '—' }}</td>
                  <td>{{ c.operator ?? '—' }}</td>
                  <td class="whitespace-nowrap">
                    <span v-if="c.province">{{ c.province }}</span>
                    <span v-else class="text-warning">หาไม่ได้ (ไม่สร้าง)</span>
                    <span v-if="c.provinceSource === 'nearest'" class="text-xs opacity-60"> · จากสถานีใกล้สุด</span>
                    <div v-if="c.conflict" class="text-xs text-warning">สถานีใกล้สุดอยู่ {{ c.conflict }}</div>
                  </td>
                  <td class="whitespace-nowrap text-xs opacity-70">
                    {{ c.lat !== null && c.lng !== null ? `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}` : 'ไม่มี' }}
                  </td>
                </tr>
                <tr v-if="!plan.creates.length"><td colspan="6" class="opacity-60">ไม่มีรายการ</td></tr>
              </tbody>
            </table>

            <div v-else class="space-y-4 p-3 text-xs">
              <section>
                <h3 class="mb-1 font-semibold">รหัสซ้ำข้ามไฟล์ ({{ merged.duplicates.length }})</h3>
                <p v-if="!merged.duplicates.length" class="opacity-60">ไม่มี</p>
                <ul v-else class="ml-4 list-disc">
                  <li v-for="d in merged.duplicates.slice(0, SHOW)" :key="d.code + d.dropped">{{ d.code }}: ใช้ {{ d.kept }} · ตัด {{ d.dropped }}</li>
                </ul>
              </section>
              <section>
                <h3 class="mb-1 font-semibold">ข้าม ({{ plan.skipped.length }})</h3>
                <p v-if="!plan.skipped.length" class="opacity-60">ไม่มี</p>
                <ul v-else class="ml-4 list-disc">
                  <li v-for="(s, i) in plan.skipped.slice(0, SHOW)" :key="i">{{ s.ref || '(ว่าง)' }} — {{ s.reason }}</li>
                </ul>
              </section>
              <section>
                <h3 class="mb-1 font-semibold">ตรงกับสถานีที่ลบแล้ว — ไม่แตะ ({{ plan.deleted.length }})</h3>
                <p class="opacity-80">{{ plan.deleted.map((d) => d.code).slice(0, SHOW).join(', ') || 'ไม่มี' }}</p>
              </section>
              <section>
                <h3 class="mb-1 font-semibold">cancel ที่ไม่มีในระบบ — ไม่สร้าง ({{ plan.notCreated.length }})</h3>
                <p class="opacity-80">{{ plan.notCreated.map((d) => d.code).slice(0, SHOW).join(', ') || 'ไม่มี' }}<template v-if="plan.notCreated.length > SHOW"> …</template></p>
              </section>
            </div>
          </div>
          <p class="mt-1 text-xs opacity-60">แสดงไม่เกิน {{ SHOW }} แถวต่อแท็บ — รายการครบอยู่ในไฟล์ส่งออก · แถวจาง = ไม่อัปเดตตามตัวเลือกตอนนี้</p>
        </div>
      </div>
    </div>

    <!-- ③ ผลการอัปเดต -->
    <div v-if="result" class="card border border-base-300 bg-base-100">
      <div class="card-body gap-2 p-4 text-sm">
        <h2 class="font-semibold">อัปเดตแล้ว</h2>
        <p>
          แก้ <b>{{ result.sites.toLocaleString() }}</b> สถานี
          (พิกัด {{ result.coords.toLocaleString() }} · ชื่อ {{ result.name.toLocaleString() }} ·
          ค่าย {{ result.operator.toLocaleString() }} · สถานะ {{ result.status.toLocaleString() }}) ·
          สร้างใหม่ <b>{{ result.created.toLocaleString() }}</b>
          <span v-if="result.notCreated" class="text-warning"> · สร้างไม่ได้ {{ result.notCreated.toLocaleString() }}</span>
        </p>
        <p class="text-xs opacity-70">สถานีที่สร้างใหม่ติดป้าย "ยังไม่ตรวจสอบ" · กด "ตรวจก่อนอัปเดต" อีกครั้งเพื่อดูว่ายังเหลืออะไรไม่ตรงกับไฟล์</p>
        <div class="flex gap-2">
          <RouterLink to="/sites/manage" class="btn btn-sm">ไปหน้าจัดการสถานี</RouterLink>
        </div>
      </div>
    </div>

    <!-- ยืนยันก่อนเขียน -->
    <div v-if="confirmOpen" class="modal modal-open" @click.self="confirmOpen = false">
      <div class="modal-box">
        <h3 class="text-lg font-semibold">อัปเดตสถานีจาก KMZ?</h3>
        <ul class="mt-3 ml-4 list-disc text-sm">
          <li v-for="f in (['coords', 'name', 'operator'] as const)" :key="f">
            {{ FIELD_LABEL[f] }}: {{ MODE_LABEL[options[f]] }}
            <span class="opacity-70">({{ byField[f].filter(picked).length.toLocaleString() }} สถานี)</span>
          </li>
          <li>สถานะ: {{ options.status ? `อัปเดตตามไฟล์ (${byField.status.length.toLocaleString()} สถานี)` : 'ไม่อัปเดต' }}</li>
          <li>สถานีใหม่: {{ options.create ? `สร้าง ${createsOk.length.toLocaleString()} แห่ง` : 'ไม่สร้าง' }}</li>
        </ul>
        <p class="mt-3 text-xs opacity-70">
          ระบบเทียบกับฐานใหม่อีกครั้งตอนเขียน ตัวเลขจริงอาจต่างจากนี้เล็กน้อยถ้ามีคนแก้สถานีระหว่างนี้
        </p>
        <div class="modal-action">
          <button type="button" class="btn btn-ghost" @click="confirmOpen = false">ยกเลิก</button>
          <button type="button" class="btn btn-primary" @click="run">ยืนยันอัปเดต</button>
        </div>
      </div>
    </div>
  </AppLayout>
</template>
