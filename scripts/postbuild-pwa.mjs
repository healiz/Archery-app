import { createHash } from 'node:crypto'
import { copyFile, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist', 'build', 'h5')
const manifestSource = path.join(rootDir, 'pwa', 'manifest.webmanifest')

/** 递归收集构建产物中的全部文件（相对 posix 路径）。 */
async function collectFiles(dir, base = dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full, base)))
    } else if (entry.isFile()) {
      files.push(path.relative(base, full).split(path.sep).join('/'))
    }
  }
  return files
}

function buildServiceWorker({ version, precache }) {
  return `/* 十环记 Service Worker · 构建时自动生成，请勿手动修改 */
const VERSION = ${JSON.stringify(version)}
const CACHE_PREFIX = 'shihuanji-'
const CACHE_NAME = CACHE_PREFIX + VERSION
const PRECACHE_URLS = ${JSON.stringify(precache, null, 2)}
const NAV_FALLBACK = './index.html'

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME)
      await cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' })))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  let url
  try {
    url = new URL(request.url)
  } catch (error) {
    return
  }
  if (url.origin !== self.location.origin) return
  // 比赛 API 不经过 Service Worker 缓存：同源 /api 代理部署时也始终直连网络。
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return

  // 页面导航：网络优先，离线或失败时回退到缓存的 index.html（hash 路由复用同一入口）。
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request)
          if (fresh && fresh.ok) {
            const cache = await caches.open(CACHE_NAME)
            await cache.put(NAV_FALLBACK, fresh.clone())
            return fresh
          }
          throw new Error('Bad navigation response')
        } catch (error) {
          const cache = await caches.open(CACHE_NAME)
          const cached = (await cache.match(NAV_FALLBACK)) || (await cache.match('./'))
          return cached || Response.error()
        }
      })(),
    )
    return
  }

  // 静态资源：缓存优先，未命中时走网络并顺手写入运行时缓存。
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(request, { ignoreSearch: true })
      if (cached) return cached

      try {
        const response = await fetch(request)
        if (response && response.ok && response.type === 'basic') {
          await cache.put(request, response.clone())
        }
        return response
      } catch (error) {
        const retry = await cache.match(NAV_FALLBACK)
        if (request.destination === 'document' && retry) return retry
        return Response.error()
      }
    })(),
  )
})
`
}

function patchIndexHtml(html, { version }) {
  let next = html

  if (!/rel=["']manifest["']/.test(next)) {
    next = next.replace(
      '</head>',
      `    <link rel="manifest" href="./manifest.webmanifest" />\n  </head>`,
    )
  }

  if (!/name=["']theme-color["']/.test(next)) {
    next = next.replace('</head>', `    <meta name="theme-color" content="#173F35" />\n  </head>`)
  }

  next = next.replace(
    '</head>',
    `    <meta name="shihuanji-build" content="${version}" />\n  </head>`,
  )
  return next
}

async function main() {
  try {
    const info = await stat(distDir)
    if (!info.isDirectory()) throw new Error('not a directory')
  } catch (error) {
    console.error(`[postbuild] 未找到 H5 构建目录：${distDir}`)
    console.error('[postbuild] 请先运行 uni build 生成 H5 产物。')
    process.exit(1)
  }

  // 1. 复制 manifest 到站点根目录，供 <link rel="manifest"> 引用。
  await copyFile(manifestSource, path.join(distDir, 'manifest.webmanifest'))

  // 2. 收集需要预缓存的文件（排除 sw.js 自身）。
  const files = (await collectFiles(distDir))
    .filter((file) => file !== 'sw.js' && !file.endsWith('.map'))
    .sort()

  // 3. 根据全部预缓存文件的内容生成版本号。
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file)
    hash.update(await readFile(path.join(distDir, file)))
  }
  const version = hash.digest('hex').slice(0, 10)

  // 4. 生成 Service Worker。
  const precache = ['./', ...files.map((file) => `./${file}`)]
  const sw = buildServiceWorker({ version, precache })
  await writeFile(path.join(distDir, 'sw.js'), sw, 'utf8')

  // 5. 为 index.html 补齐 PWA 相关的 meta 与构建标记。
  const indexPath = path.join(distDir, 'index.html')
  const indexHtml = await readFile(indexPath, 'utf8')
  await writeFile(indexPath, patchIndexHtml(indexHtml, { version }), 'utf8')

  console.log(`[postbuild] PWA 资源已就绪：${files.length} 个预缓存文件，版本 ${version}`)
  console.log(`[postbuild] 输出目录：${distDir}`)
}

main().catch((error) => {
  console.error('[postbuild] 生成 PWA 资源失败：', error)
  process.exit(1)
})
