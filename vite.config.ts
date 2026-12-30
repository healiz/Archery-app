import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

// 本地比赛服务地址：开发服务器把 /api 代理过去，避免跨域并让 H5 与服务同源。
const apiTarget = process.env.API_TARGET || 'http://127.0.0.1:8787'
// GitHub Pages 项目站点部署在 /<repo>/ 子路径下，可通过 H5_BASE 覆盖；默认根路径。
const base = process.env.H5_BASE || '/'

// https://vitejs.dev/config/
export default defineConfig({
  base,
  plugins: [uni()],
  server: {
    host: true,
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
})
