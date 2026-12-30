<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTabBar from '@/components/AppTabBar.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import {
  BACKUP_MAX_BYTES,
  buildCsv,
  parseBackup,
  serializeBackup,
  type ParsedBackup,
} from '@/core/backup'
import { formatFileStamp } from '@/core/format'
import type { Appearance } from '@/core/types'
import { downloadTextFile } from '@/services/download'
import { pickTextFile } from '@/services/filePicker'
import { promptInstall, usePwaState } from '@/services/pwa'
import { storageEngineLabel } from '@/services/repository'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'

interface AppearanceOption {
  id: Appearance
  name: string
  desc: string
}

interface PendingImport extends ParsedBackup {
  fileName: string
}

const APPEARANCE_OPTIONS: AppearanceOption[] = [
  { id: 'light', name: '浅色', desc: '暖纸松绿' },
  { id: 'dark', name: '深色', desc: '夜间护眼' },
  { id: 'contrast', name: '高对比', desc: '强光户外' },
]

const APP_VERSION = '1.0.0'

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()
const { canInstall, isInstalled, isIOS, isH5, isProd, swReady } = usePwaState()
const themeClass = computed(() => settingsStore.themeClass)

const showInstallSheet = ref(false)
const installBusy = ref(false)
const importing = ref(false)
const clearing = ref(false)
const pendingImport = ref<PendingImport | null>(null)

const dialogs = reactive({
  importConfirm: false,
  clearStep1: false,
  clearStep2: false,
  info: false,
})

const infoDialog = reactive({
  title: '',
  message: '',
  confirmText: '好的',
})

onShow(() => {
  settingsStore.load()
  void sessionStore.ensureReady()
})

const totalCount = computed(() => sessionStore.visibleSessions.length)
const activeCount = computed(() =>
  sessionStore.visibleSessions.filter((session) => session.status === 'active').length,
)
const finishedCount = computed(() => totalCount.value - activeCount.value)

const importConfirmMessage = computed(() => {
  const pending = pendingImport.value
  if (!pending) return ''
  const valid = pending.sessions.length
  const invalidPart = pending.skipped > 0 ? `，另有 ${pending.skipped} 条记录无法识别会被忽略` : ''
  return `文件「${pending.fileName}」中有 ${valid} 条有效训练记录${invalidPart}。\n导入时会按训练 ID 合并：本机没有的会新增，同一训练只保留更新时间较新的一份，其余跳过。`
})

const installStatusText = computed(() => {
  if (isInstalled.value) return '已安装到桌面，可像原生应用一样独立打开'
  if (!isH5.value) return '请在浏览器或手机中打开本应用后安装'
  if (canInstall.value) return '当前浏览器支持一键安装到桌面或主屏幕'
  if (isIOS.value) return '在 Safari 中点击「分享」→「添加到主屏幕」即可安装'
  return '通过浏览器菜单或地址栏的安装入口添加到桌面'
})

const swStatusText = computed(() => {
  if (swReady.value) return '已启用，可离线打开'
  if (!isProd.value) return '开发模式不启用 Service Worker'
  if (!isH5.value) return '当前环境不支持'
  return '注册中或不可用'
})

const storageNote = computed(() => {
  if (totalCount.value === 0) return '还没有训练记录'
  const active = activeCount.value > 0 ? `，其中 ${activeCount.value} 场进行中` : ''
  return `本机现有 ${totalCount.value} 条训练记录${active}`
})

function showInfo(title: string, message: string, confirmText = '好的') {
  infoDialog.title = title
  infoDialog.message = message
  infoDialog.confirmText = confirmText
  dialogs.info = true
}

function chooseAppearance(value: Appearance) {
  settingsStore.setAppearance(value)
}

function toggleHaptics() {
  settingsStore.setHaptics(!settingsStore.haptics)
}

function handleExportJson() {
  try {
    const content = serializeBackup(sessionStore.visibleSessions, new Date())
    const ok = downloadTextFile(
      `shihuanji-backup-${formatFileStamp(new Date())}.json`,
      content,
      'application/json;charset=utf-8',
    )
    if (!ok) {
      uni.showToast({ title: '当前环境不支持文件下载', icon: 'none' })
      return
    }
    uni.showToast({ title: '已导出 JSON 备份', icon: 'none' })
  } catch (error) {
    console.warn('[settings] 导出 JSON 失败', error)
    showInfo('导出失败', '生成备份文件时出现错误，请稍后重试。')
  }
}

function handleExportCsv() {
  try {
    const sessions = sessionStore.visibleSessions
    if (sessions.length === 0) {
      uni.showToast({ title: '还没有可导出的训练记录', icon: 'none' })
      return
    }
    const content = buildCsv(sessions)
    const ok = downloadTextFile(
      `shihuanji-records-${formatFileStamp(new Date())}.csv`,
      content,
      'text/csv;charset=utf-8',
    )
    if (!ok) {
      uni.showToast({ title: '当前环境不支持文件下载', icon: 'none' })
      return
    }
    uni.showToast({ title: '已导出 CSV 明细', icon: 'none' })
  } catch (error) {
    console.warn('[settings] 导出 CSV 失败', error)
    showInfo('导出失败', '生成 CSV 文件时出现错误，请稍后重试。')
  }
}

function handleImportPick() {
  if (importing.value) return
  pickTextFile({
    accept: '.json,application/json',
    maxBytes: BACKUP_MAX_BYTES,
    onPicked: (file) => {
      try {
        const parsed = parseBackup(file.text)
        pendingImport.value = { fileName: file.name, sessions: parsed.sessions, skipped: parsed.skipped }
        dialogs.importConfirm = true
      } catch (error) {
        const message = error instanceof Error ? error.message : '无法读取这个备份文件'
        showInfo('无法导入这个文件', message)
      }
    },
    onError: (message) => showInfo('无法导入', message),
  })
}

async function confirmImport() {
  const pending = pendingImport.value
  if (!pending || importing.value) return
  importing.value = true
  try {
    const summary = await sessionStore.importSessions(pending.sessions)
    dialogs.importConfirm = false
    pendingImport.value = null
    if (!summary) {
      showInfo('导入失败', sessionStore.saveError || '写入本地存储失败，请检查浏览器存储空间后重试。')
      return
    }
    const skippedTotal = summary.skipped + pending.skipped
    const lines = [`新增 ${summary.added} 条`, `更新 ${summary.updated} 条`, `跳过 ${skippedTotal} 条`]
    showInfo('导入完成', `${lines.join('，')}。\n跳过包含无法识别的记录，以及本机已有更新版本的训练。`)
  } finally {
    importing.value = false
  }
}

function cancelImport() {
  dialogs.importConfirm = false
  pendingImport.value = null
}

async function handleInstall() {
  if (installBusy.value) return
  installBusy.value = true
  try {
    const outcome = await promptInstall()
    if (outcome === 'unavailable') {
      showInstallSheet.value = true
    } else if (outcome === 'accepted') {
      uni.showToast({ title: '正在安装到桌面', icon: 'none' })
    }
  } finally {
    installBusy.value = false
  }
}

function handleClearStep1() {
  if (totalCount.value === 0) {
    showInfo('没有可清空的数据', '本机目前没有任何训练记录。')
    return
  }
  dialogs.clearStep1 = true
}

function handleClearStep2() {
  dialogs.clearStep1 = false
  dialogs.clearStep2 = true
}

async function confirmClearAll() {
  if (clearing.value) return
  clearing.value = true
  try {
    const ok = await sessionStore.clearAll()
    dialogs.clearStep2 = false
    if (!ok) {
      showInfo('清空失败', sessionStore.saveError || '写入本地存储失败，请稍后重试。')
      return
    }
    uni.showToast({ title: '已清空全部训练数据', icon: 'none' })
  } finally {
    clearing.value = false
  }
}
</script>

<template>
  <view class="page settings-page" :class="themeClass">
    <AppTopBar title="设置" :back="false" />

    <view class="page-shell tab-page settings-shell">
      <view class="settings-head">
        <text class="settings-title serif">让记分更顺手</text>
        <text class="settings-sub">外观、数据与本机信息都在这里</text>
      </view>

      <view class="section settings-section-first">
        <view class="section-head">
          <text class="section-title">外观主题</text>
          <text class="section-sub">即时生效</text>
        </view>
        <view class="appearance-grid">
          <view
            v-for="option in APPEARANCE_OPTIONS"
            :key="option.id"
            class="appearance-card"
            :class="['appearance-card--' + option.id, { 'is-active': settingsStore.appearance === option.id }]"
            @tap="chooseAppearance(option.id)"
          >
            <view class="preview">
              <view class="preview-sky"></view>
              <view class="preview-card">
                <view class="preview-line preview-line--long"></view>
                <view class="preview-line preview-line--short"></view>
                <view class="preview-badge"></view>
              </view>
              <view class="preview-ring"></view>
            </view>
            <view class="appearance-meta">
              <text class="appearance-name">{{ option.name }}</text>
              <text class="appearance-desc">{{ option.desc }}</text>
            </view>
            <view v-if="settingsStore.appearance === option.id" class="appearance-check">
              <text>✓</text>
            </view>
          </view>
        </view>
        <text class="section-note">高对比模式使用纯白底与纯黑文字，适合户外强光下记分。</text>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">记分体验</text>
        </view>
        <view class="card settings-card">
          <view class="setting-row">
            <view class="setting-icon setting-icon--gold">
              <text class="setting-icon-text">触</text>
            </view>
            <view class="setting-main">
              <text class="setting-title">触感反馈</text>
              <text class="setting-desc">点按记分键与切换分组时轻震一下（部分设备支持）</text>
            </view>
            <view
              class="switch"
              :class="{ 'is-on': settingsStore.haptics }"
              role="switch"
              :aria-checked="settingsStore.haptics"
              @tap="toggleHaptics"
            >
              <view class="switch-thumb"></view>
            </view>
          </view>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">数据备份与导出</text>
          <text class="section-sub">{{ storageNote }}</text>
        </view>
        <view class="card settings-card settings-card--rows">
          <view class="setting-row setting-row--tap" @tap="handleExportJson">
            <view class="setting-icon setting-icon--brand">
              <text class="setting-icon-text">备</text>
            </view>
            <view class="setting-main">
              <text class="setting-title">导出 JSON 备份</text>
              <text class="setting-desc">包含全部训练记录，可在换设备或清空后恢复</text>
            </view>
            <text class="row-arrow">→</text>
          </view>

          <view class="setting-row setting-row--tap" @tap="handleExportCsv">
            <view class="setting-icon setting-icon--blue">
              <text class="setting-icon-text">表</text>
            </view>
            <view class="setting-main">
              <text class="setting-title">导出 CSV 明细</text>
              <text class="setting-desc">逐箭明细，UTF-8 带 BOM，可直接用 Excel 打开</text>
            </view>
            <text class="row-arrow">→</text>
          </view>

          <view class="setting-row setting-row--tap" @tap="handleImportPick">
            <view class="setting-icon setting-icon--coral">
              <text class="setting-icon-text">入</text>
            </view>
            <view class="setting-main">
              <text class="setting-title">导入 JSON 备份</text>
              <text class="setting-desc">按训练 ID 合并，同一训练只保留较新版本</text>
            </view>
            <text class="row-arrow">→</text>
          </view>
        </view>
        <text class="section-note">建议在更换设备、清理浏览器数据或升级系统前先导出一次备份。</text>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">安装到桌面</text>
          <text class="section-link" @tap="showInstallSheet = true">安装说明 →</text>
        </view>
        <view class="card install-card">
          <view class="install-top">
            <view class="install-mark target-face">
              <view class="install-mark-dot"></view>
            </view>
            <view class="install-copy">
              <view class="install-title-row">
                <text class="install-title">十环记 · 桌面应用</text>
                <text v-if="isInstalled" class="install-badge">已安装</text>
              </view>
              <text class="install-desc">{{ installStatusText }}</text>
            </view>
          </view>
          <view class="install-status">
            <view class="install-status-item">
              <text class="install-status-dot" :class="{ 'is-on': swReady }"></text>
              <text class="install-status-text">离线缓存：{{ swStatusText }}</text>
            </view>
          </view>
          <button
            v-if="!isInstalled"
            class="btn btn-block install-btn"
            :class="canInstall ? 'btn-primary' : 'btn-ghost'"
            :disabled="installBusy"
            @tap="handleInstall"
          >
            <text>{{ canInstall ? '安装到桌面' : '查看安装方法' }}</text>
            <text class="arrow-right">→</text>
          </button>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">本机信息</text>
        </view>
        <view class="card info-card">
          <view class="info-row">
            <text class="info-label">应用版本</text>
            <text class="info-value num">{{ APP_VERSION }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">存储方式</text>
            <text class="info-value">{{ storageEngineLabel }}</text>
          </view>
          <view class="info-row">
            <text class="info-label">数据位置</text>
            <text class="info-value">仅保存在当前浏览器</text>
          </view>
          <view class="info-row">
            <text class="info-label">训练记录</text>
            <text class="info-value num">
              {{ finishedCount }} 条已结束{{ activeCount > 0 ? ` · ${activeCount} 条进行中` : '' }}
            </text>
          </view>
          <view class="info-row">
            <text class="info-label">数据格式</text>
            <text class="info-value num">schema v1</text>
          </view>
        </view>
      </view>

      <view class="section">
        <view class="section-head">
          <text class="section-title">危险操作</text>
        </view>
        <button class="btn btn-danger btn-block clear-btn" @tap="handleClearStep1">
          清空全部训练数据
        </button>
        <text class="section-note">清空会删除本机所有训练记录（包括进行中的训练），且无法撤销。</text>
      </view>

      <view class="settings-foot">
        <view class="settings-foot-mark target-face"></view>
        <text class="settings-foot-title serif">十环记</text>
        <text class="settings-foot-text">本地优先的射箭训练记分本</text>
        <text class="settings-foot-sub">无账号 · 无云端 · 可离线使用</text>
      </view>
    </view>

    <AppTabBar active="settings" />

    <AppDialog
      :visible="dialogs.importConfirm"
      title="导入这份备份？"
      :message="importConfirmMessage"
      cancel-text="取消"
      :confirm-text="importing ? '正在导入…' : '合并导入'"
      @cancel="cancelImport"
      @confirm="confirmImport"
    />

    <AppDialog
      :visible="dialogs.clearStep1"
      title="清空全部训练数据？"
      :message="`将删除本机全部 ${totalCount} 条训练记录（含进行中的训练），且无法撤销。\n建议先导出 JSON 备份，再继续。`"
      cancel-text="取消"
      confirm-text="继续"
      :danger="true"
      @cancel="dialogs.clearStep1 = false"
      @confirm="handleClearStep2"
    />

    <AppDialog
      :visible="dialogs.clearStep2"
      title="再次确认清空"
      message="这是最后一步确认。清空后所有训练记录与统计都会消失，且无法恢复。"
      cancel-text="我再想想"
      :confirm-text="clearing ? '正在清空…' : '确认清空'"
      :danger="true"
      @cancel="dialogs.clearStep2 = false"
      @confirm="confirmClearAll"
    />

    <AppDialog
      :visible="dialogs.info"
      :title="infoDialog.title"
      :message="infoDialog.message"
      :show-cancel="false"
      :confirm-text="infoDialog.confirmText"
      @cancel="dialogs.info = false"
      @confirm="dialogs.info = false"
    />

    <BottomSheet :visible="showInstallSheet" title="安装到桌面" @close="showInstallSheet = false">
      <view class="guide">
        <view class="guide-lead">
          <text class="guide-lead-text">
            安装后可以全屏独立打开，并借助离线缓存断网记分。安装前请先用浏览器成功打开一次本页面。
          </text>
        </view>

        <view class="guide-block">
          <text class="guide-block-title">iPhone / iPad（Safari）</text>
          <text class="guide-step">1. 点击底部工具栏的「分享」按钮</text>
          <text class="guide-step">2. 在菜单中选择「添加到主屏幕」</text>
          <text class="guide-step">3. 确认名称「十环记」后点击「添加」</text>
        </view>

        <view class="guide-block">
          <text class="guide-block-title">Android（Chrome / Edge）</text>
          <text class="guide-step">1. 点击右上角「⋮」菜单</text>
          <text class="guide-step">2. 选择「安装应用」或「添加到主屏幕」</text>
          <text class="guide-step">3. 按提示确认安装</text>
        </view>

        <view class="guide-block">
          <text class="guide-block-title">Windows / macOS（Edge / Chrome）</text>
          <text class="guide-step">1. 查看地址栏右侧的安装图标，或打开浏览器菜单</text>
          <text class="guide-step">2. 选择「安装十环记」/「应用 → 将此站点作为应用安装」</text>
          <text class="guide-step">3. 安装后可从开始菜单或桌面独立启动</text>
        </view>

        <view class="guide-note">
          <text class="guide-note-text">
            提示：Service Worker 与离线缓存需要 HTTPS 或 localhost。不同浏览器的入口名称略有差异，找不到时可在一键安装按钮出现时直接点击。
          </text>
        </view>

        <button class="btn btn-primary btn-block guide-btn" @tap="showInstallSheet = false">
          我知道了
        </button>
      </view>
    </BottomSheet>
  </view>
</template>

<style scoped>
.settings-shell {
  padding-top: 14px;
}

.settings-head {
  display: flex;
  flex-direction: column;
}

.settings-title {
  color: var(--ink);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.02em;
}

.settings-sub {
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
}

.settings-section-first {
  margin-top: 18px;
}

.appearance-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}

.appearance-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 7px 7px 10px;
  border: 1.5px solid var(--line);
  border-radius: 18px;
  background-color: var(--surface);
  box-sizing: border-box;
  cursor: pointer;
  transition: transform 0.12s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.appearance-card:active {
  transform: scale(0.97);
}

.appearance-card.is-active {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-soft);
}

.preview {
  position: relative;
  height: 78px;
  overflow: hidden;
  border-radius: 12px;
}

.appearance-card--light .preview {
  background-color: #f3efe5;
}

.appearance-card--dark .preview {
  background-color: #0b1512;
}

.appearance-card--contrast .preview {
  background-color: #ffffff;
  box-shadow: inset 0 0 0 1px #111111;
}

.preview-sky {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 26px;
}

.appearance-card--light .preview-sky {
  background-color: #e6efe9;
}

.appearance-card--dark .preview-sky {
  background-color: #173b31;
}

.appearance-card--contrast .preview-sky {
  background-color: #0b3328;
}

.preview-card {
  position: absolute;
  left: 8px;
  right: 8px;
  top: 22px;
  bottom: 8px;
  padding: 8px 8px 0;
  border-radius: 8px;
  box-sizing: border-box;
}

.appearance-card--light .preview-card {
  background-color: #fffdf8;
  border: 1px solid #e3dccd;
}

.appearance-card--dark .preview-card {
  background-color: #14231e;
  border: 1px solid #2b4138;
}

.appearance-card--contrast .preview-card {
  background-color: #ffffff;
  border: 1.5px solid #000000;
}

.preview-line {
  height: 5px;
  margin-bottom: 5px;
  border-radius: 3px;
}

.preview-line--long {
  width: 62%;
}

.preview-line--short {
  width: 40%;
  margin-bottom: 0;
}

.appearance-card--light .preview-line--long {
  background-color: #173f35;
}

.appearance-card--light .preview-line--short {
  background-color: #c8bea9;
}

.appearance-card--dark .preview-line--long {
  background-color: #e9b54d;
}

.appearance-card--dark .preview-line--short {
  background-color: #3b5148;
}

.appearance-card--contrast .preview-line--long {
  background-color: #000000;
}

.appearance-card--contrast .preview-line--short {
  background-color: #1c1c1c;
}

.preview-badge {
  position: absolute;
  right: 8px;
  bottom: 8px;
  left: 8px;
  height: 14px;
  border-radius: 5px;
}

.appearance-card--light .preview-badge {
  background-color: #e4ac43;
}

.appearance-card--dark .preview-badge {
  background-color: #e9b54d;
}

.appearance-card--contrast .preview-badge {
  background-color: #0b3328;
}

.preview-ring {
  position: absolute;
  right: 10px;
  top: 4px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  box-sizing: border-box;
  border: 4px solid #e4ac43;
  box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.18);
}

.appearance-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
  padding: 0 2px;
}

.appearance-name {
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.3;
}

.appearance-desc {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
}

.appearance-check {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
}

.section-note {
  display: block;
  margin-top: 9px;
  padding: 0 2px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
}

.settings-card {
  padding: 2px 14px;
  border-radius: 20px;
}

.setting-row {
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 62px;
  padding: 10px 0;
}

.settings-card--rows .setting-row + .setting-row {
  border-top: 1px solid var(--line);
}

.setting-row--tap {
  cursor: pointer;
}

.setting-row--tap:active {
  opacity: 0.7;
}

.setting-icon {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
}

.setting-icon-text {
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
}

.setting-icon--brand {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.setting-icon--gold {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.setting-icon--blue {
  background-color: var(--blue-soft);
  color: var(--blue);
}

.setting-icon--coral {
  background-color: var(--coral-soft);
  color: var(--coral-deep);
}

.setting-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.setting-title {
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.4;
}

.setting-desc {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.row-arrow {
  flex: 0 0 auto;
  color: var(--faint);
  font-size: 15px;
  font-weight: 600;
}

.switch {
  position: relative;
  flex: 0 0 auto;
  width: 50px;
  height: 30px;
  border-radius: 999px;
  background-color: var(--line-strong);
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.switch.is-on {
  background-color: var(--brand);
}

.switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background-color: #ffffff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
  transition: transform 0.2s cubic-bezier(0.22, 0.8, 0.3, 1);
}

.switch.is-on .switch-thumb {
  transform: translateX(20px);
}

.install-card {
  padding: 16px 16px 14px;
  border-radius: 22px;
}

.install-top {
  display: flex;
  align-items: center;
  gap: 12px;
}

.install-mark {
  position: relative;
  flex: 0 0 auto;
  width: 50px;
  height: 50px;
}

.install-mark-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 6px;
  height: 6px;
  margin: -3px 0 0 -3px;
  border-radius: 50%;
  background-color: #1b241e;
}

.install-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.install-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.install-title {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
}

.install-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background-color: var(--brand-soft);
  color: var(--brand);
  font-size: 10px;
  font-weight: 700;
}

.install-desc {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.55;
}

.install-status {
  margin-top: 12px;
  padding: 9px 11px;
  border-radius: 12px;
  background-color: var(--surface-2);
}

.install-status-item {
  display: flex;
  align-items: center;
  gap: 7px;
}

.install-status-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--faint);
}

.install-status-dot.is-on {
  background-color: var(--success);
}

.install-status-text {
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.4;
}

.install-btn {
  margin-top: 12px;
  height: 48px;
  font-size: 15px;
}

.info-card {
  padding: 4px 15px;
  border-radius: 20px;
}

.info-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 42px;
  padding: 8px 0;
}

.info-row + .info-row {
  border-top: 1px solid var(--line);
}

.info-label {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: 12px;
}

.info-value {
  flex: 1;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-align: right;
  word-break: break-word;
}

.clear-btn {
  height: 48px;
  font-size: 15px;
}

.settings-foot {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 32px 0 6px;
}

.settings-foot-mark {
  width: 36px;
  height: 36px;
  margin-bottom: 9px;
  opacity: 0.9;
}

.settings-foot-title {
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.settings-foot-text {
  margin-top: 4px;
  color: var(--muted);
  font-size: 11px;
}

.settings-foot-sub {
  margin-top: 3px;
  color: var(--faint);
  font-size: 10px;
  letter-spacing: 0.04em;
}

/* 安装说明弹层 */
.guide {
  display: flex;
  flex-direction: column;
}

.guide-lead {
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--brand-soft);
}

.guide-lead-text {
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.65;
}

.guide-block {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 16px;
}

.guide-block-title {
  margin-bottom: 2px;
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
}

.guide-step {
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.6;
}

.guide-note {
  margin-top: 16px;
  padding: 10px 12px;
  border-radius: 12px;
  background-color: var(--surface-2);
}

.guide-note-text {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.65;
}

.guide-btn {
  margin-top: 18px;
  height: 48px;
}

.theme-contrast .appearance-card.is-active {
  box-shadow: none;
  border-color: #000000;
  border-width: 2px;
}

.theme-contrast .settings-card,
.theme-contrast .install-card,
.theme-contrast .info-card {
  border-width: 2px;
  border-color: #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .preview {
    height: 68px;
  }

  .appearance-desc {
    display: none;
  }
}
</style>
