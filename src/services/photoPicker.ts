import { MATCH_LIMITS } from '@/core/match'

export interface PickedPhoto {
  dataUrl: string
  size: number
  mime: string
}

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp']

function mimeFromPath(filePath: string): string {
  const lower = filePath.toLowerCase().split('?')[0]
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取照片失败，请重新选择'))
    reader.readAsDataURL(blob)
  })
}

/** 估算 base64 data URL 的原始字节数。 */
function dataUrlByteLength(dataUrl: string): number {
  const index = dataUrl.indexOf(',')
  if (index < 0) return 0
  const base64 = dataUrl.slice(index + 1)
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

async function readPickedPhotoOnH5(filePath: string): Promise<PickedPhoto> {
  let blob: Blob
  try {
    const response = await fetch(filePath)
    blob = await response.blob()
  } catch {
    throw new Error('读取照片失败，请重新选择')
  }
  let mime = (blob.type || '').toLowerCase()
  if (!ALLOWED_MIME.includes(mime)) {
    const guessed = mimeFromPath(filePath)
    // 某些浏览器对 blob URL 不提供 type，或返回 octet-stream：按扩展名兜底，最终仍由服务端校验文件头。
    if (!mime || mime === 'application/octet-stream') mime = guessed
  }
  if (!ALLOWED_MIME.includes(mime)) {
    throw new Error('仅支持 JPG、PNG 或 WebP 照片')
  }
  if (blob.size > MATCH_LIMITS.photoMaxBytes) {
    throw new Error('照片超过 2MB，请换一张压缩后的照片（或裁剪后重试）')
  }
  const typedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime })
  const dataUrl = await blobToDataUrl(typedBlob)
  return { dataUrl, size: blob.size, mime }
}

function readPickedPhotoOnMiniProgram(filePath: string): Promise<PickedPhoto> {
  return new Promise<PickedPhoto>((resolve, reject) => {
    const fs = uni.getFileSystemManager()
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (result) => {
        const base64 = String(result.data ?? '')
        const size = Math.max(0, Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0))
        if (size > MATCH_LIMITS.photoMaxBytes) {
          reject(new Error('照片超过 2MB，请换一张压缩后的照片（或裁剪后重试）'))
          return
        }
        const mime = mimeFromPath(filePath)
        resolve({ dataUrl: `data:${mime};base64,${base64}`, size, mime })
      },
      fail: () => reject(new Error('读取照片失败，请重新选择')),
    })
  })
}

/**
 * 选择一张靶纸照片并转成 data URL（用于随成绩一起上传并服务端重算校验）。
 * 用户取消时返回 null；照片不合规时抛出带中文提示的 Error。
 */
export function pickTargetPhoto(): Promise<PickedPhoto | null> {
  return new Promise((resolve, reject) => {
    uni.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (result) => {
        const paths = (result.tempFilePaths ?? []) as string[]
        const filePath = paths[0]
        if (!filePath) {
          resolve(null)
          return
        }
        const isH5 =
          typeof window !== 'undefined' && typeof FileReader !== 'undefined'
        const task = isH5
          ? readPickedPhotoOnH5(filePath)
          : readPickedPhotoOnMiniProgram(filePath)
        task.then(
          (photo) => {
            if (photo.size > MATCH_LIMITS.photoMaxBytes || dataUrlByteLength(photo.dataUrl) > MATCH_LIMITS.photoMaxBytes) {
              reject(new Error('照片超过 2MB，请换一张压缩后的照片（或裁剪后重试）'))
              return
            }
            resolve(photo)
          },
          (error) => reject(error instanceof Error ? error : new Error('读取照片失败，请重新选择')),
        )
      },
      fail: (error) => {
        const message = String((error as { errMsg?: string } | undefined)?.errMsg ?? '')
        if (/cancel/i.test(message)) resolve(null)
        else reject(new Error('无法打开相册或相机，请重试'))
      },
    })
  })
}
