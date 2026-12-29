import { computed, markRaw, onScopeDispose, ref, type Ref } from 'vue'
import { errorMessage } from '@/lib/api'
import { uploadToDrive, UploadSessionExpired } from '@/lib/drive-upload'
import { resizeImage } from '@/lib/image-resize'
import { completeLineMedia, deleteLineMedia, startLineMedia, type LineDetail, type LineMediaInput } from '@/services/line-survey.api'

/**
 * คิวอัปโหลดรูปของจุดแก้ไขแนวสาย — ทีละรูป: ย่อ → ขอช่องจาก BE → ส่งตรงไป Google → ให้ BE ตรวจ
 * จุดใหม่ที่ยังไม่บันทึก: ย่อรูปแล้วพักไว้ในหน้า (มีภาพตัวอย่าง) → เรียก start() หลังได้ id ของจุด
 * (ขั้นตอนเดียวกับ components/repairs/useRepairUploads แต่มีแต่รูป และ BE ตอบรายละเอียดจุดทั้งก้อนกลับมา)
 */
export type LineUpload = { key: string; kind: 'before' | 'after'; name: string; preview: string; pct: number; phase: 'prepare' | 'upload' | 'error'; error: string | null }
type Job = { file: Blob; meta: LineMediaInput; ctrl: AbortController | null }

export function useLineUploads(pointId: Ref<string | null>, onDone: (d: LineDetail) => void) {
  const items = ref<LineUpload[]>([])
  const jobs = new Map<string, Job>()
  let running = false
  const busy = computed(() => items.value.some((i) => i.phase !== 'error'))
  const find = (key: string) => items.value.find((i) => i.key === key)
  const drop = (key: string) => {
    const it = find(key)
    if (it) URL.revokeObjectURL(it.preview)
    jobs.delete(key)
    items.value = items.value.filter((i) => i.key !== key)
  }
  onScopeDispose(() => items.value.forEach((i) => URL.revokeObjectURL(i.preview)))

  async function add(kind: 'before' | 'after', files: File[]) {
    const queued = files.map((f) => ({ f, key: crypto.randomUUID() }))
    items.value.push(...queued.map(({ f, key }) => ({ key, kind, name: f.name, preview: URL.createObjectURL(f), pct: 0, phase: 'prepare' as const, error: null })))
    for (const { f, key } of queued) {
      try {
        const r = await resizeImage(f)
        const it = find(key)
        if (!it) continue // กดทิ้งระหว่างย่อรูป
        jobs.set(key, { file: markRaw(r.blob), ctrl: null, meta: { id: key, kind, mimeType: 'image/jpeg', sizeBytes: r.blob.size, fileName: f.name.slice(0, 200) } })
        it.phase = 'upload'
      } catch (err) {
        const it = find(key)
        if (it) { it.phase = 'error'; it.error = errorMessage(err, 'อ่านไฟล์รูปไม่ได้') }
      }
    }
    void pump()
  }

  async function runOne(it: LineUpload, job: Job) {
    const id = pointId.value
    if (!id) { it.phase = 'error'; it.error = 'ยังไม่ได้บันทึกจุด'; return }
    const ctrl = new AbortController()
    job.ctrl = ctrl
    const send = (url: string) => uploadToDrive(url, job.file, { signal: ctrl.signal, onProgress: (s, t) => { it.pct = t ? Math.round((s / t) * 100) : 0 } })
    try {
      const first = await startLineMedia(id, job.meta)
      let driveId: string | null = null
      if (first.uploadUrl) {
        try {
          driveId = (await send(first.uploadUrl)).id
        } catch (err) {
          if (!(err instanceof UploadSessionExpired)) throw err
          const again = await startLineMedia(id, job.meta)
          if (again.uploadUrl) driveId = (await send(again.uploadUrl)).id
        }
      }
      if (ctrl.signal.aborted) return
      const d = await completeLineMedia(id, it.key, driveId)
      drop(it.key)
      onDone(d)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      it.phase = 'error'
      it.error = errorMessage(err, 'อัปโหลดไม่สำเร็จ')
    } finally {
      job.ctrl = null
    }
  }

  async function pump() {
    if (running || !pointId.value) return
    running = true
    try {
      for (;;) {
        const next = items.value.find((i) => i.phase === 'upload' && jobs.has(i.key))
        if (!next) break
        await runOne(next, jobs.get(next.key)!)
      }
    } finally {
      running = false
    }
  }

  function retry(key: string) {
    const it = find(key)
    if (!it || !jobs.has(key)) return
    it.phase = 'upload'
    it.error = null
    it.pct = 0
    void pump()
  }

  /** ทิ้งรูปที่ยังไม่ขึ้น — ลบแถวที่ BE อาจสร้างไว้แล้วด้วย (ไม่มีก็ 404 ไม่เป็นไร) */
  async function cancel(key: string) {
    jobs.get(key)?.ctrl?.abort()
    drop(key)
    if (pointId.value) await deleteLineMedia(pointId.value, key).catch(() => {})
  }

  return { items, busy, add, retry, cancel, start: () => void pump() }
}
