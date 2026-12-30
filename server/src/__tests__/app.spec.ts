import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import http, { type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MATCH_GRACE_MS,
  MATCH_LIMITS,
  type CreateMatchResponse,
  type HostMutationResponse,
  type JoinMatchResponse,
  type MatchCreateInput,
  type MatchDetailResponse,
  type SubmitScorecardResponse,
} from '../../../src/core/match'
import type { Arrow } from '../../../src/core/types'
import { createApp } from '../app'
import { JsonStore } from '../store'

const T0 = Date.parse('2026-12-28T08:00:00.000Z')
const START = T0 + 60 * 60 * 1000
const CLOSE = START + 2 * 60 * 60 * 1000

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
])
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function makeMatchInput(overrides: Partial<MatchCreateInput> = {}): MatchCreateInput {
  return {
    title: '元旦线上排位赛',
    description: '异步线上射箭比赛',
    hostName: '城南箭馆',
    config: {
      bowType: 'recurve',
      distanceM: 70,
      faceId: 'wa122',
      arrowsPerEnd: 2,
      endsCount: 2,
    },
    startsAt: iso(START),
    closesAt: iso(CLOSE),
    participantLimit: 10,
    leaderboardMode: 'immediate',
    photoPolicy: 'none',
    ...overrides,
  }
}

/** 把扁平的箭值列表按每组 perEnd 支分组；X 记作 10 环内十，M 记作脱靶。 */
function flatEnds(values: (number | 'X' | 'M')[], perEnd = 2): Arrow[][] {
  const ends: Arrow[][] = []
  for (let index = 0; index < values.length; index += perEnd) {
    ends.push(
      values.slice(index, index + perEnd).map((value) => {
        if (value === 'X') return { value: 10, isX: true }
        if (value === 'M') return { value: 0, isX: false }
        return { value, isX: false }
      }),
    )
  }
  return ends
}

interface ApiResponse<T> {
  status: number
  body: T
  headers: Headers
  raw: string
}

interface ApiOptions {
  body?: unknown
  rawBody?: string
  headers?: Record<string, string>
}

let tempDir = ''
let store: JsonStore
let server: Server
let baseUrl = ''
let clockMs = T0

async function startServer(app: ReturnType<typeof createApp>): Promise<{ server: Server; url: string }> {
  const instance = http.createServer((req, res) => {
    void app(req, res)
  })
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve))
  const address = instance.address() as AddressInfo
  return { server: instance, url: `http://127.0.0.1:${address.port}` }
}

function closeServer(instance: Server): Promise<void> {
  return new Promise((resolve) => instance.close(() => resolve()))
}

async function api<T = unknown>(
  method: string,
  route: string,
  options: ApiOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) }
  let payload: string | undefined
  if (options.rawBody !== undefined) {
    payload = options.rawBody
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
  } else if (options.body !== undefined) {
    payload = JSON.stringify(options.body)
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: payload })
  const raw = await response.text()
  let body = null as T
  if (raw) {
    try {
      body = JSON.parse(raw) as T
    } catch {
      body = raw as unknown as T
    }
  }
  return { status: response.status, body, headers: response.headers, raw }
}

function errorCode(response: ApiResponse<unknown>): string | undefined {
  const body = response.body as { error?: { code?: string } } | null
  return body?.error?.code
}

async function createMatch(
  overrides: Partial<MatchCreateInput> = {},
): Promise<CreateMatchResponse> {
  const response = await api<CreateMatchResponse>('POST', '/api/matches', {
    body: makeMatchInput(overrides),
  })
  expect(response.status).toBe(201)
  return response.body
}

async function joinMatch(
  code: string,
  deviceId: string,
  nickname: string,
  club = '城南箭馆',
): Promise<JoinMatchResponse> {
  const response = await api<JoinMatchResponse>('POST', `/api/matches/${code}/join`, {
    body: { deviceId, nickname, club },
  })
  expect(response.status).toBe(200)
  return response.body
}

async function submitScore(
  code: string,
  entryId: string,
  entryToken: string,
  ends: Arrow[][],
  extra: Record<string, unknown> = {},
): Promise<ApiResponse<SubmitScorecardResponse>> {
  return api<SubmitScorecardResponse>(
    'POST',
    `/api/matches/${code}/entries/${entryId}/scorecard`,
    {
      headers: { 'X-Entry-Token': entryToken },
      body: { ends, ...extra },
    },
  )
}

async function getDetail(
  code: string,
  headers: Record<string, string> = {},
): Promise<ApiResponse<MatchDetailResponse>> {
  return api<MatchDetailResponse>('GET', `/api/matches/${code}`, { headers })
}

async function rawFetch(route: string, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${route}`, { headers })
}

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), 'shihuanji-online-test-'))
  store = new JsonStore(path.join(tempDir, 'db.json'), path.join(tempDir, 'uploads'))
  await store.init()
  clockMs = T0
  const app = createApp({
    store,
    now: () => new Date(clockMs),
    graceMs: MATCH_GRACE_MS,
  })
  const started = await startServer(app)
  server = started.server
  baseUrl = started.url
})

afterEach(async () => {
  await closeServer(server)
  await rm(tempDir, { recursive: true, force: true })
})

describe('基础路由与 CORS', () => {
  it('健康检查、预检、404/405 与非法 JSON', async () => {
    const health = await api<{ ok: boolean; service: string; time: string }>('GET', '/api/health')
    expect(health.status).toBe(200)
    expect(health.body.ok).toBe(true)
    expect(health.body.service).toBe('shihuanji-online')
    expect(health.body.time).toBe(iso(T0))

    const options = await api('OPTIONS', '/api/matches')
    expect(options.status).toBe(204)
    expect(options.headers.get('access-control-allow-origin')).toBe('*')
    expect(options.headers.get('access-control-allow-methods')).toContain('POST')
    expect(options.headers.get('access-control-allow-headers')).toContain('X-Host-Token')

    const root = await api<{ ok: boolean; kind: string; health: string; message: string }>('GET', '/')
    expect(root.status).toBe(200)
    expect(root.body.ok).toBe(true)
    expect(root.body.kind).toBe('api')
    expect(root.body.health).toBe('/api/health')
    expect(root.body.message).toContain('不是网页入口')

    const rootPost = await api('POST', '/')
    expect(rootPost.status).toBe(405)
    expect(errorCode(rootPost)).toBe('METHOD_NOT_ALLOWED')

    const unknown = await api('GET', '/api/unknown')
    expect(unknown.status).toBe(404)
    expect(errorCode(unknown)).toBe('NOT_FOUND')

    const wrongMethod = await api('POST', '/api/health')
    expect(wrongMethod.status).toBe(405)
    expect(errorCode(wrongMethod)).toBe('METHOD_NOT_ALLOWED')

    const badJson = await api('POST', '/api/matches', { rawBody: '{"title":' })
    expect(badJson.status).toBe(400)
    expect(errorCode(badJson)).toBe('INVALID_JSON')

    const missingMatch = await getDetail('ZZZZZZ')
    expect(missingMatch.status).toBe(404)
    expect(errorCode(missingMatch)).toBe('MATCH_NOT_FOUND')
  })
})

describe('创建比赛', () => {
  it('创建成功返回赛事码、主办方凭证与默认阶段，不泄露凭证哈希', async () => {
    const created = await createMatch()
    const { match, hostToken } = created
    expect(match.code).toMatch(/^[A-Z2-9]{6}$/)
    expect(match.code).not.toMatch(/[01IO]/)
    expect(hostToken).toMatch(/^[0-9a-f]{48}$/)
    expect(match.title).toBe('元旦线上排位赛')
    expect(match.description).toBe('异步线上射箭比赛')
    expect(match.hostName).toBe('城南箭馆')
    expect(match.config).toEqual(makeMatchInput().config)
    expect(match.startsAt).toBe(iso(START))
    expect(match.closesAt).toBe(iso(CLOSE))
    expect(match.graceEndsAt).toBe(iso(CLOSE + MATCH_GRACE_MS))
    expect(match.leaderboardMode).toBe('immediate')
    expect(match.photoPolicy).toBe('none')
    expect(match.status).toBe('open')
    expect(match.phase).toBe('upcoming')
    expect(match.participantCount).toBe(0)
    expect(match.submissionCount).toBe(0)
    expect(match.closedAt).toBeNull()
    expect(match.publishedAt).toBeNull()
    expect(match.cancelledAt).toBeNull()
    expect(created.serverNow).toBe(iso(T0))
    expect(JSON.stringify(created)).not.toContain('hostTokenHash')

    const publicDetail = await getDetail(match.code)
    expect(publicDetail.status).toBe(200)
    expect(publicDetail.body.isHost).toBe(false)
    expect(publicDetail.body.hostData).toBeNull()
    expect(publicDetail.body.myEntry).toBeNull()
    expect(publicDetail.body.leaderboard.visible).toBe(true)
    expect(publicDetail.body.leaderboard.rows).toEqual([])

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.isHost).toBe(true)
    expect(hostDetail.body.hostData?.counts).toEqual({
      entries: 0,
      submitted: 0,
      valid: 0,
      pending: 0,
      invalidated: 0,
    })
    expect(hostDetail.body.hostData?.events[0].type).toBe('created')
    expect(hostDetail.body.hostData?.events[0].message).toContain('元旦线上排位赛')

    // 即使请求体夹带 hostToken 或伪造状态也不会被信任。
    const injected = await api<CreateMatchResponse>('POST', '/api/matches', {
      body: {
        ...makeMatchInput({ title: '伪造凭证赛' }),
        hostToken: 'attacker-token',
        status: 'published',
      },
    })
    expect(injected.status).toBe(201)
    expect(injected.body.hostToken).not.toBe('attacker-token')
    expect(injected.body.match.status).toBe('open')
    expect(injected.body.match.phase).toBe('upcoming')
  })

  it('输入不合法时返回 400 INVALID_INPUT', async () => {
    const cases: Partial<MatchCreateInput>[] = [
      { title: 'x' },
      { hostName: '' },
      { closesAt: iso(START) },
      { closesAt: iso(T0 - 1000) },
      { startsAt: 'not-a-date' },
      { description: '长'.repeat(MATCH_LIMITS.descriptionMax + 1) },
      { participantLimit: 1 },
      { participantLimit: 201 },
      { config: { ...makeMatchInput().config, arrowsPerEnd: 0 } },
      { config: { ...makeMatchInput().config, distanceM: -1 } },
      { leaderboardMode: 'weird' as never },
      { photoPolicy: 'weird' as never },
      {
        closesAt: iso(START + MATCH_LIMITS.durationMaxMs + 1000),
      },
    ]
    for (const overrides of cases) {
      const response = await api('POST', '/api/matches', {
        body: makeMatchInput(overrides),
      })
      expect(response.status, JSON.stringify(overrides)).toBe(400)
      expect(errorCode(response)).toBe('INVALID_INPUT')
    }
  })
})

describe('报名与一人一条记录', () => {
  it('同一设备重复加入返回原记录并轮换凭证，不占额外名额；满员后新设备被拒绝', async () => {
    const { match, hostToken } = await createMatch({ participantLimit: 2 })
    clockMs = START

    // 未开赛也可以报名，但不能提交。
    const first = await joinMatch(match.code, 'device-aaaaaaaa', '  小十  ', ' 城南箭馆 ')
    expect(first.entry.id).toMatch(/^entry_/)
    expect(first.entry.nickname).toBe('小十')
    expect(first.entry.club).toBe('城南箭馆')
    expect(first.entry.canSubmitNow).toBe(true)
    expect(first.entry.scorecard).toBeNull()
    expect(first.entry.invalidations).toEqual([])
    expect(first.entry.rankInfo).toBeNull()
    expect(first.entryToken).toMatch(/^[0-9a-f]{48}$/)
    expect(first.match.participantCount).toBe(1)

    const second = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    expect(second.entry.id).not.toBe(first.entry.id)
    expect(second.match.participantCount).toBe(2)

    const full = await api('POST', `/api/matches/${match.code}/join`, {
      body: { deviceId: 'device-cccccccc', nickname: '阿三', club: '城北箭馆' },
    })
    expect(full.status).toBe(409)
    expect(errorCode(full)).toBe('MATCH_FULL')

    // 满员后老设备仍可找回自己的记录，凭证轮换后旧凭证失效。
    const rejoined = await joinMatch(match.code, 'device-aaaaaaaa', '小十改名')
    expect(rejoined.entry.id).toBe(first.entry.id)
    expect(rejoined.entry.nickname).toBe('小十')
    expect(rejoined.match.participantCount).toBe(2)
    expect(rejoined.entryToken).not.toBe(first.entryToken)

    const oldTokenSubmit = await submitScore(
      match.code,
      first.entry.id,
      first.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(oldTokenSubmit.status).toBe(401)
    expect(errorCode(oldTokenSubmit)).toBe('INVALID_ENTRY_TOKEN')

    const oldTokenDetail = await getDetail(match.code, {
      'X-Entry-Token': first.entryToken,
    })
    expect(oldTokenDetail.body.myEntry).toBeNull()
    const newTokenDetail = await getDetail(match.code, {
      'X-Entry-Token': rejoined.entryToken,
    })
    expect(newTokenDetail.body.myEntry?.id).toBe(first.entry.id)

    const newTokenSubmit = await submitScore(
      match.code,
      first.entry.id,
      rejoined.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(newTokenSubmit.status).toBe(200)

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.hostData?.counts.entries).toBe(2)
    expect(hostDetail.body.hostData?.events.filter((event) => event.type === 'joined')).toHaveLength(2)

    // 无凭证或错误凭证查看详情只得到公开视角，绝不泄露主办方数据。
    const wrongHost = await getDetail(match.code, { 'X-Host-Token': 'wrong-token' })
    expect(wrongHost.body.isHost).toBe(false)
    expect(wrongHost.body.hostData).toBeNull()
  })

  it('未开赛可报名但不能提交；输入不合法被拒绝', async () => {
    const { match, hostToken } = await createMatch()
    const joined = await joinMatch(match.code, 'device-dddddddd', '小十')
    expect(joined.entry.canSubmitNow).toBe(false)

    const early = await submitScore(
      match.code,
      joined.entry.id,
      joined.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(early.status).toBe(409)
    expect(errorCode(early)).toBe('MATCH_NOT_STARTED')

    const badJoin = await api('POST', `/api/matches/${match.code}/join`, {
      body: { deviceId: 'short', nickname: '小十', club: '城南' },
    })
    expect(badJoin.status).toBe(400)
    expect(errorCode(badJoin)).toBe('INVALID_INPUT')

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.match.phase).toBe('upcoming')
    expect(hostDetail.body.hostData?.counts.entries).toBe(1)
    expect(hostDetail.body.hostData?.entries[0].canSubmitNow).toBe(false)
  })
})

describe('提交成绩、幂等与服务端重算', () => {
  it('忽略客户端汇总字段，按逐箭数据重算；相同提交幂等，不同提交拒绝', async () => {
    const { match, hostToken } = await createMatch()
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')

    const wrongEntry = await submitScore(
      match.code,
      'entry_missing',
      a.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(wrongEntry.status).toBe(404)
    expect(errorCode(wrongEntry)).toBe('ENTRY_NOT_FOUND')

    const invalid = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10]))
    expect(invalid.status).toBe(400)
    expect(errorCode(invalid)).toBe('INVALID_SCORECARD')

    const tooMany = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds([10, 10, 10, 10, 10, 10]),
    )
    expect(tooMany.status).toBe(400)
    expect(errorCode(tooMany)).toBe('INVALID_SCORECARD')

    const arrowOutOfFace = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      [
        [{ value: 10, isX: true }, { value: 10, isX: false }],
        [{ value: 9, isX: false }, { value: 0, isX: false }],
      ],
    )
    expect(arrowOutOfFace.status).toBe(200)

    // 同一入口换一份不同成绩必须拒绝。
    const secondA = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(secondA.status).toBe(409)
    expect(errorCode(secondA)).toBe('ALREADY_SUBMITTED')

    clockMs = START + 60_000
    const bSubmit = await submitScore(
      match.code,
      b.entry.id,
      b.entryToken,
      flatEnds([9, 9, 9, 9]),
      { totalScore: 999, xCount: 999, summary: { totalScore: 999 } },
    )
    expect(bSubmit.status).toBe(200)
    expect(bSubmit.body.entry.scorecard?.summary.totalScore).toBe(36)
    expect(bSubmit.body.entry.scorecard?.summary.xCount).toBe(0)
    expect(bSubmit.body.entry.scorecard?.summary.tenCount).toBe(0)
    expect(bSubmit.body.entry.scorecard?.summary.missCount).toBe(0)
    expect(bSubmit.body.entry.rankInfo?.rank).toBe(1)
    expect(bSubmit.body.rankInfo?.rank).toBe(1)

    // 网络重试：同一份逐箭与照片指纹直接返回原成绩，不新增提交记录。
    clockMs = START + 120_000
    const retry = await submitScore(
      match.code,
      b.entry.id,
      b.entryToken,
      flatEnds([9, 9, 9, 9]),
    )
    expect(retry.status).toBe(200)
    expect(retry.body.entry.scorecard?.id).toBe(bSubmit.body.entry.scorecard?.id)
    expect(retry.body.entry.scorecard?.submittedAt).toBe(bSubmit.body.entry.scorecard?.submittedAt)
    expect(retry.body.match.submissionCount).toBe(2)

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.hostData?.events.filter((event) => event.type === 'submitted')).toHaveLength(2)
    expect(hostDetail.body.hostData?.events.find((event) => event.message.includes('阿二'))?.message).toContain(
      '36 环',
    )

    const detailA = await getDetail(match.code, { 'X-Entry-Token': a.entryToken })
    expect(detailA.body.myEntry?.scorecard?.summary.totalScore).toBe(29)
    expect(detailA.body.myEntry?.scorecard?.summary.xCount).toBe(1)
    expect(detailA.body.myEntry?.scorecard?.summary.missCount).toBe(1)
    expect(detailA.body.myEntry?.rankInfo).toMatchObject({
      rank: 2,
      tied: false,
      gapToPrevious: 7,
      previousRank: 1,
    })

    // 客户端夹带的伪造汇总不会影响榜单：阿二 36 环在前，小十 29 环在后。
    const publicDetail = await getDetail(match.code)
    expect(publicDetail.body.leaderboard.rows.map((row) => row.nickname)).toEqual(['阿二', '小十'])
    expect(publicDetail.body.leaderboard.rows.map((row) => row.totalScore)).toEqual([36, 29])
    expect(publicDetail.body.leaderboard.rows[0].isMe).toBe(false)
    expect(detailA.body.leaderboard.rows.map((row) => row.isMe)).toEqual([false, true])
  })
})

function hostPost<T>(
  code: string,
  action: string,
  hostToken: string | null,
  body?: unknown,
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {}
  if (hostToken) headers['X-Host-Token'] = hostToken
  return api<T>('POST', `/api/matches/${code}/host/${action}`, { headers, body })
}

function hostEntryPost<T>(
  code: string,
  entryId: string,
  action: 'invalidate' | 'restore',
  hostToken: string | null,
  body?: unknown,
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {}
  if (hostToken) headers['X-Host-Token'] = hostToken
  return api<T>('POST', `/api/matches/${code}/host/entries/${entryId}/${action}`, {
    headers,
    body,
  })
}

describe('照片策略与照片访问权限', () => {
  it('选传：可传可不传，照片仅本人或主办方可见，失败提交不锁定', async () => {
    const { match, hostToken } = await createMatch({ photoPolicy: 'optional' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    const c = await joinMatch(match.code, 'device-cccccccc', '阿三')

    const noPhoto = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 9, 9, 9]))
    expect(noPhoto.status).toBe(200)
    expect(noPhoto.body.entry.scorecard?.photo).toBeNull()
    const missingPhoto = await rawFetch(`/api/matches/${match.code}/entries/${a.entry.id}/photo`, {
      'X-Entry-Token': a.entryToken,
    })
    expect(missingPhoto.status).toBe(404)
    expect(((await missingPhoto.json()) as { error: { code: string } }).error.code).toBe(
      'PHOTO_NOT_FOUND',
    )

    const withPhoto = await submitScore(match.code, b.entry.id, b.entryToken, flatEnds([10, 10, 9, 9]), {
      photoDataUrl: PNG_DATA_URL,
    })
    expect(withPhoto.status).toBe(200)
    expect(withPhoto.body.entry.scorecard?.photo).toEqual({
      mime: 'image/png',
      size: PNG_BYTES.length,
    })

    const photoRoute = `/api/matches/${match.code}/entries/${b.entry.id}/photo`
    const anonymous = await rawFetch(photoRoute)
    expect(anonymous.status).toBe(401)
    expect(((await anonymous.json()) as { error: { code: string } }).error.code).toBe('INVALID_TOKEN')
    expect((await rawFetch(photoRoute, { 'X-Host-Token': 'wrong' })).status).toBe(401)
    expect((await rawFetch(photoRoute, { 'X-Entry-Token': a.entryToken })).status).toBe(401)

    const ownerRes = await rawFetch(photoRoute, { 'X-Entry-Token': b.entryToken })
    expect(ownerRes.status).toBe(200)
    expect(ownerRes.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await ownerRes.arrayBuffer()).equals(PNG_BYTES)).toBe(true)

    const hostRes = await rawFetch(photoRoute, { 'X-Host-Token': hostToken })
    expect(hostRes.status).toBe(200)
    expect(Buffer.from(await hostRes.arrayBuffer()).equals(PNG_BYTES)).toBe(true)

    const missingEntry = await rawFetch(`/api/matches/${match.code}/entries/entry_missing/photo`, {
      'X-Host-Token': hostToken,
    })
    expect(missingEntry.status).toBe(404)
    expect(((await missingEntry.json()) as { error: { code: string } }).error.code).toBe(
      'ENTRY_NOT_FOUND',
    )

    // 非法图片或伪造文件头被拒绝，且不占用唯一提交机会。
    const notImage = await submitScore(match.code, c.entry.id, c.entryToken, flatEnds([10, 9, 8, 7]), {
      photoDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    })
    expect(notImage.status).toBe(400)
    expect(errorCode(notImage)).toBe('INVALID_PHOTO')
    const fakePng = await submitScore(match.code, c.entry.id, c.entryToken, flatEnds([10, 9, 8, 7]), {
      photoDataUrl: `data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`,
    })
    expect(fakePng.status).toBe(400)
    expect(errorCode(fakePng)).toBe('INVALID_PHOTO')

    const retry = await submitScore(match.code, c.entry.id, c.entryToken, flatEnds([10, 9, 8, 7]), {
      photoDataUrl: PNG_DATA_URL,
    })
    expect(retry.status).toBe(200)
    expect(retry.body.entry.scorecard?.photo?.mime).toBe('image/png')

    const detail = await getDetail(match.code)
    // 排名顺序：阿二 38 环、小十 37 环、阿三 34 环。
    expect(
      detail.body.leaderboard.rows.map((row) => [row.nickname, row.hasPhoto]),
    ).toEqual([
      ['阿二', true],
      ['小十', false],
      ['阿三', true],
    ])
  })

  it('必传：缺照片、非法照片与超限照片被拒，合法照片可提交', async () => {
    const { match, hostToken } = await createMatch({ photoPolicy: 'required' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')

    const missing = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(missing.status).toBe(400)
    expect(errorCode(missing)).toBe('PHOTO_REQUIRED')

    const bad = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]), {
      photoDataUrl: 'data:image/jpeg;base64,aGVsbG8=',
    })
    expect(bad.status).toBe(400)
    expect(errorCode(bad)).toBe('INVALID_PHOTO')

    const huge = Buffer.alloc(MATCH_LIMITS.photoMaxBytes + 1)
    PNG_BYTES.copy(huge)
    const tooLarge = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds([10, 10, 10, 10]),
      { photoDataUrl: `data:image/png;base64,${huge.toString('base64')}` },
    )
    expect(tooLarge.status).toBe(413)
    expect(errorCode(tooLarge)).toBe('PHOTO_TOO_LARGE')

    const ok = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]), {
      photoDataUrl: PNG_DATA_URL,
    })
    expect(ok.status).toBe(200)
    expect(ok.body.entry.scorecard?.summary.totalScore).toBe(40)
    expect(ok.body.entry.scorecard?.photo?.size).toBe(PNG_BYTES.length)

    const hostPhoto = await rawFetch(`/api/matches/${match.code}/entries/${a.entry.id}/photo`, {
      'X-Host-Token': hostToken,
    })
    expect(hostPhoto.status).toBe(200)
  })

  it('不要求：忽略客户端附带的照片，重试不带照片仍返回同一份成绩', async () => {
    const { match, hostToken } = await createMatch({ photoPolicy: 'none' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const first = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 9, 8, 7]), {
      photoDataUrl: PNG_DATA_URL,
    })
    expect(first.status).toBe(200)
    expect(first.body.entry.scorecard?.photo).toBeNull()

    const retry = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 9, 8, 7]))
    expect(retry.status).toBe(200)
    expect(retry.body.entry.scorecard?.id).toBe(first.body.entry.scorecard?.id)

    const photo = await rawFetch(`/api/matches/${match.code}/entries/${a.entry.id}/photo`, {
      'X-Host-Token': hostToken,
    })
    expect(photo.status).toBe(404)
    expect(((await photo.json()) as { error: { code: string } }).error.code).toBe('PHOTO_NOT_FOUND')

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.hostData?.events.filter((event) => event.type === 'submitted')).toHaveLength(1)
  })
})

describe('排名、并列与榜单可见性', () => {
  it('总环相同时依次比 X 数，仍相同则并列并按提交时间排序，名次跳号', async () => {
    const { match } = await createMatch({
      config: { ...makeMatchInput().config, arrowsPerEnd: 1, endsCount: 2 },
    })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '阿一')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    const c = await joinMatch(match.code, 'device-cccccccc', '阿三')
    const d = await joinMatch(match.code, 'device-dddddddd', '阿四')

    clockMs = START + 1000
    expect((await submitScore(match.code, a.entry.id, a.entryToken, flatEnds(['X', 10], 1))).status).toBe(
      200,
    )
    clockMs = START + 2000
    expect((await submitScore(match.code, b.entry.id, b.entryToken, flatEnds([10, 10], 1))).status).toBe(
      200,
    )
    clockMs = START + 3000
    expect((await submitScore(match.code, c.entry.id, c.entryToken, flatEnds([10, 10], 1))).status).toBe(
      200,
    )
    clockMs = START + 4000
    expect((await submitScore(match.code, d.entry.id, d.entryToken, flatEnds([10, 9], 1))).status).toBe(
      200,
    )

    const detail = await getDetail(match.code)
    const rows = detail.body.leaderboard.rows
    expect(rows.map((row) => row.nickname)).toEqual(['阿一', '阿二', '阿三', '阿四'])
    expect(rows.map((row) => row.rank)).toEqual([1, 2, 2, 4])
    expect(rows.map((row) => row.tied)).toEqual([false, true, true, false])
    expect(rows.map((row) => row.totalScore)).toEqual([20, 20, 20, 19])
    expect(rows.map((row) => row.xCount)).toEqual([1, 0, 0, 0])
    expect(rows[0].submittedAt).toBe(iso(START + 1000))
    expect(rows[1].submittedAt).toBe(iso(START + 2000))
    expect(rows[2].submittedAt).toBe(iso(START + 3000))

    const detailA = await getDetail(match.code, { 'X-Entry-Token': a.entryToken })
    expect(detailA.body.myEntry?.rankInfo).toEqual({
      rank: 1,
      tied: false,
      totalScore: 20,
      gapToPrevious: null,
      previousRank: null,
      rankLabel: '第 1 名',
    })

    const detailB = await getDetail(match.code, { 'X-Entry-Token': b.entryToken })
    expect(detailB.body.myEntry?.rankInfo).toEqual({
      rank: 2,
      tied: true,
      totalScore: 20,
      gapToPrevious: 0,
      previousRank: 1,
      rankLabel: '第 2 名',
    })

    const detailD = await getDetail(match.code, { 'X-Entry-Token': d.entryToken })
    expect(detailD.body.myEntry?.rankInfo).toEqual({
      rank: 4,
      tied: false,
      totalScore: 19,
      gapToPrevious: 1,
      previousRank: 2,
      rankLabel: '第 4 名',
    })
  })

  it('截止后公布：公布前公众不可见，主办方可预览临时榜；公布后所有人可见', async () => {
    const { match, hostToken } = await createMatch({ leaderboardMode: 'after_close' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    const submitted = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(submitted.status).toBe(200)
    expect(submitted.body.entry.rankInfo).toBeNull()

    const publicDetail = await getDetail(match.code)
    expect(publicDetail.body.leaderboard.visible).toBe(false)
    expect(publicDetail.body.leaderboard.provisional).toBe(false)
    expect(publicDetail.body.leaderboard.rows).toEqual([])
    expect(publicDetail.body.leaderboard.hiddenText).toContain('截止后公布')

    const bDetail = await getDetail(match.code, { 'X-Entry-Token': b.entryToken })
    expect(bDetail.body.leaderboard.visible).toBe(false)
    expect(bDetail.body.myEntry?.rankInfo).toBeNull()

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.leaderboard.visible).toBe(true)
    expect(hostDetail.body.leaderboard.provisional).toBe(true)
    expect(hostDetail.body.leaderboard.rows.map((row) => row.nickname)).toEqual(['小十'])
    expect(hostDetail.body.hostData?.entries[0].rankInfo?.rank).toBe(1)
    expect(hostDetail.body.hostData?.entries[1].rankInfo).toBeNull()

    // 宽限期未结束不能公布。
    clockMs = CLOSE + MATCH_GRACE_MS - 1
    const early = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(early.status).toBe(409)
    expect(errorCode(early)).toBe('GRACE_ACTIVE')

    clockMs = CLOSE + MATCH_GRACE_MS
    const published = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(published.status).toBe(200)
    expect(published.body.match.status).toBe('published')
    expect(published.body.match.phase).toBe('published')

    const finalDetail = await getDetail(match.code)
    expect(finalDetail.body.leaderboard.visible).toBe(true)
    expect(finalDetail.body.leaderboard.provisional).toBe(false)
    expect(finalDetail.body.leaderboard.hiddenText).toBe('')
    expect(finalDetail.body.leaderboard.rows).toHaveLength(1)

    const finalA = await getDetail(match.code, { 'X-Entry-Token': a.entryToken })
    expect(finalA.body.myEntry?.rankInfo?.rankLabel).toBe('第 1 名')
    expect(finalA.body.myEntry?.rankInfo?.gapToPrevious).toBeNull()
  })
})

describe('截止、宽限期与公布', () => {
  it('到达截止自动关闭，宽限期可提交与报名，宽限结束后不能提交且可公布最终榜', async () => {
    const { match, hostToken } = await createMatch({ leaderboardMode: 'after_close' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    expect(b.entry.canSubmitNow).toBe(true)

    // 宽限期内：第一次访问触发自动关闭，但补交仍被接受。
    clockMs = CLOSE + 10 * 60 * 1000
    const submitA = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(submitA.status).toBe(200)
    expect(submitA.body.match.status).toBe('closed')
    expect(submitA.body.match.phase).toBe('grace')
    expect(submitA.body.match.closedAt).toBe(iso(CLOSE))
    expect(submitA.body.match.closesAt).toBe(iso(CLOSE))

    const c = await joinMatch(match.code, 'device-cccccccc', '阿三')
    expect(c.entry.canSubmitNow).toBe(true)
    expect(c.match.participantCount).toBe(3)

    const earlyPublish = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(earlyPublish.status).toBe(409)
    expect(errorCode(earlyPublish)).toBe('GRACE_ACTIVE')

    // 宽限期结束的这一毫秒起不允许再提交/报名。
    clockMs = CLOSE + MATCH_GRACE_MS
    const closedDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(closedDetail.body.match.status).toBe('closed')
    expect(closedDetail.body.match.phase).toBe('closed')
    expect(closedDetail.body.hostData?.entries.map((entry) => entry.canSubmitNow)).toEqual([
      false,
      false,
      false,
    ])
    expect(
      closedDetail.body.hostData?.events.filter((event) => event.type === 'auto_closed'),
    ).toHaveLength(1)

    const lateSubmit = await submitScore(match.code, b.entry.id, b.entryToken, flatEnds([9, 9, 9, 9]))
    expect(lateSubmit.status).toBe(409)
    expect(errorCode(lateSubmit)).toBe('MATCH_CLOSED')

    const lateJoin = await api('POST', `/api/matches/${match.code}/join`, {
      body: { deviceId: 'device-dddddddd', nickname: '阿四', club: '城北箭馆' },
    })
    expect(lateJoin.status).toBe(409)
    expect(errorCode(lateJoin)).toBe('MATCH_CLOSED')

    const published = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(published.status).toBe(200)
    expect(published.body.match.status).toBe('published')
    expect(published.body.match.phase).toBe('published')
    expect(published.body.match.publishedAt).toBe(iso(clockMs))
    expect(published.body.hostData.events[0].type).toBe('published')
    expect(published.body.hostData.events.filter((event) => event.type === 'published')).toHaveLength(1)

    // 重复公布幂等，不追加审计事件。
    clockMs += 5000
    const publishedAgain = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(publishedAgain.status).toBe(200)
    expect(publishedAgain.body.match.publishedAt).toBe(iso(CLOSE + MATCH_GRACE_MS))
    expect(publishedAgain.body.hostData.events.filter((event) => event.type === 'published')).toHaveLength(
      1,
    )

    const joinAfterPublish = await api('POST', `/api/matches/${match.code}/join`, {
      body: { deviceId: 'device-dddddddd', nickname: '阿四', club: '城北箭馆' },
    })
    expect(joinAfterPublish.status).toBe(409)
    expect(errorCode(joinAfterPublish)).toBe('MATCH_FINISHED')

    const publicDetail = await getDetail(match.code)
    expect(publicDetail.body.leaderboard.visible).toBe(true)
    expect(publicDetail.body.leaderboard.provisional).toBe(false)
    expect(publicDetail.body.leaderboard.rows.map((row) => row.nickname)).toEqual(['小十'])
    expect(publicDetail.body.leaderboard.rows[0].totalScore).toBe(40)

    // 公布后所有会改变赛事数据的操作都被锁定。
    expect(
      (await hostPost(match.code, 'extend', hostToken, { closesAt: iso(clockMs + 3600_000) })).status,
    ).toBe(409)
    expect((await hostPost(match.code, 'close', hostToken)).status).toBe(409)
    expect((await hostPost(match.code, 'cancel', hostToken)).status).toBe(409)
    const invalidate = await hostEntryPost(match.code, a.entry.id, 'invalidate', hostToken, {
      reason: '公布后试图作废',
    })
    expect(invalidate.status).toBe(409)
    expect(errorCode(invalidate)).toBe('MATCH_PUBLISHED')
    const restore = await hostEntryPost(match.code, b.entry.id, 'restore', hostToken)
    expect(restore.status).toBe(409)
    expect(errorCode(restore)).toBe('MATCH_PUBLISHED')
  })

  it('主办方提前截止：未开赛不可截止，截止后进入 15 分钟补交宽限，重复截止幂等', async () => {
    const { match, hostToken } = await createMatch()
    const tooEarly = await hostPost(match.code, 'close', hostToken)
    expect(tooEarly.status).toBe(409)
    expect(errorCode(tooEarly)).toBe('MATCH_NOT_STARTED')

    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    clockMs = START + 30 * 60 * 1000
    const closeAt = clockMs
    const closed = await hostPost<HostMutationResponse>(match.code, 'close', hostToken)
    expect(closed.status).toBe(200)
    expect(closed.body.match.status).toBe('closed')
    expect(closed.body.match.phase).toBe('grace')
    expect(closed.body.match.closesAt).toBe(iso(closeAt))
    expect(closed.body.match.closedAt).toBe(iso(closeAt))
    expect(closed.body.match.graceEndsAt).toBe(iso(closeAt + MATCH_GRACE_MS))
    expect(closed.body.hostData.events[0].type).toBe('closed')
    expect(closed.body.hostData.entries[0].canSubmitNow).toBe(true)

    clockMs = closeAt + 60_000
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    expect(b.match.phase).toBe('grace')
    expect(b.entry.canSubmitNow).toBe(true)
    const submitA = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 9, 9, 9]))
    expect(submitA.status).toBe(200)

    const repeated = await hostPost<HostMutationResponse>(match.code, 'close', hostToken)
    expect(repeated.status).toBe(200)
    expect(repeated.body.match.closesAt).toBe(iso(closeAt))
    expect(repeated.body.hostData.events.filter((event) => event.type === 'closed')).toHaveLength(1)

    const publishEarly = await hostPost(match.code, 'publish', hostToken)
    expect(publishEarly.status).toBe(409)
    expect(errorCode(publishEarly)).toBe('GRACE_ACTIVE')

    clockMs = closeAt + MATCH_GRACE_MS
    const publishOk = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(publishOk.status).toBe(200)
    expect(publishOk.body.match.phase).toBe('published')
  })

  it('宽限期内直接公布被拒时，本次触发的自动截止状态也会落盘', async () => {
    const { match, hostToken } = await createMatch()
    clockMs = START
    await joinMatch(match.code, 'device-aaaaaaaa', '小十')

    const readDb = async () =>
      JSON.parse(await readFile(path.join(tempDir, 'db.json'), 'utf8')) as {
        matches: { code: string; status: string; closedAt: string | null }[]
        events: { matchCode: string; type: string }[]
      }

    // 不先请求详情，直接把时间拨到截止后的宽限期内；公布请求会先触发自动截止。
    clockMs = CLOSE + 10 * 1000
    const earlyPublish = await hostPost(match.code, 'publish', hostToken)
    expect(earlyPublish.status).toBe(409)
    expect(errorCode(earlyPublish)).toBe('GRACE_ACTIVE')

    const afterRejectedPublish = await readDb()
    const storedAfterReject = afterRejectedPublish.matches.find((item) => item.code === match.code)
    expect(storedAfterReject?.status).toBe('closed')
    expect(storedAfterReject?.closedAt).toBe(iso(CLOSE))
    expect(
      afterRejectedPublish.events.filter(
        (event) => event.matchCode === match.code && event.type === 'auto_closed',
      ),
    ).toHaveLength(1)

    // 宽限期结束后再次直接公布：已落盘的自动截止不会重复记录，只追加公布事件。
    clockMs = CLOSE + MATCH_GRACE_MS
    const published = await hostPost<HostMutationResponse>(match.code, 'publish', hostToken)
    expect(published.status).toBe(200)
    expect(published.body.match.phase).toBe('published')
    expect(
      published.body.hostData.events
        .filter((event) => event.type === 'auto_closed' || event.type === 'published')
        .map((event) => event.type)
        .sort(),
    ).toEqual(['auto_closed', 'published'])

    const afterPublish = await readDb()
    expect(afterPublish.matches.find((item) => item.code === match.code)?.status).toBe('published')
  })
})

describe('主办方延长与重开', () => {
  it('校验新的截止时间，支持延长和自动截止后重新开放', async () => {
    const close1 = START + 60 * 60 * 1000
    const { match, hostToken } = await createMatch({ startsAt: iso(START), closesAt: iso(close1) })
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const extendRoute = `/api/matches/${match.code}/host/extend`

    const invalidBodies: unknown[] = [
      undefined,
      {},
      { closesAt: 'bad' },
      { closesAt: iso(close1) },
      { closesAt: iso(close1 - 1) },
      // 时长上限按开始时间计算：超过 31 天被拒。
      { closesAt: iso(START + MATCH_LIMITS.durationMaxMs + 1) },
    ]
    for (const body of invalidBodies) {
      const response = await hostPost(match.code, 'extend', hostToken, body)
      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(errorCode(response)).toBe('INVALID_INPUT')
    }

    // 超过原截止与宽限后比赛自动关闭，提交被拒。
    clockMs = close1 + MATCH_GRACE_MS + 60_000
    const closed = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(closed.body.match.status).toBe('closed')
    expect(closed.body.match.phase).toBe('closed')
    const blocked = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(blocked.status).toBe(409)
    expect(errorCode(blocked)).toBe('MATCH_CLOSED')

    const reopenClose = close1 + 24 * 60 * 60 * 1000
    clockMs += 1000
    const reopened = await hostPost<HostMutationResponse>(match.code, 'extend', hostToken, {
      closesAt: iso(reopenClose),
    })
    expect(reopened.status).toBe(200)
    expect(reopened.body.match.status).toBe('open')
    expect(reopened.body.match.phase).toBe('open')
    expect(reopened.body.match.closesAt).toBe(iso(reopenClose))
    expect(reopened.body.match.graceEndsAt).toBe(iso(reopenClose + MATCH_GRACE_MS))
    expect(reopened.body.match.closedAt).toBeNull()
    expect(reopened.body.hostData.events[0].type).toBe('reopened')
    expect(reopened.body.hostData.entries[0].canSubmitNow).toBe(true)

    const submitted = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(submitted.status).toBe(200)

    // 仍在进行中时再次延长，记为 extended。
    clockMs = reopenClose - 60_000
    const extended = await hostPost<HostMutationResponse>(match.code, 'extend', hostToken, {
      closesAt: iso(reopenClose + 3600_000),
    })
    expect(extended.status).toBe(200)
    expect(extended.body.match.status).toBe('open')
    expect(extended.body.hostData.events[0].type).toBe('extended')
    expect(
      extended.body.hostData.events.filter(
        (event) => event.type === 'reopened' || event.type === 'extended',
      ),
    ).toHaveLength(2)

    // 待公布状态下也可以延长（重新开放提交）。
    clockMs = reopenClose + 3600_000 + MATCH_GRACE_MS + 60_000
    const closedAgain = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(closedAgain.body.match.status).toBe('closed')
    clockMs += 1000
    const reopenFromClosed = await hostPost<HostMutationResponse>(match.code, 'extend', hostToken, {
      closesAt: iso(clockMs + 3600_000),
    })
    expect(reopenFromClosed.status).toBe(200)
    expect(reopenFromClosed.body.match.status).toBe('open')
    expect(reopenFromClosed.body.hostData.events[0].type).toBe('reopened')
  })
})

describe('主办方凭证保护', () => {
  it('所有写入型主办方接口都要求正确凭证', async () => {
    const { match, hostToken } = await createMatch({ startsAt: iso(T0), closesAt: iso(CLOSE) })
    clockMs = T0
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const other = await createMatch({ title: '另一场比赛', startsAt: iso(T0), closesAt: iso(CLOSE) })

    const requests: { action: string; path: string; body?: unknown }[] = [
      { action: 'extend', path: `/api/matches/${match.code}/host/extend`, body: { closesAt: iso(CLOSE + 3600_000) } },
      { action: 'close', path: `/api/matches/${match.code}/host/close` },
      { action: 'publish', path: `/api/matches/${match.code}/host/publish` },
      { action: 'cancel', path: `/api/matches/${match.code}/host/cancel` },
      {
        action: 'invalidate',
        path: `/api/matches/${match.code}/host/entries/${a.entry.id}/invalidate`,
        body: { reason: '测试作废原因' },
      },
      { action: 'restore', path: `/api/matches/${match.code}/host/entries/${a.entry.id}/restore` },
    ]

    for (const item of requests) {
      const missing = await api('POST', item.path, { body: item.body })
      expect(missing.status, `${item.action} 无凭证`).toBe(401)
      expect(errorCode(missing)).toBe('INVALID_HOST_TOKEN')

      const wrong = await api('POST', item.path, {
        headers: { 'X-Host-Token': 'wrong-token' },
        body: item.body,
      })
      expect(wrong.status, `${item.action} 错误凭证`).toBe(401)
      expect(errorCode(wrong)).toBe('INVALID_HOST_TOKEN')

      const crossMatch = await api('POST', item.path, {
        headers: { 'X-Host-Token': other.hostToken },
        body: item.body,
      })
      expect(crossMatch.status, `${item.action} 跨场比赛凭证`).toBe(401)
      expect(errorCode(crossMatch)).toBe('INVALID_HOST_TOKEN')
    }

    // 正确的凭证可以正常操作（顺便确认上面的失败请求没有产生副作用）。
    const cancelled = await hostPost<HostMutationResponse>(match.code, 'cancel', hostToken)
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.match.status).toBe('cancelled')
    const untouched = await getDetail(other.match.code, { 'X-Host-Token': other.hostToken })
    expect(untouched.body.match.status).toBe('open')
    expect(untouched.body.hostData?.events.filter((event) => event.type !== 'created')).toEqual([])
  })
})

describe('作废与恢复成绩', () => {
  it('作废后移出榜单并保留历史，可恢复或重新提交；全程记录审计日志', async () => {
    const { match, hostToken } = await createMatch()
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    const c = await joinMatch(match.code, 'device-cccccccc', '阿三')

    clockMs = START + 1000
    const firstA = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds(['X', 10, 10, 9]),
    )
    expect(firstA.status).toBe(200)
    expect(firstA.body.entry.scorecard?.summary.totalScore).toBe(39)
    clockMs = START + 2000
    const firstB = await submitScore(match.code, b.entry.id, b.entryToken, flatEnds([10, 10, 9, 9]))
    expect(firstB.status).toBe(200)

    const wrongHost = await hostEntryPost(match.code, a.entry.id, 'invalidate', 'wrong', {
      reason: '凭证错误',
    })
    expect(wrongHost.status).toBe(401)
    expect(errorCode(wrongHost)).toBe('INVALID_HOST_TOKEN')
    for (const reason of [undefined, '', '短', '长'.repeat(MATCH_LIMITS.invalidReasonMax + 1)]) {
      const bad = await hostEntryPost(match.code, a.entry.id, 'invalidate', hostToken, { reason })
      expect(bad.status).toBe(400)
      expect(errorCode(bad)).toBe('INVALID_INPUT')
    }
    const missing = await hostEntryPost(match.code, 'entry_missing', 'invalidate', hostToken, {
      reason: '找不到的选手',
    })
    expect(missing.status).toBe(404)
    expect(errorCode(missing)).toBe('ENTRY_NOT_FOUND')
    const noScore = await hostEntryPost(match.code, c.entry.id, 'invalidate', hostToken, {
      reason: '尚无成绩',
    })
    expect(noScore.status).toBe(409)
    expect(errorCode(noScore)).toBe('NO_SCORECARD')

    clockMs = START + 60_000
    const reason1 = '靶纸照片与提交环值不符'
    const invalidated = await hostEntryPost<HostMutationResponse>(
      match.code,
      a.entry.id,
      'invalidate',
      hostToken,
      { reason: reason1 },
    )
    expect(invalidated.status).toBe(200)
    const entryA = invalidated.body.hostData.entries.find((entry) => entry.id === a.entry.id)!
    expect(entryA.scorecard).toBeNull()
    expect(entryA.rankInfo).toBeNull()
    expect(entryA.invalidations).toHaveLength(1)
    expect(entryA.invalidations[0].reason).toBe(reason1)
    expect(entryA.invalidations[0].scorecard.id).toBe(firstA.body.entry.scorecard?.id)
    expect(entryA.invalidations[0].scorecard.summary.totalScore).toBe(39)
    expect(invalidated.body.hostData.counts).toEqual({
      entries: 3,
      submitted: 1,
      valid: 1,
      pending: 1,
      invalidated: 1,
    })
    expect(invalidated.body.hostData.events[0].type).toBe('invalidated')
    expect(invalidated.body.hostData.events[0].message).toContain('小十')
    expect(invalidated.body.hostData.events[0].message).toContain(reason1)

    // 被作废后：公众榜只剩阿二；本人仍能看到作废历史，且可以重新提交。
    const publicAfterInvalidate = await getDetail(match.code)
    expect(publicAfterInvalidate.body.match.submissionCount).toBe(1)
    expect(publicAfterInvalidate.body.leaderboard.rows.map((row) => row.nickname)).toEqual(['阿二'])
    const detailA = await getDetail(match.code, { 'X-Entry-Token': a.entryToken })
    expect(detailA.body.myEntry?.scorecard).toBeNull()
    expect(detailA.body.myEntry?.invalidations).toHaveLength(1)
    expect(detailA.body.myEntry?.rankInfo).toBeNull()
    expect(detailA.body.myEntry?.canSubmitNow).toBe(true)

    // 恢复：旧成绩回到榜单，作废历史清空。
    clockMs = START + 120_000
    const restored = await hostEntryPost<HostMutationResponse>(
      match.code,
      a.entry.id,
      'restore',
      hostToken,
    )
    expect(restored.status).toBe(200)
    const restoredA = restored.body.hostData.entries.find((entry) => entry.id === a.entry.id)!
    expect(restoredA.scorecard?.id).toBe(firstA.body.entry.scorecard?.id)
    expect(restoredA.scorecard?.summary.totalScore).toBe(39)
    expect(restoredA.invalidations).toEqual([])
    expect(restoredA.rankInfo?.rank).toBe(1)
    expect(restored.body.hostData.counts).toEqual({
      entries: 3,
      submitted: 2,
      valid: 2,
      pending: 1,
      invalidated: 0,
    })
    expect(restored.body.hostData.events[0].type).toBe('restored')

    const restoreAgain = await hostEntryPost(match.code, a.entry.id, 'restore', hostToken)
    expect(restoreAgain.status).toBe(409)
    expect(errorCode(restoreAgain)).toBe('HAS_SCORECARD')
    const restoreNoHistory = await hostEntryPost(match.code, c.entry.id, 'restore', hostToken)
    expect(restoreNoHistory.status).toBe(409)
    expect(errorCode(restoreNoHistory)).toBe('NO_INVALIDATION')
    const restoreMissing = await hostEntryPost(match.code, 'entry_missing', 'restore', hostToken)
    expect(restoreMissing.status).toBe(404)
    expect(errorCode(restoreMissing)).toBe('ENTRY_NOT_FOUND')

    // 再次作废后，本人可重新提交一条新成绩，旧成绩保留在作废历史里。
    clockMs = START + 180_000
    const reason2 = '重新核对后仍判定无效'
    const invalidatedAgain = await hostEntryPost<HostMutationResponse>(
      match.code,
      a.entry.id,
      'invalidate',
      hostToken,
      { reason: reason2 },
    )
    expect(invalidatedAgain.status).toBe(200)

    clockMs = START + 240_000
    const resubmitted = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(resubmitted.status).toBe(200)
    expect(resubmitted.body.entry.scorecard?.summary.totalScore).toBe(40)
    expect(resubmitted.body.entry.scorecard?.id).not.toBe(firstA.body.entry.scorecard?.id)
    expect(resubmitted.body.entry.invalidations).toHaveLength(1)
    expect(resubmitted.body.entry.invalidations[0].reason).toBe(reason2)
    expect(resubmitted.body.entry.invalidations[0].scorecard.summary.totalScore).toBe(39)
    expect(resubmitted.body.entry.rankInfo).toMatchObject({ rank: 1, gapToPrevious: null })

    const repeatResubmit = await submitScore(
      match.code,
      a.entry.id,
      a.entryToken,
      flatEnds([10, 10, 10, 10]),
    )
    expect(repeatResubmit.status).toBe(200)
    expect(repeatResubmit.body.entry.scorecard?.id).toBe(resubmitted.body.entry.scorecard?.id)

    const restoreBlocked = await hostEntryPost(match.code, a.entry.id, 'restore', hostToken)
    expect(restoreBlocked.status).toBe(409)
    expect(errorCode(restoreBlocked)).toBe('HAS_SCORECARD')

    const finalDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(finalDetail.body.leaderboard.rows.map((row) => row.nickname)).toEqual(['小十', '阿二'])
    expect(finalDetail.body.leaderboard.rows.map((row) => row.totalScore)).toEqual([40, 38])
    expect(finalDetail.body.leaderboard.rows.map((row) => row.rank)).toEqual([1, 2])
    const submittedEvents = finalDetail.body.hostData?.events.filter((event) => event.type === 'submitted')
    expect(submittedEvents).toHaveLength(3)
    expect(finalDetail.body.hostData?.events.filter((event) => event.type === 'invalidated')).toHaveLength(2)
    expect(finalDetail.body.hostData?.events.filter((event) => event.type === 'restored')).toHaveLength(1)
  })

  it('截止后不可再作废或恢复，但作废后的补交仍受截止时间限制', async () => {
    const { match, hostToken } = await createMatch()
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const submitted = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]))
    expect(submitted.status).toBe(200)
    const invalidated = await hostEntryPost<HostMutationResponse>(
      match.code,
      a.entry.id,
      'invalidate',
      hostToken,
      { reason: '宽限期结束后再处理' },
    )
    expect(invalidated.status).toBe(200)

    clockMs = CLOSE + MATCH_GRACE_MS
    const lateResubmit = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([9, 9, 9, 9]))
    expect(lateResubmit.status).toBe(409)
    expect(errorCode(lateResubmit)).toBe('MATCH_CLOSED')
    const restore = await hostEntryPost<HostMutationResponse>(
      match.code,
      a.entry.id,
      'restore',
      hostToken,
    )
    expect(restore.status).toBe(200)
    expect(restore.body.match.status).toBe('closed')
    expect(restore.body.match.phase).toBe('closed')
    expect(restore.body.hostData.entries[0].scorecard?.summary.totalScore).toBe(40)
  })
})

describe('取消比赛', () => {
  it('取消后榜单隐藏、禁止新报名与提交、主办方写操作被冻结，审计只记一次', async () => {
    const { match, hostToken } = await createMatch()
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const b = await joinMatch(match.code, 'device-bbbbbbbb', '阿二')
    clockMs = START + 1000
    const submittedB = await submitScore(match.code, b.entry.id, b.entryToken, flatEnds([10, 10, 10, 10]))
    expect(submittedB.status).toBe(200)

    clockMs = START + 2000
    const cancelled = await hostPost<HostMutationResponse>(match.code, 'cancel', hostToken)
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.match.status).toBe('cancelled')
    expect(cancelled.body.match.phase).toBe('cancelled')
    expect(cancelled.body.match.cancelledAt).toBe(iso(clockMs))
    expect(cancelled.body.hostData.counts.entries).toBe(2)
    expect(cancelled.body.hostData.entries.find((entry) => entry.id === b.entry.id)?.scorecard?.summary.totalScore).toBe(
      40,
    )
    expect(cancelled.body.hostData.events[0].type).toBe('cancelled')

    clockMs = START + 3000
    const cancelledAgain = await hostPost<HostMutationResponse>(match.code, 'cancel', hostToken)
    expect(cancelledAgain.status).toBe(200)
    expect(cancelledAgain.body.match.cancelledAt).toBe(iso(START + 2000))
    expect(cancelledAgain.body.hostData.events.filter((event) => event.type === 'cancelled')).toHaveLength(1)

    const publicDetail = await getDetail(match.code)
    expect(publicDetail.body.leaderboard.visible).toBe(false)
    expect(publicDetail.body.leaderboard.rows).toEqual([])
    expect(publicDetail.body.leaderboard.hiddenText).toContain('已取消')

    const hostDetail = await getDetail(match.code, { 'X-Host-Token': hostToken })
    expect(hostDetail.body.isHost).toBe(true)
    expect(hostDetail.body.hostData).not.toBeNull()
    expect(hostDetail.body.leaderboard.visible).toBe(false)
    expect(hostDetail.body.leaderboard.rows).toEqual([])

    const bDetail = await getDetail(match.code, { 'X-Entry-Token': b.entryToken })
    expect(bDetail.body.myEntry?.scorecard?.summary.totalScore).toBe(40)
    expect(bDetail.body.myEntry?.rankInfo).toBeNull()

    const join = await api('POST', `/api/matches/${match.code}/join`, {
      body: { deviceId: 'device-cccccccc', nickname: '阿三', club: '城北箭馆' },
    })
    expect(join.status).toBe(409)
    expect(errorCode(join)).toBe('MATCH_CANCELLED')

    const submitA = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 9, 9, 9]))
    expect(submitA.status).toBe(409)
    expect(errorCode(submitA)).toBe('MATCH_CANCELLED')

    const extend = await hostPost(match.code, 'extend', hostToken, { closesAt: iso(CLOSE + 3600_000) })
    expect(extend.status).toBe(409)
    expect(errorCode(extend)).toBe('MATCH_CANCELLED')
    expect(errorCode(await hostPost(match.code, 'close', hostToken))).toBe('MATCH_CANCELLED')
    expect(errorCode(await hostPost(match.code, 'publish', hostToken))).toBe('MATCH_CANCELLED')
    expect(
      errorCode(
        await hostEntryPost(match.code, b.entry.id, 'invalidate', hostToken, { reason: '取消后作废' }),
      ),
    ).toBe('MATCH_CANCELLED')
    expect(errorCode(await hostEntryPost(match.code, a.entry.id, 'restore', hostToken))).toBe(
      'MATCH_CANCELLED',
    )
  })
})

describe('持久化与请求限制', () => {
  it('比赛、赛事码、成绩与照片写入数据目录，重新加载存储后仍可读取', async () => {
    const { match, hostToken } = await createMatch({ photoPolicy: 'optional' })
    clockMs = START
    const a = await joinMatch(match.code, 'device-aaaaaaaa', '小十')
    const submitted = await submitScore(match.code, a.entry.id, a.entryToken, flatEnds([10, 10, 10, 10]), {
      photoDataUrl: PNG_DATA_URL,
    })
    expect(submitted.status).toBe(200)

    expect((await stat(path.join(tempDir, 'db.json'))).size).toBeGreaterThan(0)
    const secondStore = new JsonStore(path.join(tempDir, 'db.json'), path.join(tempDir, 'uploads'))
    await secondStore.init()
    const secondApp = createApp({
      store: secondStore,
      now: () => new Date(clockMs),
      graceMs: MATCH_GRACE_MS,
    })
    const second = await startServer(secondApp)
    try {
      const detailResponse = await fetch(`${second.url}/api/matches/${match.code}`, {
        headers: { 'X-Host-Token': hostToken },
      })
      expect(detailResponse.status).toBe(200)
      const detail = (await detailResponse.json()) as MatchDetailResponse
      expect(detail.match.code).toBe(match.code)
      expect(detail.isHost).toBe(true)
      expect(detail.hostData?.entries[0].scorecard?.summary.totalScore).toBe(40)
      expect(detail.hostData?.entries[0].scorecard?.photo?.mime).toBe('image/png')
      expect(detail.hostData?.events.some((event) => event.type === 'created')).toBe(true)
      expect(detail.hostData?.events.some((event) => event.type === 'submitted')).toBe(true)

      // 旧凭证在重载后仍然有效。
      const photoResponse = await fetch(
        `${second.url}/api/matches/${match.code}/entries/${a.entry.id}/photo`,
        { headers: { 'X-Entry-Token': a.entryToken } },
      )
      expect(photoResponse.status).toBe(200)
      expect(Buffer.from(await photoResponse.arrayBuffer()).equals(PNG_BYTES)).toBe(true)

      // 另一台设备此时加入应成为第二条记录，说明设备去重依赖已落盘的数据。
      const joinResponse = await fetch(`${second.url}/api/matches/${match.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: 'device-bbbbbbbb', nickname: '阿二', club: '城南箭馆' }),
      })
      expect(joinResponse.status).toBe(200)
      const joined = (await joinResponse.json()) as JoinMatchResponse
      expect(joined.match.participantCount).toBe(2)
      expect(joined.entry.id).not.toBe(a.entry.id)
    } finally {
      await closeServer(second.server)
    }
  })

  it('超过请求体上限返回 413 PAYLOAD_TOO_LARGE', async () => {
    const limitedApp = createApp({
      store,
      now: () => new Date(clockMs),
      graceMs: MATCH_GRACE_MS,
      bodyLimitBytes: 64,
    })
    const limited = await startServer(limitedApp)
    try {
      const response = await fetch(`${limited.url}/api/matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(makeMatchInput()),
      })
      expect(response.status).toBe(413)
      const body = (await response.json()) as { error: { code: string } }
      expect(body.error.code).toBe('PAYLOAD_TOO_LARGE')
    } finally {
      await closeServer(limited.server)
    }
  })
})
