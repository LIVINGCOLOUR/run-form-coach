// アプリ（ios/RunFormCoach）に入れる、ウェブの束の外の JS を1つずつ作る（build.sh が呼ぶ。RFC_ENTRY で選ぶ）。
//   RFC_ENTRY=phone  （既定）腰スマホの計算 src/modes/phone/native/core.ts → web/phone-core.js（JavaScriptCore で動かす。グローバルの RFC）
//   RFC_ENTRY=bt     navigator.bluetooth の代わり src/modes/sensor/native/btShim.web.ts → web/bt-shim.js（ウェブの画面に、ページを開く前に入れる）
//   RFC_ENTRY=sensor センサーランの計算 src/modes/sensor/native/core.ts → web/sensor-core.js（JavaScriptCore で動かす。グローバルの RFCS）
// JavaScriptCore には import も DOM もないので、1つのファイルの IIFE にする。
// 置き場所はアプリに入れるウェブの束（ios/RunFormCoach/web/。作ったものなのでリポジトリに入れない）
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const ENTRIES = {
  phone: { entry: '../../../src/modes/phone/native/core.ts', name: 'RFC', file: 'phone-core.js' },
  bt: { entry: '../../../src/modes/sensor/native/btShim.web.ts', name: 'RFCBT', file: 'bt-shim.js' },
  sensor: { entry: '../../../src/modes/sensor/native/core.ts', name: 'RFCS', file: 'sensor-core.js' },
}
const e = ENTRIES[process.env.RFC_ENTRY ?? 'phone']
if (!e) throw new Error(`RFC_ENTRY が違います：${process.env.RFC_ENTRY}`)

export default defineConfig({
  configFile: false,
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL('../web/', import.meta.url)),
    emptyOutDir: false,
    minify: false,
    target: 'es2020',
    lib: {
      entry: fileURLToPath(new URL(e.entry, import.meta.url)),
      name: e.name,
      formats: ['iife'],
      fileName: () => e.file,
    },
  },
})
