import { MATCH_LIMITS } from '../../src/core/match'

export type PhotoParseResult =
  | {
      ok: true
      mime: 'image/jpeg' | 'image/png' | 'image/webp'
      ext: 'jpg' | 'png' | 'webp'
      size: number
      buffer: Buffer
    }
  | { ok: false; code: 'INVALID_PHOTO' | 'PHOTO_TOO_LARGE'; error: string }

/** 解析并校验靶纸照片 data URL：仅允许 JPG / PNG / WebP，并检查文件头与大小。 */
export function parsePhotoDataUrl(dataUrl: unknown): PhotoParseResult {
  if (typeof dataUrl !== 'string') {
    return { ok: false, code: 'INVALID_PHOTO', error: '照片数据格式无效' }
  }
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match) {
    return { ok: false, code: 'INVALID_PHOTO', error: '仅支持 JPG、PNG 或 WebP 图片' }
  }
  const mime = match[1] as 'image/jpeg' | 'image/png' | 'image/webp'
  const base64 = match[2]
  if (base64.length % 4 !== 0) {
    return { ok: false, code: 'INVALID_PHOTO', error: '照片数据不完整' }
  }
  const buffer = Buffer.from(base64, 'base64')
  if (buffer.length === 0) {
    return { ok: false, code: 'INVALID_PHOTO', error: '照片内容为空' }
  }
  if (buffer.length > MATCH_LIMITS.photoMaxBytes) {
    return { ok: false, code: 'PHOTO_TOO_LARGE', error: '靶纸照片过大，请压缩到 2MB 以内' }
  }

  // 检查常见图片文件头，避免把其他内容伪装成图片保存。
  const isJpeg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  const isPng =
    buffer.length > 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  const isWebp =
    buffer.length > 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  if (
    (mime === 'image/jpeg' && !isJpeg) ||
    (mime === 'image/png' && !isPng) ||
    (mime === 'image/webp' && !isWebp)
  ) {
    return { ok: false, code: 'INVALID_PHOTO', error: '照片内容与图片格式不符' }
  }

  return {
    ok: true,
    mime,
    ext: mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp',
    size: buffer.length,
    buffer,
  }
}
