import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist', 'build', 'h5')
// 默认监听全部网卡，同一局域网内的手机可直接访问；`--local` 或 HOST=127.0.0.1 可限制为仅本机。
// `--lan` 保留为兼容别名，效果与默认一致。
const localMode = process.argv.includes('--local')
const host = process.env.HOST || (localMode ? '127.0.0.1' : '0.0.0.0')
const port = Number(process.env.PORT || 4173)
// 本地比赛服务：/api/* 由预览服务反代到后端（H5 与 API 同源，局域网手机访问同一个地址即可）。
const apiTarget = new URL(process.env.API_TARGET || 'http://127.0.0.1:8787')

/** 列出可供局域网设备访问的 IPv4 地址。 */
function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === 'IPv4' && !item.internal)
    .map((item) => item.address)
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end(text)
}

function sendApiUnavailable(res) {
  if (res.headersSent) {
    res.destroy()
    return
  }
  const body = JSON.stringify({
    error: {
      code: 'SERVICE_UNAVAILABLE',
      message: '比赛服务未启动或无法连接，请在项目目录运行 npm run server 后重试',
    },
  })
  res.writeHead(502, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/** 把 /api 请求原样转发给本地比赛服务（含请求体与响应流）。 */
function proxyApi(req, res, pathname, search) {
  const headers = { ...req.headers, host: apiTarget.host }
  const upstream = http.request(
    {
      protocol: apiTarget.protocol,
      hostname: apiTarget.hostname,
      port: apiTarget.port || 80,
      method: req.method,
      path: `${pathname}${search}`,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    },
  )
  upstream.setTimeout(60000, () => {
    upstream.destroy(new Error('upstream timeout'))
  })
  upstream.on('error', () => {
    sendApiUnavailable(res)
  })
  req.on('aborted', () => upstream.destroy())
  req.pipe(upstream)
}

async function resolveFile(urlPath) {
  let decoded
  try {
    decoded = decodeURIComponent(urlPath)
  } catch (error) {
    return { error: 400 }
  }

  const relative = decoded.replace(/^\/+/, '')
  let filePath = path.resolve(distDir, relative)
  // 防止路径穿越。
  if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
    return { error: 403 }
  }

  try {
    let info = await stat(filePath)
    if (info.isDirectory()) {
      filePath = path.join(filePath, 'index.html')
      info = await stat(filePath)
    }
    if (info.isFile()) return { filePath, info }
  } catch (error) {
    // 继续尝试 SPA 回退。
  }

  // 无扩展名的路径回退到 index.html（hash 路由与 SPA 都适用）。
  if (!path.extname(decoded)) {
    try {
      const fallback = path.join(distDir, 'index.html')
      const info = await stat(fallback)
      if (info.isFile()) return { filePath: fallback, info, fallback: true }
    } catch (error) {
      return { error: 404 }
    }
  }

  return { error: 404 }
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    sendText(res, 400, 'Bad Request')
    return
  }

  let pathname
  let search
  try {
    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    pathname = parsed.pathname
    search = parsed.search
  } catch (error) {
    sendText(res, 400, 'Bad Request')
    return
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    proxyApi(req, res, pathname, search)
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed')
    return
  }

  const resolved = await resolveFile(pathname)
  if (resolved.error) {
    sendText(res, resolved.error, resolved.error === 404 ? 'Not Found' : 'Request Error')
    return
  }

  const { filePath, info } = resolved
  const ext = path.extname(filePath).toLowerCase()
  const filename = path.basename(filePath)
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'X-Content-Type-Options': 'nosniff',
  }

  if (filename === 'sw.js' || filename === 'index.html' || ext === '.webmanifest') {
    headers['Cache-Control'] = 'no-cache'
  } else if (filePath.includes(`${path.sep}assets${path.sep}`) && /\.[a-f0-9]{6,}\./.test(filename)) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable'
  } else {
    headers['Cache-Control'] = 'no-cache'
  }

  res.writeHead(200, headers)
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  const stream = createReadStream(filePath)
  stream.on('error', () => {
    res.destroy()
  })
  stream.pipe(res)
})

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`[preview] 端口 ${port} 已被占用，可以通过 PORT=另一个端口 npm run preview:h5 指定。`)
  } else {
    console.error('[preview] 启动失败：', error)
  }
  process.exit(1)
})

server.listen(port, host, () => {
  const isLan = host === '0.0.0.0' || host === '::'
  console.log(`[preview] 十环记 H5 预览（本机）：http://${isLan ? 'localhost' : host}:${port}/`)
  if (isLan) {
    const addresses = lanAddresses()
    if (addresses.length > 0) {
      for (const address of addresses) {
        console.log(`[preview] 手机/局域网访问：http://${address}:${port}/`)
      }
    } else {
      console.log('[preview] 未检测到局域网 IPv4 地址，请确认电脑已连接网络。')
    }
    console.log('[preview] 手机需与电脑处于同一局域网；若打不开，请在 Windows 防火墙中放行 Node.js（TCP 入站）。')
    console.log('[preview] 提示：HTTP 内网地址可用于记分、成绩单、统计与导入导出；PWA 安装与离线缓存需要 HTTPS 或 localhost。')
    console.log('[preview] 注意：线上赛 API 服务端口（默认 8787）只提供 /api 接口，浏览器直接打开根路径会提示 API 说明；请统一访问本页面 4173，由 /api 自动代理。')
  } else {
    console.log('[preview] 当前仅监听本机（--local 或 HOST=127.0.0.1）；如需手机通过局域网访问，请去掉 --local 并确认未设置 HOST=127.0.0.1。')
  }
  console.log(`[preview] 静态目录：${distDir}`)
  console.log(`[preview] 比赛 API 代理：/api → ${apiTarget.origin}（线上赛页面需要本地比赛服务已启动）`)
  console.log('[preview] 按 Ctrl+C 停止服务')
})
