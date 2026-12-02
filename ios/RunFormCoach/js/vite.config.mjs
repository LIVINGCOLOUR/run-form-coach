// アプリ（ios/RunFormCoach）の中で、JavaScriptCore で動かす腰スマホの計算（src/modes/phone/native/core.ts）を1つの JS にする。
//   npx vite build --config ios/RunFormCoach/js/vite.config.mjs   （build.sh が呼ぶ）
// JavaScriptCore には import も DOM もないので、1つのファイルの IIFE にして、グローバルの RFC に載せる。
// 置き場所はアプリに入れるウェブの束（ios/RunFormCoach/web/。作ったものなのでリポジトリに入れない）
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  configFile: false,
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('../web/', import.meta.url)),
    emptyOutDir: false,
    minify: false,
    target: 'es2020',
    lib: {
      entry: fileURLToPath(new URL('../../../src/modes/phone/native/core.ts', import.meta.url)),
      name: 'RFC',
      formats: ['iife'],
      fileName: () => 'phone-core.js',
    },
  },
})
