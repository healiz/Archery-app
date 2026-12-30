import { defineStore } from 'pinia'
import { mergeImportedSessions } from '@/core/backup'
import {
  createId,
  createSession as buildSession,
  finishSession,
  isCountedSession,
  normalizeConfig,
  setArrowAt,
  softDeleteSession,
} from '@/core/scoring'
import type { Arrow, Session, SessionConfig, SessionOnlineMeta } from '@/core/types'
import { cloneForStorage, sessionRepository } from '@/services/repository'

type SaveState = 'saved' | 'saving' | 'error'

interface SessionsState {
  sessions: Session[]
  ready: boolean
  loading: boolean
  pendingWrites: number
  saveError: string
}

export interface ImportSummary {
  added: number
  updated: number
  skipped: number
}

const SAVE_ERROR = '保存失败，请检查浏览器存储空间'

let initPromise: Promise<void> | null = null

function sortByUpdatedDesc(list: Session[]): Session[] {
  return list.slice().sort((a, b) => {
    const diff = (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
    if (diff !== 0) return diff
    return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  })
}

export const useSessionStore = defineStore('sessions', {
  state: (): SessionsState => ({
    sessions: [],
    ready: false,
    loading: false,
    pendingWrites: 0,
    saveError: '',
  }),

  getters: {
    visibleSessions: (state): Session[] =>
      sortByUpdatedDesc(state.sessions.filter((session) => !session.deletedAt)),

    activeSession(): Session | undefined {
      return this.visibleSessions.find((session) => session.status === 'active')
    },

    sessionById: (state) => {
      return (id: string): Session | undefined =>
        state.sessions.find((session) => session.id === id && !session.deletedAt)
    },

    countedSessions(): Session[] {
      return this.visibleSessions.filter(isCountedSession)
    },

    saveState(): SaveState {
      if (this.saveError) return 'error'
      return this.pendingWrites > 0 ? 'saving' : 'saved'
    },
  },

  actions: {
    async ensureReady(): Promise<void> {
      if (this.ready) return
      if (!initPromise) {
        initPromise = this.loadSessions().catch(() => {
          initPromise = null
        })
      }
      await initPromise
    },

    async loadSessions(): Promise<void> {
      if (this.loading) return
      this.loading = true
      try {
        const all = await sessionRepository.getAll()
        this.sessions = all.filter(
          (session) => session && typeof session.id === 'string' && Array.isArray(session.ends),
        )
        this.ready = true
        this.saveError = ''
      } catch (error) {
        console.warn('[sessions] 读取本地数据失败', error)
        this.ready = true
        this.saveError = '读取本地数据失败，请检查浏览器存储权限'
      } finally {
        this.loading = false
      }
    },

    upsertLocal(session: Session): void {
      const index = this.sessions.findIndex((item) => item.id === session.id)
      if (index >= 0) this.sessions.splice(index, 1, session)
      else this.sessions.push(session)
    },

    async trackWrite(task: () => Promise<void>): Promise<boolean> {
      this.pendingWrites += 1
      this.saveError = ''
      try {
        await task()
        return true
      } catch (error) {
        console.warn('[sessions] 写入本地数据失败', error)
        this.saveError = SAVE_ERROR
        return false
      } finally {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1)
      }
    },

    /** 乐观更新一支箭并排队落库；存储写入串行执行，返回更新后的会话。 */
    updateArrow(
      sessionId: string,
      endIndex: number,
      arrowIndex: number,
      arrow: Arrow | null,
    ): Session | null {
      const session = this.sessions.find((item) => item.id === sessionId && !item.deletedAt)
      if (!session || session.status !== 'active') return null

      let updated: Session
      try {
        updated = setArrowAt(session, endIndex, arrowIndex, arrow)
      } catch (error) {
        console.warn('[sessions] 更新箭位失败', error)
        return null
      }

      this.upsertLocal(updated)
      void this.trackWrite(() => sessionRepository.put(cloneForStorage(updated)))
      return updated
    },

    async finishActiveSession(sessionId: string): Promise<Session | null> {
      const session = this.sessions.find((item) => item.id === sessionId && !item.deletedAt)
      if (!session) return null
      if (session.status === 'finished') return session

      const updated = finishSession(session, new Date())
      this.upsertLocal(updated)
      await this.trackWrite(() => sessionRepository.put(cloneForStorage(updated)))
      return updated
    },

    /**
     * 开始新训练。若存在进行中的旧训练，会先按已记成绩结束并保存，再创建新训练。
     * 写库失败时返回 null，不修改本地状态。
     */
    async startSession(
      rawConfig: SessionConfig,
      onlineMeta?: SessionOnlineMeta,
    ): Promise<Session | null> {
      let config: SessionConfig
      try {
        config = normalizeConfig(rawConfig)
      } catch (error) {
        console.warn('[sessions] 训练配置无效', error)
        return null
      }

      const now = new Date()
      const newSession = buildSession(config, now, createId())
      if (onlineMeta) {
        newSession.online = {
          matchCode: String(onlineMeta.matchCode || '').trim().toUpperCase(),
          entryId: String(onlineMeta.entryId || '').trim(),
          matchTitle: String(onlineMeta.matchTitle || '').slice(0, 40),
          photoPolicy: onlineMeta.photoPolicy,
        }
      }
      const activeOld = this.sessions.filter(
        (item) => !item.deletedAt && item.status === 'active',
      )
      const finishedOld = activeOld.map((item) => finishSession(item, now))
      const toPersist = [...finishedOld, newSession]

      const ok = await this.trackWrite(() =>
        sessionRepository.bulkPut(toPersist.map((item) => cloneForStorage(item))),
      )
      if (!ok) return null

      for (const item of finishedOld) this.upsertLocal(item)
      this.upsertLocal(newSession)
      return newSession
    },

    async deleteSession(sessionId: string): Promise<boolean> {
      const session = this.sessions.find((item) => item.id === sessionId && !item.deletedAt)
      if (!session) return false
      const updated = softDeleteSession(session, new Date())
      this.upsertLocal(updated)
      return this.trackWrite(() => sessionRepository.put(cloneForStorage(updated)))
    },

    async retrySave(sessionId: string): Promise<boolean> {
      const session = this.sessions.find((item) => item.id === sessionId && !item.deletedAt)
      if (!session) return false
      return this.trackWrite(() => sessionRepository.put(cloneForStorage(session)))
    },

    async importSessions(incoming: Session[]): Promise<ImportSummary | null> {
      const result = mergeImportedSessions(this.sessions, incoming)
      if (result.changed.length > 0) {
        const ok = await this.trackWrite(() =>
          sessionRepository.bulkPut(result.changed.map((item) => cloneForStorage(item))),
        )
        if (!ok) return null
        this.sessions = result.sessions
      }
      return { added: result.added, updated: result.updated, skipped: result.skipped }
    },

    async clearAll(): Promise<boolean> {
      const ok = await this.trackWrite(() => sessionRepository.clear())
      if (ok) this.sessions = []
      return ok
    },
  },
})
