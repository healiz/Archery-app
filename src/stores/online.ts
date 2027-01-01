import { defineStore } from 'pinia'
import type {
  JoinMatchResponse,
  MatchDetailResponse,
  PublicMatch,
} from '@/core/match'
import { createId } from '@/core/scoring'
import type { ApiAuth } from '@/services/onlineApi'
import { checkHealth } from '@/services/onlineApi'

const STORAGE_KEY = 'shihuanji:online:v1'

/** 本机在某场比赛里的参赛身份（凭证只保存在本机）。 */
export interface LocalEntryLink {
  matchCode: string
  entryId: string
  entryToken: string
  nickname: string
  club: string
  /** 这场线上赛对应的本地训练记录 id，用于中断后继续与「线上赛」标记。 */
  sessionId: string | null
  updatedAt: string
}

export interface LocalSessionLink {
  matchCode: string
  entryId: string
}

export interface LocalMatchLink {
  code: string
  /** 主办方凭证（创建比赛时生成并保存在创建设备）。 */
  hostToken?: string
  hostName?: string
  entry?: LocalEntryLink
  snapshot?: PublicMatch
  lastVisitedAt: number
}

interface PersistedOnline {
  version: 1
  deviceId: string
  lastHostName: string
  lastNickname: string
  lastClub: string
  order: string[]
  matches: Record<string, LocalMatchLink>
  /** 本地训练 sessionId → 比赛/参赛记录，保留历史成绩的线上赛标记（含被作废后重新提交的旧记录）。 */
  sessionLinks: Record<string, LocalSessionLink>
}

export interface OnlineSessionMeta {
  matchCode: string
  entryId: string
  title: string
  entry: LocalEntryLink
  link: LocalMatchLink
}

export type HealthState = 'unknown' | 'online' | 'offline'

interface OnlineState {
  loaded: boolean
  deviceId: string
  lastHostName: string
  lastNickname: string
  lastClub: string
  order: string[]
  matches: Record<string, LocalMatchLink>
  sessionLinks: Record<string, LocalSessionLink>
  health: HealthState
  checkingHealth: boolean
  healthError: string
}

function emptyPersisted(): PersistedOnline {
  return {
    version: 1,
    deviceId: '',
    lastHostName: '',
    lastNickname: '',
    lastClub: '',
    order: [],
    matches: {},
    sessionLinks: {},
  }
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function sanitizePersisted(raw: unknown): PersistedOnline {
  const base = emptyPersisted()
  if (!raw || typeof raw !== 'object') return base
  const value = raw as Partial<PersistedOnline>
  base.deviceId = asString(value.deviceId)
  base.lastHostName = asString(value.lastHostName)
  base.lastNickname = asString(value.lastNickname)
  base.lastClub = asString(value.lastClub)
  const matches: Record<string, LocalMatchLink> = {}
  if (value.matches && typeof value.matches === 'object') {
    for (const key of Object.keys(value.matches)) {
      const item = (value.matches as Record<string, LocalMatchLink>)[key]
      if (!item || typeof item !== 'object' || typeof item.code !== 'string') continue
      const link: LocalMatchLink = {
        code: item.code,
        lastVisitedAt: typeof item.lastVisitedAt === 'number' ? item.lastVisitedAt : 0,
      }
      if (typeof item.hostToken === 'string' && item.hostToken) link.hostToken = item.hostToken
      if (typeof item.hostName === 'string') link.hostName = item.hostName
      if (item.entry && typeof item.entry === 'object' && typeof item.entry.entryId === 'string') {
        link.entry = {
          matchCode: asString(item.entry.matchCode, item.code),
          entryId: item.entry.entryId,
          entryToken: asString(item.entry.entryToken),
          nickname: asString(item.entry.nickname),
          club: asString(item.entry.club),
          sessionId: typeof item.entry.sessionId === 'string' ? item.entry.sessionId : null,
          updatedAt: asString(item.entry.updatedAt),
        }
      }
      if (item.snapshot && typeof item.snapshot === 'object' && typeof item.snapshot.title === 'string') {
        link.snapshot = item.snapshot
      }
      matches[link.code] = link
    }
  }
  base.matches = matches
  const order = Array.isArray(value.order)
    ? value.order.filter((code): code is string => typeof code === 'string' && Boolean(matches[code]))
    : []
  for (const code of Object.keys(matches)) {
    if (!order.includes(code)) order.push(code)
  }
  base.order = order
  const sessionLinks: Record<string, LocalSessionLink> = {}
  const rawLinks = (value as Partial<PersistedOnline>).sessionLinks
  if (rawLinks && typeof rawLinks === 'object') {
    for (const sessionId of Object.keys(rawLinks)) {
      const item = rawLinks[sessionId]
      if (!item || typeof item !== 'object') continue
      if (typeof item.matchCode !== 'string' || typeof item.entryId !== 'string') continue
      sessionLinks[sessionId] = { matchCode: item.matchCode, entryId: item.entryId }
    }
  }
  base.sessionLinks = sessionLinks
  return base
}

function pickSnapshot(match: PublicMatch): PublicMatch {
  return JSON.parse(JSON.stringify(match)) as PublicMatch
}

export const useOnlineStore = defineStore('online', {
  state: (): OnlineState => ({
    loaded: false,
    deviceId: '',
    lastHostName: '',
    lastNickname: '',
    lastClub: '',
    order: [],
    matches: {},
    sessionLinks: {},
    health: 'unknown',
    checkingHealth: false,
    healthError: '',
  }),

  getters: {
    knownMatches: (state): LocalMatchLink[] => {
      const list: LocalMatchLink[] = []
      for (const code of state.order) {
        const link = state.matches[code]
        if (link) list.push(link)
      }
      return list
    },

    /** 根据本地训练 sessionId 反查它对应的线上赛与参赛记录。 */
    sessionMeta: (state) => {
      return (sessionId: string): OnlineSessionMeta | null => {
        if (!sessionId) return null
        const resolve = (code: string, entryId: string): OnlineSessionMeta | null => {
          const link = state.matches[code]
          if (!link || !link.entry) return null
          if (link.entry.entryId !== entryId && link.entry.sessionId !== sessionId) return null
          return {
            matchCode: link.code,
            entryId,
            title: link.snapshot?.title ?? '线上赛',
            entry: link.entry,
            link,
          }
        }
        const indexed = state.sessionLinks[sessionId]
        if (indexed) {
          const meta = resolve(indexed.matchCode, indexed.entryId)
          if (meta) return meta
        }
        for (const code of Object.keys(state.matches)) {
          const link = state.matches[code]
          if (link && link.entry && link.entry.sessionId === sessionId) {
            return {
              matchCode: link.code,
              entryId: link.entry.entryId,
              title: link.snapshot?.title ?? '线上赛',
              entry: link.entry,
              link,
            }
          }
        }
        return null
      }
    },
  },

  actions: {
    load(): void {
      if (this.loaded) return
      let stored: unknown = null
      try {
        const raw = uni.getStorageSync(STORAGE_KEY) as unknown
        if (typeof raw === 'string' && raw) stored = JSON.parse(raw)
        else if (raw && typeof raw === 'object') stored = raw
      } catch {
        stored = null
      }
      const data = sanitizePersisted(stored)
      if (!data.deviceId || data.deviceId.length < 8) {
        // 设备标识：同一设备在同一场比赛只能有一条有效参赛记录；清除浏览器数据后会生成新标识。
        data.deviceId = createId()
      }
      this.deviceId = data.deviceId
      this.lastHostName = data.lastHostName
      this.lastNickname = data.lastNickname
      this.lastClub = data.lastClub
      this.order = data.order
      this.matches = data.matches
      this.loaded = true
      this.persist()
    },

    ensureLoaded(): void {
      if (!this.loaded) this.load()
    },

    persist(): void {
      if (!this.loaded) return
      const payload: PersistedOnline = {
        version: 1,
        deviceId: this.deviceId,
        lastHostName: this.lastHostName,
        lastNickname: this.lastNickname,
        lastClub: this.lastClub,
        order: this.order.slice(),
        matches: this.matches,
        sessionLinks: this.sessionLinks,
      }
      try {
        uni.setStorageSync(STORAGE_KEY, JSON.stringify(payload))
      } catch {
        // 本地凭证写入失败不影响已提交到服务端的成绩，忽略即可。
      }
    },

    authFor(code: string): ApiAuth {
      const link = this.matches[code]
      return {
        hostToken: link?.hostToken,
        entryToken: link?.entry?.entryToken,
      }
    },

    getLink(code: string): LocalMatchLink | undefined {
      return this.matches[code]
    },

    /** 把比赛记入本地列表并置顶。 */
    rememberMatch(code: string, info?: { hostName?: string }): LocalMatchLink {
      this.ensureLoaded()
      let link = this.matches[code]
      if (!link) {
        link = { code, lastVisitedAt: Date.now() }
        this.matches[code] = link
      }
      if (info?.hostName) link.hostName = info.hostName
      link.lastVisitedAt = Date.now()
      this.order = [code, ...this.order.filter((item) => item !== code)]
      return link
    },

    applySnapshot(code: string, match: PublicMatch): void {
      const link = this.rememberMatch(code, { hostName: match.hostName })
      link.snapshot = pickSnapshot(match)
      this.persist()
    },

    saveHost(code: string, hostToken: string, match: PublicMatch): void {
      const link = this.rememberMatch(code, { hostName: match.hostName })
      link.hostToken = hostToken
      link.snapshot = pickSnapshot(match)
      this.persist()
    },

    /** 保存/更新本机的参赛凭证；同一 entry 复用原 sessionId，重复加入不会丢本地进度。 */
    saveJoin(code: string, response: JoinMatchResponse): LocalMatchLink {
      const link = this.rememberMatch(code, { hostName: response.match.hostName })
      const existing = link.entry
      const sameEntry = Boolean(existing && existing.entryId === response.entry.id)
      if (sameEntry && existing?.sessionId) {
        this.sessionLinks[existing.sessionId] = { matchCode: code, entryId: existing.entryId }
      }
      link.entry = {
        matchCode: code,
        entryId: response.entry.id,
        entryToken: response.entryToken,
        nickname: response.entry.nickname,
        club: response.entry.club,
        sessionId: sameEntry ? (existing?.sessionId ?? null) : null,
        updatedAt: new Date().toISOString(),
      }
      link.snapshot = pickSnapshot(response.match)
      this.lastNickname = response.entry.nickname
      this.lastClub = response.entry.club
      this.persist()
      return link
    },

    bindSession(code: string, sessionId: string): void {
      const link = this.matches[code]
      if (!link || !link.entry) return
      link.entry.sessionId = sessionId
      link.entry.updatedAt = new Date().toISOString()
      this.sessionLinks[sessionId] = { matchCode: code, entryId: link.entry.entryId }
      this.persist()
    },

    clearSession(code: string): void {
      const link = this.matches[code]
      if (!link || !link.entry) return
      if (link.entry.sessionId) delete this.sessionLinks[link.entry.sessionId]
      link.entry.sessionId = null
      this.persist()
    },

    /** 应用详情响应：同步快照，并补全本机存的昵称/箭馆（以服务端为准）。 */
    applyDetail(code: string, detail: MatchDetailResponse): void {
      const link = this.rememberMatch(code, { hostName: detail.match.hostName })
      link.snapshot = pickSnapshot(detail.match)
      if (detail.myEntry && link.entry && link.entry.entryId === detail.myEntry.id) {
        link.entry.nickname = detail.myEntry.nickname
        link.entry.club = detail.myEntry.club
      }
      this.persist()
    },

    forgetMatch(code: string): void {
      delete this.matches[code]
      this.order = this.order.filter((item) => item !== code)
      for (const sessionId of Object.keys(this.sessionLinks)) {
        if (this.sessionLinks[sessionId]?.matchCode === code) delete this.sessionLinks[sessionId]
      }
      this.persist()
    },

    setLastHostName(name: string): void {
      this.ensureLoaded()
      this.lastHostName = name
      this.persist()
    },

    setLastParticipant(nickname: string, club: string): void {
      this.ensureLoaded()
      this.lastNickname = nickname
      this.lastClub = club
      this.persist()
    },

    async refreshHealth(): Promise<HealthState> {
      this.ensureLoaded()
      if (this.checkingHealth) return this.health
      this.checkingHealth = true
      this.healthError = ''
      try {
        await checkHealth()
        this.health = 'online'
      } catch (error) {
        this.health = 'offline'
        this.healthError = error instanceof Error ? error.message : '比赛服务暂不可用'
      } finally {
        this.checkingHealth = false
      }
      return this.health
    },
  },
})
