import type { Arrow } from '../../src/core/types'
import type { MatchRecord, ScorecardSummary } from '../../src/core/match'

export interface StoredPhoto {
  id: string
  mime: 'image/jpeg' | 'image/png' | 'image/webp'
  size: number
  ext: 'jpg' | 'png' | 'webp'
}

export interface StoredScorecard {
  id: string
  ends: Arrow[][]
  summary: ScorecardSummary
  submittedAt: string
  photo: StoredPhoto | null
  /** 逐箭数据与照片内容的指纹，用于重复提交的幂等判断。 */
  hash: string
}

export interface StoredInvalidation {
  reason: string
  invalidatedAt: string
  scorecard: StoredScorecard
}

export interface StoredEntry {
  id: string
  matchCode: string
  deviceId: string
  nickname: string
  club: string
  joinedAt: string
  entryTokenHash: string
  scorecard: StoredScorecard | null
  invalidations: StoredInvalidation[]
}

export interface StoredMatch extends MatchRecord {
  hostTokenHash: string
}

export interface StoredEvent {
  id: string
  matchCode: string
  at: string
  type: string
  message: string
}

export interface DbData {
  schemaVersion: 1
  matches: StoredMatch[]
  entries: StoredEntry[]
  events: StoredEvent[]
}

export function createEmptyData(): DbData {
  return { schemaVersion: 1, matches: [], entries: [], events: [] }
}
