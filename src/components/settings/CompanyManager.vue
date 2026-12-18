<script setup lang="ts">
import { ref } from 'vue'
import PageToggleTable from '@/components/settings/PageToggleTable.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { errorMessage } from '@/lib/api'
import type { PageDef } from '@/lib/pages'
import {
  createPermissionCompany, updatePermissionCompany,
  type PageMap, type PermissionCompany,
} from '@/services/permissions.api'

/**
 * แท็บ "บริษัท" ในหน้าสิทธิ์รายหน้า (dev เท่านั้น)
 *
 * - รายชื่อบริษัท = ตัวเลือกใน dropdown หน้าสมัคร (เฉพาะที่เปิดใช้งาน)
 * - หน้าของบริษัท = ชั้นสิทธิ์ใต้กลุ่มและรายคน (ลำดับใน BE src/auth/pages.ts)
 *   หน้าที่ไม่ได้ตั้ง: บริษัทผู้คุมงาน (seesAll) = ตาม role · บริษัทอื่น = ปิด
 * - ไม่มีลบ เพราะผู้ใช้อ้างบริษัทอยู่ — ปิดใช้งานแทน (หายจากหน้าสมัคร คนเดิมใช้ได้ตามปกติ)
 *
 * บันทึกแล้ว emit 'saved' ให้หน้าแม่โหลดใหม่ทั้งหน้า เพราะผลจริงในแท็บผู้ใช้เปลี่ยนตาม
 */
const props = defineProps<{
  pages: PageDef[]
  companies: PermissionCompany[]
  /** ผู้ใช้ที่ยังไม่มีบริษัท */
  unassigned: number
}>()

const emit = defineEmits<{ saved: [message: string] }>()

type Draft = {
  /** 0 = บริษัทใหม่ */
  id: number
  code: string
  name: string
  seesAll: boolean
  isActive: boolean
  sortOrder: number
  pages: PageMap
}

const draft = ref<Draft | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)

function summarize(c: PermissionCompany): string {
  const v = Object.values(c.pages)
  const off = v.filter((x) => !x).length
  const on = v.filter((x) => x).length
  if (!c.seesAll) return on ? `เปิด ${on} หน้า · ที่เหลือปิด` : 'ยังไม่ได้เปิดหน้าไหน'
  if (!off && !on) return 'ไม่ได้ตั้งหน้า (ทุกหน้าตาม role)'
  return [off ? `ปิด ${off} หน้า` : '', on ? `เปิด ${on} หน้า` : ''].filter(Boolean).join(' · ')
}

function newCompany() {
  error.value = null
  const nextOrder = Math.max(0, ...props.companies.map((c) => c.sortOrder)) + 1
  draft.value = { id: 0, code: '', name: '', seesAll: false, isActive: true, sortOrder: nextOrder, pages: {} }
}

function edit(c: PermissionCompany) {
  error.value = null
  draft.value = {
    id: c.id, code: c.code, name: c.name ?? '', seesAll: c.seesAll, isActive: c.isActive,
    sortOrder: c.sortOrder, pages: { ...c.pages },
  }
}

async function save() {
  const d = draft.value
  if (!d) return
  busy.value = true
  error.value = null
  try {
    const body = {
      code: d.code, name: d.name.trim() || null, seesAll: d.seesAll, isActive: d.isActive,
      sortOrder: Number(d.sortOrder) || 0, pages: d.pages,
    }
    if (d.id === 0) await createPermissionCompany(body)
    else await updatePermissionCompany(d.id, body)
    const code = d.code.trim().toUpperCase()
    draft.value = null
    emit('saved', d.id === 0 ? `เพิ่มบริษัท ${code} แล้ว` : `บันทึกบริษัท ${code} แล้ว — มีผลกับผู้ใช้ของบริษัทนี้ทันที`)
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกบริษัทไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function toggleActive(c: PermissionCompany) {
  busy.value = true
  error.value = null
  try {
    await updatePermissionCompany(c.id, { isActive: !c.isActive })
    emit('saved', c.isActive
      ? `ปิดใช้งาน ${c.code} แล้ว — ไม่โชว์ในหน้าสมัคร ผู้ใช้เดิมใช้งานได้ตามปกติ`
      : `เปิดใช้งาน ${c.code} แล้ว — โชว์ในหน้าสมัครแล้ว`)
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm text-base-content/70">
        รายชื่อนี้คือตัวเลือกในหน้าสมัคร · หน้าที่ไม่ได้ตั้ง = ปิด (ยกเว้นบริษัทผู้คุมงาน = เข้าได้ตาม role) ·
        ตั้งรายคนและกลุ่มชนะค่าของบริษัทเสมอ
      </p>
      <button v-if="!draft" type="button" class="btn btn-primary btn-sm" :disabled="busy" @click="newCompany">
        + เพิ่มบริษัท
      </button>
    </div>

    <div v-if="unassigned" role="status" class="alert alert-warning text-sm">
      <span>มีผู้ใช้ {{ unassigned }} คนยังไม่มีบริษัท — ตั้งได้ที่แท็บผู้ใช้</span>
    </div>
    <div v-if="error && !draft" role="alert" class="alert alert-error text-sm">{{ error }}</div>

    <!-- ตัวแก้บริษัท -->
    <div v-if="draft" class="card border border-primary/40 bg-base-100">
      <div class="card-body gap-4 p-4">
        <h2 class="font-semibold">{{ draft.id === 0 ? 'เพิ่มบริษัท' : `แก้บริษัท ${draft.code}` }}</h2>
        <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_6rem]">
          <label class="form-control flex flex-col">
            <span class="label-text mb-1 text-sm font-medium">รหัส (โชว์ใน dropdown)</span>
            <input
              v-model="draft.code" type="text" maxlength="32" class="input input-bordered input-sm uppercase"
              placeholder="เช่น WW" :disabled="busy"
            >
          </label>
          <label class="form-control flex flex-col">
            <span class="label-text mb-1 text-sm font-medium">ชื่อเต็ม (ไม่บังคับ)</span>
            <input v-model="draft.name" type="text" maxlength="128" class="input input-bordered input-sm" :disabled="busy">
          </label>
          <label class="form-control flex flex-col">
            <span class="label-text mb-1 text-sm font-medium">ลำดับ</span>
            <input v-model.number="draft.sortOrder" type="number" min="0" max="9999" class="input input-bordered input-sm" :disabled="busy">
          </label>
        </div>

        <div class="flex flex-col gap-2">
          <label class="flex cursor-pointer items-start gap-2">
            <input v-model="draft.isActive" type="checkbox" class="checkbox checkbox-sm mt-0.5" :disabled="busy">
            <span class="text-sm">
              เปิดใช้งาน
              <span class="block text-xs text-base-content/60">ปิด = ไม่โชว์ในหน้าสมัคร ผู้ใช้เดิมของบริษัทนี้ยังใช้งานได้ตามปกติ</span>
            </span>
          </label>
          <label class="flex cursor-pointer items-start gap-2">
            <input v-model="draft.seesAll" type="checkbox" class="checkbox checkbox-sm mt-0.5" :disabled="busy">
            <span class="text-sm">
              ผู้คุมงาน — เห็นงานและผู้ใช้ของทุกบริษัท
              <span class="block text-xs text-base-content/60">มีผลกับบันทึกงาน Before / After (Track#B) แล้ว (บริษัทอื่นเห็นเฉพาะงานของตัวเอง) · งานสำรวจ / OLT Bot ตามมาทีหลัง · Admin จัดการผู้ใช้ได้ทุกบริษัท (บริษัทอื่นเฉพาะคนของตัวเอง) · หน้าที่ไม่ได้ตั้งเข้าได้ตาม role (บริษัทอื่นปิด)</span>
            </span>
          </label>
        </div>

        <p class="text-xs text-base-content/60">
          "เปิด" ไม่ทำให้ใครเข้าหน้าที่เกิน role ของตัวเองได้ · engineer ที่ต้องเห็นหน้าเพิ่มจากบริษัท ให้เปิดรายคนที่แท็บผู้ใช้
        </p>
        <PageToggleTable
          v-model="draft.pages" :pages="pages" :unset-label="draft.seesAll ? 'ตาม role' : 'ไม่ตั้ง (ปิด)'" :disabled="busy"
        />

        <div v-if="error" role="alert" class="alert alert-error text-sm">{{ error }}</div>
        <div class="flex justify-end gap-2">
          <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="draft = null">ยกเลิก</button>
          <BaseButton size="sm" :loading="busy" :disabled="!draft.code.trim()" @click="save">บันทึกบริษัท</BaseButton>
        </div>
      </div>
    </div>

    <div v-if="!companies.length && !draft" class="card border border-base-300 bg-base-100">
      <div class="card-body text-sm text-base-content/70">ยังไม่มีบริษัท — หน้าสมัครจะเลือกบริษัทไม่ได้</div>
    </div>

    <div
      v-for="c in companies" :key="c.id"
      class="card border border-base-300 bg-base-100" :class="{ 'opacity-60': !c.isActive }"
    >
      <div class="card-body flex-row flex-wrap items-center justify-between gap-3 p-4">
        <div class="min-w-0">
          <p class="flex flex-wrap items-center gap-1.5 font-medium">
            {{ c.code }}
            <span v-if="c.name" class="font-normal text-base-content/70">{{ c.name }}</span>
            <span class="badge badge-ghost badge-sm whitespace-nowrap">{{ c.memberCount }} คน</span>
            <span v-if="c.seesAll" class="badge badge-info badge-sm whitespace-nowrap">ผู้คุมงาน</span>
            <span v-if="!c.isActive" class="badge badge-sm whitespace-nowrap">ปิดใช้งาน</span>
          </p>
          <p class="text-xs text-base-content/60">{{ summarize(c) }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="edit(c)">แก้ไข</button>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="toggleActive(c)">
            {{ c.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
