/**
 * อ่านไฟล์ KMZ / KML ของค่ายในเบราว์เซอร์ — ใช้กับหน้าอัปเดตสถานีจาก KMZ (/sites/kmz)
 *
 * KMZ คือ zip ที่มี doc.kml อยู่ข้างใน — แตกด้วยตัวอ่าน zip ที่มากับ SheetJS (XLSX.CFB)
 * ไม่ต้องลงแพ็กเกจเพิ่ม · ส่งไฟล์ .kml ตรง ๆ ก็ได้
 *
 * หมุดหนึ่งในไฟล์ของค่าย (ตัวอย่าง DTAC ONAIR 11122026.kmz)
 *   <name>D_CMI0003</name>
 *   <ExtendedData> REF LOC_ID · LATITUDE · LONGITUDE · NAME_TH · TOWER TYPE · SYSTEM ONAIR LIST · PARENT ID
 *   <Point><coordinates>lng,lat,0</coordinates></Point>
 * ใช้แค่รหัส ชื่อไทย พิกัด — ช่องที่เหลือยังไม่ได้ลงฐาน (ดู BE src/import/site-kmz.ts)
 */

export const KMZ_KINDS = ['onair', 'progress', 'cancel'] as const
export type KmzKind = (typeof KMZ_KINDS)[number]

export const KMZ_KIND_LABEL: Record<KmzKind, string> = {
  onair: 'ONAIR → ใช้งานอยู่',
  progress: 'ONProgress → วางแผนไว้',
  cancel: 'site cancel → ยกเลิกใช้งาน',
}

/** ชื่อสั้นใช้ในตาราง/ไฟล์ส่งออก */
export const KMZ_KIND_SHORT: Record<KmzKind, string> = { onair: 'ONAIR', progress: 'ONProgress', cancel: 'cancel' }

/** ลำดับชนะเมื่อรหัสซ้ำข้ามไฟล์ — ต้องตรงกับ KIND_RANK ใน BE */
const KIND_RANK: Record<KmzKind, number> = { onair: 0, progress: 1, cancel: 2 }

export type KmzPlacemark = { ref: string; name: string | null; lat: number | null; lng: number | null }
export type KmzRow = KmzPlacemark & { kind: KmzKind }

/** เดาชนิดจากชื่อไฟล์ — ไม่ออกคืน null ให้ผู้ใช้เลือกเอง */
export function guessKind(fileName: string): KmzKind | null {
  const n = fileName.toLowerCase().replace(/[\s_-]+/g, '')
  if (n.includes('cancel')) return 'cancel'
  if (n.includes('progress')) return 'progress'
  if (n.includes('onair')) return 'onair'
  return null
}

/** รหัสสถานีจาก REF LOC_ID — ตัด D_ / T_ แบบเดียวกับ BE */
export function siteCodeOf(ref: string): string {
  return ref.trim().toUpperCase().replace(/^[DT]_/, '')
}

function num(s: string | null | undefined): number | null {
  if (!s?.trim()) return null
  const n = Number(s.trim())
  return Number.isFinite(n) ? n : null
}

/** ลูกโดยตรงชื่อ local (ไม่สน namespace) */
function childText(el: Element, local: string): string | null {
  for (const c of Array.from(el.children)) {
    if (c.localName === local) return c.textContent?.trim() || null
  }
  return null
}

export function parseKml(text: string): KmzPlacemark[] {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('อ่าน KML ไม่ได้ — ไฟล์เสียหรือไม่ใช่ KML')

  const out: KmzPlacemark[] = []
  for (const pm of Array.from(doc.getElementsByTagNameNS('*', 'Placemark'))) {
    const data = new Map<string, string>()
    for (const d of Array.from(pm.getElementsByTagNameNS('*', 'Data'))) {
      const key = d.getAttribute('name')
      if (key) data.set(key.trim().toUpperCase(), childText(d, 'value') ?? '')
    }
    // บางโปรแกรมส่งออกเป็น SchemaData/SimpleData แทน Data/value
    for (const d of Array.from(pm.getElementsByTagNameNS('*', 'SimpleData'))) {
      const key = d.getAttribute('name')
      if (key && !data.has(key.trim().toUpperCase())) data.set(key.trim().toUpperCase(), d.textContent?.trim() ?? '')
    }

    const ref = data.get('REF LOC_ID') || childText(pm, 'name') || ''
    if (!ref) continue

    let lat = num(data.get('LATITUDE'))
    let lng = num(data.get('LONGITUDE'))
    if (lat === null || lng === null) {
      // <coordinates> เรียง ลองจิจูด,ละติจูด,ความสูง
      const raw = pm.getElementsByTagNameNS('*', 'coordinates')[0]?.textContent?.trim().split(/\s+/)[0]
      const [x, y] = (raw ?? '').split(',')
      lat = num(y)
      lng = num(x)
    }
    out.push({ ref: ref.trim(), name: data.get('NAME_TH')?.trim() || null, lat, lng })
  }
  return out
}

type CfbEntry = { content?: ArrayLike<number> | null }
type CfbContainer = { FullPaths: string[]; FileIndex: CfbEntry[] }

export async function readKmzFile(file: File): Promise<KmzPlacemark[]> {
  const buf = new Uint8Array(await file.arrayBuffer())
  let text: string
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    // "PK" = zip
    const XLSX = await import('xlsx')
    const zip = XLSX.CFB.read(buf, { type: 'array' }) as CfbContainer
    const i = zip.FullPaths.findIndex((p) => /\.kml$/i.test(p))
    const content = i >= 0 ? zip.FileIndex[i]?.content : null
    if (!content) throw new Error('ในไฟล์ KMZ ไม่มี .kml')
    text = new TextDecoder('utf-8').decode(new Uint8Array(content))
  } else {
    text = new TextDecoder('utf-8').decode(buf)
  }
  return parseKml(text)
}

export type KmzFileEntry = { name: string; kind: KmzKind | null; rows: KmzPlacemark[] }
export type KmzDuplicate = { code: string; kept: string; dropped: string }

/**
 * รวมทุกไฟล์เป็นชุดเดียว ยุบรหัสซ้ำ: ONAIR ก่อน ONProgress ก่อน cancel (ชนิดเดียวกัน = ตัวแรกชนะ)
 * ต้องยุบที่นี่เพราะ BE เห็นทีละก้อน — รหัสเดียวกันที่ตกคนละก้อนจะยุบไม่ได้
 */
export function mergeKmz(files: KmzFileEntry[]): { rows: KmzRow[]; duplicates: KmzDuplicate[] } {
  const byCode = new Map<string, KmzRow>()
  const duplicates: KmzDuplicate[] = []
  for (const f of files) {
    if (!f.kind) continue
    for (const p of f.rows) {
      const row: KmzRow = { ...p, kind: f.kind }
      const code = siteCodeOf(p.ref)
      const prev = byCode.get(code)
      if (!prev) { byCode.set(code, row); continue }
      const [win, lose] = KIND_RANK[row.kind] < KIND_RANK[prev.kind] ? [row, prev] : [prev, row]
      byCode.set(code, win)
      duplicates.push({
        code,
        kept: `${win.ref} (${KMZ_KIND_SHORT[win.kind]})`,
        dropped: `${lose.ref} (${KMZ_KIND_SHORT[lose.kind]})`,
      })
    }
  }
  return { rows: [...byCode.values()], duplicates }
}
