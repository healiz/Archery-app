interface WakeLockSentinelLike {
  release(): Promise<void>
}

interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>
}

let sentinel: WakeLockSentinelLike | null = null
let requesting = false
let wanted = false

/**
 * 节奏训练进行中保持屏幕常亮。
 * H5 使用 Screen Wake Lock（需 HTTPS/localhost 且页面可见），小程序使用 uni.setKeepScreenOn。
 */
export async function acquireScreenWake(): Promise<void> {
  wanted = true
  // #ifdef H5
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return
  if (document.visibilityState !== 'visible') return
  const wakeLock = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock
  if (!wakeLock || sentinel || requesting) return
  requesting = true
  try {
    const next = await wakeLock.request('screen')
    requesting = false
    if (!wanted) {
      void next.release().catch(() => undefined)
      return
    }
    sentinel = next
  } catch {
    requesting = false
  }
  // #endif
  // #ifndef H5
  try {
    const api = uni as unknown as { setKeepScreenOn?: (options: { keepScreenOn: boolean }) => void }
    if (typeof api.setKeepScreenOn === 'function') api.setKeepScreenOn({ keepScreenOn: true })
  } catch {
    // 保持屏幕常亮失败时忽略，计时与提示仍正常。
  }
  // #endif
}

/** 暂停/结束/切到后台时释放屏幕常亮。 */
export function releaseScreenWake(): void {
  wanted = false
  // #ifdef H5
  const current = sentinel
  sentinel = null
  if (current) {
    try {
      void current.release().catch(() => undefined)
    } catch {
      // 忽略释放失败。
    }
  }
  // #endif
  // #ifndef H5
  try {
    const api = uni as unknown as { setKeepScreenOn?: (options: { keepScreenOn: boolean }) => void }
    if (typeof api.setKeepScreenOn === 'function') api.setKeepScreenOn({ keepScreenOn: false })
  } catch {
    // 忽略释放失败。
  }
  // #endif
}
