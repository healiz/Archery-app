export function goHome(): void {
  uni.reLaunch({ url: '/pages/index/index' })
}

export function goHistory(): void {
  uni.reLaunch({ url: '/pages/history/history' })
}

export function goStats(): void {
  uni.reLaunch({ url: '/pages/stats/stats' })
}

export function goSettings(): void {
  uni.reLaunch({ url: '/pages/settings/settings' })
}

export function navigateBack(fallback = '/pages/index/index'): void {
  const pages = getCurrentPages()
  if (pages.length > 1) {
    uni.navigateBack({ delta: 1 })
  } else {
    uni.reLaunch({ url: fallback })
  }
}

export function openCounter(): void {
  uni.navigateTo({ url: '/pages/counter/counter' })
}

export function openRhythm(): void {
  uni.navigateTo({ url: '/pages/rhythm/rhythm' })
}

export function openNewSession(repeatId?: string): void {
  const url = repeatId
    ? `/pages/new-session/new-session?repeat=${encodeURIComponent(repeatId)}`
    : '/pages/new-session/new-session'
  uni.navigateTo({ url })
}

export function replaceWithNewSession(repeatId?: string): void {
  const url = repeatId
    ? `/pages/new-session/new-session?repeat=${encodeURIComponent(repeatId)}`
    : '/pages/new-session/new-session'
  uni.redirectTo({ url })
}

export function openScoring(sessionId: string): void {
  uni.navigateTo({ url: `/pages/scoring/scoring?id=${encodeURIComponent(sessionId)}` })
}

export function replaceWithScoring(sessionId: string): void {
  uni.redirectTo({ url: `/pages/scoring/scoring?id=${encodeURIComponent(sessionId)}` })
}

export function openResult(sessionId: string): void {
  uni.navigateTo({ url: `/pages/result/result?id=${encodeURIComponent(sessionId)}` })
}

export function replaceWithResult(sessionId: string, fresh = true): void {
  const suffix = fresh ? '&fresh=1' : ''
  uni.redirectTo({ url: `/pages/result/result?id=${encodeURIComponent(sessionId)}${suffix}` })
}

function matchQuery(params?: Record<string, string>): string {
  if (!params) return ''
  const parts = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
  return parts.length > 0 ? `&${parts.join('&')}` : ''
}

function matchUrl(code: string, params?: Record<string, string>): string {
  return `/pages/match/match?code=${encodeURIComponent(code)}${matchQuery(params)}`
}

export function openOnlineHub(): void {
  uni.navigateTo({ url: '/pages/online/online' })
}

export function openMatchCreate(): void {
  uni.navigateTo({ url: '/pages/match-create/match-create' })
}

export function openMatch(code: string, params?: Record<string, string>): void {
  uni.navigateTo({ url: matchUrl(code, params) })
}

export function replaceWithMatch(code: string, params?: Record<string, string>): void {
  uni.redirectTo({ url: matchUrl(code, params) })
}
