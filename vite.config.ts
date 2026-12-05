import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/**
 * app-version.json — แอปมือถือ (MB-R4 src/lib/app-version.ts) อ่านไฟล์นี้เพื่อบังคับลง APK ใหม่
 *
 * ค่ามาจาก env ตอน build (ตั้งบน Vercel เหมือน VITE_API_URL — แก้แล้วต้อง redeploy):
 *   APP_MIN_VERSION  เวอร์ชัน APK ขั้นต่ำ รูปแบบ x.y.z ตรงกับ version ใน app.json ของ MB-R4 (เช่น 0.3.0)
 *   APP_APK_URL      ลิงก์ดาวน์โหลด APK (https)
 * ไม่ตั้ง/รูปแบบผิด = null = แอปไม่บล็อกใคร (build ไม่ล้ม แค่เตือนใน log)
 * ไม่ใช้ prefix VITE_ เพราะไม่ต้องฝังลงโค้ดเว็บ · ไฟล์อยู่ราก dist Vercel ส่งไฟล์จริงก่อน rewrite ไป index.html
 */
function appVersionFile(mode: string): Plugin {
  return {
    name: 'r4-app-version',
    apply: 'build',
    generateBundle() {
      const env = loadEnv(mode, process.cwd(), 'APP_')
      const rawMin = (env.APP_MIN_VERSION ?? '').trim()
      const rawUrl = (env.APP_APK_URL ?? '').trim()
      const minVersion = /^\d+\.\d+\.\d+$/.test(rawMin) ? rawMin : null
      const apkUrl = rawUrl.startsWith('https://') ? rawUrl : null
      if (rawMin && !minVersion) this.warn(`APP_MIN_VERSION "${rawMin}" ไม่ใช่รูปแบบ x.y.z — ไม่บังคับอัปเดต`)
      if (rawUrl && !apkUrl) this.warn('APP_APK_URL ต้องขึ้นต้นด้วย https:// — ไม่ใส่ลิงก์ดาวน์โหลด')
      if (minVersion && !apkUrl) this.warn('ตั้ง APP_MIN_VERSION แต่ไม่มี APP_APK_URL — แอปเก่าจะถูกบล็อกโดยไม่มีปุ่มดาวน์โหลด')
      this.emitFile({
        type: 'asset',
        fileName: 'app-version.json',
        source: `${JSON.stringify({ minVersion, apkUrl }, null, 2)}\n`,
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [vue(), tailwindcss(), appVersionFile(mode)],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173 },
}))
