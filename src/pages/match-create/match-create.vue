<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import AppTopBar from '@/components/AppTopBar.vue'
import {
  BOW_TYPES,
  CONFIG_LIMITS,
  DISTANCE_OPTIONS,
  FACE_LIST,
  PRESETS,
  buildSessionConfig,
  findMatchingPreset,
  getBowName,
  getFace,
  getFaceRecommendation,
  setupFromPreset,
  type TrainingPreset,
} from '@/core/catalog'
import {
  LEADERBOARD_MODES,
  MATCH_LIMITS,
  PHOTO_POLICIES,
  formatMatchDateTime,
  normalizeMatchCreateInput,
  type LeaderboardMode,
  type PhotoPolicy,
} from '@/core/match'
import { validateConfig } from '@/core/scoring'
import type { BowType, FaceId, TrainingSetup } from '@/core/types'
import { createMatch, toOnlineApiError } from '@/services/onlineApi'
import { triggerHaptic } from '@/services/feedback'
import { useOnlineStore } from '@/stores/online'
import { useSettingsStore } from '@/stores/settings'
import { navigateBack } from '@/utils/navigation'

type StartMode = 'now' | 'custom'
type DurationId = '1h' | '6h' | '1d' | '3d' | '7d' | 'custom'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const DURATION_OPTIONS: { id: DurationId; label: string; ms: number }[] = [
  { id: '1h', label: '1 小时', ms: HOUR_MS },
  { id: '6h', label: '6 小时', ms: 6 * HOUR_MS },
  { id: '1d', label: '1 天', ms: DAY_MS },
  { id: '3d', label: '3 天', ms: 3 * DAY_MS },
  { id: '7d', label: '7 天', ms: 7 * DAY_MS },
  { id: 'custom', label: '自定义', ms: 0 },
]

const settingsStore = useSettingsStore()
const onlineStore = useOnlineStore()
const themeClass = computed(() => settingsStore.themeClass)

const limits = CONFIG_LIMITS
const matchLimits = MATCH_LIMITS
const bowTypes = BOW_TYPES
const faceList = FACE_LIST
const distanceOptions = DISTANCE_OPTIONS
const presets = PRESETS
const leaderboardModes = LEADERBOARD_MODES
const photoPolicies = PHOTO_POLICIES
const limitQuick = [10, 20, 50, 100]

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function dateValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function timeValue(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function parseLocal(dateText: string, timeText: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeText)
  if (!dateMatch || !timeMatch) return null
  const date = new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
    0,
  )
  return Number.isNaN(date.getTime()) ? null : date
}

const form = reactive({
  title: '',
  hostName: '',
  description: '',
  bowType: 'recurve' as BowType,
  distanceM: 70,
  faceId: 'wa122' as FaceId,
  arrowsPerEnd: 6,
  endsCount: 12,
  startMode: 'now' as StartMode,
  startDate: '',
  startTime: '',
  durationMode: '1d' as DurationId,
  endDate: '',
  endTime: '',
  limitInput: '20',
  leaderboardMode: 'immediate' as LeaderboardMode,
  photoPolicy: 'none' as PhotoPolicy,
})

const distanceInput = ref(String(form.distanceM))
const displayNow = ref(Date.now())
const submitting = ref(false)
const formError = ref('')
let tickTimer: ReturnType<typeof setInterval> | null = null

onLoad(() => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  const base = new Date()
  const defaultEnd = new Date(base.getTime() + DAY_MS)
  form.startDate = dateValue(base)
  form.startTime = timeValue(base)
  form.endDate = dateValue(defaultEnd)
  form.endTime = timeValue(defaultEnd)
  form.hostName = onlineStore.lastHostName || ''
  const setup: TrainingSetup = { ...settingsStore.lastSetup }
  applySetup(setup)
  displayNow.value = Date.now()
  tickTimer = setInterval(() => {
    displayNow.value = Date.now()
  }, 30000)
})

onShow(() => {
  settingsStore.load()
  displayNow.value = Date.now()
})

onUnload(() => {
  if (tickTimer) clearInterval(tickTimer)
  tickTimer = null
})

function applySetup(setup: TrainingSetup) {
  form.bowType = setup.bowType
  form.distanceM = setup.distanceM
  form.faceId = setup.faceId
  form.arrowsPerEnd = setup.arrowsPerEnd
  form.endsCount = setup.endsCount
  distanceInput.value = String(setup.distanceM)
}

const matchedPreset = computed(() => findMatchingPreset(form))
const currentFace = computed(() => getFace(form.faceId))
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
const faceRecoText = computed(() => {
  if (distanceError.value) return ''
  const names = faceRecommendation.value.faceIds.map((id) => getFace(id).shortName).join('、')
  return `${faceRecommendation.value.label}：${names}，首个为首选。`
})
const totalArrows = computed(() => form.arrowsPerEnd * form.endsCount)
const maxScore = computed(() => totalArrows.value * (currentFace.value.allowedScores[0] ?? 10))
const configError = computed(() => {
  if (distanceError.value) return distanceError.value
  const errors = validateConfig(buildSessionConfig(configSetup(), form.title || '比赛'))
  return errors[0] ?? ''
})

function configSetup(): TrainingSetup {
  return {
    bowType: form.bowType,
    distanceM: form.distanceM,
    faceId: form.faceId,
    arrowsPerEnd: form.arrowsPerEnd,
    endsCount: form.endsCount,
  }
}

function applyPreset(preset: TrainingPreset) {
  applySetup(setupFromPreset(preset))
  triggerHaptic(settingsStore.haptics, 6)
}

function selectBow(bowType: BowType) {
  if (form.bowType === bowType) return
  form.bowType = bowType
  triggerHaptic(settingsStore.haptics, 6)
}

function selectFace(faceId: FaceId) {
  if (form.faceId === faceId) return
  form.faceId = faceId
  triggerHaptic(settingsStore.haptics, 6)
}

function followDistanceRecommendation() {
  if (distanceError.value) return
  const primary = faceRecommendation.value.faceIds[0]
  if (primary && form.faceId !== primary) form.faceId = primary
}

function selectDistance(distanceM: number) {
  form.distanceM = distanceM
  distanceInput.value = String(distanceM)
  followDistanceRecommendation()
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
  if (!distanceError.value) followDistanceRecommendation()
}

function setArrows(value: number) {
  const next = Math.min(limits.arrowsPerEndMax, Math.max(limits.arrowsPerEndMin, Math.round(value)))
  form.arrowsPerEnd = next
  triggerHaptic(settingsStore.haptics, 6)
}

function changeEnds(delta: number) {
  form.endsCount = Math.min(limits.endsMax, Math.max(limits.endsMin, form.endsCount + delta))
  triggerHaptic(settingsStore.haptics, 6)
}

function onStartDate(event: { detail?: { value?: string } }) {
  form.startDate = String(event?.detail?.value ?? form.startDate)
}

function onStartTime(event: { detail?: { value?: string } }) {
  form.startTime = String(event?.detail?.value ?? form.startTime)
}

function onEndDate(event: { detail?: { value?: string } }) {
  form.endDate = String(event?.detail?.value ?? form.endDate)
}

function onEndTime(event: { detail?: { value?: string } }) {
  form.endTime = String(event?.detail?.value ?? form.endTime)
}

function computeTimes(now: Date): { start: Date | null; end: Date | null } {
  const start = form.startMode === 'now' ? now : parseLocal(form.startDate, form.startTime)
  let end: Date | null = null
  if (form.durationMode === 'custom') {
    end = parseLocal(form.endDate, form.endTime)
  } else {
    const option = DURATION_OPTIONS.find((item) => item.id === form.durationMode)
    end = start && option ? new Date(start.getTime() + option.ms) : null
  }
  return { start, end }
}

const windowPreview = computed(() => {
  const { start, end } = computeTimes(new Date(displayNow.value))
  if (!start || !end) return { startText: '—', endText: '—', invalid: true, durationText: '' }
  const ms = end.getTime() - start.getTime()
  let durationText = ''
  if (ms > 0) {
    if (ms % DAY_MS === 0) durationText = `${ms / DAY_MS} 天`
    else if (ms % HOUR_MS === 0) durationText = `${ms / HOUR_MS} 小时`
    else durationText = `${Math.max(1, Math.round(ms / 60000))} 分钟`
  }
  return {
    startText: formatMatchDateTime(start.toISOString()),
    endText: formatMatchDateTime(end.toISOString()),
    invalid: ms <= 0,
    durationText,
  }
})

function onLimitInput(event: Event) {
  const detail = (event as unknown as { detail?: { value?: string } }).detail
  const raw =
    typeof detail?.value === 'string'
      ? detail.value
      : ((event.target as HTMLInputElement | null)?.value ?? '')
  form.limitInput = String(raw)
    .replace(/[^\d]/g, '')
    .slice(0, 3)
}

function setLimit(value: number) {
  form.limitInput = String(value)
}

const selectedLeaderboardDesc = computed(
  () => leaderboardModes.find((item) => item.id === form.leaderboardMode)?.desc ?? '',
)
const selectedPhotoDesc = computed(
  () => photoPolicies.find((item) => item.id === form.photoPolicy)?.desc ?? '',
)

async function handleSubmit() {
  if (submitting.value) return
  formError.value = ''
  const now = new Date()
  const { start, end } = computeTimes(now)
  const rawInput = {
    title: form.title,
    hostName: form.hostName,
    description: form.description,
    config: configSetup(),
    startsAt: start ? start.toISOString() : '',
    closesAt: end ? end.toISOString() : '',
    participantLimit: form.limitInput ? Number(form.limitInput) : 0,
    leaderboardMode: form.leaderboardMode,
    photoPolicy: form.photoPolicy,
  }
  const normalized = normalizeMatchCreateInput(rawInput, now)
  if (!normalized.ok) {
    formError.value = normalized.error
    uni.showToast({ title: normalized.error, icon: 'none', duration: 2400 })
    return
  }
  submitting.value = true
  try {
    const response = await createMatch(normalized.value)
    onlineStore.load()
    onlineStore.saveHost(response.match.code, response.hostToken, response.match)
    onlineStore.setLastHostName(normalized.value.hostName)
    uni.redirectTo({
      url: `/pages/match/match?code=${encodeURIComponent(response.match.code)}&created=1`,
    })
  } catch (error) {
    const apiError = toOnlineApiError(error)
    formError.value = apiError.message
    uni.showToast({ title: apiError.message, icon: 'none', duration: 2600 })
  } finally {
    submitting.value = false
  }
}

function handleBack() {
  navigateBack('/pages/online/online')
}
</script>

<template>
  <view class="page match-create-page" :class="themeClass">
    <AppTopBar title="创建比赛" @back="handleBack" />

    <view class="page-shell create-shell">
      <view class="create-lead">
        <text class="create-lead-title serif">开一场异步线上赛</text>
        <text class="create-lead-desc">
          创建后生成 6 位赛事码与链接；比赛配置开赛前锁定，成绩由服务器重算排名。
        </text>
      </view>

      <view class="section-head create-section-head">
        <text class="section-title">比赛信息</text>
        <text class="section-sub">所有人可见</text>
      </view>
      <view class="form-card card">
        <view class="field field-title">
          <view class="field-label-row">
            <text class="field-label">比赛名称</text>
            <text class="field-label-aside">2–{{ matchLimits.titleMax }} 个字</text>
          </view>
          <input
            v-model="form.title"
            class="text-input"
            :maxlength="matchLimits.titleMax"
            placeholder="例：周末 18m 室内挑战赛"
            placeholder-class="input-placeholder"
          />
        </view>
        <view class="field field-host">
          <view class="field-label-row">
            <text class="field-label">主办方显示名</text>
            <text class="field-label-aside">1–{{ matchLimits.hostNameMax }} 个字</text>
          </view>
          <input
            v-model="form.hostName"
            class="text-input"
            :maxlength="matchLimits.hostNameMax"
            placeholder="例：城南箭馆 / 老王"
            placeholder-class="input-placeholder"
          />
        </view>
        <view class="field field-desc">
          <view class="field-label-row">
            <text class="field-label">比赛简介</text>
            <text class="field-label-aside">选填，最多 {{ matchLimits.descriptionMax }} 字</text>
          </view>
          <textarea
            v-model="form.description"
            class="text-area"
            :maxlength="matchLimits.descriptionMax"
            placeholder="规则说明、靶纸要求、领奖方式等"
            placeholder-class="input-placeholder"
            auto-height
          />
        </view>
      </view>

      <view class="section-head create-section-head">
        <text class="section-title">比赛项目</text>
        <text class="section-sub">同一场只有一个项目组别</text>
      </view>
      <view class="preset-row">
        <view
          v-for="preset in presets"
          :key="preset.id"
          class="preset-pill"
          :class="{ 'is-active': matchedPreset?.id === preset.id }"
          @tap="applyPreset(preset)"
        >
          <text class="preset-pill-name">{{ preset.shortName }}</text>
          <text class="preset-pill-desc">{{ preset.description }}</text>
        </view>
      </view>
      <view class="form-card card">
        <view class="form-status-row">
          <text class="form-status-label">当前项目</text>
          <text class="form-status-value">
            {{ matchedPreset ? matchedPreset.name : '自定义组合' }}
          </text>
        </view>
        <view class="form-divider"></view>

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
            <view class="distance-custom" :class="{ 'is-error': !!distanceError }">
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
          <view v-if="faceRecoText" class="face-reco">
            <text class="face-reco-dot"></text>
            <text class="face-reco-text">{{ faceRecoText }}</text>
          </view>
          <text class="field-hint">{{ currentFace.note }}；满分按 10 环计，X 单独计入 X 数。</text>
        </view>

        <view class="field">
          <view class="stepper-grid">
            <view class="stepper-box">
              <text class="field-label">每组箭数</text>
              <view class="stepper">
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.arrowsPerEnd <= limits.arrowsPerEndMin }"
                  @tap="setArrows(form.arrowsPerEnd - 1)"
                >
                  −
                </view>
                <text class="stepper-value num">{{ form.arrowsPerEnd }}</text>
                <view
                  class="stepper-btn"
                  :class="{ 'is-disabled': form.arrowsPerEnd >= limits.arrowsPerEndMax }"
                  @tap="setArrows(form.arrowsPerEnd + 1)"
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
            <text class="quick-label">快捷每组</text>
            <view
              v-for="option in [3, 6]"
              :key="option"
              class="quick-chip"
              :class="{ 'is-active': form.arrowsPerEnd === option }"
              @tap="setArrows(option)"
            >
              {{ option }} 箭
            </view>
            <text class="quick-summary">
              共 {{ totalArrows }} 箭 · 满分 {{ maxScore }} 环
            </text>
          </view>
          <text v-if="configError && !distanceError" class="field-error">{{ configError }}</text>
        </view>
      </view>

      <view class="section-head create-section-head">
        <text class="section-title">时间窗口</text>
        <text class="section-sub">以服务器时间为准</text>
      </view>
      <view class="form-card card">
        <view class="field">
          <text class="field-label">开始时间</text>
          <view class="chip-row">
            <view
              class="chip"
              :class="{ 'is-active': form.startMode === 'now' }"
              @tap="form.startMode = 'now'"
            >
              立即开始
            </view>
            <view
              class="chip"
              :class="{ 'is-active': form.startMode === 'custom' }"
              @tap="form.startMode = 'custom'"
            >
              自定义时间
            </view>
          </view>
          <view v-if="form.startMode === 'custom'" class="picker-row">
            <picker mode="date" :value="form.startDate" @change="onStartDate">
              <view class="picker-chip">{{ form.startDate || '选择日期' }}</view>
            </picker>
            <picker mode="time" :value="form.startTime" @change="onStartTime">
              <view class="picker-chip">{{ form.startTime || '选择时间' }}</view>
            </picker>
          </view>
        </view>

        <view class="field">
          <text class="field-label">持续时间（决定截止时间）</text>
          <view class="chip-row">
            <view
              v-for="option in DURATION_OPTIONS"
              :key="option.id"
              class="chip duration-chip"
              :class="{ 'is-active': form.durationMode === option.id }"
              @tap="form.durationMode = option.id"
            >
              {{ option.label }}
            </view>
          </view>
          <view v-if="form.durationMode === 'custom'" class="picker-row">
            <picker mode="date" :value="form.endDate" @change="onEndDate">
              <view class="picker-chip">{{ form.endDate || '截止日期' }}</view>
            </picker>
            <picker mode="time" :value="form.endTime" @change="onEndTime">
              <view class="picker-chip">{{ form.endTime || '截止时间' }}</view>
            </picker>
          </view>
          <view class="window-summary" :class="{ 'is-invalid': windowPreview.invalid }">
            <text class="window-summary-label">比赛窗口</text>
            <text class="window-summary-value">
              {{ windowPreview.startText }} — {{ windowPreview.endText }}
            </text>
            <text v-if="!windowPreview.invalid" class="window-summary-duration">
              共 {{ windowPreview.durationText }} · 截止后含 {{ 15 }} 分钟补交宽限
            </text>
            <text v-else class="window-summary-duration">截止时间必须晚于开始时间</text>
          </view>
        </view>
      </view>

      <view class="section-head create-section-head">
        <text class="section-title">规则设置</text>
        <text class="section-sub">创建后不可修改</text>
      </view>
      <view class="form-card card">
        <view class="field">
          <view class="field-label-row">
            <text class="field-label">人数上限</text>
            <text class="field-label-aside">
              {{ matchLimits.participantLimitMin }}–{{ matchLimits.participantLimitMax }} 人
            </text>
          </view>
          <view class="limit-row">
            <input
              class="text-input limit-input num"
              type="number"
              :value="form.limitInput"
              :maxlength="3"
              placeholder="人数"
              placeholder-class="input-placeholder"
              @input="onLimitInput"
            />
            <view class="limit-quick">
              <view
                v-for="value in limitQuick"
                :key="value"
                class="quick-chip"
                :class="{ 'is-active': form.limitInput === String(value) }"
                @tap="setLimit(value)"
              >
                {{ value }}
              </view>
            </view>
          </view>
        </view>

        <view class="field">
          <text class="field-label">榜单公布方式</text>
          <view class="chip-row">
            <view
              v-for="mode in leaderboardModes"
              :key="mode.id"
              class="chip leaderboard-chip"
              :class="{ 'is-active': form.leaderboardMode === mode.id }"
              @tap="form.leaderboardMode = mode.id"
            >
              {{ mode.name }}
            </view>
          </view>
          <text class="field-hint">{{ selectedLeaderboardDesc }}。主办方始终可以提前查看未公开的榜单。</text>
        </view>

        <view class="field">
          <text class="field-label">靶纸照片要求</text>
          <view class="chip-row">
            <view
              v-for="policy in photoPolicies"
              :key="policy.id"
              class="chip photo-chip"
              :class="{ 'is-active': form.photoPolicy === policy.id }"
              @tap="form.photoPolicy = policy.id"
            >
              {{ policy.name }}
            </view>
          </view>
          <text class="field-hint">{{ selectedPhotoDesc }}。照片仅用于主办方人工复核，单张不超过 2MB。</text>
        </view>
      </view>

      <view class="summary-card card">
        <view class="summary-row">
          <text class="summary-label">项目</text>
          <text class="summary-value">
            {{ getBowName(form.bowType) }} · {{ form.distanceM }}m · {{ currentFace.name }} ·
            {{ form.endsCount }} 组 × {{ form.arrowsPerEnd }} 箭
          </text>
        </view>
        <view class="summary-row">
          <text class="summary-label">成绩计算</text>
          <text class="summary-value">全部组记满后提交，提交后锁定，每场一次有效成绩</text>
        </view>
        <view class="summary-row">
          <text class="summary-label">排名规则</text>
          <text class="summary-value">总环数 → X 数 → 10+ 数 → 9、8… 环数</text>
        </view>
      </view>

      <view v-if="formError" class="create-error">
        <text class="create-error-mark">!</text>
        <text class="create-error-text">{{ formError }}</text>
      </view>
    </view>

    <view class="dock">
      <view class="dock-inner">
        <button
          class="btn btn-primary create-submit-btn"
          :disabled="submitting"
          @tap="handleSubmit"
        >
          <text>{{ submitting ? '正在创建…' : '创建比赛并生成赛事码' }}</text>
          <text v-if="!submitting" class="arrow-right">→</text>
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.create-shell {
  padding-top: 12px;
  padding-bottom: calc(116px + env(safe-area-inset-bottom));
}

.create-lead {
  display: flex;
  flex-direction: column;
  padding: 2px 2px 4px;
}

.create-lead-title {
  color: var(--ink);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.3;
}

.create-lead-desc {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.create-section-head {
  margin-top: 22px;
  margin-bottom: 10px;
}

.preset-row {
  display: flex;
  gap: 8px;
  margin: 0 -18px 8px;
  padding: 2px 18px 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.preset-row::-webkit-scrollbar {
  display: none;
}

.preset-pill {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--surface);
  cursor: pointer;
}

.preset-pill.is-active {
  border-color: var(--brand);
  background-color: var(--brand);
}

.preset-pill-name {
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.preset-pill-desc {
  margin-top: 2px;
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.preset-pill.is-active .preset-pill-name {
  color: var(--on-brand);
}

.preset-pill.is-active .preset-pill-desc {
  color: var(--on-brand-muted);
}

.form-card {
  padding: 0 16px 2px;
}

.form-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 13px 0;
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
  padding: 14px 0 12px;
}

.field + .field {
  border-top: 1px solid var(--line);
}

.field-label {
  display: block;
  margin-bottom: 9px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.field-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 9px;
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
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.55;
}

.field-error {
  display: block;
  margin-top: 8px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.text-area {
  width: 100%;
  min-height: 76px;
  padding: 11px 13px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--input-bg);
  box-sizing: border-box;
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.6;
}

.text-area:focus-within {
  border-color: var(--brand);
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
  margin-top: 9px;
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
  flex: 1 1 104px;
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 136px;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background-color: var(--input-bg);
  box-sizing: border-box;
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
  gap: 7px;
  margin-top: 11px;
}

.quick-label {
  color: var(--muted);
  font-size: 11px;
}

.quick-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 11px;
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

.quick-summary {
  margin-left: auto;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.picker-row {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.picker-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 38px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background-color: var(--input-bg);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.window-summary {
  display: flex;
  flex-direction: column;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 13px;
  background-color: var(--surface-2);
}

.window-summary.is-invalid {
  background-color: var(--coral-soft);
}

.window-summary-label {
  color: var(--muted);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.06em;
}

.window-summary-value {
  margin-top: 3px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.45;
}

.window-summary-duration {
  margin-top: 3px;
  color: var(--muted);
  font-size: 11px;
}

.window-summary.is-invalid .window-summary-value,
.window-summary.is-invalid .window-summary-duration {
  color: var(--danger);
}

.limit-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.limit-input {
  flex: 0 0 96px;
  width: 96px;
  text-align: center;
  font-size: 17px;
  font-weight: 700;
}

.limit-quick {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.summary-card {
  margin-top: 20px;
  padding: 4px 16px;
}

.summary-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 11px 0;
}

.summary-row + .summary-row {
  border-top: 1px solid var(--line);
}

.summary-label {
  flex: 0 0 64px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.summary-value {
  flex: 1;
  min-width: 0;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.6;
}

.create-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 12px;
  line-height: 1.55;
}

.create-error-mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-top: 1px;
  border-radius: 50%;
  background-color: var(--danger);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
}

.create-error-text {
  flex: 1;
  min-width: 0;
}

.theme-contrast .form-card,
.theme-contrast .summary-card,
.theme-contrast .preset-pill {
  border: 2px solid #000000;
}

@media (max-width: 359px) {
  .quick-summary {
    margin-left: 0;
  }
}
</style>
