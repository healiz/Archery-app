import { CONFIG_LIMITS, getFace, isBowType, isFaceId } from './catalog'
import { arrowFromValue, validateConfig } from './scoring'
import type { Arrow, SessionConfig, TrainingSetup } from './types'

/** 线上约赛的产品限制与固定口径（前后端共用）。 */
export const MATCH_LIMITS = {
  titleMin: 2,
  titleMax: 30,
  descriptionMax: 200,
  hostNameMin: 1,
  hostNameMax: 20,
  nicknameMin: 1,
  nicknameMax: 16,
  clubMin: 1,
  clubMax: 24,
  participantLimitMin: 2,
  participantLimitMax: 200,
  durationMaxMs: 31 * 24 * 60 * 60 * 1000,
  invalidReasonMin: 2,
  invalidReasonMax: 80,
  deviceIdMin: 8,
  deviceIdMax: 100,
  photoMaxBytes: 2 * 1024 * 1024,
  codeLength: 6,
} as const

/** 截止后的补交宽限时间：15 分钟。 */
export const MATCH_GRACE_MS = 15 * 60 * 1000

/** 赛事码字符集：去掉容易混淆的 0 / O / 1 / I。 */
export const MATCH_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export type MatchStatus = 'open' | 'closed' | 'published' | 'cancelled'
export type MatchPhase = 'upcoming' | 'open' | 'grace' | 'closed' | 'published' | 'cancelled'
export type LeaderboardMode = 'immediate' | 'after_close'
export type PhotoPolicy = 'none' | 'optional' | 'required'

export const LEADERBOARD_MODES: { id: LeaderboardMode; name: string; desc: string }[] = [
  { id: 'immediate', name: '即时可见', desc: '提交后立即出现在榜单上' },
  { id: 'after_close', name: '截止后公布', desc: '截止后由主办方统一公布' },
]

export const PHOTO_POLICIES: { id: PhotoPolicy; name: string; desc: string }[] = [
  { id: 'none', name: '不要求', desc: '无需上传靶纸照片' },
  { id: 'optional', name: '选传', desc: '可上传靶纸照片供复核' },
  { id: 'required', name: '必传', desc: '提交成绩时必须附靶纸照片' },
]

export type MatchSetup = TrainingSetup

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface MatchCreateInput {
  title: string
  description?: string
  hostName: string
  config: TrainingSetup
  startsAt: string
  closesAt: string
  participantLimit: number
  leaderboardMode: LeaderboardMode
  photoPolicy: PhotoPolicy
}

export interface NormalizedMatchInput {
  title: string
  description: string
  hostName: string
  config: TrainingSetup
  startsAt: string
  closesAt: string
  participantLimit: number
  leaderboardMode: LeaderboardMode
  photoPolicy: PhotoPolicy
}

/** 比赛记录本体（公开字段，不含主办方凭证）。 */
export interface MatchRecord {
  code: string
  title: string
  description: string
  hostName: string
  config: TrainingSetup
  startsAt: string
  closesAt: string
  participantLimit: number
  leaderboardMode: LeaderboardMode
  photoPolicy: PhotoPolicy
  status: MatchStatus
  createdAt: string
  updatedAt: string
  closedAt: string | null
  publishedAt: string | null
  cancelledAt: string | null
}

export interface PublicMatch extends MatchRecord {
  graceEndsAt: string
  phase: MatchPhase
  participantCount: number
  /** 当前有效的已提交成绩数（不含被作废的成绩）。 */
  submissionCount: number
}

export interface ScorecardSummary {
  totalScore: number
  xCount: number
  /** 10 环数量，包含 X。 */
  tenCount: number
  missCount: number
  /** 长度 11，下标为环值：0 表示脱靶 M，10 含 X。 */
  ringCounts: number[]
}

export interface RankableScore {
  id: string
  summary: ScorecardSummary
  submittedAt: string
}

export interface RankedScore<T extends RankableScore> {
  item: T
  rank: number
  tied: boolean
}

export interface RankInfo {
  rank: number
  tied: boolean
  totalScore: number
  /** 与上一名（更高名次）的总环数差距；第一名或并列第一为 null。 */
  gapToPrevious: number | null
  /** 上一名的名次（可能因并列而不等于 rank - 1）。 */
  previousRank: number | null
  rankLabel: string
}

export interface PhotoMeta {
  mime: string
  size: number
}

export interface ScorecardView {
  id: string
  ends: Arrow[][]
  summary: ScorecardSummary
  submittedAt: string
  photo: PhotoMeta | null
}

export interface InvalidationView {
  reason: string
  invalidatedAt: string
  scorecard: ScorecardView
}

export interface EntryView {
  id: string
  nickname: string
  club: string
  joinedAt: string
  scorecard: ScorecardView | null
  invalidations: InvalidationView[]
  /** 以服务器当前时间判断，该参赛记录现在是否还能提交成绩。 */
  canSubmitNow: boolean
}

export interface MyEntryView extends EntryView {
  rankInfo: RankInfo | null
}

export interface LeaderboardRow {
  rank: number
  tied: boolean
  entryId: string
  nickname: string
  club: string
  totalScore: number
  xCount: number
  tenCount: number
  missCount: number
  submittedAt: string
  hasPhoto: boolean
  isMe: boolean
}

export interface LeaderboardView {
  visible: boolean
  /** 主办方提前查看尚未公开的榜单时为 true。 */
  provisional: boolean
  hiddenText: string
  rows: LeaderboardRow[]
}

export interface HostEventView {
  id: string
  at: string
  type: string
  message: string
}

export interface HostEntryView extends EntryView {
  rankInfo: RankInfo | null
}

export interface HostDataView {
  entries: HostEntryView[]
  events: HostEventView[]
  counts: {
    entries: number
    submitted: number
    valid: number
    pending: number
    invalidated: number
  }
}

export interface MatchDetailResponse {
  serverNow: string
  match: PublicMatch
  leaderboard: LeaderboardView
  myEntry: MyEntryView | null
  isHost: boolean
  hostData: HostDataView | null
}

export interface CreateMatchResponse {
  serverNow: string
  match: PublicMatch
  hostToken: string
}

export interface JoinMatchResponse {
  serverNow: string
  match: PublicMatch
  entry: MyEntryView
  entryToken: string
}

export interface SubmitScorecardResponse {
  serverNow: string
  match: PublicMatch
  entry: MyEntryView
  rankInfo: RankInfo | null
}

export interface HostMutationResponse {
  serverNow: string
  match: PublicMatch
  hostData: HostDataView
}

export interface ErrorResponse {
  error: {
    code: string
    message: string
  }
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

function toIsoMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export function normalizeTitle(value: unknown): Result<string> {
  const title = cleanText(value)
  if (title.length < MATCH_LIMITS.titleMin || title.length > MATCH_LIMITS.titleMax) {
    return { ok: false, error: `比赛名称需为 ${MATCH_LIMITS.titleMin}–${MATCH_LIMITS.titleMax} 个字` }
  }
  return { ok: true, value: title }
}

export function normalizeHostName(value: unknown): Result<string> {
  const hostName = cleanText(value)
  if (hostName.length < MATCH_LIMITS.hostNameMin || hostName.length > MATCH_LIMITS.hostNameMax) {
    return { ok: false, error: `主办方显示名需为 1–${MATCH_LIMITS.hostNameMax} 个字` }
  }
  return { ok: true, value: hostName }
}

export function normalizeNickname(value: unknown): Result<string> {
  const nickname = cleanText(value)
  if (nickname.length < MATCH_LIMITS.nicknameMin || nickname.length > MATCH_LIMITS.nicknameMax) {
    return { ok: false, error: `昵称需为 1–${MATCH_LIMITS.nicknameMax} 个字` }
  }
  return { ok: true, value: nickname }
}

export function normalizeClub(value: unknown): Result<string> {
  const club = cleanText(value)
  if (club.length < MATCH_LIMITS.clubMin || club.length > MATCH_LIMITS.clubMax) {
    return { ok: false, error: `所属箭馆需为 1–${MATCH_LIMITS.clubMax} 个字` }
  }
  return { ok: true, value: club }
}

export function normalizeInvalidReason(value: unknown): Result<string> {
  const reason = cleanText(value)
  if (reason.length < MATCH_LIMITS.invalidReasonMin || reason.length > MATCH_LIMITS.invalidReasonMax) {
    return {
      ok: false,
      error: `作废原因需为 ${MATCH_LIMITS.invalidReasonMin}–${MATCH_LIMITS.invalidReasonMax} 个字`,
    }
  }
  return { ok: true, value: reason }
}

export function isLeaderboardMode(value: unknown): value is LeaderboardMode {
  return value === 'immediate' || value === 'after_close'
}

export function isPhotoPolicy(value: unknown): value is PhotoPolicy {
  return value === 'none' || value === 'optional' || value === 'required'
}

export function normalizeSetup(raw: unknown): Result<MatchSetup> {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '比赛项目配置无效' }
  const value = raw as Record<string, unknown>
  const pseudoConfig = {
    name: 'match',
    bowType: value.bowType,
    distanceM: value.distanceM,
    faceId: value.faceId,
    arrowsPerEnd: value.arrowsPerEnd,
    endsCount: value.endsCount,
  } as SessionConfig
  // validateConfig 负责弓种 / 距离 / 靶面 / 每组箭数 / 组数的边界检查。
  const errors = validateConfig({ ...pseudoConfig, name: 'match' })
  if (errors.length > 0) return { ok: false, error: `比赛项目配置有误：${errors[0]}` }
  if (!isBowType(value.bowType) || !isFaceId(value.faceId)) {
    return { ok: false, error: '比赛项目配置有误' }
  }
  return {
    ok: true,
    value: {
      bowType: value.bowType,
      distanceM: value.distanceM as number,
      faceId: value.faceId,
      arrowsPerEnd: value.arrowsPerEnd as number,
      endsCount: value.endsCount as number,
    },
  }
}

/** 校验并规整创建比赛请求（时间均以服务器时间为准）。 */
export function normalizeMatchCreateInput(
  raw: unknown,
  now: Date | string | number = new Date(),
): Result<NormalizedMatchInput> {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '请求内容无效' }
  const value = raw as Record<string, unknown>
  const nowMs = toMs(now)

  const title = normalizeTitle(value.title)
  if (!title.ok) return title
  const hostName = normalizeHostName(value.hostName)
  if (!hostName.ok) return hostName
  const setup = normalizeSetup(value.config)
  if (!setup.ok) return setup

  const description = typeof value.description === 'string' ? value.description.trim() : ''
  if (description.length > MATCH_LIMITS.descriptionMax) {
    return { ok: false, error: `比赛简介不能超过 ${MATCH_LIMITS.descriptionMax} 个字` }
  }

  const startsAtMs = toIsoMs(value.startsAt)
  const closesAtMs = toIsoMs(value.closesAt)
  if (startsAtMs === null) return { ok: false, error: '开始时间格式无效' }
  if (closesAtMs === null) return { ok: false, error: '截止时间格式无效' }
  if (closesAtMs <= startsAtMs) return { ok: false, error: '截止时间必须晚于开始时间' }
  if (closesAtMs <= nowMs) return { ok: false, error: '截止时间必须晚于当前时间' }
  if (closesAtMs - startsAtMs > MATCH_LIMITS.durationMaxMs) {
    return { ok: false, error: '比赛时间窗口最长 31 天' }
  }

  const limit = value.participantLimit
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < MATCH_LIMITS.participantLimitMin ||
    limit > MATCH_LIMITS.participantLimitMax
  ) {
    return {
      ok: false,
      error: `人数上限需为 ${MATCH_LIMITS.participantLimitMin}–${MATCH_LIMITS.participantLimitMax} 的整数`,
    }
  }
  if (!isLeaderboardMode(value.leaderboardMode)) return { ok: false, error: '榜单公布方式无效' }
  if (!isPhotoPolicy(value.photoPolicy)) return { ok: false, error: '照片要求无效' }

  return {
    ok: true,
    value: {
      title: title.value,
      description,
      hostName: hostName.value,
      config: setup.value,
      startsAt: new Date(startsAtMs).toISOString(),
      closesAt: new Date(closesAtMs).toISOString(),
      participantLimit: limit,
      leaderboardMode: value.leaderboardMode,
      photoPolicy: value.photoPolicy,
    },
  }
}

export interface JoinInput {
  deviceId: string
  nickname: string
  club: string
}

export function normalizeJoinInput(raw: unknown): Result<JoinInput> {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '请求内容无效' }
  const value = raw as Record<string, unknown>
  const deviceId = typeof value.deviceId === 'string' ? value.deviceId.trim() : ''
  if (deviceId.length < MATCH_LIMITS.deviceIdMin || deviceId.length > MATCH_LIMITS.deviceIdMax) {
    return { ok: false, error: '设备标识无效' }
  }
  const nickname = normalizeNickname(value.nickname)
  if (!nickname.ok) return nickname
  const club = normalizeClub(value.club)
  if (!club.ok) return club
  return { ok: true, value: { deviceId, nickname: nickname.value, club: club.value } }
}

function toMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : Date.now()
}

export function graceEndsAt(closesAt: string, graceMs: number = MATCH_GRACE_MS): string {
  return new Date(Date.parse(closesAt) + graceMs).toISOString()
}

/** 按服务器当前时间推导比赛所处阶段；纯展示与校验共用。 */
export function resolveMatchPhase(
  match: Pick<MatchRecord, 'status' | 'startsAt' | 'closesAt'>,
  now: Date | string | number = new Date(),
  graceMs: number = MATCH_GRACE_MS,
): MatchPhase {
  if (match.status === 'cancelled') return 'cancelled'
  if (match.status === 'published') return 'published'
  const nowMs = toMs(now)
  const startsMs = Date.parse(match.startsAt)
  const closesMs = Date.parse(match.closesAt)
  if (match.status === 'closed') {
    return nowMs < closesMs + graceMs ? 'grace' : 'closed'
  }
  if (nowMs < startsMs) return 'upcoming'
  if (nowMs < closesMs) return 'open'
  return nowMs < closesMs + graceMs ? 'grace' : 'closed'
}

/** 比赛是否仍接受成绩提交（含截止后的补交宽限，默认 15 分钟）。 */
export function canSubmitMatchAt(
  match: Pick<MatchRecord, 'status' | 'startsAt' | 'closesAt'>,
  now: Date | string | number = new Date(),
  graceMs: number = MATCH_GRACE_MS,
): boolean {
  if (match.status === 'cancelled' || match.status === 'published') return false
  const nowMs = toMs(now)
  const startsMs = Date.parse(match.startsAt)
  const closesMs = Date.parse(match.closesAt)
  return nowMs >= startsMs && nowMs < closesMs + graceMs
}

/** 比赛是否仍允许新加入（未开赛、进行中、补交宽限期内，且未满员）。 */
export function canJoinMatchAt(
  match: Pick<MatchRecord, 'status' | 'startsAt' | 'closesAt'>,
  participantCount: number,
  participantLimit: number,
  now: Date | string | number = new Date(),
  graceMs: number = MATCH_GRACE_MS,
): boolean {
  const phase = resolveMatchPhase(match, now, graceMs)
  if (phase !== 'upcoming' && phase !== 'open' && phase !== 'grace') return false
  return participantCount < participantLimit
}

export function getPhotoPolicyName(policy: PhotoPolicy): string {
  return PHOTO_POLICIES.find((item) => item.id === policy)?.name ?? '不要求'
}

export function getLeaderboardModeName(mode: LeaderboardMode): string {
  return LEADERBOARD_MODES.find((item) => item.id === mode)?.name ?? '即时可见'
}

export function formatPhaseLabel(phase: MatchPhase): string {
  switch (phase) {
    case 'upcoming':
      return '未开赛'
    case 'open':
      return '进行中'
    case 'grace':
      return '已截止 · 可补交'
    case 'closed':
      return '已截止 · 待公布'
    case 'published':
      return '最终榜已公布'
    case 'cancelled':
      return '比赛已取消'
  }
}

export function buildMatchSessionConfig(
  match: Pick<MatchRecord, 'title' | 'config'>,
): SessionConfig {
  return {
    name: match.title.slice(0, CONFIG_LIMITS.nameMax),
    bowType: match.config.bowType,
    distanceM: match.config.distanceM,
    faceId: match.config.faceId,
    arrowsPerEnd: match.config.arrowsPerEnd,
    endsCount: match.config.endsCount,
  }
}

export function summarizeArrows(ends: Arrow[][]): ScorecardSummary {
  const ringCounts = Array.from({ length: 11 }, () => 0)
  let totalScore = 0
  let xCount = 0
  let tenCount = 0
  let missCount = 0
  for (const end of ends) {
    for (const arrow of end) {
      const value = Number.isInteger(arrow.value) && arrow.value >= 0 && arrow.value <= 10 ? arrow.value : 0
      ringCounts[value] += 1
      totalScore += value
      if (value === 10) tenCount += 1
      if (arrow.isX) xCount += 1
      if (value === 0) missCount += 1
    }
  }
  return { totalScore, xCount, tenCount, missCount, ringCounts }
}

/**
 * 校验提交的逐组箭值，必须与比赛配置的组数、每组箭数完全一致且每箭都属于当前靶面。
 * 返回只含 { value, isX } 的干净数据，不信任客户端的任何汇总字段。
 */
export function normalizeSubmittedEnds(raw: unknown, setup: MatchSetup): Result<Arrow[][]> {
  if (!Array.isArray(raw)) return { ok: false, error: '成绩数据格式无效' }
  if (raw.length !== setup.endsCount) {
    return { ok: false, error: `成绩组数应为 ${setup.endsCount} 组` }
  }
  const face = getFace(setup.faceId)
  const result: Arrow[][] = []
  for (let endIndex = 0; endIndex < raw.length; endIndex += 1) {
    const rawEnd = raw[endIndex]
    if (!Array.isArray(rawEnd)) return { ok: false, error: `第 ${endIndex + 1} 组成绩格式无效` }
    if (rawEnd.length !== setup.arrowsPerEnd) {
      return {
        ok: false,
        error: `第 ${endIndex + 1} 组应有 ${setup.arrowsPerEnd} 箭，实际为 ${rawEnd.length} 箭`,
      }
    }
    const end: Arrow[] = []
    for (let arrowIndex = 0; arrowIndex < rawEnd.length; arrowIndex += 1) {
      const item = rawEnd[arrowIndex] as Partial<Arrow> | null
      if (!item || typeof item !== 'object') {
        return { ok: false, error: `第 ${endIndex + 1} 组第 ${arrowIndex + 1} 箭未记录` }
      }
      if (typeof item.value !== 'number' || typeof item.isX !== 'boolean') {
        return { ok: false, error: `第 ${endIndex + 1} 组第 ${arrowIndex + 1} 箭格式无效` }
      }
      const arrow = arrowFromValue(item.value, item.isX, setup.faceId)
      if (!arrow) {
        return {
          ok: false,
          error: `第 ${endIndex + 1} 组第 ${arrowIndex + 1} 箭不适用于${face.name}`,
        }
      }
      end.push(arrow)
    }
    result.push(end)
  }
  return { ok: true, value: result }
}

/**
 * 排名比较器：返回值 < 0 表示 a 排在 b 前面。
 * 总环数 → X 数 → 10 环数（含 X）→ 9、8 … 1 环数依次比较。
 */
export function compareScoreSummaries(a: ScorecardSummary, b: ScorecardSummary): number {
  if (a.totalScore !== b.totalScore) return b.totalScore - a.totalScore
  if (a.xCount !== b.xCount) return b.xCount - a.xCount
  if (a.tenCount !== b.tenCount) return b.tenCount - a.tenCount
  for (let ring = 9; ring >= 1; ring -= 1) {
    const aCount = a.ringCounts[ring] ?? 0
    const bCount = b.ringCounts[ring] ?? 0
    if (aCount !== bCount) return bCount - aCount
  }
  return 0
}

/**
 * 对有效成绩排名：成绩相同并列（1, 1, 3 …），并列者按提交时间先后展示。
 */
export function rankScorecards<T extends RankableScore>(items: T[]): RankedScore<T>[] {
  const sorted = items.slice().sort((a, b) => {
    const byScore = compareScoreSummaries(a.summary, b.summary)
    if (byScore !== 0) return byScore
    const byTime = (Date.parse(a.submittedAt) || 0) - (Date.parse(b.submittedAt) || 0)
    if (byTime !== 0) return byTime
    return a.id.localeCompare(b.id)
  })
  const ranked: RankedScore<T>[] = []
  let currentRank = 0
  let previous: T | null = null
  sorted.forEach((item, index) => {
    if (!previous || compareScoreSummaries(previous.summary, item.summary) !== 0) {
      currentRank = index + 1
    }
    ranked.push({ item, rank: currentRank, tied: false })
    previous = item
  })
  for (let i = 0; i < ranked.length; i += 1) {
    const prevSame = i > 0 && ranked[i - 1].rank === ranked[i].rank
    const nextSame = i < ranked.length - 1 && ranked[i + 1].rank === ranked[i].rank
    ranked[i].tied = prevSame || nextSame
  }
  return ranked
}

export function buildRankInfo(
  rows: Pick<LeaderboardRow, 'entryId' | 'rank' | 'tied' | 'totalScore'>[],
  entryId: string,
): RankInfo | null {
  const row = rows.find((item) => item.entryId === entryId)
  if (!row) return null
  let previous: Pick<LeaderboardRow, 'rank' | 'totalScore'> | null = null
  for (const item of rows) {
    if (item.rank >= row.rank) continue
    if (!previous || item.rank > previous.rank) previous = { rank: item.rank, totalScore: item.totalScore }
  }
  const rankLabel = row.rank === 1 ? (row.tied ? '并列第 1 名' : '第 1 名') : `第 ${row.rank} 名`
  return {
    rank: row.rank,
    tied: row.tied,
    totalScore: row.totalScore,
    gapToPrevious: previous ? previous.totalScore - row.totalScore : null,
    previousRank: previous ? previous.rank : null,
    rankLabel,
  }
}

/** 用于展示的差距说明：第一名 / 并列第一 / 落后上一名多少环。 */
export function describeRankGap(info: RankInfo): string {
  if (info.rank === 1) return info.tied ? '并列第一' : '暂列第一'
  if (info.gapToPrevious === null) return '等待其他选手提交'
  if (info.gapToPrevious === 0) {
    return `与第 ${info.previousRank ?? info.rank - 1} 名总环相同，按小分排定名次`
  }
  return `距上一名（第 ${info.previousRank ?? info.rank - 1} 名）${info.gapToPrevious} 环`
}

/** 把本地日期时间格式化为「12月28日 10:00」，用于比赛时间展示。 */
export function formatMatchDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hh}:${mm}`
}

/** 把毫秒数格式化为倒计时 mm:ss 或 hh:mm:ss。 */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}
