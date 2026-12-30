import {
  CONFIG_LIMITS,
  getBowName,
  getFaceName,
  isBowType,
  isFaceId,
} from './catalog'
import { formatDateTime } from './format'
import {
  arrowFromValue,
  cloneSession,
  getSessionStats,
  keyFromArrow,
  normalizeConfig,
} from './scoring'
import type {
  Arrow,
  ArrowSlot,
  Session,
  SessionConfig,
  SessionOnlineMeta,
  SessionStatus,
} from './types'

export const BACKUP_APP = 'shihuanji'
export const BACKUP_SCHEMA_VERSION = 1
export const BACKUP_MAX_BYTES = 10 * 1024 * 1024

export interface BackupEnvelope {
  app: typeof BACKUP_APP
  schemaVersion: number
  exportedAt: string
  sessions: Session[]
}

export function createBackupEnvelope(
  sessions: Session[],
  now: Date = new Date(),
): BackupEnvelope {
  return {
    app: BACKUP_APP,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    sessions: sessions.filter((session) => !session.deletedAt).map(cloneSession),
  }
}

export function serializeBackup(sessions: Session[], now: Date = new Date()): string {
  return JSON.stringify(createBackupEnvelope(sessions, now), null, 2)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const time = Date.parse(value)
  if (Number.isNaN(time)) return null
  return new Date(time).toISOString()
}

function normalizeImportedArrow(raw: unknown, faceId: SessionConfig['faceId']): Arrow | null {
  if (!isRecord(raw)) return null
  if (typeof raw.value !== 'number' || !Number.isInteger(raw.value)) return null
  if (typeof raw.isX !== 'boolean') return null
  return arrowFromValue(raw.value, raw.isX, faceId)
}

function normalizeImportedOnline(raw: unknown): SessionOnlineMeta | null {
  if (!isRecord(raw)) return null
  const matchCode = typeof raw.matchCode === 'string' ? raw.matchCode.trim().toUpperCase() : ''
  const entryId = typeof raw.entryId === 'string' ? raw.entryId.trim() : ''
  const matchTitle = typeof raw.matchTitle === 'string' ? raw.matchTitle.trim() : ''
  const photoPolicy = raw.photoPolicy
  if (!matchCode || matchCode.length > 12) return null
  if (!entryId || entryId.length > 100) return null
  if (photoPolicy !== 'none' && photoPolicy !== 'optional' && photoPolicy !== 'required') return null
  return {
    matchCode,
    entryId,
    matchTitle: matchTitle.slice(0, CONFIG_LIMITS.nameMax),
    photoPolicy,
  }
}

function normalizeImportedSession(raw: unknown): Session | null {
  if (!isRecord(raw)) return null
  if (raw.deletedAt) return null
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null

  const configRaw = raw.config
  if (!isRecord(configRaw)) return null
  if (!isBowType(configRaw.bowType) || !isFaceId(configRaw.faceId)) return null
  if (typeof configRaw.distanceM !== 'number') return null
  if (typeof configRaw.arrowsPerEnd !== 'number') return null
  if (typeof configRaw.endsCount !== 'number') return null

  const createdAt = parseIsoDate(raw.createdAt)
  if (!createdAt) return null
  const updatedAt = parseIsoDate(raw.updatedAt) ?? createdAt

  let config: SessionConfig
  try {
    config = normalizeConfig({
      name:
        typeof configRaw.name === 'string' && configRaw.name.trim()
          ? configRaw.name
          : '导入的训练',
      bowType: configRaw.bowType,
      faceId: configRaw.faceId,
      distanceM: configRaw.distanceM,
      arrowsPerEnd: configRaw.arrowsPerEnd,
      endsCount: configRaw.endsCount,
    })
  } catch {
    return null
  }

  const status: SessionStatus = raw.status === 'active' ? 'active' : 'finished'
  let finishedAt = parseIsoDate(raw.finishedAt)
  if (status === 'finished' && !finishedAt) finishedAt = updatedAt
  if (status === 'active') finishedAt = null

  const rawEnds: unknown[] = Array.isArray(raw.ends) ? raw.ends : []
  const ends: ArrowSlot[][] = Array.from({ length: config.endsCount }, (_, endIndex) => {
    const rawEnd: unknown[] = Array.isArray(rawEnds[endIndex])
      ? (rawEnds[endIndex] as unknown[])
      : []
    return Array.from({ length: config.arrowsPerEnd }, (_, arrowIndex) =>
      normalizeImportedArrow(rawEnd[arrowIndex], config.faceId),
    )
  })

  const online = normalizeImportedOnline(raw.online)
  return {
    schemaVersion: 1,
    id: raw.id.trim().slice(0, 80),
    createdAt,
    updatedAt,
    finishedAt,
    status,
    config,
    ends,
    deletedAt: null,
    ...(online ? { online } : {}),
  }
}

export interface ParsedBackup {
  sessions: Session[]
  skipped: number
}

export function parseBackup(text: string): ParsedBackup {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('备份文件是空的')
  }
  if (text.length > BACKUP_MAX_BYTES) {
    throw new Error('备份文件超过 10MB，无法导入')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('文件不是有效的 JSON，请选择十环记导出的备份文件')
  }

  if (!isRecord(parsed)) throw new Error('备份文件结构不正确')
  if (parsed.app !== BACKUP_APP) throw new Error('这不是十环记的备份文件')

  const version = parsed.schemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new Error('备份文件缺少有效的版本号')
  }
  if (version > BACKUP_SCHEMA_VERSION) {
    throw new Error('备份文件版本过新，请升级应用后再导入')
  }
  if (!Array.isArray(parsed.sessions)) throw new Error('备份文件中没有训练记录列表')

  let skipped = 0
  const byId = new Map<string, Session>()

  for (const raw of parsed.sessions) {
    const session = normalizeImportedSession(raw)
    if (!session) {
      skipped += 1
      continue
    }
    const existing = byId.get(session.id)
    if (existing) {
      skipped += 1
      if (Date.parse(session.updatedAt) > Date.parse(existing.updatedAt)) {
        byId.set(session.id, session)
      }
    } else {
      byId.set(session.id, session)
    }
  }

  const sessions = Array.from(byId.values())
  if (sessions.length === 0) {
    throw new Error('备份文件中没有可导入的训练记录')
  }

  return { sessions, skipped }
}

export interface MergeResult {
  sessions: Session[]
  changed: Session[]
  added: number
  updated: number
  skipped: number
}

/** 按 id 合并：已存在的记录仅在导入版本 updatedAt 更新时覆盖。 */
export function mergeImportedSessions(existing: Session[], incoming: Session[]): MergeResult {
  const byId = new Map(existing.map((session) => [session.id, session]))
  const changed: Session[] = []
  let added = 0
  let updated = 0
  let skipped = 0

  for (const item of incoming) {
    const current = byId.get(item.id)
    if (!current) {
      byId.set(item.id, item)
      changed.push(item)
      added += 1
      continue
    }
    if (Date.parse(item.updatedAt) > Date.parse(current.updatedAt)) {
      byId.set(item.id, item)
      changed.push(item)
      updated += 1
    } else {
      skipped += 1
    }
  }

  return {
    sessions: Array.from(byId.values()),
    changed,
    added,
    updated,
    skipped,
  }
}

export const CSV_HEADERS = [
  '训练名称',
  '训练ID',
  '开始时间',
  '结束时间',
  '状态',
  '弓种',
  '距离(m)',
  '靶面',
  '每组箭数',
  '总组数',
  '组号',
  '箭序',
  '成绩',
  '环值',
  '是否X',
] as const

export function escapeCsvCell(value: string | number): string {
  const text = String(value ?? '')
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

/** 导出明细 CSV（UTF-8 带 BOM，方便 Excel 直接打开中文）。 */
export function buildCsv(sessions: Session[]): string {
  const rows: (string | number)[][] = [[...CSV_HEADERS]]
  const ordered = sessions
    .filter((session) => !session.deletedAt)
    .slice()
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))

  for (const session of ordered) {
    const stats = getSessionStats(session)
    const config = session.config
    const statusLabel =
      session.status === 'active' ? '进行中' : stats.isComplete ? '已完成' : '提前结束'

    session.ends.forEach((end, endIndex) => {
      end.forEach((arrow, arrowIndex) => {
        if (!arrow) return
        rows.push([
          config.name,
          session.id,
          formatDateTime(session.createdAt),
          session.finishedAt ? formatDateTime(session.finishedAt) : '',
          statusLabel,
          getBowName(config.bowType),
          config.distanceM,
          getFaceName(config.faceId),
          config.arrowsPerEnd,
          config.endsCount,
          endIndex + 1,
          arrowIndex + 1,
          keyFromArrow(arrow),
          arrow.value,
          arrow.isX ? '是' : '否',
        ])
      })
    })
  }

  return `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}\r\n`
}

export function describeBackupLimits(): string {
  return `单次最多 ${CONFIG_LIMITS.endsMax} 组 × ${CONFIG_LIMITS.arrowsPerEndMax} 箭`
}
