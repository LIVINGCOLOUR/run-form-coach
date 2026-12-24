import { installBtShim } from './btShim'

// アプリの中のウェブの画面に入れる navigator.bluetooth の代わり（btShim.ts）。
// ios/RunFormCoach/js/vite.config.mjs が1つの JS（web/bt-shim.js）にし、アプリ（WebHost.swift）がページを開く前に入れる。
// 画面が作られるより先に入っている必要がある（ホームは、navigator.bluetooth があるかを見て、センサーの枠を出すか決めるため。ble.ts の supported）
type Handler = { postMessage(x: unknown): unknown }
const w = window as unknown as { webkit?: { messageHandlers?: { rfc?: Handler } }; navigator: Navigator }
const h = w.webkit?.messageHandlers?.rfc
if (h && !(navigator as Navigator & { bluetooth?: unknown }).bluetooth) {
  installBtShim(window as unknown as Record<string, unknown>, {
    send: (msg) => {
      const r = h.postMessage({ cmd: 'bt', ...msg }) as Promise<unknown> | undefined
      r?.catch?.(() => {})
    },
  })
}
