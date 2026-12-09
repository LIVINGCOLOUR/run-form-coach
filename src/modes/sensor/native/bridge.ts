import { importNativeRuns, nativeCall, nativeHost, onNative } from '../../phone/native/bridge'
import type { SensorHud } from './core'

// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）の中で、センサーランをアプリの側（SensorEngine.swift と JavaScriptCore の native/core.ts）で動かす。
// 画面を消してウエストポーチに入れても、測る・震わせる・声・記録が続く。ウェブの画面は、始める・終える（長押し）・ベルトの速さを頼み、
// 1/4秒ごとに届く画面の値（SensorHud）を出すだけ。Safari・Bluefy では使わない（今までどおり screens/SensorLive.tsx が自分で動かす）

// アプリの側でセンサーランを動かせるか（アプリの中で、センサーにつなぐ口があるとき）
export const nativeSensorRun = () => !!nativeHost() && !!(navigator as Navigator & { bluetooth?: { __rfcApp?: boolean } }).bluetooth?.__rfcApp

// 計算に写す localStorage（センサーの番号・心拍計・付けた場所・速さの合わせなど、rfc. で始まるもの）。
// 腰スマホといっしょに記録するセンサー（phone/native/bridge.ts の startNativeRun）にも渡す
export function storageCopy(): string {
  const o: Record<string, string> = {}
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith('rfc.')) o[k] = localStorage.getItem(k) ?? ''
    }
  } catch {
    /* 読めなければ空で渡す（覚えている値なしで走る） */
  }
  return JSON.stringify(o)
}

// 走りの中で変わった値を書き戻す
function applyStorage(changed: Record<string, string | null> | undefined) {
  if (!changed) return
  try {
    for (const [k, v] of Object.entries(changed)) {
      if (!k.startsWith('rfc.')) continue
      if (v === null) localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    }
  } catch {
    /* 書けなくても走りの記録は残る */
  }
}

// 走る画面の中身：アプリの側で始め（走っていれば、それにつなぐ）、画面の値を受け取る。止めるための関数を返す
export function startNativeSensorRun(o: {
  level: string
  voice: string
  belt?: number
  onHud: (h: SensorHud) => void
  finishRef: { current: () => void }
  onDone: (logId?: string) => void
}): () => void {
  let disposed = false
  const offHud = onNative('sensorHud', (h) => {
    if (!disposed) o.onHud(h as SensorHud)
  })
  const offDone = onNative('sensorFinished', (p) => {
    if (disposed) return
    const { logId, storage } = p as { logId: string; storage?: Record<string, string | null> }
    applyStorage(storage)
    void importNativeRuns()
      .catch(() => {})
      .then(() => {
        if (!disposed) o.onDone(logId)
      })
  })
  o.finishRef.current = () => void nativeCall('sensorStop').catch(() => {})
  void nativeCall('sensorStart', { level: o.level, voice: o.voice, belt: o.belt ?? null, storage: storageCopy(), userAgent: navigator.userAgent }).catch(() => {})
  return () => {
    disposed = true
    offHud()
    offDone()
  }
}

export function setNativeBelt(kmh: number | undefined) {
  void nativeCall('sensorBelt', { kmh: kmh ?? null }).catch(() => {})
}
