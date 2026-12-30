import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'server', 'dist')
const outfile = path.join(outDir, 'index.mjs')

await mkdir(outDir, { recursive: true })
const result = await build({
  absWorkingDir: rootDir,
  entryPoints: [path.join(rootDir, 'server', 'src', 'index.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: false,
  logLevel: 'warning',
  banner: {
    js: '/* 十环记本地比赛服务 · 由 scripts/build-server.mjs 打包生成，请勿手动修改 */',
  },
})

if (result.errors.length > 0) {
  console.error('[server] 打包失败')
  process.exit(1)
}
console.log(`[server] 已打包本地比赛服务：${path.relative(rootDir, outfile)}`)
