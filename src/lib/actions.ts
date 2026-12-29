import { atLeast, type Role } from './roles'

/**
 * สิทธิ์รายการกระทำฝั่งหน้าจอ — สำเนาของ ACTIONS ใน BE-R4/src/auth/actions.ts
 *
 * ที่นี่มีไว้ "ซ่อนปุ่ม + กันเส้นทาง" เท่านั้น BE บังคับจริงทุก endpoint (requireAction)
 * หน้าจอห้ามเช็ค role เอง ให้ถามด้วยชื่อการกระทำ: auth.canDo('sites.write')
 *
 * ผลจริงมาจาก user.actions ที่ BE ส่งมา · role ขั้นต่ำตรงนี้ใช้เฉพาะตอนยังไม่มีช่องนั้น
 * (user ที่แคชไว้ หรือ BE รุ่นก่อน) — ไม่งั้นช่วงที่เว็บขึ้นก่อน BE ปุ่มจะหายหมด
 */
export const ACTION_MIN_ROLE = {
  'sites.write': 'editor',
  'online.move': 'editor',
  'event-log.write': 'editor',
  'faults.import': 'editor',
  'faults.claim': 'editor',
  'faults.audit': 'editor',
  'surveys.manage-any': 'editor',
  'repairs.edit-any': 'editor',
  'line-survey.manage-any': 'editor',
  'olt.run': 'editor',

  'sites.import-grades': 'admin',
  'sites.import-kmz': 'admin',
  'faults.archive': 'admin',
  'tickets.archive': 'admin',
  'line-survey.routes': 'admin',
  'planwork.import': 'admin',
  'topology.edit': 'admin',
  'surveys.lookups': 'admin',
  'repairs.types': 'admin',
  'olt.cancel-any': 'admin',
  'users.manage': 'admin',

  'tickets.import': 'dev',
  'planwork.waive': 'dev',
  'planwork.delete': 'dev',
  'backup.rules': 'dev',
  'users.create': 'dev',
  'users.delete': 'dev',
  'users.edit-account': 'dev',
} as const satisfies Record<string, Role>

export type ActionKey = keyof typeof ACTION_MIN_ROLE

/** ผู้ใช้คนนี้ทำสิ่งนี้ได้ไหม — จังหวัดและความเป็นเจ้าของงานเป็นคนละชั้น ตรวจแยก */
export function canDo(
  user: { role: Role; actions?: string[] } | null | undefined,
  key: ActionKey,
): boolean {
  if (!user) return false
  if (user.actions) return user.actions.includes(key)
  return atLeast(user.role, ACTION_MIN_ROLE[key])
}
