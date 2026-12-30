<script setup lang="ts">
import { computed, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import {
  COUNTER_ARROWS_PER_END_OPTIONS,
  COUNTER_NAME_MAX,
  computeCounterVolume,
  type CounterRecord,
} from '@/core/counter'
import { formatMonthDayTime, formatTimeHM } from '@/core/format'
import { triggerHaptic } from '@/services/feedback'
import { useCounterStore } from '@/stores/counter'
import { useSettingsStore } from '@/stores/settings'
import { navigateBack } from '@/utils/navigation'

const settingsStore = useSettingsStore()
const counterStore = useCounterStore()
const themeClass = computed(() => settingsStore.themeClass)

const nameInput = ref('')
const showResetConfirm = ref(false)
const showDeleteConfirm = ref(false)
const pendingDeleteId = ref('')
const pendingDeleteName = ref('')
const pendingDeleteGroups = ref(0)
const pendingDeleteArrows = ref(0)
let nameSynced = false

onShow(() => {
  settingsStore.load()
  counterStore.load()
  if (!nameSynced) {
    nameInput.value = counterStore.name
    nameSynced = true
  }
})

const displayName = computed(() => nameInput.value.trim() || counterStore.name)

// 计数以「组」为基数：每次 +1 记 1 组，箭支数 = 组数 × 每组箭数。
const volume = computed(() => computeCounterVolume(counterStore.groups, counterStore.arrowsPerEnd))
const volumeDetailText = computed(() => {
  const current = volume.value
  if (current.groups <= 0) return `每组 ${current.arrowsPerEnd} 箭 · 还没有开始计数`
  return `每组 ${current.arrowsPerEnd} 箭 · 共 ${current.arrows} 箭 · 不计环数`
})

const stateText = computed(() => {
  if (counterStore.groups <= 0) {
    return counterStore.updatedAt
      ? `已清零 · ${formatTimeHM(counterStore.updatedAt)} 更新`
      : '还没有开始计数，点下方 +1 记 1 组'
  }
  if (!counterStore.updatedAt) return '已自动保存'
  const time = formatTimeHM(counterStore.updatedAt)
  return time === '—' ? '已自动保存' : `已自动保存 · ${time} 更新`
})

const resetMessage = computed(() => {
  const current = volume.value
  return `当前已计 ${current.groups} 组（共 ${current.arrows} 箭，每组 ${current.arrowsPerEnd} 箭），清零后将从 0 重新开始，且无法恢复。`
})

const deleteMessage = computed(
  () =>
    `将删除「${pendingDeleteName.value}」${pendingDeleteGroups.value} 组（共 ${pendingDeleteArrows.value} 箭）的训练量记录，且无法恢复。已保存的其他记录不受影响。`,
)

function recordVolumeText(record: CounterRecord): string {
  const current = computeCounterVolume(record.groups, record.arrowsPerEnd)
  return `${current.groups} 组 · 共 ${current.arrows} 箭`
}

function formatRecordTime(savedAt: string): string {
  return savedAt ? formatMonthDayTime(savedAt) : '—'
}

function readInputValue(event: Event): string {
  const detail = (event as unknown as { detail?: { value?: string } }).detail
  if (typeof detail?.value === 'string') return detail.value
  return (event.target as HTMLInputElement | null)?.value ?? ''
}

function onNameInput(event: Event) {
  const next = readInputValue(event).slice(0, COUNTER_NAME_MAX)
  nameInput.value = next
  if (next.trim()) counterStore.setName(next)
}

function commitName() {
  counterStore.setName(nameInput.value)
  nameInput.value = counterStore.name
}

function increment() {
  counterStore.increment()
  triggerHaptic(settingsStore.haptics, 8)
}

function decrement() {
  if (counterStore.groups <= 0) return
  counterStore.decrement()
  triggerHaptic(settingsStore.haptics, 6)
}

function setArrowsPerEnd(value: number) {
  if (counterStore.arrowsPerEnd === value) return
  counterStore.setArrowsPerEnd(value)
  triggerHaptic(settingsStore.haptics, 6)
}

function requestReset() {
  if (counterStore.groups <= 0) return
  showResetConfirm.value = true
}

function doReset() {
  showResetConfirm.value = false
  counterStore.reset()
  triggerHaptic(settingsStore.haptics, 12)
}

function handleSaveRecord() {
  if (counterStore.groups <= 0) {
    uni.showToast({ title: '当前还没有计组，无需保存', icon: 'none' })
    return
  }
  commitName()
  const saved = counterStore.saveRecord()
  if (!saved) {
    uni.showToast({ title: '保存失败，请重试', icon: 'none' })
    return
  }
  triggerHaptic(settingsStore.haptics, 14)
  uni.showToast({ title: `已保存 ${saved.groups} 组（${saved.groups * saved.arrowsPerEnd} 箭）`, icon: 'none' })
}

function requestRemoveRecord(record: CounterRecord) {
  pendingDeleteId.value = record.id
  pendingDeleteName.value = record.name
  pendingDeleteGroups.value = record.groups
  pendingDeleteArrows.value = record.groups * record.arrowsPerEnd
  showDeleteConfirm.value = true
}

function cancelRemoveRecord() {
  showDeleteConfirm.value = false
}

function confirmRemoveRecord() {
  const id = pendingDeleteId.value
  showDeleteConfirm.value = false
  if (!id) return
  counterStore.removeRecord(id)
  pendingDeleteId.value = ''
  triggerHaptic(settingsStore.haptics, 10)
  uni.showToast({ title: '已删除训练量记录', icon: 'none' })
}

function handleBack() {
  commitName()
  navigateBack('/pages/index/index')
}
</script>

<template>
  <view class="page counter-page" :class="themeClass">
    <AppTopBar title="计数器" @back="handleBack">
      <template #right>
        <view class="counter-save">
          <text class="counter-save-dot"></text>
          <text>自动保存</text>
        </view>
      </template>
    </AppTopBar>

    <view class="page-shell counter-shell">
      <view class="counter-head rise-in">
        <view class="counter-head-top">
          <text class="counter-eyebrow">HAND TALLY · 手按计数器</text>
          <text class="counter-head-hint">+1 = 1 组</text>
        </view>
        <input
          class="counter-name-input"
          :value="nameInput"
          :maxlength="COUNTER_NAME_MAX"
          placeholder="给计数器起个名字"
          placeholder-class="input-placeholder"
          confirm-type="done"
          @input="onNameInput"
          @blur="commitName"
          @confirm="commitName"
        />
        <text class="counter-sub">点 +1 记 1 组（按每组箭数换算箭支），误点用 −1 回退；只记训练量，不计环数。</text>
      </view>

      <view class="counter-config card rise-in rise-in-1">
        <view class="counter-config-head">
          <text class="counter-config-title">每组箭数</text>
          <text class="counter-config-note">当前每组 {{ counterStore.arrowsPerEnd }} 箭 · 点 +1 记 1 组</text>
        </view>
        <view class="counter-perend-row">
          <view
            v-for="opt in COUNTER_ARROWS_PER_END_OPTIONS"
            :key="opt"
            class="counter-perend-chip"
            :class="{ 'is-active': counterStore.arrowsPerEnd === opt }"
            @tap="setArrowsPerEnd(opt)"
          >
            <text class="counter-perend-value num">{{ opt }}</text>
            <text class="counter-perend-unit">箭/组</text>
          </view>
        </view>
      </view>

      <view class="counter-board card rise-in rise-in-1">
        <text class="counter-board-label">{{ displayName }} · 当前计数</text>
        <view class="counter-value-row">
          <text :key="counterStore.groups" class="counter-value num">{{ counterStore.groups }}</text>
          <text class="counter-unit">组</text>
        </view>
        <view class="counter-volume">
          <text class="counter-volume-label">本次训练量</text>
          <text class="counter-volume-value">{{ volume.groups }} 组 · 共 {{ volume.arrows }} 箭</text>
          <text class="counter-volume-detail">{{ volumeDetailText }}</text>
        </view>
        <view class="counter-state">
          <text class="counter-state-dot"></text>
          <text class="counter-state-text">{{ stateText }}</text>
        </view>
      </view>

      <view class="counter-stage rise-in rise-in-2">
        <view
          class="counter-plus"
          role="button"
          aria-label="计数加一组"
          @tap="increment"
        >
          <view class="counter-ring counter-ring--outer"></view>
          <view class="counter-ring counter-ring--mid"></view>
          <view class="counter-ring counter-ring--inner"></view>
          <view class="counter-plus-copy">
            <text class="counter-plus-main num">+1</text>
            <text class="counter-plus-sub">点一下 · 记 1 组（{{ counterStore.arrowsPerEnd }} 箭）</text>
          </view>
        </view>

        <view class="counter-actions">
          <view
            class="counter-action counter-action--minus"
            :class="{ 'is-disabled': counterStore.groups <= 0 }"
            role="button"
            aria-label="计数减一组"
            @tap="decrement"
          >
            <text class="counter-action-main num">−1</text>
            <text class="counter-action-sub">误点回退 1 组</text>
          </view>
          <view
            class="counter-action counter-action--reset"
            :class="{ 'is-disabled': counterStore.groups <= 0 }"
            role="button"
            aria-label="清零"
            @tap="requestReset"
          >
            <text class="counter-action-main">清零</text>
            <text class="counter-action-sub">重新开始</text>
          </view>
        </view>

        <view
          class="counter-archive-btn"
          :class="{ 'is-disabled': counterStore.groups <= 0 }"
          role="button"
          aria-label="手动保存当前训练量"
          @tap="handleSaveRecord"
        >
          <view class="counter-archive-copy">
            <text class="counter-archive-main">手动保存</text>
            <text class="counter-archive-sub">
              {{
                counterStore.groups > 0
                  ? `保存本轮 ${volume.groups} 组（共 ${volume.arrows} 箭）并清零，开始下一轮`
                  : '先点 +1 记组，再把本轮存为训练量记录'
              }}
            </text>
          </view>
          <text class="counter-archive-arrow">→</text>
        </view>
      </view>

      <view class="section counter-history rise-in rise-in-3">
        <view class="section-head">
          <text class="section-title">已保存训练量</text>
          <text class="section-sub">
            {{ counterStore.records.length ? `共 ${counterStore.records.length} 条 · 只计组数与箭支数` : '手动保存的记录会出现在这里' }}
          </text>
        </view>
        <view v-if="counterStore.records.length" class="counter-record-list">
          <view v-for="record in counterStore.records" :key="record.id" class="counter-record card">
            <view class="counter-record-main">
              <view class="counter-record-title-row">
                <text class="counter-record-name">{{ record.name }}</text>
                <text class="counter-record-time num">{{ formatRecordTime(record.savedAt) }}</text>
              </view>
              <text class="counter-record-volume num">{{ recordVolumeText(record) }}</text>
              <text class="counter-record-meta">
                每组 {{ record.arrowsPerEnd }} 箭 · 保存时 {{ record.groups }} 组 · 不计环数
              </text>
            </view>
            <view
              class="counter-record-del"
              role="button"
              aria-label="删除这条训练量记录"
              @tap.stop="requestRemoveRecord(record)"
            >
              <text>删除</text>
            </view>
          </view>
        </view>
        <view v-else class="counter-record-empty card">
          <text class="counter-record-empty-title">还没有手动保存的训练量</text>
          <text class="counter-record-empty-desc">
            练完一轮后，点「手动保存」会把当前组数按每组箭数换算成箭支数存入记录；这里只统计组数与箭支数，不统计环数。
          </text>
        </view>
      </view>

      <view class="counter-tip">
        <text>名称、每组箭数、当前组数与已保存训练量只保存在这台设备 · 刷新或重新打开后自动恢复</text>
      </view>
    </view>

    <AppDialog
      :visible="showResetConfirm"
      title="清零计数器？"
      :message="resetMessage"
      cancel-text="不清零"
      confirm-text="确认清零"
      :danger="true"
      @cancel="showResetConfirm = false"
      @confirm="doReset"
    />

    <AppDialog
      :visible="showDeleteConfirm"
      title="删除这条训练量记录？"
      :message="deleteMessage"
      cancel-text="保留记录"
      confirm-text="确认删除"
      :danger="true"
      @cancel="cancelRemoveRecord"
      @confirm="confirmRemoveRecord"
    />
  </view>
</template>

<style scoped>
.counter-shell {
  padding-top: 10px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom));
}

.counter-save {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.counter-save-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--success);
}

.counter-head {
  display: flex;
  flex-direction: column;
}

.counter-head-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.counter-eyebrow {
  color: var(--gold-deep);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.counter-head-hint {
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.counter-name-input {
  width: 100%;
  height: 38px;
  margin-top: 2px;
  padding: 0 2px;
  border: none;
  border-bottom: 1px dashed var(--line-strong);
  background-color: transparent;
  color: var(--ink);
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  outline: none;
  box-sizing: border-box;
}

.counter-sub {
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.45;
}

.counter-config {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
  padding: 8px 12px;
  border-radius: 18px;
}

.counter-config-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.counter-config-title {
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
}

.counter-config-note {
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.counter-perend-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-top: 6px;
}

.counter-perend-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  height: 36px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background-color: var(--surface);
  color: var(--ink-2);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  transition: transform 0.1s ease, background-color 0.16s ease;
}

.counter-perend-chip:active {
  transform: scale(0.95);
}

.counter-perend-chip.is-active {
  border-color: transparent;
  background-color: var(--brand);
  color: var(--on-brand);
  box-shadow: 0 6px 14px rgba(23, 63, 53, 0.18);
}

.counter-perend-value {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.1;
}

.counter-perend-unit {
  font-size: 9px;
  line-height: 1.1;
  opacity: 0.82;
  white-space: nowrap;
}

.counter-board {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 8px;
  padding: 10px 14px;
  border-radius: 22px;
  text-align: center;
}

.counter-board-label {
  max-width: 100%;
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.counter-value-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 6px;
  max-width: 100%;
  margin-top: 2px;
}

.counter-value {
  color: var(--ink);
  font-size: clamp(46px, 15vw, 62px);
  font-weight: 700;
  line-height: 1.05;
  animation: scorePop 0.2s ease both;
}

.counter-unit {
  color: var(--muted);
  font-size: 14px;
}

.counter-volume {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 100%;
  margin-top: 6px;
  padding: 6px 10px;
  border-radius: 12px;
  background-color: var(--surface-2);
  box-sizing: border-box;
}

.counter-volume-label {
  color: var(--muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.counter-volume-value {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
}

.counter-volume-detail {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.4;
  text-align: center;
}

.counter-state {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background-color: var(--surface-2);
}

.counter-state-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--gold);
}

.counter-state-text {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.4;
}

.counter-stage {
  margin-top: 10px;
}

.counter-plus {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 168px;
  overflow: hidden;
  border-radius: 30px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 16px 36px rgba(9, 28, 22, 0.22);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  transition: transform 0.1s ease, box-shadow 0.16s ease;
}

.counter-plus:active {
  transform: scale(0.972);
  box-shadow: 0 10px 24px rgba(9, 28, 22, 0.2);
}

.counter-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.counter-ring--outer {
  width: 300px;
  height: 300px;
  border: 1px solid var(--hero-line);
}

.counter-ring--mid {
  width: 210px;
  height: 210px;
  border: 1px solid var(--hero-line);
  background-color: rgba(248, 243, 230, 0.04);
}

.counter-ring--inner {
  width: 128px;
  height: 128px;
  border: 1.5px solid rgba(233, 181, 77, 0.42);
  background-color: rgba(233, 181, 77, 0.1);
}

.counter-plus-copy {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.counter-plus-main {
  color: var(--gold);
  font-size: 54px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0.01em;
}

.counter-plus-sub {
  color: var(--hero-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.counter-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 8px;
}

.counter-action {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 50px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background-color: var(--surface);
  box-shadow: var(--shadow-soft);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  transition: transform 0.1s ease, opacity 0.16s ease;
}

.counter-action:active {
  transform: scale(0.96);
}

.counter-action.is-disabled {
  opacity: 0.4;
  pointer-events: none;
}

.counter-action-main {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.1;
}

.counter-action-sub {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.2;
}

.counter-action--minus {
  color: var(--ink);
}

.counter-action--reset {
  color: var(--danger);
}

.counter-action--reset .counter-action-sub {
  color: var(--muted);
}

.counter-archive-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 8px;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background-color: var(--surface);
  box-shadow: var(--shadow-soft);
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  transition: transform 0.1s ease, opacity 0.16s ease;
}

.counter-archive-btn:active {
  transform: scale(0.985);
}

.counter-archive-btn.is-disabled {
  opacity: 0.45;
  pointer-events: none;
}

.counter-archive-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.counter-archive-main {
  color: var(--brand);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.25;
}

.counter-archive-sub {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.45;
}

.counter-archive-arrow {
  flex: 0 0 auto;
  color: var(--brand);
  font-size: 16px;
  font-weight: 700;
}

.counter-history {
  margin-top: 18px;
}

.counter-record-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.counter-record {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 18px;
}

.counter-record-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.counter-record-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.counter-record-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.counter-record-time {
  flex: 0 0 auto;
  color: var(--faint);
  font-size: 10px;
  line-height: 1.35;
  white-space: nowrap;
}

.counter-record-volume {
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.3;
}

.counter-record-meta {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.45;
}

.counter-record-del {
  flex: 0 0 auto;
  padding: 6px 10px;
  border-radius: 10px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.counter-record-del:active {
  transform: scale(0.95);
}

.counter-record-empty {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 16px;
  border-radius: 20px;
}

.counter-record-empty-title {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.counter-record-empty-desc {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}

.counter-tip {
  margin-top: 18px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
}

.theme-contrast .counter-plus,
.theme-contrast .counter-config,
.theme-contrast .counter-board,
.theme-contrast .counter-action,
.theme-contrast .counter-archive-btn,
.theme-contrast .counter-record,
.theme-contrast .counter-record-empty {
  border: 2px solid #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .counter-name-input {
    font-size: 20px;
  }

  .counter-sub {
    font-size: 10px;
  }

  .counter-value {
    font-size: 50px;
  }

  .counter-plus {
    height: 148px;
    border-radius: 26px;
  }

  .counter-plus-main {
    font-size: 48px;
  }

  .counter-ring--outer {
    width: 260px;
    height: 260px;
  }

  .counter-ring--mid {
    width: 180px;
    height: 180px;
  }

  .counter-ring--inner {
    width: 110px;
    height: 110px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .counter-value {
    animation: none;
  }
}
</style>
