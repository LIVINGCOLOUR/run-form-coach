// 試しのアプリに入れる、腰スマホのモードの計算の束（phone-core.js）を作る。
//   npx vite build --config ios/BackgroundSpike/js/vite.config.mjs
// JavaScriptCore には import も DOM もないので、1つのファイルの IIFE にして、グローバルの RFC に載せる
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  configFile: false,
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('../BackgroundSpike/', import.meta.url)),
    emptyOutDir: false,
    minify: false,
    target: 'es2020',
    lib: {
      entry: fileURLToPath(new URL('./entry.ts', import.meta.url)),
      name: 'RFC',
      formats: ['iife'],
      fileName: () => 'phone-core.js',
    },
  },
})
