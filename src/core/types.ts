export type BowType = 'recurve' | 'compound' | 'barebow' | 'traditional' | 'meilie'

export type FaceId = 'wa122' | 'wa80' | 'wa80-6' | 'wa60-6' | 'wa40' | 'wa40-3'

export type Appearance = 'light' | 'dark' | 'contrast'

export type SessionStatus = 'active' | 'finished'

/** 一支箭：value 为环值（0 表示脱靶 M），isX 表示内十环。 */
export interface Arrow {
  value: number
  isX: boolean
}

export type ArrowSlot = Arrow | null

export interface TrainingSetup {
  bowType: BowType
  distanceM: number
  faceId: FaceId
  arrowsPerEnd: number
  endsCount: number
}

export interface SessionConfig extends TrainingSetup {
  name: string
}

/** 线上赛绑定信息：本地训练记录仍按普通训练存储，仅附带比赛来源标记。 */
export interface SessionOnlineMeta {
  matchCode: string
  entryId: string
  matchTitle: string
  photoPolicy: 'none' | 'optional' | 'required'
}

export interface Session {
  schemaVersion: 1
  id: string
  createdAt: string
  updatedAt: string
  finishedAt: string | null
  status: SessionStatus
  config: SessionConfig
  ends: ArrowSlot[][]
  deletedAt: string | null
  /** 仅线上赛模式下的本地训练记录带有该字段。 */
  online?: SessionOnlineMeta
}

export interface EndStats {
  recorded: number
  total: number
  xCount: number
  tenCount: number
  missCount: number
  isComplete: boolean
}

export interface RingBucket {
  /** 环值：0 表示脱靶 M */
  value: number
  label: string
  count: number
  xCount: number
  isMiss: boolean
}

export interface SessionStats {
  totalScore: number
  recordedArrows: number
  plannedArrows: number
  plannedEnds: number
  completedEnds: number
  xCount: number
  /** 10 环数量，包含 X */
  tenCount: number
  missCount: number
  averageArrow: number
  tenPlusRate: number
  remainingArrows: number
  isComplete: boolean
  bestEndIndex: number
  bestEndScore: number
  endStats: EndStats[]
}
