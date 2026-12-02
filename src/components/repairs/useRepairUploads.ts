import { computed, markRaw, ref, type Ref } from 'vue'
import { errorMessage } from '@/lib/api'
import { readVideoDuration, uploadToDrive, UploadSessionExpired } from '@/lib/drive-upload'
import { resizeImage } from '@/lib/image-resize'
import {
  completeMedia, deleteMedia, startMediaUpload,
  type MediaStartInput, type RepairMedia, type RepairMediaKind, type RepairStatus, type VideoPhase,
} from '@/services/repairs.api'

/**
 * คิวอัปโหลดไฟล์ของบันทึกงาน Before / After (เว็บ) — ทีละไฟล์ตามลำดับที่เลือก
 *
 * ต่อไฟล์: ย่อรูป (≤1,600 px) → ขอช่องจาก BE → ส่งตรงไป Google → ให้ BE ตรวจ
 * id ไฟล์ออกฝั่งนี้ (uuid) — ล้มกลางทางกด "ลองใหม่" ได้ BE ให้ช่องใหม่ของแถวเดิม ไม่เกิดแถวซ้ำ
 * ปิดแท็บกลางคันไม่มีทางอัปต่อ (ไม่มีตัวไฟล์แล้ว) — แถวที่ค้างโชว์ในรายการให้ลบ แล้วเลือกไฟล์ใหม่
 */

export type UploadPhase = 'prepare' | 'upload' | 'verify' | 'error'

export type UploadItem = {
  key: string
  kind: RepairMediaKind
  /** ช่วงของวิดีโอ (รูปเป็น null) — คนละเรื่องกับ phase ที่เป็นขั้นของการอัปโหลด */
  videoPhase: VideoPhase | null
  name: string
  sent: number
  total: number
  phase: UploadPhase
  error: string | null
}

type Job = { key: string; file: Blob; meta: MediaStartInput; ctrl: AbortController | null }

const VIDEO_TYPES: Record<string, string> = { mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', '3gp': 'video/3gpp', webm: 'video/webm', mkv: 'video/x-matroska' }

function videoMime(f: File): string {
  if (f.type.startsWith('video/')) return f.type
  const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
  return VIDEO_TYPES[ext] ?? 'video/mp4'
}

/** onDone: ไฟล์ขึ้นครบแล้ว · jobStatus = สถานะรายการหลังไฟล์นี้ (undefined = ไม่ได้ถาม BE เช่นไฟล์ขึ้นไปก่อนแล้ว) */
export function useRepairUploads(jobId: Ref<string | null>, onDone: (m: RepairMedia, jobStatus?: RepairStatus) => void) {
  const items = ref<UploadItem[]>([])
  const jobs = new Map<string, Job>()
  let running = false

  const busy = computed(() => items.value.some((i) => i.phase !== 'error'))
  const keys = computed(() => new Set(items.value.map((i) => i.key)))
  const countOf = (kind: RepairMediaKind) => items.value.filter((i) => i.kind === kind).length
  const ofVideoPhase = (p: VideoPhase) => items.value.filter((i) => i.kind === 'video' && i.videoPhase === p)

  function item(key: string): UploadItem | undefined {
    return items.value.find((i) => i.key === key)
  }

  function push(kind: RepairMediaKind, videoPhase: VideoPhase | null, name: string, size: number): string {
    const key = crypto.randomUUID()
    items.value.push({ key, kind, videoPhase, name, sent: 0, total: size, phase: 'prepare', error: null })
    return key
  }

  async function addPhotos(kind: 'before' | 'after', files: File[]) {
    for (const f of files) {
      const key = push(kind, null, f.name, f.size)
      try {
        const r = await resizeImage(f)
        jobs.set(key, {
          key, file: markRaw(r.blob), ctrl: null,
          meta: {
            id: key, kind, mimeType: 'image/jpeg', sizeBytes: r.blob.size, fileName: f.name,
            width: r.width, height: r.height,
            takenAt: f.lastModified ? new Date(f.lastModified).toISOString() : null,
          },
        })
        const it = item(key)
        if (it) { it.total = r.blob.size; it.phase = 'upload' }
      } catch (err) {
        const it = item(key)
        if (it) { it.phase = 'error'; it.error = errorMessage(err, 'อ่านไฟล์รูปไม่ได้') }
      }
    }
    void pump()
  }

  async function addVideos(videoPhase: VideoPhase, files: File[]) {
    for (const f of files) {
      const key = push('video', videoPhase, f.name, f.size)
      const durationSec = await readVideoDuration(f)
      jobs.set(key, {
        key, file: markRaw(f), ctrl: null,
        meta: {
          id: key, kind: 'video', phase: videoPhase, mimeType: videoMime(f), sizeBytes: f.size, fileName: f.name, durationSec,
          takenAt: f.lastModified ? new Date(f.lastModified).toISOString() : null,
        },
      })
      const it = item(key)
      if (it) it.phase = 'upload'
    }
    void pump()
  }

  async function runOne(job: Job) {
    const id = jobId.value
    const it = item(job.key)
    if (!it) { jobs.delete(job.key); return }
    // ต้องเปลี่ยน phase เสมอ ไม่งั้น pump() หยิบรายการเดิมวนไม่จบ
    if (!id) { it.phase = 'error'; it.error = 'ยังไม่ได้บันทึกรายการ'; return }
    job.ctrl = new AbortController()
    const progress = (sent: number, total: number) => { it.sent = sent; it.total = total }
    try {
      let { media, uploadUrl } = await startMediaUpload(id, job.meta)
      let jobStatus: RepairStatus | undefined
      if (uploadUrl) {
        let res
        try {
          res = await uploadToDrive(uploadUrl, job.file, { onProgress: progress, signal: job.ctrl.signal })
        } catch (err) {
          if (!(err instanceof UploadSessionExpired)) throw err
          const again = await startMediaUpload(id, job.meta)
          if (!again.uploadUrl) { media = again.media; res = null } else {
            res = await uploadToDrive(again.uploadUrl, job.file, { onProgress: progress, signal: job.ctrl.signal })
          }
        }
        if (res) {
          it.phase = 'verify'
          const done = await completeMedia(id, job.key, res.id)
          media = done.media
          jobStatus = done.jobStatus
        }
      }
      jobs.delete(job.key)
      items.value = items.value.filter((i) => i.key !== job.key)
      onDone(media, jobStatus)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      it.phase = 'error'
      it.error = errorMessage(err, 'อัปโหลดไม่สำเร็จ')
    } finally {
      job.ctrl = null
    }
  }

  async function pump() {
    if (running) return
    running = true
    try {
      for (;;) {
        const next = items.value.find((i) => i.phase === 'upload' && jobs.has(i.key) && !jobs.get(i.key)!.ctrl)
        if (!next) break
        await runOne(jobs.get(next.key)!)
      }
    } finally {
      running = false
    }
  }

  function retry(key: string) {
    const it = item(key)
    if (!it || !jobs.has(key)) return
    it.phase = 'upload'
    it.error = null
    void pump()
  }

  /** ยกเลิก/ทิ้ง — ลบแถวที่ BE อาจสร้างไว้แล้วด้วย (ไม่มีก็ได้ 404 ไม่เป็นไร) */
  async function cancel(key: string) {
    jobs.get(key)?.ctrl?.abort()
    jobs.delete(key)
    items.value = items.value.filter((i) => i.key !== key)
    if (jobId.value) await deleteMedia(jobId.value, key).catch(() => {})
  }

  return { items, busy, keys, countOf, ofVideoPhase, addPhotos, addVideos, retry, cancel }
}
