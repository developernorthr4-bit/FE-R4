<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import axios from 'axios'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { NODE_LEVEL, ROLE_LABEL, TOPO_BADGE, TOPO_LABEL, type NodeLevel } from '@/lib/rings'
import {
  getSiteLinks, listLinkBatches, previewLinkEdits, revertLinkBatch, saveLinkEdits, searchLinkTargets,
  type LinkBatch, type LinkEnd, type LinkOp, type LinkPreview, type LinkPreviewMember, type LinkTargetCpe,
  type LinkTargetNode, type SiteLink, type SiteLinkCpe, type SiteLinks,
} from '@/services/rings.api'

/**
 * จัดการการเชื่อมต่อ Topology ด้วยมือ — เฟส 2 (ผู้ใช้สั่ง 2026-12-25) · Admin ขึ้นไป (topology.edit)
 *
 * ตัวอย่างของผู้ใช้: CMI7268 ชี้ไป CMI6432 → ย้าย CMI7268 ไปชี้ที่อื่น แล้ว CMI6432 ไปชี้สถานีอื่น
 *   = กด "ย้ายไปที่…" ที่เส้น CMI7268 ↔ CMI6432 · เปิดสถานี CMI6432 แล้ว "ต่อเส้นใหม่"
 *   รายการค้างไว้ข้ามสถานีได้ แล้วดูผล + บันทึกพร้อมกันครั้งเดียว (เป็นชุดเดียว ยกเลิกได้ทั้งชุด)
 *
 * ปุ่มบันทึกกดได้เฉพาะหลังดูผลของรายการชุดปัจจุบัน — แก้รายการแล้วต้องดูผลใหม่
 * BE คิดแผนใหม่อีกรอบตอนบันทึก (เผื่อมีคนแก้ระหว่างนั้น) ผลจึงอาจต่างจากที่ดูถ้ามีคนบันทึกก่อน
 */
const route = useRoute()
const router = useRouter()

type EndInfo = {
  end: LinkEnd
  name: string
  siteId: string | null
  siteCode: string | null
  /** รหัสวง (CPE) หรือระดับ (โหนด) */
  tag: string | null
}
/** group = รายการที่เกิดจากการกดครั้งเดียว (ย้าย = ตัด + ต่อ) เอาออกพร้อมกัน */
type PendingOp = { action: LinkOp['action']; a: EndInfo; b: EndInfo; group: number }

const endKey = (e: LinkEnd) => (e.kind === 'cpe' ? `d:${e.id}` : `n:${e.id}`)
const pairKey = (a: LinkEnd, b: LinkEnd) => {
  const x = endKey(a)
  const y = endKey(b)
  return x < y ? `${x}|${y}` : `${y}|${x}`
}
const levelShort = (level: string) => NODE_LEVEL[level as NodeLevel]?.short ?? 'โหนด'
const levelColor = (level: string) => NODE_LEVEL[level as NodeLevel]?.color ?? '#6b7280'

// ─── สถานีที่เปิดอยู่ (?site=) ───────────────────────────────────────────────
const siteId = computed(() => (typeof route.query.site === 'string' ? route.query.site : null))
const data = ref<SiteLinks | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
let loadSeq = 0

async function loadSite() {
  const id = siteId.value
  const mine = ++loadSeq
  if (!id) {
    data.value = null
    return
  }
  loading.value = true
  loadError.value = null
  try {
    const res = await getSiteLinks(id)
    if (mine === loadSeq) data.value = res
  } catch (err) {
    if (mine === loadSeq) {
      data.value = null
      loadError.value = errorMessage(err, 'โหลดเส้นของสถานีไม่สำเร็จ')
    }
  } finally {
    if (mine === loadSeq) loading.value = false
  }
}

function openSite(id: string) {
  // รายการที่ค้างอยู่ไม่หาย — เปลี่ยนแค่สถานีที่ดู
  void router.replace({ query: { ...route.query, site: id } })
}

// ─── ค้นสถานี (จาก CPE ที่ยังใช้งาน) ─────────────────────────────────────────
type SiteHit = { siteId: string; siteCode: string; cpes: string[]; rings: string[] }
const siteTerm = ref('')
const siteHits = ref<SiteHit[]>([])
const siteSearching = ref(false)
let siteTimer: number | undefined
let siteSeq = 0

watch(siteTerm, (q) => {
  clearTimeout(siteTimer)
  const term = q.trim()
  if (term.length < 2) {
    siteHits.value = []
    siteSearching.value = false
    return
  }
  siteSearching.value = true
  const mine = ++siteSeq
  siteTimer = window.setTimeout(async () => {
    try {
      const res = await searchLinkTargets(term)
      if (mine !== siteSeq) return
      const bySite = new Map<string, SiteHit>()
      for (const c of res.cpes) {
        const hit = bySite.get(c.siteId) ?? { siteId: c.siteId, siteCode: c.siteCode, cpes: [], rings: [] }
        hit.cpes.push(c.cpeName)
        if (c.ringCode && !hit.rings.includes(c.ringCode)) hit.rings.push(c.ringCode)
        bySite.set(c.siteId, hit)
      }
      siteHits.value = [...bySite.values()]
    } catch (err) {
      if (mine === siteSeq) loadError.value = errorMessage(err, 'ค้นหาสถานีไม่สำเร็จ')
    } finally {
      if (mine === siteSeq) siteSearching.value = false
    }
  }, 300)
})

function pickSite(hit: SiteHit) {
  siteTerm.value = ''
  siteHits.value = []
  openSite(hit.siteId)
}

// ─── รายการที่จะบันทึก ──────────────────────────────────────────────────────
const ops = ref<PendingOp[]>([])
let groupSeq = 0

function cpeInfo(cpe: SiteLinkCpe): EndInfo {
  return {
    end: { kind: 'cpe', id: cpe.id },
    name: cpe.cpeName,
    siteId: data.value?.site.id ?? null,
    siteCode: data.value?.site.siteCode ?? null,
    tag: cpe.ring?.code ?? null,
  }
}

function otherInfo(link: SiteLink): EndInfo | null {
  const o = link.other
  if (o.kind === 'cpe') return { end: { kind: 'cpe', id: o.id }, name: o.name, siteId: o.siteId, siteCode: o.siteCode, tag: o.ringCode }
  if (o.kind === 'node') return { end: { kind: 'node', id: o.id }, name: o.name, siteId: null, siteCode: o.siteCode, tag: levelShort(o.level) }
  return null
}

type Row = {
  key: string
  info: EndInfo | null
  name: string
  kind: 'cpe' | 'node' | 'other'
  level: string | null
  manual: boolean
  state: 'base' | 'removing' | 'adding'
  group: number | null
}

/** เส้นของ CPE หลังทับด้วยรายการที่ค้างอยู่ (ตัด = ขีดฆ่า · ต่อ = แถวใหม่) */
function rowsOf(cpe: SiteLinkCpe): Row[] {
  const me: LinkEnd = { kind: 'cpe', id: cpe.id }
  const rows: Row[] = cpe.links.map((l) => {
    const info = otherInfo(l)
    return {
      key: info ? pairKey(me, info.end) : `x:${l.other.name}`,
      info,
      name: l.other.name,
      kind: l.other.kind,
      level: l.other.kind === 'node' ? l.other.level : null,
      manual: l.manual,
      state: 'base',
      group: null,
    }
  })
  for (const op of ops.value) {
    const other = endKey(op.a.end) === endKey(me) ? op.b : endKey(op.b.end) === endKey(me) ? op.a : null
    if (!other) continue
    const key = pairKey(me, other.end)
    if (op.action === 'remove_link') {
      const row = rows.find((r) => r.key === key && r.state !== 'removing')
      if (row?.state === 'adding') rows.splice(rows.indexOf(row), 1)
      else if (row) Object.assign(row, { state: 'removing', group: op.group })
    } else {
      rows.push({
        key, info: other, name: other.name, kind: other.end.kind,
        level: other.end.kind === 'node' ? other.tag : null, manual: true, state: 'adding', group: op.group,
      })
    }
  }
  return rows
}

function cut(cpe: SiteLinkCpe, row: Row) {
  if (!row.info) return
  ops.value.push({ action: 'remove_link', a: cpeInfo(cpe), b: row.info, group: ++groupSeq })
}

function undoGroup(group: number | null) {
  if (group === null) return
  ops.value = ops.value.filter((o) => o.group !== group)
}

function clearOps() {
  ops.value = []
  preview.value = null
  opErrors.value = new Map()
}

const opsSignature = computed(() => JSON.stringify(ops.value.map((o) => [o.action, endKey(o.a.end), endKey(o.b.end)])))
watch(opsSignature, () => { opErrors.value = new Map() })

// ─── เลือกปลายทาง ─────────────────────────────────────────────────────────
type Picker = { cpe: SiteLinkCpe; mode: 'add' | 'move'; from: Row | null }
const picker = ref<Picker | null>(null)
const pickTerm = ref('')
const pickCpes = ref<LinkTargetCpe[]>([])
const pickNodes = ref<LinkTargetNode[]>([])
const pickSearching = ref(false)
const pickError = ref<string | null>(null)
let pickTimer: number | undefined
let pickSeq = 0

function openPicker(cpe: SiteLinkCpe, mode: 'add' | 'move', from: Row | null = null) {
  picker.value = { cpe, mode, from }
  pickTerm.value = ''
  pickCpes.value = []
  pickNodes.value = []
  pickError.value = null
}

watch(pickTerm, (q) => {
  clearTimeout(pickTimer)
  const term = q.trim()
  if (term.length < 2) {
    pickCpes.value = []
    pickNodes.value = []
    pickSearching.value = false
    return
  }
  pickSearching.value = true
  const mine = ++pickSeq
  pickTimer = window.setTimeout(async () => {
    try {
      const res = await searchLinkTargets(term)
      if (mine !== pickSeq) return
      pickCpes.value = res.cpes
      pickNodes.value = res.nodes
    } catch (err) {
      if (mine === pickSeq) pickError.value = errorMessage(err, 'ค้นหาไม่สำเร็จ')
    } finally {
      if (mine === pickSeq) pickSearching.value = false
    }
  }, 300)
})

function choose(target: EndInfo) {
  const p = picker.value
  if (!p) return
  const me = cpeInfo(p.cpe)
  if (endKey(target.end) === endKey(me.end)) {
    pickError.value = 'เลือกตัวเองไม่ได้'
    return
  }
  const key = pairKey(me.end, target.end)
  if (rowsOf(p.cpe).some((r) => r.key === key && r.state !== 'removing')) {
    pickError.value = `${me.name} ต่อกับ ${target.name} อยู่แล้ว`
    return
  }
  const group = ++groupSeq
  if (p.mode === 'move' && p.from?.info) ops.value.push({ action: 'remove_link', a: me, b: p.from.info, group })
  ops.value.push({ action: 'add_link', a: me, b: target, group })
  picker.value = null
}

const chooseCpe = (c: LinkTargetCpe) => choose({
  end: { kind: 'cpe', id: c.id }, name: c.cpeName, siteId: c.siteId, siteCode: c.siteCode, tag: c.ringCode,
})
const chooseNode = (n: LinkTargetNode) => choose({
  end: { kind: 'node', id: n.id }, name: n.nodeCode, siteId: null, siteCode: n.siteCode, tag: levelShort(n.level),
})

// ─── ดูผล · บันทึก ─────────────────────────────────────────────────────────
const reason = ref('')
const reasonOk = computed(() => reason.value.trim().length >= 3)
const preview = ref<LinkPreview | null>(null)
const previewFor = ref('')
const previewValid = computed(() => preview.value !== null && previewFor.value === opsSignature.value)
const previewing = ref(false)
const saving = ref(false)
const actionError = ref<string | null>(null)
const done = ref<string | null>(null)
const opErrors = ref(new Map<number, string>())

const toLinkOps = (): LinkOp[] => ops.value.map((o) => ({ action: o.action, a: o.a.end, b: o.b.end }))

function readOpErrors(err: unknown) {
  const map = new Map<number, string>()
  if (axios.isAxiosError(err)) {
    const list = (err.response?.data as { errors?: { index: number; message: string }[] } | undefined)?.errors
    for (const e of list ?? []) map.set(e.index, e.message)
  }
  opErrors.value = map
}

async function runPreview() {
  if (!ops.value.length) return
  previewing.value = true
  actionError.value = null
  done.value = null
  const signature = opsSignature.value
  try {
    preview.value = await previewLinkEdits(toLinkOps())
    previewFor.value = signature
  } catch (err) {
    preview.value = null
    readOpErrors(err)
    actionError.value = errorMessage(err, 'ดูผลไม่สำเร็จ')
  } finally {
    previewing.value = false
  }
}

const RING_STATUS_LABEL: Record<string, string> = {
  changed: 'เปลี่ยน', new: 'วงใหม่', reopened: 'เปิดวงเดิมกลับ', closed: 'ปิดวง',
}
const RING_STATUS_BADGE: Record<string, string> = {
  changed: 'badge-info', new: 'badge-success', reopened: 'badge-success badge-outline', closed: 'badge-error',
}

function ringSummary(p: LinkPreview) {
  if (!p.rings.length) return 'วงไม่เปลี่ยน'
  return p.rings.map((r) => `${r.code} ${RING_STATUS_LABEL[r.status] ?? r.status}`).join(' · ')
}

async function save() {
  if (!previewValid.value || !reasonOk.value) return
  saving.value = true
  actionError.value = null
  done.value = null
  try {
    const res = await saveLinkEdits(toLinkOps(), reason.value.trim())
    done.value = `บันทึกแล้ว ${ops.value.length} รายการ — ${ringSummary(res)}`
    ops.value = []
    reason.value = ''
    preview.value = null
    await Promise.all([loadSite(), loadHistory()])
  } catch (err) {
    readOpErrors(err)
    actionError.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    saving.value = false
  }
}

function memberText(m: LinkPreviewMember) {
  const role = m.role && m.role !== 'node' ? ` (${ROLE_LABEL[m.role] ?? m.role})` : ''
  return `${m.hopNo !== null ? `#${m.hopNo} ` : ''}${m.siteCode ?? m.cpeName}${role}`
}

// ─── ประวัติ (ชุดการแก้) ────────────────────────────────────────────────────
const batches = ref<LinkBatch[]>([])
const historyAll = ref(false)
const historyLoading = ref(false)
const historyError = ref<string | null>(null)
const confirmRevert = ref<string | null>(null)
const reverting = ref<string | null>(null)
let historySeq = 0

async function loadHistory() {
  const mine = ++historySeq
  historyLoading.value = true
  historyError.value = null
  try {
    const params = historyAll.value || !siteId.value ? { limit: 30 } : { siteId: siteId.value, limit: 30 }
    const rows = await listLinkBatches(params)
    if (mine === historySeq) batches.value = rows
  } catch (err) {
    if (mine === historySeq) historyError.value = errorMessage(err, 'โหลดประวัติไม่สำเร็จ')
  } finally {
    if (mine === historySeq) historyLoading.value = false
  }
}

async function revert(b: LinkBatch) {
  if (confirmRevert.value !== b.batchId) {
    confirmRevert.value = b.batchId
    return
  }
  confirmRevert.value = null
  reverting.value = b.batchId
  actionError.value = null
  done.value = null
  try {
    const res = await revertLinkBatch(b.batchId)
    done.value = `ยกเลิกชุดแล้ว — ${ringSummary(res)}`
    preview.value = null
    await Promise.all([loadSite(), loadHistory()])
  } catch (err) {
    actionError.value = errorMessage(err, 'ยกเลิกชุดไม่สำเร็จ')
    await loadHistory()
  } finally {
    reverting.value = null
  }
}

const shortId = (id: string) => id.slice(0, 8)

watch(siteId, () => {
  void loadSite()
  void loadHistory()
}, { immediate: true })
watch(historyAll, () => { void loadHistory() })

// ─── ออกจากหน้าทั้งที่ยังไม่บันทึก ──────────────────────────────────────────────
function beforeUnload(e: BeforeUnloadEvent) {
  if (!ops.value.length) return
  e.preventDefault()
  e.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload))
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  clearTimeout(siteTimer)
  clearTimeout(pickTimer)
})
onBeforeRouteLeave(() => {
  if (ops.value.length && !window.confirm(`มี ${ops.value.length} รายการที่ยังไม่บันทึก ออกจากหน้านี้?`)) return false
  return true
})
</script>

<template>
  <AppLayout>
    <PageHeader
      title="จัดการการเชื่อมต่อ"
      description="ย้าย · ตัด · ต่อเส้นของ CPE ด้วยมือ แล้วระบบคำนวณวงใหม่ให้ทันที — ดูผลก่อนบันทึกทุกครั้ง ยกเลิกได้ทั้งชุด"
    >
      <template #actions>
        <RouterLink to="/rings" class="btn btn-ghost btn-sm">← รายการวง</RouterLink>
        <RouterLink to="/rings/graph" class="btn btn-ghost btn-sm">ผังโครงข่าย</RouterLink>
      </template>
    </PageHeader>

    <div v-if="done" role="status" class="alert alert-success mb-3 text-sm">
      <span>{{ done }}</span>
      <button type="button" class="btn btn-ghost btn-xs" @click="done = null">✕</button>
    </div>
    <div v-if="actionError" role="alert" class="alert alert-error mb-3 text-sm">
      <span>{{ actionError }}</span>
      <button type="button" class="btn btn-ghost btn-xs" @click="actionError = null">✕</button>
    </div>

    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <!-- ══ ซ้าย: สถานี + เส้น ══ -->
      <section class="min-w-0 space-y-3">
        <div class="relative max-w-md">
          <label class="flex flex-col">
            <span class="label-text mb-1 block text-sm">สถานี</span>
            <input
              v-model="siteTerm" type="search" class="input input-bordered input-sm w-full"
              placeholder="พิมพ์รหัสสถานีหรือชื่อ CPE เช่น CMI7268" data-test="site-search"
            >
          </label>
          <span v-if="siteSearching" class="loading loading-spinner loading-xs absolute right-3 top-8 opacity-60" />
          <ul v-if="siteHits.length" class="menu absolute z-20 mt-1 w-full rounded-box bg-base-100 p-1 shadow-lg">
            <li v-for="h in siteHits" :key="h.siteId">
              <button type="button" @click="pickSite(h)">
                <b class="font-mono">{{ h.siteCode }}</b>
                <span class="text-xs opacity-60">{{ h.cpes.join(', ') }}<template v-if="h.rings.length"> · {{ h.rings.join(', ') }}</template></span>
              </button>
            </li>
          </ul>
          <p v-else-if="siteTerm.trim().length >= 2 && !siteSearching" class="mt-1 text-xs opacity-60">
            ไม่พบ CPE ที่ใช้งานอยู่ตามคำค้นนี้
          </p>
        </div>

        <div v-if="!siteId" class="rounded-box bg-base-200 p-4 text-sm leading-relaxed">
          <p class="font-medium">วิธีใช้</p>
          <ol class="ml-5 mt-1 list-decimal space-y-1 opacity-80">
            <li>ค้นสถานี แล้วดูเส้นที่ CPE ต่ออยู่ตอนนี้</li>
            <li>กด <b>ย้ายไปที่…</b> เพื่อเปลี่ยนปลายทางของเส้น · <b>ตัด</b> เพื่อเอาเส้นออก · <b>+ ต่อเส้นใหม่</b> เพื่อเพิ่ม</li>
            <li>เปิดสถานีอื่นต่อได้ รายการที่เลือกไว้ไม่หาย (เช่น ย้าย CMI7268 แล้วไปต่อ CMI6432 ใหม่ในชุดเดียวกัน)</li>
            <li>ใส่เหตุผล → <b>ดูผล</b> (วงก่อน/หลัง) → <b>บันทึก</b> · ยกเลิกทั้งชุดได้จากประวัติข้างล่าง</li>
          </ol>
        </div>

        <div v-if="loading" class="flex justify-center py-8"><span class="loading loading-spinner opacity-60" /></div>
        <div v-else-if="loadError" role="alert" class="alert alert-error text-sm">{{ loadError }}</div>

        <template v-else-if="data">
          <div class="flex flex-wrap items-baseline gap-2">
            <h2 class="font-mono text-xl font-semibold">{{ data.site.siteCode }}</h2>
            <span v-if="data.site.provinceName" class="text-sm opacity-70">{{ data.site.provinceName }}</span>
            <RouterLink :to="`/sites/${data.site.id}/edit`" class="link link-hover text-xs">เปิดหน้าสถานี →</RouterLink>
          </div>

          <p v-if="!data.cpes.length" class="rounded-box bg-base-200 p-3 text-sm">
            สถานีนี้ไม่มี CPE — เพิ่ม CPE ได้ที่หน้ารายการวง (ปุ่ม "เพิ่ม CPE / โหนด") แล้วกลับมาต่อเส้น
          </p>

          <div v-for="cpe in data.cpes" :key="cpe.id" class="card border border-base-300 bg-base-100" :data-test="`cpe-${cpe.cpeName}`">
            <div class="card-body gap-2 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono font-semibold">{{ cpe.cpeName }}</span>
                  <template v-if="cpe.ring">
                    <RouterLink :to="`/rings/${cpe.ring.id}`" class="badge badge-ghost font-mono">{{ cpe.ring.code }}</RouterLink>
                    <span v-if="cpe.ring.topoType" class="badge badge-sm" :class="TOPO_BADGE[cpe.ring.topoType]">
                      {{ TOPO_LABEL[cpe.ring.topoType] ?? cpe.ring.topoType }}
                    </span>
                  </template>
                  <span v-else class="badge badge-sm badge-ghost">ไม่อยู่ในวง</span>
                  <span v-if="cpe.status === 'removed'" class="badge badge-sm badge-error badge-outline">ปิดใช้งานแล้ว</span>
                </div>
                <button
                  type="button" class="btn btn-outline btn-xs" :disabled="cpe.status === 'removed'"
                  @click="openPicker(cpe, 'add')"
                >+ ต่อเส้นใหม่</button>
              </div>

              <ul class="divide-y divide-base-200">
                <li
                  v-for="row in rowsOf(cpe)" :key="`${row.key}:${row.state}`"
                  class="flex flex-wrap items-center gap-2 py-2"
                  :class="{ 'bg-success/5': row.state === 'adding', 'bg-error/5': row.state === 'removing' }"
                >
                  <span
                    v-if="row.kind === 'node'" class="badge badge-sm border-0 text-white"
                    :style="{ background: levelColor(row.level ?? 'other') }"
                  >{{ row.level && NODE_LEVEL[row.level as NodeLevel] ? NODE_LEVEL[row.level as NodeLevel].short : (row.level ?? 'โหนด') }}</span>
                  <span v-else-if="row.kind === 'cpe'" class="badge badge-sm badge-neutral">CPE</span>
                  <span v-else class="badge badge-sm badge-ghost">อื่น ๆ</span>

                  <span class="min-w-0 flex-1" :class="{ 'line-through opacity-60': row.state === 'removing' }">
                    <span class="break-all font-mono text-sm">{{ row.name }}</span>
                    <template v-if="row.info?.siteCode && row.kind === 'cpe'">
                      <button
                        v-if="row.info.siteId && row.info.siteId !== data.site.id" type="button"
                        class="link link-hover ml-1 font-mono text-xs" title="เปิดสถานีนี้ (รายการที่ค้างไม่หาย)"
                        @click="openSite(row.info.siteId)"
                      >{{ row.info.siteCode }}</button>
                    </template>
                    <span v-if="row.kind === 'cpe' && row.info?.tag" class="ml-1 text-xs opacity-60">วง {{ row.info.tag }}</span>
                    <span v-if="row.kind === 'other'" class="ml-1 text-xs opacity-60">(อุปกรณ์นอกตาราง แก้จากหน้านี้ไม่ได้)</span>
                  </span>

                  <span v-if="row.state === 'adding'" class="badge badge-sm badge-success">จะต่อ</span>
                  <span v-else-if="row.state === 'removing'" class="badge badge-sm badge-error">จะตัด</span>
                  <span v-else class="badge badge-sm badge-ghost" :title="row.manual ? 'ต่อด้วยมือ' : 'มาจากไฟล์ Topology SVG'">
                    {{ row.manual ? 'แก้มือ' : 'SVG' }}
                  </span>

                  <template v-if="row.state === 'base' && row.kind !== 'other'">
                    <button type="button" class="btn btn-ghost btn-xs" @click="openPicker(cpe, 'move', row)">ย้ายไปที่…</button>
                    <button type="button" class="btn btn-ghost btn-xs text-error" @click="cut(cpe, row)">ตัด</button>
                  </template>
                  <button v-else-if="row.state !== 'base'" type="button" class="btn btn-ghost btn-xs" @click="undoGroup(row.group)">
                    ยกเลิก
                  </button>
                </li>
                <li v-if="!rowsOf(cpe).length" class="py-2 text-sm opacity-60">
                  ยังไม่มีเส้นต่อ — CPE นี้ไม่อยู่ในวงใด
                </li>
              </ul>
            </div>
          </div>
        </template>
      </section>

      <!-- ══ ขวา: รายการที่จะบันทึก + ผล ══ -->
      <aside class="space-y-3 lg:sticky lg:top-20 lg:self-start">
        <div class="card border border-base-300 bg-base-100">
          <div class="card-body gap-3 p-4">
            <div class="flex items-center justify-between">
              <h3 class="font-semibold">รายการที่จะบันทึก <span class="opacity-60">({{ ops.length }})</span></h3>
              <button v-if="ops.length" type="button" class="btn btn-ghost btn-xs" @click="clearOps">ล้างทั้งหมด</button>
            </div>

            <p v-if="!ops.length" class="text-sm opacity-60">ยังไม่มี — กด ย้าย / ตัด / ต่อเส้นใหม่ ที่ CPE ทางซ้าย</p>
            <ol v-else class="space-y-1 text-sm" data-test="pending-ops">
              <li v-for="(op, i) in ops" :key="i" class="rounded-box px-2 py-1" :class="opErrors.has(i) ? 'bg-error/10' : 'bg-base-200'">
                <div class="flex items-start gap-2">
                  <span class="badge badge-sm mt-0.5" :class="op.action === 'add_link' ? 'badge-success' : 'badge-error'">
                    {{ op.action === 'add_link' ? 'ต่อ' : 'ตัด' }}
                  </span>
                  <span class="min-w-0 flex-1 break-all font-mono text-xs leading-5">
                    {{ op.a.name }} ↔ {{ op.b.name }}<span v-if="op.b.tag" class="opacity-60"> ({{ op.b.tag }})</span>
                  </span>
                  <button type="button" class="btn btn-ghost btn-xs" title="เอาออก (ย้ายจะเอาออกทั้งคู่)" @click="undoGroup(op.group)">✕</button>
                </div>
                <p v-if="opErrors.has(i)" class="mt-1 text-xs text-error">{{ opErrors.get(i) }}</p>
              </li>
            </ol>

            <label class="flex flex-col gap-1">
              <span class="label-text text-xs opacity-70">เหตุผล (บังคับ)</span>
              <textarea
                v-model="reason" rows="2" maxlength="1000" class="textarea textarea-bordered text-sm"
                placeholder="เช่น ย้าย uplink ตามงาน Add New CPE …" data-test="reason"
              />
            </label>

            <div class="flex flex-wrap gap-2">
              <button
                type="button" class="btn btn-sm" :disabled="!ops.length || previewing || saving"
                data-test="preview" @click="runPreview"
              >
                <span v-if="previewing" class="loading loading-spinner loading-xs" />ดูผล
              </button>
              <button
                type="button" class="btn btn-primary btn-sm" :disabled="!previewValid || !reasonOk || saving"
                data-test="save" @click="save"
              >
                <span v-if="saving" class="loading loading-spinner loading-xs" />บันทึก
              </button>
            </div>
            <p v-if="ops.length && !previewValid" class="text-xs opacity-60">กด "ดูผล" ก่อน แล้วจึงบันทึกได้ · แก้รายการแล้วต้องดูผลใหม่</p>
            <p v-else-if="previewValid && !reasonOk" class="text-xs text-warning">ใส่เหตุผลอย่างน้อย 3 ตัวอักษร</p>
          </div>
        </div>

        <!-- ผลที่จะเกิด -->
        <div v-if="preview" class="card border border-base-300 bg-base-100" data-test="preview-result">
          <div class="card-body gap-2 p-4">
            <h3 class="font-semibold">ผลที่จะเกิด</h3>
            <p v-if="!previewValid" class="text-xs text-warning">รายการเปลี่ยนหลังดูผล — กดดูผลใหม่</p>
            <div v-for="w in preview.warnings" :key="w" class="rounded-box bg-warning/15 px-2 py-1 text-xs">⚠ {{ w }}</div>
            <p v-if="!preview.rings.length" class="text-sm opacity-70">วงไม่เปลี่ยน</p>
            <div v-for="r in preview.rings" :key="`${r.code}:${r.status}`" class="rounded-box border border-base-300 p-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="badge badge-sm" :class="RING_STATUS_BADGE[r.status]">{{ RING_STATUS_LABEL[r.status] ?? r.status }}</span>
                <RouterLink v-if="r.id" :to="`/rings/${r.id}`" class="link link-hover font-mono text-sm font-semibold">{{ r.code }}</RouterLink>
                <span v-else class="font-mono text-sm font-semibold">{{ r.code }}</span>
                <span class="text-xs opacity-70">
                  <template v-if="r.previousTopoType && r.status !== 'new'">{{ TOPO_LABEL[r.previousTopoType] ?? r.previousTopoType }}</template>
                  <template v-if="r.status !== 'closed' && r.topoType && r.previousTopoType !== r.topoType"> → {{ TOPO_LABEL[r.topoType] ?? r.topoType }}</template>
                </span>
              </div>
              <div class="mt-1 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <p class="opacity-60">ก่อน</p>
                  <p v-if="!r.before.length" class="opacity-60">—</p>
                  <p
                    v-for="m in r.before" :key="`b:${m.deviceId}`" class="font-mono"
                    :class="{ 'line-through text-error': !r.after.some((x) => x.deviceId === m.deviceId) }"
                  >{{ memberText(m) }}</p>
                </div>
                <div>
                  <p class="opacity-60">หลัง</p>
                  <p v-if="!r.after.length" class="opacity-60">—</p>
                  <p
                    v-for="m in r.after" :key="`a:${m.deviceId}`" class="font-mono"
                    :class="{ 'font-semibold text-success': !r.before.some((x) => x.deviceId === m.deviceId) }"
                  >{{ memberText(m) }}</p>
                </div>
              </div>
            </div>
            <p v-if="preview.unchanged" class="text-xs opacity-60">วงอื่นที่ถูกคิดใหม่แต่ผลเหมือนเดิม {{ preview.unchanged }} วง</p>
          </div>
        </div>
      </aside>
    </div>

    <!-- ══ ประวัติ ══ -->
    <section class="mt-6">
      <div class="mb-2 flex flex-wrap items-center gap-3">
        <h3 class="font-semibold">ประวัติการแก้เส้น</h3>
        <label v-if="siteId" class="label cursor-pointer gap-2 py-0">
          <input v-model="historyAll" type="checkbox" class="checkbox checkbox-xs">
          <span class="label-text text-xs">ทุกสถานี</span>
        </label>
        <span v-if="historyLoading" class="loading loading-spinner loading-xs opacity-60" />
      </div>
      <p v-if="historyError" class="text-sm text-error">{{ historyError }}</p>
      <p v-else-if="!historyLoading && !batches.length" class="text-sm opacity-60">
        ยังไม่มีการแก้เส้น{{ siteId && !historyAll ? 'ที่แตะสถานีนี้' : '' }}
      </p>
      <div v-else class="overflow-x-auto">
        <table class="table table-sm">
          <thead>
            <tr><th>เมื่อ</th><th>ผู้แก้</th><th>รายการ</th><th>เหตุผล</th><th>สถานะ</th></tr>
          </thead>
          <tbody>
            <tr v-for="b in batches" :key="b.batchId" :class="{ 'opacity-60': b.revertedAt }" :data-test="`batch-${shortId(b.batchId)}`">
              <td class="whitespace-nowrap align-top text-xs">
                {{ formatDateTime(b.createdAt) }}
                <div class="font-mono opacity-50">ชุด {{ shortId(b.batchId) }}</div>
              </td>
              <td class="align-top text-xs">{{ b.createdBy ?? '—' }}</td>
              <td class="align-top">
                <p v-for="it in b.items" :key="it.id" class="whitespace-nowrap font-mono text-xs">
                  <span :class="it.action === 'add_link' ? 'text-success' : 'text-error'">{{ it.action === 'add_link' ? 'ต่อ' : 'ตัด' }}</span>
                  {{ it.aName ?? '?' }} ↔ {{ it.bName ?? '?' }}
                </p>
              </td>
              <td class="min-w-48 align-top text-xs">{{ b.reason }}</td>
              <td class="align-top text-xs">
                <template v-if="b.revertedAt">
                  ยกเลิกแล้ว {{ formatDateTime(b.revertedAt) }}<template v-if="b.revertedBy"> · {{ b.revertedBy }}</template>
                </template>
                <template v-else-if="b.canRevert">
                  <button
                    type="button" class="btn btn-xs" :class="confirmRevert === b.batchId ? 'btn-error' : 'btn-outline'"
                    :disabled="reverting !== null || ops.length > 0" @click="revert(b)"
                  >
                    <span v-if="reverting === b.batchId" class="loading loading-spinner loading-xs" />
                    {{ confirmRevert === b.batchId ? 'กดอีกครั้งเพื่อยืนยัน' : 'ยกเลิกชุดนี้' }}
                  </button>
                  <button v-if="confirmRevert === b.batchId" type="button" class="btn btn-ghost btn-xs" @click="confirmRevert = null">ไม่</button>
                  <p v-if="ops.length" class="mt-1 opacity-60">บันทึกหรือล้างรายการที่ค้างก่อน</p>
                </template>
                <span v-else class="opacity-70" :title="`ชุด ${b.blockedBy.map(shortId).join(', ')}`">
                  ใช้อยู่ · ต้องยกเลิกชุดที่ใหม่กว่าก่อน ({{ b.blockedBy.map(shortId).join(', ') }})
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ══ เลือกปลายทาง ══ -->
    <div v-if="picker" class="modal modal-open" @click.self="picker = null">
      <div class="modal-box max-w-xl" data-test="picker">
        <h3 class="text-lg font-semibold">
          {{ picker.mode === 'move' ? 'ย้ายเส้นไปที่…' : 'ต่อเส้นใหม่' }}
        </h3>
        <p class="mt-1 text-sm opacity-80">
          <span class="font-mono">{{ picker.cpe.cpeName }}</span>
          <template v-if="picker.mode === 'move' && picker.from"> — เลิกต่อกับ <span class="font-mono">{{ picker.from.name }}</span> แล้วต่อกับ…</template>
          <template v-else> ต่อกับ…</template>
        </p>
        <input
          v-model="pickTerm" type="search" class="input input-bordered input-sm mt-3 w-full"
          placeholder="รหัสสถานี ชื่อ CPE หรือชื่อโหนด เช่น CMI0072 · DN-CMI0072" autofocus data-test="picker-search"
        >
        <p v-if="pickError" class="mt-2 text-sm text-error">{{ pickError }}</p>
        <div class="mt-2 max-h-[50vh] overflow-y-auto">
          <div v-if="pickSearching" class="flex justify-center py-4"><span class="loading loading-spinner opacity-60" /></div>
          <template v-else>
            <p v-if="pickTerm.trim().length >= 2 && !pickCpes.length && !pickNodes.length" class="py-3 text-sm opacity-60">ไม่พบ</p>
            <p v-if="pickNodes.length" class="mt-2 text-xs font-medium opacity-60">โหนดชั้นบน</p>
            <ul v-if="pickNodes.length" class="menu p-0">
              <li v-for="n in pickNodes" :key="`n:${n.id}`">
                <button type="button" @click="chooseNode(n)">
                  <span class="badge badge-sm border-0 text-white" :style="{ background: levelColor(n.level) }">{{ levelShort(n.level) }}</span>
                  <span class="break-all font-mono text-sm">{{ n.nodeCode }}</span>
                </button>
              </li>
            </ul>
            <p v-if="pickCpes.length" class="mt-2 text-xs font-medium opacity-60">CPE</p>
            <ul v-if="pickCpes.length" class="menu p-0">
              <li v-for="c in pickCpes" :key="`c:${c.id}`">
                <button type="button" :disabled="c.id === picker.cpe.id" @click="chooseCpe(c)">
                  <span class="badge badge-sm badge-neutral">CPE</span>
                  <span class="font-mono text-sm">{{ c.cpeName }}</span>
                  <span class="text-xs opacity-60">{{ c.siteCode }}<template v-if="c.ringCode"> · วง {{ c.ringCode }}</template><template v-else> · ไม่อยู่ในวง</template></span>
                </button>
              </li>
            </ul>
          </template>
        </div>
        <div class="modal-action mt-3">
          <button type="button" class="btn btn-ghost btn-sm" @click="picker = null">ปิด</button>
        </div>
      </div>
    </div>
  </AppLayout>
</template>
