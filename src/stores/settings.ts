import { defineStore } from 'pinia'
import { CONFIG_LIMITS, createDefaultSetup, isBowType, isFaceId } from '@/core/catalog'
import type { Appearance, TrainingSetup } from '@/core/types'

const STORAGE_KEY = 'shihuanji:settings:v1'

const THEME_COLORS: Record<Appearance, string> = {
  light: '#173F35',
  dark: '#0B1512',
  contrast: '#0D2F25',
}

const APPEARANCES: Appearance[] = ['light', 'dark', 'contrast']

export interface AppSettings {
  appearance: Appearance
  haptics: boolean
  lastSetup: TrainingSetup
}

export function normalizeAppearance(value: unknown): Appearance {
  return typeof value === 'string' && (APPEARANCES as string[]).includes(value)
    ? (value as Appearance)
    : 'light'
}

export function normalizeSetup(raw: unknown): TrainingSetup {
  const fallback = createDefaultSetup()
  if (!raw || typeof raw !== 'object') return fallback
  const value = raw as Record<string, unknown>
  if (!isBowType(value.bowType) || !isFaceId(value.faceId)) return fallback
  if (typeof value.distanceM !== 'number' || !Number.isInteger(value.distanceM)) return fallback
  if (value.distanceM < CONFIG_LIMITS.distanceMin || value.distanceM > CONFIG_LIMITS.distanceMax) {
    return fallback
  }
  if (
    typeof value.arrowsPerEnd !== 'number' ||
    !Number.isInteger(value.arrowsPerEnd) ||
    value.arrowsPerEnd < CONFIG_LIMITS.arrowsPerEndMin ||
    value.arrowsPerEnd > CONFIG_LIMITS.arrowsPerEndMax
  ) {
    return fallback
  }
  if (
    typeof value.endsCount !== 'number' ||
    !Number.isInteger(value.endsCount) ||
    value.endsCount < CONFIG_LIMITS.endsMin ||
    value.endsCount > CONFIG_LIMITS.endsMax
  ) {
    return fallback
  }
  return {
    bowType: value.bowType,
    distanceM: value.distanceM,
    faceId: value.faceId,
    arrowsPerEnd: value.arrowsPerEnd,
    endsCount: value.endsCount,
  }
}

/** 同步主题到 H5 文档根节点，让浏览器顶栏与页面底色一致。 */
export function applyAppearance(appearance: Appearance): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-theme', appearance)
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', THEME_COLORS[appearance])
  const body = document.body
  if (body) {
    body.style.backgroundColor = appearance === 'dark' ? '#0B1512' : appearance === 'contrast' ? '#FFFFFF' : '#F3EFE5'
  }
}

export const useSettingsStore = defineStore('settings', {
  state: () => ({
    appearance: 'light' as Appearance,
    haptics: true,
    lastSetup: createDefaultSetup(),
    loaded: false,
  }),

  getters: {
    themeClass: (state) => `theme-${state.appearance}`,
    settings(): AppSettings {
      return {
        appearance: this.appearance,
        haptics: this.haptics,
        lastSetup: { ...this.lastSetup },
      }
    },
  },

  actions: {
    load() {
      if (this.loaded) {
        applyAppearance(this.appearance)
        return
      }
      try {
        const raw = uni.getStorageSync(STORAGE_KEY) as Partial<AppSettings> | string | null
        let stored: Partial<AppSettings> | null = null
        if (typeof raw === 'string' && raw) {
          stored = JSON.parse(raw) as Partial<AppSettings>
        } else if (raw && typeof raw === 'object') {
          stored = raw
        }
        if (stored) {
          this.appearance = normalizeAppearance(stored.appearance)
          this.haptics = stored.haptics !== false
          this.lastSetup = normalizeSetup(stored.lastSetup)
        }
      } catch {
        this.appearance = 'light'
        this.haptics = true
        this.lastSetup = createDefaultSetup()
      }
      this.loaded = true
      applyAppearance(this.appearance)
    },

    persist() {
      try {
        uni.setStorageSync(STORAGE_KEY, {
          appearance: this.appearance,
          haptics: this.haptics,
          lastSetup: { ...this.lastSetup },
        } satisfies AppSettings)
      } catch {
        // 偏好设置写入失败不影响训练数据，忽略即可。
      }
    },

    setAppearance(value: Appearance) {
      this.appearance = normalizeAppearance(value)
      this.persist()
      applyAppearance(this.appearance)
    },

    setHaptics(enabled: boolean) {
      this.haptics = Boolean(enabled)
      this.persist()
    },

    setLastSetup(setup: TrainingSetup) {
      this.lastSetup = normalizeSetup(setup)
      this.persist()
    },
  },
})
