import { PHRASES, phraseId } from '../../../core/phrases'
import type { ChunkSink } from '../../../core/logChunks'
import type { Level } from '../../../core/level'
import { sensors, type NodeView } from '../ble'
import type { GpsFix, GpsStatus } from '../gps'
import { HeartMonitor, type HeartView } from '../heart'
import { HEART, SPEED_FIT } from '../params'
import { SensorRunner, type SensorRunPhase } from '../runner'
import { SensorRunLog } from '../runLog'
import { fitSpeedA, saveSpeedFit } from '../speedFit'
import { WaistPhone } from '../waist'
import { installBtShim } from './btShim'

// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）で、画面を消しても続けるセンサーランの計算。ウェブの画面の外の JS（JavaScriptCore）で動かす。
// ウェブの走る画面（screens/SensorLive.tsx）と同じ順で、同じもの（SensorRunner・SensorRunLog・ble.ts の SensorHub・heart.ts）を動かす。違うのは受け口だけ：
//   ・センサー・心拍計：navigator.bluetooth の代わり（btShim.ts）→ ネイティブの BLEHub。ウェブの画面がつないでいる機器だけを、getDevices で引き継ぐ
//     （connectedOnly。ble.ts の restore が型番を読み直して枠を決める）。震わせるのも同じ口から
//   ・腰のスマホの向き（waist.ts）：ネイティブの Core Motion の値を WaistPhone.sample に渡す（画面を消しても届く。ウェブでは途切れていた）
//   ・位置情報（gps.ts の代わり）：ネイティブの位置情報から、速さ・高さ・誤差だけ（緯度・経度は受け取らない）
//   ・声：言葉と音声ファイルの id を返し、ネイティブで鳴らす（Sound.swift）。「話しているか」はネイティブから受け取る
//   ・記録：60秒ごとのかたまりを、ネイティブがアプリの中のファイルに書く（RunFiles.swift）。走り終わると、ウェブの画面が IndexedDB に入れて送る
//   ・端末に覚えている値（localStorage：センサーの番号・心拍計・付けた場所・速さの合わせ）は、始めるときにウェブの画面から写しを受け取り、
//     走りの中で変わった分を終わりに返す（ウェブの画面が書き戻す）
// ネイティブが先に入れておくもの（RunFormCoach/SensorEngine.swift の前置き）：performance.now（アプリを開いてからの ms）・setTimeout などの時計・
//   TextDecoder・console・localStorage の写し・__bt（BLEHub へ送る）・__write（ファイルに書く）・__done（終わった）
// 計算の正しさはウェブと同じもの（ble.ts・runner.ts などのテスト）。ここは包み方だけ
//
// 腰スマホといっしょ（alongPhone。テスト用のページ /lab/ の腰スマホの走り）：ウェブの走る画面（phone/screens/PhoneLive.tsx）の
// 「つながっているセンサーと心拍計を、腰スマホとは別の記録に残す」と同じものを、アプリの側で動かす。腰スマホの計算（phone/native/core.ts）は
// 別の JS の場所で動くので、時計（clock）は腰スマホの走りのものを受け取り、区間の印は mark で受け取る。声・位置・腰のスマホの値・ベルトの速さは使わない

declare const __bt: (json: string) => void
declare const __write: (id: string, name: string, text: string) => boolean
declare const __done: (json: string) => void
declare const __storage: { dump(): Record<string, string>; changed(): Record<string, string | null> }

export interface SensorStart {
  up: number // 始めた時刻（アプリを開いてからの秒。performance.now() / 1000 と同じ時計）
  epochMs: number
  level?: Level
  userAgent?: string
  belt?: number | null
  // 腰スマホといっしょに記録するだけ（上の説明）。haptic：震わせるか（答えつきの記録は false）、heart：心拍計も記録するか（答えつきの記録だけ）
  alongPhone?: { haptic: boolean; heart: boolean }
}

export interface SensorHud {
  phase: SensorRunPhase | 'connecting'
  stage: 'a' | 'b'
  runSec: number
  gps: GpsStatus | null
  nodes: NodeView[]
  heart: HeartView | null
  heartFresh: boolean // 心拍が HEART.stale 秒より新しい（画面の「心拍 …」。ウェブの画面とは時計が違うので、ここで決める）
  hz: number // 直近1秒に、腰のスマホの値が届いた数
  caption: string
}

export interface SensorStep {
  speak: { text: string; id: string | null }[]
  finish: boolean
  hud: SensorHud
}

const CAPTION_SEC = 6

export class NativeSensorRun {
  readonly rec: SensorRunLog
  runner: SensorRunner | null = null
  readonly waist: WaistPhone
  readonly heart: HeartMonitor
  private belt: number | undefined
  private speaking = false
  private out: { text: string; id: string | null }[] = []
  private caption = ''
  private captionAt = -1e9
  private onFix: ((f: GpsFix) => void) | null = null
  private onGpsStatus: ((s: GpsStatus, code?: number) => void) | null = null
  private gpsOn = false
  private gpsDenied = false
  private arrivals: number[] = []
  private readonly along: SensorStart['alongPhone'] | null
  finished = false
  ready: Promise<void>

  constructor(o: SensorStart, sink: ChunkSink) {
    const clock = { perfMs: o.up * 1000, epochMs: o.epochMs }
    this.belt = o.belt ?? undefined
    this.along = o.alongPhone ?? null
    this.rec = new SensorRunLog(clock, this.along ? 'phone' : undefined, sink)
    const t0 = o.up
    if (!this.along) this.rec.event(t0, 'phase:sensorRun')
    this.rec.event(t0, 'host:ios-app')
    // 腰のスマホ：ウェブの動きのセンサーは使わず、ネイティブの値を sample で受ける
    this.waist = new WaistPhone(this.rec.event, () => () => {}, () => performance.now() / 1000, 1) // 値はネイティブで W3C の向きにそろえてある（phone/axes.ts）
    // 心拍計：heart.ts の heart は読み込んだときに navigator.bluetooth を見るので、代わりを入れたあとで作り直す
    this.heart = new HeartMonitor()
    this.ready = this.connect(o)
  }

  // ウェブの画面がつないでいるセンサーと心拍計を引き継いでから、走りを始める（ble.ts の restore は 15 秒で見切る）
  private async connect(o: SensorStart) {
    const along = this.along
    try {
      await Promise.all([sensors.restore(), !along || along.heart ? this.heart.restore() : null])
    } catch (e) {
      this.rec.event(performance.now() / 1000, `sensor:error 引き継ぎ ${String(e)}`)
    }
    if (this.finished) return
    if (along) {
      // ウェブの走る画面と同じ：記録だけ（声・2つの立ち方の案内なし）。答えつきの記録は震わせず、心拍計も記録する
      const runner = new SensorRunner({ onEvent: this.rec.event, level: o.level, ...(along.haptic ? {} : { haptic: false }), ...(along.heart ? { heart: this.heart } : {}) })
      this.runner = runner
      this.rec.start(runner)
      return
    }
    const runner = new SensorRunner({
      onEvent: this.rec.event,
      level: o.level,
      say: (text) => this.say(text),
      speaking: () => this.speaking || this.out.length > 0,
      gps: (onFix, onStatus) => {
        this.onFix = onFix
        this.onGpsStatus = onStatus
        if (this.gpsDenied) onStatus('denied')
        return () => {
          this.onFix = null
          this.onGpsStatus = null
        }
      },
      waist: this.waist,
      heart: this.heart,
      belt: () => this.belt,
    })
    this.runner = runner
    this.rec.start(runner)
  }

  private say(text: string) {
    this.out.push({ text, id: phraseId(text) ?? null })
    this.caption = text
    this.captionAt = performance.now() / 1000
  }

  // 腰のスマホの動きのセンサー。flat は [t, ax, ay, az, gx, gy, gz] を並べたもの（t はアプリを開いてからの秒、加速度 m/s²・重力を含む、角速度 rad/s）
  feed(flat: number[]) {
    if (this.finished) return
    for (let i = 0; i + 6 < flat.length; i += 7) {
      this.arrivals.push(flat[i])
      this.waist.sample(flat[i], [flat[i + 1], flat[i + 2], flat[i + 3]], [flat[i + 4], flat[i + 5], flat[i + 6]])
    }
  }

  // 位置（速さ・高さ・誤差だけ）。t はアプリを開いてからの秒
  gps(t: number, speed: number | null, accuracy: number, altitude: number | null, altitudeAccuracy: number | null) {
    if (this.finished) return
    if (!this.gpsOn) {
      this.gpsOn = true
      this.onGpsStatus?.('on')
    }
    this.onFix?.({ t, speed, accuracy, altitude, altitudeAccuracy })
  }

  gpsStatus(s: 'denied' | 'error', code?: number) {
    if (s === 'denied') this.gpsDenied = true
    this.onGpsStatus?.(s, code)
  }

  // 腰スマホの区間の印（protocol:…・kind:drill:…）。t は腰スマホの走りの時計（アプリを開いてからの秒。この記録と同じ時計）
  mark(t: number, text: string) {
    if (!this.finished) this.rec.event(t, text)
  }

  setBelt(kmh: number | null) {
    this.belt = kmh ?? undefined
  }

  // 1/4秒ごと：言う言葉と画面の値を返す
  step(speaking: boolean): SensorStep {
    this.speaking = speaking
    const t = performance.now() / 1000
    this.arrivals = this.arrivals.filter((x) => t - x <= 1)
    const r = this.runner
    const hv = this.heart.snapshot()
    const hud: SensorHud = {
      phase: r ? r.phase : 'connecting',
      stage: r ? r.stage : 'a',
      runSec: r ? r.runSec : 0,
      gps: r ? r.gpsStatus : null,
      nodes: sensors.snapshot(),
      heart: hv,
      heartFresh: hv.bpm !== null && hv.t !== null && t - hv.t <= HEART.stale,
      hz: this.arrivals.length,
      caption: t - this.captionAt < CAPTION_SEC ? this.caption : '',
    }
    const speak = this.out
    this.out = []
    return { speak, finish: false, hud }
  }

  // 終える（ウェブの走る画面の finish と同じ順）。書き終えたら __done を呼ぶ
  async finish(): Promise<void> {
    if (this.finished) return
    this.finished = true
    await this.ready.catch(() => {})
    // 腰スマホといっしょ：終わりの言葉は腰スマホの側が言う。ベルトの速さも使わない
    if (this.along) return this.rec.finish()
    this.say(PHRASES.end)
    const t = performance.now() / 1000
    const belt = this.belt
    this.rec.event(t, belt === undefined ? 'belt:none' : `belt:kmh ${belt}`)
    const steps = this.runner?.session.contactSteps.map((x) => x.s) ?? []
    if (belt !== undefined && steps.length >= SPEED_FIT.minSteps) {
      const fit = fitSpeedA(steps, belt)
      const a = saveSpeedFit(fit)
      if (fit) this.rec.event(t, `speedFit:A ${fit.speedA} n ${fit.n} spread ${fit.spread} use ${a}`)
    }
    await this.rec.finish()
  }
}

// ---- ネイティブから呼ぶ口（グローバルの RFCS）。大きい中身は JSON の文字列で返す ----

let cur: NativeSensorRun | null = null

// アプリの中のファイルに書く口（SensorRunLog の書き出し先）。書けなければ投げる（LogSaver が中身を戻して、次にもう一度書く）
const fileSink: ChunkSink = {
  write: async (meta, chunk) => {
    if (chunk && !__write(meta.id, `chunk-${chunk.n}`, JSON.stringify(chunk))) throw new Error('かたまりを書けませんでした')
    if (!__write(meta.id, 'meta', JSON.stringify(meta))) throw new Error('記録の頭を書けませんでした')
  },
}

export function start(json: string): { logId: string } {
  const o = JSON.parse(json) as SensorStart
  installBtShim(globalThis as unknown as Record<string, unknown>, { send: (m) => __bt(JSON.stringify(m)) }, { connectedOnly: true, timeoutMs: 20000 })
  cur = new NativeSensorRun(o, fileSink)
  return { logId: cur.rec.log.id }
}

export function feed(flat: number[]) {
  cur?.feed(flat)
}

export function gps(t: number, speed: number | null, accuracy: number, altitude: number | null, altitudeAccuracy: number | null) {
  cur?.gps(t, speed, accuracy, altitude, altitudeAccuracy)
}

export function gpsStatus(s: 'denied' | 'error', code?: number) {
  cur?.gpsStatus(s, code)
}

export function mark(t: number, text: string) {
  cur?.mark(t, text)
}

export function setBelt(kmh: number | null) {
  cur?.setBelt(kmh)
}

export function note(text: string) {
  if (cur && !cur.finished) cur.rec.event(performance.now() / 1000, text)
}

export function step(speaking: boolean): { speak: { text: string; id: string | null }[]; hud: string } | null {
  if (!cur) return null
  const s = cur.step(speaking)
  return { speak: s.speak, hud: JSON.stringify(s.hud) }
}

// 終える。書き終えたら __done({ logId, speak, storage }) を呼ぶ（storage：走りの中で変わった localStorage の値。ウェブの画面が書き戻す）
export function finish() {
  const r = cur
  if (!r || r.finished) return
  void r.finish().then(
    () => {
      const s = r.step(false)
      __done(JSON.stringify({ logId: r.rec.log.id, speak: s.speak, storage: __storage.changed() }))
    },
    (e) => __done(JSON.stringify({ logId: r.rec.log.id, error: String(e), speak: [], storage: __storage.changed() })),
  )
}
