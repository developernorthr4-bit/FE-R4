import type { Component } from 'vue'
import {
  BatteryCharging,
  Bot,
  Cable,
  CalendarClock,
  Camera,
  ClipboardCheck,
  FileUp,
  KeyRound,
  ListChecks,
  MapPin,
  MapPinned,
  Medal,
  Network,
  NotebookPen,
  RadioTower,
  Route,
  ScanSearch,
  Settings,
  Ticket,
  Unlink,
  Users,
  Waypoints,
  Wrench,
} from 'lucide-vue-next'
import type { ActionKey } from './actions'
import type { Role } from './roles'

/**
 * ทะเบียนโมดูลของระบบ — แหล่งความจริงชุดเดียวของ "ระบบนี้มีงานอะไรบ้าง"
 *
 * ทั้งการ์ดบนหน้าหลักและปุ่มบนแถบด้านบนอ่านจากไฟล์นี้ที่เดียว
 * เพิ่มงานใหม่ = เพิ่มหนึ่งรายการที่นี่ ไม่ต้องไปแก้ Home.vue กับ AppLayout.vue
 * ให้ตรงกันเอง ซึ่งเป็นงานที่ลืมง่ายและอาการที่ได้คือโมดูลโผล่บนเมนูแต่ไม่มีการ์ด
 *
 * ที่สำคัญกว่านั้นคือ `action` / `min` — ถ้าแยกรายการเป็นสองชุด กติกาสิทธิ์จะถูกเขียนซ้ำ
 * แล้ววันหนึ่งจะตั้งไม่ตรงกัน ซึ่งกลายเป็นเรื่องสิทธิ์ ไม่ใช่แค่เรื่องหน้าตา
 *
 * ⚠️ นี่เป็นแค่การซ่อนสิ่งที่กดไปก็ไม่ผ่าน — router.beforeEach กันที่ route
 * และ BE ตรวจซ้ำทุก endpoint เสมอ
 */

export type ModuleGroup = 'daily' | 'data' | 'system' | 'track#b' | 'track#c'

export type AppModule = {
  to: string
  label: string
  /** บรรทัดเดียวใต้ชื่อบนการ์ด — บอกว่า "เข้าไปแล้วทำอะไรได้" ไม่ใช่ขยายความชื่อ */
  description: string
  group: ModuleGroup
  /** ไอคอนจาก lucide-vue-next — สีมาจากกลุ่ม (GROUP_TONE) ไม่ได้ตั้งรายโมดูล */
  icon: Component
  /** ทำสิ่งนี้ไม่ได้ = ไม่เรนเดอร์ทั้งการ์ดและปุ่มบนเมนู — ต้องตรงกับ meta.action ของเส้นทาง `to` */
  action?: ActionKey
  /** บทบาทขั้นต่ำ — ใช้เฉพาะหน้าที่เป็นของ dev เสมอ (ตั้งค่าระบบ / สิทธิ์รายหน้า) นอกนั้นใช้ action */
  min?: Role
  /**
   * ปักหมุดไว้บนแถบด้านบนด้วยหรือไม่
   *
   * นี่คือตัวที่ทำให้แถบบนไม่ยาวขึ้นเรื่อย ๆ ตามจำนวนงาน — การ์ดขึ้นทุกโมดูล
   * แต่แถบบนขึ้นเฉพาะที่ปักหมุด เพิ่มโมดูลที่ 20 แถบบนก็ยังเท่าเดิม
   */
  nav?: boolean
  /**
   * ไฮไลต์เมนูเฉพาะตอนอยู่ path นี้เป๊ะ ๆ
   *
   * ต้องมีเพราะ RouterLink ถือว่า /sites ยังใช้งานอยู่เมื่ออยู่ที่ /sites/manage
   * (เทียบแบบ prefix) แล้วเมนูจะสว่างพร้อมกันสองอัน
   * ส่วน /surveys ไม่ต้อง — อยู่ที่ /surveys/new แล้ว งานสำรวจ สว่างถือว่าถูก
   * เพราะเป็นหน้าลูกของมันจริง ๆ ไม่ใช่คนละงาน
   */
  exact?: boolean
  /** ยังไม่ได้ทำ — การ์ดขึ้นแบบจางและกดไม่ได้ คนละเรื่องกับ action/min ที่ไม่ขึ้นเลย */
  soon?: boolean
  /** สิทธิ์รายหน้า — ต้องตรงกับ meta.page ของเส้นทาง `to` ไม่ตั้ง = ไม่คุม (เช่น settings ของ dev) */
  page?: string
}

export const MODULE_GROUPS: { key: ModuleGroup; label: string }[] = [
  { key: 'daily', label: 'งานประจำวัน' },
  { key: 'data', label: 'ข้อมูลหลัก' },
  { key: 'track#b', label: 'Track#B' },
  { key: 'track#c', label: "Track#C"},
  { key: 'system', label: 'ระบบ' },
]

/**
 * สีประจำกลุ่ม — ผู้ใช้เลือกแยกสีตามกลุ่ม (ไม่ใช่รายโมดูล) เพื่อไม่ให้หน้าหลักดูรก · Track#B ส้มอำพัน เพิ่ม 2026-12-01
 *
 * ต้องเขียนชื่อคลาสเต็มทุกตัว ห้ามประกอบสตริงเอง (`text-grp-${key}`)
 * เพราะ Tailwind หาคลาสจากข้อความในไฟล์ตอน build คลาสที่ประกอบตอน runtime จะไม่ถูกสร้าง
 * ค่าสีจริงอยู่ที่ index.css (--color-grp-*) ทั้งธีมสว่างและมืด
 */
export const GROUP_TONE: Record<ModuleGroup, { text: string; tile: string; hover: string; dot: string }> = {
  daily: { text: 'text-grp-daily', tile: 'bg-grp-daily/12 text-grp-daily', hover: 'hover:border-grp-daily', dot: 'bg-grp-daily' },
  data: { text: 'text-grp-data', tile: 'bg-grp-data/12 text-grp-data', hover: 'hover:border-grp-data', dot: 'bg-grp-data' },
  'track#b': { text: 'text-grp-trackb', tile: 'bg-grp-trackb/12 text-grp-trackb', hover: 'hover:border-grp-trackb', dot: 'bg-grp-trackb' },
  'track#c': { text: 'text-grp-track', tile: 'bg-grp-track/12 text-grp-track', hover: 'hover:border-grp-track', dot: 'bg-grp-track' },
  system: { text: 'text-grp-system', tile: 'bg-grp-system/12 text-grp-system', hover: 'hover:border-grp-system', dot: 'bg-grp-system' },
}

export const MODULES: AppModule[] = [
  {
    to: '/event-log',
    icon: NotebookPen,
    page: 'event-log',
    label: 'บันทึก Event',
    description: 'บันทึกเหตุการณ์รายวัน 15 จังหวัด และ Dashboard สรุปรายสัปดาห์ จันทร์ – อาทิตย์',
    group: 'daily',
    nav: true,
  },
  {
    to: '/maintenance',
    icon: ClipboardCheck,
    page: 'maintenance',
    label: 'งาน PM',
    description: 'ทะเบียนตู้และแบตเตอรี่ทั้งภาค พร้อมผลตรวจรายปีงบ',
    group: 'daily',
    nav: true,
  },
  {
    to: '/sites',
    icon: MapPin,
    page: 'sites',
    label: 'แผนที่สถานี',
    description: 'หมุดสถานีทั้งภาค กรองตามจังหวัด ค่าย และย่านความถี่',
    group: 'data',
    exact: true,
  },
  {
    to: '/sites/manage',
    icon: RadioTower,
    page: 'sites-manage',
    label: 'จัดการสถานี',
    description: 'เพิ่ม แก้ไข ลบสถานี พร้อมตู้ อุปกรณ์ และแบตเตอรี่ในแต่ละแห่ง',
    group: 'data',
  },
  {
    to: '/rings',
    icon: Waypoints,
    page: 'rings',
    label: 'วงสื่อสัญญาณ',
    description: 'สถานีอยู่วงไหน ใครอยู่ในวงเดียวกัน และต้นทางของวงคือโหนดไหน',
    group: 'data',
    exact: true,
  },
  {
    to: '/online/map',
    icon: Network,
    page: 'online-map',
    label: 'แผนที่โครงข่าย online',
    description: 'สถานี → OLT → L1 → L2 ทั้งภาค กางทีละชั้นตามระดับซูม',
    group: 'data',
  },
  {
    to: '/survey',
    icon: ScanSearch,
    page: 'survey-map',
    label: 'แผนที่สำรวจ',
    description: 'กรอกปลายทาง (OLT / L1 / L2) เห็นสายโซ่ถึงสถานี เคเบิลรอบ ๆ และเส้นทางขับรถไป',
    group: 'data',
  },
  {
    to: '/surveys',
    icon: Camera,
    page: 'surveys',
    label: 'งานสำรวจ',
    description: 'บันทึกสิ่งที่เจอหน้างาน — จุดปัญหาบนแผนที่ รูป และผลสรุปของแต่ละปลายทาง',
    group: 'data',
  },
  {
    to: '/faults/map',
    icon: MapPinned,
    page: 'faults-map',
    label: 'แผนที่จุดซ่อม (Audit CM)',
    description: 'จุดซ่อมทั้งภาคบนแผนที่ — เห็นจำนวน จองว่าจะไป หรือลงผลตรวจจากแผนที่',
    group: 'daily',
    nav: true,
  },
  {
    to: '/faults/plan',
    icon: Route,
    page: 'faults-plan',
    label: 'แผนเดินทาง',
    description: 'จุดที่ฉันจองไว้ จัดกลุ่มตามวัน เรียงเส้นทาง เปิดนำทาง และดูภาพรวมทั้งทีม',
    group: 'daily',
  },
  {
    to: '/faults',
    icon: ListChecks,
    page: 'faults',
    label: 'ตรวจจุดซ่อม (Audit CM)',
    description: 'รายการจุดที่ช่างปิดงานแล้วจากไฟล์ NOC — กรอง ส่งออก และนำเข้าไฟล์เดือนใหม่',
    group: 'data',
    exact: true,
  },
  {
    to: '/tickets',
    icon: Ticket,
    page: 'tickets',
    label: 'Ticket แจ้งเสีย (NOC)',
    description: 'Ticket Online + Mobile ผูกกับสถานี / OLT / L1 / L2 — ดูว่าที่ไหนเสียบ่อย สาเหตุอะไร เกิน SLA กี่ใบ',
    group: 'data',
    exact: true,
  },
  {
    to: '/sites/grades',
    icon: Medal,
    page: 'site-grades',
    label: 'นำเข้าเกรดสถานี',
    description: 'ไฟล์ Site Grading จากส่วนกลาง — อัปเดตเฉพาะช่องเกรด รหัสที่ยังไม่มีจะถูกสร้างแบบไม่มีพิกัด',
    group: 'data',
    action: 'sites.import-grades',
  },
  {
    to: '/sites/kmz',
    icon: FileUp,
    page: 'site-kmz',
    label: 'อัปเดตสถานีจาก KMZ',
    description: 'ไฟล์ ONAIR / ONProgress / site cancel ของค่าย — ตรวจก่อนว่าพิกัด ชื่อ ค่าย สถานะ ต่างจากระบบตรงไหน แล้วเลือกอัปเดต',
    group: 'data',
    action: 'sites.import-kmz',
  },
  {
    to: '/sites/backup',
    icon: BatteryCharging,
    page: 'site-backup',
    label: 'ชั่วโมงสำรองไฟตามเกรด',
    description: 'แบตตู้ 1 ของแต่ละสถานีสำรองไฟได้กี่ชั่วโมง เทียบเป้าตามเกรด — ดูสถานีที่ไม่ผ่านและส่งออก Excel',
    group: 'data',
  },
  {
    to: '/online/orphans',
    icon: Unlink,
    page: 'online-orphans',
    label: 'OLT ที่ยังไม่ผูกสถานี',
    description: 'รายการ OLT ที่ไฟล์ต้นทางผูกกลับสถานีหลักไม่ได้ พร้อมเหตุผลของแต่ละตัว',
    group: 'data',
  },
  {
    to: '/users',
    icon: Users,
    page: 'users',
    label: 'จัดการผู้ใช้',
    description: 'บัญชีผู้ใช้ บทบาท และขอบเขตจังหวัดที่แก้ข้อมูลได้',
    group: 'system',
    action: 'users.manage',
  },
  {
    to: '/settings',
    icon: Settings,
    label: 'ตั้งค่าระบบ',
    description: 'สวิตช์บันทึก audit ขนาดตาราง และเครื่องมือของผู้พัฒนา',
    group: 'system',
    min: 'dev',
  },
  {
    to: '/settings/permissions',
    icon: KeyRound,
    label: 'สิทธิ์รายหน้า',
    description: 'กำหนดว่าใครเข้าหน้าไหนได้ — ตั้งเป็นกลุ่ม แล้วปรับรายคนได้',
    group: 'system',
    min: 'dev',
  },
  {
    to: '/repairs',
    icon: Wrench,
    page: 'repairs',
    label: 'บันทึกงาน Before / After',
    description: 'หลักฐานการเข้าทำงานต่อ Ticket หรือ Plan Work — รูปก่อน/หลังทำ และวิดีโอ 3 ช่วง เก็บบน Google Drive',
    group: 'track#b',
  },
  {
    to: '/line-survey',
    icon: Cable,
    page: 'line-survey',
    label: 'งานแก้ไขแนวสาย OLT',
    description: 'เส้นทาง OLT → Uplink และจุดที่ต้องแก้ — วางแผน ปิดงานพร้อมรูป และส่งออก Excel ตามแบบฟอร์ม',
    group: 'track#b',
  },
  {
    to: '/planwork',
    icon: CalendarClock,
    page: 'planwork',
    label: 'แผนงาน (Planwork)',
    description: 'งาน CR (SCCD) / CRQ (ITSM) จากไฟล์ Excel — เลยเวลาสิ้นสุดแล้วสถานะในระบบต้นทางยังไม่ Closed = Overrun',
    group: 'track#b',
  },
  {
    to: '/olt-bot',
    icon: Bot,
    page: 'olt-bot',
    label: 'OLT Bot',
    description: 'ตรวจค่าแสง 1490Rx ทีละหลายรายการ แล้วได้ผลกลับมาเป็นไฟล์ Excel',
    group: 'track#c',
    action: 'olt.run',
  },
]

/**
 * กรองด้วยกติกาสิทธิ์ชุดเดียวกันทั้งการ์ดและแถบบน
 *
 * รับตัวเช็คสิทธิ์เข้ามา (ส่ง auth store ทั้งก้อนได้เลย) แทนที่จะเรียก store เอง เพื่อให้ไฟล์นี้ไม่ผูกกับ Pinia
 * เอาไปเขียนเทสต์ได้โดยไม่ต้องตั้ง app ทั้งก้อนขึ้นมา (แพตเทิร์นเดียวกับ lib/sites.ts)
 */
export function accessibleModules(
  modules: AppModule[],
  auth: {
    can: (min: Role) => boolean
    canDo: (key: ActionKey) => boolean
    canPage: (keys: string | undefined) => boolean
  },
): AppModule[] {
  return modules.filter((m) =>
    (!m.min || auth.can(m.min)) && (!m.action || auth.canDo(m.action)) && auth.canPage(m.page))
}

/** โมดูลที่ปักหมุดบนแถบด้านบน — ลำดับตามที่ประกาศไว้ในทะเบียน */
export const NAV_MODULES = MODULES.filter((m) => m.nav && !m.soon)

/**
 * โมดูลเจ้าของ path นี้ — ใช้กับหัวเพจ (PageHeader) ให้แสดงไอคอน/สีเดียวกับการ์ด
 *
 * เลือกตัวที่ `to` ตรงยาวที่สุด และต้องตรงทั้งท่อน (`/survey` ห้ามจับ `/surveys`)
 * เช่น `/sites/:id/edit` → /sites · `/rings/map` → /rings · `/settings/backup` → /settings
 * ไม่ตรงโมดูลไหน = undefined (หัวเพจแสดงแบบไม่มีไอคอน)
 */
export function moduleForPath(path: string): AppModule | undefined {
  let best: AppModule | undefined
  for (const m of MODULES) {
    if (path !== m.to && !path.startsWith(m.to + '/')) continue
    if (!best || m.to.length > best.to.length) best = m
  }
  return best
}
