import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Session } from '@/core/types'
import { cloneForStorage, type SessionRepository } from './repositoryTypes'

const DB_NAME = 'shihuanji-db'
const DB_VERSION = 1
const STORE_NAME = 'sessions'

interface ShihuanjiDB extends DBSchema {
  sessions: {
    key: string
    value: Session
  }
}

export class IndexedDbSessionRepository implements SessionRepository {
  private dbPromise: Promise<IDBPDatabase<ShihuanjiDB>> | null = null
  private writeChain: Promise<unknown> = Promise.resolve()

  private getDb(): Promise<IDBPDatabase<ShihuanjiDB>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<ShihuanjiDB>(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' })
          }
        },
      })
    }
    return this.dbPromise
  }

  /** 所有写操作串行执行，保证快速连点时后写入的一定是最新快照。 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(task, task)
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async getAll(): Promise<Session[]> {
    await this.writeChain
    const db = await this.getDb()
    const sessions = await db.getAll(STORE_NAME)
    return sessions.map((session) => cloneForStorage(session))
  }

  put(session: Session): Promise<void> {
    const snapshot = cloneForStorage(session)
    return this.enqueue(async () => {
      const db = await this.getDb()
      await db.put(STORE_NAME, snapshot)
    })
  }

  bulkPut(sessions: Session[]): Promise<void> {
    if (sessions.length === 0) return Promise.resolve()
    const snapshots = sessions.map((session) => cloneForStorage(session))
    return this.enqueue(async () => {
      const db = await this.getDb()
      const tx = db.transaction(STORE_NAME, 'readwrite')
      for (const snapshot of snapshots) {
        void tx.store.put(snapshot)
      }
      await tx.done
    })
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      const db = await this.getDb()
      await db.clear(STORE_NAME)
    })
  }
}
