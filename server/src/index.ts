import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app'
import { JsonStore } from './store'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// 源码位于 server/src，打包产物位于 server/dist，二者向上两级都是仓库根目录。
const rootDir = path.resolve(__dirname, '..', '..')
const port = Number(process.env.PORT || 8787)
const host = process.env.HOST || '0.0.0.0'
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(rootDir, 'server', 'data')
const graceEnv = Number(process.env.ONLINE_GRACE_MS)
const graceMs = Number.isFinite(graceEnv) && graceEnv > 0 ? graceEnv : undefined

function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((item): item is os.NetworkInterfaceInfo =>
      Boolean(item && item.family === 'IPv4' && !item.internal),
    )
    .map((item) => item.address)
}

async function main(): Promise<void> {
  const store = new JsonStore(path.join(dataDir, 'db.json'), path.join(dataDir, 'uploads'))
  await store.init()
  const server = http.createServer(createApp({ store, ...(graceMs ? { graceMs } : {}) }))

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[online] 端口 ${port} 已被占用，可通过 PORT=其他端口 启动。`)
    } else {
      console.error('[online] 启动失败：', error)
    }
    process.exit(1)
  })

  server.listen(port, host, () => {
    const isLan = host === '0.0.0.0' || host === '::'
    const origin = `http://${isLan ? '127.0.0.1' : host}:${port}`
    console.log(`[online] 本地比赛 API 服务已启动：${origin}`)
    console.log(`[online] 健康检查：${origin}/api/health`)
    if (isLan) {
      for (const address of lanAddresses()) {
        console.log(`[online] 局域网 API 地址：http://${address}:${port}/api/health（这是 API 服务，不是网页入口）`)
      }
    }
    console.log(`[online] 数据目录：${dataDir}`)
    if (graceMs) console.log(`[online] 补交宽限期：${graceMs} ms（ONLINE_GRACE_MS 覆盖）`)
    console.log('[online] 这是 API 服务，浏览器直接打开根路径只会看到说明；H5 网页入口在 4173 端口（npm run preview:h5 或 npm run start:local），/api 会自动代理到本服务。')
  })

  const shutdown = () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 1500).unref()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error) => {
  console.error('[online] 启动失败：', error)
  process.exit(1)
})
