/**
 * สุ่มรหัสผ่านให้ dev ส่งต่อให้เจ้าของบัญชี — ใช้ทั้งกล่องสร้างผู้ใช้และกล่องแก้ไข (ตั้งรหัสใหม่)
 *
 * ไม่มีตัวที่สับสนง่าย (0/O 1/l/I) เพราะต้องพิมพ์ตามบนมือถือบ่อย
 * 12 ตัวจาก 55 ตัวอักษร ≈ 69 บิต · ใช้ crypto.getRandomValues ไม่ใช่ Math.random
 */
const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function randomPassword(length = 12): string {
  const bytes = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(bytes, (n) => PASSWORD_CHARS[n % PASSWORD_CHARS.length]).join('')
}
