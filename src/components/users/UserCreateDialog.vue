<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import ProvincePicker from '@/components/common/ProvincePicker.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseField from '@/components/ui/BaseField.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import { errorMessage } from '@/lib/api'
import { ROLE_LABEL, type Role } from '@/lib/roles'
import { getCompanies, type CompanyOption } from '@/services/auth.api'
import { getPermissionGroups, type PermissionGroup } from '@/services/permissions.api'
import { createUser, type AdminUser } from '@/services/users.api'

/**
 * dev สร้างบัญชีให้เอง — ใช้สร้างบัญชีทดสอบ (ผู้ใช้ขอ 2026-12-03)
 *
 * BE (POST /users) เป็นคนบังคับว่าต้องเป็น dev และตรวจข้อมูลทุกช่องจริง ฝั่งนี้เช็คแค่
 * ช่องที่ BE จะตอบกลับด้วยข้อความกว้าง ๆ (บริษัท · จังหวัด) ให้บอกได้ตรงจุดก่อนส่ง
 * สร้างเสร็จแล้วโชว์ชื่อผู้ใช้ + รหัสผ่านให้คัดลอกไปล็อกอินทดสอบ — รหัสผ่านโชว์ครั้งเดียว
 * เพราะ BE เก็บแค่ค่า hash
 */
const props = defineProps<{
  /** role ที่ตั้งให้ได้ — มาจาก GET /users (dev = viewer/editor/admin) */
  assignable: Role[]
}>()
const emit = defineEmits<{ close: []; created: [AdminUser] }>()

const form = reactive({
  username: '', password: '', fullName: '', email: '', phone: '',
  companyId: '', role: (props.assignable[0] ?? 'viewer') as Role,
  status: 'active' as 'active' | 'pending', groupId: '',
})
const scope = ref<number[]>([])
const scopeAll = ref(false)
const showPassword = ref(false)

const companies = ref<CompanyOption[]>([])
const groups = ref<PermissionGroup[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)
const groupsError = ref<string | null>(null)

const busy = ref(false)
const error = ref<string | null>(null)
const created = ref<{ username: string; email: string; password: string; status: 'active' | 'pending' } | null>(null)
const copied = ref<string | null>(null)

onMounted(async () => {
  // กลุ่มสิทธิ์ไม่บังคับ — โหลดไม่ได้ก็ยังสร้างผู้ใช้ได้ ส่วนบริษัทบังคับ โหลดไม่ได้ = สร้างไม่ได้
  const [co, gr] = await Promise.allSettled([getCompanies(), getPermissionGroups()])
  if (co.status === 'fulfilled') companies.value = co.value
  else loadError.value = errorMessage(co.reason, 'โหลดรายชื่อหน่วยงานไม่สำเร็จ')
  if (gr.status === 'fulfilled') groups.value = gr.value
  else groupsError.value = errorMessage(gr.reason, 'โหลดกลุ่มสิทธิ์ไม่สำเร็จ')
  loading.value = false
})

/** ไม่มีตัวที่สับสนง่าย (0/O 1/l/I) เพราะต้องพิมพ์ตามบนมือถือบ่อย */
const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint32Array(12))
  form.password = Array.from(bytes, (n) => PASSWORD_CHARS[n % PASSWORD_CHARS.length]).join('')
  showPassword.value = true
}

function close() {
  if (!busy.value) emit('close')
}

async function submit() {
  error.value = null
  if (!form.companyId) {
    error.value = 'กรุณาเลือกหน่วยงาน / บริษัท'
    return
  }
  if (!scopeAll.value && !scope.value.length) {
    error.value = 'กรุณาเลือกจังหวัดที่ดูแลอย่างน้อย 1 จังหวัด หรือติ๊ก "ทุกจังหวัด"'
    return
  }

  busy.value = true
  try {
    const user = await createUser({
      username: form.username.trim().toLowerCase(),
      password: form.password,
      fullName: form.fullName.trim(),
      email: form.email.trim().toLowerCase(),
      phone: form.phone.trim(),
      companyId: Number(form.companyId),
      role: form.role,
      status: form.status,
      provinceScope: scopeAll.value ? null : scope.value,
      groupId: form.groupId ? Number(form.groupId) : null,
    })
    created.value = { username: user.username, email: user.email, password: form.password, status: user.status as 'active' | 'pending' }
    emit('created', user)
  } catch (err) {
    error.value = errorMessage(err, 'สร้างผู้ใช้ไม่สำเร็จ')
  } finally {
    busy.value = false
  }
}

/** สร้างอีกคน — ล้างเฉพาะช่องที่ต้องไม่ซ้ำ คงบริษัท/บทบาท/จังหวัด/สถานะ/กลุ่มไว้ */
function again() {
  Object.assign(form, { username: '', password: '', fullName: '', email: '', phone: '' })
  showPassword.value = false
  created.value = null
  copied.value = null
  error.value = null
}

async function copy(text: string, what: string) {
  await navigator.clipboard?.writeText(text)
  copied.value = what
}
</script>

<template>
  <div class="modal modal-open" @click.self="close">
    <div class="modal-box max-w-2xl">
      <!-- ── สร้างเสร็จแล้ว ── -->
      <template v-if="created">
        <h3 class="text-lg font-semibold">สร้างผู้ใช้แล้ว</h3>
        <div role="status" class="alert alert-success mt-3 text-sm">
          <span v-if="created.status === 'active'">บัญชีนี้เข้าสู่ระบบได้ทันที</span>
          <span v-else>บัญชีนี้อยู่ในรายการ "รออนุมัติ" — กดอนุมัติก่อนจึงเข้าสู่ระบบได้</span>
        </div>

        <dl class="mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-sm">
          <dt class="opacity-70">ชื่อผู้ใช้</dt>
          <dd><code class="rounded-field bg-base-200 px-2 py-1">{{ created.username }}</code></dd>
          <dd>
            <button type="button" class="btn btn-ghost btn-xs" @click="copy(created.username, 'username')">
              {{ copied === 'username' ? 'คัดลอกแล้ว' : 'คัดลอก' }}
            </button>
          </dd>
          <dt class="opacity-70">อีเมล</dt>
          <dd class="col-span-2 break-all">{{ created.email }}</dd>
          <dt class="opacity-70">รหัสผ่าน</dt>
          <dd><code class="rounded-field bg-base-200 px-2 py-1 break-all">{{ created.password }}</code></dd>
          <dd>
            <button type="button" class="btn btn-ghost btn-xs" @click="copy(created.password, 'password')">
              {{ copied === 'password' ? 'คัดลอกแล้ว' : 'คัดลอก' }}
            </button>
          </dd>
        </dl>
        <p class="mt-3 text-xs opacity-60">
          รหัสผ่านแสดงครั้งเดียว ปิดกล่องนี้แล้วดูอีกไม่ได้ (ระบบเก็บแค่ค่าที่เข้ารหัสแล้ว)
          ถ้าลืม ใช้ปุ่ม "ลิงก์รีเซ็ตรหัส" ในรายชื่อผู้ใช้
        </p>

        <div class="modal-action">
          <button type="button" class="btn btn-ghost" @click="again">สร้างอีกคน</button>
          <BaseButton @click="emit('close')">ปิด</BaseButton>
        </div>
      </template>

      <!-- ── ฟอร์ม ── -->
      <form v-else novalidate @submit.prevent="submit">
        <h3 class="text-lg font-semibold">สร้างผู้ใช้</h3>
        <p class="mt-1 text-sm opacity-70">
          เฉพาะ dev — ใช้สร้างบัญชีทดสอบ ไม่ผ่านหน้าสมัครและไม่ติดเพดานสมัคร 5 ครั้ง/ชั่วโมง
        </p>

        <div v-if="loading" class="mt-6 flex justify-center">
          <span class="loading loading-spinner opacity-60" />
        </div>

        <div v-else class="mt-4 flex flex-col gap-4">
          <div class="grid gap-4 sm:grid-cols-2">
            <BaseField
              v-model="form.username" label="ชื่อผู้ใช้" required autofocus autocomplete="off"
              :disabled="busy" hint="a-z 0-9 . _ - ยาว 3–64 ตัว"
            />
            <BaseField v-model="form.fullName" label="ชื่อ-นามสกุล" required autocomplete="off" :disabled="busy" />
            <BaseField
              v-model="form.email" label="อีเมล (ไม่บังคับ)" type="email" autocomplete="off" :disabled="busy"
              :placeholder="form.username ? `${form.username.trim().toLowerCase()}@r4.test` : 'ชื่อผู้ใช้@r4.test'"
              hint="เว้นว่าง = ระบบใช้ ชื่อผู้ใช้@r4.test"
            />
            <BaseField v-model="form.phone" label="เบอร์โทร (ไม่บังคับ)" type="tel" autocomplete="off" :disabled="busy" />
          </div>

          <div>
            <BaseField
              v-model="form.password" label="รหัสผ่าน" :type="showPassword ? 'text' : 'password'" required
              autocomplete="new-password" :disabled="busy" hint="อย่างน้อย 8 ตัว ห้ามเหมือนชื่อผู้ใช้หรืออีเมล"
            />
            <div class="mt-1 flex gap-2">
              <button type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="randomPassword">
                สุ่มรหัสผ่าน
              </button>
              <button type="button" class="btn btn-ghost btn-xs" @click="showPassword = !showPassword">
                {{ showPassword ? 'ซ่อน' : 'แสดง' }}
              </button>
            </div>
          </div>

          <div class="grid gap-4 sm:grid-cols-2">
            <BaseSelect v-model="form.companyId" label="หน่วยงาน / บริษัท" required :disabled="busy || !companies.length">
              <option value="" disabled>— เลือกหน่วยงาน / บริษัท —</option>
              <option v-for="co in companies" :key="co.id" :value="String(co.id)">
                {{ co.name ? `${co.code} — ${co.name}` : co.code }}
              </option>
            </BaseSelect>
            <BaseSelect v-model="form.role" label="บทบาท" :disabled="busy">
              <option v-for="r in props.assignable" :key="r" :value="r">{{ ROLE_LABEL[r] }}</option>
            </BaseSelect>
          </div>
          <p v-if="loadError" role="alert" class="-mt-2 text-xs text-error">{{ loadError }}</p>

          <BaseSelect
            v-if="!groupsError" v-model="form.groupId" label="กลุ่มสิทธิ์รายหน้า (ไม่บังคับ)" :disabled="busy"
          >
            <option value="">— ไม่อยู่กลุ่ม (ใช้ค่าตามบทบาท/บริษัท) —</option>
            <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option>
          </BaseSelect>
          <p v-else class="text-xs opacity-60">{{ groupsError }} — ตั้งกลุ่มภายหลังได้ที่หน้าสิทธิ์รายหน้า</p>

          <div>
            <p class="mb-2 text-sm font-medium">จังหวัดที่ดูแล</p>
            <ProvincePicker v-model:selected="scope" v-model:all="scopeAll" allow-all :disabled="busy" />
          </div>

          <div>
            <p class="mb-2 text-sm font-medium">สถานะ</p>
            <div class="join">
              <button
                type="button" class="btn btn-sm join-item" :class="form.status === 'active' && 'btn-active'"
                :disabled="busy" @click="form.status = 'active'"
              >
                ใช้งานได้ทันที
              </button>
              <button
                type="button" class="btn btn-sm join-item" :class="form.status === 'pending' && 'btn-active'"
                :disabled="busy" @click="form.status = 'pending'"
              >
                รออนุมัติ
              </button>
            </div>
            <p class="mt-1 text-xs opacity-60">
              {{ form.status === 'active'
                ? 'เข้าสู่ระบบได้เลย ระบบบันทึกว่าคุณเป็นผู้อนุมัติ'
                : 'ไปอยู่ในรายการรออนุมัติ — ใช้ทดสอบขั้นตอนอนุมัติ' }}
            </p>
          </div>

          <div v-if="error" role="alert" class="alert alert-error text-sm"><span>{{ error }}</span></div>
        </div>

        <div class="modal-action">
          <button type="button" class="btn btn-ghost" :disabled="busy" @click="close">ยกเลิก</button>
          <BaseButton type="submit" :loading="busy" :disabled="loading || !companies.length">สร้างผู้ใช้</BaseButton>
        </div>
      </form>
    </div>
  </div>
</template>
