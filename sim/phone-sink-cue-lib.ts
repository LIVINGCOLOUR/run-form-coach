// 仮想実験（腰スマホで、腰落ちをふつうのアプリの声にできるか）の道具。使うのは sim/phone-sink-cue.sim.ts
//   記録の生の値を、アプリと同じ見る役（signal.ts の estimate・sink.ts の hipSink・sensor/waistSit.ts の waistGait）に1秒ずつ通し
//   （sim/form-phone.ts の appSecs）、走り始めの自分（基準）からの変わりを、項目ごとに「腰落ちの向きが正」の値にする。
//   声の決め方（候補）：その値が線の外に SUSTAIN 秒続いたら1回言う。同じ項目は CUE.cooldown 秒あける。
//   止まったあとは FREE.afterStop 秒、速さが外れた・走っていない秒のあとは FREE.after 秒判定しない（/lab/ の自由走 free.ts と同じ待ち）。
//   外では、基準の速さから SPEED.band より外れた秒は判定しない（ピッチの声と同じ）。src/ は変えない
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CUE } from '../src/core/params'
import { currentSensorWaist } from '../src/modes/phone/axes'
import { labBaseOf, type LabBase, type LabSecond } from '../src/modes/phone/labValues'
import { FREE, SPEED } from '../src/modes/phone/params'
import type { PhoneMeasure } from '../src/modes/phone/signal'
import { appSecs } from './form-phone'
import { LoggedSpeed, RUNS, loadRun } from './phone-cadence-speed-lib'
import { rawOf } from './sway-band'

export const SUSTAIN = 5 // 線の外に続く秒（ピッチの声の PHONE_SUSTAIN と同じ）
export const RUN_BASE = { from: 60, to: 240 } // ふつうの走りの基準：走った時間のこの間（秒）。走り始めの1分は落ち着かない（FREE.baseSkip）

// 1秒の値（記録の時刻 t、ふつうの時刻 T ms）。走っていない秒は cad が null
export interface Sec1 {
  t: number
  T: number
  cad: number | null
  contact: number | null
  bounce: number | null
  sink: number | null
  duty: number | null
  peakG: number | null
  v: number | null // GPS のならした速さ（m/s）。トレッドミル・GPS なしは null
}

// 記録の読み込み：生の値・時計・GPS
export interface Rec { name: string; kind: 'phone' | 'sensor'; where: string; device: string; ms: PhoneMeasure[]; toWall: (t: number) => number; speedAt: ((t: number) => number | null) | null; events: [number, string][]; logged: Record<string, number | null>[] }

export function loadPhone(file: string): Rec {
  const run = loadRun(file)
  const L = JSON.parse(readFileSync(join(RUNS, file), 'utf8')).log
  const c = L.clock
  const sc = (L.secondColumns ?? []) as string[]
  const logged = ((L.seconds ?? []) as (number | null)[][]).map((r) => Object.fromEntries(sc.map((k, i) => [k, r[i] ?? null])))
  const sp = new LoggedSpeed(run.gps)
  return {
    name: file.slice(10, 23), kind: 'phone', where: L.where, device: L.device?.userAgent ?? '', ms: run.ms,
    toWall: (t) => c.epochMs + t * 1000 - c.perfMs, speedAt: run.gps.some((g) => g.used) ? (t) => sp.at(t) : null, events: run.events, logged,
  }
}

// センサーランの腰の iPhone（生の値 waistRaw がある記録だけ）。GPS は1秒ごとの最後の値だけなので、ならした速さは作れない（速さでは止めない）
export function loadSensorWaist(file: string): Rec | null {
  const J = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
  const L = J.log ?? J
  if (!L.sensors) return null
  const s = currentSensorWaist(L.sensors, L.events).sensors as { waistRaw?: (number | null)[][]; waistRawCols?: string[]; secCols?: string[]; sec?: (number | null)[][] }
  if (!s.waistRaw || !s.waistRawCols || s.waistRaw.length < 1000) return null
  const c = L.clock
  const sc = s.secCols ?? []
  const logged = (s.sec ?? []).map((r) => Object.fromEntries(sc.map((k, i) => [k, r[i] ?? null])))
  return { name: file.slice(11, 24), kind: 'sensor', where: 'outdoor', device: 'iPhone（センサーラン）', ms: rawOf(s.waistRaw, s.waistRawCols), toWall: (t) => c.epochMs + t * 1000 - c.perfMs, speedAt: null, events: L.events ?? [], logged }
}

export function secondsOf(r: Rec, gps: boolean): Sec1[] {
  if (r.ms.length < 100) return []
  return appSecs(r.ms, -Infinity, Infinity).map((a) => {
    const run = a.v.cad !== undefined
    const n = (x: number | undefined) => (run && x !== undefined ? x : null)
    return { t: a.end, T: r.toWall(a.end), cad: n(a.v.cad), contact: n(a.v.eff), bounce: n(a.v.bounce), sink: n(a.v.sink), duty: n(a.v.duty), peakG: n(a.v.peak), v: gps && r.speedAt ? r.speedAt(a.end) : null }
  })
}

const toLab = (s: Sec1): LabSecond => ({ T: s.T, cadence: s.cad, contactMs: s.contact, bounceCm: s.bounce, brakingMs: null, sinkCm: s.sink, sinkCt: null, kmh: s.v === null ? null : s.v * 3.6, duty: s.duty, peakG: s.peakG })
export const baseOf = (xs: Sec1[], from: string): LabBase | null => labBaseOf(xs.filter((s) => s.cad !== null).map(toLab), from)

// ふつうの走りの基準：走った時間（走っている秒の数）が RUN_BASE の間の秒。返す end は基準ができた秒（記録の時刻）
export function runBase(secs: Sec1[]): { base: LabBase; end: number; speed: number | null } | null {
  let n = 0
  const xs: Sec1[] = []
  let end = NaN
  for (const s of secs) {
    if (s.cad === null) continue
    n++
    if (n > RUN_BASE.from && n <= RUN_BASE.to) xs.push(s)
    if (n === RUN_BASE.to) end = s.t
  }
  if (!Number.isFinite(end)) return null
  const base = baseOf(xs, `走った時間 ${RUN_BASE.from}〜${RUN_BASE.to} 秒`)
  const vs = xs.map((s) => s.v).filter((v): v is number => v !== null).sort((a, b) => a - b)
  const speed = vs.length >= xs.length / 2 ? vs[vs.length >> 1] : null
  return base ? { base, end, speed } : null
}

// ---- 項目（どれも、腰落ちの向きが正。基準からの変わり） ----
export const MEASURES = ['idx', 'duty', 'peakDown', 'sinkUp', 'sinkDown', 'bounceDown'] as const
export type Measure = (typeof MEASURES)[number]
export const M_NAME: Record<Measure, string> = {
  idx: '見分けの値（WAIST_SIT の式）',
  duty: '接地の割合の増え %',
  peakDown: '上下の加速度の山の下がり %',
  sinkUp: '腰の沈み込みの増え %',
  sinkDown: '腰の沈み込みの減り %',
  bounceDown: '上下動の減り %',
}
const rel = (x: number | null, b: number | null) => (x === null || b === null || !(b > 0) ? null : (x / b - 1) * 100)
export function valueOf(m: Measure, s: Sec1, b: LabBase): number | null {
  if (s.cad === null) return null
  if (m === 'idx') return s.duty === null || s.peakG === null || b.duty === null || b.peakG === null ? null : ((s.duty / b.duty - 1) / b.sdD - (s.peakG / b.peakG - 1) / b.sdP) / b.sdC
  if (m === 'duty') return rel(s.duty, b.duty)
  const r = m === 'peakDown' ? rel(s.peakG, b.peakG) : m === 'bounceDown' ? rel(s.bounce, b.bounceCm) : rel(s.sink, b.sinkCm)
  if (r === null) return null
  return m === 'sinkUp' ? r : -r
}

// ---- 判定してよい秒（項目によらない） ----
// from：これより前（記録の時刻）は判定しない（基準ができる前）。speedRef：外の基準の速さ（m/s。null なら速さで止めない）
// waits：止まったあと・判定しなかった秒のあとの待ちを入れるか（答えつきのトレッドミルの記録では入れない。sim の説明）
export function judgeable(secs: Sec1[], from: number, speedRef: number | null, waits = true): boolean[] {
  let stopAt = -Infinity
  let outAt = -Infinity
  let prevT = -Infinity
  return secs.map((s) => {
    // 生の値が途切れた（1秒より空いた）ら、止まったのと同じに扱う
    if (s.cad === null || s.t - prevT > 1.5) stopAt = s.t
    prevT = s.t
    const speedOk = speedRef === null || (s.v !== null && Math.abs(s.v / speedRef - 1) <= SPEED.band)
    const ok = s.cad !== null && s.t >= from && speedOk
    if (!ok) outAt = s.t
    return ok && (!waits || (s.t - stopAt >= FREE.afterStop && s.t - outAt >= FREE.after))
  })
}

// 値の列（判定しない秒・値のない秒は null）
export const valuesOf = (secs: Sec1[], ok: boolean[], m: Measure, b: LabBase): (number | null)[] => secs.map((s, i) => (ok[i] ? valueOf(m, s, b) : null))

// 線の外に SUSTAIN 秒続いたら言う（同じ項目は CUE.cooldown 秒あける。言ったら数え直す）。返すのは言った秒の添え字
export function voices(vals: (number | null)[], line: number, sustain = SUSTAIN, secs?: Sec1[]): number[] {
  const out: number[] = []
  let streak = 0
  let last = -Infinity
  vals.forEach((v, i) => {
    const cont = !secs || i === 0 || secs[i].t - secs[i - 1].t <= 1.5
    streak = v !== null && v > line && cont ? streak + 1 : v !== null && v > line ? 1 : 0
    const t = secs ? secs[i].t : i
    if (streak >= sustain && t - last >= CUE.cooldown) {
      out.push(i)
      last = t
      streak = 0
    }
  })
  return out
}

// 線によらない見方：続けて sustain 秒の値のいちばん小さい値（その秒で終わる sustain 秒が全部判定できたときだけ）。
// これがある線を上回った秒に、その線の声の条件がそろう
export function runMin(vals: (number | null)[], sustain = SUSTAIN): (number | null)[] {
  return vals.map((_, i) => {
    if (i + 1 < sustain) return null
    let lo = Infinity
    for (let k = i - sustain + 1; k <= i; k++) {
      const v = vals[k]
      if (v === null) return null
      lo = Math.min(lo, v)
    }
    return lo
  })
}

// ---- まとめの数 ----
export const median = (xs: number[]) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}
export const sdOf = (xs: number[]) => {
  if (xs.length < 2) return NaN
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}
export const quantile = (xs: number[], q: number) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!s.length) return NaN
  const p = (s.length - 1) * q
  const lo = Math.floor(p)
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (p - lo)
}
// 崩しの秒が、ふつうの秒より大きい割合（同じ値は半分。0.5 なら分かれない、1 なら全部上）
export function auc(xs: number[], ys: number[]): number {
  if (!xs.length || !ys.length) return NaN
  let w = 0
  for (const x of xs) for (const y of ys) w += x > y ? 1 : x === y ? 0.5 : 0
  return w / (xs.length * ys.length)
}
