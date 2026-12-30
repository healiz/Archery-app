import { defineStore } from 'pinia'
import {
  applyCounterDelta,
  createDefaultCounter,
  normalizeCounter,
  normalizeCounterName,
  removeCounterRecord,
  resetCounter,
  saveCounterRecord,
  setCounterArrowsPerEnd,
  type CounterRecord,
  type CounterState,
} from '@/core/counter'
import { createId } from '@/core/scoring'

const STORAGE_KEY = 'shihuanji:counter:v1'

interface CounterStoreState extends CounterState {
  loaded: boolean
}

function takeSnapshot(store: CounterState): CounterState {
  return {
    name: store.name,
    groups: store.groups,
    updatedAt: store.updatedAt,
    arrowsPerEnd: store.arrowsPerEnd,
    records: store.records.slice(),
  }
}

export const useCounterStore = defineStore('counter', {
  state: (): CounterStoreState => ({
    ...createDefaultCounter(),
    loaded: false,
  }),

  actions: {
    /** 从本机存储读取计数器；已加载过则直接复用内存状态。 */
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
      const next = normalizeCounter(stored)
      this.name = next.name
      this.groups = next.groups
      this.updatedAt = next.updatedAt
      this.arrowsPerEnd = next.arrowsPerEnd
      this.records = next.records
      this.loaded = true
    },

    persist(): boolean {
      try {
        uni.setStorageSync(STORAGE_KEY, takeSnapshot(this) satisfies CounterState)
        return true
      } catch {
        // 写入失败时保留内存中的计数，不打断当前使用。
        return false
      }
    },

    /** 增加（正数）或减少（负数）组数，返回最新组数。 */
    add(delta: number): number {
      const current = takeSnapshot(this)
      const next = applyCounterDelta(current, delta)
      if (next !== current) {
        this.groups = next.groups
        this.updatedAt = next.updatedAt
        this.persist()
      }
      return this.groups
    },

    /** 加 1 组。 */
    increment(): number {
      return this.add(1)
    },

    /** 减 1 组（误点回退）。 */
    decrement(): number {
      return this.add(-1)
    },

    /** 清零当前组数（名称、每组箭数与手动保存记录保留）。 */
    reset() {
      const current = takeSnapshot(this)
      const next = resetCounter(current)
      if (next === current) return
      this.groups = next.groups
      this.updatedAt = next.updatedAt
      this.persist()
    },

    setName(raw: string) {
      const name = normalizeCounterName(raw)
      if (name === this.name) return
      this.name = name
      this.persist()
    },

    setArrowsPerEnd(value: number) {
      const current = takeSnapshot(this)
      const next = setCounterArrowsPerEnd(current, value)
      if (next === current) return
      this.arrowsPerEnd = next.arrowsPerEnd
      this.persist()
    },

    /** 手动保存当前组数为训练量记录，并清零当前计数开始下一轮。 */
    saveRecord(): CounterRecord | null {
      const current = takeSnapshot(this)
      const result = saveCounterRecord(current, { id: createId() })
      if (!result.record) return null
      this.groups = result.state.groups
      this.updatedAt = result.state.updatedAt
      this.records = result.state.records
      this.persist()
      return result.record
    },

    removeRecord(recordId: string) {
      const current = takeSnapshot(this)
      const next = removeCounterRecord(current, recordId)
      if (next === current) return
      this.records = next.records
      this.persist()
    },
  },
})
