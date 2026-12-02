<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { errorMessage } from '@/lib/api'
import {
  createRepairType, listRepairTypes, REF_KIND_LABEL, updateRepairType,
  type RefKind, type RepairJobType,
} from '@/services/repairs.api'

/**
 * จัดการประเภทงาน (admin ขึ้นไป) — เปิดจากหน้า /repairs
 * ไม่มีลบ: รายการเก่าอ้างประเภทอยู่ ใช้ "ปิดใช้งาน" แทน (หายจากตัวเลือกตอนสร้างใหม่ รายการเดิมยังแสดงชื่อ)
 * ชนิดเลขอ้างอิงเปลี่ยนได้เฉพาะประเภทที่ยังไม่มีรายการใช้ (BE ตรวจซ้ำ)
 */
const emit = defineEmits<{ close: []; changed: [] }>()

type Draft = { id: number; name: string; refKind: RefKind; sortOrder: number }

const types = ref<RepairJobType[]>([])
const loading = ref(true)
const busy = ref(false)
const error = ref<string | null>(null)
const draft = ref<Draft | null>(null)
let changed = false

const activeCount = computed(() => types.value.filter((t) => t.isActive).length)
const editing = computed(() => (draft.value && draft.value.id ? types.value.find((t) => t.id === draft.value!.id) ?? null : null))
/** ชนิดเลขอ้างอิงล็อกเมื่อมีรายการใช้แล้ว */
const refLocked = computed(() => (editing.value?.jobCount ?? 0) > 0)

async function load() {
  loading.value = true
  error.value = null
  try {
    types.value = await listRepairTypes()
  } catch (err) {
    error.value = errorMessage(err, 'โหลดประเภทงานไม่สำเร็จ')
  } finally {
    loading.value = false
  }
}
onMounted(load)

function startNew() {
  const next = Math.max(0, ...types.value.map((t) => t.sortOrder)) + 10
  draft.value = reactive<Draft>({ id: 0, name: '', refKind: 'ticket', sortOrder: next })
  error.value = null
}

function edit(t: RepairJobType) {
  draft.value = reactive<Draft>({ id: t.id, name: t.name, refKind: t.refKind, sortOrder: t.sortOrder })
  error.value = null
}

async function save() {
  const d = draft.value
  if (!d) return
  const name = d.name.trim()
  if (!name) { error.value = 'กรุณาตั้งชื่อประเภทงาน'; return }
  busy.value = true
  error.value = null
  try {
    if (d.id === 0) await createRepairType({ name, refKind: d.refKind, sortOrder: Number(d.sortOrder) || 0 })
    else {
      const patch: Parameters<typeof updateRepairType>[1] = { name, sortOrder: Number(d.sortOrder) || 0 }
      if (!refLocked.value) patch.refKind = d.refKind
      await updateRepairType(d.id, patch)
    }
    changed = true
    draft.value = null
    await load()
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function toggleActive(t: RepairJobType) {
  busy.value = true
  error.value = null
  try {
    await updateRepairType(t.id, { isActive: !t.isActive })
    changed = true
    await load()
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

function close() {
  if (busy.value) return
  if (changed) emit('changed')
  emit('close')
}
</script>

<template>
  <div class="modal modal-open" @click.self="close">
    <div class="modal-box flex max-w-2xl flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-lg font-semibold">ประเภทงาน</h3>
        <button v-if="!draft" type="button" class="btn btn-primary btn-sm" :disabled="busy || loading" @click="startNew">+ เพิ่มประเภท</button>
      </div>
      <p class="text-sm text-base-content/70">
        แต่ละประเภทกำหนดว่าเลขอ้างอิงเป็น Ticket (ขึ้นต้น TT / INC) หรือ Plan Work (CR / CRQ + ตัวเลข 12 หลัก) ·
        ทุกประเภทใช้เกณฑ์รูปและวิดีโอเดียวกัน · ไม่มีลบ ใช้ปิดใช้งานแทน
      </p>

      <div v-if="error" role="alert" class="alert alert-error text-sm"><span>{{ error }}</span></div>

      <div v-if="draft" class="card border border-primary/40 bg-base-100">
        <div class="card-body gap-3 p-4">
          <h4 class="font-semibold">{{ draft.id === 0 ? 'เพิ่มประเภทงาน' : `แก้ ${editing?.name ?? ''}` }}</h4>
          <div class="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_6rem]">
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">ชื่อ</span>
              <input v-model="draft.name" type="text" maxlength="100" class="input input-bordered input-sm w-full" placeholder="เช่น งาน PM ตามแผน" :disabled="busy">
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">เลขอ้างอิง</span>
              <select v-model="draft.refKind" class="select select-bordered select-sm w-full" :disabled="busy || refLocked">
                <option v-for="(label, k) in REF_KIND_LABEL" :key="k" :value="k">{{ label }}</option>
              </select>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm font-medium">ลำดับ</span>
              <input v-model.number="draft.sortOrder" type="number" min="0" max="9999" class="input input-bordered input-sm w-full" :disabled="busy">
            </label>
          </div>
          <p v-if="refLocked" class="text-xs text-base-content/60">
            มีรายการใช้ประเภทนี้แล้ว {{ editing?.jobCount }} รายการ — เปลี่ยนชนิดเลขอ้างอิงไม่ได้ (ถ้าต้องการให้สร้างประเภทใหม่)
          </p>
          <div class="flex justify-end gap-2">
            <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="draft = null; error = null">ยกเลิก</button>
            <BaseButton size="sm" :loading="busy" :disabled="!draft.name.trim()" @click="save">บันทึก</BaseButton>
          </div>
        </div>
      </div>

      <div v-if="loading" class="flex justify-center py-6"><span class="loading loading-spinner opacity-60" /></div>
      <ul v-else class="flex flex-col gap-2">
        <li
          v-for="t in types" :key="t.id"
          class="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 px-3 py-2"
          :class="{ 'opacity-60': !t.isActive }"
        >
          <div class="min-w-0">
            <p class="flex flex-wrap items-center gap-1.5 font-medium">
              {{ t.name }}
              <span class="badge badge-ghost badge-sm whitespace-nowrap">{{ REF_KIND_LABEL[t.refKind] }}</span>
              <span v-if="!t.isActive" class="badge badge-sm whitespace-nowrap">ปิดใช้งาน</span>
            </p>
            <p class="text-xs text-base-content/60">{{ t.jobCount ?? 0 }} รายการ · ลำดับ {{ t.sortOrder }}</p>
          </div>
          <div class="flex flex-wrap gap-1">
            <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="edit(t)">แก้ไข</button>
            <button
              type="button" class="btn btn-ghost btn-sm" :disabled="busy || (t.isActive && activeCount <= 1)"
              :title="t.isActive && activeCount <= 1 ? 'ต้องเหลือประเภทที่เปิดใช้อย่างน้อย 1 ประเภท' : undefined"
              @click="toggleActive(t)"
            >
              {{ t.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน' }}
            </button>
          </div>
        </li>
      </ul>

      <div class="modal-action mt-0">
        <button type="button" class="btn btn-ghost" :disabled="busy" @click="close">ปิด</button>
      </div>
    </div>
  </div>
</template>
