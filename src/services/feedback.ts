/** 支持震动反馈的设备上给一次轻触感；iOS Safari 等不支持时静默跳过。 */
export function triggerHaptic(enabled: boolean, pattern: number | number[] = 8): void {
  if (!enabled) return
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // 忽略不支持或权限受限的震动调用。
  }
}
