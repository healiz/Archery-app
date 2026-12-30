import { describe, expect, it } from 'vitest'
import {
  BACKUP_APP,
  BACKUP_SCHEMA_VERSION,
  buildCsv,
  createBackupEnvelope,
  escapeCsvCell,
  mergeImportedSessions,
  parseBackup,
  serializeBackup,
} from '../backup'
import { finishSession, setArrowAt, softDeleteSession } from '../scoring'
import { fillSession, makeConfig, makeFinishedSession } from './helpers'
import { createSession } from '../scoring'

const start = '2026-12-27T08:00:00.000Z'
const end = '2026-12-27T08:20:00.000Z'

const complete = makeFinishedSession(
  'complete-1',
  { name: '完整训练', arrowsPerEnd: 3, endsCount: 2 },
  ['X', '10', '9', '8', 'M', '7'],
  start,
  end,
)

const partial = finishSession(
  fillSession(createSession(makeConfig({ name: '提前结束' }), start, 'partial-1'), ['X', 'M', null, null, null, null]),
  end,
)

const deleted = softDeleteSession(complete, '2026-12-28T08:00:00.000Z')

describe('JSON 备份', () => {
  it('导出信封字段完整，并排除已删除训练', () => {
    const envelope = createBackupEnvelope([complete, partial, deleted], new Date('2026-12-28T09:00:00.000Z'))
    expect(envelope.app).toBe(BACKUP_APP)
    expect(envelope.schemaVersion).toBe(BACKUP_SCHEMA_VERSION)
    expect(envelope.exportedAt).toBe('2026-12-28T09:00:00.000Z')
    expect(envelope.sessions.map((s) => s.id)).toEqual(['complete-1', 'partial-1'])
  })

  it('序列化后的备份可以完整解析回来', () => {
    const text = serializeBackup([complete, partial])
    const parsed = parseBackup(text)
    expect(parsed.skipped).toBe(0)
    expect(parsed.sessions).toHaveLength(2)
    expect(parsed.sessions[0]).toEqual(complete)
    expect(parsed.sessions[1]).toEqual(partial)
    expect(parsed.sessions[1].status).toBe('finished')
  })

  it('新增弓种美猎与半环靶可正常导出导入', () => {
    const meilie = makeFinishedSession(
      'meilie-half',
      { name: '美猎半环训练', bowType: 'meilie', distanceM: 30, faceId: 'wa60-6', arrowsPerEnd: 3, endsCount: 2 },
      ['X', '5', '6', '9', '8', '7'],
      start,
      end,
    )
    const parsed = parseBackup(serializeBackup([meilie]))
    expect(parsed.skipped).toBe(0)
    expect(parsed.sessions[0]).toEqual(meilie)
    expect(parsed.sessions[0].config.bowType).toBe('meilie')
    expect(parsed.sessions[0].config.faceId).toBe('wa60-6')
  })

  it('解析时跳过无效记录、已删除记录与重复 id 的旧版本', () => {
    const newer = { ...complete, updatedAt: '2026-12-29T08:00:00.000Z', name: '更新版本' }
    const text = JSON.stringify({
      app: BACKUP_APP,
      schemaVersion: 1,
      exportedAt: end,
      sessions: [
        complete,
        newer,
        { id: 'broken' },
        null,
        { ...complete, id: 'deleted-in-backup', deletedAt: end },
      ],
    })
    const parsed = parseBackup(text)
    expect(parsed.sessions).toHaveLength(1)
    expect(parsed.sessions[0].id).toBe('complete-1')
    expect(parsed.sessions[0].config.name).toBe('完整训练')
    expect(parsed.sessions[0].updatedAt).toBe('2026-12-29T08:00:00.000Z')
    expect(parsed.skipped).toBe(4)
  })

  it('对新版本中缺失的箭位做安全补齐', () => {
    const raw = JSON.parse(serializeBackup([complete]))
    raw.sessions[0].ends = [[{ value: 9, isX: false }]]
    const parsed = parseBackup(JSON.stringify(raw))
    expect(parsed.sessions).toHaveLength(1)
    const session = parsed.sessions[0]
    expect(session.ends).toHaveLength(2)
    expect(session.ends[0]).toEqual([{ value: 9, isX: false }, null, null])
    expect(session.ends[1]).toEqual([null, null, null])
  })

  it('非法备份文件给出明确中文错误', () => {
    expect(() => parseBackup('')).toThrow('空的')
    expect(() => parseBackup('{not json')).toThrow('有效的 JSON')
    expect(() => parseBackup(JSON.stringify({ app: 'other', schemaVersion: 1, sessions: [] }))).toThrow('不是十环记')
    expect(() => parseBackup(JSON.stringify({ app: BACKUP_APP, schemaVersion: 99, sessions: [] }))).toThrow('版本过新')
    expect(() => parseBackup(JSON.stringify({ app: BACKUP_APP, schemaVersion: 1, sessions: 'nope' }))).toThrow('列表')
    expect(() => parseBackup(JSON.stringify({ app: BACKUP_APP, schemaVersion: 1, sessions: [{ bad: true }] }))).toThrow('没有可导入')
  })
})

describe('备份合并', () => {
  it('新增、更新、跳过分别计数，且只返回需要写库的记录', () => {
    const existingX = { ...complete, id: 'x', updatedAt: '2026-12-27T10:00:00.000Z', config: { ...complete.config, name: '旧 X' } }
    const existingY = { ...complete, id: 'y', updatedAt: '2026-12-27T10:00:00.000Z', config: { ...complete.config, name: '旧 Y' } }

    const incomingX = { ...existingX, updatedAt: '2026-12-27T09:00:00.000Z', config: { ...existingX.config, name: '更旧 X' } }
    const incomingY = { ...existingY, updatedAt: '2026-12-27T11:00:00.000Z', config: { ...existingY.config, name: '新 Y' } }
    const incomingZ = { ...complete, id: 'z', updatedAt: '2026-12-27T09:30:00.000Z', config: { ...complete.config, name: '新 Z' } }

    const result = mergeImportedSessions([existingX, existingY], [incomingX, incomingY, incomingZ])

    expect(result.added).toBe(1)
    expect(result.updated).toBe(1)
    expect(result.skipped).toBe(1)
    expect(result.sessions.map((s) => s.id)).toEqual(['x', 'y', 'z'])
    expect(result.sessions.find((s) => s.id === 'x')!.config.name).toBe('旧 X')
    expect(result.sessions.find((s) => s.id === 'y')!.config.name).toBe('新 Y')
    expect(result.changed.map((s) => s.id).sort()).toEqual(['y', 'z'])
  })

  it('线上赛标记随备份导出与导入保留，非法标记被忽略', () => {
    const onlineSession = makeFinishedSession(
      'online-1',
      { name: '线上赛', arrowsPerEnd: 3, endsCount: 2 },
      ['X', '10', '9', '8', '7', '6'],
      start,
      end,
    )
    onlineSession.online = {
      matchCode: 'abc234',
      entryId: 'entry_123',
      matchTitle: '元旦线上赛',
      photoPolicy: 'required',
    }
    const envelope = createBackupEnvelope([onlineSession], new Date('2026-12-28T09:00:00.000Z'))
    const parsed = parseBackup(JSON.stringify(envelope))
    expect(parsed.sessions[0].online).toEqual({
      matchCode: 'ABC234',
      entryId: 'entry_123',
      matchTitle: '元旦线上赛',
      photoPolicy: 'required',
    })

    const raw = JSON.parse(JSON.stringify(envelope)) as {
      sessions: Record<string, unknown>[]
    }
    raw.sessions[0].online = {
      matchCode: 'abc234',
      entryId: 'entry_123',
      matchTitle: '标题',
      photoPolicy: 'bad',
    }
    const invalid = parseBackup(JSON.stringify(raw))
    expect(invalid.sessions[0].online).toBeUndefined()
  })

  it('更新时间相同则跳过', () => {
    const incoming = { ...complete }
    const result = mergeImportedSessions([complete], [incoming])
    expect(result.added).toBe(0)
    expect(result.updated).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.changed).toHaveLength(0)
  })
})

describe('CSV 导出', () => {
  it('正确转义逗号、引号和换行', () => {
    expect(escapeCsvCell('plain')).toBe('plain')
    expect(escapeCsvCell('a,b')).toBe('"a,b"')
    expect(escapeCsvCell('a"b')).toBe('"a""b"')
    expect(escapeCsvCell('a\nb')).toBe('"a\nb"')
  })

  it('每条已记录箭输出一行，未记的箭不输出，并带 UTF-8 BOM', () => {
    const special = finishSession(
      fillSession(createSession(makeConfig({ name: '训练, "A"', arrowsPerEnd: 3, endsCount: 2 }), start, 'csv-1'), ['X', 'M', null, null, null, null], new Date(end)),
      end,
    )
    const csv = buildCsv([partial, special, deleted])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    // 表头 1 行；partial 2 支箭；special 2 支箭（deleted 被排除）
    expect(lines).toHaveLength(5)
    expect(lines[0]).toContain('训练名称')
    expect(lines[0]).toContain('是否X')
    expect(lines.some((line) => line.includes('"训练, ""A"""'))).toBe(true)
    expect(lines.some((line) => line.includes(',X,10,是'))).toBe(true)
    expect(lines.some((line) => line.includes(',M,0,否'))).toBe(true)
    expect(lines.every((line) => !line.includes('完整训练'))).toBe(true)
    expect(lines.filter((line) => line.includes('提前结束')).length).toBe(4)
  })

  it('完整训练状态为已完成，且列数一致', () => {
    const csv = buildCsv([complete])
    const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    expect(lines).toHaveLength(7)
    expect(lines[1]).toContain('已完成')
    expect(lines[1]).toContain('反曲弓')
    const columnCount = lines[0].split(',').length
    expect(columnCount).toBe(15)
    for (const line of lines.slice(1)) {
      expect(line.split(',').length).toBe(columnCount)
    }
  })
})
