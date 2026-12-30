import type { Session } from '@/core/types'
import { cloneForStorage, type SessionRepository } from './repositoryTypes'

const STORAGE_KEY = 'shihuanji:sessions:v1'

/** 浏览器禁用 IndexedDB 时的降级实现。 */
export class LocalStorageSessionRepository implements SessionRepository {
  private read(): Session[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return []
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as Session[]) : []
    } catch {
      return []
    }
  }

  private write(sessions: Session[]): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions))
  }

  async getAll(): Promise<Session[]> {
    return this.read().filter((session) => session && typeof session.id === 'string').map(cloneForStorage)
  }

  async put(session: Session): Promise<void> {
    const list = this.read()
    const index = list.findIndex((item) => item.id === session.id)
    if (index >= 0) list[index] = cloneForStorage(session)
    else list.push(cloneForStorage(session))
    this.write(list)
  }

  async bulkPut(sessions: Session[]): Promise<void> {
    if (sessions.length === 0) return
    const list = this.read()
    const indexById = new Map(list.map((item, index) => [item.id, index]))
    for (const session of sessions) {
      const clone = cloneForStorage(session)
      const index = indexById.get(session.id)
      if (index === undefined) {
        indexById.set(session.id, list.length)
        list.push(clone)
      } else {
        list[index] = clone
      }
    }
    this.write(list)
  }

  async clear(): Promise<void> {
    localStorage.removeItem(STORAGE_KEY)
  }
}
