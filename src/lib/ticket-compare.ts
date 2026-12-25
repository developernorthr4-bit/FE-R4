/**
 * เทียบจำนวน Ticket กับค่าเฉลี่ยของสถานีแบบเดียวกัน (มี/ไม่มี OLT ทั้งภาค) — ผู้ใช้เลือกแบบนี้ 2026-12-25
 *
 * เกณฑ์อยู่ที่ไฟล์นี้ที่เดียว ใช้ร่วมกันทั้งการ์ดสถานี กล่องในผังวง และหัวการ์ดวง
 */
export type TicketCounts = { n: number; power: number; fiber: number }
export type CompareLevel = 'very_high' | 'high' | 'near' | 'low'
export type CompareItem = {
  count: number
  average: number
  /** กี่เท่าของค่าเฉลี่ย ปัด 1 ตำแหน่ง — null = ค่าเฉลี่ยเป็น 0 เทียบเป็นเท่าไม่ได้ */
  ratio: number | null
  level: CompareLevel
}
export type TicketCompare = { total: CompareItem; power: CompareItem; fiber: CompareItem }

const HIGH_RATIO = 1.5
const VERY_HIGH_RATIO = 2
const LOW_RATIO = 0.5
/** ต้องเกินค่าเฉลี่ยอย่างน้อยเท่านี้ถึงเรียกว่าสูง — ค่าเฉลี่ยน้อย ๆ (Fiber 1.4) มีแค่ 3 ใบก็ 2 เท่าแล้ว */
export const MIN_EXCESS = 5

export const COMPARE_LABEL: Record<CompareLevel, string> = {
  very_high: 'สูงมาก',
  high: 'สูง',
  near: 'ใกล้เคียง',
  low: 'ต่ำกว่า',
}
export const COMPARE_BADGE: Record<CompareLevel, string> = {
  very_high: 'badge-error',
  high: 'badge-warning',
  near: 'badge-ghost',
  low: 'badge-success',
}
export const COMPARE_CRITERIA =
  `สูง = ${HIGH_RATIO} เท่าขึ้นไป · สูงมาก = ${VERY_HIGH_RATIO} เท่าขึ้นไป (ต้องเกินค่าเฉลี่ยอย่างน้อย ${MIN_EXCESS} ใบ) · ต่ำกว่า = ไม่เกิน ${LOW_RATIO} เท่า`

export const isHigh = (item: CompareItem) => item.level === 'high' || item.level === 'very_high'
const round1 = (v: number) => Math.round(v * 10) / 10
export const fmtAverage = (v: number) =>
  v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const fmtRatio = (item: CompareItem) => (item.ratio === null ? '—' : `${fmtAverage(item.ratio)} เท่า`)

function compareItem(count: number, average: number): CompareItem {
  // ตัดสินจากค่าที่ปัดแล้ว ป้ายจึงไม่ขัดกับเลขที่เห็น (1.96 โชว์ 2.0 ต้องได้ "สูงมาก")
  const ratio = average > 0 ? round1(count / average) : null
  const enough = count - average >= MIN_EXCESS
  let level: CompareLevel = 'near'
  if (enough && (ratio === null || ratio >= VERY_HIGH_RATIO)) level = 'very_high'
  else if (enough && ratio !== null && ratio >= HIGH_RATIO) level = 'high'
  else if (ratio !== null && ratio <= LOW_RATIO) level = 'low'
  return { count, average, ratio, level }
}

export function compareTickets(counts: TicketCounts, average: TicketCounts): TicketCompare {
  return {
    total: compareItem(counts.n, average.n),
    power: compareItem(counts.power, average.power),
    fiber: compareItem(counts.fiber, average.fiber),
  }
}

/** ผลรวมของหลายสถานี (ทั้งวง) — ใช้กับทั้งจำนวนจริงและค่าเฉลี่ยตามชนิดของแต่ละสถานี */
export function sumCounts(list: TicketCounts[]): TicketCounts {
  const out = { n: 0, power: 0, fiber: 0 }
  for (const c of list) {
    out.n += c.n
    out.power += c.power
    out.fiber += c.fiber
  }
  return out
}

/** สรุปเป็นประโยคเดียว — บอกด้วยว่าส่วนที่เกินมาจากไฟฟ้า Fiber หรืออย่างอื่น */
export function compareSummary(c: TicketCompare, peers = 'สถานีอื่น'): string {
  const { total, power, fiber } = c
  if (isHigh(total)) {
    const powerOver = power.count - power.average
    const fiberOver = fiber.count - fiber.average
    const otherOver = total.count - total.average - powerOver - fiberOver
    const most = Math.max(powerOver, fiberOver, otherOver)
    const cause = most === otherOver
      ? 'ส่วนที่เกินส่วนใหญ่ไม่ใช่ไฟฟ้าหรือ Fiber'
      : `สาเหตุหลักที่เกินคือ ${most === powerOver ? 'ไฟฟ้า' : 'Fiber'}`
    return `Ticket มากกว่า${peers} · ${cause}`
  }
  const base = total.level === 'low' ? `Ticket น้อยกว่า${peers}` : `Ticket ใกล้เคียงกับ${peers}`
  const over = [isHigh(power) ? 'ไฟฟ้า' : null, isHigh(fiber) ? 'Fiber' : null].filter(Boolean)
  return over.length ? `${base} แต่ ${over.join(' และ ')} สูงกว่าค่าเฉลี่ย` : base
}
