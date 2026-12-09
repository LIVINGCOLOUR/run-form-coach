// 付け方のずれの本番（sim/blender-mount-shift.sim.ts）の、1人 × 1つの組み合わせのまとめ：(a) 向き・(b) 線を越えたか・(c) ふつうでの外れた声の回数。
// 数え方は計画書 sim/plan-blender-mount.md の「読み方（その2）」（結果を見る前に決めた）
import { T_NORMAL, T_SECTION, TREATS, type Treat } from './mount-lib'
import { crossed, fixedRefValues, type ComboOut, type SecRec, type Sess } from './mount-app'
import { HIP_REF } from '../src/core/params'
import { PHONE, PHONE_LIMITS } from '../src/modes/phone/params'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { rng } from './wobble-fit'

const C_FROM = HIP_REF.to // (c) を数える区間：3〜15 分
const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN
}

// ---- 5 の「本人の幅に合わせた形」の、掛け算のゆれの大きさ（標準偏差、割合） ----
// σ ＝ 仮想の 7 秒の真ん中の 5% の幅 ÷ 3.29 × √(k² − 1)。幅は sim/result-blender-phone-form-wobble.md の 1 節（前の揺れ SNUG、3 つの速さ）、
// k は同じ文書の 2 節の SNUG の列の、11-09 と 10-19 の大きいほう
//   腰スマホのモードの接地の割合：幅 11.9%・k 1.33 ／ 上下動：幅 8.0%・k 2.08 ／ センサーランの接地の割合：幅 10.1%・k 1.51 ／ 山：幅 13.4%・k 1.32
const sig = (w: number, k: number) => (w / 3.29) * Math.sqrt(Math.max(0, k * k - 1))
export const OWNER_SD = { duty4: sig(0.119, 1.33), bounce: sig(0.08, 2.08), duty: sig(0.101, 1.51), peak: sig(0.134, 1.32) }
export type NoiseKind = 'base' | 'white' | 'slow'
const WHITE_X = 2.1 // 白い雑音は 1 秒ごとに別なので、7 秒の真ん中で同じ幅になるよう大きくする（7 つの真ん中の標準偏差 ≒ 1.25 ÷ √7 ≒ 0.47 倍）
const TAU = 60 // ゆっくりした変わりの時定数（秒）
// t ＝ 1〜n 秒の掛け算のゆれ（1 ＋ ε）
function multSeries(kind: NoiseKind, sd: number, n: number, seed: number): number[] {
  if (kind === 'base' || sd === 0) return new Array(n + 1).fill(1)
  const r = rng(seed)
  if (kind === 'white') return Array.from({ length: n + 1 }, () => 1 + sd * WHITE_X * r.g())
  const a = Math.exp(-1 / TAU)
  const out = [1]
  let x = sd * r.g()
  for (let t = 1; t <= n; t++) {
    x = a * x + Math.sqrt(1 - a * a) * sd * r.g()
    out.push(1 + x)
  }
  return out
}

// ---- 腰スマホのモード（較正あり）の values.contact・bounce を、記録した1秒の変わりから数え直す（analyzer.ts と同じ決まり） ----
export function calValues(recs: SecRec[], mult?: (t: number) => [number, number]): { t: number; contact?: number; bounce?: number }[] {
  let form: { t: number; c: number; b: number }[] = []
  return recs.map((r) => {
    if (!r.raw) {
      form = []
      return { t: r.t }
    }
    const [md, mb] = mult ? mult(r.t) : [1, 1]
    form.push({ t: r.t, c: ((1 + r.raw.c / 100) * md - 1) * 100, b: ((1 + r.raw.b / 100) * mb - 1) * 100 })
    while (form.length && form[0].t <= r.t - PHONE.formHold) form.shift()
    if (form.length >= PHONE.formHold && form.every((x, i) => i === 0 || x.t - form[i - 1].t <= 1)) return { t: r.t, contact: Math.min(...form.map((x) => x.c)), bounce: Math.min(...form.map((x) => x.b)) }
    return { t: r.t }
  })
}
// WaistSit の waist:sit を、記録した1秒の値から数え直す（waistSit.ts と同じ決まり。この仮想では速さ・胸で止める秒はない）。返すのは waist:sit の時刻
export function sitOnsets(recs: SecRec[], which: 'sitOn' | 'sitOff', mult?: (t: number) => [number, number]): number[] {
  const p = WAIST_SIT
  const need = Math.max(1, p.hold - p.window + 1)
  let streak = 0
  let ok = 0
  let on = false
  const out: number[] = []
  for (const r of recs) {
    const x = r[which]
    if (x.skip !== 'judged' || x.dutyPct === null || x.peakPct === null || !x.sd) {
      streak = 0
      continue
    }
    const [md, mp] = mult ? mult(r.t) : [1, 1]
    const d = ((1 + x.dutyPct / 100) * md - 1) * 100
    const pk = ((1 + x.peakPct / 100) * mp - 1) * 100
    const idx = (d / 100 / x.sd[0] - pk / 100 / x.sd[1]) / x.sd[2]
    if (idx >= p.line || (d >= p.dutyPct && pk <= p.peakPct)) {
      streak++
      ok = 0
      if (!on && streak >= need) {
        on = true
        out.push(r.t)
      }
    } else {
      streak = 0
      ok++
      if (on && ok >= p.okSec) on = false
    }
  }
  return out
}
// 線を越えた状態に入った回数（t が from より後・to 以下）
function entries(vals: { t: number; v?: number }[], line: number, from: number, to: number): number {
  let n = 0
  let prev = false
  for (const x of vals) {
    const over = x.v !== undefined && x.v >= line
    if (over && !prev && x.t > from && x.t <= to) n++
    prev = over
  }
  return n
}

// (c)：印の点のふつうの走り（3〜15 分）。並び：腰スマホのモードの接地（あり・なし）・上下動（あり・なし）・センサーランの腰（あり・なし）
export const C_KEYS = ['接地 +15%（較正あり）', '接地 +15%（較正なし）', '上下動 +30%（較正あり）', '上下動 +30%（較正なし）', 'WAIST_SIT（較正あり）', 'WAIST_SIT（基準の作り直しなし）'] as const
export function falseAlarms(recs: SecRec[], kind: NoiseKind, seed: number): number[] {
  const n = T_NORMAL
  const sD4 = multSeries(kind, OWNER_SD.duty4, n, seed + 1)
  const sB = multSeries(kind, OWNER_SD.bounce, n, seed + 2)
  const sD = multSeries(kind, OWNER_SD.duty, n, seed + 3)
  const sP = multSeries(kind, OWNER_SD.peak, n, seed + 4)
  const at = (xs: number[], t: number) => xs[Math.min(xs.length - 1, Math.max(0, Math.round(t)))]
  const mPhone = (t: number): [number, number] => [at(sD4, t), at(sB, t)]
  const mSit = (t: number): [number, number] => [at(sD, t), at(sP, t)]
  const nr = recs.filter((r) => r.t <= n)
  const cal = calValues(nr, mPhone)
  const off = fixedRefValues(nr, mPhone)
  const cue = PHONE_LIMITS
  const inWin = (ts: number[]) => ts.filter((t) => t > C_FROM && t <= n).length
  return [
    entries(cal.map((x) => ({ t: x.t, v: x.contact })), cue.contact.cue, C_FROM, n),
    entries(off.map((x) => ({ t: x.t, v: x.contact })), cue.contact.cue, C_FROM, n),
    entries(cal.map((x) => ({ t: x.t, v: x.bounce })), cue.bounce.cue, C_FROM, n),
    entries(off.map((x) => ({ t: x.t, v: x.bounce })), cue.bounce.cue, C_FROM, n),
    inWin(sitOnsets(nr, 'sitOn', mSit)),
    inWin(sitOnsets(nr, 'sitOff', mSit)),
  ]
}
// 数え直しがアプリと同じかの確かめ（ゆれなし）：違った秒・回数
export function recountCheck(s: Sess): [number, number] {
  const nr = s.recs.filter((r) => r.t <= T_NORMAL)
  const cal = calValues(nr)
  let d = 0
  nr.forEach((r, i) => {
    const a = r.contact
    const b = cal[i].contact
    if ((a === undefined) !== (b === undefined) || (a !== undefined && b !== undefined && Math.abs(a - b) > 1e-9)) d++
  })
  const ev = s.sitEvents.on.filter((t) => t <= T_NORMAL)
  const em = sitOnsets(nr, 'sitOn')
  return [d, Math.abs(ev.length - em.length) + ev.filter((t, i) => em[i] !== t).length]
}

// (a)：崩れの区間の値の真ん中が、崩れの向きか。並び：腰スマホのモード（あり）接地・上下動・有効接地時間、（なし）同じ、センサーラン（あり）接地・山、（なし）同じ
export const A_KEYS = ['接地の割合（腰スマホ・較正あり）', '上下動（腰スマホ・較正あり）', '有効接地時間（腰スマホ・較正あり）', '接地の割合（腰スマホ・較正なし）', '上下動（腰スマホ・較正なし）', '有効接地時間（腰スマホ・較正なし）', '接地の割合（センサーラン・較正あり）', '上下の加速度の山（センサーラン・較正あり）', '接地の割合（センサーラン・基準の作り直しなし）', '上下の加速度の山（センサーラン・基準の作り直しなし）'] as const
export function moved(s: Sess): { mv: number[]; stopped: number } {
  const t0 = T_NORMAL + PHONE.window
  const t6 = T_NORMAL + WAIST_SIT.window
  const t1 = T_NORMAL + T_SECTION
  const sec = s.recs.filter((r) => r.t >= t0 && r.t <= t1)
  const raw = sec.filter((r) => r.raw).map((r) => r.raw!)
  const off = fixedRefValues(s.recs).filter((x) => x.t >= t0 && x.t <= t1 && x.dutyCh !== undefined)
  const sit = (w: 'sitOn' | 'sitOff') => s.recs.filter((r) => r.t >= t6 && r.t <= t1 && r[w].dutyPct !== null).map((r) => r[w])
  const pos = (xs: number[]) => (xs.length && med(xs) > 0 ? 1 : 0)
  const neg = (xs: number[]) => (xs.length && med(xs) < 0 ? 1 : 0)
  const on = sit('sitOn')
  const of = sit('sitOff')
  return {
    mv: [
      pos(raw.map((x) => x.c)), neg(raw.map((x) => x.b)), pos(raw.map((x) => x.eff)),
      pos(off.map((x) => x.dutyCh!)), neg(off.map((x) => x.bounceCh!)), pos(off.map((x) => x.effCh!)),
      pos(on.map((x) => x.dutyPct!)), neg(on.map((x) => x.peakPct!)), pos(of.map((x) => x.dutyPct!)), neg(of.map((x) => x.peakPct!)),
    ],
    stopped: raw.length ? 0 : 1,
  }
}
export const B_KEYS = ['contactOn', 'contactOff', 'bounceOn', 'bounceOff', 'sitOn', 'sitOff'] as const

export interface ComboRec {
  k: string
  c: Record<NoiseKind, number[]> // (c) の回数（12 分）
  stop: [number, number] // ふつう 3〜15 分の、走った秒のうち判定しなかった割合（腰スマホのモード較正あり・センサーランの腰）
  f: Record<'groucho1' | 'groucho2', Record<Treat, { x: number[]; mv: number[]; st: number }>>
  chk: [number, number]
}
export function summarize(key: string, out: ComboOut, seed: number): ComboRec {
  const m = out.normal.m
  const nr = m.recs.filter((r) => r.t > C_FROM && r.t <= T_NORMAL && r.e)
  const f = {} as ComboRec['f']
  for (const k of ['groucho1', 'groucho2'] as const) {
    f[k] = {} as ComboRec['f'][typeof k]
    for (const tr of TREATS) {
      const s = out.forms[k][tr.k]
      const x = crossed(s)
      const mv = moved(s)
      f[k][tr.k] = { x: B_KEYS.map((b) => (x[b] ? 1 : 0)), mv: mv.mv, st: mv.stopped }
    }
  }
  return {
    k: key,
    c: { base: falseAlarms(m.recs, 'base', seed), white: falseAlarms(m.recs, 'white', seed + 10), slow: falseAlarms(m.recs, 'slow', seed + 20) },
    stop: [nr.length ? nr.filter((r) => !r.judged).length / nr.length : 1, nr.length ? nr.filter((r) => r.sitOn.skip !== 'judged').length / nr.length : 1],
    f,
    chk: recountCheck(m),
  }
}
