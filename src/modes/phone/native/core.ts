import type { CoachEvent } from '../../../core/engine'
import { LOG_CHUNK, restoreChunk, takeChunk, type LogChunk } from '../../../core/logChunks'
import { METRONOME } from '../../../core/params'
import { PHRASES, phraseId } from '../../../core/phrases'
import { PHONE_LOG_PATHS, type PhoneLog, type PhoneWear } from '../log'
import { currentPhoneLog } from '../axes'
import { PhoneLoop, type Hud } from '../loop'
import { PhoneRun, type PhoneKind, type PhoneSession, type PhoneWhere } from '../session'
import { cueLines, type CueKnob } from '../params'
import type { PhoneMeasure } from '../signal'
import { demoDrill, demoRun } from '../simulate'
import { markCopier } from '../drill'

// iPhone アプリ（ios/RunFormCoach。docs/ios-app.md）の中で、ウェブの画面の外の JS（JavaScriptCore）で動かす腰スマホの計算。
// 画面を消すと、アプリの中のウェブの画面の JS は2秒に1回しか動かず、Web Audio も鳴らない（docs/ios-spike.md の結果）。
// そこで、1回の走り（session.ts の PhoneRun と loop.ts の見回り）はここで動かし、値はネイティブの Core Motion（100Hz）と位置情報から受け取り、
// 声とメトロノームはネイティブで鳴らす。ウェブの走る画面（screens/PhoneLive.tsx）と同じ順で同じものを呼ぶ。
// ios/RunFormCoach/js/vite.config.mjs が1つの JS（グローバルの RFC）に束ねる。ネイティブとのやりとりは JSON の文字列（単純にするため）
//
// 時計：t はアプリを開いてからの秒（ネイティブの AppClock.swift が、Core Motion の timestamp も同じ時計に直して渡す）。ウェブの performance.now() の秒の代わり。
// 端末の起動からの秒をそのまま記録に入れない（記録のふつうの時刻と並べると、端末を起動した時刻が分かるため。Apple の決まり 35F9.1）。
// 模擬データ（sim。/lab/ の「模擬データで試す」）は、ウェブと同じく sim 倍の速さの時計で、ここで値を流し込む

export interface NativeStart {
  where: PhoneWhere
  kind?: PhoneKind
  sim?: number // 模擬データの速さ（倍）。あれば動きのセンサーは使わない
  up: number // 始めた時刻（アプリを開いてからの秒）
  epochMs: number // 同じ瞬間のふつうの時刻
  userAgent: string
  intervalMs?: number | null // 頼んだ値の間隔（ms）
  // いっしょに記録するセンサーの記録の id（テスト用のページ /lab/。ネイティブの SensorEngine が、同じ時計で別の JS の場所に作る）。
  // ウェブの走る画面と同じく、記録の events に sensor:log <id> を書き、結果の session.sensorLogId に入れ、区間の印をセンサーの記録へ写す
  sensorLogId?: string
  heightCm?: number | null // 身長（cm。入れた人だけ。体格と速さの目安との比べ。記録には入れない）
  wear?: PhoneWear // スマホの位置（腰の前か後ろか。ホーム・/lab/ の設定）。記録に残すだけ。ないときは前
  cueSteps?: Partial<Record<CueKnob, number>> // ピッチと腰の沈みの声のつまみの段（ホームの設定。params.ts の cueLines）。ない・知らない値はふつう
}

// 声：言葉と、音声ファイルの id（public/voices/<声>/<id>.m4a。ファイルがない言葉は null で、端末の読み上げで言う）
export interface NativeSpeak {
  text: string
  id: string | null
}
// メトロノーム：bars は小節の数（-1 は止めるまで。練習）
export type NativeTone = { on: true; bpm: number; bars: number } | { on: false }

// センサーの記録へ写す区間の印（drill.ts の markCopier。[時刻, 文]。時刻はこの走りの時計＝アプリを開いてからの秒）
export type NativeMark = [number, string]

export interface NativeStep {
  speak: NativeSpeak[]
  tone: NativeTone[]
  marks: NativeMark[]
  finish: boolean // 終える（ネイティブが finish を呼ぶ）
  hud: Hud
}

// ネイティブだけが知っていること（1/4秒ごとに渡す）
export interface NativeHost {
  tone: boolean // メトロノームを鳴らしている
  tempo: number | null
  gpsError: number | null // 位置が取れない理由（1=許可されていない、2=取れない）
}

export interface NativeFinish {
  session: PhoneSession | null
  meta: PhoneLog // 記録の頭（かたまりにした配列は空）
  chunk: LogChunk | null // 最後のかたまり
  marks: NativeMark[] // 終えるときに出た区間の印（途中でやめた印など）
}

// 字幕に出す秒
const CAPTION_SEC = 6

export class NativeRun {
  readonly run: PhoneRun
  readonly loop: PhoneLoop
  readonly t0: number // 始めた時刻（模擬データのときは模擬の時計の始まり。アプリを開いてからの秒と同じ値）
  private readonly sim: number | null
  private data: PhoneMeasure[] = [] // 模擬データ（t は始めからの秒）
  private di = 0
  private out: { speak: NativeSpeak[]; tone: NativeTone[]; finish: boolean } = { speak: [], tone: [], finish: false }
  private arrivals: number[] = []
  private caption = ''
  private captionAt = -1e9
  private n = 0 // 書き出したかたまりの数
  private pending: LogChunk | null = null // ネイティブが書き込み中のかたまり（書けなかったら戻す）
  private readonly sensorLogId: string | null
  private marks: NativeMark[] = []
  private readonly copyMarks: () => void
  private sayLocation: boolean // 位置情報の許可がなければ、これから声で言う
  finished = false

  constructor(o: NativeStart, replay?: PhoneMeasure[]) {
    this.sim = o.sim && o.sim > 0 ? o.sim : null
    this.t0 = o.up
    this.run = new PhoneRun({ perfMs: o.up * 1000, epochMs: o.epochMs }, { userAgent: o.userAgent, intervalMs: o.intervalMs ?? null, ...(this.sim ? { sim: this.sim } : {}) }, o.where, o.kind, undefined, cueLines(o.cueSteps))
    this.run.heightCm = o.heightCm ?? null
    this.run.log.wear = o.wear === 'back' ? 'back' : 'front'
    this.loop = new PhoneLoop(this.run, this.t0)
    this.sayLocation = !this.sim && o.where === 'outdoor' && !o.kind
    this.run.rec.event(this.t0, replay ? 'host:ios-app:replay' : 'host:ios-app')
    // いっしょに記録するセンサー（ウェブの走る画面と同じ書き方・同じ時刻）
    this.sensorLogId = o.sensorLogId ?? null
    if (this.sensorLogId) this.run.log.events.push([Math.round(this.t0 * 1000) / 1000, `sensor:log ${this.sensorLogId}`])
    this.copyMarks = this.sensorLogId && this.run.drill ? markCopier(this.run.log.events, (t, text) => this.marks.push([t, text])) : () => {}
    if (this.sim) this.data = replay ?? (this.run.drill ? demoDrill(this.run.drill.phases) : demoRun())
    // 練習の1回目・テストは、はじめに何をするかを言う（ウェブと同じく記録にも残す）
    const intro = this.run.intro()
    if (intro) this.say(intro, this.t0, true)
  }

  // アプリを開いてからの秒を、この走りの時計にする（模擬データのときは sim 倍）
  now(up: number): number {
    return this.sim ? this.t0 + (up - this.t0) * this.sim : up
  }

  private say(text: string, t: number, log = false) {
    if (log) this.run.said(t, text)
    this.out.speak.push({ text, id: phraseId(text) ?? null })
    this.caption = text
    this.captionAt = t
  }

  // ウェブの走る画面の handle と同じ
  private handle(ev: CoachEvent[], t: number) {
    for (const e of ev) {
      if (e.type === 'speak') this.say(e.text, t)
      if (e.type === 'tone') {
        const bpm = this.run.tempo()
        if (e.on && bpm) this.out.tone.push({ on: true, bpm, bars: Number.isFinite(e.bars) ? e.bars : -1 })
        else this.out.tone.push({ on: false })
      }
      if (e.type === 'state' && e.state === 'ended') this.out.finish = true
    }
  }

  private feedOne(m: PhoneMeasure) {
    this.arrivals.push(m.t)
    this.handle(this.run.feed(m), m.t)
  }

  // 動きのセンサーの値をまとめて受け取る。flat は [t, ax, ay, az, gx, gy, gz] を並べたもの（加速度 m/s²・重力を含む、角速度 rad/s）
  feed(flat: number[]) {
    if (this.finished || this.sim) return
    for (let i = 0; i + 6 < flat.length; i += 7) {
      this.feedOne({ t: flat[i], ax: flat[i + 1], ay: flat[i + 2], az: flat[i + 3], gx: flat[i + 4], gy: flat[i + 5], gz: flat[i + 6] })
    }
  }

  // 位置を1つ受け取る（外だけ）。t は受け取った時刻（アプリを開いてからの秒）
  gps(t: number, lat: number, lon: number, accuracy: number, speed: number | null, altitude: number | null, altitudeAccuracy: number | null) {
    if (this.finished || this.sim) return
    this.run.gps({ t, lat, lon, accuracy, speed: speed !== null && speed >= 0 ? speed : null, altitude, altitudeAccuracy })
  }

  // 気圧計の値を1つ受け取る（ネイティブの CMAltimeter。記録だけ）。t はアプリを開いてからの秒（Core Motion の timestamp を直したもの）。
  // relAltM は気圧計を動かし始めたところからの高さの変わり m、kPa は気圧
  baro(t: number, relAltM: number, kPa: number) {
    if (this.finished || this.sim) return
    this.run.rec.baro(t, relAltM, kPa)
  }

  // 位置情報の許可がないことを、走り出す前に1回だけ声で言う（出すアプリも）。速さが分からないと何も判定しないので、黙ったままだと、こわれているように見える
  private warnLocation(t: number, host: NativeHost) {
    if (!this.sayLocation || this.run.coach.state !== 'waiting' || host.gpsError !== 1) return
    this.sayLocation = false
    this.say(PHRASES.phoneNoLocation, t, true)
  }

  // 1/4秒ごと（ウェブの走る画面のタイマーと同じ）。模擬データを流し込み、見回り、出す声・音・画面の値を返す
  step(up: number, host: NativeHost): NativeStep {
    const t = this.now(up)
    if (!this.finished) {
      if (this.sim) {
        while (this.di < this.data.length && this.t0 + this.data[this.di].t <= t) {
          const d = this.data[this.di++]
          this.feedOne({ ...d, t: this.t0 + d.t })
        }
      }
      if (!this.out.finish) {
        this.warnLocation(t, host)
        const s = this.loop.step(t)
        this.copyMarks()
        this.handle(s.events, t)
        if (s.say) this.say(s.say, t, true)
        if (s.finish) this.out.finish = true
      }
    }
    this.arrivals = this.arrivals.filter((x) => t - x <= 1)
    const hud = this.loop.hud(t, {
      caption: t - this.captionAt < CAPTION_SEC ? this.caption : '',
      tone: host.tone,
      tempo: host.tone ? host.tempo : null,
      hz: this.arrivals.length,
      wake: true,
      gpsError: host.gpsError,
    })
    const o = this.out
    this.out = { speak: [], tone: [], finish: false }
    return { ...o, marks: this.takeMarks(), hud }
  }

  private takeMarks(): NativeMark[] {
    const m = this.marks
    this.marks = []
    return m
  }

  // LOG_CHUNK.every 秒ごと：たまった値を1つのかたまりにして返す（core/logChunks.ts の LogSaver と同じ形）。
  // ネイティブがファイルに書き、書けなかったら chunkFailed を呼ぶ（中身を戻して、次にもう一度書く）
  chunk(): { meta: PhoneLog; chunk: LogChunk | null } {
    const log = this.run.log
    const c = takeChunk(log, this.n, PHONE_LOG_PATHS)
    if (c) this.n++
    this.pending = c
    log.chunks = { n: this.n, paths: PHONE_LOG_PATHS }
    log.recording = true
    log.updatedAt = Date.now()
    return { meta: log, chunk: c }
  }

  chunkFailed() {
    const c = this.pending
    if (!c) return
    restoreChunk(this.run.log, c)
    this.n = c.n
    this.run.log.chunks = { n: this.n, paths: PHONE_LOG_PATHS }
    this.pending = null
  }

  // 終える（長押し・誘導が最後まで進んだ・テストの時間・しくみが終わった）。ウェブの走る画面の finish と同じ順
  finish(up: number): NativeFinish {
    const t = this.now(up)
    this.finished = true
    this.run.stopDrill(t)
    const { session, log } = this.run.finish()
    if (session && this.sensorLogId) session.sensorLogId = this.sensorLogId
    this.copyMarks()
    const c = takeChunk(log, this.n, PHONE_LOG_PATHS)
    if (c) this.n++
    this.pending = null
    log.chunks = { n: this.n, paths: PHONE_LOG_PATHS }
    log.recording = false
    log.updatedAt = Date.now()
    return { session, meta: log, chunk: c, marks: this.takeMarks() }
  }
}

// 記録したスマホ版の書き出し（rfc-phone-….json の { log }）から、生の値を模擬データの形にする（シミュレータでの確かめ用）
export function replayOf(text: string): PhoneMeasure[] {
  const o = JSON.parse(text) as { log?: PhoneLog } & Partial<PhoneLog>
  // 生の値は、いまの決まり（axes.ts）にそろえる。印のない前のウェブの記録は、角速度の並び（と iOS の加速度の符号）を直す
  const log = currentPhoneLog((o.log ?? o) as PhoneLog)
  const c = (k: string) => log.columns.indexOf(k)
  const [it, ax, ay, az, gx, gy, gz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(c)
  const rows = log.rows
  if (!rows.length || it < 0) return []
  const t0 = rows[0][it] as number
  return rows.map((r) => {
    const m: PhoneMeasure = { t: (r[it] as number) - t0, ax: r[ax] as number, ay: r[ay] as number, az: r[az] as number }
    if (r[gx] !== null && r[gx] !== undefined) {
      m.gx = r[gx] as number
      m.gy = r[gy] as number
      m.gz = r[gz] as number
    }
    return m
  })
}

// ---- ネイティブから呼ぶ口（グローバルの RFC）。大きい中身（記録・画面の値）は JSON の文字列で返し、ネイティブは読み直さずにそのまま書く・渡す ----

let cur: NativeRun | null = null
let replay: PhoneMeasure[] | null = null

// 確かめ用：次の走り（sim のとき）に、記録した値を流す。流せる値の数を返す
export function loadReplay(text: string): number {
  replay = replayOf(text)
  return replay.length
}

export function start(json: string): { logId: string; startedAt: number } {
  const o = JSON.parse(json) as NativeStart
  cur = new NativeRun(o, o.sim && replay ? replay : undefined)
  return { logId: cur.run.log.id, startedAt: cur.run.log.startedAt }
}

export function feed(flat: number[]) {
  cur?.feed(flat)
}

export function gps(t: number, lat: number, lon: number, accuracy: number, speed: number | null, altitude: number | null, altitudeAccuracy: number | null) {
  cur?.gps(t, lat, lon, accuracy, speed, altitude, altitudeAccuracy)
}

export function baro(t: number, relAltM: number, kPa: number) {
  cur?.baro(t, relAltM, kPa)
}

// host：{ tone, tempo, gpsError } の JSON
// marks：センサーの記録へ写す区間の印（いっしょに記録するセンサーがあるときだけ。ネイティブが SensorEngine へ渡す）
export function step(up: number, hostJson: string): { speak: NativeSpeak[]; tone: NativeTone[]; marks: NativeMark[]; finish: boolean; hud: string } | null {
  if (!cur) return null
  const s = cur.step(up, JSON.parse(hostJson) as NativeHost)
  return { speak: s.speak, tone: s.tone, marks: s.marks, finish: s.finish, hud: JSON.stringify(s.hud) }
}

// LOG_CHUNK.every 秒ごと。n はこのかたまりの番号（中身がなければ chunk は null で、記録の頭だけ書き直す）
export function chunk(): { n: number; meta: string; chunk: string | null } | null {
  if (!cur || cur.finished) return null
  const c = cur.chunk()
  return { n: c.chunk?.n ?? -1, meta: JSON.stringify(c.meta), chunk: c.chunk ? JSON.stringify(c.chunk) : null }
}

export function chunkFailed() {
  cur?.chunkFailed()
}

// アプリの様子の変わり目を記録の events に残す（app:background・app:active・audio:interrupted など。画面を消した間に測れていたかを、あとで確かめるため）
export function note(up: number, text: string) {
  if (cur && !cur.finished) cur.run.rec.event(cur.now(up), text)
}

export function finish(up: number): { logId: string; n: number; session: string; meta: string; chunk: string | null; marks: NativeMark[] } | null {
  if (!cur || cur.finished) return null
  const r = cur.finish(up)
  return { logId: r.meta.id, n: r.chunk?.n ?? -1, session: JSON.stringify(r.session), meta: JSON.stringify(r.meta), chunk: r.chunk ? JSON.stringify(r.chunk) : null, marks: r.marks }
}

// ネイティブが使う数（どれも共通の数字から。ネイティブに書き写さない）
export function config(): { chunkEverySec: number; metronome: typeof METRONOME } {
  return { chunkEverySec: LOG_CHUNK.every, metronome: METRONOME }
}
