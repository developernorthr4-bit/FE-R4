/**
 * อ่านไฟล์ Excel แผนงานของ ITSM (งาน CRQ) / SCCD (งาน CR) ที่เบราว์เซอร์ — ผู้ใช้ขอ 2026-12-11
 *
 * ส่ง BE เฉพาะคอลัมน์ใน ITSM_FIELDS / SCCD_FIELDS — ต้องตรงกับ BE `src/planwork/excel.ts`
 * คอลัมน์ชื่อคน/เบอร์โทร (Implementer · Submitter · REPORTEDBY · PHONE · REQUESTER_NAME ฯลฯ) ไม่ถูกอ่านตั้งแต่ตรงนี้
 * ระบบดูหัวตารางเอง (10 แถวแรกของทุกชีต) ว่าเป็นไฟล์ของระบบไหน — ชื่อไฟล์ไม่มีผล
 * วันที่: เลข serial ของ Excel → 'YYYY-MM-DD HH:mm:ss' โดยไม่ผ่าน timezone ของเครื่อง (ไฟล์เป็นเวลาไทยอยู่แล้ว)
 */
export type PlanSystem = 'itsm' | 'sccd'

export const ITSM_FIELDS = [
  'ChangeID', 'Summary', 'Class', 'Status', 'Service_Affect',
  'ScheduledStartDate', 'ScheduledEndDate', 'ActualStartDate', 'ActualEndDate', 'CompletedDate',
  'GroupofChangeManager', 'GroupofImplementer', 'Tier1', 'Tier2', 'Tier3',
] as const

export const SCCD_FIELDS = [
  'CHANGE', 'SUBJECT', 'SEVERITY', 'MOBILE_ONLINE', 'STATUS', 'SERVICE_IMPACTED', 'SUM_IMPACTED_SUBSCRIBER',
  'CI', 'DESCRIPTION', 'CLASSIFICATION',
  'SCHEDSTART', 'SCHEDFINISH', 'SCHEDULED_START', 'SCHEDULED_FINISH',
  'OUTAGESTART', 'OUTAGEFINISH', 'OUTAGE_START', 'OUTAGE_END',
  'REASON_FOR_CHANGE', 'LOCATION_OF_ACTIVITY',
] as const

const FIELDS: Record<PlanSystem, readonly string[]> = { itsm: ITSM_FIELDS, sccd: SCCD_FIELDS }
const ID_FIELD: Record<PlanSystem, string> = { itsm: 'ChangeID', sccd: 'CHANGE' }

const DATE_FIELDS = new Set<string>([
  'ScheduledStartDate', 'ScheduledEndDate', 'ActualStartDate', 'ActualEndDate', 'CompletedDate',
  'SCHEDSTART', 'SCHEDFINISH', 'SCHEDULED_START', 'SCHEDULED_FINISH',
  'OUTAGESTART', 'OUTAGEFINISH', 'OUTAGE_START', 'OUTAGE_END',
])
const NUMBER_FIELDS = new Set<string>(['SUM_IMPACTED_SUBSCRIBER'])

/** หัวตารางที่ต้องมีครบ (แต่ละกลุ่มมีตัวใดตัวหนึ่งก็พอ) ถึงจะนับว่าเป็นไฟล์ของระบบนั้น */
const SIGNATURE: Record<PlanSystem, string[][]> = {
  itsm: [['ChangeID'], ['ScheduledEndDate']],
  sccd: [['CHANGE'], ['CI'], ['SCHEDFINISH', 'SCHEDULED_FINISH']],
}

export const SYSTEM_LABEL: Record<PlanSystem, string> = { itsm: 'ITSM', sccd: 'SCCD' }

/** 1 แถวที่ส่ง BE — `row` = เลขแถวใน Excel (ใช้ในคำเตือน) · ช่องว่างไม่ส่ง */
export type PlanFileRow = { row: number } & Record<string, string | number>

export type PlanFile = {
  kind: PlanSystem
  name: string
  sheet: string
  rows: PlanFileRow[]
  /** เลขงานไม่ซ้ำ */
  jobs: number
}

const MAX_FILE_BYTES = 20 * 1024 * 1024

const p2 = (x: number) => String(x).padStart(2, '0')

/** เลข serial ของ Excel → 'YYYY-MM-DD HH:mm:ss' (แบบเดียวกับหน้านำเข้า Ticket) · ระบบวันที่ 1904 เลื่อน 1462 วัน */
function serialToText(n: number, date1904: boolean): string {
  const d = new Date(Math.round((n + (date1904 ? 1462 : 0) - 25569) * 86400) * 1000)
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`
}

/**
 * วันที่ที่เป็นข้อความในเซลล์ → 'YYYY-MM-DD HH:mm(:ss)' · รับ ปปปป-ดด-วว / ปปปป/ดด/วว / วว/ดด/ปปปป (แบบไทย วันก่อนเดือน)
 * อ่านไม่ออก = ส่งตามเดิม ให้ BE เตือนว่าอ่านไม่ได้
 */
function normDateText(s: string): string {
  let y: string | undefined, mo: string | undefined, d: string | undefined
  let hh: string | undefined, mi: string | undefined, ss: string | undefined
  const ymd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  const dmy = ymd ? null : s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (ymd) [, y, mo, d, hh, mi, ss] = ymd
  else if (dmy) [, d, mo, y, hh, mi, ss] = dmy
  else return s
  const date = `${y}-${p2(Number(mo))}-${p2(Number(d))}`
  return hh === undefined ? date : `${date} ${p2(Number(hh))}:${mi}:${ss ?? '00'}`
}

function cellValue(v: unknown, field: string, date1904: boolean): string | number | null {
  if (v === null || v === undefined) return null
  if (DATE_FIELDS.has(field)) {
    if (typeof v === 'number') return serialToText(v, date1904)
    const s = String(v).trim()
    return s ? normDateText(s) : null
  }
  if (NUMBER_FIELDS.has(field)) {
    if (typeof v === 'number') return v
    const s = String(v).trim().replace(/,/g, '')
    if (!s) return null
    const n = Number(s)
    return Number.isFinite(n) ? n : s
  }
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  const s = String(v).trim()
  return s === '' ? null : s
}

function detect(header: string[]): PlanSystem | null {
  const has = (name: string) => header.includes(name.toLowerCase())
  for (const kind of ['itsm', 'sccd'] as const) {
    if (SIGNATURE[kind].every((alts) => alts.some(has))) return kind
  }
  return null
}

/** อ่าน 1 ไฟล์ — ไม่ใช่ไฟล์ของ 2 ระบบนี้ = throw Error พร้อมข้อความภาษาไทย */
export async function readPlanworkFile(file: File): Promise<PlanFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: ไฟล์ใหญ่เกิน 20 MB — ส่งออกจากระบบให้ช่วงวันที่สั้นลง`)
  const XLSX = await import('xlsx')
  let wb: import('xlsx').WorkBook
  try {
    wb = XLSX.read(await file.arrayBuffer(), { type: 'array', dense: true })
  } catch {
    throw new Error(`${file.name}: อ่านไฟล์ไม่ได้ — ต้องเป็น .xlsx`)
  }
  const date1904 = !!wb.Workbook?.WBProps?.date1904

  for (const sheet of wb.SheetNames) {
    const ws = wb.Sheets[sheet]
    if (!ws?.['!ref']) continue
    const firstRow = XLSX.utils.decode_range(ws['!ref']).s.r
    // raw: true → วันที่ได้เป็นเลข serial (ไม่ใช่ข้อความตามรูปแบบเซลล์) · blankrows: true → ลำดับตรงกับเลขแถวใน Excel
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true })
    for (let h = 0; h < Math.min(10, aoa.length); h++) {
      const header = (aoa[h] ?? []).map((c) => (c === null || c === undefined ? '' : String(c).trim().toLowerCase()))
      const kind = detect(header)
      if (!kind) continue

      const cols = FIELDS[kind]
        .map((f) => [f, header.indexOf(f.toLowerCase())] as const)
        .filter(([, i]) => i >= 0)
      const idCol = header.indexOf(ID_FIELD[kind].toLowerCase())
      const rows: PlanFileRow[] = []
      const ids = new Set<string>()
      for (let i = h + 1; i < aoa.length; i++) {
        const cells = aoa[i] ?? []
        const id = cellValue(cells[idCol], ID_FIELD[kind], date1904)
        if (id === null) continue
        const row: PlanFileRow = { row: firstRow + i + 1 }
        for (const [f, c] of cols) {
          const v = cellValue(cells[c], f, date1904)
          if (v !== null) row[f] = v
        }
        rows.push(row)
        ids.add(String(id).trim().toUpperCase().replace(/\s+/g, ''))
      }
      if (!rows.length) throw new Error(`${file.name}: ไฟล์ ${SYSTEM_LABEL[kind]} ไม่มีแถวที่มีเลขงาน`)
      return { kind, name: file.name, sheet, rows, jobs: ids.size }
    }
  }
  throw new Error(`${file.name}: ไม่ใช่ไฟล์แผนงานของ ITSM หรือ SCCD — ไม่พบหัวตาราง ChangeID / ScheduledEndDate (ITSM) หรือ CHANGE / CI / SCHEDFINISH (SCCD)`)
}
