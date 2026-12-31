import type { RhythmCueKind } from '@/core/rhythm'

type AudioContextCtor = new () => AudioContext

interface CueTone {
  freq: number
  ms: number
  offsetMs?: number
  gain?: number
}

const CUE_TONES: Record<RhythmCueKind, CueTone[]> = {
  countdown: [{ freq: 660, ms: 70, gain: 0.1 }],
  beat: [{ freq: 880, ms: 115, gain: 0.15 }],
  phase: [{ freq: 620, ms: 90, gain: 0.11 }],
  release: [
    { freq: 880, ms: 70, gain: 0.14 },
    { freq: 1180, ms: 110, gain: 0.15, offsetMs: 100 },
  ],
  warn: [
    { freq: 740, ms: 65, gain: 0.12 },
    { freq: 740, ms: 65, gain: 0.12, offsetMs: 130 },
  ],
  finish: [
    { freq: 880, ms: 80, gain: 0.14 },
    { freq: 1100, ms: 80, gain: 0.15, offsetMs: 130 },
    { freq: 1320, ms: 170, gain: 0.16, offsetMs: 260 },
  ],
}

const MP3_REPEATS: Record<RhythmCueKind, number> = {
  countdown: 1,
  beat: 1,
  phase: 1,
  release: 2,
  warn: 2,
  finish: 3,
}

let audioCtx: AudioContext | null = null
let audioFailed = false

function getAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx
  if (audioFailed) return null
  if (typeof window === 'undefined') return null
  const host = window as unknown as {
    AudioContext?: AudioContextCtor
    webkitAudioContext?: AudioContextCtor
  }
  const Ctor = host.AudioContext ?? host.webkitAudioContext
  if (!Ctor) {
    audioFailed = true
    return null
  }
  try {
    audioCtx = new Ctor()
    return audioCtx
  } catch {
    audioFailed = true
    return null
  }
}

function scheduleTone(ctx: AudioContext, tone: CueTone): void {
  const startAt = ctx.currentTime + (tone.offsetMs ?? 0) / 1000
  const duration = tone.ms / 1000
  const gainValue = tone.gain ?? 0.12
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(tone.freq, startAt)
    gain.gain.setValueAtTime(0.0001, startAt)
    gain.gain.exponentialRampToValueAtTime(gainValue, startAt + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(startAt)
    osc.stop(startAt + duration + 0.03)
  } catch {
    // 音频节点创建失败时忽略本次提示音，画面与震动仍正常。
  }
}

function playWithWebAudio(kind: RhythmCueKind): boolean {
  const ctx = getAudioContext()
  if (!ctx) return false
  try {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    for (const tone of CUE_TONES[kind]) scheduleTone(ctx, tone)
    return true
  } catch {
    return false
  }
}

interface MiniAudioContext {
  src: string
  play(): void
  stop(): void
}

let miniAudio: MiniAudioContext | null = null
let miniTimers: ReturnType<typeof setTimeout>[] = []

function getMiniAudio(): MiniAudioContext | null {
  if (typeof uni === 'undefined') return null
  const api = uni as unknown as { createInnerAudioContext?: () => MiniAudioContext }
  if (typeof api.createInnerAudioContext !== 'function') return null
  if (miniAudio) return miniAudio
  try {
    const ctx = api.createInnerAudioContext()
    ctx.src = '/static/rhythm-beep.wav'
    miniAudio = ctx
    return miniAudio
  } catch {
    return null
  }
}

function playWithMiniAudio(kind: RhythmCueKind): void {
  const ctx = getMiniAudio()
  if (!ctx) return
  for (const timer of miniTimers) clearTimeout(timer)
  miniTimers = []
  const repeats = MP3_REPEATS[kind]
  for (let i = 0; i < repeats; i += 1) {
    const timer = setTimeout(() => {
      try {
        ctx.stop()
        ctx.play()
      } catch {
        // 小程序音频播放失败时静默跳过。
      }
    }, i * 120)
    miniTimers.push(timer)
  }
}

/**
 * 在用户点击开始时调用，提前解锁/恢复音频上下文，避免后续自动提示音被浏览器拦截。
 * 需在点击事件同步调用链内调用。
 */
export function unlockRhythmAudio(): void {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  } catch {
    // 忽略解锁失败。
  }
}

/** 播放一次节奏提示音；soundEnabled 为 false 时静默。 */
export function playRhythmCue(kind: RhythmCueKind, soundEnabled: boolean): void {
  if (!soundEnabled) return
  if (playWithWebAudio(kind)) return
  playWithMiniAudio(kind)
}
