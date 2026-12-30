import { IndexedDbSessionRepository } from './indexedDbRepository'
import { LocalStorageSessionRepository } from './localStorageRepository'
import type { SessionRepository } from './repositoryTypes'

export type { SessionRepository } from './repositoryTypes'
export { cloneForStorage } from './repositoryTypes'

function createRepository(): SessionRepository {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbSessionRepository()
  }
  return new LocalStorageSessionRepository()
}

export const sessionRepository: SessionRepository = createRepository()

/** 供设置页展示的存储引擎名称。 */
export const storageEngineLabel = sessionRepository instanceof IndexedDbSessionRepository
  ? 'IndexedDB 本地数据库'
  : 'localStorage 本地存储（降级）'
