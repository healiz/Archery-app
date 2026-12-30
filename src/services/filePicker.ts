export interface PickedTextFile {
  name: string
  text: string
  size: number
}

export interface PickTextFileOptions {
  accept: string
  maxBytes?: number
  onPicked: (file: PickedTextFile) => void
  onError: (message: string) => void
  onCancel?: () => void
}

/** H5 下用临时 file input 选择本地文本文件（JSON 备份）。 */
export function pickTextFile(options: PickTextFileOptions): void {
  if (typeof document === 'undefined') {
    options.onError('当前环境暂不支持选择文件')
    return
  }

  const input = document.createElement('input')
  input.type = 'file'
  input.accept = options.accept
  input.style.position = 'fixed'
  input.style.left = '-9999px'
  input.style.top = '0'
  input.style.opacity = '0'
  document.body.appendChild(input)

  let settled = false
  const cleanup = () => {
    if (input.parentNode) input.parentNode.removeChild(input)
  }

  input.addEventListener('change', () => {
    settled = true
    const file = input.files && input.files[0]
    cleanup()
    if (!file) {
      options.onCancel?.()
      return
    }
    if (options.maxBytes && file.size > options.maxBytes) {
      options.onError('文件超过 10MB，无法导入')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      options.onPicked({
        name: file.name,
        text: String(reader.result ?? ''),
        size: file.size,
      })
    }
    reader.onerror = () => options.onError('读取文件失败，请重试')
    reader.readAsText(file, 'utf-8')
  })

  input.addEventListener('cancel', () => {
    if (settled) return
    settled = true
    cleanup()
    options.onCancel?.()
  })

  // 某些浏览器在取消时不触发 cancel 事件，延迟清理残留节点。
  window.setTimeout(() => {
    if (!settled) cleanup()
  }, 60000)

  input.click()
}
