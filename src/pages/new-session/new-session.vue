<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import {
  ARROWS_PER_END_OPTIONS,
  BOW_TYPES,
  CONFIG_LIMITS,
  DISTANCE_OPTIONS,
  FACE_LIST,
  PRESETS,
  buildDefaultName,
  buildSessionConfig,
  findMatchingPreset,
  getFace,
  getFaceRecommendation,
  type TrainingPreset,
} from '@/core/catalog'
import { getSessionStats } from '@/core/scoring'
import type { BowType, FaceId, SessionConfig, TrainingSetup } from '@/core/types'
import { triggerHaptic } from '@/services/feedback'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { navigateBack, replaceWithScoring } from '@/utils/navigation'

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()
const themeClass = computed(() => settingsStore.themeClass)

const bowTypes = BOW_TYPES
const faceList = FACE_LIST
const distanceOptions = DISTANCE_OPTIONS
const presets = PRESETS
const limits = CONFIG_LIMITS

const form = reactive<SessionConfig>({
  ...settingsStore.lastSetup,
  name: buildDefaultName(settingsStore.lastSetup, findMatchingPreset(settingsStore.lastSetup)),
})
const distanceInput = ref(String(form.distanceM))
const nameTouched = ref(false)
const starting = ref(false)
const showActiveConfirm = ref(false)
const formReady = ref(false)

onLoad(async (options) => {
  settingsStore.load()
  await sessionStore.ensureReady()
  const repeatId = options?.repeat ? decodeURIComponent(String(options.repeat)) : ''
  initForm(repeatId)
})

onShow(() => {
  settingsStore.load()
})

function initForm(repeatId: string) {
  const target = repeatId ? sessionStore.sessionById(repeatId) : undefined
  const setup: TrainingSetup = target
    ? {
        bowType: target.config.bowType,
        distanceM: target.config.distanceM,
        faceId: target.config.faceId,
        arrowsPerEnd: target.config.arrowsPerEnd,
        endsCount: target.config.endsCount,
      }
    : { ...settingsStore.lastSetup }

  form.bowType = setup.bowType
  form.distanceM = setup.distanceM
  form.faceId = setup.faceId
  form.arrowsPerEnd = setup.arrowsPerEnd
  form.endsCount = setup.endsCount
  distanceInput.value = String(setup.distanceM)

  if (target) {
    form.name = target.config.name
    nameTouched.value = true
  } else {
    nameTouched.value = false
    form.name = buildDefaultName(setup, findMatchingPreset(setup))
  }
  formReady.value = true
}

const matchedPreset = computed(() => findMatchingPreset(form))
const currentFace = computed(() => getFace(form.faceId))
const faceHint = computed(() => {
  const face = currentFace.value
  const scores = face.allowedScores
  return `${face.note}；可记 ${scores[0]}–${scores[scores.length - 1]} 环${face.hasX ? '、X' : ''} 与 M 脱靶`
})

const distanceError = computed(() => {
  if (
    !Number.isInteger(form.distanceM) ||
    form.distanceM < limits.distanceMin ||
    form.distanceM > limits.distanceMax
  ) {
    return `请输入 ${limits.distanceMin}–${limits.distanceMax} 之间的整数距离（米）`
  }
  return ''
})

const faceRecommendation = computed(() => getFaceRecommendation(form.distanceM))
const recommendedFaceIds = computed<FaceId[]>(() =>
  distanceError.value ? [] : faceRecommendation.value.faceIds,
)
const recommendedFaceText = computed(() =>
  faceRecommendation.value.faceIds.map((id) => getFace(id).shortName).join('、'),
)
const faceRecommendationHint = computed(() => {
  if (distanceError.value) return ''
  const label = faceRecommendation.value.label
  const names = recommendedFaceText.value
  if (form.faceId === faceRecommendation.value.primary) {
    return `${label}靶面：${names}，首个为首选。已自动选好，也可手动改选。`
  }
  if (faceRecommendation.value.faceIds.includes(form.faceId)) {
    return `${label}靶面：${names}，首个为首选。当前为推荐靶面，也可手动改选。`
  }
  return `当前靶面不在${label}靶面（${names}）中，可点带「推荐」标记的靶面，或切换距离重新推荐。`
})
const isFaceOffRecommendation = computed(
  () => !distanceError.value && !recommendedFaceIds.value.includes(form.faceId),
)

const canStart = computed(() => !distanceError.value && formReady.value && !starting.value)
const isCustomDistance = computed(
  () =>
    !distanceError.value &&
    form.distanceM > 0 &&
    !distanceOptions.includes(form.distanceM as (typeof distanceOptions)[number]),
)
const totalArrows = computed(() => form.arrowsPerEnd * form.endsCount)
const maxScore = computed(() => totalArrows.value * (currentFace.value.allowedScores[0] ?? 10))

const activeSession = computed(() => sessionStore.activeSession)
const activeStats = computed(() =>
  activeSession.value ? getSessionStats(activeSession.value) : null,
)
const activeConfirmMessage = computed(() =>
  activeSession.value
    ? `「${activeSession.value.config.name}」还在进行中，将按当前成绩结束并保留在记录里。`
    : '',
)

function syncAutoName() {
  if (nameTouched.value) return
  form.name = buildDefaultName(form, findMatchingPreset(form))
}

function applyPreset(preset: TrainingPreset) {
  form.bowType = preset.bowType
  form.distanceM = preset.distanceM
  form.faceId = preset.faceId
  form.arrowsPerEnd = preset.arrowsPerEnd
  form.endsCount = preset.endsCount
  distanceInput.value = String(preset.distanceM)
  nameTouched.value = false
  form.name = preset.name
  triggerHaptic(settingsStore.haptics, 6)
}

function selectBow(bowType: BowType) {
  if (form.bowType === bowType) return
  form.bowType = bowType
  syncAutoName()
  triggerHaptic(settingsStore.haptics, 6)
}

function selectFace(faceId: FaceId) {
  if (form.faceId === faceId) return
  form.faceId = faceId
  syncAutoName()
  triggerHaptic(settingsStore.haptics, 6)
}

/** 距离变化时自动选中该距离的首选靶面（手动改选后仍可保持，直到下次切换距离）。 */
function followDistanceRecommendation() {
  if (distanceError.value) return
  const recommended = faceRecommendation.value.primary
  if (form.faceId !== recommended) form.faceId = recommended
}

function selectDistance(distanceM: number) {
  form.distanceM = distanceM
  distanceInput.value = String(distanceM)
  followDistanceRecommendation()
  syncAutoName()
  triggerHaptic(settingsStore.haptics, 6)
}

function onDistanceInput(event: Event) {
  const detail = (event as unknown as { detail?: { value?: string } }).detail
  const raw =
    typeof detail?.value === 'string'
      ? detail.value
      : ((event.target as HTMLInputElement | null)?.value ?? '')
  const digits = String(raw)
    .replace(/[^\d]/g, '')
    .slice(0, 3)
  distanceInput.value = digits
  form.distanceM = digits ? Number(digits) : 0
  if (!distanceError.value) {
    followDistanceRecommendation()
    syncAutoName()
  }
}

function onNameInput() {
  nameTouched.value = true
}

function setArrows(value: number) {
  const next = Math.min(limits.arrowsPerEndMax, Math.max(limits.arrowsPerEndMin, Math.round(value)))
  if (next === form.arrowsPerEnd) return
  form.arrowsPerEnd = next
  syncAutoName()
  triggerHaptic(settingsStore.haptics, 6)
}

function changeArrows(delta: number) {
  setArrows(form.arrowsPerEnd + delta)
}

function changeEnds(delta: number) {
  const next = Math.min(limits.endsMax, Math.max(limits.endsMin, form.endsCount + delta))
  if (next === form.endsCount) return
  form.endsCount = next
  syncAutoName()
  triggerHaptic(settingsStore.haptics, 6)
}

function handleBack() {
  navigateBack('/pages/index/index')
}

function goActive() {
  if (!activeSession.value) return
  replaceWithScoring(activeSession.value.id)
}

async function handleStart() {
  if (starting.value) return
  if (distanceError.value) {
    uni.showToast({ title: distanceError.value, icon: 'none', duration: 2200 })
    return
  }
  await sessionStore.ensureReady()
  if (activeSession.value) {
    showActiveConfirm.value = true
    return
  }
  await doStart()
}

async function doStart() {
  if (starting.value || !canStart.value) return
  starting.value = true
  const setup: TrainingSetup = {
    bowType: form.bowType,
    distanceM: form.distanceM,
    faceId: form.faceId,
    arrowsPerEnd: form.arrowsPerEnd,
    endsCount: form.endsCount,
  }
  const config = buildSessionConfig(
    setup,
    nameTouched.value ? form.name : buildDefaultName(setup, matchedPreset.value),
  )
  try {
    const created = await sessionStore.startSession(config)
    if (!created) {
      uni.showToast({ title: '创建失败，本地存储暂不可用', icon: 'none', duration: 2400 })
      return
    }
    settingsStore.setLastSetup(setup)
    showActiveConfirm.value = false
    replaceWithScoring(created.id)
  } finally {
    starting.value = false
  }
}
</script>

<template>
  <view class="page new-page" :class="themeClass">
    <AppTopBar title="新建训练" @back="handleBack" />

    <view class="page-shell new-shell">
      <view v-if="activeSession" class="active-banner rise-in" @tap="goActive">
        <view class="active-banner-dot"></view>
        <view class="active-banner-main">
          <text class="active-banner-title">进行中 · {{ activeSession.config.name }}</text>
          <text class="active-banner-sub">
            已记 {{ activeStats?.recordedArrows }} / {{ activeStats?.plannedArrows }} 箭，点此继续
          </text>
        </view>
        <text class="active-banner-arrow">→</text>
      </view>

      <view class="section-head preset-head">
        <text class="section-title">选择模板</text>
        <text class="section-sub">选中后仍可微调</text>
      </view>

      <view class="preset-row">
        <view
          v-for="preset in presets"
          :key="preset.id"
          class="preset-card"
          :class="{ 'is-active': matchedPreset?.id === preset.id }"
          @tap="applyPreset(preset)"
        >
          <view class="preset-card-top">
            <text class="preset-bow">{{ preset.bowLabel }}</text>
            <view v-if="matchedPreset?.id === preset.id" class="preset-check">
              <view class="preset-check-inner"></view>
            </view>
          </view>
          <text class="preset-name">{{ preset.shortName }}</text>
          <text class="preset-desc">{{ preset.description }}</text>
          <text class="preset-note">{{ preset.note }}</text>
        </view>
      </view>

      <view class="form-card card rise-in rise-in-1">
        <view class="form-status-row">
          <text class="form-status-label">当前配置</text>
          <text class="form-status-value">{{ matchedPreset ? matchedPreset.name : '自定义组合' }}</text>
        </view>
        <view class="form-divider"></view>

        <view class="field">
          <text class="field-label">训练名称</text>
          <input
            v-model="form.name"
            class="text-input"
            :maxlength="40"
            placeholder="给这次训练起个名字"
            placeholder-class="input-placeholder"
            confirm-type="done"
            @input="onNameInput"
          />
        </view>

        <view class="field">
          <text class="field-label">弓种</text>
          <view class="chip-row">
            <view
              v-for="bow in bowTypes"
              :key="bow.id"
              class="chip"
              :class="{ 'is-active': form.bowType === bow.id }"
              @tap="selectBow(bow.id)"
            >
              {{ bow.name }}
            </view>
          </view>
        </view>

        <view class="field">
          <view class="field-label-row">
            <text class="field-label">距离</text>
            <text class="field-label-aside">支持 1–150m 自定义</text>
          </view>
          <view class="distance-row">
            <view class="distance-chips">
              <view
                v-for="distance in distanceOptions"
                :key="distance"
                class="chip"
                :class="{ 'is-active': form.distanceM === distance }"
                @tap="selectDistance(distance)"
              >
                {{ distance }}m
              </view>
            </view>
            <view
              class="distance-custom"
              :class="{ 'is-active': isCustomDistance, 'is-error': !!distanceError }"
            >
              <input
                class="distance-input num"
                type="number"
                :value="distanceInput"
                :maxlength="3"
                placeholder="自定义"
                placeholder-class="input-placeholder"
                @input="onDistanceInput"
              />
              <text class="distance-unit">m</text>
            </view>
          </view>
          <text v-if="distanceError" class="field-error">{{ distanceError }}</text>
        </view>

        <view class="field">
          <view class="field-label-row">
            <text class="field-label">靶面</text>
            <text class="field-label-aside">跟随距离推荐 · 可手动改选</text>
          </view>
          <view class="chip-row">
            <view
              v-for="face in faceList"
              :key="face.id"
              class="chip face-chip"
              :class="{ 'is-active': form.faceId === face.id }"
              @tap="selectFace(face.id)"
            >
              <text>{{ face.shortName }}</text>
              <text v-if="recommendedFaceIds.includes(face.id)" class="face-chip-badge">
                {{ face.id === faceRecommendation.primary ? '首选' : '推荐' }}
              </text>
            </view>
          </view>
          <view
            v-if="faceRecommendationHint"
            class="face-reco"
            :class="{ 'is-off': isFaceOffRecommendation }"
          >
            <text class="face-reco-dot"></text>
            <text class="face-reco-text">{{ faceRecommendationHint }}</text>
          </view>
          <text class="field-hint">{{ faceHint }}</text>
        </view>

        <view class="field">
          <view class="stepper-grid">
            <view class="stepper-box">
              <text class="field-label">每组箭数</text>
              <view class="stepper">
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.arrowsPerEnd <= limits.arrowsPerEndMin }"
                  @tap="changeArrows(-1)"
                >
                  −
                </view>
                <text class="stepper-value num">{{ form.arrowsPerEnd }}</text>
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.arrowsPerEnd >= limits.arrowsPerEndMax }"
                  @tap="changeArrows(1)"
                >
                  +
                </view>
              </view>
            </view>
            <view class="stepper-box">
              <text class="field-label">组数</text>
              <view class="stepper">
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.endsCount <= limits.endsMin }"
                  @tap="changeEnds(-1)"
                >
                  −
                </view>
                <text class="stepper-value num">{{ form.endsCount }}</text>
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.endsCount >= limits.endsMax }"
                  @tap="changeEnds(1)"
                >
                  +
                </view>
              </view>
            </view>
          </view>
          <view class="quick-row">
            <text class="quick-label">快捷选择每组</text>
            <view
              v-for="option in ARROWS_PER_END_OPTIONS"
              :key="option"
              class="quick-chip"
              :class="{ 'is-active': form.arrowsPerEnd === option }"
              @tap="setArrows(option)"
            >
              {{ option }} 箭
            </view>
          </view>
          <text class="field-hint">每组可设 1–12 箭，组数可设 1–30 组。</text>
        </view>
      </view>

      <view class="plan-card rise-in rise-in-2">
        <view class="plan-item">
          <text class="plan-label">本次计划</text>
          <text class="plan-value">{{ form.endsCount }} 组 × {{ form.arrowsPerEnd }} 箭</text>
        </view>
        <view class="plan-divider"></view>
        <view class="plan-item">
          <text class="plan-label">总箭数</text>
          <text class="plan-value num">{{ totalArrows }} 箭</text>
        </view>
        <view class="plan-divider"></view>
        <view class="plan-item">
          <text class="plan-label">满分</text>
          <text class="plan-value num">{{ maxScore }} 环</text>
        </view>
      </view>
    </view>

    <view class="dock">
      <view class="dock-inner">
        <button class="btn btn-primary" :disabled="starting" @tap="handleStart">
          <text>{{ starting ? '正在准备…' : '开始训练' }}</text>
          <text v-if="!starting" class="arrow-right">→</text>
        </button>
      </view>
    </view>

    <AppDialog
      :visible="showActiveConfirm"
      title="开始新训练？"
      :message="activeConfirmMessage"
      cancel-text="先不开始"
      confirm-text="结束旧训练并开始"
      @cancel="showActiveConfirm = false"
      @confirm="doStart"
    />
  </view>
</template>

<style scoped>
.new-shell {
  padding-top: 16px;
  padding-bottom: calc(112px + env(safe-area-inset-bottom));
}

.active-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 20px;
  padding: 12px 14px;
  border-radius: 18px;
  background-color: var(--gold-soft);
  cursor: pointer;
}

.active-banner-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--gold-deep);
}

.active-banner-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.active-banner-title {
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.active-banner-sub {
  margin-top: 3px;
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.4;
}

.active-banner-arrow {
  flex: 0 0 auto;
  color: var(--gold-deep);
  font-size: 18px;
  font-weight: 600;
}

.preset-head {
  margin-bottom: 10px;
}

.preset-row {
  display: flex;
  gap: 10px;
  margin: 0 -18px;
  padding: 2px 18px 10px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.preset-row::-webkit-scrollbar {
  display: none;
}

.preset-card {
  flex: 0 0 168px;
  display: flex;
  flex-direction: column;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background-color: var(--surface);
  box-shadow: var(--shadow-soft);
  box-sizing: border-box;
  cursor: pointer;
  transition: transform 0.14s ease, background-color 0.18s ease, border-color 0.18s ease;
}

.preset-card:active {
  transform: scale(0.98);
}

.preset-card.is-active {
  border-color: var(--brand);
  background-color: var(--brand);
  box-shadow: 0 12px 26px rgba(23, 63, 53, 0.2);
}

.theme-dark .preset-card.is-active,
.theme-contrast .preset-card.is-active {
  box-shadow: none;
}

.preset-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 20px;
}

.preset-bow {
  color: var(--muted);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.04em;
}

.preset-card.is-active .preset-bow {
  color: var(--on-brand-muted);
}

.preset-check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background-color: var(--gold);
}

.preset-check-inner {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: #17231e;
}

.preset-name {
  margin-top: 10px;
  color: var(--ink);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.preset-card.is-active .preset-name {
  color: var(--on-brand);
}

.preset-desc {
  margin-top: 5px;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.5;
}

.preset-card.is-active .preset-desc {
  color: var(--on-brand-soft);
}

.preset-note {
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
}

.preset-card.is-active .preset-note {
  color: var(--on-brand-faint);
}

.form-card {
  margin-top: 8px;
  padding: 14px 16px 4px;
}

.form-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
}

.form-status-label {
  color: var(--muted);
  font-size: 12px;
}

.form-status-value {
  color: var(--brand);
  font-size: 13px;
  font-weight: 650;
}

.form-divider {
  height: 1px;
  margin: 0 -16px;
  background-color: var(--line);
}

.field {
  padding: 15px 0 13px;
}

.field + .field {
  border-top: 1px solid var(--line);
}

.field-label {
  display: block;
  margin-bottom: 10px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.field-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.field-label-row .field-label {
  margin-bottom: 0;
}

.field-label-aside {
  color: var(--muted);
  font-size: 11px;
}

.field-hint {
  display: block;
  margin-top: 9px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.55;
}

.field-error {
  display: block;
  margin-top: 8px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.face-chip {
  gap: 5px;
}

.face-chip-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 16px;
  padding: 0 5px;
  border-radius: 999px;
  background-color: var(--gold-soft);
  color: var(--gold-deep);
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}

.face-chip.is-active .face-chip-badge {
  background-color: rgba(0, 0, 0, 0.16);
  color: inherit;
}

.face-reco {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background-color: var(--brand-soft);
}

.face-reco-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  margin-top: 5px;
  border-radius: 50%;
  background-color: var(--brand);
}

.face-reco-text {
  flex: 1;
  min-width: 0;
  color: var(--brand);
  font-size: 11px;
  line-height: 1.55;
}

.face-reco.is-off {
  background-color: var(--gold-soft);
}

.face-reco.is-off .face-reco-dot {
  background-color: var(--gold-deep);
}

.face-reco.is-off .face-reco-text {
  color: var(--gold-deep);
}

.distance-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.distance-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.distance-chips .chip {
  min-height: 38px;
  padding: 0 12px;
  border-radius: 12px;
  font-size: 13px;
}

.distance-custom {
  flex: 1 1 110px;
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 144px;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background-color: var(--input-bg);
  box-sizing: border-box;
}

.distance-custom.is-active {
  border-color: var(--brand);
  background-color: var(--brand-soft);
}

.distance-custom.is-error {
  border-color: var(--danger);
}

.distance-input {
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 36px;
  border: none;
  outline: none;
  background-color: transparent;
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  text-align: right;
}

.distance-unit {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: 11px;
}

.stepper-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.stepper-box {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.stepper {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 46px;
  padding: 0 5px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--input-bg);
  box-sizing: border-box;
}

.stepper-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background-color: var(--surface-2);
  color: var(--ink);
  font-size: 20px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  user-select: none;
}

.stepper-btn:active {
  transform: scale(0.93);
}

.stepper-btn.is-disabled {
  opacity: 0.3;
  pointer-events: none;
}

.stepper-value {
  color: var(--ink);
  font-size: 21px;
  font-weight: 700;
}

.quick-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.quick-label {
  margin-right: 2px;
  color: var(--muted);
  font-size: 12px;
}

.quick-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  background-color: var(--surface-2);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.quick-chip.is-active {
  border-color: var(--brand);
  background-color: var(--brand-soft);
  color: var(--brand);
}

.plan-card {
  display: flex;
  align-items: center;
  margin-top: 14px;
  padding: 14px 8px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background-color: var(--surface);
  box-shadow: var(--shadow-card);
}

.plan-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
  text-align: center;
}

.plan-label {
  color: var(--muted);
  font-size: 11px;
}

.plan-value {
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  white-space: nowrap;
}

.plan-divider {
  width: 1px;
  height: 28px;
  background-color: var(--line);
}
</style>
