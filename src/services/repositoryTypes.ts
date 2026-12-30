import type { Session } from '@/core/types'

export interface SessionRepository {
  getAll(): Promise<Session[]>
  put(session: Session): Promise<void>
  bulkPut(sessions: Session[]): Promise<void>
  clear(): Promise<void>
}

/** 存入存储前转为纯对象，避免 Pinia 响应式代理导致 IndexedDB 克隆失败。 */
export function cloneForStorage<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
