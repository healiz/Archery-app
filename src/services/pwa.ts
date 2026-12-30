import { ref } from 'vue'

export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

const canInstall = ref(false)
const isInstalled = ref(false)
const isIOS = ref(false)
const isH5 = ref(false)
const isProd = ref(false)
const swReady = ref(false)

let initialized = false
let swStarted = false
let deferredPrompt: BeforeInstallPromptEvent | null = null

export function usePwaState() {
  return { canInstall, isInstalled, isIOS, isH5, isProd, swReady }
}

async function registerServiceWorker(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' })
    registration.update().catch(() => undefined)
    await navigator.serviceWorker.ready
    swReady.value = true
  } catch (error) {
    swReady.value = false
    console.warn('[pwa] Service Worker 注册失败，离线缓存不可用', error)
  }
}

function startServiceWorkerOnce(): void {
  if (swStarted) return
  swStarted = true
  void registerServiceWorker()
}

/** 在 App onLaunch 调用：监听安装事件并注册 Service Worker（仅正式 H5 构建）。 */
export function initPwa(): void {
  if (initialized) return
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return
  initialized = true
  isH5.value = true
  isProd.value = Boolean(import.meta.env.PROD)

  const media = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null
  isInstalled.value = Boolean(
    (media && media.matches) ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  )
  isIOS.value = /iphone|ipad|ipod/i.test(navigator.userAgent)

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt = event as BeforeInstallPromptEvent
    canInstall.value = true
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    canInstall.value = false
    isInstalled.value = true
  })

  if (isProd.value && 'serviceWorker' in navigator) {
    if (document.readyState === 'complete') startServiceWorkerOnce()
    else window.addEventListener('load', startServiceWorkerOnce, { once: true })
  }
}

export async function promptInstall(): Promise<InstallOutcome> {
  if (!deferredPrompt) return 'unavailable'
  const promptEvent = deferredPrompt
  deferredPrompt = null
  canInstall.value = false
  try {
    await promptEvent.prompt()
    const choice = await promptEvent.userChoice
    return choice.outcome
  } catch (error) {
    console.warn('[pwa] 安装提示调用失败', error)
    return 'unavailable'
  }
}
