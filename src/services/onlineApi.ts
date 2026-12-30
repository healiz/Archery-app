import type {
  CreateMatchResponse,
  HostMutationResponse,
  JoinMatchResponse,
  MatchCreateInput,
  MatchDetailResponse,
  SubmitScorecardResponse,
} from '@/core/match'
import type { Arrow } from '@/core/types'

/** 比赛服务地址：默认与前端同源（/api 由预览/开发服务代理到本地后端）。 */
function resolveApiBase(): string {
  const envBase = (import.meta.env.VITE_ONLINE_API_BASE as string | undefined) || ''
  if (envBase.trim()) return envBase.trim().replace(/\/+$/, '')
  if (
    typeof window !== 'undefined' &&
    window.location &&
    /^https?:$/.test(window.location.protocol)
  ) {
    return `${window.location.origin}/api`
  }
  // 小程序等无 window 的环境：默认连接本机服务，真机调试请用环境变量覆盖为电脑局域网地址。
  return 'http://127.0.0.1:8787/api'
}

export const ONLINE_API_BASE = resolveApiBase()

export interface ApiAuth {
  hostToken?: string
  entryToken?: string
}

export class OnlineApiError extends Error {
  readonly code: string
  readonly status: number
  readonly offline: boolean

  constructor(message: string, code = 'ERROR', status = 0, offline = false) {
    super(message)
    this.name = 'OnlineApiError'
    this.code = code
    this.status = status
    this.offline = offline
  }
}

export function toOnlineApiError(error: unknown): OnlineApiError {
  if (error instanceof OnlineApiError) return error
  if (error instanceof Error) return new OnlineApiError(error.message, 'ERROR')
  return new OnlineApiError('操作失败，请稍后重试', 'ERROR')
}

function buildHeaders(auth?: ApiAuth, deviceId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (deviceId) headers['X-Device-Id'] = deviceId
  if (auth?.hostToken) headers['X-Host-Token'] = auth.hostToken
  if (auth?.entryToken) headers['X-Entry-Token'] = auth.entryToken
  return headers
}

function parseErrorEnvelope(data: unknown): { code: string; message: string } | null {
  let parsed = data
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== 'object') return null
  const envelope = (parsed as { error?: unknown }).error
  if (!envelope || typeof envelope !== 'object') return null
  const code = (envelope as { code?: unknown }).code
  const message = (envelope as { message?: unknown }).message
  if (typeof message !== 'string' || !message.trim()) return null
  return { code: typeof code === 'string' ? code : 'ERROR', message }
}

function offlineError(): OnlineApiError {
  return new OnlineApiError(
    '无法连接比赛服务，请确认本地比赛服务已启动（npm run server），并检查网络后重试',
    'OFFLINE',
    0,
    true,
  )
}

interface RequestOptions {
  body?: unknown
  auth?: ApiAuth
  deviceId?: string
  timeout?: number
}

function request<T>(method: 'GET' | 'POST', path: string, options: RequestOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    uni.request({
      url: `${ONLINE_API_BASE}${path}`,
      method,
      data: method === 'GET' ? undefined : (options.body ?? {}),
      header: buildHeaders(options.auth, options.deviceId),
      timeout: options.timeout ?? 15000,
      success: (response) => {
        const status = response.statusCode ?? 0
        if (status >= 200 && status < 300) {
          resolve(response.data as T)
          return
        }
        const envelope = parseErrorEnvelope(response.data)
        if (envelope) {
          reject(new OnlineApiError(envelope.message, envelope.code, status))
        } else {
          reject(new OnlineApiError(`比赛服务返回异常（${status}）`, 'HTTP_ERROR', status))
        }
      },
      fail: () => {
        reject(offlineError())
      },
    })
  })
}

/** 确认本地比赛服务是否可用。 */
export function checkHealth(): Promise<{ ok: boolean; service: string; time: string }> {
  return request('GET', '/health', { timeout: 4000 })
}

export function createMatch(input: MatchCreateInput): Promise<CreateMatchResponse> {
  // 创建比赛不需要登录，但带上设备标识便于服务端排查。
  return request('POST', '/matches', { body: input, timeout: 15000 })
}

export function getMatchDetail(
  code: string,
  auth?: ApiAuth,
  deviceId?: string,
): Promise<MatchDetailResponse> {
  return request('GET', `/matches/${encodeURIComponent(code)}`, { auth, deviceId })
}

export function joinMatch(
  code: string,
  payload: { deviceId: string; nickname: string; club: string },
  auth?: ApiAuth,
): Promise<JoinMatchResponse> {
  return request('POST', `/matches/${encodeURIComponent(code)}/join`, {
    body: payload,
    auth,
    deviceId: payload.deviceId,
  })
}

export function submitScorecard(
  code: string,
  entryId: string,
  payload: { ends: Arrow[][]; photoDataUrl?: string },
  entryToken: string,
): Promise<SubmitScorecardResponse> {
  return request(
    'POST',
    `/matches/${encodeURIComponent(code)}/entries/${encodeURIComponent(entryId)}/scorecard`,
    {
      body: payload,
      auth: { entryToken },
      timeout: 45000,
    },
  )
}

export function hostCloseMatch(code: string, hostToken: string): Promise<HostMutationResponse> {
  return request('POST', `/matches/${encodeURIComponent(code)}/host/close`, {
    auth: { hostToken },
  })
}

export function hostExtendMatch(
  code: string,
  hostToken: string,
  closesAt: string,
): Promise<HostMutationResponse> {
  return request('POST', `/matches/${encodeURIComponent(code)}/host/extend`, {
    auth: { hostToken },
    body: { closesAt },
  })
}

export function hostPublishMatch(code: string, hostToken: string): Promise<HostMutationResponse> {
  return request('POST', `/matches/${encodeURIComponent(code)}/host/publish`, {
    auth: { hostToken },
  })
}

export function hostCancelMatch(code: string, hostToken: string): Promise<HostMutationResponse> {
  return request('POST', `/matches/${encodeURIComponent(code)}/host/cancel`, {
    auth: { hostToken },
  })
}

export function hostInvalidateEntry(
  code: string,
  entryId: string,
  hostToken: string,
  reason: string,
): Promise<HostMutationResponse> {
  return request(
    'POST',
    `/matches/${encodeURIComponent(code)}/host/entries/${encodeURIComponent(entryId)}/invalidate`,
    { auth: { hostToken }, body: { reason } },
  )
}

export function hostRestoreEntry(
  code: string,
  entryId: string,
  hostToken: string,
): Promise<HostMutationResponse> {
  return request(
    'POST',
    `/matches/${encodeURIComponent(code)}/host/entries/${encodeURIComponent(entryId)}/restore`,
    { auth: { hostToken } },
  )
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)))
  }
  return btoa(binary)
}

/** 读取某条参赛记录的靶纸照片（仅主办方或本人可看），返回 data URL 供预览。 */
export async function fetchPhotoDataUrl(
  code: string,
  entryId: string,
  auth: ApiAuth,
): Promise<string> {
  const url = `${ONLINE_API_BASE}/matches/${encodeURIComponent(code)}/entries/${encodeURIComponent(entryId)}/photo`
  const headers: Record<string, string> = {}
  if (auth.hostToken) headers['X-Host-Token'] = auth.hostToken
  if (auth.entryToken) headers['X-Entry-Token'] = auth.entryToken

  // H5：用 fetch + FileReader 得到 data URL；走网络时绕过 Service Worker 缓存（/api 已被 SW 排除）。
  if (
    typeof window !== 'undefined' &&
    typeof fetch === 'function' &&
    typeof FileReader !== 'undefined'
  ) {
    let response: Response
    try {
      response = await fetch(url, { headers })
    } catch {
      throw offlineError()
    }
    if (!response.ok) {
      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      const envelope = parseErrorEnvelope(data)
      throw new OnlineApiError(
        envelope?.message ?? `照片读取失败（${response.status}）`,
        envelope?.code ?? 'HTTP_ERROR',
        response.status,
      )
    }
    const blob = await response.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(new OnlineApiError('照片读取失败，请重试', 'PHOTO_READ_FAILED'))
      reader.readAsDataURL(blob)
    })
  }

  // 小程序等环境：uni.request 取 ArrayBuffer 再转 base64。
  return new Promise<string>((resolve, reject) => {
    uni.request({
      url,
      method: 'GET',
      header: headers,
      responseType: 'arraybuffer',
      timeout: 20000,
      success: (response) => {
        const status = response.statusCode ?? 0
        if (status < 200 || status >= 300) {
          reject(new OnlineApiError('照片读取失败', 'HTTP_ERROR', status))
          return
        }
        const data = response.data as ArrayBuffer
        try {
          const base64 = arrayBufferToBase64(data)
          const responseHeaders = (response.header ?? {}) as Record<string, string>
          const rawMime = responseHeaders['Content-Type'] || responseHeaders['content-type'] || 'image/jpeg'
          const mime = String(rawMime).split(';')[0].trim()
          resolve(`data:${mime};base64,${base64}`)
        } catch {
          reject(new OnlineApiError('照片读取失败', 'PHOTO_READ_FAILED'))
        }
      },
      fail: () => reject(offlineError()),
    })
  })
}

