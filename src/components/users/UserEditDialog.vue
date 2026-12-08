<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import ProvincePicker from '@/components/common/ProvincePicker.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseField from '@/components/ui/BaseField.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { errorMessage } from '@/lib/api'
import { randomPassword as makePassword } from '@/lib/random-password'
import { ROLE_LABEL, type Role } from '@/lib/roles'
import {
  getPermissionCompanies, getPermissionGroups, type PermissionCompany, type PermissionGroup,
} from '@/services/permissions.api'
import { approveUser, patchUser, type AccountEdits, type AdminUser } from '@/services/users.api'

/**
 * กล่องแก้ไข / ตรวจและอนุมัติผู้ใช้ (แยกออกจาก UsersView 2026-12-08)
 *
 * admin: บทบาท + จังหวัด (เหมือนเดิม)
 * dev: เพิ่มชื่อผู้ใช้ · อีเมล · ชื่อ-สกุล · เบอร์ · บริษัท · กลุ่มสิทธิ์ · ตั้งรหัสผ่านใหม่
 * (ผู้ใช้ตัดสิน 2026-12-08 — dev เท่านั้น) · ส่งเฉพาะช่องที่เปลี่ยน · BE เป็นคนบังคับสิทธิ์จริง
 * ตั้งรหัสใหม่แล้วโชว์ชื่อผู้ใช้ + รหัสให้คัดลอกครั้งเดียว แบบกล่องสร้างผู้ใช้
 */
const props = defineProps<{
  user: AdminUser
  /** role ที่ตั้งให้ได้ — มาจาก GET /users */
  assignable: Role[]
  isDev: boolean
}>()
const emit = defineEmits<{ close: []; saved: [user: AdminUser, message: string] }>()

const approving = computed(() => props.user.status === 'pending')

const role = ref<Role>(props.user.role)
const scope = ref<number[]>(props.user.provinceScope ?? [])
const scopeAll = ref(props.user.provinceScope === null)

// ── ช่องของ dev ──
const form = reactive({
  username: props.user.username,
  email: props.user.email,
  fullName: props.user.fullName ?? '',
  phone: props.user.phone ?? '',
  companyId: props.user.companyId === null ? '' : String(props.user.companyId),
  groupId: props.user.groupId === null ? '' : String(props.user.groupId),
  password: '',
})
const setPassword = ref(false)
const showPassword = ref(false)

const companies = ref<PermissionCompany[]>([])
const groups = ref<PermissionGroup[]>([])
const companiesError = ref<string | null>(null)
const groupsError = ref<string | null>(null)
const loadingLists = ref(props.isDev)

onMounted(async () => {
  if (!props.isDev) return
  // โหลดไม่ได้ = ช่องนั้นแก้ไม่ได้ (ไม่ส่งไป BE) แต่ช่องอื่นยังบันทึกได้
  const [co, gr] = await Promise.allSettled([getPermissionCompanies(), getPermissionGroups()])
  if (co.status === 'fulfilled') companies.value = co.value.companies
  else companiesError.value = errorMessage(co.reason, 'โหลดรายชื่อบริษัทไม่สำเร็จ')
  if (gr.status === 'fulfilled') groups.value = gr.value
  else groupsError.value = errorMessage(gr.reason, 'โหลดกลุ่มสิทธิ์ไม่สำเร็จ')
  loadingLists.value = false
})

const canPickCompany = computed(() => !loadingLists.value && !companiesError.value)
const canPickGroup = computed(() => !loadingLists.value && !groupsError.value)

/** เฉพาะช่องที่ต่างจากค่าเดิม — ช่องที่โหลดรายการไม่ได้ไม่ส่ง */
const accountEdits = computed<AccountEdits>(() => {
  if (!props.isDev) return {}
  const u = props.user
  const out: AccountEdits = {}
  const username = form.username.trim().toLowerCase()
  const email = form.email.trim().toLowerCase()
  const fullName = form.fullName.trim().replace(/\s+/g, ' ')
  const phone = form.phone.trim()
  if (username !== u.username) out.username = username
  if (email !== u.email) out.email = email
  if (fullName !== (u.fullName ?? '')) out.fullName = fullName
  if (phone !== (u.phone ?? '')) out.phone = phone
  const companyId = form.companyId ? Number(form.companyId) : null
  if (canPickCompany.value && companyId !== u.companyId) out.companyId = companyId
  const groupId = form.groupId ? Number(form.groupId) : null
  if (canPickGroup.value && groupId !== u.groupId) out.groupId = groupId
  if (setPassword.value && form.password) out.password = form.password
  return out
})

const warnings = computed(() => {
  const e = accountEdits.value
  const out: string[] = []
  if (e.username !== undefined || e.email !== undefined) {
    out.push('แจ้งเจ้าของบัญชีด้วย — ต้องเข้าสู่ระบบด้วยชื่อผู้ใช้/อีเมลใหม่')
  }
  if (e.companyId !== undefined || e.groupId !== undefined) {
    out.push('สิทธิ์การเข้าหน้าต่าง ๆ ของผู้ใช้นี้เปลี่ยนทันทีที่บันทึก')
  }
  if (setPassword.value) out.push('เจ้าของบัญชีจะถูกออกจากระบบทุกเครื่อง และลิงก์รีเซ็ตรหัสที่ส่งไปก่อนหน้าใช้ไม่ได้อีก')
  return out
})

function companyLabel(co: PermissionCompany) {
  const name = co.name ? `${co.code} — ${co.name}` : co.code
  return co.isActive ? name : `${name} (ปิดใช้งาน)`
}

function randomPassword() {
  form.password = makePassword()
  showPassword.value = true
}

function cancelPassword() {
  setPassword.value = false
  form.password = ''
  showPassword.value = false
}

const busy = ref(false)
const error = ref<string | null>(null)
/** ตั้งรหัสใหม่สำเร็จ — โชว์ให้คัดลอกครั้งเดียว ปิดแล้วค่อยแจ้งหน้ารายการ */
const done = ref<{ user: AdminUser; message: string; password: string } | null>(null)
const copied = ref<string | null>(null)

function close() {
  if (busy.value) return
  if (done.value) emit('saved', done.value.user, done.value.message)
  else emit('close')
}

async function submit() {
  error.value = null
  if (setPassword.value && !form.password) {
    error.value = 'กรอกรหัสผ่านใหม่ หรือกด "ไม่ตั้งรหัสใหม่"'
    return
  }
  if (!scopeAll.value && !scope.value.length) {
    error.value = 'กรุณาเลือกจังหวัดที่ดูแลอย่างน้อย 1 จังหวัด หรือติ๊ก "ทุกจังหวัด"'
    return
  }

  const account = accountEdits.value
  const provinceScope = scopeAll.value ? null : scope.value
  busy.value = true
  try {
    const user = approving.value
      ? await approveUser(props.user.id, role.value, provinceScope, account)
      : await patchUser(props.user.id, { ...account, role: role.value, provinceScope })
    const message = approving.value ? `อนุมัติ ${user.username} แล้ว` : `บันทึกการแก้ไข ${user.username} แล้ว`
    if (account.password) done.value = { user, message, password: account.password }
    else emit('saved', user, message)
  } catch (err) {
    error.value = errorMessage(err, 'บันทึกไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

async function copy(text: string, what: string) {
  await navigator.clipboard?.writeText(text)
  copied.value = what
}
</script>

<template>
  <div class="modal modal-open" @click.self="close">
    <div class="modal-box" :class="isDev ? 'max-w-2xl' : 'max-w-lg'">
      <!-- ── ตั้งรหัสใหม่แล้ว ── -->
      <template v-if="done">
        <h3 class="text-lg font-semibold">ตั้งรหัสผ่านใหม่แล้ว</h3>
        <div role="status" class="alert alert-success mt-3 text-sm">
          <span>{{ done.message }} — เซสชันเดิมของบัญชีนี้ถูกตัดออกทุกเครื่องแล้ว</span>
        </div>
        <dl class="mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-sm">
          <dt class="opacity-70">ชื่อผู้ใช้</dt>
          <dd><code class="rounded-field bg-base-200 px-2 py-1" data-testid="done-username">{{ done.user.username }}</code></dd>
          <dd>
            <button type="button" class="btn btn-ghost btn-xs" @click="copy(done.user.username, 'username')">
              {{ copied === 'username' ? 'คัดลอกแล้ว' : 'คัดลอก' }}
            </button>
          </dd>
          <dt class="opacity-70">รหัสผ่าน</dt>
          <dd><code class="rounded-field bg-base-200 px-2 py-1 break-all" data-testid="done-password">{{ done.password }}</code></dd>
          <dd>
            <button type="button" class="btn btn-ghost btn-xs" @click="copy(done.password, 'password')">
              {{ copied === 'password' ? 'คัดลอกแล้ว' : 'คัดลอก' }}
            </button>
          </dd>
        </dl>
        <p class="mt-3 text-xs opacity-60">
          รหัสผ่านแสดงครั้งเดียว ปิดกล่องนี้แล้วดูอีกไม่ได้ (ระบบเก็บแค่ค่าที่เข้ารหัสแล้ว)
        </p>
        <div class="modal-action">
          <BaseButton @click="close">ปิด</BaseButton>
        </div>
      </template>

      <!-- ── ฟอร์ม ── -->
      <form v-else novalidate @submit.prevent="submit">
        <h3 class="text-lg font-semibold">{{ approving ? 'ตรวจและอนุมัติ' : 'แก้ไขผู้ใช้' }}</h3>
        <p class="mt-1 text-sm opacity-70">
          {{ user.fullName ?? user.username }} · {{ user.email }}
          <template v-if="user.phone"> · {{ user.phone }}</template>
        </p>
        <p v-if="!isDev" class="mt-1 text-sm">
          บริษัท: <span class="font-medium">{{ user.company ?? 'ยังไม่มีบริษัท' }}</span>
          <span class="text-xs opacity-60"> — ข้อมูลบัญชีและบริษัทแก้ได้เฉพาะ dev</span>
        </p>

        <p v-if="approving" class="mt-3 text-xs opacity-60">
          จังหวัดด้านล่างคือค่าที่ผู้สมัครติ๊กมาเอง ถือเป็นคำขอ — แก้ให้ตรงกับความจริงก่อนอนุมัติได้
        </p>

        <div class="mt-4 flex flex-col gap-4">
          <!-- ── ข้อมูลบัญชี (dev) ── -->
          <section v-if="isDev" class="flex flex-col gap-4" data-testid="account-section">
            <div class="grid gap-4 sm:grid-cols-2">
              <BaseField
                v-model="form.username" label="ชื่อผู้ใช้" required autocomplete="off" :disabled="busy"
                hint="a-z 0-9 . _ - ยาว 3–64 ตัว"
              />
              <BaseField v-model="form.fullName" label="ชื่อ-นามสกุล" required autocomplete="off" :disabled="busy" />
              <BaseField v-model="form.email" label="อีเมล" type="email" required autocomplete="off" :disabled="busy" />
              <BaseField
                v-model="form.phone" label="เบอร์โทร" type="tel" autocomplete="off" :disabled="busy"
                hint="เว้นว่าง = ไม่มีเบอร์"
              />
            </div>

            <div class="grid gap-4 sm:grid-cols-2">
              <BaseSelect v-model="form.companyId" label="หน่วยงาน / บริษัท" :disabled="busy || !canPickCompany">
                <option value="">— ไม่มีบริษัท —</option>
                <option v-for="co in companies" :key="co.id" :value="String(co.id)">{{ companyLabel(co) }}</option>
              </BaseSelect>
              <BaseSelect v-model="form.groupId" label="กลุ่มสิทธิ์รายหน้า" :disabled="busy || !canPickGroup">
                <option value="">— ไม่อยู่กลุ่ม (ใช้ค่าตามบทบาท/บริษัท) —</option>
                <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option>
              </BaseSelect>
            </div>
            <p v-if="companiesError || groupsError" role="alert" class="-mt-2 text-xs text-error">
              {{ [companiesError, groupsError].filter(Boolean).join(' · ') }} — ช่องนั้นจะไม่ถูกแก้
            </p>
          </section>

          <BaseSelect v-model="role" label="บทบาท" :disabled="busy">
            <option v-for="r in assignable" :key="r" :value="r">{{ ROLE_LABEL[r] }}</option>
            <!-- role ปัจจุบันอาจสูงกว่าที่เราแต่งตั้งได้ ต้องมีให้เห็นไม่งั้น select จะว่าง -->
            <option v-if="!assignable.includes(user.role)" :value="user.role" disabled>
              {{ ROLE_LABEL[user.role] }} (แก้ไม่ได้)
            </option>
          </BaseSelect>

          <div>
            <p class="mb-2 text-sm font-medium">จังหวัดที่ดูแล</p>
            <ProvincePicker v-model:selected="scope" v-model:all="scopeAll" allow-all :disabled="busy" />
          </div>

          <!-- ── รหัสผ่าน (dev) ── -->
          <div v-if="isDev">
            <button
              v-if="!setPassword" type="button" class="btn btn-outline btn-sm" :disabled="busy"
              data-testid="set-password" @click="setPassword = true"
            >
              ตั้งรหัสผ่านใหม่
            </button>
            <template v-else>
              <BaseField
                v-model="form.password" label="รหัสผ่านใหม่" :type="showPassword ? 'text' : 'password'" required
                autocomplete="new-password" :disabled="busy" hint="อย่างน้อย 8 ตัว ห้ามเหมือนชื่อผู้ใช้หรืออีเมล"
              />
              <div class="mt-1 flex flex-wrap gap-2">
                <button type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="randomPassword">
                  สุ่มรหัสผ่าน
                </button>
                <button type="button" class="btn btn-ghost btn-xs" @click="showPassword = !showPassword">
                  {{ showPassword ? 'ซ่อน' : 'แสดง' }}
                </button>
                <button type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="cancelPassword">
                  ไม่ตั้งรหัสใหม่
                </button>
              </div>
            </template>
          </div>

          <div v-if="warnings.length" role="status" class="alert alert-warning text-sm" data-testid="edit-warnings">
            <ul class="list-inside list-disc">
              <li v-for="w in warnings" :key="w">{{ w }}</li>
            </ul>
          </div>
          <div v-if="error" role="alert" class="alert alert-error text-sm"><span>{{ error }}</span></div>
        </div>

        <div class="modal-action">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="close">ยกเลิก</button>
          <BaseButton type="submit" :loading="busy" :disabled="loadingLists">
            {{ approving ? 'อนุมัติ' : 'บันทึก' }}
          </BaseButton>
        </div>
      </form>
    </div>
  </div>
</template>
