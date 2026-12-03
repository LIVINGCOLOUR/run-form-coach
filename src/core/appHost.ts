// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）の中で開いているかと、アプリの側とのやりとりの口。
// 入り口に共通のもの（声とメトロノームの nativeSound.ts も使う）。腰スマホ・センサーランのやりとりは modes/phone/native/bridge.ts。
// Safari・Bluefy では nativeHost() が null なので、ここは何もしない（ウェブのふるまいは変えない）。

interface Handler {
  postMessage(x: unknown): Promise<unknown>
}

// アプリの中で開いているか。アプリの側の受け口（WKScriptMessageHandlerWithReply の 'rfc'）
export function nativeHost(): Handler | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { webkit?: { messageHandlers?: { rfc?: Handler } } }
  return w.webkit?.messageHandlers?.rfc ?? null
}

// アプリの側への頼み
export async function nativeCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const h = nativeHost()
  if (!h) throw new Error('アプリの中ではありません')
  return (await h.postMessage({ cmd, ...args })) as T
}

// アプリの側から届く知らせ（window.__rfcNative.on(種類, 中身)）
type Listener = (payload: unknown) => void
const listeners = new Map<string, Set<Listener>>()
export function onNative(type: string, f: Listener): () => void {
  let s = listeners.get(type)
  if (!s) listeners.set(type, (s = new Set()))
  s.add(f)
  return () => {
    s.delete(f)
  }
}

// アプリの側が呼ぶ入り口（window.__rfcNative）。ほかの口（bridge.ts の logText）は、ここで作ったものに足す
export function nativeHooks(): Record<string, unknown> | null {
  if (typeof window === 'undefined' || !nativeHost()) return null
  const w = window as unknown as { __rfcNative?: Record<string, unknown> }
  w.__rfcNative ??= {
    on: (type: string, payload: unknown) => {
      for (const f of listeners.get(type) ?? []) f(payload)
    },
  }
  return w.__rfcNative
}
nativeHooks()
