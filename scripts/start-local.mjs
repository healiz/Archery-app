/**
 * 一键启动本地线上赛演示环境：本地比赛服务（默认 8787）+ H5 预览服务（默认 4173）。
 *
 * 通常通过 `npm run start:local` 使用（会先构建 H5 与服务端）。
 * 也可直接运行 `node scripts/start-local.mjs`（需已存在构建产物）。
 *
 * 可选环境变量：
 *   ONLINE_PORT   本地比赛服务端口，默认 8787
 *   PREVIEW_PORT  H5 预览端口，默认 4173
 *   DATA_DIR      比赛数据目录，默认 server/data
 *   ONLINE_GRACE_MS 补交宽限期毫秒数，默认 900000（15 分钟）
 *   ONLINE_HOST   比赛服务监听地址，默认 0.0.0.0（供局域网设备直接访问 API）
 *   API_TARGET    H5 预览代理到的比赛服务地址，默认 http://127.0.0.1:${ONLINE_PORT}
 *   HOST          预览服务监听地址（与 preview.mjs 一致，默认 0.0.0.0 允许局域网访问）
 *   --local       仅本机访问（预览与比赛服务都只监听 127.0.0.1）；--lan 保留为兼容别名
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const serverEntry = path.join(rootDir, 'server', 'dist', 'index.mjs')
const previewEntry = path.join(rootDir, 'scripts', 'preview.mjs')
const h5Index = path.join(rootDir, 'dist', 'build', 'h5', 'index.html')

const localMode = process.argv.includes('--local')
const onlinePort = Number(process.env.ONLINE_PORT || 8787)
const previewPort = Number(process.env.PREVIEW_PORT || 4173)

function fail(message) {
  console.error(`[start-local] ${message}`)
  process.exit(1)
}

if (!Number.isInteger(onlinePort) || onlinePort <= 0 || onlinePort > 65535) {
  fail('ONLINE_PORT 必须是 1–65535 的端口号。')
}
if (!Number.isInteger(previewPort) || previewPort <= 0 || previewPort > 65535) {
  fail('PREVIEW_PORT 必须是 1–65535 的端口号。')
}
if (onlinePort === previewPort) {
  fail('ONLINE_PORT 与 PREVIEW_PORT 不能相同。')
}
if (!existsSync(serverEntry)) {
  fail('缺少 server/dist/index.mjs，请先运行 npm run server:build（或直接 npm run start:local）。')
}
if (!existsSync(h5Index)) {
  fail('缺少 dist/build/h5/index.html，请先运行 npm run build:h5（或直接 npm run start:local）。')
}

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(rootDir, 'server', 'data')
const apiTarget = process.env.API_TARGET || `http://127.0.0.1:${onlinePort}`

const children = []
let stopping = false
let forcedExitTimer = null

function stopAll(exitCode) {
  if (stopping) return
  stopping = true
  process.exitCode = exitCode
  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill()
      } catch {
        // 子进程可能已经退出。
      }
    }
  }
  // 兜底：个别平台上子进程不响应终止信号时，避免父进程一直挂着。
  forcedExitTimer = setTimeout(() => process.exit(exitCode), 3000)
  forcedExitTimer.unref?.()
}

function launch(name, args, env) {
  const child = spawn(process.execPath, args, {
    cwd: rootDir,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  })
  child.on('error', (error) => {
    console.error(`[start-local] ${name} 启动失败：`, error)
    stopAll(1)
  })
  child.on('exit', (code, signal) => {
    if (stopping) return
    console.error(
      `[start-local] ${name} 已退出（${signal ? `信号 ${signal}` : `退出码 ${code ?? 0}`}），正在停止另一个进程。`,
    )
    stopAll(typeof code === 'number' && code !== 0 ? code : 1)
  })
  children.push(child)
  return child
}

process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
process.on('SIGHUP', () => stopAll(0))

console.log('[start-local] 启动本地比赛服务与 H5 预览……')
console.log(`[start-local] 数据目录：${dataDir}`)
if (process.env.ONLINE_GRACE_MS) {
  console.log(`[start-local] 提交宽限期：${process.env.ONLINE_GRACE_MS} ms`)
}

const serverEnv = {
  PORT: String(onlinePort),
  HOST: process.env.ONLINE_HOST || (localMode ? '127.0.0.1' : '0.0.0.0'),
  DATA_DIR: dataDir,
}
if (process.env.ONLINE_GRACE_MS) serverEnv.ONLINE_GRACE_MS = process.env.ONLINE_GRACE_MS

const previewEnv = {
  PORT: String(previewPort),
  API_TARGET: apiTarget,
}
// 预览服务与比赛服务的监听地址分开控制；预览的 HOST 未显式指定时沿用 preview.mjs 的默认值（0.0.0.0）。
if (process.env.HOST) previewEnv.HOST = process.env.HOST

launch('比赛服务', [serverEntry], serverEnv)
launch('H5 预览', [previewEntry, ...(localMode ? ['--local'] : [])], previewEnv)

const host = process.env.HOST || (localMode ? '127.0.0.1' : '0.0.0.0')
const isLan = host === '0.0.0.0' || host === '::'
const displayHost = isLan ? 'localhost' : host
console.log(`[start-local] 打开 http://${displayHost}:${previewPort}/ 即可体验线上赛；按 Ctrl+C 同时停止两个服务。`)
if (isLan) {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === 'IPv4' && !item.internal)
    .map((item) => item.address)
  for (const address of addresses) {
    console.log(`[start-local] 手机/局域网访问 H5：http://${address}:${previewPort}/（请确认手机与电脑同一 Wi-Fi，并已放行 Node.js 防火墙）`)
  }
  console.log(`[start-local] 注意：${onlinePort} 端口是线上赛 API 服务（健康检查 /api/health），不是网页入口；手机和浏览器都请访问 ${previewPort} 端口。`)
}
if (apiTarget !== `http://127.0.0.1:${onlinePort}`) {
  console.log(`[start-local] H5 的 /api 将代理到 ${apiTarget}`)
}
