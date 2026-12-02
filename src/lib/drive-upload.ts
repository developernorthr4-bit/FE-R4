/**
 * ส่งไฟล์ตรงไป Google Drive ผ่าน "ช่องอัปโหลด" (resumable session) ที่ BE เปิดให้
 *
 * ไฟล์ไม่ผ่าน BE เลย — Render free รับวิดีโอหลายร้อย MB ไม่ไหว (RAM 512 MB หลับบ่อย)
 * BE แค่เปิดช่อง (POST /repairs/:id/media) และตรวจหลังอัปเสร็จ (…/complete)
 *
 * ส่งเป็นท่อนละ 8 MB (ต้องเป็นทวีคูณของ 256 KiB ตามกติกา Google) — เน็ตหลุดกลางทาง
 * ถาม Google ว่ารับไปถึงไบต์ไหนแล้ว (`Content-Range: bytes * /ขนาด`) แล้วส่งต่อจากตรงนั้น
 * ไม่ต้องเริ่มใหม่ทั้งไฟล์ · ใช้ XMLHttpRequest เพราะ fetch ไม่มีความคืบหน้าขาอัปโหลด
 *
 * ช่องอัปโหลดอายุ 1 สัปดาห์ หมดแล้ว Google ตอบ 404/410 → โยน UploadSessionExpired
 * ให้ผู้เรียกขอช่องใหม่จาก BE ด้วย id ไฟล์เดิม
 *
 * 🪤 เบราว์เซอร์อาจอ่าน header `Range` ของคำตอบ 308 ข้ามโดเมนไม่ได้ (ขึ้นกับ CORS ของ Google)
 *    อ่านไม่ได้ = ถือว่ารับท่อนที่เพิ่งส่งครบ (กรณีปกติ) · ตอนถามสถานะหลังเน็ตหลุดก็ถือว่าเริ่ม 0
 */

const CHUNK = 8 * 1024 * 1024
const MAX_RETRIES = 6

export class UploadSessionExpired extends Error {
  constructor() { super('ช่องอัปโหลดหมดอายุ — ขอช่องใหม่') }
}

export type DriveUploadResult = {
  /** id ไฟล์บน Drive — null ถ้าอ่านคำตอบสุดท้ายไม่ได้ (BE หาจาก appProperty เองได้) */
  id: string | null
}

type XhrResult = { status: number; range: string | null; body: string }

function put(url: string, body: Blob | null, contentRange: string, onSent: (n: number) => void, signal?: AbortSignal): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('ยกเลิกแล้ว', 'AbortError')); return }
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Range', contentRange)
    xhr.upload.onprogress = (e) => onSent(e.loaded)
    xhr.onload = () => {
      // อ่านจาก getAllResponseHeaders() (คืนเฉพาะ header ที่ expose) — getResponseHeader('Range')
      // กับ header ที่ไม่ได้ expose ทำให้ Chrome พิมพ์ error "Refused to get unsafe header" ทุกท่อน
      const m = xhr.getAllResponseHeaders().match(/^range:\s*(.+)$/im)
      resolve({ status: xhr.status, range: m ? m[1]!.trim() : null, body: xhr.responseText })
    }
    xhr.onerror = () => reject(new Error('การเชื่อมต่อขาดระหว่างอัปโหลด'))
    xhr.ontimeout = () => reject(new Error('อัปโหลดนานเกินไป'))
    const onAbort = () => xhr.abort()
    xhr.onabort = () => { signal?.removeEventListener('abort', onAbort); reject(new DOMException('ยกเลิกแล้ว', 'AbortError')) }
    signal?.addEventListener('abort', onAbort, { once: true })
    xhr.send(body)
  })
}

/** "bytes=0-1048575" → 1048576 (ไบต์ถัดไปที่ต้องส่ง) */
function nextFromRange(range: string | null): number | null {
  const m = range?.match(/bytes=0-(\d+)/)
  return m ? Number(m[1]) + 1 : null
}

function parseDone(body: string): DriveUploadResult {
  try {
    const j = JSON.parse(body) as { id?: unknown }
    return { id: typeof j.id === 'string' ? j.id : null }
  } catch {
    return { id: null }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** ถาม Google ว่ารับไปแล้วกี่ไบต์ — done = ไฟล์ครบแล้ว */
async function probe(url: string, total: number, signal?: AbortSignal): Promise<{ done: DriveUploadResult } | { next: number }> {
  const r = await put(url, null, `bytes */${total}`, () => {}, signal)
  if (r.status === 200 || r.status === 201) return { done: parseDone(r.body) }
  if (r.status === 308) return { next: nextFromRange(r.range) ?? 0 }
  if (r.status === 404 || r.status === 410) throw new UploadSessionExpired()
  throw new Error(`Google ตอบ ${r.status}`)
}

export async function uploadToDrive(
  url: string,
  blob: Blob,
  opts: { onProgress?: (sent: number, total: number) => void; signal?: AbortSignal; resume?: boolean } = {},
): Promise<DriveUploadResult> {
  const total = blob.size
  const report = (n: number) => opts.onProgress?.(Math.min(n, total), total)
  let offset = 0
  let retries = 0

  if (opts.resume) {
    const st = await probe(url, total, opts.signal)
    if ('done' in st) { report(total); return st.done }
    offset = st.next
  }

  for (;;) {
    const end = Math.min(offset + CHUNK, total)
    let r: XhrResult | null = null
    try {
      r = await put(url, blob.slice(offset, end), `bytes ${offset}-${end - 1}/${total}`, (n) => report(offset + n), opts.signal)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      r = null
    }

    if (r && (r.status === 200 || r.status === 201)) { report(total); return parseDone(r.body) }
    if (r && r.status === 308) { offset = nextFromRange(r.range) ?? end; retries = 0; report(offset); continue }
    if (r && (r.status === 404 || r.status === 410)) throw new UploadSessionExpired()
    if (r && r.status < 500 && r.status !== 429) throw new Error(`Google ปฏิเสธไฟล์ (${r.status})`)

    // เน็ตหลุด / Google 5xx / 429 → รอแล้วถามว่าถึงไหน แล้วส่งต่อ
    if (++retries > MAX_RETRIES) throw new Error('อัปโหลดไม่สำเร็จหลังลองหลายครั้ง — ตรวจสัญญาณแล้วลองใหม่')
    await sleep(Math.min(30_000, 1000 * 2 ** retries))
    try {
      const st = await probe(url, total, opts.signal)
      if ('done' in st) { report(total); return st.done }
      offset = st.next
      report(offset)
    } catch (err) {
      if (err instanceof UploadSessionExpired || (err instanceof DOMException && err.name === 'AbortError')) throw err
      // ถามสถานะไม่ได้ (ยังไม่มีเน็ต) — วนรอบหน้าส่งท่อนเดิมซ้ำ
    }
  }
}

/** ความยาววิดีโอจาก metadata ของไฟล์ในเครื่อง (วินาที) — อ่านไม่ได้ = null (BE เติมจาก Drive ทีหลัง) */
export function readVideoDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const v = document.createElement('video')
    const done = (val: number | null) => { URL.revokeObjectURL(url); resolve(val) }
    const timer = setTimeout(() => done(null), 8000)
    v.preload = 'metadata'
    v.onloadedmetadata = () => { clearTimeout(timer); done(Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : null) }
    v.onerror = () => { clearTimeout(timer); done(null) }
    v.src = url
  })
}
