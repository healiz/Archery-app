import { defineStore } from 'pinia'
import {
  adjustRhythmBetweenSeconds,
  adjustRhythmPhaseSecond,
  createDefaultRhythmSettings,
  normalizeRhythmSettings,
  selectRhythmIntervalPreset,
  selectRhythmPhasePreset,
  selectRhythmRestPreset,
  setRhythmBetweenSeconds,
  setRhythmIntervalSeconds,
  setRhythmMode,
  setRhythmRestSeconds,
  setRhythmSoundEnabled,
  type RhythmIntervalPresetId,
  type RhythmMode,
  type RhythmPhasePresetId,
  type RhythmRestPresetId,
  type RhythmSettings,
} from '@/core/rhythm'

const STORAGE_KEY = 'shihuanji:rhythm:v1'

interface RhythmStoreState extends RhythmSettings {
  loaded: boolean
}

function takeSnapshot(store: RhythmSettings): RhythmSettings {
  return {
    mode: store.mode,
    intervalPresetId: store.intervalPresetId,
    intervalSec: store.intervalSec,
    phasePresetId: store.phasePresetId,
    phaseSeconds: store.phaseSeconds.slice(),
    betweenSec: store.betweenSec,
    restPresetId: store.restPresetId,
    restSec: store.restSec,
    soundEnabled: store.soundEnabled,
  }
}

export const useRhythmStore = defineStore('rhythm', {
  state: (): RhythmStoreState => ({
    ...createDefaultRhythmSettings(),
    loaded: false,
  }),

  actions: {
    /** 从本机存储读取节奏训练设置；已加载过则直接复用内存状态。 */
    load() {
      if (this.loaded) return
      let stored: unknown = null
      try {
        const raw = uni.getStorageSync(STORAGE_KEY) as unknown
        if (typeof raw === 'string' && raw) {
          try {
            stored = JSON.parse(raw)
          } catch {
            stored = null
          }
        } else if (raw && typeof raw === 'object') {
          stored = raw
        }
      } catch {
        stored = null
      }
      const next = normalizeRhythmSettings(stored)
      this.mode = next.mode
      this.intervalPresetId = next.intervalPresetId
      this.intervalSec = next.intervalSec
      this.phasePresetId = next.phasePresetId
      this.phaseSeconds = next.phaseSeconds
      this.betweenSec = next.betweenSec
      this.restPresetId = next.restPresetId
      this.restSec = next.restSec
      this.soundEnabled = next.soundEnabled
      this.loaded = true
    },

    persist(): boolean {
      try {
        uni.setStorageSync(STORAGE_KEY, takeSnapshot(this) satisfies RhythmSettings)
        return true
      } catch {
        // 设置写入失败时保留内存状态，不打断当前使用。
        return false
      }
    },

    apply(next: RhythmSettings, current: RhythmSettings) {
      if (next === current) return
      this.mode = next.mode
      this.intervalPresetId = next.intervalPresetId
      this.intervalSec = next.intervalSec
      this.phasePresetId = next.phasePresetId
      this.phaseSeconds = next.phaseSeconds.slice()
      this.betweenSec = next.betweenSec
      this.restPresetId = next.restPresetId
      this.restSec = next.restSec
      this.soundEnabled = next.soundEnabled
      this.persist()
    },

    setMode(mode: RhythmMode) {
      const current = takeSnapshot(this)
      this.apply(setRhythmMode(current, mode), current)
    },

    selectIntervalPreset(presetId: RhythmIntervalPresetId) {
      const current = takeSnapshot(this)
      this.apply(selectRhythmIntervalPreset(current, presetId), current)
    },

    setIntervalSeconds(value: number) {
      const current = takeSnapshot(this)
      this.apply(setRhythmIntervalSeconds(current, value), current)
    },

    selectPhasePreset(presetId: RhythmPhasePresetId) {
      const current = takeSnapshot(this)
      this.apply(selectRhythmPhasePreset(current, presetId), current)
    },

    adjustPhaseSecond(index: number, delta: number) {
      const current = takeSnapshot(this)
      this.apply(adjustRhythmPhaseSecond(current, index, delta), current)
    },

    setBetweenSeconds(value: number) {
      const current = takeSnapshot(this)
      this.apply(setRhythmBetweenSeconds(current, value), current)
    },

    adjustBetweenSeconds(delta: number) {
      const current = takeSnapshot(this)
      this.apply(adjustRhythmBetweenSeconds(current, delta), current)
    },

    selectRestPreset(presetId: RhythmRestPresetId) {
      const current = takeSnapshot(this)
      this.apply(selectRhythmRestPreset(current, presetId), current)
    },

    setRestSeconds(value: number) {
      const current = takeSnapshot(this)
      this.apply(setRhythmRestSeconds(current, value), current)
    },

    setSoundEnabled(enabled: boolean) {
      const current = takeSnapshot(this)
      this.apply(setRhythmSoundEnabled(current, enabled), current)
    },
  },
})
