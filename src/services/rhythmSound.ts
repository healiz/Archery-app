import type { RhythmCueKind } from '@/core/rhythm'

interface AudioContextLike extends AudioContext {}

type AudioContextCtor = new () => AudioContextLike

interface CueTone {
  freq: number
  ms: number
  offsetMs?: number
  gain?: number
}

const CUE_TONES: Record<RhythmCueKind, CueTone[]> = {
  countdown: [{ freq: 880, ms: 150, gain: 0.26 }],
  beat: [{ freq: 960, ms: 130, gain: 0.2 }],
  tick: [{ freq: 1040, ms: 48, gain: 0.11 }],
  phase: [{ freq: 680, ms: 100, gain: 0.16 }],
  release: [
    { freq: 940, ms: 75, gain: 0.17 },
    { freq: 1220, ms: 120, gain: 0.18, offsetMs: 105 },
  ],
  rest: [
    { freq: 520, ms: 95, gain: 0.15 },
    { freq: 430, ms: 135, gain: 0.15, offsetMs: 125 },
  ],
  warn: [
    { freq: 780, ms: 70, gain: 0.15 },
    { freq: 780, ms: 70, gain: 0.15, offsetMs: 140 },
  ],
  finish: [
    { freq: 880, ms: 80, gain: 0.16 },
    { freq: 1100, ms: 80, gain: 0.17, offsetMs: 130 },
    { freq: 1320, ms: 180, gain: 0.18, offsetMs: 260 },
  ],
}

const MP3_REPEATS: Record<RhythmCueKind, number> = {
  countdown: 1,
  beat: 1,
  tick: 1,
  phase: 1,
  release: 2,
  rest: 2,
  warn: 2,
  finish: 3,
}

let audioCtx: AudioContextLike | null = null
let audioFailed = false

function getAudioContext(): AudioContextLike | null {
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

function scheduleTone(ctx: AudioContextLike, tone: CueTone): void {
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

function scheduleCue(ctx: AudioContextLike, kind: RhythmCueKind): void {
  try {
    for (const tone of CUE_TONES[kind]) scheduleTone(ctx, tone)
  } catch {
    // 忽略单次调度失败。
  }
}

function playWithWebAudio(kind: RhythmCueKind): boolean {
  const ctx = getAudioContext()
  if (!ctx) return false
  try {
    // 移动端浏览器在 AudioContext 仍为 suspended 时直接调度会丢失提示音；
    // 等 resume() 完成（上下文进入 running）后再调度，确保倒数第一声也能播放。
    if (ctx.state !== 'running') {
      ctx
        .resume()
        .then(() => scheduleCue(ctx, kind))
        .catch(() => undefined)
    } else {
      scheduleCue(ctx, kind)
    }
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
 * 在用户点击开始时调用，提前解锁/恢复音频上下文。
 * 同步播放一段静音缓冲，兼容 iOS Safari 等要求用户手势内真正播放音频的浏览器。
 */
export function unlockRhythmAudio(): void {
  const ctx = getAudioContext()
  if (!ctx) return
  try {
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined)
    const buffer = ctx.createBuffer(1, 1, 22050)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start(0)
  } catch {
    // 忽略解锁失败，后续提示音仍会尝试播放。
  }
}

/** 播放一次节奏提示音；soundEnabled 为 false 时静默。 */
export function playRhythmCue(kind: RhythmCueKind, soundEnabled: boolean): void {
  if (!soundEnabled) return
  if (playWithWebAudio(kind)) return
  playWithMiniAudio(kind)
}
