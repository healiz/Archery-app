import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createEmptyData, type DbData } from './types'

export interface TransactionOutcome<T> {
  result: T
  changed: boolean
}

/**
 * 本地 JSON 文件存储：内存中读写，所有变更经单一队列串行执行，
 * 有变化时先写临时文件再原子替换 db.json；上传照片存放在 uploads 目录。
 */
export class JsonStore {
  private data: DbData = createEmptyData()
  private queue: Promise<void> = Promise.resolve()
  private ready = false

  constructor(
    private readonly dbPath: string,
    private readonly uploadDir: string,
  ) {}

  async init(): Promise<void> {
    if (this.ready) return
    await mkdir(path.dirname(this.dbPath), { recursive: true })
    await mkdir(this.uploadDir, { recursive: true })
    try {
      const raw = await readFile(this.dbPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<DbData>
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.matches) ||
        !Array.isArray(parsed.entries) ||
        !Array.isArray(parsed.events)
      ) {
        throw new Error('数据文件结构无效')
      }
      this.data = {
        schemaVersion: 1,
        matches: parsed.matches,
        entries: parsed.entries,
        events: parsed.events,
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        // 文件损坏时先保留现场，避免启动失败导致服务无法使用。
        const backup = `${this.dbPath}.corrupt-${Date.now()}.bak`
        try {
          await rename(this.dbPath, backup)
          console.warn(`[store] 数据文件无法读取，已备份到 ${backup} 并重新开始。`)
        } catch {
          console.warn('[store] 数据文件无法读取，将重新开始。')
        }
      }
      this.data = createEmptyData()
    }
    this.ready = true
  }

  /** 串行执行一次读写事务；回调返回 changed=false 时不会写盘。 */
  transaction<T>(
    fn: (data: DbData) => TransactionOutcome<T> | Promise<TransactionOutcome<T>>,
  ): Promise<T> {
    const run = this.queue.then(async () => {
      if (!this.ready) await this.init()
      const outcome = await fn(this.data)
      if (outcome.changed) await this.persist()
      return outcome.result
    })
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async persist(): Promise<void> {
    const tmpPath = `${this.dbPath}.${process.pid}.${Date.now()}.tmp`
    await writeFile(tmpPath, JSON.stringify(this.data, null, 2), 'utf8')
    await rename(tmpPath, this.dbPath)
  }

  private photoPath(id: string, ext: string): string {
    return path.join(this.uploadDir, `${id}.${ext}`)
  }

  async writePhoto(id: string, ext: string, buffer: Buffer): Promise<void> {
    await writeFile(this.photoPath(id, ext), buffer)
  }

  async readPhoto(id: string, ext: string): Promise<Buffer | null> {
    try {
      return await readFile(this.photoPath(id, ext))
    } catch {
      return null
    }
  }

  async removePhoto(id: string, ext: string): Promise<void> {
    try {
      await unlink(this.photoPath(id, ext))
    } catch {
      // 文件不存在时忽略。
    }
  }
}
