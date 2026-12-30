/** 触发浏览器下载文本文件；非 H5 环境或失败时返回 false。 */
export function downloadTextFile(filename: string, content: string, mimeType: string): boolean {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return false
  }
  try {
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.rel = 'noopener'
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    return true
  } catch (error) {
    console.warn('[download] 导出文件失败', error)
    return false
  }
}
