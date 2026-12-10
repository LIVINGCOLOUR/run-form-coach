// 仮想実験（腰スマホのピッチの声を、GPS の速さで直すと当たりがよくなるか）の道具。使うのは sim/phone-cadence-speed.sim.ts
//   1回目：外で走った記録の生の値と GPS を、アプリと同じ見る役（PhoneAnalyzer）と声かけのしくみ（CueEngine）に通し、1秒ごとの値を残す
//     （アプリの基準・付け方の確認・速さの基準は、ここで出たものをそのまま使う）
//   2回目：1回目の1秒ごとの値から、ピッチの判定の値だけを決まりごとに作り直し、もう一度しくみに通して声の数を数える
//     （決まり：速さで止める幅、速さで直す傾き。わざと入れた崩れ〔ピッチを下げる・速さを下げる〕も、ここで足す）
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CueEngine, type SecondContext, type SecondOut, type Values } from '../src/core/engine'
import { PhoneAnalyzer, PHONE_ITEMS, PHONE_SAY, type PhoneItem, type PhoneSample } from '../src/modes/phone/analyzer'
import { currentPhoneLog } from '../src/modes/phone/axes'
import { PHONE_LIMITS, SPEED } from '../src/modes/phone/params'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import type { SpeedGate, SpeedTrack } from '../src/modes/phone/speed'

export const RUNS = process.env.RFC_RUNS_DIR ?? join(homedir(), 'Developer/research-data/runs')

// ---- 数の道具 ----
export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
export const sd = (xs: number[]) => {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1))
}
export const quantile = (xs: number[], q: number) => {
  const a = [...xs].sort((x, y) => x - y)
  if (!a.length) return NaN
  const i = (a.length - 1) * q
  const lo = Math.floor(i)
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo)
}
// 直線 y = a + b x（最小二乗）。r は相関
export function ols(x: number[], y: number[]): { a: number; b: number; r: number; n: number } {
  const mx = mean(x)
  const my = mean(y)
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my)
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
  }
  const b = sxy / sxx
  return { a: my - b * mx, b, r: sxy / Math.sqrt(sxx * syy), n: x.length }
}

// ---- 記録を読む ----
export interface GpsRow { t: number; accuracy: number; device: number | null; stepM: number | null; raw: number | null; speed: number | null; used: boolean }
export interface LoggedSec { t: number; cadence: number | null; speed: number | null; gate: number | null }
export interface Run { name: string; file: string; ms: PhoneMeasure[]; gps: GpsRow[]; logged: LoggedSec[]; events: [number, string][] }

// 外（where が outdoor）で GPS の点がある腰スマホの記録。同じ名前の drill の記録があるもの（トレッドミルの崩しの撮影）は外さない理由を返す
export function listOutdoor(): { file: string; stamp: string; why: string | null }[] {
  if (!existsSync(RUNS)) return []
  return readdirSync(RUNS).filter((f) => /^rfc-phone-.*\.json$/.test(f)).sort().map((file) => {
    const stamp = file.slice(10, 23)
    const L = JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log
    const used = (L.gps ?? []).filter((r: (number | null)[]) => r[(L.gpsColumns as string[]).indexOf('used')]).length
    let why: string | null = null
    if (L.where !== 'outdoor') why = 'トレッドミルの記録'
    else if (existsSync(join(RUNS, `drill-${stamp}.json`))) why = 'drill の記録がある（トレッドミルで走った。GPS は屋内）'
    else if (used < 300) why = `使える GPS の点が ${used} 個（300 未満）`
    return { file, stamp, why }
  })
}

export function loadRun(file: string): Run {
  const L = JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log
  const log = currentPhoneLog(L as { rows: (number | null)[][]; columns: string[] })
  const ix = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => log.columns.indexOf(n))
  const ms: PhoneMeasure[] = log.rows.filter((r) => ix.slice(0, 4).every((i) => typeof r[i] === 'number')).map((r) => ({
    t: r[ix[0]] as number, ax: r[ix[1]] as number, ay: r[ix[2]] as number, az: r[ix[3]] as number,
    ...(typeof r[ix[4]] === 'number' ? { gx: r[ix[4]] as number, gy: r[ix[5]] as number, gz: r[ix[6]] as number } : {}),
  }))
  const gc = L.gpsColumns as string[]
  const g = (r: (number | null)[], k: string) => r[gc.indexOf(k)] ?? null
  const gps: GpsRow[] = (L.gps ?? []).map((r: (number | null)[]) => ({
    t: r[0] as number, accuracy: g(r, 'accuracy') as number, device: g(r, 'speedDevice'), stepM: g(r, 'stepM'), raw: g(r, 'raw'), speed: g(r, 'speed'), used: !!g(r, 'used'),
  }))
  const sc = L.secondColumns as string[]
  const logged = (L.seconds ?? []).map((r: (number | null)[]) => ({ t: r[0] as number, cadence: r[sc.indexOf('cadence')], speed: r[sc.indexOf('speed')], gate: r[sc.indexOf('gate')] }))
  return { name: file.slice(10, 23), file, ms, gps, logged, events: L.events ?? [] }
}

// 記録に残った GPS のならした速さを、そのまま返す（SpeedTrack.at と同じ：最後に使えた点から SPEED.stale 秒より経てば null）
export class LoggedSpeed {
  private i = -1
  constructor(private rows: GpsRow[]) {}
  at(t: number): number | null {
    while (this.i + 1 < this.rows.length && this.rows[this.i + 1].t <= t) this.i++
    for (let k = this.i; k >= 0; k--) {
      const r = this.rows[k]
      if (!r.used) continue
      return t - r.t > SPEED.stale ? null : r.speed
    }
    return null
  }
}

// ---- 1回目：アプリのまま通す ----
export interface Sec {
  t: number // しくみの時刻（走った秒）
  tRaw: number // 記録の時刻（秒）
  cad: number | null // この秒のピッチ（走っていない秒は null）
  v: number | null // GPS のならした速さ（m/s）
  refCad: number | null // この秒の基準のピッチ
  refSpeed: number | null
  stop: boolean // 付け方の確認で判定を止めた後
  values: Values<PhoneItem> // アプリの判定の値
  gate: SpeedGate | null
  ready: boolean
}
export class RecAnalyzer extends PhoneAnalyzer {
  secs: Sec[] = []
  override second(bucket: PhoneMeasure[], t: number, ctx: SecondContext<PhoneItem>): SecondOut<PhoneSample, PhoneItem> | null {
    const out = super.second(bucket, t, ctx)
    if (!out) return out
    const e = this.lastSecond?.est ?? null
    this.secs.push({
      t, tRaw: bucket[bucket.length - 1].t, cad: e ? e.cadence : null, v: out.sample.speed ?? null, refCad: this.ref?.cadence ?? null, refSpeed: this.refSpeed,
      stop: !!this.mount.issue, values: { ...out.values }, gate: this.gate, ready: !!out.ready,
    })
    return out
  }
}
export const ENGINE_OPTS = { pause: true, items: ['cadence'] as PhoneItem[], muteOthers: true, holdUnjudged: true }

// アプリと同じく、値が来るたびに feed → update（session.ts の PhoneRun.feed）。値が途切れたときのタイマー（tick）はまねない
export function replayApp(run: Run): { secs: Sec[]; cues: { t: number; tone: boolean }[]; refLaterAt: number | null } {
  const an = new RecAnalyzer()
  an.speed = new LoggedSpeed(run.gps) as unknown as SpeedTrack
  const coach = new CueEngine(an, ENGINE_OPTS)
  for (const m of run.ms) {
    an.feed(m)
    coach.update({ t: m.t, present: true, moving: an.moving, m })
  }
  return { secs: an.secs, cues: coach.cues.filter((c) => c.item === 'cadence').map((c) => ({ t: c.t, tone: !!c.tone })), refLaterAt: an.refLaterAt }
}

// ---- 2回目：ピッチの判定の値だけを決まりごとに作り直す ----
export interface Rule { key: string; band: number; slope: number | null } // slope：歩/分 ÷ km/h。null なら直さない
export interface Inject { from: number; to: number; cad: number; speed: number } // しくみの時刻 from〜to に、ピッチと速さを掛ける（0.94 なら 6% 下げる）
export interface Judged { t: number; value: number | null } // 判定した秒は value（%、基準からの下がり）。判定しない秒は null

// 速さで止めるか（speed.ts の speedGate と同じ。幅だけ変えられる）
const gateOf = (v: number | null, base: number | null, band: number): SpeedGate | null => {
  if (base === null || !(base > 0)) return 'noBase'
  if (v === null) return 'noGps'
  const d = (v - base) / base
  return d < -band ? 'slow' : d > band ? 'fast' : null
}

class RuleAnalyzer {
  items = PHONE_ITEMS
  say = PHONE_SAY
  judged: Judged[] = []
  offset: number | null = null // しくみの時刻 − 1回目の時刻
  private until = -1e9
  constructor(private rule: Rule, private inj: Inject | null) {}
  second(bucket: Sec[], t: number): SecondOut<null, PhoneItem> | null {
    const s = bucket[bucket.length - 1]
    if (!s) return null
    this.offset ??= t - s.t
    const values: Values<PhoneItem> = { ...s.values }
    delete values.cadence
    const value = this.cadence(s)
    if (value !== null) {
      values.cadence = value
      // アプリと同じく、ピッチが声の線より下がっている秒は接地・上下動を判定しない
      if (value > PHONE_LIMITS.cadence.cue) {
        delete values.contact
        delete values.bounce
      }
    }
    this.judged.push({ t: s.t, value })
    return { sample: null, values, ready: s.ready }
  }
  private cadence(s: Sec): number | null {
    if (s.cad === null || s.refCad === null || s.stop) return null
    const on = this.inj && s.t >= this.inj.from && s.t < this.inj.to
    const cad = s.cad * (on ? this.inj!.cad : 1)
    const v = s.v === null ? null : s.v * (on ? this.inj!.speed : 1)
    const g = gateOf(v, s.refSpeed, this.rule.band)
    if (g) {
      this.until = s.t + SPEED.hold
      return null
    }
    if (s.t <= this.until) return null
    const expect = this.rule.slope === null ? s.refCad : s.refCad + this.rule.slope * (v! - s.refSpeed!) * 3.6
    return ((expect - cad) / expect) * 100
  }
}

// 1回目の秒を、決まり rule（と崩れ inj）でしくみに通す。声の時刻は1回目の時刻に直して返す
// quiet：しくみが声なしで見守っていた秒（1回目の時刻）
export function replayRule(secs: Sec[], rule: Rule, inj: Inject | null = null): { cues: number[]; judged: Judged[]; quiet: Set<number> } {
  const an = new RuleAnalyzer(rule, inj)
  const coach = new CueEngine<Sec, null, PhoneItem>(an, { ...ENGINE_OPTS, pause: false })
  for (let k = 0; k <= 2; k++) coach.update({ t: k, present: true, moving: true }) // 走り出し（RUNNING.startAfter）
  const byT = new Map(secs.map((s) => [s.t, s]))
  const t0 = secs[0].t
  const t1 = secs[secs.length - 1].t
  const quiet = new Set<number>()
  for (let t = t0; t <= t1; t++) {
    coach.update({ t: 3 + t - t0, present: true, moving: true, m: byT.get(t) })
    if (coach.quiet) quiet.add(t)
  }
  const off = an.offset ?? 0
  return { cues: coach.cues.filter((c) => c.item === 'cadence').map((c) => c.t - off), judged: an.judged, quiet }
}

// 6 秒の窓（CUE.window）の平均が線を越えた「山」の数（しくみの静かに見守る時間・間・上限によらない数）。
// 判定した秒が窓の 6 割以上で、その秒も判定しているときだけ見る。前の山の終わりから 30 秒（CUE.cooldown）以内の越えは同じ山に数える
export const overEpisodes = (js: Judged[]) => episodeList(js).length

// 線を越えた山の中身（いちばん大きい 6 秒の平均と、その秒）。overEpisodes と同じ決め方
export function episodeList(js: Judged[], line = PHONE_LIMITS.cadence.cue, win = 6, cover = 0.6, gap = 30): { t: number; peak: number }[] {
  const out: { t: number; peak: number }[] = []
  let lastOver = -1e9
  for (let i = 0; i < js.length; i++) {
    if (js[i].value === null) continue
    const vs = js.slice(Math.max(0, i - win + 1), i + 1).filter((x) => x.t > js[i].t - win && x.value !== null).map((x) => x.value!)
    const m = mean(vs)
    if (vs.length < win * cover || m <= line) continue
    if (js[i].t - lastOver > gap) out.push({ t: js[i].t, peak: m })
    else if (m > out[out.length - 1].peak) out[out.length - 1] = { t: js[i].t, peak: m }
    lastOver = js[i].t
  }
  return out
}
