import { randomInt } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  MATCH_CODE_ALPHABET,
  MATCH_GRACE_MS,
  MATCH_LIMITS,
  buildRankInfo,
  canSubmitMatchAt,
  graceEndsAt,
  normalizeInvalidReason,
  normalizeJoinInput,
  normalizeMatchCreateInput,
  normalizeSubmittedEnds,
  rankScorecards,
  resolveMatchPhase,
  summarizeArrows,
  type CreateMatchResponse,
  type HostDataView,
  type HostEntryView,
  type HostMutationResponse,
  type JoinMatchResponse,
  type LeaderboardRow,
  type LeaderboardView,
  type MatchDetailResponse,
  type MatchPhase,
  type MyEntryView,
  type PublicMatch,
  type RankInfo,
  type ScorecardView,
  type SubmitScorecardResponse,
} from '../../src/core/match'
import { parsePhotoDataUrl } from './photo'
import { generateToken, hashToken, randomId, sha256Text, tokenMatches } from './security'
import type { JsonStore } from './store'
import type {
  DbData,
  StoredEntry,
  StoredEvent,
  StoredMatch,
  StoredScorecard,
} from './types'

export interface AppOptions {
  store: JsonStore
  /** 可注入时钟，便于测试截止、宽限与公布流程。 */
  now?: () => Date
  /** JSON 请求体上限，默认 6MB（足够 2MB 照片的 base64 编码）。 */
  bodyLimitBytes?: number
  /** 截止后的补交宽限时长，默认 15 分钟；测试与本地演练可缩短。 */
  graceMs?: number
}

type ApiResult =
  | { kind: 'json'; status: number; body: unknown }
  | { kind: 'binary'; status: number; headers: Record<string, string>; buffer: Buffer }

class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

interface RequestTokens {
  hostToken?: string
  entryToken?: string
}

function headerValue(req: IncomingMessage, name: string): string {
  const raw = req.headers[name.toLowerCase()]
  if (Array.isArray(raw)) return (raw[0] ?? '').trim()
  return (raw ?? '').trim()
}

function getTokens(req: IncomingMessage): RequestTokens {
  const hostToken = headerValue(req, 'x-host-token')
  const entryToken = headerValue(req, 'x-entry-token')
  return {
    hostToken: hostToken || undefined,
    entryToken: entryToken || undefined,
  }
}

function readJsonBody(req: IncomingMessage, limitBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0
    let settled = false
    let tooLarge = false
    const chunks: Buffer[] = []
    const fail = (error: HttpError) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk: Buffer | string) => {
      if (tooLarge || settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > limitBytes) {
        tooLarge = true
        fail(
          new HttpError(
            413,
            'PAYLOAD_TOO_LARGE',
            '请求内容过大，请压缩靶纸照片后重试（照片不超过 2MB）',
          ),
        )
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (tooLarge || settled) return
      settled = true
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', '请求内容不是有效的 JSON'))
      }
    })
    req.on('error', () => fail(new HttpError(400, 'BAD_REQUEST', '读取请求内容失败')))
  })
}

function getEntries(data: DbData, code: string): StoredEntry[] {
  return data.entries.filter((entry) => entry.matchCode === code)
}

function requireMatch(data: DbData, rawCode: string): StoredMatch {
  const code = String(rawCode ?? '').trim().toUpperCase()
  const match = data.matches.find((item) => item.code === code)
  if (!match) throw new HttpError(404, 'MATCH_NOT_FOUND', '没有找到这场比赛，请检查赛事码')
  return match
}

function requireHost(data: DbData, rawCode: string, tokens: RequestTokens): StoredMatch {
  const match = requireMatch(data, rawCode)
  if (!tokenMatches(tokens.hostToken, match.hostTokenHash)) {
    throw new HttpError(401, 'INVALID_HOST_TOKEN', '主办方凭证无效，无法管理这场比赛')
  }
  return match
}

function pushEvent(
  data: DbData,
  matchCode: string,
  at: Date,
  type: string,
  message: string,
): void {
  const event: StoredEvent = {
    id: randomId('evt'),
    matchCode,
    at: at.toISOString(),
    type,
    message,
  }
  data.events.push(event)
}

/** 到达截止时间后把 open 落为 closed（只落一次，并写入主办方操作记录）。 */
function syncAutoClose(data: DbData, match: StoredMatch, nowDate: Date): boolean {
  if (match.status !== 'open') return false
  if (nowDate.getTime() < Date.parse(match.closesAt)) return false
  match.status = 'closed'
  match.closedAt = match.closesAt
  match.updatedAt = nowDate.toISOString()
  pushEvent(data, match.code, nowDate, 'auto_closed', '到达截止时间，自动停止提交')
  return true
}

function generateMatchCode(data: DbData): string {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    let code = ''
    for (let i = 0; i < MATCH_LIMITS.codeLength; i += 1) {
      code += MATCH_CODE_ALPHABET[randomInt(MATCH_CODE_ALPHABET.length)]
    }
    if (!data.matches.some((item) => item.code === code)) return code
  }
  throw new HttpError(500, 'INTERNAL', '生成赛事码失败，请重试')
}

function toPublicMatch(
  match: StoredMatch,
  entries: StoredEntry[],
  nowDate: Date,
  graceMs: number,
): PublicMatch {
  return {
    code: match.code,
    title: match.title,
    description: match.description,
    hostName: match.hostName,
    config: { ...match.config },
    startsAt: match.startsAt,
    closesAt: match.closesAt,
    graceEndsAt: graceEndsAt(match.closesAt, graceMs),
    participantLimit: match.participantLimit,
    leaderboardMode: match.leaderboardMode,
    photoPolicy: match.photoPolicy,
    status: match.status,
    phase: resolveMatchPhase(match, nowDate, graceMs),
    createdAt: match.createdAt,
    updatedAt: match.updatedAt,
    closedAt: match.closedAt,
    publishedAt: match.publishedAt,
    cancelledAt: match.cancelledAt,
    participantCount: entries.length,
    submissionCount: entries.filter((entry) => Boolean(entry.scorecard)).length,
  }
}

function toScorecardView(scorecard: StoredScorecard): ScorecardView {
  return {
    id: scorecard.id,
    ends: scorecard.ends,
    summary: scorecard.summary,
    submittedAt: scorecard.submittedAt,
    photo: scorecard.photo ? { mime: scorecard.photo.mime, size: scorecard.photo.size } : null,
  }
}

function toEntryView(entry: StoredEntry, match: StoredMatch, nowDate: Date, graceMs: number) {
  return {
    id: entry.id,
    nickname: entry.nickname,
    club: entry.club,
    joinedAt: entry.joinedAt,
    scorecard: entry.scorecard ? toScorecardView(entry.scorecard) : null,
    invalidations: entry.invalidations.map((invalidation) => ({
      reason: invalidation.reason,
      invalidatedAt: invalidation.invalidatedAt,
      scorecard: toScorecardView(invalidation.scorecard),
    })),
    canSubmitNow: canSubmitMatchAt(match, nowDate, graceMs),
  }
}

interface RankedEntries {
  rows: LeaderboardRow[]
  infoByEntry: Map<string, RankInfo>
}

/** 只拿有效成绩（未被作废且已提交）做排名；名次并列规则见 rankScorecards。 */
function rankEntries(entries: StoredEntry[]): RankedEntries {
  const valid = entries.filter(
    (entry): entry is StoredEntry & { scorecard: StoredScorecard } => Boolean(entry.scorecard),
  )
  const byId = new Map(valid.map((entry) => [entry.id, entry]))
  const ranked = rankScorecards(
    valid.map((entry) => ({
      id: entry.id,
      summary: entry.scorecard.summary,
      submittedAt: entry.scorecard.submittedAt,
    })),
  )
  const rows: LeaderboardRow[] = ranked.map(({ item, rank, tied }) => {
    const entry = byId.get(item.id) as StoredEntry & { scorecard: StoredScorecard }
    const scorecard = entry.scorecard
    return {
      rank,
      tied,
      entryId: entry.id,
      nickname: entry.nickname,
      club: entry.club,
      totalScore: scorecard.summary.totalScore,
      xCount: scorecard.summary.xCount,
      tenCount: scorecard.summary.tenCount,
      missCount: scorecard.summary.missCount,
      submittedAt: scorecard.submittedAt,
      hasPhoto: Boolean(scorecard.photo),
      isMe: false,
    }
  })
  const infoByEntry = new Map<string, RankInfo>()
  for (const row of rows) {
    const info = buildRankInfo(rows, row.entryId)
    if (info) infoByEntry.set(row.entryId, info)
  }
  return { rows, infoByEntry }
}

function buildLeaderboardView(
  match: StoredMatch,
  phase: MatchPhase,
  isHost: boolean,
  rows: LeaderboardRow[],
  myEntryId: string | null,
): LeaderboardView {
  const publicVisible =
    phase === 'published' || (match.leaderboardMode === 'immediate' && phase !== 'cancelled')
  const hostVisible = isHost && phase !== 'cancelled'
  const visible = publicVisible || hostVisible
  const provisional = hostVisible && !publicVisible
  let hiddenText = ''
  if (!visible) {
    hiddenText =
      phase === 'cancelled'
        ? '比赛已取消，暂无榜单。'
        : '主办方设置了「截止后公布」，榜单将在主办方公布后显示。'
  }
  return {
    visible,
    provisional,
    hiddenText,
    rows: visible
      ? rows.map((row) => ({ ...row, isMe: row.entryId === myEntryId }))
      : [],
  }
}

function buildHostData(
  entries: StoredEntry[],
  events: StoredEvent[],
  infoByEntry: Map<string, RankInfo>,
  match: StoredMatch,
  nowDate: Date,
  graceMs: number,
): HostDataView {
  const submitted = entries.filter((entry) => Boolean(entry.scorecard)).length
  const invalidated = entries.filter(
    (entry) => !entry.scorecard && entry.invalidations.length > 0,
  ).length
  const pending = entries.length - submitted - invalidated
  const hostEntries: HostEntryView[] = entries.map((entry) => ({
    ...toEntryView(entry, match, nowDate, graceMs),
    rankInfo: infoByEntry.get(entry.id) ?? null,
  }))
  const hostEvents = events
    .filter((event) => event.matchCode === match.code)
    .slice()
    .sort((a, b) => {
      const diff = (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)
      if (diff !== 0) return diff
      return b.id.localeCompare(a.id)
    })
    .slice(0, 100)
    .map((event) => ({ id: event.id, at: event.at, type: event.type, message: event.message }))
  return {
    entries: hostEntries,
    events: hostEvents,
    counts: {
      entries: entries.length,
      submitted,
      valid: submitted,
      pending,
      invalidated,
    },
  }
}

function buildDetail(
  data: DbData,
  match: StoredMatch,
  tokens: RequestTokens,
  nowDate: Date,
  graceMs: number,
): MatchDetailResponse {
  const entries = getEntries(data, match.code)
  const isHost = tokenMatches(tokens.hostToken, match.hostTokenHash)
  const myStored = tokens.entryToken
    ? entries.find((entry) => tokenMatches(tokens.entryToken, entry.entryTokenHash))
    : undefined
  const phase = resolveMatchPhase(match, nowDate, graceMs)
  const { rows, infoByEntry } = rankEntries(entries)
  const leaderboard = buildLeaderboardView(match, phase, isHost, rows, myStored?.id ?? null)
  const myEntry: MyEntryView | null = myStored
    ? {
        ...toEntryView(myStored, match, nowDate, graceMs),
        rankInfo: leaderboard.visible ? infoByEntry.get(myStored.id) ?? null : null,
      }
    : null
  const hostData = isHost
    ? buildHostData(entries, data.events, infoByEntry, match, nowDate, graceMs)
    : null
  return {
    serverNow: nowDate.toISOString(),
    match: toPublicMatch(match, entries, nowDate, graceMs),
    leaderboard,
    myEntry,
    isHost,
    hostData,
  }
}

function buildHostMutationResponse(
  data: DbData,
  match: StoredMatch,
  nowDate: Date,
  graceMs: number,
): HostMutationResponse {
  // 主办方始终能看完整数据，但榜单在取消后不展示。
  const entries = getEntries(data, match.code)
  const { rows, infoByEntry } = rankEntries(entries)
  const hostData = buildHostData(entries, data.events, infoByEntry, match, nowDate, graceMs)
  return {
    serverNow: nowDate.toISOString(),
    match: toPublicMatch(match, entries, nowDate, graceMs),
    hostData,
  }
}

function sha256TextOrEmpty(value: string): string {
  return value ? sha256Text(value) : ''
}

export function createApp(options: AppOptions) {
  const { store } = options
  const now = options.now ?? (() => new Date())
  const bodyLimit = options.bodyLimitBytes ?? 6 * 1024 * 1024
  const graceMs = options.graceMs ?? MATCH_GRACE_MS
  const resolvePhase = (match: StoredMatch, at: Date) => resolveMatchPhase(match, at, graceMs)
  const graceEndMs = (closesAt: string) => graceEndsAt(closesAt, graceMs)
  const canSubmitAt = (match: StoredMatch, at: Date) => canSubmitMatchAt(match, at, graceMs)

  const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id, X-Entry-Token, X-Host-Token',
    'Access-Control-Max-Age': '600',
  }

  function json(status: number, body: unknown): ApiResult {
    return { kind: 'json', status, body }
  }

  function sendResult(res: ServerResponse, result: ApiResult): void {
    if (result.kind === 'binary') {
      res.writeHead(result.status, {
        ...corsHeaders,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...result.headers,
      })
      res.end(result.buffer)
      return
    }
    if (result.status === 204) {
      res.writeHead(204, { ...corsHeaders, 'Cache-Control': 'no-store' })
      res.end()
      return
    }
    const text = JSON.stringify(result.body)
    res.writeHead(result.status, {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
    })
    res.end(text)
  }

  // ---------------------------------------------------------------------------
  // 路由处理
  // ---------------------------------------------------------------------------

  async function handleCreateMatch(req: IncomingMessage): Promise<ApiResult> {
    const body = await readJsonBody(req, bodyLimit)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const normalized = normalizeMatchCreateInput(body, nowDate)
    if (!normalized.ok) throw new HttpError(400, 'INVALID_INPUT', normalized.error)
    const input = normalized.value
    const hostToken = generateToken()

    const result = await store.transaction<CreateMatchResponse>((data) => {
      const code = generateMatchCode(data)
      const match: StoredMatch = {
        code,
        title: input.title,
        description: input.description,
        hostName: input.hostName,
        config: input.config,
        startsAt: input.startsAt,
        closesAt: input.closesAt,
        participantLimit: input.participantLimit,
        leaderboardMode: input.leaderboardMode,
        photoPolicy: input.photoPolicy,
        status: 'open',
        createdAt: nowIso,
        updatedAt: nowIso,
        closedAt: null,
        publishedAt: null,
        cancelledAt: null,
        hostTokenHash: hashToken(hostToken),
      }
      data.matches.push(match)
      pushEvent(data, code, nowDate, 'created', `创建比赛「${match.title}」`)
      return {
        changed: true,
        result: {
          serverNow: nowIso,
          match: toPublicMatch(match, [], nowDate, graceMs),
          hostToken,
        },
      }
    })
    return json(201, result)
  }

  async function handleGetMatch(code: string, tokens: RequestTokens): Promise<ApiResult> {
    const nowDate = now()
    const result = await store.transaction<MatchDetailResponse>((data) => {
      const match = requireMatch(data, code)
      const changed = syncAutoClose(data, match, nowDate)
      return { changed, result: buildDetail(data, match, tokens, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function handleJoin(code: string, req: IncomingMessage): Promise<ApiResult> {
    const body = await readJsonBody(req, bodyLimit)
    const tokens = getTokens(req)
    const normalized = normalizeJoinInput(body)
    if (!normalized.ok) throw new HttpError(400, 'INVALID_INPUT', normalized.error)
    const { deviceId, nickname, club } = normalized.value
    const nowDate = now()
    const nowIso = nowDate.toISOString()

    const result = await store.transaction<JoinMatchResponse>((data) => {
      const match = requireMatch(data, code)
      const entries = getEntries(data, match.code)
      const entryToken = generateToken()
      const existing = entries.find((entry) => entry.deviceId === deviceId)

      if (existing) {
        // 同一设备再次加入：轮换凭证并返回原参赛记录，不新增第二条记录。
        syncAutoClose(data, match, nowDate)
        existing.entryTokenHash = hashToken(entryToken)
        const detail = buildDetail(data, match, { ...tokens, entryToken }, nowDate, graceMs)
        return {
          changed: true,
          result: {
            serverNow: nowIso,
            match: detail.match,
            entry: detail.myEntry as MyEntryView,
            entryToken,
          },
        }
      }

      const phase = resolvePhase(match, nowDate)
      if (match.status === 'cancelled' || phase === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，无法报名')
      }
      if (match.status === 'published' || phase === 'published') {
        throw new HttpError(409, 'MATCH_FINISHED', '比赛已经结束，无法报名')
      }
      if (phase === 'closed') {
        throw new HttpError(409, 'MATCH_CLOSED', '比赛已截止，无法报名')
      }
      if (entries.length >= match.participantLimit) {
        throw new HttpError(409, 'MATCH_FULL', '参赛人数已满，无法加入')
      }

      syncAutoClose(data, match, nowDate)
      const entry: StoredEntry = {
        id: randomId('entry'),
        matchCode: match.code,
        deviceId,
        nickname,
        club,
        joinedAt: nowIso,
        entryTokenHash: hashToken(entryToken),
        scorecard: null,
        invalidations: [],
      }
      data.entries.push(entry)
      pushEvent(data, match.code, nowDate, 'joined', `${nickname}（${club}）加入比赛`)
      const detail = buildDetail(data, match, { ...tokens, entryToken }, nowDate, graceMs)
      return {
        changed: true,
        result: {
          serverNow: nowIso,
          match: detail.match,
          entry: detail.myEntry as MyEntryView,
          entryToken,
        },
      }
    })
    return json(200, result)
  }

  async function handleSubmit(
    code: string,
    entryId: string,
    req: IncomingMessage,
  ): Promise<ApiResult> {
    const body = await readJsonBody(req, bodyLimit)
    const tokens = getTokens(req)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const rawBody = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}

    const result = await store.transaction<SubmitScorecardResponse>(async (data) => {
      const match = requireMatch(data, code)
      const entries = getEntries(data, match.code)
      const entry = entries.find((item) => item.id === entryId)
      if (!entry) throw new HttpError(404, 'ENTRY_NOT_FOUND', '没有找到这条参赛记录')
      if (!tokenMatches(tokens.entryToken, entry.entryTokenHash)) {
        throw new HttpError(401, 'INVALID_ENTRY_TOKEN', '参赛凭证无效，请重新加入比赛')
      }

      const endsResult = normalizeSubmittedEnds(rawBody.ends, match.config)
      if (!endsResult.ok) throw new HttpError(400, 'INVALID_SCORECARD', endsResult.error)
      const ends = endsResult.value

      const rawPhoto = typeof rawBody.photoDataUrl === 'string' ? rawBody.photoDataUrl : ''
      const effectivePhoto = match.photoPolicy === 'none' ? '' : rawPhoto
      const submissionHash = sha256Text(
        JSON.stringify({ ends, photo: sha256TextOrEmpty(effectivePhoto) }),
      )

      if (entry.scorecard) {
        if (entry.scorecard.hash === submissionHash) {
          // 幂等：网络重试提交同一份成绩，直接返回已保存结果。
          const changed = syncAutoClose(data, match, nowDate)
          const detail = buildDetail(data, match, tokens, nowDate, graceMs)
          return {
            changed,
            result: {
              serverNow: nowIso,
              match: detail.match,
              entry: detail.myEntry as MyEntryView,
              rankInfo: detail.myEntry?.rankInfo ?? null,
            },
          }
        }
        throw new HttpError(409, 'ALREADY_SUBMITTED', '本场已提交过成绩，不能重复提交')
      }

      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，无法提交成绩')
      }
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '比赛已公布最终榜，无法再提交成绩')
      }
      if (!canSubmitAt(match, nowDate)) {
        if (nowDate.getTime() < Date.parse(match.startsAt)) {
          throw new HttpError(409, 'MATCH_NOT_STARTED', '比赛尚未开始，暂时不能提交成绩')
        }
        throw new HttpError(409, 'MATCH_CLOSED', '比赛已截止，无法提交成绩')
      }

      if (match.photoPolicy === 'required' && !rawPhoto) {
        throw new HttpError(400, 'PHOTO_REQUIRED', '本场比赛要求上传靶纸照片')
      }

      let storedPhoto: StoredScorecard['photo'] = null
      if (effectivePhoto) {
        const parsed = parsePhotoDataUrl(effectivePhoto)
        if (!parsed.ok) {
          throw new HttpError(parsed.code === 'PHOTO_TOO_LARGE' ? 413 : 400, parsed.code, parsed.error)
        }
        const photoId = randomId('photo')
        await store.writePhoto(photoId, parsed.ext, parsed.buffer)
        storedPhoto = {
          id: photoId,
          mime: parsed.mime,
          size: parsed.size,
          ext: parsed.ext,
        }
      }

      syncAutoClose(data, match, nowDate)
      const scorecard: StoredScorecard = {
        id: randomId('card'),
        ends,
        summary: summarizeArrows(ends),
        submittedAt: nowIso,
        photo: storedPhoto,
        hash: submissionHash,
      }
      entry.scorecard = scorecard
      pushEvent(
        data,
        match.code,
        nowDate,
        'submitted',
        `${entry.nickname} 提交成绩：${scorecard.summary.totalScore} 环（X ${scorecard.summary.xCount}）`,
      )

      const detail = buildDetail(data, match, tokens, nowDate, graceMs)
      return {
        changed: true,
        result: {
          serverNow: nowIso,
          match: detail.match,
          entry: detail.myEntry as MyEntryView,
          rankInfo: detail.myEntry?.rankInfo ?? null,
        },
      }
    })
    return json(200, result)
  }

  async function handlePhoto(code: string, entryId: string, req: IncomingMessage): Promise<ApiResult> {
    const tokens = getTokens(req)
    return store.transaction<ApiResult>(async (data) => {
      const match = requireMatch(data, code)
      const entry = getEntries(data, match.code).find((item) => item.id === entryId)
      if (!entry) throw new HttpError(404, 'ENTRY_NOT_FOUND', '没有找到这条参赛记录')
      const isHost = tokenMatches(tokens.hostToken, match.hostTokenHash)
      const isOwner = tokenMatches(tokens.entryToken, entry.entryTokenHash)
      if (!isHost && !isOwner) {
        throw new HttpError(401, 'INVALID_TOKEN', '没有权限查看这张照片')
      }
      const photo = entry.scorecard?.photo
      if (!photo) throw new HttpError(404, 'PHOTO_NOT_FOUND', '这条成绩没有上传照片')
      const buffer = await store.readPhoto(photo.id, photo.ext)
      if (!buffer) throw new HttpError(404, 'PHOTO_NOT_FOUND', '照片文件不存在')
      return {
        changed: false,
        result: {
          kind: 'binary',
          status: 200,
          headers: {
            'Content-Type': photo.mime,
            'Content-Length': String(buffer.length),
          },
          buffer,
        },
      }
    })
  }

  async function handleHostExtend(
    code: string,
    req: IncomingMessage,
  ): Promise<ApiResult> {
    const body = await readJsonBody(req, bodyLimit)
    const tokens = getTokens(req)
    const raw = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const result = await store.transaction<HostMutationResponse>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，不能延长截止时间')
      }
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '最终榜已公布，不能再修改截止时间')
      }
      const newCloseMs = typeof raw.closesAt === 'string' ? Date.parse(raw.closesAt) : NaN
      if (!Number.isFinite(newCloseMs)) {
        throw new HttpError(400, 'INVALID_INPUT', '新的截止时间格式无效')
      }
      const oldCloseMs = Date.parse(match.closesAt)
      if (newCloseMs <= oldCloseMs) {
        throw new HttpError(400, 'INVALID_INPUT', '新的截止时间必须晚于当前截止时间')
      }
      if (newCloseMs <= nowDate.getTime()) {
        throw new HttpError(400, 'INVALID_INPUT', '新的截止时间必须晚于当前时间')
      }
      if (newCloseMs - Date.parse(match.startsAt) > MATCH_LIMITS.durationMaxMs) {
        throw new HttpError(400, 'INVALID_INPUT', '截止时间最多比开始时间晚 31 天')
      }

      syncAutoClose(data, match, nowDate)
      const reopening = match.status === 'closed'
      match.closesAt = new Date(newCloseMs).toISOString()
      match.status = 'open'
      match.closedAt = null
      match.updatedAt = nowIso
      pushEvent(
        data,
        match.code,
        nowDate,
        reopening ? 'reopened' : 'extended',
        reopening ? '重新开放提交并延长截止时间' : '延长了比赛截止时间',
      )
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function handleHostClose(code: string, req: IncomingMessage): Promise<ApiResult> {
    const tokens = getTokens(req)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const result = await store.transaction<HostMutationResponse>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，不能截止')
      }
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '最终榜已公布，不能重复截止')
      }
      if (match.status === 'open' && nowDate.getTime() < Date.parse(match.startsAt)) {
        throw new HttpError(409, 'MATCH_NOT_STARTED', '比赛尚未开始，不能提前截止；如需停办请取消比赛')
      }
      const autoClosed = syncAutoClose(data, match, nowDate)
      if (match.status === 'closed') {
        // 若本次请求刚好触发自动截止，也要把 closed 状态落盘。
        return { changed: autoClosed, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
      }
      match.status = 'closed'
      match.closedAt = nowIso
      // 提前截止时把截止时间同步为当前时间，补交宽限从此刻起算 15 分钟。
      match.closesAt = nowIso
      match.updatedAt = nowIso
      pushEvent(data, match.code, nowDate, 'closed', '提前截止比赛')
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function handleHostPublish(code: string, req: IncomingMessage): Promise<ApiResult> {
    const tokens = getTokens(req)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    let publishError: HttpError | null = null
    const result = await store.transaction<HostMutationResponse | null>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，不能公布榜单')
      }
      if (match.status === 'published') {
        return { changed: false, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
      }
      const autoClosed = syncAutoClose(data, match, nowDate)
      if (match.status !== 'closed') {
        throw new HttpError(409, 'MATCH_STILL_OPEN', '请先截止比赛，再公布最终榜')
      }
      if (nowDate.getTime() < Date.parse(match.closesAt) + graceMs) {
        // 事务内抛错不会落盘；把错误带到事务外抛出，同时保留本次自动截止的状态变更。
        publishError = new HttpError(
          409,
          'GRACE_ACTIVE',
          '截止后的补交宽限期尚未结束，暂时不能公布最终榜（避免漏掉宽限期内的提交）',
        )
        return {
          changed: autoClosed,
          result: autoClosed ? buildHostMutationResponse(data, match, nowDate, graceMs) : null,
        }
      }
      match.status = 'published'
      match.publishedAt = nowIso
      match.updatedAt = nowIso
      pushEvent(data, match.code, nowDate, 'published', '公布最终榜单')
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    if (publishError) throw publishError
    return json(200, result)
  }

  async function handleHostCancel(code: string, req: IncomingMessage): Promise<ApiResult> {
    const tokens = getTokens(req)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const result = await store.transaction<HostMutationResponse>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '最终榜已公布，不能取消比赛')
      }
      if (match.status === 'cancelled') {
        return { changed: false, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
      }
      syncAutoClose(data, match, nowDate)
      match.status = 'cancelled'
      match.cancelledAt = nowIso
      match.updatedAt = nowIso
      pushEvent(data, match.code, nowDate, 'cancelled', '取消了比赛')
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function handleHostInvalidate(
    code: string,
    entryId: string,
    req: IncomingMessage,
  ): Promise<ApiResult> {
    const body = await readJsonBody(req, bodyLimit)
    const tokens = getTokens(req)
    const raw = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    const reasonResult = normalizeInvalidReason(raw.reason)
    if (!reasonResult.ok) throw new HttpError(400, 'INVALID_INPUT', reasonResult.error)
    const reason = reasonResult.value
    const nowDate = now()
    const nowIso = nowDate.toISOString()

    const result = await store.transaction<HostMutationResponse>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，不能再作废成绩')
      }
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '最终榜已公布，不能再作废成绩')
      }
      const entry = getEntries(data, match.code).find((item) => item.id === entryId)
      if (!entry) throw new HttpError(404, 'ENTRY_NOT_FOUND', '没有找到这条参赛记录')
      if (!entry.scorecard) {
        throw new HttpError(409, 'NO_SCORECARD', '该选手当前没有可作废的成绩')
      }
      syncAutoClose(data, match, nowDate)
      entry.invalidations.push({
        reason,
        invalidatedAt: nowIso,
        scorecard: entry.scorecard,
      })
      entry.scorecard = null
      pushEvent(
        data,
        match.code,
        nowDate,
        'invalidated',
        `作废了 ${entry.nickname} 的成绩：${reason}`,
      )
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function handleHostRestore(code: string, entryId: string, req: IncomingMessage): Promise<ApiResult> {
    const tokens = getTokens(req)
    const nowDate = now()
    const nowIso = nowDate.toISOString()
    const result = await store.transaction<HostMutationResponse>((data) => {
      const match = requireHost(data, code, tokens)
      if (match.status === 'cancelled') {
        throw new HttpError(409, 'MATCH_CANCELLED', '比赛已取消，不能恢复成绩')
      }
      if (match.status === 'published') {
        throw new HttpError(409, 'MATCH_PUBLISHED', '最终榜已公布，不能恢复成绩')
      }
      const entry = getEntries(data, match.code).find((item) => item.id === entryId)
      if (!entry) throw new HttpError(404, 'ENTRY_NOT_FOUND', '没有找到这条参赛记录')
      if (entry.scorecard) {
        throw new HttpError(409, 'HAS_SCORECARD', '该选手已有有效成绩，不能恢复旧成绩')
      }
      const last = entry.invalidations[entry.invalidations.length - 1]
      if (!last) throw new HttpError(409, 'NO_INVALIDATION', '没有可恢复的作废成绩')
      syncAutoClose(data, match, nowDate)
      entry.invalidations.pop()
      entry.scorecard = last.scorecard
      pushEvent(
        data,
        match.code,
        nowDate,
        'restored',
        `恢复了 ${entry.nickname} 被作废的成绩`,
      )
      return { changed: true, result: buildHostMutationResponse(data, match, nowDate, graceMs) }
    })
    return json(200, result)
  }

  async function route(req: IncomingMessage): Promise<ApiResult> {
    if (!req.url) throw new HttpError(400, 'BAD_REQUEST', '请求地址无效')
    const url = new URL(req.url, 'http://localhost')
    let parts: string[]
    try {
      parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part))
    } catch {
      throw new HttpError(400, 'BAD_REQUEST', '请求地址无效')
    }
    const method = (req.method ?? 'GET').toUpperCase()

    // 根路径给出友好说明：8787 只是 API 服务，网页入口在 H5 预览端口（默认 4173）。
    if (parts.length === 0) {
      if (method !== 'GET' && method !== 'HEAD') {
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
      }
      return json(200, {
        ok: true,
        service: 'shihuanji-online',
        kind: 'api',
        message: '这是「十环记」线上赛 API 服务，不是网页入口。',
        health: '/api/health',
        h5Hint: '请访问 H5 预览地址（默认 http://<本机或局域网 IP>:4173/）；所有接口路径以 /api 开头。',
      })
    }

    if (parts[0] !== 'api') throw new HttpError(404, 'NOT_FOUND', '接口不存在')

    if (parts[1] === 'health' && parts.length === 2) {
      if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
      return json(200, { ok: true, service: 'shihuanji-online', time: now().toISOString() })
    }

    if (parts[1] !== 'matches') throw new HttpError(404, 'NOT_FOUND', '接口不存在')

    // /api/matches
    if (parts.length === 2) {
      if (method === 'POST') return handleCreateMatch(req)
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
    }

    const code = parts[2]
    const tokens = getTokens(req)

    // /api/matches/:code
    if (parts.length === 3) {
      if (method === 'GET') return handleGetMatch(code, tokens)
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
    }

    // /api/matches/:code/join
    if (parts.length === 4 && parts[3] === 'join') {
      if (method === 'POST') return handleJoin(code, req)
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
    }

    // /api/matches/:code/entries/:entryId/scorecard
    if (parts.length === 6 && parts[3] === 'entries' && parts[5] === 'scorecard') {
      if (method === 'POST') return handleSubmit(code, parts[4], req)
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
    }

    // /api/matches/:code/entries/:entryId/photo
    if (parts.length === 6 && parts[3] === 'entries' && parts[5] === 'photo') {
      if (method === 'GET') return handlePhoto(code, parts[4], req)
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
    }

    // /api/matches/:code/host/...
    if (parts[3] === 'host') {
      if (parts.length === 5) {
        if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
        if (parts[4] === 'extend') return handleHostExtend(code, req)
        if (parts[4] === 'close') return handleHostClose(code, req)
        if (parts[4] === 'publish') return handleHostPublish(code, req)
        if (parts[4] === 'cancel') return handleHostCancel(code, req)
      }
      if (parts.length === 7 && parts[4] === 'entries') {
        if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持')
        if (parts[6] === 'invalidate') return handleHostInvalidate(code, parts[5], req)
        if (parts[6] === 'restore') return handleHostRestore(code, parts[5], req)
      }
    }

    throw new HttpError(404, 'NOT_FOUND', '接口不存在')
  }

  return async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const method = (req.method ?? 'GET').toUpperCase()
      if (method === 'OPTIONS') {
        sendResult(res, { kind: 'json', status: 204, body: null })
        return
      }
      const result = await route(req)
      sendResult(res, result)
    } catch (error) {
      if (error instanceof HttpError) {
        sendResult(res, {
          kind: 'json',
          status: error.status,
          body: { error: { code: error.code, message: error.message } },
        })
        return
      }
      console.error('[server] 未处理的错误：', error)
      sendResult(res, {
        kind: 'json',
        status: 500,
        body: { error: { code: 'INTERNAL', message: '比赛服务内部错误，请稍后重试' } },
      })
    }
  }
}
