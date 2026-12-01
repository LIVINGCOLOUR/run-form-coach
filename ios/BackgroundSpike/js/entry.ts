// 試しのアプリ（ios/BackgroundSpike）で、腰スマホのモードの計算（src/modes/phone/session.ts の PhoneRun）を
// ウェブの画面の外（JavaScriptCore）と、アプリの中のウェブの画面（WKWebView）の両方で動かすための入り口。
// 今の TS をそのまま束ねて、グローバルの RFC から呼ぶ（vite.config.mjs で1つのファイルにする）。
//
// 時計：t はネイティブの起動からの秒（Core Motion の timestamp と同じ時計）。PhoneRun は秒の並びと間隔しか使わない
import { PhoneRun } from '../../../src/modes/phone/session'

let run: PhoneRun | null = null
let fed = 0 // 受け取った値の数（全部）
let speaks: string[] = [] // まだネイティブに渡していない声の言葉
let speakCount = 0
let tones = 0
let lastT = 0

function handle(ev: ReturnType<PhoneRun['feed']>) {
  for (const e of ev) {
    if (e.type === 'speak') {
      speaks.push(e.text)
      speakCount++
    }
    if (e.type === 'tone') tones++
  }
}

// 走りを始める。where は 'outdoor'（GPS の速さで判定を止める）か 'treadmill'
export function start(perfMs: number, epochMs: number, userAgent: string, where: 'outdoor' | 'treadmill') {
  run = new PhoneRun({ perfMs, epochMs }, { userAgent, intervalMs: 10 }, where)
  fed = 0
  speaks = []
  speakCount = 0
  tones = 0
}

// 値をまとめて渡す。flat は [t, ax, ay, az, gx, gy, gz] を n 個ならべたもの（加速度 m/s²・重力を含む、角速度 rad/s）
export function feed(flat: number[]): number {
  if (!run) return 0
  for (let i = 0; i + 6 < flat.length; i += 7) {
    const t = flat[i]
    handle(run.feed({ t, ax: flat[i + 1], ay: flat[i + 2], az: flat[i + 3], gx: flat[i + 4], gy: flat[i + 5], gz: flat[i + 6] }))
    fed++
    lastT = t
  }
  return fed
}

export function gps(t: number, lat: number, lon: number, accuracy: number, speed: number | null, altitude: number | null, altitudeAccuracy: number | null) {
  run?.gps({ t, lat, lon, accuracy, speed: speed !== null && speed >= 0 ? speed : null, altitude, altitudeAccuracy })
}

export function tick(t: number) {
  if (run) handle(run.tick(t))
}

// 1秒ごとの記録に載せる中身。JSON の文字列で返す（ネイティブとのやりとりを単純にするため）
export function status(): string {
  const a = run?.analyzer
  const last = a?.last
  const out = {
    fed,
    lastT: Math.round(lastT * 1000) / 1000,
    state: run?.coach.state ?? null,
    moving: a?.moving ?? null,
    cadence: last?.cadence != null ? Math.round(last.cadence * 10) / 10 : null,
    refCadence: a?.ref?.cadence != null ? Math.round(a.ref.cadence * 10) / 10 : null,
    speakCount,
    tones,
    newSpeaks: speaks,
  }
  speaks = []
  return JSON.stringify(out)
}
