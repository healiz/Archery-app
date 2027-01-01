/**
 * 十环记 H5 端到端冒烟测试（Playwright Core + 本机 Edge）
 *
 * 使用前先构建并启动预览服务：
 *   npm run build:h5
 *   npm run preview:h5
 * 再运行：
 *   npm run test:e2e
 *
 * 可用环境变量：
 *   E2E_BASE_URL   默认 http://127.0.0.1:4173
 *   EDGE_PATH      本机 Edge 可执行文件路径
 *   SHOTS_DIR      截图输出目录（默认系统临时目录）
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:4173'
const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean)
const EDGE_PATH = EDGE_CANDIDATES.find((candidate) => existsSync(candidate))
const OUT_DIR = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'shihuanji-shots')
const ARTIFACT_DIR = await mkdtemp(path.join(os.tmpdir(), 'shihuanji-e2e-'))

const KEYS = ['X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M']

if (!EDGE_PATH) {
  console.error('[e2e] 未找到本机 Edge，可通过 EDGE_PATH 指定可执行文件路径。')
  process.exit(1)
}

try {
  const probe = await fetch(BASE_URL)
  if (!probe.ok) throw new Error(`status ${probe.status}`)
} catch (error) {
  console.error(`[e2e] 无法访问 ${BASE_URL}，请先运行 "npm run build:h5" 与 "npm run preview:h5"。`)
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

await mkdir(OUT_DIR, { recursive: true })

// ---------- 生成导入用的种子备份 ----------
const DAY = 24 * 60 * 60 * 1000
const now = Date.now()

function buildEnds(arrowGroups) {
  return arrowGroups.map((group) =>
    group.map((item) => (typeof item === 'string' ? item : item.key)),
  )
}

function toArrows(keys) {
  return keys.map((key) => {
    if (key === 'X') return { value: 10, isX: true }
    if (key === 'M') return { value: 0, isX: false }
    return { value: Number(key), isX: false }
  })
}

function makeSeedSession({ id, name, bowType, distanceM, faceId, arrowKeys, endSize, daysAgo }) {
  const ends = []
  for (let i = 0; i < arrowKeys.length; i += endSize) {
    ends.push(toArrows(arrowKeys.slice(i, i + endSize)))
  }
  const finished = new Date(now - daysAgo * DAY)
  finished.setHours(10, 0, 0, 0)
  const created = new Date(finished.getTime() - 38 * 60 * 1000)
  return {
    schemaVersion: 1,
    id,
    createdAt: created.toISOString(),
    updatedAt: finished.toISOString(),
    finishedAt: finished.toISOString(),
    status: 'finished',
    config: {
      name,
      bowType,
      distanceM,
      faceId,
      arrowsPerEnd: endSize,
      endsCount: ends.length,
    },
    ends,
    deletedAt: null,
  }
}

const seedSessions = [
  makeSeedSession({
    id: 'seed-70-1',
    name: '70m 室外训练',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowKeys: Array(18).fill('8'),
    endSize: 6,
    daysAgo: 18,
  }),
  makeSeedSession({
    id: 'seed-70-2',
    name: '70m 室外训练',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowKeys: Array(18).fill('9'),
    endSize: 6,
    daysAgo: 16,
  }),
  makeSeedSession({
    id: 'seed-70-3',
    name: '70m 室外训练',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowKeys: Array(18).fill('8'),
    endSize: 6,
    daysAgo: 14,
  }),
  makeSeedSession({
    id: 'seed-70-4',
    name: '70m 室外训练',
    bowType: 'recurve',
    distanceM: 70,
    faceId: 'wa122',
    arrowKeys: Array(18).fill('9'),
    endSize: 6,
    daysAgo: 12,
  }),
  makeSeedSession({
    id: 'seed-50-1',
    name: '50m 复合训练',
    bowType: 'compound',
    distanceM: 50,
    faceId: 'wa80-6',
    arrowKeys: ['8', '8', '8', '8', '8', '8', '7', '7', '7', '7', '7', '7'],
    endSize: 6,
    daysAgo: 10,
  }),
  makeSeedSession({
    id: 'seed-50-2',
    name: '50m 复合训练',
    bowType: 'compound',
    distanceM: 50,
    faceId: 'wa80-6',
    arrowKeys: ['9', '9', '8', '8', '8', '8', '7', '7', '7', '7', '6', '6'],
    endSize: 6,
    daysAgo: 8,
  }),
  makeSeedSession({
    id: 'seed-50-3',
    name: '50m 复合训练',
    bowType: 'compound',
    distanceM: 50,
    faceId: 'wa80-6',
    arrowKeys: ['10', '10', '9', '9', '8', '8', '8', '8', '7', '7', '6', '6'],
    endSize: 6,
    daysAgo: 6,
  }),
  makeSeedSession({
    id: 'seed-18-1',
    name: '18m 室内训练',
    bowType: 'recurve',
    distanceM: 18,
    faceId: 'wa40',
    arrowKeys: ['X', 'X', '10', '10', '10', '9', '9', '9', '8', '8', '8', '8'],
    endSize: 3,
    daysAgo: 4,
  }),
]

const backupPath = path.join(ARTIFACT_DIR, 'seeds.json')
await writeFile(
  backupPath,
  JSON.stringify(
    {
      app: 'shihuanji',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      sessions: seedSessions,
    },
    null,
    2,
  ),
  'utf8',
)
const invalidBackupPath = path.join(ARTIFACT_DIR, 'invalid.json')
await writeFile(invalidBackupPath, JSON.stringify({ hello: 'world' }), 'utf8')

// ---------- 浏览器与工具 ----------
const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  locale: 'zh-CN',
  isMobile: true,
  hasTouch: true,
  acceptDownloads: true,
})
const page = await context.newPage()
const pageErrors = []
let currentPhase = 'boot'
const consoleIssues = []
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') {
    consoleIssues.push({ phase: currentPhase, type: msg.type(), text: msg.text() })
  }
})
page.on('pageerror', (error) => {
  pageErrors.push({ phase: currentPhase, message: error.message })
})

let checks = 0
function ok(condition, message) {
  assert.ok(condition, message)
  checks += 1
}

const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

async function txt(selector, timeout = 8000) {
  const locator = page.locator(selector).first()
  await locator.waitFor({ state: 'visible', timeout })
  return norm(await locator.textContent())
}

async function texts(selector, timeout = 8000) {
  await page.locator(selector).first().waitFor({ state: 'visible', timeout })
  return (await page.locator(selector).allTextContents()).map(norm)
}

async function waitText(selector, pattern, timeout = 10000) {
  await page.waitForFunction(
    ({ selector: sel, source, flags }) => {
      const el = document.querySelector(sel)
      if (!el) return false
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim()
      return new RegExp(source, flags).test(text)
    },
    { selector, source: pattern.source, flags: pattern.flags },
    { timeout },
  )
}

async function shot(name) {
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`) })
}

async function shotFull(name) {
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(OUT_DIR, `${name}.png`), fullPage: true })
}

async function tab(label) {
  await page.locator('.tab-item', { hasText: label }).first().click()
  await page.waitForTimeout(250)
}

async function waitDialog(titlePattern) {
  await waitText('.sheet-root .dialog-title', titlePattern)
}

async function dialogMessage() {
  return txt('.sheet-root .dialog-message')
}

async function dialogButton(label) {
  await page.locator('.sheet-root .dialog-btn', { hasText: label }).first().click()
}

async function waitDialogClosed() {
  await page.locator('.sheet-root').waitFor({ state: 'detached', timeout: 8000 })
}

async function clickKey(key) {
  const index = KEYS.indexOf(key)
  assert.ok(index >= 0, `unknown key ${key}`)
  await page.locator('.keypad .key').nth(index).click()
  await page.waitForTimeout(40)
}

async function scoringTotal() {
  return txt('.score-total')
}

async function waitSaved() {
  await waitText('.save-status-text', /^已自动保存$/)
}

async function overviewValue(label) {
  const card = page.locator('.overview-card', { hasText: label }).first()
  return norm(await card.locator('.overview-value').textContent())
}

function fieldByLabel(label) {
  return page.locator('.field').filter({ hasText: label }).first()
}

async function activeFaceName() {
  return page.locator('.face-chip.is-active').first().evaluate((el) =>
    ((el.firstElementChild?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim()),
  )
}

async function faceChipNames() {
  return page.locator('.face-chip').evaluateAll((chips) =>
    chips.map((el) =>
      (el.firstElementChild?.textContent || el.textContent || '').replace(/\s+/g, ' ').trim(),
    ),
  )
}

async function layoutOverflow(selector) {
  return page.evaluate((sel) => {
    const viewportWidth = document.documentElement.clientWidth
    const bad = []
    for (const el of document.querySelectorAll(sel)) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.left < -0.5 || rect.right > viewportWidth + 0.5) {
        bad.push({
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          viewportWidth,
        })
      }
    }
    return bad
  }, selector)
}

async function clickKeyValue(value) {
  const values = (await page.locator('.keypad .key-value').allTextContents()).map(norm)
  const index = values.indexOf(value)
  assert.ok(index >= 0, `key ${value} not found in [${values.join(', ')}]`)
  await page.locator('.keypad .key').nth(index).click()
  await page.waitForTimeout(40)
}

async function readHistoryChipCounts() {
  const counts = {}
  for (const chip of await page.locator('.history-chip').all()) {
    const full = norm(await chip.textContent())
    const countStr = norm(await chip.locator('.history-chip-count').textContent())
    counts[full.slice(0, full.length - countStr.length).trim()] = Number(countStr)
  }
  return counts
}

async function readRingCounts() {
  const map = {}
  for (const row of await page.locator('.ring-row').all()) {
    const label = norm(await row.locator('.ring-label').textContent())
    const count = Number(norm(await row.locator('.ring-count').textContent()))
    map[label] = count
  }
  return map
}

const step = (name) => {
  currentPhase = name
  console.log(`\n▶ ${name}`)
}
const pass = (message) => console.log(`  ✓ ${message}`)

// ============================================================================
step('Home (empty)')
// ============================================================================
await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' })
await page.waitForSelector('.home-page')
ok((await txt('.hero-btn')).includes('开始训练'), 'hero primary CTA is 开始训练')
ok((await txt('.empty-title')) === '从第一组开始', 'empty recent state rendered')
ok((await overviewValue('训练次数')) === '0', 'overview sessions empty')
ok((await overviewValue('平均箭值')) === '—', 'overview average empty')
ok((await txt('.tool-card.counter-card .tool-title')) === '计数器', 'home counter entry shown')
const counterDescEmpty = await txt('.tool-card.counter-card .tool-desc')
ok(
  counterDescEmpty.includes('日常训练量') && counterDescEmpty.includes('每组 6 箭') && counterDescEmpty.includes('不计环数'),
  `counter entry describes daily volume without rings (${counterDescEmpty})`,
)
await shot('01-home-empty')
await shotFull('01-home-empty-full')

// Standalone counter: +1 / arrows-per-end / manual save item / rename / reload persistence / -1 / reset confirm
await page.locator('.tool-card.counter-card').click()
await page.waitForSelector('.counter-page .counter-plus')
ok((await txt('.topbar-title')) === '计数器', 'counter page title')
ok((await txt('.counter-value')) === '0', 'counter starts at 0 groups')
ok((await page.locator('.counter-page input').first().inputValue()) === '我的计数器', 'counter default name')
ok((await txt('.counter-state-text')).includes('还没有开始计数'), 'counter empty hint shown')
ok((await txt('.counter-volume-value')) === '0 组 · 共 0 箭', 'counter empty volume shows 0 groups and 0 arrows')
ok((await txt('.counter-volume-detail')).includes('每组 6 箭'), 'counter defaults to 6 arrows per end')
const perEndChips = (await texts('.counter-perend-chip')).map((value) => value.replace(/\s+/g, ''))
ok(
  JSON.stringify(perEndChips) === JSON.stringify(['6箭/组', '8箭/组', '10箭/组', '12箭/组']),
  `counter offers arrows-per-end options without 3 (${perEndChips.join(', ')})`,
)
ok((await txt('.counter-perend-chip.is-active')).replace(/\s+/g, '') === '6箭/组', '6 arrows per end active by default')
const plusBoxInitial = await page.locator('.counter-plus').boundingBox()
const viewportInitial = page.viewportSize()
ok(
  !!plusBoxInitial &&
    plusBoxInitial.y >= 0 &&
    plusBoxInitial.y + plusBoxInitial.height <= viewportInitial.height,
  `counter +1 button visible without scrolling on first screen (${JSON.stringify(plusBoxInitial)} in ${viewportInitial.height}px)`,
)
for (let i = 0; i < 3; i += 1) {
  await page.locator('.counter-plus').click()
  await page.waitForTimeout(70)
}
ok((await txt('.counter-value')) === '3', 'counter +1 three times = 3 groups')
ok((await txt('.counter-state-text')).includes('已自动保存'), 'counter autosave state shown')
ok((await txt('.counter-volume-value')) === '3 组 · 共 18 箭', '3 groups at 6 per end = 3 groups and 18 arrows')
await page.locator('.counter-perend-chip').filter({ hasText: '8' }).first().click()
await page.waitForTimeout(120)
ok((await txt('.counter-volume-value')) === '3 组 · 共 24 箭', 'switching to 8 arrows per end recalculates arrows = 24')
ok((await txt('.counter-volume-detail')).includes('每组 8 箭 · 共 24 箭'), 'volume detail updates arrows per end')
const counterInput = page.locator('.counter-page input').first()
await counterInput.fill('热身组')
await page.waitForTimeout(150)
await page.locator('.counter-plus').click()
await page.waitForTimeout(90)
ok((await txt('.counter-value')) === '4', 'counter increments groups after rename')
ok((await txt('.counter-board-label')) === '热身组 · 当前计数', 'counter name updates board label')
ok((await txt('.counter-volume-value')) === '4 组 · 共 32 箭', 'volume shows 4 groups and 32 arrows')
ok((await txt('.counter-volume-detail')).includes('每组 8 箭 · 共 32 箭 · 不计环数'), 'volume detail states no ring scoring')
ok((await txt('.counter-record-empty-title')) === '还没有手动保存的训练量', 'counter manual save empty state shown')
ok((await page.locator('.counter-archive-btn').count()) === 1, 'counter shows manual save button')
await shot('01b-counter')

await page.setViewportSize({ width: 320, height: 760 })
await page.waitForTimeout(250)
const counterOverflow = await layoutOverflow(
  '.counter-config, .counter-board, .counter-archive-btn, .counter-plus, .counter-action, .counter-record-empty',
)
ok(counterOverflow.length === 0, `counter fits 320px viewport (${JSON.stringify(counterOverflow)})`)
const plusBoxNarrow = await page.locator('.counter-plus').boundingBox()
ok(
  !!plusBoxNarrow && plusBoxNarrow.y + plusBoxNarrow.height <= 760,
  `counter +1 button visible without scrolling at 320px width (${JSON.stringify(plusBoxNarrow)})`,
)
await shot('01c-counter-320')
await page.setViewportSize({ width: 360, height: 640 })
await page.waitForTimeout(200)
const plusBoxSmall = await page.locator('.counter-plus').boundingBox()
ok(
  !!plusBoxSmall && plusBoxSmall.y + plusBoxSmall.height <= 640,
  `counter +1 button visible without scrolling on 360x640 (${JSON.stringify(plusBoxSmall)})`,
)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(200)

await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.counter-page .counter-plus')
ok((await txt('.counter-value')) === '4', 'counter groups persist after reload')
ok((await page.locator('.counter-page input').first().inputValue()) === '热身组', 'counter name persists after reload')
ok((await txt('.counter-perend-chip.is-active')).replace(/\s+/g, '') === '8箭/组', 'arrows-per-end persists after reload')
ok((await txt('.counter-volume-value')) === '4 组 · 共 32 箭', 'volume persists after reload')

await page.locator('.counter-action--minus').click()
await page.waitForTimeout(90)
ok((await txt('.counter-value')) === '3', 'counter -1 decrements to 3 groups')

await page.locator('.counter-action--reset').click()
await waitDialog(/清零计数器/)
ok((await dialogMessage()).includes('当前已计 3 组'), 'reset confirm shows current groups')
ok((await dialogMessage()).includes('共 24 箭') && (await dialogMessage()).includes('每组 8 箭'), 'reset confirm explains current volume')
await dialogButton('不清零')
await waitDialogClosed()
ok((await txt('.counter-value')) === '3', 'cancel reset keeps groups')

await page.locator('.counter-action--reset').click()
await waitDialog(/清零计数器/)
await dialogButton('确认清零')
await waitDialogClosed()
ok((await txt('.counter-value')) === '0', 'confirm reset sets groups to 0')
ok((await page.locator('.counter-page input').first().inputValue()) === '热身组', 'reset keeps counter name')
ok((await txt('.counter-state-text')).includes('已清零'), 'reset state text shown')
ok((await page.locator('.counter-record').count()) === 0, 'manual save list stays empty before saving')

await page.locator('.counter-plus').click()
await page.locator('.counter-plus').click()
await page.waitForTimeout(100)
ok((await txt('.counter-value')) === '2', 'counter can continue after reset')
await page.locator('.counter-page .topbar-back').click()
await page.waitForSelector('.home-page')
ok(
  (await txt('.tool-card.counter-card .tool-desc')) === '本次已计 2 组（16 箭）· 点此继续',
  'home counter entry reflects saved groups and arrows',
)
pass('home empty + standalone counter verified')

// ============================================================================
step('Rhythm training tool')
// ============================================================================
ok((await txt('.rhythm-card .tool-title')) === '节奏训练', 'home rhythm entry shown')
ok(
  (await txt('.rhythm-card .tool-desc')) === '固定节拍 · 动作 12 秒 / 恢复 6 秒 · 不计环数',
  'rhythm entry describes current plan without rings',
)
await page.locator('.rhythm-card').click()
await page.waitForSelector('.rhythm-page')
ok((await txt('.rhythm-page .topbar-title')) === '节奏训练', 'rhythm page title')
ok((await txt('.rhythm-config-title')) === '每箭动作', 'rhythm interval config shown by default')
ok((await texts('.rhythm-mode-tab')).join('|') === '固定节拍|分阶段|组间休息', 'rhythm offers three modes')
ok((await txt('.rhythm-plan-summary')) === '固定节拍 · 动作 12 秒 / 恢复 6 秒', 'rhythm plan summary matches default')
ok((await txt('.rhythm-ring-value')) === '18', 'rhythm idle monitor shows full action + recovery cycle')
ok((await txt('.rhythm-status-pill')) === '待开始', 'rhythm idle status shown')

// Interval mode: presets + custom + per-second cycle with recovery rest + pause / resume / end
await page.locator('.rhythm-preset-chip').filter({ hasText: '快' }).first().click()
await page.waitForTimeout(80)
ok((await txt('.rhythm-ring-value')) === '14', 'rhythm quick interval preset updates full cycle monitor')
await page.locator('.rhythm-preset-chip').filter({ hasText: '自定义' }).first().click()
await page.waitForTimeout(80)
ok((await page.locator('.rhythm-custom-row input').count()) === 1, 'rhythm custom interval input shown')
const rhythmIntervalInput = page.locator('.rhythm-custom-row input')
await rhythmIntervalInput.fill('30')
await rhythmIntervalInput.blur()
await page.waitForTimeout(100)
ok((await txt('.rhythm-ring-value')) === '36', 'rhythm custom interval commits changed seconds')
ok((await txt('.rhythm-plan-summary')) === '固定节拍 · 动作 30 秒 / 恢复 6 秒', 'rhythm plan summary reflects custom interval')
const rhythmBetweenInput = page.locator('.rhythm-between-input input')
await rhythmBetweenInput.fill('1')
await rhythmBetweenInput.blur()
await page.waitForTimeout(100)
ok((await rhythmBetweenInput.inputValue()) === '1', 'rhythm recovery rest input commits changed seconds')
ok((await txt('.rhythm-ring-value')) === '31', 'rhythm recovery rest updates full cycle monitor')
await rhythmIntervalInput.fill('3')
await rhythmIntervalInput.blur()
await page.waitForTimeout(100)
ok((await txt('.rhythm-ring-value')) === '4', 'rhythm short interval and recovery cycle set for live run')

await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(120)
ok((await txt('.rhythm-status-pill')) === '倒数准备', 'rhythm interval start shows countdown')
ok((await txt('.rhythm-ring-value')) === '3', 'rhythm countdown begins at 3')
await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-status-pill')) === '已暂停', 'rhythm pause during countdown works')
ok((await txt('.rhythm-ring-value')) === '3', 'rhythm paused countdown keeps remaining seconds')
await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-status-pill')) === '倒数准备', 'rhythm resume returns to countdown')
ok((await txt('.rhythm-primary-btn')) === '暂停', 'rhythm primary button shows pause while active')
ok((await txt('.rhythm-secondary-btn')) === '结束', 'rhythm secondary button ends session')
await page.waitForFunction(
  () => (document.querySelector('.rhythm-status-pill')?.textContent || '').includes('进行中'),
  undefined,
  { timeout: 6000 },
)
await page.waitForFunction(
  () => (document.querySelector('.rhythm-ring-label')?.textContent || '').includes('动作过程'),
  undefined,
  { timeout: 3000 },
)
ok((await txt('.rhythm-ring-label')) === '动作过程', 'rhythm interval run enters shooting action')
ok(
  (await page.locator('.rhythm-interval-strip .rhythm-stage-chip.is-active').innerText()).includes('动作过程'),
  'rhythm interval strip highlights action stage',
)
await page.waitForFunction(
  () => (document.querySelector('.rhythm-ring-label')?.textContent || '').includes('恢复休息'),
  undefined,
  { timeout: 5000 },
)
ok((await txt('.rhythm-ring-label')) === '恢复休息', 'rhythm interval run enters recovery rest after action')
ok(
  (await page.locator('.rhythm-interval-strip .rhythm-stage-chip.is-between.is-active').count()) === 1,
  'rhythm interval strip highlights recovery rest stage',
)
await page.waitForFunction(
  () => (document.querySelector('.rhythm-ring-label')?.textContent || '').includes('动作过程'),
  undefined,
  { timeout: 4000 },
)
ok((await txt('.rhythm-ring-label')) === '动作过程', 'rhythm interval loops back to next action')
await page.locator('.rhythm-secondary-btn').click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-status-pill')) === '待开始', 'rhythm end returns to idle')
await rhythmIntervalInput.fill('30')
await rhythmIntervalInput.blur()
await page.waitForTimeout(80)
await rhythmBetweenInput.fill('6')
await rhythmBetweenInput.blur()
await page.waitForTimeout(100)
ok((await txt('.rhythm-ring-value')) === '36', 'rhythm interval settings restore for later checks')

// Phases mode: presets + custom stage editor, first-round prepare only, recovery rest
await page.locator('.rhythm-mode-tab').filter({ hasText: '分阶段' }).click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-config-title')) === '阶段节奏', 'rhythm phases config shown')
ok((await txt('.rhythm-ring-value')) === '17', 'rhythm phases idle monitor shows per-arrow loop cycle')
ok((await page.locator('.rhythm-between-input input').inputValue()) === '6', 'rhythm recovery rest defaults to 6 seconds')
ok((await txt('.rhythm-config-note')) === '首轮 20 秒（含准备 3 秒）· 之后每箭 17 秒', 'rhythm phases config note separates first round and loop')
const rhythmPhasePresetLabels = await texts('.rhythm-phase-pill-name')
ok(
  rhythmPhasePresetLabels.join('|') === '准备·首轮|举弓|拉满|瞄准|松手|跟随',
  'rhythm phases preview lists six stages and marks first-only prepare',
)
await page.locator('.rhythm-preset-chip').filter({ hasText: '快节奏' }).first().click()
await page.waitForTimeout(80)
ok((await txt('.rhythm-ring-value')) === '13', 'rhythm fast phase preset updates loop seconds including recovery')
ok((await txt('.rhythm-config-note')) === '首轮 15 秒（含准备 2 秒）· 之后每箭 13 秒', 'rhythm fast preset first round includes prepare')
await page.locator('.rhythm-preset-chip').filter({ hasText: '自定义' }).first().click()
await page.waitForTimeout(80)
ok((await page.locator('.rhythm-phase-edit-row').count()) === 6, 'rhythm custom phase editor lists six rows')
const firstPhaseRow = page.locator('.rhythm-phase-edit-row').first()
const secondPhaseRow = page.locator('.rhythm-phase-edit-row').nth(1)
ok((await firstPhaseRow.locator('.rhythm-phase-edit-tag').innerText()) === '首轮', 'rhythm first prepare stage is tagged first-only')
await firstPhaseRow.locator('.rhythm-mini-btn').last().click()
await page.waitForTimeout(80)
ok((await firstPhaseRow.locator('.rhythm-phase-edit-sec').innerText()).includes('3 秒'), 'rhythm phase stepper increments prepare seconds')
ok((await txt('.rhythm-ring-value')) === '13', 'rhythm prepare edit only affects first round, not loop total')
ok((await txt('.rhythm-config-note')) === '首轮 16 秒（含准备 3 秒）· 之后每箭 13 秒', 'rhythm first-round total reflects prepare edit')
await secondPhaseRow.locator('.rhythm-mini-btn').last().click()
await page.waitForTimeout(80)
ok((await secondPhaseRow.locator('.rhythm-phase-edit-sec').innerText()).includes('2 秒'), 'rhythm phase stepper increments draw seconds')
ok((await txt('.rhythm-ring-value')) === '14', 'rhythm loop total updates after action stage edit')
await page.locator('.rhythm-between-row .rhythm-step-btn').last().click()
await page.waitForFunction(
  () => document.querySelector('.rhythm-between-input input')?.value === '7',
  undefined,
  { timeout: 2000 },
)
ok((await page.locator('.rhythm-between-input input').inputValue()) === '7', 'rhythm recovery rest stepper increments seconds')
ok((await txt('.rhythm-ring-value')) === '15', 'rhythm recovery rest adds to loop cycle')
await page.locator('.rhythm-between-row .rhythm-step-btn').first().click()
await page.waitForTimeout(80)
ok((await txt('.rhythm-ring-value')) === '14', 'rhythm recovery rest stepper decrements seconds')

await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(120)
ok((await txt('.rhythm-status-pill')) === '倒数准备', 'rhythm phases start shows countdown')
ok((await txt('.rhythm-plan-summary')) === '分阶段节奏 · 每箭 14 秒', 'rhythm phases summary reflects per-arrow loop')
const rhythmStageChips = await texts('.rhythm-stage-chip')
ok(
  rhythmStageChips.length === 7 &&
    rhythmStageChips[0].includes('准备') &&
    rhythmStageChips[0].includes('首轮') &&
    rhythmStageChips[6].includes('恢复休息'),
  'rhythm phase strip marks first-only prepare and appends recovery rest',
)
await page.waitForFunction(
  () => (document.querySelector('.rhythm-status-pill')?.textContent || '').includes('进行中'),
  undefined,
  { timeout: 6000 },
)
ok((await txt('.rhythm-ring-label')) === '准备', 'rhythm phases begin with first-round prepare')
ok(
  (await page.locator('.rhythm-stage-chip.is-active .rhythm-stage-name').innerText()) === '准备',
  'rhythm phase strip highlights first-round prepare',
)
await shot('01d-rhythm-phases')
await page.locator('.rhythm-secondary-btn').click()
await page.waitForTimeout(80)

// Rest mode: presets + custom + start/pause/restart
await page.locator('.rhythm-mode-tab').filter({ hasText: '组间休息' }).click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-config-title')) === '休息时长', 'rhythm rest config shown')
ok((await txt('.rhythm-ring-value')) === '02:00', 'rhythm rest default monitor shows 2 minutes')
await page.locator('.rhythm-preset-chip').filter({ hasText: '1 分钟' }).first().click()
await page.waitForTimeout(80)
ok((await txt('.rhythm-ring-value')) === '01:00', 'rhythm rest preset updates monitor')
await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(220)
ok((await txt('.rhythm-status-pill')) === '休息中', 'rhythm rest starts running')
ok((await txt('.rhythm-primary-btn')) === '暂停', 'rhythm rest shows pause control')
await page.locator('.rhythm-primary-btn').click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-status-pill')) === '已暂停', 'rhythm rest pauses')
await page.locator('.rhythm-secondary-btn').click()
await page.waitForTimeout(100)
ok((await txt('.rhythm-status-pill')) === '待开始', 'rhythm rest ends back to idle')
await page.locator('.rhythm-preset-chip').filter({ hasText: '自定义' }).first().click()
await page.waitForTimeout(80)
const rhythmRestInput = page.locator('.rhythm-custom-row input')
await rhythmRestInput.fill('90')
await rhythmRestInput.blur()
await page.waitForTimeout(100)
ok((await txt('.rhythm-ring-value')) === '01:30', 'rhythm custom rest seconds updates monitor')

// Sound toggle persists and does not require backend
const rhythmSoundToggle = page.locator('.rhythm-toggle').first()
ok((await rhythmSoundToggle.innerText()).includes('提示音') && (await rhythmSoundToggle.innerText()).includes('开'), 'rhythm sound toggle defaults on')
await rhythmSoundToggle.click()
await page.waitForTimeout(100)
ok((await rhythmSoundToggle.innerText()).includes('关'), 'rhythm sound toggle can turn off')
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.rhythm-page')
ok((await txt('.rhythm-plan-summary')) === '组间休息 · 01:30', 'rhythm settings persist after reload')
ok((await page.locator('.rhythm-toggle').first().innerText()).includes('关'), 'rhythm sound setting persists after reload')
await shot('01d-rhythm-rest')

await page.setViewportSize({ width: 320, height: 760 })
await page.waitForTimeout(250)
const rhythmOverflow = await layoutOverflow(
  '.rhythm-intro, .rhythm-modes, .rhythm-config, .rhythm-monitor, .rhythm-toggles',
)
ok(rhythmOverflow.length === 0, `rhythm page fits 320px viewport (${JSON.stringify(rhythmOverflow)})`)
await page.locator('.rhythm-mode-tab').filter({ hasText: '分阶段' }).click()
await page.waitForTimeout(100)
const rhythmPhasesOverflow = await layoutOverflow(
  '.rhythm-intro, .rhythm-modes, .rhythm-config, .rhythm-between-row, .rhythm-monitor, .rhythm-toggles',
)
ok(
  rhythmPhasesOverflow.length === 0,
  `rhythm phases custom editor fits 320px viewport (${JSON.stringify(rhythmPhasesOverflow)})`,
)
await page.locator('.rhythm-mode-tab').filter({ hasText: '固定节拍' }).click()
await page.waitForTimeout(100)
await shot('01e-rhythm-320')
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(200)
await page.locator('.rhythm-page .topbar-back').click()
await page.waitForSelector('.home-page')
ok(
  (await txt('.rhythm-card .tool-desc')) === '固定节拍 · 动作 30 秒 / 恢复 6 秒 · 不计环数',
  'home rhythm entry reflects saved custom plan',
)
pass('rhythm training tool verified')

// ============================================================================
step('New session page + preset selection')
// ============================================================================
await page.locator('.hero-btn').click()
await page.waitForSelector('.new-page .preset-row')
ok((await page.locator('input').first().inputValue()) === '70m 室外训练', 'default preset name loaded')
ok((await page.locator('.preset-card.is-active').innerText()).includes('70m 标准'), 'default preset 70m active')
await shot('02-new-session-default')
await shotFull('02-new-session-full')

// Distance order, new bow, new faces, and face recommendation following distance
const distanceChipTexts = await texts('.distance-chips .chip')
ok(
  JSON.stringify(distanceChipTexts) === JSON.stringify(['10m', '18m', '30m', '50m', '70m']),
  `distance chips ordered near to far (${distanceChipTexts.join(', ')})`,
)
const bowChipTexts = (await fieldByLabel('弓种').locator('.chip').allTextContents()).map(norm)
ok(
  JSON.stringify(bowChipTexts) === JSON.stringify(['反曲弓', '复合弓', '光弓', '传统弓', '美猎']),
  `bow chips include 美猎 (${bowChipTexts.join(', ')})`,
)
await fieldByLabel('弓种').locator('.chip', { hasText: '美猎' }).click()
await page.waitForTimeout(150)
ok((await fieldByLabel('弓种').locator('.chip.is-active').innerText()).includes('美猎'), '美猎 is selectable')
ok((await txt('.form-status-value')) === '自定义组合', 'choosing 美猎 switches to custom setup')
ok((await page.locator('input').first().inputValue()) === '美猎 · 70m 训练', 'auto name uses 美猎')

const faceNames = await faceChipNames()
ok(
  JSON.stringify(faceNames) ===
    JSON.stringify(['122cm 全环', '80cm 全环', '80cm 半环', '60cm 半环', '40cm 全环', '40cm 三联']),
  `face chips include new half-ring and triple faces (${faceNames.join(', ')})`,
)
ok((await activeFaceName()) === '122cm 全环', '70m preset auto-selects 122cm full face')
ok(
  JSON.stringify(await texts('.face-chip .face-chip-badge')) === JSON.stringify(['首选', '推荐']),
  '70m shows 首选 on 122cm and 推荐 on 80cm full',
)

const RECOMMENDED_PRIMARY = [
  ['10m', '122cm 全环', 2],
  ['18m', '40cm 全环', 3],
  ['30m', '80cm 全环', 3],
  ['50m', '80cm 半环', 3],
  ['70m', '122cm 全环', 2],
]
for (const [distanceText, expectedFace, badgeCount] of RECOMMENDED_PRIMARY) {
  await page.locator('.distance-chips .chip', { hasText: distanceText }).click()
  await page.waitForTimeout(140)
  ok((await activeFaceName()) === expectedFace, `${distanceText} auto-selects ${expectedFace}`)
  ok(
    (await page.locator('.face-chip .face-chip-badge').count()) === badgeCount,
    `${distanceText} shows ${badgeCount} recommended face badges`,
  )
  ok((await page.locator('.face-reco.is-off').count()) === 0, `${distanceText} recommendation hint is active`)
}

await page.locator('.distance-chips .chip', { hasText: '30m' }).click()
await page.waitForTimeout(140)
ok((await txt('.face-reco-text')).includes('80cm 半环、60cm 半环'), '30m hint lists both half-ring faces')
ok(
  (await texts('.face-chip .face-chip-badge')).join(',') === '首选,推荐,推荐',
  '30m marks 80cm full as 首选 and both half-ring faces as 推荐',
)

const faceField = fieldByLabel('靶面')
await faceField.locator('.chip', { hasText: '60cm 半环' }).click()
await page.waitForTimeout(140)
ok((await activeFaceName()) === '60cm 半环', '60cm half face selectable at 30m')
ok((await page.locator('.face-reco.is-off').count()) === 0, 'recommended secondary face is not marked off-recommendation')
ok((await txt('.face-reco-text')).includes('当前为推荐靶面'), 'secondary face hint explains it is recommended')

await faceField.locator('.chip', { hasText: '122cm 全环' }).click()
await page.waitForTimeout(140)
ok((await activeFaceName()) === '122cm 全环', '122cm full selectable manually at 30m')
ok((await page.locator('.face-reco.is-off').count()) === 1, 'manual off-recommendation face flagged')
ok((await txt('.face-reco-text')).includes('不在30m 左右常用靶面'), 'off-recommendation hint explains mismatch')

await page.locator('.distance-chips .chip', { hasText: '50m' }).click()
await page.waitForTimeout(140)
ok((await activeFaceName()) === '80cm 半环', 'changing distance resets manual face to new primary')
ok((await page.locator('.face-reco.is-off').count()) === 0, 'recommendation hint resets after distance change')

const distanceInput = page.locator('.distance-custom input')
await distanceInput.fill('45')
await page.waitForTimeout(180)
ok((await activeFaceName()) === '80cm 半环', 'custom 45m auto-selects 80cm half')
ok((await page.locator('.distance-custom.is-active').count()) === 1, 'custom distance shows active state')
ok((await txt('.face-reco-text')).includes('50m 左右常用靶面'), 'custom distance shows its recommendation bucket')

await distanceInput.fill('999')
await page.waitForTimeout(150)
ok((await txt('.field-error')).includes('1–150'), 'invalid custom distance shows range error')
ok((await page.locator('.face-chip .face-chip-badge').count()) === 0, 'invalid distance hides face recommendations')

await page.locator('.preset-card', { hasText: '30m 练习' }).click()
await page.waitForTimeout(200)
ok((await page.locator('input').first().inputValue()) === '30m 日常练习', 'preset click updates name')
ok((await fieldByLabel('弓种').locator('.chip.is-active').innerText()).includes('反曲弓'), 'preset restores bow')
ok((await activeFaceName()) === '80cm 全环', 'preset restores recommended face')

await page.setViewportSize({ width: 320, height: 760 })
await page.waitForTimeout(250)
const newPageOverflow = await layoutOverflow(
  '.face-chip, .distance-chips .chip, .distance-custom, .face-reco, .plan-card',
)
ok(newPageOverflow.length === 0, `new-session chips fit 320px viewport (${JSON.stringify(newPageOverflow)})`)
await shotFull('02b-new-session-320-full')
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(250)
const planA = await texts('.plan-value')
ok(JSON.stringify(planA) === JSON.stringify(['5 组 × 6 箭', '30 箭', '300 环']), `plan summary correct (${planA.join(' | ')})`)
pass('preset 30m practice selected; new catalog and face recommendation verified')

// ============================================================================
step('Scoring: session A (practice-30)')
// ============================================================================
await page.locator('.dock .btn-primary').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.topbar-title')) === '30m 日常练习', 'scoring topbar shows session name')
ok((await page.locator('.end-chip').count()) === 5, '5 end chips rendered')
ok((await page.locator('.slots .slot').count()) === 6, '6 arrow slots rendered')
ok((await page.locator('.keypad .key').count()) === 12, '12 score keys rendered')

// End 1: X,10,10,9,8,M = 47
for (const key of ['X', '10', '10', '9', '8']) await clickKey(key)
ok((await page.locator('.next-bar').count()) === 0, 'next bar hidden before end completes')
await clickKey('M')
await page.waitForSelector('.next-bar')
ok((await scoringTotal()) === '47', 'end 1 subtotal 47')
ok((await page.locator('.keypad.is-disabled').count()) === 1, 'keypad locked when end full')
ok((await txt('.next-bar-text')).includes('本组已记满'), 'end complete banner shown')
const statsAfterEnd1 = await texts('.score-stat-value')
ok(JSON.stringify(statsAfterEnd1) === JSON.stringify(['1', '3', '7.83']), `header stats after end 1 (${statsAfterEnd1.join(', ')})`)
await shot('03-scoring-end1-complete')

// Edit slot 1: X -> 9, then undo
await page.locator('.slots .slot').nth(0).click()
await page.waitForTimeout(150)
ok((await txt('.hint-text')).includes('正在修改第 1 箭'), 'edit hint shown after tapping filled slot')
ok((await page.locator('.keypad.is-disabled').count()) === 0, 'keypad unlocked while editing')
await shot('04-scoring-editing')
await clickKey('9')
ok((await scoringTotal()) === '46', 'score becomes 46 after editing X to 9')
ok((await page.locator('.slots .slot.is-x').count()) === 0, 'X marker removed after edit')
await page.locator('.undo-btn').click()
await page.waitForTimeout(120)
ok((await scoringTotal()) === '47', 'undo restores score 47')
ok((await page.locator('.slots .slot.is-x').count()) === 1, 'undo restores X slot')
pass('end 1 scoring, editing, undo verified')

// End 2: 10,10,9,9,8,8 = 54
await page.locator('.next-bar-btn').click()
await page.waitForTimeout(200)
ok((await txt('.board-title')) === '第 2 组', 'advanced to end 2')
for (const key of ['10', '10', '9', '9', '8', '8']) await clickKey(key)
ok((await scoringTotal()) === '101', 'total is 101 after end 2')
await waitSaved()
ok((await txt('.save-status-text')) === '已自动保存', 'save status shows saved')

// Reload to verify persistence + resume
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.scoring-page .score-card')
await page.waitForTimeout(350)
ok((await txt('.topbar-title')) === '30m 日常练习', 'session name persisted after reload')
ok((await txt('.board-title')) === '第 3 组', 'resumed at first incomplete end (end 3)')
ok((await scoringTotal()) === '101', 'score persisted after reload')
ok((await txt('.score-meta')).includes('已记 12 / 30 箭'), 'recorded arrows persisted after reload')
ok((await page.locator('.keypad.is-disabled').count()) === 0, 'keypad active on empty end 3')
pass('reload recovery verified')

// Ends 3-5
// End 3: X,X,X,10,9,8 = 57
for (const key of ['X', 'X', 'X', '10', '9', '8']) await clickKey(key)
ok((await scoringTotal()) === '158', 'total is 158 after end 3')
await page.locator('.next-bar-btn').click()
await page.waitForTimeout(200)

// End 4: 10,9,8,7,6,5 = 45
for (const key of ['10', '9', '8', '7', '6', '5']) await clickKey(key)
ok((await scoringTotal()) === '203', 'total is 203 after end 4')
await page.locator('.next-bar-btn').click()
await page.waitForTimeout(200)

// End 5: six 9s = 54
for (const key of ['9', '9', '9', '9', '9']) await clickKey(key)
await clickKey('9')
ok((await scoringTotal()) === '257', 'total is 257 after end 5')
await waitText('.next-bar-text', /全部组已记满/)
await shot('05-scoring-all-complete')
await page.locator('.next-bar-btn').click()
await page.waitForSelector('.result-page .result-shell')
await page.waitForSelector('.result-banner')
ok((await txt('.hero-score-value')) === '257', 'result hero total 257')
ok((await txt('.result-banner-text')).includes('训练完成'), 'result fresh banner shown')
ok((await page.locator('.status-pill').first().textContent()).trim() === '已完成', 'result status pill 已完成')
const metricsA = await texts('.metric-value')
ok(JSON.stringify(metricsA) === JSON.stringify(['8.57', '4', '10', '33.3%']), `result metrics A (${metricsA.join(', ')})`)
ok((await page.locator('.end-best').count()) === 1, 'exactly one best end marked')
ok(norm(await page.locator('.end-row', { hasText: '最佳组' }).locator('.end-no').textContent()) === '第 3 组', 'best end is end 3')
const ringA = await readRingCounts()
ok(ringA['10'] === 10 && ringA['9'] === 11 && ringA['8'] === 5 && ringA['7'] === 1 && ringA['M'] === 1, `ring distribution A (${JSON.stringify(ringA)})`)
ok((await page.locator('.end-row').count()) === 5, '5 end rows in result detail')
ok((await txt('.result-banner-text')).indexOf('个人最佳') === -1, 'first counted session does not claim personal best')
await shot('06-result-complete')
await shotFull('06-result-complete-full')
pass('session A finished, result page verified')

// ============================================================================
step('Home overview after session A')
// ============================================================================
await page.locator('.result-secondary-btn', { hasText: '返回首页' }).click()
await page.waitForSelector('.home-page')
ok((await overviewValue('训练次数')) === '1', 'overview sessions = 1')
ok((await overviewValue('累计箭数')) === '30', 'overview arrows = 30')
ok((await overviewValue('平均箭值')) === '8.57', 'overview average = 8.57')
ok((await overviewValue('10+ 命中率')) === '33.3%', 'overview 10+ rate = 33.3%')
ok((await page.locator('.session-row').count()) === 1, 'one recent session shown')
ok((await txt('.session-name')) === '30m 日常练习', 'recent session name')
ok((await txt('.session-score-value')) === '257', 'recent session score 257')
await shot('07-home-after-session-a')
pass('home overview updated')

// ============================================================================
step('Session B: start indoor-18, record 1 arrow, exit & resume')
// ============================================================================
await page.locator('.hero-btn').click()
await page.waitForSelector('.new-page .preset-row')
await page.locator('.preset-card', { hasText: '18m 室内' }).click()
await page.waitForTimeout(200)
const planB = await texts('.plan-value')
ok(JSON.stringify(planB) === JSON.stringify(['20 组 × 3 箭', '60 箭', '600 环']), `plan summary B (${planB.join(' | ')})`)
ok((await page.locator('input').first().inputValue()) === '18m 室内训练', 'name follows preset B')
await page.locator('.dock .btn-primary').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await page.locator('.end-chip').count()) === 20, '20 ends for indoor session')
ok((await page.locator('.slots .slot').count()) === 3, '3 slots per end for indoor session')
await clickKey('10')
ok((await scoringTotal()) === '10', 'session B total 10')
await waitSaved()

// Back -> cancel -> still on scoring
await page.locator('.topbar-back').click()
await waitDialog(/先离开记分台/)
await dialogButton('继续记分')
await waitDialogClosed()
ok((await page.locator('.scoring-page .score-card').count()) === 1, 'cancel keeps user on scoring page')

// Back -> confirm exit
await page.locator('.topbar-back').click()
await waitDialog(/先离开记分台/)
await dialogButton('退出记分台')
await page.waitForSelector('.home-page .hero-card')
ok((await txt('.hero-title')) === '继续这一场', 'home hero switches to continue mode')
ok((await txt('.hero-desc')).includes('18m 室内训练 · 已记 1 / 60 箭'), 'home hero shows active progress')
ok((await txt('.hero-btn')).includes('继续训练'), 'home CTA becomes 继续训练')
ok((await overviewValue('训练次数')) === '1', 'active session not counted in overview')
await shot('08-home-active')
await shotFull('08-home-active-full')
pass('active session exit + home continue state verified')

// ============================================================================
step('Session C: start new while active -> confirm ends B -> all 9s')
// ============================================================================
await page.locator('.hero-secondary').click()
await page.waitForSelector('.new-page .preset-row')
ok((await page.locator('.active-banner').count()) === 1, 'active banner shown on new-session page')
ok((await txt('.active-banner')).includes('18m 室内训练'), 'active banner names ongoing session')
ok((await txt('.active-banner')).includes('已记 1 / 60 箭'), 'active banner shows progress')
await shot('09-new-session-with-active')

// Default preset on entering new-session from fresh state: lastSetup was saved as indoor-18
ok((await page.locator('input').first().inputValue()) === '18m 室内训练', 'remembered last setup (indoor-18)')
await page.locator('.preset-card', { hasText: '30m 练习' }).click()
await page.waitForTimeout(200)
const nameInput = page.locator('input').first()
await nameInput.fill('午间稳定练习')
await page.waitForTimeout(120)
ok((await nameInput.inputValue()) === '午间稳定练习', 'custom name typed')
await page.locator('.dock .btn-primary').click()
await waitDialog(/开始新训练/)
ok((await dialogMessage()).includes('18m 室内训练'), 'switch confirm mentions old session')
await dialogButton('结束旧训练并开始')
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.topbar-title')) === '午间稳定练习', 'new session C active with custom name')

for (let end = 0; end < 5; end += 1) {
  for (let arrow = 0; arrow < 6; arrow += 1) await clickKey('9')
  if (end < 4) {
    await page.locator('.next-bar-btn').click()
    await page.waitForTimeout(180)
  }
}
ok((await scoringTotal()) === '270', 'session C total 270')
await waitText('.next-bar-text', /全部组已记满/)
await page.locator('.next-bar-btn').click()
await page.waitForSelector('.result-page .result-shell')
ok((await txt('.hero-score-value')) === '270', 'result C hero total 270')
ok((await txt('.result-banner-text')).includes('刷新个人最佳平均箭值'), 'fresh banner reports new personal best')
const metricsC = await texts('.metric-value')
ok(JSON.stringify(metricsC) === JSON.stringify(['9.00', '0', '0', '0%']), `result metrics C (${metricsC.join(', ')})`)
await shot('10-result-c')
pass('session C completed with personal-best banner')

// ============================================================================
step('Home + history after sessions A/B/C')
// ============================================================================
await page.locator('.result-secondary-btn', { hasText: '返回首页' }).click()
await page.waitForSelector('.home-page')
ok((await overviewValue('训练次数')) === '2', 'counted sessions = 2 (partial B excluded)')
ok((await overviewValue('累计箭数')) === '60', 'counted arrows = 60')
ok((await overviewValue('平均箭值')) === '8.78', 'overview average = 8.78')
ok((await overviewValue('10+ 命中率')) === '16.7%', 'overview 10+ rate = 16.7%')
ok((await page.locator('.session-row').count()) === 3, 'three recent sessions listed')
ok((await txt('.session-name')) === '午间稳定练习', 'most recent session first')
ok((await page.locator('.status-pill').first().textContent()).trim() === '已完成', 'recent first status complete')
const homeStatuses = (await texts('.session-row .status-pill')).join(',')
ok(homeStatuses === '已完成,提前结束,已完成', `recent statuses order (${homeStatuses})`)
await shot('11-home-three-sessions')

await tab('记录')
await page.waitForSelector('.history-page .history-card')
ok((await page.locator('.history-card').count()) === 3, 'history lists 3 records')
const chipCounts = await readHistoryChipCounts()
ok(chipCounts['全部'] === 3 && chipCounts['已完成'] === 2 && chipCounts['提前结束'] === 1 && chipCounts['进行中'] === 0, `history filter counts (${JSON.stringify(chipCounts)})`)
ok((await txt('.history-card-name')) === '午间稳定练习', 'history first card name')
await shot('12-history-three')

await page.locator('.history-chip', { hasText: '已完成' }).click()
await page.waitForTimeout(200)
ok((await page.locator('.history-card').count()) === 2, 'completed filter shows 2 cards')
await page.locator('.history-chip', { hasText: '提前结束' }).click()
await page.waitForTimeout(200)
ok((await page.locator('.history-card').count()) === 1, 'partial filter shows 1 card')
ok((await txt('.history-card-name')) === '18m 室内训练', 'partial card is indoor session B')
await page.locator('.history-card').first().click()
await page.waitForSelector('.result-page .result-shell')
ok((await page.locator('.status-pill').first().textContent()).trim() === '提前结束', 'partial result status pill')
ok((await page.locator('.notice-card').count()) === 1, 'partial notice shown on result')
ok((await txt('.notice-text')).includes('不会计入统计'), 'partial notice explains exclusion')
ok((await txt('.hero-score-value')) === '10', 'partial result shows recorded score 10')
ok((await page.locator('.result-banner').count()) === 0, 'no fresh banner for partial opened from history')
await shot('13-result-partial')
await page.locator('.topbar-back').click()
await page.waitForSelector('.history-page')
pass('home + history list, filters, partial result verified')

// ============================================================================
step('Stats (2 counted sessions)')
// ============================================================================
await tab('统计')
await page.waitForSelector('.stats-page .stat-hero')
ok((await txt('.stat-hero-value')) === '8.78', 'stats hero average 8.78')
const sideEarly = await texts('.stat-hero-side-value')
ok(JSON.stringify(sideEarly) === JSON.stringify(['16.7%', '4']), `stats hero side (${sideEarly.join(', ')})`)
ok((await txt('.stat-hero-foot')).includes('合计 527 环'), 'stats hero total 527')

const miniEarly = {}
for (const card of await page.locator('.mini-card').all()) {
  const label = norm(await card.locator('.mini-label').textContent())
  miniEarly[label] = {
    value: norm(await card.locator('.mini-value').textContent()),
    note: (await card.locator('.mini-note').count()) ? norm(await card.locator('.mini-note').textContent()) : '',
  }
}
ok(miniEarly['训练场次'].value === '2', 'mini sessions = 2')
ok(miniEarly['累计箭数'].value === '60', 'mini arrows = 60')
ok(miniEarly['最佳单场平均'].value === '9.00' && miniEarly['最佳单场平均'].note === '午间稳定练习', 'mini best session average 9.00')
ok(miniEarly['最佳单组'].value === '57', 'mini best end 57')

ok((await page.locator('.momentum-card').count()) === 0, 'momentum hidden with < 6 samples')
ok((await txt('.hint-card-text')).includes('再完成 4 场'), 'momentum hint asks for 4 more sessions')
ok((await page.locator('.trend-col').count()) === 2, 'trend shows 2 bars')
const trendValuesEarly = await texts('.trend-bar-value')
ok(trendValuesEarly[trendValuesEarly.length - 1] === '9.00', 'latest trend bar value 9.00')
ok((await txt('.trend-bar-value.is-latest')) === '9.00', 'latest trend bar highlighted')
const ringEarly = await readRingCounts()
ok(ringEarly['10'] === 10 && ringEarly['9'] === 41 && ringEarly['8'] === 5 && ringEarly['M'] === 1, `stats ring counts early (${JSON.stringify(ringEarly)})`)
ok((await page.locator('.top-row').count()) === 2, 'top sessions shows 2 rows')
ok((await txt('.top-name')) === '午间稳定练习', 'top session ranked first')
ok((await page.locator('.filter-row').count()) === 0, 'single-option filters hidden')
await shot('14-stats-early')
pass('early stats verified')

// ============================================================================
step('Settings + exports')
// ============================================================================
await tab('设置')
await page.waitForSelector('.settings-page .appearance-grid')
ok((await page.locator('.appearance-card.is-active').count()) === 1, 'one appearance active')
ok((await txt('.appearance-card.is-active .appearance-name')) === '浅色', 'light appearance is default')
ok((await page.locator('.switch.is-on').count()) === 1, 'haptics switch on by default')
const backupNoteBefore = await norm(await page.locator('.section', { hasText: '数据备份与导出' }).locator('.section-sub').textContent())
ok(backupNoteBefore.includes('本机现有 3 条训练记录'), `backup section note (${backupNoteBefore})`)
await shot('15-settings-light')
await shotFull('15-settings-light-full')

// Export JSON
const [jsonDownload] = await Promise.all([
  page.waitForEvent('download'),
  page.locator('.setting-row--tap', { hasText: '导出 JSON 备份' }).click(),
])
const jsonName = jsonDownload.suggestedFilename()
ok(/^shihuanji-backup-\d{8}-\d{4}\.json$/.test(jsonName), `JSON filename (${jsonName})`)
const jsonFile = path.join(ARTIFACT_DIR, jsonName)
await jsonDownload.saveAs(jsonFile)
const exported = JSON.parse(await readFile(jsonFile, 'utf8'))
ok(exported.app === 'shihuanji' && exported.schemaVersion === 1, 'exported JSON envelope valid')
ok(Array.isArray(exported.sessions) && exported.sessions.length === 3, 'exported JSON contains 3 sessions')
ok(exported.sessions.some((session) => session.config.name === '午间稳定练习'), 'exported JSON contains custom session')

// Export CSV
const [csvDownload] = await Promise.all([
  page.waitForEvent('download'),
  page.locator('.setting-row--tap', { hasText: '导出 CSV 明细' }).click(),
])
const csvName = csvDownload.suggestedFilename()
ok(/^shihuanji-records-\d{8}-\d{4}\.csv$/.test(csvName), `CSV filename (${csvName})`)
const csvFile = path.join(ARTIFACT_DIR, csvName)
await csvDownload.saveAs(csvFile)
const csvText = await readFile(csvFile, 'utf8')
ok(csvText.charCodeAt(0) === 0xfeff, 'CSV starts with UTF-8 BOM')
const csvLines = csvText.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
ok(csvLines[0].startsWith('训练名称,训练ID,开始时间'), 'CSV header correct')
ok(csvLines.length === 62, `CSV has header + 61 arrow rows (got ${csvLines.length})`)
ok(csvText.includes('午间稳定练习'), 'CSV contains session name')
ok(csvLines.filter((line) => line.endsWith(',是')).length === 4, 'CSV marks exactly 4 X arrows for session A')
pass('JSON and CSV exports verified')

// ============================================================================
step('Import backup: merge, duplicate, invalid')
// ============================================================================
async function importFile(filePath) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('.setting-row--tap', { hasText: '导入 JSON 备份' }).click(),
  ])
  await chooser.setFiles(filePath)
}

await importFile(backupPath)
await waitDialog(/导入这份备份/)
const importMsg = await dialogMessage()
ok(importMsg.includes('8 条有效训练记录'), 'import confirm counts 8 valid sessions')
ok(importMsg.includes('seeds.json'), 'import confirm shows filename')
await shot('16-import-confirm')
await dialogButton('合并导入')
await waitDialog(/导入完成/)
const importedMsg = await dialogMessage()
ok(/新增 8 条，更新 0 条，跳过 0 条/.test(importedMsg), `import summary first time (${importedMsg})`)
await dialogButton('好的')
await waitDialogClosed()
const backupNoteAfter = await norm(await page.locator('.section', { hasText: '数据备份与导出' }).locator('.section-sub').textContent())
ok(backupNoteAfter.includes('本机现有 11 条训练记录'), `backup section note after import (${backupNoteAfter})`)

// Duplicate import -> all skipped
await importFile(backupPath)
await waitDialog(/导入这份备份/)
await dialogButton('合并导入')
await waitDialog(/导入完成/)
const dupMsg = await dialogMessage()
ok(/新增 0 条，更新 0 条，跳过 8 条/.test(dupMsg), `duplicate import skipped (${dupMsg})`)
await dialogButton('好的')
await waitDialogClosed()

// Invalid backup
await importFile(invalidBackupPath)
await waitDialog(/无法导入这个文件/)
const invalidMsg = await dialogMessage()
ok(invalidMsg.includes('这不是十环记的备份文件'), `invalid import message (${invalidMsg})`)
await dialogButton('好的')
await waitDialogClosed()
ok((await page.locator('.sheet-root').count()) === 0, 'dialogs closed after invalid import')
pass('backup import merge / duplicate / invalid flows verified')

// ============================================================================
step('Seeded data: home + full stats + filters')
// ============================================================================
await tab('首页')
await page.waitForSelector('.home-page .overview-grid')
ok((await txt('.tool-card.counter-card .tool-desc')) === '本次已计 2 组（16 箭）· 点此继续', 'counter summary persists across flows')
ok((await overviewValue('训练次数')) === '10', 'overview sessions = 10 after import')
ok((await overviewValue('累计箭数')) === '180', 'overview arrows = 180 after import')
ok((await overviewValue('平均箭值')) === '8.47', 'overview average = 8.47 after import')
ok((await overviewValue('10+ 命中率')) === '9.4%', 'overview 10+ rate = 9.4% after import')
await shot('17-home-full')
await shotFull('17-home-full-page')

await tab('统计')
await page.waitForSelector('.stats-page .stat-hero')
ok((await txt('.stat-hero-value')) === '8.47', 'full stats average 8.47')
const sideFull = await texts('.stat-hero-side-value')
ok(JSON.stringify(sideFull) === JSON.stringify(['9.4%', '6']), `full stats hero side (${sideFull.join(', ')})`)
ok((await txt('.stat-hero-foot')).includes('合计 1524 环'), 'full stats total 1524')
const miniFull = {}
for (const card of await page.locator('.mini-card').all()) {
  const label = norm(await card.locator('.mini-label').textContent())
  miniFull[label] = {
    value: norm(await card.locator('.mini-value').textContent()),
    note: (await card.locator('.mini-note').count()) ? norm(await card.locator('.mini-note').textContent()) : '',
  }
}
ok(miniFull['训练场次'].value === '10', 'full mini sessions 10')
ok(miniFull['累计箭数'].value === '180', 'full mini arrows 180')
ok(miniFull['最佳单场平均'].value === '9.08' && miniFull['最佳单场平均'].note === '18m 室内训练', `full mini best session (${JSON.stringify(miniFull['最佳单场平均'])})`)
ok(miniFull['最佳单组'].value === '57', 'full mini best end 57')

// Momentum
ok((await page.locator('.momentum-card.is-up').count()) === 1, 'momentum card shown with upward trend')
const momentumValues = await texts('.momentum-value')
ok(JSON.stringify(momentumValues) === JSON.stringify(['7.67', '8.83']), `momentum values (${momentumValues.join(', ')})`)
ok((await txt('.momentum-delta')) === '+1.17', 'momentum delta +1.17')
ok((await txt('.momentum-note-text')).includes('每箭高 +1.17 环'), 'momentum note text')

// Trend
ok((await page.locator('.trend-col').count()) === 8, 'trend shows last 8 sessions')
const trendValues = await texts('.trend-bar-value')
ok(trendValues[trendValues.length - 1] === '9.00', 'trend last bar 9.00')
ok(trendValues.includes('8.57'), 'trend includes session A 8.57')

// Rings
const ringFull = await readRingCounts()
ok(
  ringFull['10'] === 17 && ringFull['9'] === 84 && ringFull['8'] === 59 && ringFull['7'] === 13 &&
    ringFull['6'] === 5 && ringFull['5'] === 1 && ringFull['4'] === 0 && ringFull['M'] === 1,
  `full ring counts (${JSON.stringify(ringFull)})`,
)

// Top sessions
ok((await page.locator('.top-row').count()) === 3, 'top sessions limited to 3')
const topNames = await texts('.top-name')
ok(topNames[0] === '18m 室内训练' && topNames[1] === '午间稳定练习', `top session order (${topNames.join(' > ')})`)
ok((await txt('.top-row .top-score-avg')) === '9.08', 'top session average 9.08')

// Filter options present
const filterRows = await texts('.filter-row .filter-label')
ok(JSON.stringify(filterRows) === JSON.stringify(['弓种', '距离', '靶面']), `filter rows (${filterRows.join(', ')})`)
await shot('18-stats-full')
await shotFull('18-stats-full-page')

// Filter: compound
await page.locator('.filter-row', { hasText: '弓种' }).locator('.filter-chip', { hasText: '复合' }).click()
await page.waitForTimeout(350)
ok((await txt('.stat-hero-value')) === '7.67', 'compound filter average 7.67')
const sideCompound = await texts('.stat-hero-side-value')
ok(JSON.stringify(sideCompound) === JSON.stringify(['5.6%', '0']), `compound filter side (${sideCompound.join(', ')})`)
ok((await txt('.stat-hero-foot')).includes('合计 276 环'), 'compound filter total 276')
const footCompound = await texts('.stat-hero-foot-text')
ok(footCompound[0] === '复合弓 · 全部距离 · 全部靶面', `filter summary reflects compound combo (${JSON.stringify(footCompound)})`)
ok((await txt('.hint-card-text')).includes('再完成 3 场'), 'compound momentum hint asks 3 more')
ok((await page.locator('.trend-col').count()) === 3, 'compound trend has 3 bars')
const miniCompound = {}
for (const card of await page.locator('.mini-card').all()) {
  const label = norm(await card.locator('.mini-label').textContent())
  miniCompound[label] = norm(await card.locator('.mini-value').textContent())
}
ok(miniCompound['训练场次'] === '3' && miniCompound['累计箭数'] === '36' && miniCompound['最佳单场平均'] === '8.00', `compound mini values (${JSON.stringify(miniCompound)})`)
await shot('19-stats-filter-compound')

// Reset then filter distance 70m
await page.locator('.filter-reset').click()
await page.waitForTimeout(300)
ok((await txt('.stat-hero-value')) === '8.47', 'reset filter restores 8.47')
await page.locator('.filter-row', { hasText: '距离' }).locator('.filter-chip', { hasText: '70m' }).click()
await page.waitForTimeout(350)
ok((await txt('.stat-hero-value')) === '8.50', '70m filter average 8.50')
const side70 = await texts('.stat-hero-side-value')
ok(JSON.stringify(side70) === JSON.stringify(['0%', '0']), `70m filter side (${side70.join(', ')})`)
const foot70 = await texts('.stat-hero-foot-text')
ok(foot70[0] === '全部弓种 · 70m · 全部靶面', `filter summary reflects 70m filter (${JSON.stringify(foot70)})`)
ok((await txt('.hint-card-text')).includes('再完成 2 场'), '70m momentum hint asks 2 more')
ok((await page.locator('.trend-col').count()) === 4, '70m trend has 4 bars')
await page.locator('.filter-reset').click()
await page.waitForTimeout(300)
ok((await txt('.stat-hero-value')) === '8.47', 'reset restores full average')
pass('seeded stats, momentum, trend, rings and filters verified')

// ============================================================================
step('Session D: early finish flow')
// ============================================================================
await tab('首页')
await page.locator('.hero-btn').click()
await page.waitForSelector('.new-page .preset-row')
await page.locator('.preset-card', { hasText: '10m 入门' }).click()
await page.waitForTimeout(200)
await page.locator('input').first().fill('临时加练')
await page.waitForTimeout(120)
await page.locator('.dock .btn-primary').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.topbar-title')) === '临时加练', 'session D started')
ok((await page.locator('.end-chip').count()) === 6, 'session D has 6 ends')
await clickKey('9')
ok((await scoringTotal()) === '9', 'session D total 9')
await page.locator('.early-btn:not(.early-btn--danger)').click()
await waitDialog(/提前结束训练/)
const earlyMsg = await dialogMessage()
ok(earlyMsg.includes('还有 6 组未记满'), `early finish message (${earlyMsg})`)
ok(earlyMsg.includes('不会计入统计'), 'early finish explains exclusion')
await shot('20-early-finish-confirm')
await dialogButton('仍然结束')
await page.waitForSelector('.result-banner--partial')
ok((await txt('.result-banner-text')).includes('提前结束'), 'early result shows partial banner')
ok((await txt('.notice-text')).includes('6 组没有记满'), 'early result notice lists missing ends')
ok((await txt('.hero-score-value')) === '9', 'early result score 9')
ok((await page.locator('.status-pill').first().textContent()).trim() === '提前结束', 'early result status pill')
await shot('21-result-early-finish')

await page.locator('.result-secondary-btn', { hasText: '返回首页' }).click()
await page.waitForSelector('.home-page')
ok((await overviewValue('训练次数')) === '10', 'early-finished session not counted')
await tab('记录')
await page.waitForSelector('.history-page .history-card')
const chipCounts2 = await readHistoryChipCounts()
ok(chipCounts2['全部'] === 12 && chipCounts2['已完成'] === 10 && chipCounts2['提前结束'] === 2 && chipCounts2['进行中'] === 0, `history counts after import + early finish (${JSON.stringify(chipCounts2)})`)
pass('early finish flow verified')

// ============================================================================
step('Abandon scoring: discard local session and keep stats unchanged')
// ============================================================================
await page.waitForSelector('.history-page .history-card')
const historyBeforeAbandon = await page.locator('.history-card').count()
await tab('首页')
await page.waitForSelector('.home-page')
const countedBeforeAbandon = await overviewValue('训练次数')
const arrowsBeforeAbandon = await overviewValue('累计箭数')
await page.locator('.hero-btn').click()
await page.waitForSelector('.new-page .preset-row')
await page.locator('.dock .btn-primary').click()
await page.waitForSelector('.scoring-page .keypad')
const abandonedName = await txt('.topbar-title')
await clickKey('8')
ok((await scoringTotal()) === '8', 'abandon test session records one arrow')
await waitSaved()
await page.locator('.early-btn--danger').click()
await waitDialog(/放弃本场记分/)
const abandonMsg = await dialogMessage()
ok(abandonMsg.includes('全部清除'), 'abandon dialog explains local score will be cleared')
ok(abandonMsg.includes('不会进入训练记录'), 'abandon dialog explains exclusion from history and stats')
ok(abandonMsg.includes('无法撤销'), 'abandon dialog warns action cannot be undone')
await dialogButton('继续记分')
await waitDialogClosed()
ok((await page.locator('.scoring-page .score-card').count()) === 1 && (await scoringTotal()) === '8', 'cancel abandon keeps scoring session')
await page.locator('.early-btn--danger').click()
await waitDialog(/放弃本场记分/)
await shot('21a-abandon-confirm')
await dialogButton('确认放弃')
await page.waitForSelector('.home-page')
ok((await txt('.hero-title')).indexOf('继续这一场') === -1, 'abandoned session no longer offered on home hero')
ok(
  (await page.locator('.session-row', { hasText: abandonedName }).count()) === 0,
  'abandoned session removed from recent sessions',
)
ok((await overviewValue('训练次数')) === countedBeforeAbandon, 'abandon keeps counted session total unchanged')
ok((await overviewValue('累计箭数')) === arrowsBeforeAbandon, 'abandon keeps counted arrows unchanged')
await tab('记录')
await page.waitForSelector('.history-page .history-card')
ok((await page.locator('.history-card').count()) === historyBeforeAbandon, 'abandon keeps history cards unchanged')
ok(
  (await page.locator('.history-card', { hasText: abandonedName }).count()) === 0,
  'abandoned session absent from training history',
)
await tab('首页')
await page.waitForSelector('.home-page')
pass('abandon scoring discards local session without touching history/stats')

// ============================================================================
step('Appearance themes (dark / contrast / light) and persistence')
// ============================================================================
await tab('设置')
await page.waitForSelector('.settings-page .appearance-grid')
await page.locator('.appearance-card--dark').click()
await page.waitForTimeout(350)
ok((await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'data-theme=dark after switching')
ok((await page.locator('.settings-page.theme-dark').count()) === 1, 'settings page has theme-dark class')
await shot('22-settings-dark')

await tab('首页')
await page.waitForSelector('.home-page.theme-dark')
await shot('23-home-dark')

await tab('统计')
await page.waitForSelector('.stats-page.theme-dark .stat-hero')
await shot('24-stats-dark')

await tab('记录')
await page.waitForSelector('.history-page.theme-dark .history-card')
await page.locator('.history-card').first().click()
await page.waitForSelector('.result-page.theme-dark .result-shell')
await shot('25-result-dark')
await page.locator('.topbar-back').click()
await page.waitForSelector('.history-page')

// Persistence across reload
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.history-page.theme-dark')
ok((await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'dark theme persists after reload')

await tab('设置')
await page.locator('.appearance-card--contrast').click()
await page.waitForTimeout(350)
ok((await page.evaluate(() => document.documentElement.dataset.theme)) === 'contrast', 'data-theme=contrast after switching')
ok((await page.locator('.settings-page.theme-contrast').count()) === 1, 'settings page has theme-contrast class')
await shot('26-settings-contrast')
await tab('首页')
await page.waitForSelector('.home-page.theme-contrast')
await shot('27-home-contrast')
await tab('统计')
await page.waitForSelector('.stats-page.theme-contrast .stat-hero')
await shot('28-stats-contrast')

await tab('设置')
await page.locator('.appearance-card--light').click()
await page.waitForTimeout(350)
ok((await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'back to light theme')

// Haptics toggle persistence
await page.locator('.switch').click()
await page.waitForTimeout(200)
ok((await page.locator('.switch.is-on').count()) === 0, 'haptics switch toggles off')
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.settings-page .switch')
ok((await page.locator('.switch.is-on').count()) === 0, 'haptics off persists after reload')
await page.locator('.switch').click()
await page.waitForTimeout(200)
ok((await page.locator('.switch.is-on').count()) === 1, 'haptics switch toggles back on')
pass('themes + haptics persistence verified')

// ============================================================================
step('Install guide sheet')
// ============================================================================
const installBtnText = await page.locator('.install-btn').count()
  ? await txt('.install-btn')
  : '已安装'
if (installBtnText.includes('查看安装方法')) {
  await page.locator('.install-btn').click()
} else {
  await page.locator('.section-link', { hasText: '安装说明' }).click()
}
await waitText('.sheet-title', /安装到桌面/)
ok((await page.locator('.guide-block').count()) === 3, 'install guide lists 3 platforms')
ok((await txt('.guide')).includes('添加到主屏幕'), 'install guide mentions add to home screen')
await shot('29-install-guide')
await page.locator('.guide-btn').click()
await waitDialogClosed()
pass('install guide sheet verified')

// Manifest + icons reachable
for (const resource of [
  '/manifest.webmanifest',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/icons/icon-maskable-512.png',
  '/static/favicon.png',
  '/sw.js',
]) {
  const response = await context.request.get(`${BASE_URL}${resource}`)
  ok(response.ok(), `resource ${resource} reachable (${response.status()})`)
}
const manifest = await (await context.request.get(`${BASE_URL}/manifest.webmanifest`)).json()
ok(manifest.name === '十环记 · 射箭训练记分' && manifest.icons.length === 3, 'manifest name and icons valid')
pass('PWA manifest, icons and sw reachable')

// ============================================================================
step('Offline via service worker')
// ============================================================================
const swInfo = await page.evaluate(async () => {
  const registration = await navigator.serviceWorker.ready
  const keys = await caches.keys()
  let entries = 0
  for (const key of keys) {
    const cache = await caches.open(key)
    entries += (await cache.keys()).length
  }
  return {
    activeState: registration.active ? registration.active.state : '',
    scriptURL: registration.active ? registration.active.scriptURL : '',
    keys,
    entries,
  }
})
ok(swInfo.activeState === 'activated', `service worker activated (${swInfo.activeState})`)
ok(swInfo.keys.some((key) => key.startsWith('shihuanji-')), `precache bucket present (${swInfo.keys.join(', ')})`)
ok(swInfo.entries >= 25, `precache has ${swInfo.entries} entries`)

await context.setOffline(true)
const offlinePhase = 'offline'
currentPhase = offlinePhase
let offlineLoaded = false
try {
  await page.goto(`${BASE_URL}/?offline=1#/pages/stats/stats`, { waitUntil: 'domcontentloaded', timeout: 15000 })
  await page.waitForSelector('.stats-page .stat-hero', { timeout: 10000 })
  offlineLoaded = true
} catch (error) {
  console.log(`  offline navigation error: ${error instanceof Error ? error.message : error}`)
}
ok(offlineLoaded, 'page loads from service worker cache while offline')
if (offlineLoaded) {
  ok((await txt('.stat-hero-value')) === '8.47', 'offline stats still use local data')
  ok((await page.locator('.trend-col').count()) === 8, 'offline stats fully rendered')
  await shot('30-offline-stats')
}
await context.setOffline(false)
currentPhase = 'after-offline'
pass('offline service worker verified')

// ============================================================================
step('Clear all data (double confirmation)')
// ============================================================================
await page.goto(`${BASE_URL}/#/pages/settings/settings`, { waitUntil: 'networkidle' })
await page.waitForSelector('.settings-page .appearance-grid')
await page.waitForTimeout(300)
const backupNoteFinal = await norm(await page.locator('.section', { hasText: '数据备份与导出' }).locator('.section-sub').textContent())
ok(backupNoteFinal.includes('本机现有 12 条训练记录'), `backup note before clear (${backupNoteFinal})`)

await page.locator('.clear-btn').click()
await waitDialog(/清空全部训练数据/)
ok((await dialogMessage()).includes('全部 12 条训练记录'), 'clear confirm mentions 12 records')
await dialogButton('继续')
await waitDialog(/再次确认清空/)
ok((await dialogMessage()).includes('无法恢复'), 'second clear confirm warns irreversible')
await shot('31-clear-confirm')
await dialogButton('确认清空')
await waitDialogClosed()
await page.waitForTimeout(350)
const backupNoteCleared = await norm(await page.locator('.section', { hasText: '数据备份与导出' }).locator('.section-sub').textContent())
ok(backupNoteCleared.includes('还没有训练记录'), `backup note after clear (${backupNoteCleared})`)

const idbCount = await page.evaluate(
  () =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open('shihuanji-db')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('sessions', 'readonly')
        const countRequest = tx.objectStore('sessions').count()
        countRequest.onsuccess = () => resolve(countRequest.result)
        countRequest.onerror = () => reject(countRequest.error)
      }
    }),
)
ok(idbCount === 0, `IndexedDB empty after clear (count=${idbCount})`)

await tab('首页')
await page.waitForSelector('.home-page')
ok((await page.locator('.empty-title').count()) === 1 && (await txt('.empty-title')) === '从第一组开始', 'home empty state after clear')
ok((await overviewValue('训练次数')) === '0', 'overview reset after clear')
ok((await txt('.tool-card.counter-card .tool-desc')) === '本次已计 2 组（16 箭）· 点此继续', 'standalone counter survives clearing training data')
await tab('统计')
await page.waitForSelector('.stats-page .stats-empty')
ok((await txt('.stats-empty-title')) === '还没有可统计的成绩', 'stats empty state after clear')
await tab('记录')
await page.waitForSelector('.history-page .history-empty')
ok((await txt('.history-empty-title')) === '还没有训练记录', 'history empty state after clear')
await tab('首页')
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.home-page')
ok((await page.locator('.empty-title').count()) === 1, 'cleared state persists after reload')
await shot('32-home-empty-after-clear')
pass('clear-all flow verified')

// ============================================================================
step('Counter manual save, volume records and training-volume stats')
// ============================================================================
// 清空训练数据不会清计数器；先验证计数器当前计数仍在，再手动保存为训练量记录
await page.locator('.tool-card.counter-card').click()
await page.waitForSelector('.counter-page .counter-plus')
ok((await txt('.counter-value')) === '2', 'counter current groups survive clearing training data')
ok((await txt('.counter-perend-chip.is-active')).replace(/\s+/g, '') === '8箭/组', 'counter arrows-per-end survives clearing training data')
// 切回每组 6 箭：组数不变，箭支数按新档位换算
await page.locator('.counter-perend-chip').filter({ hasText: '6' }).first().click()
await page.waitForTimeout(120)
ok((await txt('.counter-volume-value')) === '2 组 · 共 12 箭', 'existing groups recalculated with new arrows-per-end')
await page.locator('.counter-plus').click()
await page.waitForTimeout(80)
ok((await txt('.counter-value')) === '3' && (await txt('.counter-volume-value')) === '3 组 · 共 18 箭', '3 groups at 6 per end = 18 arrows')
await page.locator('.counter-archive-btn').click()
await page.waitForTimeout(200)
ok((await txt('.counter-value')) === '0', 'manual save resets current groups to 0')
ok((await page.locator('.counter-record').count()) === 1, 'manual save adds one record')
ok((await txt('.counter-record-name')) === '热身组', 'saved record keeps counter name')
ok((await txt('.counter-record-volume')) === '3 组 · 共 18 箭', 'saved record stores groups and arrows')
ok(
  (await txt('.counter-record-meta')).includes('每组 6 箭 · 保存时 3 组 · 不计环数'),
  'saved record notes arrows per end and no ring scoring',
)
ok((await txt('.counter-record-time')) !== '—' && (await txt('.counter-record-time')).length > 0, 'saved record shows save time')
await shot('32b-counter-saved')

// 保存第二条：4 组 = 24 箭，最新在前；删除旧记录后保留最新一条
for (let i = 0; i < 4; i += 1) {
  await page.locator('.counter-plus').click()
  await page.waitForTimeout(60)
}
ok((await txt('.counter-volume-value')) === '4 组 · 共 24 箭', '4 groups at 6 per end = 24 arrows')
await page.locator('.counter-archive-btn').click()
await page.waitForTimeout(200)
ok((await page.locator('.counter-record').count()) === 2, 'second manual save adds another record')
const savedVolumes = await texts('.counter-record-volume')
ok(
  JSON.stringify(savedVolumes) === JSON.stringify(['4 组 · 共 24 箭', '3 组 · 共 18 箭']),
  `saved counter records newest first (${savedVolumes.join(' | ')})`,
)
await page.setViewportSize({ width: 320, height: 760 })
await page.waitForTimeout(250)
const savedCounterOverflow = await layoutOverflow(
  '.counter-config, .counter-board, .counter-archive-btn, .counter-record, .counter-record-del',
)
ok(savedCounterOverflow.length === 0, `saved counter records fit 320px viewport (${JSON.stringify(savedCounterOverflow)})`)
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(200)

await page.locator('.counter-record').nth(1).locator('.counter-record-del').click()
await waitDialog(/删除这条训练量记录/)
ok(
  (await dialogMessage()).includes('热身组') &&
    (await dialogMessage()).includes('3 组') &&
    (await dialogMessage()).includes('共 18 箭') &&
    (await dialogMessage()).includes('无法恢复'),
  'delete counter record dialog explains which volume will be removed',
)
await dialogButton('保留记录')
await waitDialogClosed()
ok((await page.locator('.counter-record').count()) === 2, 'cancel delete keeps counter record')
await page.locator('.counter-record').nth(1).locator('.counter-record-del').click()
await waitDialog(/删除这条训练量记录/)
await dialogButton('确认删除')
await waitDialogClosed()
ok((await page.locator('.counter-record').count()) === 1, 'confirm delete removes one counter record')
ok((await txt('.counter-record-volume')) === '4 组 · 共 24 箭', 'latest counter record remains after deleting older one')
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.counter-record')
ok((await page.locator('.counter-record').count()) === 1 && (await txt('.counter-value')) === '0', 'counter records persist after reload')
await page.locator('.counter-page .topbar-back').click()
await page.waitForSelector('.home-page')
ok(
  (await txt('.tool-card.counter-card .tool-desc')) === '日常训练量 · 已保存 1 轮 · 不计环数',
  'home counter entry reflects saved training volume',
)

await tab('统计')
await page.waitForSelector('.stats-page .stats-tabs')
ok((await page.locator('.stats-tab').count()) === 2, 'stats page separates ring stats and training volume tabs')
ok((await page.locator('.stats-tab.is-active').innerText()).includes('环数统计'), 'ring stats tab active by default')
ok((await txt('.stats-page .stats-empty-title')) === '还没有可统计的成绩', 'ring stats empty without counting counter arrows')
await page.locator('.stats-tab', { hasText: '训练量' }).click()
await page.waitForSelector('.stats-page .volume-hero')
ok((await txt('.volume-groups')) === '4', 'training volume total groups = 4')
ok((await txt('.volume-total-arrows')) === '24', 'training volume total arrows = 24')
const volumeMeta = await txt('.volume-hero-meta')
ok(volumeMeta.includes('已保存 1 轮'), `volume hero meta shows saved rounds (${volumeMeta})`)
const volumeRowText = await txt('.volume-row')
ok(
  volumeRowText.includes('热身组') &&
    volumeRowText.includes('4 组') &&
    volumeRowText.includes('共 24 箭') &&
    volumeRowText.includes('每组 6 箭 · 保存时 4 组'),
  `volume row lists saved groups and arrows (${volumeRowText})`,
)
ok((await txt('.volume-hero-note')).includes('不计环数'), 'volume hero states it does not count rings')
await shot('32c-stats-volume')
await tab('首页')
await page.waitForSelector('.home-page')
pass('counter manual save + volume stats verified')

// ============================================================================
step('New bow + 60cm half-ring face end-to-end')
// ============================================================================
await page.locator('.hero-btn').click()
await page.waitForSelector('.new-page .preset-row')
await page.locator('.preset-card', { hasText: '18m 室内' }).click()
await page.waitForTimeout(200)
await fieldByLabel('弓种').locator('.chip', { hasText: '美猎' }).click()
await page.waitForTimeout(150)
await fieldByLabel('靶面').locator('.chip', { hasText: '60cm 半环' }).click()
await page.waitForTimeout(150)
ok((await activeFaceName()) === '60cm 半环', '60cm half face selected for 18m')
ok((await page.locator('.face-reco.is-off').count()) === 0, '60cm half is recommended at 18m')
ok((await txt('.face-reco-text')).includes('当前为推荐靶面'), 'recommended secondary face hint shown')
ok((await page.locator('input').first().inputValue()) === '美猎 · 18m 训练', 'auto name for 美猎 custom setup')
const planE = await texts('.plan-value')
ok(
  JSON.stringify(planE) === JSON.stringify(['20 组 × 3 箭', '60 箭', '600 环']),
  `half-ring plan max score 600 (${planE.join(' | ')})`,
)

await page.locator('.dock .btn-primary').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.topbar-title')) === '美猎 · 18m 训练', '美猎 session started')
ok(
  (await txt('.strip-meta')) === '60cm 半环靶 · 18m · 3 箭/组',
  `scoring meta shows 60cm half at 18m (${await txt('.strip-meta')})`,
)
const halfKeys = (await page.locator('.keypad .key-value').allTextContents()).map(norm)
ok(
  JSON.stringify(halfKeys) === JSON.stringify(['X', '10', '9', '8', '7', '6', '5', 'M']),
  `half-ring keypad has 8 keys (${halfKeys.join(', ')})`,
)
ok(
  !halfKeys.includes('4') && !halfKeys.includes('3') && !halfKeys.includes('2') && !halfKeys.includes('1'),
  'half-ring keypad omits 1–4 rings',
)
await clickKeyValue('X')
await clickKeyValue('5')
await clickKeyValue('6')
ok((await scoringTotal()) === '21', 'half-ring arrows X+5+6 total 21')
const halfSlotTexts = await texts('.slots .slot .slot-value')
ok(JSON.stringify(halfSlotTexts) === JSON.stringify(['X', '5', '6']), `half-ring slots show X, 5, 6 (${halfSlotTexts.join(', ')})`)
const halfScoringStats = await texts('.score-stat-value')
ok(
  JSON.stringify(halfScoringStats) === JSON.stringify(['1', '1', '7.00']),
  `half-ring header stats X=1 ten+=1 avg=7.00 (${halfScoringStats.join(', ')})`,
)
await shot('33-scoring-half-ring')

await page.locator('.early-btn:not(.early-btn--danger)').click()
await waitDialog(/提前结束训练/)
await dialogButton('仍然结束')
await page.waitForSelector('.result-banner--partial')
ok((await txt('.hero-score-value')) === '21', 'half-ring partial result score 21')
ok(
  (await txt('.hero-meta')) === '美猎 · 18m · 60cm 半环 · 20 组 × 3 箭',
  `result meta includes 美猎 and 60cm half (${await txt('.hero-meta')})`,
)
const halfRingLabels = await texts('.ring-row .ring-label')
ok(
  JSON.stringify(halfRingLabels) === JSON.stringify(['10', '9', '8', '7', '6', '5', 'M']),
  `half-ring result distribution 10–5 + M (${halfRingLabels.join(', ')})`,
)
const ringHalf = await readRingCounts()
ok(
  ringHalf['10'] === 1 && ringHalf['9'] === 0 && ringHalf['6'] === 1 && ringHalf['5'] === 1 && ringHalf['M'] === 0,
  `half-ring result counts (${JSON.stringify(ringHalf)})`,
)
await shot('34-result-half-ring')
pass('美猎 + 60cm half-ring scoring, keypad and result verified')

// ============================================================================
step('Online match end-to-end (local backend)')
// ============================================================================
const ONLINE_PHOTO_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const ONLINE_PHOTO_DATA_URL = `data:image/png;base64,${ONLINE_PHOTO_BASE64}`
const onlinePhotoPath = path.join(ARTIFACT_DIR, 'online-target.png')
await writeFile(onlinePhotoPath, Buffer.from(ONLINE_PHOTO_BASE64, 'base64'))

const txtOn = async (targetPage, selector, timeout = 8000) => {
  const locator = targetPage.locator(selector).first()
  await locator.waitFor({ state: 'visible', timeout })
  return norm(await locator.textContent())
}
const textsOn = async (targetPage, selector, timeout = 8000) => {
  await targetPage.locator(selector).first().waitFor({ state: 'visible', timeout })
  return (await targetPage.locator(selector).allTextContents()).map(norm)
}
const shotOn = async (targetPage, name) => {
  await targetPage.waitForTimeout(350)
  await targetPage.screenshot({ path: path.join(OUT_DIR, `${name}.png`) })
}
const isDisabledOn = (targetPage, selector) =>
  targetPage.locator(selector).first().evaluate((el) => {
    return (
      el.hasAttribute('disabled') ||
      el.disabled === true ||
      el.getAttribute('aria-disabled') === 'true' ||
      (el.classList && el.classList.contains('is-disabled'))
    )
  })
async function clickKeyValueOn(targetPage, value) {
  const values = (await targetPage.locator('.keypad .key-value').allTextContents()).map(norm)
  const index = values.indexOf(value)
  assert.ok(index >= 0, `key ${value} not found in [${values.join(', ')}]`)
  await targetPage.locator('.keypad .key').nth(index).click()
  await targetPage.waitForTimeout(40)
}

await page.locator('.result-secondary-btn', { hasText: '返回首页' }).click()
await page.waitForSelector('.home-page')
ok((await page.locator('.online-card').count()) === 1, 'home shows the online match entry card')
await page.locator('.online-card').click()
await page.waitForSelector('.online-page')
await page.locator('.health-chip.is-online').waitFor({ state: 'visible', timeout: 10000 })
ok((await txt('.health-chip')).includes('本地比赛服务已连接'), 'online hub reports the local backend is connected')
ok((await page.locator('.known-empty').count()) === 1, 'online hub starts with no known matches')

await page.locator('.join-code-input input').fill('abc12')
await page.locator('.join-go-btn').click()
await waitText('.join-error', /请输入 6 位赛事码/)
ok((await txt('.join-error')) === '请输入 6 位赛事码（字母与数字）', 'match code client validation rejects short codes')
await shot('35-online-hub')

await page.locator('.create-match-btn').click()
await page.waitForSelector('.match-create-page')
await page.locator('.field-title input').fill('周末 10m 线上挑战赛')
await page.locator('.field-host input').fill('城南箭馆')
await page.locator('.field-desc textarea').fill('异步限时约赛，需上传靶纸照片供复核。')
await page.locator('.preset-pill', { hasText: '10m 入门' }).click()
for (let i = 0; i < 5; i += 1) {
  await page.locator('.stepper-box').nth(0).locator('.stepper-btn').first().click()
}
for (let i = 0; i < 5; i += 1) {
  await page.locator('.stepper-box').nth(1).locator('.stepper-btn').first().click()
}
const createStepperValues = await texts('.stepper-value')
ok(
  JSON.stringify(createStepperValues) === JSON.stringify(['1', '1']),
  `create match supports 1 group x 1 arrow (${createStepperValues.join(' x ')})`,
)
ok((await txt('.quick-summary')).includes('共 1 箭 · 满分 10 环'), 'create summary reflects 1 arrow max 10')
await page.locator('.leaderboard-chip', { hasText: '截止后公布' }).click()
await page.locator('.photo-chip', { hasText: '必传' }).click()
ok(
  (await page.locator('.leaderboard-chip.is-active').count()) === 1 &&
    (await norm(await page.locator('.leaderboard-chip.is-active').textContent())) === '截止后公布',
  'after-close leaderboard mode selected',
)
ok(
  (await page.locator('.photo-chip.is-active').count()) === 1 &&
    (await norm(await page.locator('.photo-chip.is-active').textContent())) === '必传',
  'required photo policy selected',
)
await shot('36-match-create')
await page.locator('.create-submit-btn').click()
await page.waitForSelector('.match-page .match-hero', { timeout: 12000 })
const matchCode = await txt('.code-value')
ok(/^[A-Z2-9]{6}$/.test(matchCode) && !/[01IO]/.test(matchCode), `created match code is 6 unambiguous chars (${matchCode})`)
ok((await txt('.match-banner--success')).includes('比赛已创建'), 'created success banner is shown')
ok((await txt('.phase-pill')) === '进行中', 'match opens in progress')
ok((await txt('.match-title')) === '周末 10m 线上挑战赛', 'match title shown')
ok((await txt('.match-host')) === '主办方：城南箭馆', 'match host shown')
ok((await page.locator('.host-section').count()) === 1, 'host management section visible to creator')
ok((await page.locator('.share-btn').count()) === 2, 'host gets copy code and copy link buttons')
ok(await isDisabledOn(page, '.host-publish-btn'), 'publish button disabled while match is open')
ok((await txt('.host-publish-hint')).includes('请先截止比赛'), 'publish hint explains match must be closed first')
await shot('37-match-host-created')

// 主办方同时作为参赛者加入并记分（1 组 × 1 箭，X）
const hostJoinInputs = page.locator('.join-card input')
await hostJoinInputs.nth(0).fill('主办方选手')
await hostJoinInputs.nth(1).fill('城南箭馆')
await page.locator('.join-submit').click()
await page.waitForSelector('.match-page .my-card')
ok((await txt('.my-pending-title')) === '尚未提交成绩', 'host joined as participant')
await page.locator('.my-start-btn').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.topbar-title')) === '线上赛 · 周末 10m 线上挑战赛', 'match scoring topbar identifies online match')
ok((await txt('.match-mode-banner')).includes('周末 10m 线上挑战赛'), 'match mode banner shows match title')
ok((await txt('.match-mode-banner')).includes('照片必传'), 'match mode banner shows photo policy')
ok(
  (await page.locator('.early-row .early-btn:not(.early-btn--danger)').count()) === 0 &&
    (await page.locator('.early-row .early-btn--danger').count()) === 1,
  'online match scoring hides early finish but keeps abandon scoring',
)
ok((await txt('.strip-meta')).includes('122cm 全环靶 · 10m · 1 箭/组'), 'match scoring uses locked config')

await clickKeyValue('X')
await page.waitForSelector('.submit-sheet')
ok((await txt('.submit-policy-value')) === '必传', 'submit sheet shows required photo policy')
ok((await txt('.submit-summary-total')) === '10', 'submit sheet shows total 10')
ok(await isDisabledOn(page, '.submit-sheet .submit-btn.btn-primary'), 'submit disabled until required photo is attached')
ok((await txt('.submit-required-hint')).includes('请先选择靶纸照片'), 'required photo hint shown')
await shot('38-match-submit-sheet-required')

const [onlinePhotoChooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.locator('.submit-photo-empty').click(),
])
await onlinePhotoChooser.setFiles(onlinePhotoPath)
await page.waitForSelector('.submit-photo-preview')
ok((await txt('.submit-photo-meta')).includes('PNG'), 'picked photo preview shows PNG')
ok(!(await isDisabledOn(page, '.submit-sheet .submit-btn.btn-primary')), 'submit enabled after required photo is attached')
await page.locator('.submit-sheet .submit-btn.btn-primary').click()
await page.waitForSelector('.match-page .match-banner--success', { timeout: 15000 })
ok((await txt('.match-banner--success')).includes('成绩已提交并锁定'), 'submitted banner shown after scorecard upload')
ok((await txt('.my-total')) === '10', 'submitted scorecard shows total 10')
ok((await txt('.my-rank-tag')) === '已提交 · 已锁定', 'submitted scorecard is locked')
ok((await txt('.my-rank-text')) === '第 1 名 · 暂列第一', 'host sees provisional first place')
const myMetrics = await texts('.my-metric-value')
ok(JSON.stringify(myMetrics) === JSON.stringify(['1', '1', '0', '10.00']), `scorecard metrics X=1 ten+=1 miss=0 avg=10.00 (${myMetrics.join(', ')})`)
ok((await page.locator('.lb-provisional').count()) === 1, 'host sees provisional leaderboard marker')
ok((await texts('.lb-row:not(.lb-row--head) .lb-name')).join('|') === '主办方选手', 'provisional board lists host scorecard')
ok((await page.locator('.my-action-btn').count()) === 2, 'submitted scorecard offers photo and local result actions')
await shot('39-match-host-submitted')

await page.locator('.my-action-btn', { hasText: '本机成绩单' }).click()
await page.waitForSelector('.result-page .online-strip')
ok((await txt('.online-strip-tag')) === '线上赛', 'result page shows online strip tag')
ok((await txt('.online-strip-title')) === '周末 10m 线上挑战赛', 'result strip shows match title')
ok((await txt('.hero-online-tag')) === '线上赛', 'result hero shows online tag')
ok((await txt('.hero-score-value')) === '10', 'local result score matches submitted score')
ok((await txt('.result-foot')).includes('删除本机记录不会撤回'), 'online result footer explains local-only deletion')
await shot('40-result-online-strip')
await page.locator('.online-strip-btn').click()
await page.waitForSelector('.match-page .my-total')
ok((await txt('.my-total')) === '10', 'online strip link returns to match detail')
await page.locator('.topbar-back').click()
await page.waitForSelector('.result-page .online-strip')
await page.locator('.result-secondary-btn', { hasText: '返回首页' }).click()
await page.waitForSelector('.home-page')
ok((await page.locator('.online-mini-tag').count()) === 1 && (await txt('.online-mini-tag')) === '线上赛', 'home recent list marks online match session')
await tab('记录')
await page.waitForSelector('.history-page .history-card')
ok((await txt('.topbar-title')) === '记录', 'history page titled records')
ok((await page.locator('.history-card').count()) === 1, 'training records tab excludes online match session')
ok((await txt('.history-card-name')) === '美猎 · 18m 训练', 'training records tab keeps local training session')
ok((await page.locator('.history-card .online-tag').count()) === 0, 'training cards no longer mix online match tag')
const historyTabs = (await texts('.record-tab-label')).join('|')
ok(historyTabs === '训练记录|比赛记录', `records page separates training and match tabs (${historyTabs})`)
ok((await page.locator('.record-tab.is-active').innerText()).includes('训练记录'), 'training tab active by default')
await page.locator('.record-tab', { hasText: '比赛记录' }).click()
await page.waitForSelector('.match-record')
ok((await page.locator('.match-record').count()) === 1, 'match records tab lists the online match separately')
ok((await txt('.match-record-name')) === '周末 10m 线上挑战赛', 'match record shows match title')
ok((await page.locator('.match-role-tag--host').count()) === 1 && (await page.locator('.match-role-tag--entry').count()) === 1, 'match record marks host and entry roles')
ok((await txt('.match-record-score')) === '10 环', 'match record shows my submitted score')
ok((await txt('.match-phase-pill')) === '进行中', 'match record shows current phase')
ok((await txt('.match-record-code')) === matchCode, 'match record shows match code')
await shot('40b-history-match-records')
await page.locator('.match-record').click()
await page.waitForSelector('.match-page .my-total')
ok((await txt('.my-total')) === '10', 'tapping match record opens match detail')
await page.locator('.match-page .topbar-back').click()
await page.waitForSelector('.history-page')
await tab('首页')
await page.waitForSelector('.home-page')
await page.waitForSelector('.home-page')
await page.locator('.online-card').click()
await page.waitForSelector('.online-page .known-card')
ok((await page.locator('.known-card').count()) === 1, 'hub lists the created match')
ok((await txt('.known-title')) === '周末 10m 线上挑战赛', 'known match card shows title')
ok((await txt('.known-code')) === matchCode, 'known match card shows code')
ok((await page.locator('.known-tag--host').count()) === 1, 'known match card marks host role')
ok((await page.locator('.known-tag--entry').count()) === 1, 'known match card marks joined role')
ok((await page.locator('.known-tag--session').count()) === 1, 'known match card marks local session')
await page.locator('.known-card').click()
await page.waitForSelector('.match-page .host-section')

// 第二个浏览器上下文（独立本地存储）模拟另一名参赛者
const context2 = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  locale: 'zh-CN',
  isMobile: true,
  hasTouch: true,
})
const page2 = await context2.newPage()
page2.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') {
    consoleIssues.push({ phase: currentPhase, type: msg.type(), text: msg.text() })
  }
})
page2.on('pageerror', (error) => {
  pageErrors.push({ phase: currentPhase, message: error.message })
})

await page2.goto(`${BASE_URL}/#/pages/online/online`, { waitUntil: 'networkidle' })
await page2.locator('.health-chip.is-online').waitFor({ state: 'visible', timeout: 10000 })
await page2.locator('.join-code-input input').fill(matchCode)
await page2.locator('.join-go-btn').click()
await page2.waitForSelector('.match-page .join-card')
ok((await page2.locator('.host-section').count()) === 0, 'participant does not see host management section')
ok((await page2.locator('.lb-hidden').count()) === 1, 'participant sees hidden leaderboard before publish')
ok((await txtOn(page2, '.lb-hidden')).includes('榜单暂未公开'), 'hidden leaderboard explains after-close reveal')
ok((await page2.locator('.lb-card').count()) === 0, 'no leaderboard table for participant before publish')
const participantJoinInputs = page2.locator('.join-card input')
await participantJoinInputs.nth(0).fill('挑战者阿远')
await participantJoinInputs.nth(1).fill('北城箭馆')
await page2.locator('.join-submit').click()
await page2.waitForSelector('.match-page .my-card')
await page2.locator('.my-start-btn').click()
await page2.waitForSelector('.scoring-page .keypad')
await clickKeyValueOn(page2, '10')
await page2.waitForSelector('.submit-sheet')
ok((await txtOn(page2, '.submit-summary-total')) === '10', 'participant submit sheet totals 10')
ok(await isDisabledOn(page2, '.submit-sheet .submit-btn.btn-primary'), 'participant also needs required photo')
const [participantChooser] = await Promise.all([
  page2.waitForEvent('filechooser'),
  page2.locator('.submit-photo-empty').click(),
])
await participantChooser.setFiles(onlinePhotoPath)
await page2.waitForSelector('.submit-photo-preview')
await page2.locator('.submit-sheet .submit-btn.btn-primary').click()
await page2.waitForSelector('.match-page .match-banner--success', { timeout: 15000 })
ok((await txtOn(page2, '.my-total')) === '10', 'participant scorecard shows total 10')
ok((await page2.locator('.lb-hidden').count()) === 1, 'participant still cannot see board before publish')
ok((await txtOn(page2, '.my-rank-text')) === '榜单尚未公布，公布后显示名次', 'participant rank hidden until publish')
ok((await page2.locator('.host-section').count()) === 0, 'participant still has no host section after submit')
await shotOn(page2, '41-participant-submitted-board-hidden')

// 直接调用 API：额外选手、服务端重算忽略伪造汇总、幂等、重复提交冲突与越权
const storedOnline = await page.evaluate(() => {
  try {
    return JSON.parse(localStorage.getItem('shihuanji:online:v1') || '{}')
  } catch {
    return {}
  }
})
const hostToken = storedOnline?.matches?.[matchCode]?.hostToken
ok(typeof hostToken === 'string' && hostToken.length === 48, 'host token persisted locally after reload')
const webDeviceId = storedOnline?.deviceId

async function onlineApi(method, route, options = {}) {
  const headers = { ...(options.headers ?? {}) }
  if (options.data !== undefined) headers['Content-Type'] = 'application/json'
  const response = await context.request.fetch(`${BASE_URL}/api${route}`, {
    method,
    headers,
    data: options.data,
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  return { status: response.status(), body }
}

const forgedHost = await onlineApi('POST', `/matches/${matchCode}/host/close`, {
  headers: { 'X-Host-Token': '0'.repeat(48) },
})
ok(
  forgedHost.status === 401 && forgedHost.body?.error?.code === 'INVALID_HOST_TOKEN',
  'host endpoint rejects unauthorized token with 401 INVALID_HOST_TOKEN',
)

const thirdJoin = await onlineApi('POST', `/matches/${matchCode}/join`, {
  data: { deviceId: 'e2e-third-device-0001', nickname: '并列选手', club: '西郊箭馆' },
})
ok(thirdJoin.status === 200 && thirdJoin.body?.entry?.id, 'extra participant joins via API')
const thirdEntryId = thirdJoin.body.entry.id
const thirdToken = thirdJoin.body.entryToken
const thirdForgeBody = {
  ends: [[{ value: 10, isX: false }]],
  summary: { totalScore: 999, xCount: 99, tenCount: 99, missCount: 9, ringCounts: [] },
  photoDataUrl: ONLINE_PHOTO_DATA_URL,
}
const thirdSubmit = await onlineApi('POST', `/matches/${matchCode}/entries/${thirdEntryId}/scorecard`, {
  headers: { 'X-Entry-Token': thirdToken },
  data: thirdForgeBody,
})
ok(
  thirdSubmit.status === 200 &&
    thirdSubmit.body?.entry?.scorecard?.summary?.totalScore === 10 &&
    thirdSubmit.body.entry.scorecard.summary.xCount === 0 &&
    thirdSubmit.body.entry.scorecard.summary.tenCount === 1,
  'server ignores forged summary and recalculates from arrows',
)
const thirdScorecardId = thirdSubmit.body.entry.scorecard.id
const thirdRetry = await onlineApi('POST', `/matches/${matchCode}/entries/${thirdEntryId}/scorecard`, {
  headers: { 'X-Entry-Token': thirdToken },
  data: thirdForgeBody,
})
ok(
  thirdRetry.status === 200 && thirdRetry.body?.entry?.scorecard?.id === thirdScorecardId,
  'identical repeated submission is idempotent',
)
const thirdConflict = await onlineApi('POST', `/matches/${matchCode}/entries/${thirdEntryId}/scorecard`, {
  headers: { 'X-Entry-Token': thirdToken },
  data: { ends: [[{ value: 9, isX: false }]], photoDataUrl: ONLINE_PHOTO_DATA_URL },
})
ok(
  thirdConflict.status === 409 && thirdConflict.body?.error?.code === 'ALREADY_SUBMITTED',
  'different second submission is rejected with 409 ALREADY_SUBMITTED',
)

const fourthJoin = await onlineApi('POST', `/matches/${matchCode}/join`, {
  data: { deviceId: 'e2e-fourth-device-0002', nickname: '九环选手', club: '东城箭馆' },
})
ok(fourthJoin.status === 200 && fourthJoin.body?.entry?.id, 'fourth participant joins via API')
const fourthEntryId = fourthJoin.body.entry.id
const fourthToken = fourthJoin.body.entryToken
const fourthNoPhoto = await onlineApi('POST', `/matches/${matchCode}/entries/${fourthEntryId}/scorecard`, {
  headers: { 'X-Entry-Token': fourthToken },
  data: { ends: [[{ value: 9, isX: false }]] },
})
ok(
  fourthNoPhoto.status === 400 && fourthNoPhoto.body?.error?.code === 'PHOTO_REQUIRED',
  'required photo policy enforced by server for API submission',
)
const fourthSubmit = await onlineApi('POST', `/matches/${matchCode}/entries/${fourthEntryId}/scorecard`, {
  headers: { 'X-Entry-Token': fourthToken },
  data: { ends: [[{ value: 9, isX: false }]], photoDataUrl: ONLINE_PHOTO_DATA_URL },
})
ok(
  fourthSubmit.status === 200 && fourthSubmit.body?.entry?.scorecard?.summary?.totalScore === 9,
  'lower-score participant submits 9 via API',
)

const hostDetail = await onlineApi('GET', `/matches/${matchCode}`, {
  headers: { 'X-Host-Token': hostToken },
})
ok(
  hostDetail.status === 200 &&
    hostDetail.body?.isHost === true &&
    hostDetail.body?.hostData?.entries?.length === 4,
  'host API detail returns four entries',
)
const apiRows = hostDetail.body.leaderboard.rows
const apiRanking = apiRows.map((row) => `${row.rank}:${row.nickname}:${row.totalScore}:${row.xCount}:${row.tied}`)
ok(
  JSON.stringify(apiRanking) ===
    JSON.stringify([
      '1:主办方选手:10:1:false',
      '2:挑战者阿远:10:0:true',
      '2:并列选手:10:0:true',
      '4:九环选手:9:0:false',
    ]),
  `API ranking applies total -> X -> tie and competition ranking (${apiRanking.join(' | ')})`,
)
ok(hostDetail.body.leaderboard.provisional === true, 'host API preview marked provisional')
const fourthHostEntry = hostDetail.body.hostData.entries.find((entry) => entry.id === fourthEntryId)
ok(
  fourthHostEntry?.rankInfo?.rank === 4 &&
    fourthHostEntry.rankInfo.gapToPrevious === 1 &&
    fourthHostEntry.rankInfo.previousRank === 2,
  'rank gap points to previous tied rank (rank 4, gap 1 to rank 2)',
)

// 主办方刷新后看到 4 人临时榜，并可查看靶纸照片
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.match-page .lb-card')
ok((await page.locator('.lb-provisional').count()) === 1, 'host sees provisional leaderboard after API submissions')
const previewNames = await texts('.lb-row:not(.lb-row--head) .lb-name')
ok(
  JSON.stringify(previewNames) === JSON.stringify(['主办方选手', '挑战者阿远', '并列选手', '九环选手']),
  `host preview board order is correct (${previewNames.join(', ')})`,
)
const previewScores = await texts('.lb-row:not(.lb-row--head) .lb-score')
ok(JSON.stringify(previewScores) === JSON.stringify(['10', '10', '10', '9']), 'host preview board scores are 10, 10, 10, 9')
ok((await page.locator('.lb-tie-tag').count()) === 2, 'two tied second-place rows marked as tied')
await shot('42-host-preview-board')

const hostOwnEntryCard = page.locator('.host-entry', { hasText: '主办方选手' }).first()
await hostOwnEntryCard.locator('.host-entry-btn', { hasText: '查看照片' }).click()
await page.waitForSelector('.photo-sheet .photo-image')
await waitText('.photo-meta', /PNG/)
ok((await txt('.photo-meta')).includes('PNG'), 'host can view uploaded target photo')
await page.locator('.sheet-root .sheet-close').click()
await page.locator('.sheet-root').waitFor({ state: 'detached', timeout: 8000 })

// 提前截止：宽限期内不可公布，宽限结束后公布按钮可用
await page.locator('.host-action-btn', { hasText: '提前截止' }).click()
await waitDialog(/提前截止比赛/)
ok((await dialogMessage()).includes('补交宽限期'), 'close confirmation explains grace period')
await dialogButton('确认截止')
await waitDialogClosed()
await waitText('.phase-pill', /已截止 · 可补交/)
ok(await isDisabledOn(page, '.host-publish-btn'), 'publish disabled during grace period')
ok((await txt('.host-publish-hint')).includes('补交宽限期尚未结束'), 'grace period publish hint shown')
const earlyPublish = await onlineApi('POST', `/matches/${matchCode}/host/publish`, {
  headers: { 'X-Host-Token': hostToken },
})
ok(
  earlyPublish.status === 409 && earlyPublish.body?.error?.code === 'GRACE_ACTIVE',
  'API rejects publish during grace with 409 GRACE_ACTIVE',
)
await waitText('.phase-pill', /已截止 · 待公布/, 15000)
await page.waitForFunction(
  () => {
    const btn = document.querySelector('.host-publish-btn')
    return !!btn && !btn.hasAttribute('disabled')
  },
  undefined,
  { timeout: 8000 },
)
ok(!(await isDisabledOn(page, '.host-publish-btn')), 'publish enabled after grace ends')
ok((await txt('.phase-note')).includes('等待主办方复核并公布最终榜'), 'closed phase note shown after grace')

// 作废 / 恢复成绩与操作记录
const fourthCard = page.locator('.host-entry', { hasText: '九环选手' }).first()
await fourthCard.locator('.host-entry-btn', { hasText: '作废成绩' }).click()
await waitText('.sheet-title', /作废这条成绩/)
await page.locator('.sheet-root .sheet-btn', { hasText: '确认作废' }).click()
await waitText('.sheet-root .field-error', /作废原因需为 2–80 个字/)
ok((await txt('.sheet-root .field-error')).includes('作废原因需为'), 'invalidate requires a reason')
await page.locator('.reason-input textarea').fill('靶纸照片与环值不符')
await page.locator('.sheet-root .sheet-btn', { hasText: '确认作废' }).click()
await page.locator('.sheet-root').waitFor({ state: 'detached', timeout: 8000 })
await page.locator('.host-entry', { hasText: '九环选手' }).locator('.entry-state.is-invalid').waitFor()
ok((await txtOn(page, '.host-entry.is-invalid, .host-entry .entry-state.is-invalid')) === '已作废', 'invalidated entry shows invalid state')
ok(
  (await txtOn(page, '.host-entry-invalid-reason')).includes('靶纸照片与环值不符'),
  'invalidated entry shows the reason',
)
await page.waitForFunction(
  () => document.querySelectorAll('.lb-row:not(.lb-row--head)').length === 3,
  undefined,
  { timeout: 8000 },
)
const namesAfterInvalid = await texts('.lb-row:not(.lb-row--head) .lb-name')
ok(
  JSON.stringify(namesAfterInvalid) === JSON.stringify(['主办方选手', '挑战者阿远', '并列选手']),
  'invalidated score is removed from provisional leaderboard',
)
const hostCountsAfterInvalid = await texts('.host-count .host-count-value')
ok(
  JSON.stringify(hostCountsAfterInvalid) === JSON.stringify(['4', '3', '0', '1']),
  `host counts show 4 entries / 3 submitted / 1 invalidated (${hostCountsAfterInvalid.join(', ')})`,
)
let eventMessages = await texts('.event-msg')
ok(
  eventMessages.some((message) => message.includes('作废了 九环选手 的成绩：靶纸照片与环值不符')),
  'invalidation written to audit events',
)

await page.locator('.host-entry', { hasText: '九环选手' }).locator('.host-entry-btn', { hasText: '恢复成绩' }).click()
await waitDialog(/恢复被作废的成绩/)
ok((await dialogMessage()).includes('九环选手') && (await dialogMessage()).includes('9 环'), 'restore dialog names player and original score')
await dialogButton('确认恢复')
await waitDialogClosed()
await page.locator('.host-entry', { hasText: '九环选手' }).locator('.entry-state.is-submitted').waitFor({ timeout: 8000 })
await page.waitForFunction(
  () => document.querySelectorAll('.lb-row:not(.lb-row--head)').length === 4,
  undefined,
  { timeout: 8000 },
)
const namesAfterRestore = await texts('.lb-row:not(.lb-row--head) .lb-name')
ok(
  JSON.stringify(namesAfterRestore) === JSON.stringify(['主办方选手', '挑战者阿远', '并列选手', '九环选手']),
  'restored score returns to provisional leaderboard',
)
eventMessages = await texts('.event-msg')
ok(
  eventMessages.some((message) => message.includes('恢复了 九环选手 被作废的成绩')),
  'restore written to audit events',
)
await shot('43-host-invalid-restore-events')

await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.match-page .host-section')
ok((await page.locator('.host-entry').count()) === 4 && (await page.locator('.entry-state.is-invalid').count()) === 0, 'invalidated/restored state persists after reload')
const persistedEvents = await texts('.event-msg')
ok(
  persistedEvents.some((message) => message.includes('作废了 九环选手 的成绩')) &&
    persistedEvents.some((message) => message.includes('恢复了 九环选手 被作废的成绩')),
  'audit events persist after reload',
)

// 公布最终榜并锁定
await page.locator('.host-publish-btn').click()
await waitDialog(/公布最终榜/)
ok((await dialogMessage()).includes('成绩与排名全部锁定'), 'publish confirm warns results are locked')
await dialogButton('确认公布')
await waitDialogClosed()
await waitText('.phase-pill', /最终榜已公布/)
await page.locator('.lb-provisional').waitFor({ state: 'detached', timeout: 8000 })
ok((await page.locator('.lb-provisional').count()) === 0, 'provisional banner removed after publish')
ok((await txt('.countdown-done-text')) === '成绩已锁定', 'published match shows locked notice')
ok((await page.locator('.host-action-btn').count()) === 0 && (await page.locator('.host-publish-btn').count()) === 0, 'host mutation actions hidden after publish')
ok((await page.locator('.host-entry-btn').count()) === 0, 'host entry mutation buttons hidden after publish')
const finalNames = await texts('.lb-row:not(.lb-row--head) .lb-name')
ok(
  JSON.stringify(finalNames) === JSON.stringify(['主办方选手', '挑战者阿远', '并列选手', '九环选手']),
  'published final leaderboard has all four entries in rank order',
)
const finalEvents = await texts('.event-msg')
ok(finalEvents[0] === '公布最终榜单', 'publish written to audit events as latest entry')
await shot('44-host-published-final-board')

const lateInvalidate = await onlineApi('POST', `/matches/${matchCode}/host/entries/${fourthEntryId}/invalidate`, {
  headers: { 'X-Host-Token': hostToken },
  data: { reason: '公布后尝试作废' },
})
ok(
  lateInvalidate.status === 409 && lateInvalidate.body?.error?.code === 'MATCH_PUBLISHED',
  'published match rejects invalidation with 409 MATCH_PUBLISHED',
)
const lateJoin = await onlineApi('POST', `/matches/${matchCode}/join`, {
  data: { deviceId: 'e2e-late-device-0003', nickname: '迟到选手', club: '迟到箭馆' },
})
ok(
  lateJoin.status === 409 && lateJoin.body?.error?.code === 'MATCH_FINISHED',
  'published match rejects new join with 409 MATCH_FINISHED',
)

// 参与者刷新后看到最终榜与同总环小分名次说明
await page2.reload({ waitUntil: 'networkidle' })
await page2.waitForSelector('.match-page .lb-card')
ok((await txtOn(page2, '.phase-pill')) === '最终榜已公布', 'participant sees published phase after refresh')
ok((await page2.locator('.lb-provisional').count()) === 0 && (await page2.locator('.host-section').count()) === 0, 'participant sees public final board without host controls')
ok((await page2.locator('.lb-row:not(.lb-row--head)').count()) === 4, 'participant sees four final leaderboard rows')
const participantNames = (await page2.locator('.lb-name').allTextContents()).map(norm)
ok(
  JSON.stringify(participantNames) === JSON.stringify(['主办方选手', '挑战者阿远', '并列选手', '九环选手']),
  'participant sees the same final order',
)
ok((await page2.locator('.lb-tie-tag').count()) === 2, 'participant sees tie markers on both second-place rows')
ok((await page2.locator('.lb-me-tag').count()) === 1 && (await txtOn(page2, '.lb-me-tag')) === '我', 'participant own row is marked')
ok(
  (await txtOn(page2, '.my-rank-text')) === '第 2 名 · 与第 1 名总环相同，按小分排定名次',
  'participant rank explains tie on total score broken by X count',
)
await page2.locator('.my-action-btn', { hasText: '查看我的靶纸' }).click()
await page2.waitForSelector('.photo-sheet .photo-image')
ok((await txtOn(page2, '.photo-meta')).includes('PNG'), 'participant can view own uploaded photo')
await page2.locator('.sheet-root .sheet-close').click()
await page2.locator('.sheet-root').waitFor({ state: 'detached', timeout: 8000 })
await shotOn(page2, '45-participant-published-final-board')
await context2.close()

// 320px 窄屏与三主题下的新页面布局检查
await page.setViewportSize({ width: 320, height: 720 })
for (const theme of ['dark', 'contrast', 'light']) {
  await page.goto(`${BASE_URL}/#/pages/settings/settings`, { waitUntil: 'networkidle' })
  await page.waitForSelector('.settings-page .appearance-grid')
  await page.locator(`.appearance-card--${theme}`).click()
  await page.waitForTimeout(250)
  ok((await page.evaluate(() => document.documentElement.dataset.theme)) === theme, `theme ${theme} applied for narrow layout pass`)

  await page.goto(`${BASE_URL}/#/pages/online/online`, { waitUntil: 'networkidle' })
  await page.locator('.online-page').waitFor()
  ok((await page.locator(`.online-page.theme-${theme}`).count()) === 1, `online hub has theme-${theme}`)
  const hubOverflow = await layoutOverflow(
    '.online-hero, .online-page .join-card, .online-page .online-action-row, .online-page .known-card, .online-page .rules-card',
  )
  ok(hubOverflow.length === 0, `online hub no horizontal overflow at 320px (${theme}) ${JSON.stringify(hubOverflow)}`)
  await shot(`60-online-hub-${theme}-320`)

  await page.locator('.known-card').first().click()
  await page.waitForSelector('.match-page .match-hero')
  ok((await page.locator(`.match-page.theme-${theme}`).count()) === 1, `match detail has theme-${theme}`)
  const matchOverflow = await layoutOverflow(
    '.match-hero, .match-page .info-card, .match-page .my-card, .match-page .lb-card, .match-page .host-counts, .match-page .host-actions, .match-page .host-entry, .match-page .events-card',
  )
  ok(matchOverflow.length === 0, `match detail no horizontal overflow at 320px (${theme}) ${JSON.stringify(matchOverflow)}`)
  await shot(`61-match-${theme}-320`)

  if (theme === 'light') {
    await page.locator('.topbar-back').click()
    await page.locator('.online-page .create-match-btn').waitFor()
    await page.locator('.create-match-btn').click()
    await page.waitForSelector('.match-create-page')
    ok((await page.locator('.match-create-page.theme-light').count()) === 1, 'create match page has theme-light')
    const createOverflow = await layoutOverflow(
      '.create-lead, .match-create-page .form-card, .match-create-page .summary-card, .match-create-page .dock-inner',
    )
    ok(createOverflow.length === 0, `create match page no horizontal overflow at 320px (${JSON.stringify(createOverflow)})`)
    await shot('62-match-create-light-320')
    await page.locator('.topbar-back').click()
    await page.locator('.online-page').waitFor()
  }
}
ok(typeof webDeviceId === 'string' && webDeviceId.length >= 8, 'online store persisted a device id')
pass('online match end-to-end, API integrity, audit trail and narrow/theme layouts verified')

// ============================================================================
step('Expired match: automatic phase switch and submit blocking')
// ============================================================================
// 用 API 创建一场"已开赛、24 秒后截止"的短窗比赛，通过 UI 报名并记分，验证：
// 1) 到达截止时间后，即使没有手动刷新，记分台提交面板也会从"进行中"切到"已截止 · 可补交"再到"已截止 · 待公布"；
// 2) 宽限期结束后提交按钮禁用并给出原因；比赛详情 / 比赛记录不再显示"进行中"；
// 3) 服务端对迟到提交返回 409 MATCH_CLOSED 并已持久化 closed 状态。
const shortBase = Date.now()
const shortCreate = await onlineApi('POST', '/matches', {
  data: {
    title: '截止一致性短窗赛',
    description: '验证比赛截止前后阶段显示与提交拦截',
    hostName: '计时箭馆',
    config: { bowType: 'recurve', distanceM: 10, faceId: 'wa122', arrowsPerEnd: 1, endsCount: 1 },
    startsAt: new Date(shortBase - 5000).toISOString(),
    closesAt: new Date(shortBase + 24000).toISOString(),
    participantLimit: 5,
    leaderboardMode: 'after_close',
    photoPolicy: 'none',
  },
})
ok(shortCreate.status === 201 && shortCreate.body?.match?.code, 'short-window match created via API')
const shortCode = shortCreate.body.match.code
const shortClosesMs = Date.parse(shortCreate.body.match.closesAt)
const shortGraceMs = Date.parse(shortCreate.body.match.graceEndsAt) - shortClosesMs
ok(
  shortGraceMs > 0 && shortGraceMs <= 10000,
  `E2E backend uses a short grace window (${shortGraceMs}ms; start it with ONLINE_GRACE_MS=3000)`,
)

await page.goto(`${BASE_URL}/#/pages/online/online`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.online-page')
await page.locator('.health-chip.is-online').waitFor({ state: 'visible', timeout: 10000 })
await page.locator('.join-code-input input').fill(shortCode)
await page.locator('.join-go-btn').click()
await page.waitForSelector('.match-page .join-card', { timeout: 10000 })
ok((await txt('.phase-pill')) === '进行中', 'short-window match opens in progress')
await page.locator('.join-card input').nth(0).fill('短窗选手')
await page.locator('.join-card input').nth(1).fill('计时箭馆')
await page.locator('.join-submit').click()
await page.waitForSelector('.match-page .my-card')
await page.locator('.my-start-btn').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.match-mode-title')) === '截止一致性短窗赛', 'short-window match scoring page identified')

// 放弃线上赛本机记分：返回比赛详情并保留重新开始记分的入口
await page.locator('.early-btn--danger').click()
await waitDialog(/放弃本场记分/)
const matchAbandonMsg = await dialogMessage()
ok(matchAbandonMsg.includes('不会提交比赛'), 'match abandon dialog explains score will not be submitted')
ok(matchAbandonMsg.includes('不会进入训练记录与统计'), 'match abandon dialog explains exclusion from history/stats')
await dialogButton('确认放弃')
await waitDialogClosed()
await page.waitForSelector('.match-page .my-pending-block', { timeout: 10000 })
ok((await txt('.my-pending-title')) === '尚未提交成绩', 'match abandon returns to pending scorecard')
ok((await page.locator('.my-start-btn').count()) === 1, 'match abandon allows starting scoring again')
await page.locator('.my-start-btn').click()
await page.waitForSelector('.scoring-page .keypad')
ok((await txt('.match-mode-title')) === '截止一致性短窗赛', 'restarted match scoring keeps same match')
ok((await scoringTotal()) === '0', 'restarted match scoring starts from zero')
await clickKeyValue('10')
await page.waitForSelector('.submit-sheet')
ok((await txt('.submit-window-value')) === '进行中', 'submit sheet starts in open phase')
ok((await txt('.submit-window-desc')).includes('截止时间'), 'open phase note shows deadline')
ok(!(await isDisabledOn(page, '.submit-sheet .submit-btn.btn-primary')), 'submit button enabled while match is open')
await shot('46-scoring-open-window')

// 到达截止时间：面板自动切到宽限期，仍可提交
await page.waitForFunction(
  () => {
    const el = document.querySelector('.submit-sheet .submit-window-value')
    return !!el && (el.textContent || '').includes('可补交')
  },
  undefined,
  { timeout: Math.max(4000, shortClosesMs - Date.now() + 8000), polling: 250 },
)
ok((await txt('.submit-window-value')) === '已截止 · 可补交', 'submit sheet switches from in-progress to grace automatically')
ok((await txt('.submit-window-desc')).includes('宽限期内仍可提交'), 'grace window note explains submission is still allowed')
ok(!(await isDisabledOn(page, '.submit-sheet .submit-btn.btn-primary')), 'submit button still enabled during grace')
await shot('46a-scoring-grace-window')

// 宽限期结束：面板自动切到已截止待公布，按钮禁用并解释原因
await page.waitForFunction(
  () => {
    const el = document.querySelector('.submit-sheet .submit-window-value')
    return !!el && (el.textContent || '').includes('待公布')
  },
  undefined,
  { timeout: Math.max(4000, shortClosesMs + shortGraceMs - Date.now() + 8000), polling: 250 },
)
ok((await txt('.submit-window-value')) === '已截止 · 待公布', 'submit sheet switches to closed after grace automatically')
ok(
  (await txt('.submit-window-desc')) === '比赛已截止且补交宽限期已结束，无法再提交成绩。',
  'closed note explains submission is blocked',
)
ok(await isDisabledOn(page, '.submit-sheet .submit-btn.btn-primary'), 'submit button disabled after grace ends')
ok((await txt('.submit-sheet .submit-btn.btn-primary')) === '当前无法提交', 'submit button label switches to cannot-submit')
ok((await txt('.submit-blocked-hint')) === '比赛已截止，无法提交成绩', 'blocked hint shown under submit actions')
await shot('46b-scoring-closed-blocked')

// 退出记分台回到比赛详情：不再提供"开始记分"按钮，并说明已无法提交
await page.locator('.submit-sheet .submit-btn.btn-ghost').click()
await page.waitForTimeout(200)
await page.locator('.topbar-back').click()
await waitDialog(/离开记分台/)
ok((await dialogMessage()).includes('未提交前不会计入榜单'), 'exit dialog reminds local score is not submitted')
await dialogButton('返回比赛详情')
await waitDialogClosed()
await page.waitForSelector('.match-page .my-pending-block', { timeout: 10000 })
await waitText('.phase-pill', /已截止 · 待公布/)
ok((await txt('.my-pending-title')) === '尚未提交成绩', 'match detail keeps pending title')
ok(
  (await txt('.my-pending-desc')) === '比赛已截止且补交宽限期已结束，无法再提交成绩。',
  'match detail explains why pending score cannot be submitted',
)
ok((await page.locator('.my-start-btn').count()) === 0, 'start scoring button hidden once match is closed')
await shot('46c-match-closed-blocked')

// 竞赛大厅：已报名比赛的卡片不再显示"进行中"
await page.goto(`${BASE_URL}/#/pages/online/online`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.online-page .known-card')
ok((await page.locator('.known-card').count()) === 2, 'hub lists both known matches')
const shortKnownCard = page.locator('.known-card', { hasText: '截止一致性短窗赛' }).first()
await shortKnownCard.waitFor({ state: 'visible', timeout: 10000 })
ok(
  norm(await shortKnownCard.locator('.known-phase').textContent()) === '已截止 · 待公布',
  'hub known-match card no longer shows in-progress after expiry',
)
ok(
  (await shortKnownCard.locator('.known-tag--entry').count()) === 1 &&
    (await shortKnownCard.locator('.known-tag--session').count()) === 1,
  'hub card keeps joined and local-score tags',
)
await shot('46d-hub-expired-known')

// 记录页「比赛记录」：单独归档并显示真实阶段与"未提交"，不再误显示"进行中"
await page.goto(`${BASE_URL}/#/pages/history/history`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.history-page .record-tabs')
await page.locator('.record-tab', { hasText: '比赛记录' }).click()
await page.waitForSelector('.match-record')
ok((await page.locator('.match-record').count()) === 2, 'match records tab lists both matches')
const shortRecord = page.locator('.match-record', { hasText: '截止一致性短窗赛' }).first()
await shortRecord.waitFor({ state: 'visible', timeout: 8000 })
ok(
  norm(await shortRecord.locator('.match-phase-pill').textContent()) === '已截止 · 待公布',
  'records page match tab shows expired phase',
)
ok(
  norm(await shortRecord.locator('.match-record-score').textContent()) === '未提交',
  'records page shows unsubmitted instead of in-progress after expiry',
)
const shortRecordNote = norm(await shortRecord.locator('.match-record-note').textContent())
ok(
  shortRecordNote.includes('已记 1/1 箭') && shortRecordNote.includes('已截止，无法提交'),
  `records page explains local score can no longer be submitted (${shortRecordNote})`,
)
ok(norm(await shortRecord.locator('.match-record-code').textContent()) === shortCode, 'expired match record shows its code')
await shot('46e-history-expired-match')

// 服务端最终判定：迟到提交被拒，自动关闭状态已持久化
const shortStored = await page.evaluate(() => {
  try {
    return JSON.parse(localStorage.getItem('shihuanji:online:v1') || '{}')
  } catch {
    return {}
  }
})
const shortEntry = shortStored?.matches?.[shortCode]?.entry
ok(
  typeof shortEntry?.entryToken === 'string' && shortEntry.entryToken.length > 0,
  'short match entry token persisted locally',
)
const shortLateSubmit = await onlineApi('POST', `/matches/${shortCode}/entries/${shortEntry.entryId}/scorecard`, {
  headers: { 'X-Entry-Token': shortEntry.entryToken },
  data: { ends: [[{ value: 10, isX: false }]] },
})
ok(
  shortLateSubmit.status === 409 && shortLateSubmit.body?.error?.code === 'MATCH_CLOSED',
  'server rejects late submit with 409 MATCH_CLOSED',
)
const shortDetail = await onlineApi('GET', `/matches/${shortCode}`)
ok(
  shortDetail.status === 200 &&
    shortDetail.body?.match?.phase === 'closed' &&
    shortDetail.body?.match?.status === 'closed',
  'server auto-close persisted closed state',
)
await tab('首页')
await page.waitForSelector('.home-page')
pass('expired match phase transition and submit blocking verified')

// ============================================================================
step('Summary')
// ============================================================================
const unexpectedConsole = consoleIssues.filter((issue) => {
  const text = issue.text
  if (issue.phase === 'offline' || issue.phase === 'after-offline') {
    if (/ERR_INTERNET_DISCONNECTED|Failed to load resource|net::ERR/i.test(text)) return false
  }
  if (/favicon|manifest|Failed to load resource.*404/i.test(text) && issue.phase === 'boot') return false
  return true
})

console.log(`\nAssertions passed: ${checks}`)
console.log(`Screenshots: ${OUT_DIR}`)
if (pageErrors.length > 0) {
  console.error('Page errors:', JSON.stringify(pageErrors, null, 2))
}
if (unexpectedConsole.length > 0) {
  console.error('Console issues:', JSON.stringify(unexpectedConsole, null, 2))
}
await browser.close()
if (pageErrors.length > 0 || unexpectedConsole.length > 0) {
  console.error('\nE2E finished with runtime errors.')
  process.exit(1)
}
console.log('\nE2E smoke test passed.')
