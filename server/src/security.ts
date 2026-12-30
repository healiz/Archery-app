import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export function generateToken(): string {
  return randomBytes(24).toString('hex')
}

export function randomId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** 常量时间比较凭证与存储的哈希。 */
export function tokenMatches(token: string | undefined, expectedHash: string | undefined): boolean {
  if (!token || !expectedHash) return false
  const actual = Buffer.from(hashToken(token), 'hex')
  const expected = Buffer.from(expectedHash, 'hex')
  if (actual.length !== expected.length) return false
  return timingSafeEqual(actual, expected)
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}
