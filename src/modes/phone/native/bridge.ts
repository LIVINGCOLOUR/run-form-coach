import { PHONE_LOGS, SENSOR_LOGS, writeLogChunk } from '../../../core/storage'
import type { RunLog } from '../../../core/types'
import { sensorLogPayload } from '../../sensor/runLog'
import { loadSettings } from '../../../core/storage'
import { queueUpload } from '../../../core/upload/uploads'
import type { LogChunk } from '../../../core/logChunks'
import type { PhoneLog } from '../log'
import type { Hud } from '../loop'
import type { PhoneKind, PhoneSession, PhoneWhere } from '../session'
import { phoneLogPayload, savePhoneSession } from '../storage'

// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）の中で開いたときの、ウェブの画面とアプリの側のやりとり。
// Safari では nativeHost() が null なので、ここは何もしない（ウェブのふるまいは変えない）。
//
// アプリの中では、測る・声・メトロノーム・60秒ごとの記録の書き出しはアプリの側（JavaScriptCore で native/core.ts）で動く。
// ウェブの画面は、始める・終えるを頼み、1/4秒ごとに届く画面の値（Hud）を出すだけ（画面を消すとウェブの JS は2秒に1回になるため）。
// 走り終わった記録は、アプリの側がファイルに残し、ウェブの画面がそれを読んで、ウェブと同じ入れ物（IndexedDB）に入れ、同じしくみで Mac へ送る
// （core/upload。/lab/ はテスト期間の既定の鍵、ふつうのアプリは手で入れた鍵のときだけ）。アプリが落ちた走りも、次に開いたときに入れる

interface Handler {
  postMessage(x: unknown): Promise<unknown>
}

// アプリの中で開いているか。アプリの側の受け口（WKScriptMessageHandlerWithReply の 'rfc'）
export function nativeHost(): Handler | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { webkit?: { messageHandlers?: { rfc?: Handler } } }
  return w.webkit?.messageHandlers?.rfc ?? null
}

// アプリの側が、ページを開く前に入れておく値（WebHost.swift の WKUserScript。window.__rfcApp）
//   lab：テスト用のページ /lab/ への入り口をホームに出すか（開発用に作ったアプリだけ true。App Store に出すアプリは false）
export interface AppInfo {
  lab: boolean
}
export function appInfo(): AppInfo | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { __rfcApp?: AppInfo }).__rfcApp ?? null
}

// アプリの側への頼み（センサーランの sensor/native/bridge.ts も使う）
export async function nativeCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return call<T>(cmd, args)
}

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const h = nativeHost()
  if (!h) throw new Error('アプリの中ではありません')
  return (await h.postMessage({ cmd, ...args })) as T
}

// アプリの側から届く知らせ（window.__rfcNative.on(種類, 中身)）
type Listener = (payload: unknown) => void
const listeners = new Map<string, Set<Listener>>()
export function onNative(type: string, f: Listener): () => void {
  return on(type, f)
}
function on(type: string, f: Listener): () => void {
  let s = listeners.get(type)
  if (!s) listeners.set(type, (s = new Set()))
  s.add(f)
  return () => {
    s.delete(f)
  }
}
if (typeof window !== 'undefined' && nativeHost()) {
  ;(window as unknown as { __rfcNative: unknown }).__rfcNative = {
    on: (type: string, payload: unknown) => {
      for (const f of listeners.get(type) ?? []) f(payload)
    },
    // アプリの側の確かめ用（起動の引数 -selfcheck）：ウェブの入れ物に入った記録を、Mac へ送るのと同じ中身（{ log, session } の JSON）で返す
    logText: async (logId: string): Promise<string | null> => {
      const p = logId.startsWith('sensor-log-') ? await sensorLogPayload(logId) : await phoneLogPayload(logId)
      if (!p || !('pieces' in p)) return null
      let text = ''
      for await (const x of p.pieces(0)) text += x
      return text
    },
  }
}

// アプリの側で走っている走り（ウェブの画面が開き直されたとき、走る画面に戻るため）
export interface NativeActive {
  mode?: 'sensor' // センサーランのとき（SensorEngine.swift）。なければ腰スマホ
  where: PhoneWhere
  kind?: PhoneKind
  sim?: number
}
export const nativeActive = () => call<NativeActive | null>('active')

// 走る画面（PhoneLive）の中身：アプリの側で走りを始め（走っていれば、それにつなぐ）、画面の値を受け取る。止めるための関数を返す
export function startNativeRun(o: {
  where: PhoneWhere
  kind?: PhoneKind
  sim?: number
  onHud: (h: Hud) => void
  finishRef: { current: () => void }
  onDone: (sessionId?: string) => void
}): () => void {
  let disposed = false
  const offHud = on('hud', (h) => {
    if (!disposed) o.onHud(h as Hud)
  })
  const offDone = on('finished', (p) => {
    if (disposed) return
    const logId = (p as { logId: string }).logId
    void importNativeRuns()
      .catch(() => new Map<string, string | undefined>())
      .then((ids) => {
        if (!disposed) o.onDone(ids.get(logId))
      })
  })
  o.finishRef.current = () => void call('stop').catch(() => {})
  void call('start', { where: o.where, kind: o.kind ?? null, sim: o.sim ?? null, voice: loadSettings().voice, userAgent: navigator.userAgent }).catch(() => {})
  return () => {
    disposed = true
    offHud()
    offDone()
  }
}

interface NativeRunFile {
  logId: string
  active: boolean // いま走っている（まだ入れない）
}

// アプリの側に残っている走りの記録を、ウェブの入れ物に入れ、Mac へ送る順番待ちに入れる。入れたら、アプリの側のファイルを消す。
// 返すのは、入れた記録の id → 結果（session）の id
let importing: Promise<Map<string, string | undefined>> | null = null
export function importNativeRuns(): Promise<Map<string, string | undefined>> {
  if (!nativeHost()) return Promise.resolve(new Map())
  importing ??= doImport().finally(() => {
    importing = null
  })
  return importing
}

async function doImport(): Promise<Map<string, string | undefined>> {
  const done = new Map<string, string | undefined>()
  const runs = await call<NativeRunFile[]>('runs')
  for (const r of runs) {
    if (r.active) continue
    try {
      const metaText = await call<string | null>('read', { logId: r.logId, file: 'meta' })
      if (!metaText) continue
      // センサーラン（SensorEngine.swift）：記録だけ（結果の session はない）。入れ物は SENSOR_LOGS
      if (r.logId.startsWith('sensor-log-')) {
        const meta = JSON.parse(metaText) as RunLog
        meta.recording = false
        const n = meta.chunks?.n ?? 0
        for (let k = 0; k < n; k++) {
          const c = await call<string | null>('read', { logId: r.logId, file: `chunk-${k}` })
          if (c) await writeLogChunk(meta, JSON.parse(c) as LogChunk, SENSOR_LOGS)
        }
        await writeLogChunk(meta, null, SENSOR_LOGS)
        queueUpload('sensor', meta.id, meta.startedAt)
        await call('imported', { logId: r.logId })
        done.set(r.logId, undefined)
        continue
      }
      const meta = JSON.parse(metaText) as PhoneLog
      // アプリが落ちて、終わりを書けなかった走り：書けたところまでを、走り終わった記録として入れる
      meta.recording = false
      const n = meta.chunks?.n ?? 0
      for (let k = 0; k < n; k++) {
        const c = await call<string | null>('read', { logId: r.logId, file: `chunk-${k}` })
        if (c) await writeLogChunk(meta, JSON.parse(c) as LogChunk, PHONE_LOGS)
      }
      await writeLogChunk(meta, null, PHONE_LOGS)
      const sText = await call<string | null>('read', { logId: r.logId, file: 'session' })
      const session = sText ? (JSON.parse(sText) as PhoneSession | null) : null
      if (session) await savePhoneSession(session)
      queueUpload('phone', meta.id, meta.startedAt)
      await call('imported', { logId: r.logId })
      done.set(r.logId, session?.id)
    } catch {
      /* 読めなかった走りは、アプリの側に残して次に開いたときにもう一度 */
    }
  }
  return done
}
