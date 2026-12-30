import type {
  BowType,
  FaceId,
  SessionConfig,
  TrainingSetup,
} from './types'

export interface BowDef {
  id: BowType
  name: string
  shortName: string
}

export const BOW_TYPES: BowDef[] = [
  { id: 'recurve', name: '反曲弓', shortName: '反曲' },
  { id: 'compound', name: '复合弓', shortName: '复合' },
  { id: 'barebow', name: '光弓', shortName: '光弓' },
  { id: 'traditional', name: '传统弓', shortName: '传统' },
  { id: 'meilie', name: '美猎', shortName: '美猎' },
]

export interface FaceDef {
  id: FaceId
  /** 完整名称，例如「122cm 全环靶」 */
  name: string
  /** 短名称，用于标签 */
  shortName: string
  /** 可击中的环值（不含脱靶 0），从高到低 */
  allowedScores: number[]
  hasX: boolean
  note: string
}

export const FACES: Record<FaceId, FaceDef> = {
  wa122: {
    id: 'wa122',
    name: '122cm 全环靶',
    shortName: '122cm 全环',
    allowedScores: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    hasX: true,
    note: '室外常见，10 环内设 X 环',
  },
  wa80: {
    id: 'wa80',
    name: '80cm 全环靶',
    shortName: '80cm 全环',
    allowedScores: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    hasX: true,
    note: '室外中远距离训练',
  },
  'wa80-6': {
    id: 'wa80-6',
    name: '80cm 半环靶',
    shortName: '80cm 半环',
    allowedScores: [10, 9, 8, 7, 6, 5],
    hasX: true,
    note: '80cm 半环靶纸（6 环），5 环以下不设环',
  },
  'wa60-6': {
    id: 'wa60-6',
    name: '60cm 半环靶',
    shortName: '60cm 半环',
    allowedScores: [10, 9, 8, 7, 6, 5],
    hasX: true,
    note: '60cm 半环靶纸（6 环），中短距离练习常用',
  },
  wa40: {
    id: 'wa40',
    name: '40cm 全环靶',
    shortName: '40cm 全环',
    allowedScores: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    hasX: true,
    note: '室内 18m 常见',
  },
  'wa40-3': {
    id: 'wa40-3',
    name: '40cm 三联靶',
    shortName: '40cm 三联',
    allowedScores: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    hasX: true,
    note: '40cm 三联靶纸，三联靶位暂按总环值记分',
  },
}

export const FACE_LIST: FaceDef[] = Object.values(FACES)

/** 距离快捷值，从近到远排列。 */
export const DISTANCE_OPTIONS = [10, 18, 30, 50, 70]
export const ARROWS_PER_END_OPTIONS = [3, 6]

export const CONFIG_LIMITS = {
  nameMax: 40,
  distanceMin: 1,
  distanceMax: 150,
  arrowsPerEndMin: 1,
  arrowsPerEndMax: 12,
  endsMin: 1,
  endsMax: 30,
} as const

export interface TrainingPreset extends TrainingSetup {
  id: string
  name: string
  shortName: string
  description: string
  note: string
  bowLabel: string
}

export const PRESETS: TrainingPreset[] = [
  {
    id: 'outdoor-70',
    name: '70m 室外训练',
    shortName: '70m 标准',
    description: '12 组 × 6 箭 · 72 箭',
    note: '122cm 全环靶',
    bowLabel: '反曲弓',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowsPerEnd: 6,
    endsCount: 12,
  },
  {
    id: 'indoor-18',
    name: '18m 室内训练',
    shortName: '18m 室内',
    description: '20 组 × 3 箭 · 60 箭',
    note: '40cm 全环靶',
    bowLabel: '反曲弓',
    bowType: 'recurve',
    distanceM: 18,
    faceId: 'wa40',
    arrowsPerEnd: 3,
    endsCount: 20,
  },
  {
    id: 'compound-50',
    name: '50m 复合训练',
    shortName: '50m 复合',
    description: '12 组 × 6 箭 · 72 箭',
    note: '80cm 半环靶',
    bowLabel: '复合弓',
    bowType: 'compound',
    distanceM: 50,
    faceId: 'wa80-6',
    arrowsPerEnd: 6,
    endsCount: 12,
  },
  {
    id: 'practice-30',
    name: '30m 日常练习',
    shortName: '30m 练习',
    description: '5 组 × 6 箭 · 30 箭',
    note: '80cm 全环靶',
    bowLabel: '反曲弓',
    bowType: 'recurve',
    distanceM: 30,
    faceId: 'wa80',
    arrowsPerEnd: 6,
    endsCount: 5,
  },
  {
    id: 'beginner-10',
    name: '10m 入门练习',
    shortName: '10m 入门',
    description: '6 组 × 6 箭 · 36 箭',
    note: '122cm 全环靶',
    bowLabel: '反曲弓',
    bowType: 'recurve',
    distanceM: 10,
    faceId: 'wa122',
    arrowsPerEnd: 6,
    endsCount: 6,
  },
]

export const DEFAULT_PRESET_ID = 'outdoor-70'

export function isBowType(value: unknown): value is BowType {
  return typeof value === 'string' && BOW_TYPES.some((item) => item.id === value)
}

export function isFaceId(value: unknown): value is FaceId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FACES, value)
}

export function getBow(bowType: BowType): BowDef {
  return BOW_TYPES.find((item) => item.id === bowType) ?? BOW_TYPES[0]
}

export function getBowName(bowType: BowType): string {
  return getBow(bowType).name
}

export function getFace(faceId: FaceId): FaceDef {
  return FACES[faceId] ?? FACES.wa122
}

export function getFaceName(faceId: FaceId): string {
  return getFace(faceId).name
}

export interface FaceRecommendation {
  /** 首选靶面：切换距离时自动选中 */
  primary: FaceId
  /** 该距离下的常用靶面（含首选），按推荐优先级排列 */
  faceIds: FaceId[]
  /** 推荐场景说明，例如「室内 18m 常用」 */
  label: string
}

interface FaceRecommendationRule extends FaceRecommendation {
  maxDistance: number
}

const FACE_RECOMMENDATION_RULES: FaceRecommendationRule[] = [
  { maxDistance: 12, primary: 'wa122', faceIds: ['wa122', 'wa80'], label: '10m 左右入门常用' },
  { maxDistance: 22, primary: 'wa40', faceIds: ['wa40', 'wa40-3', 'wa60-6'], label: '室内 18m 常用' },
  { maxDistance: 35, primary: 'wa80', faceIds: ['wa80', 'wa80-6', 'wa60-6'], label: '30m 左右常用' },
  { maxDistance: 60, primary: 'wa80-6', faceIds: ['wa80-6', 'wa80', 'wa122'], label: '50m 左右常用' },
  { maxDistance: Infinity, primary: 'wa122', faceIds: ['wa122', 'wa80'], label: '70m 及以上常用' },
]

/**
 * 按距离给出常用靶面推荐（从近到远分档）。
 * 例：≤12m → 122cm 全环；13–22m → 40cm 全环；23–35m → 80cm 全环；36–60m → 80cm 半环；>60m → 122cm 全环。
 */
export function getFaceRecommendation(distanceM: number): FaceRecommendation {
  const distance = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const rule =
    FACE_RECOMMENDATION_RULES.find((item) => distance <= item.maxDistance) ??
    FACE_RECOMMENDATION_RULES[FACE_RECOMMENDATION_RULES.length - 1]
  return {
    primary: rule.primary,
    faceIds: rule.faceIds.slice(),
    label: rule.label,
  }
}

export function isRecommendedFace(distanceM: number, faceId: FaceId): boolean {
  return getFaceRecommendation(distanceM).faceIds.includes(faceId)
}

export function getPreset(id: string): TrainingPreset | undefined {
  return PRESETS.find((item) => item.id === id)
}

export function setupFromPreset(preset: TrainingPreset): TrainingSetup {
  return {
    bowType: preset.bowType,
    distanceM: preset.distanceM,
    faceId: preset.faceId,
    arrowsPerEnd: preset.arrowsPerEnd,
    endsCount: preset.endsCount,
  }
}

export function createDefaultSetup(): TrainingSetup {
  return setupFromPreset(getPreset(DEFAULT_PRESET_ID) ?? PRESETS[0])
}

export function findMatchingPreset(
  setup: TrainingSetup | SessionConfig,
): TrainingPreset | undefined {
  return PRESETS.find(
    (preset) =>
      preset.bowType === setup.bowType &&
      preset.distanceM === setup.distanceM &&
      preset.faceId === setup.faceId &&
      preset.arrowsPerEnd === setup.arrowsPerEnd &&
      preset.endsCount === setup.endsCount,
  )
}

/** 没有模板匹配时的默认名称，例如「反曲弓 · 45m 训练」。 */
export function buildDefaultName(setup: TrainingSetup, preset?: TrainingPreset): string {
  if (preset) return preset.name
  return `${getBowName(setup.bowType)} · ${setup.distanceM}m 训练`
}

export function buildSessionConfig(setup: TrainingSetup, name?: string): SessionConfig {
  const preset = findMatchingPreset(setup)
  const finalName = (name ?? '').trim() || buildDefaultName(setup, preset)
  return {
    name: finalName.slice(0, CONFIG_LIMITS.nameMax),
    bowType: setup.bowType,
    distanceM: setup.distanceM,
    faceId: setup.faceId,
    arrowsPerEnd: setup.arrowsPerEnd,
    endsCount: setup.endsCount,
  }
}
