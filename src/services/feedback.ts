/** 支持震动反馈的设备上给一次轻触感；不支持的平台静默跳过。 */
export function triggerHaptic(enabled: boolean, pattern: number | number[] = 8): void {
  if (!enabled) return
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
      return
    }
  } catch {
    // 忽略不支持或权限受限的震动调用。
  }
  // #ifndef H5
  try {
    const api = uni as unknown as {
      vibrateShort?: (options: { type?: 'heavy' | 'medium' | 'light' }) => void
    }
    if (typeof api.vibrateShort === 'function') {
      const strong = Array.isArray(pattern) ? pattern.some((value) => value >= 20) : pattern >= 14
      api.vibrateShort({ type: strong ? 'heavy' : 'medium' })
    }
  } catch {
    // 忽略小程序震动失败。
  }
  // #endif
}
