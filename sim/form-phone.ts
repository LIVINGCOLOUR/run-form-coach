// 仮想実験の道具（腰スマホのアプリの値）：仮想のスマホの値をアプリのコードに通す道と、骨盤と重心の相対の動きの扱い3通り（G・W・重心だけ）。
// sim/blender-form.sim.ts（③）と sim/blender-phone-form.sim.ts（④）が使う
import type { V3 } from './rbds'
import type { retime } from './blender-form'
import { comPhone, deviceToBody, nearestRotation, smoothRun, virtualPhone, type Forces, type Mat, type PelvisMarker, type PelvisRun, type PhoneOpts, type Place } from './phone-data'
import { RUNNING } from '../src/core/params'
import { dutyOf } from '../src/modes/phone/analyzer'
import { PHONE } from '../src/modes/phone/params'
import { estimate, isRunning, type PhoneMeasure } from '../src/modes/phone/signal'
import { hipSink } from '../src/modes/phone/sink'
import { WAIST_SIT } from '../src/modes/sensor/params'
import { waistGait } from '../src/modes/sensor/waistSit'

// 仮想のスマホ（sim/phone.sim.ts と同じ決めごと。理由はそちら）
export const CUT = 15
export const NOISE: PhoneOpts = { accNoise: 0.03, gyroNoise: 0.004, gyroBias: 0.003, jitter: 0.001 }
export const BASE = deviceToBody([90, 0, -90])
export const BACK: Place = { w: { 'R.PSIS': 0.5, 'L.PSIS': 0.5 } }
export const q = (a: number[], p: number) => {
  const s = a.filter(Number.isFinite).sort((x, y) => x - y)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN
}
export const med = (a: number[]) => q(a, 0.5)

// ---- アプリの値（腰スマホ）：仮想のスマホの値を、アプリの estimate・hipSink と、センサーランの waistGait（6秒の窓の上下の加速度の山）に通す ----
// 値は区間の中の1秒ごとの値の真ん中（npm run grade の「区間ごとの値」と同じ見方。接地の割合と山は waistGait の 6 秒の窓、ほかはアプリの4秒の窓。src/modes/phone/labValues.ts と同じ）
export interface App {
  cad: number
  eff: number
  duty: number
  bounce: number
  braking: number
  sink: number
  peak: number
}
// 1秒ごとの値（end：その窓の終わりの時刻）。走っていない秒は estimate の値を入れない
export interface AppSec {
  end: number
  v: Partial<Record<keyof App, number>>
  duty4?: number // 腰スマホのモードの接地の割合（analyzer.ts の dutyOf：有効接地時間 × ピッチ。アプリの4秒の窓）。appVals には入れない
}
export function appSecs(ms: PhoneMeasure[], t0: number, t1: number): AppSec[] {
  const out: AppSec[] = []
  let a4 = 0
  let a6 = 0
  let b = 0
  const w6 = WAIST_SIT.window
  for (let end = Math.max(ms[0].t, t0) + w6; end <= Math.min(ms[ms.length - 1].t, t1); end += 1) {
    const v: Partial<Record<keyof App, number>> = {}
    let duty4: number | undefined
    const push = (k: keyof App, x: number | null | undefined) => {
      if (x !== null && x !== undefined && Number.isFinite(x)) v[k] = x
    }
    while (b < ms.length && ms[b].t <= end) b++
    while (ms[b - 1].t - ms[a4].t > PHONE.window) a4++
    while (ms[b - 1].t - ms[a6].t > w6) a6++
    const buf = ms.slice(a4, b)
    const e0 = estimate(buf)
    const e = isRunning(e0, RUNNING.runSpm) ? e0 : null
    if (e) {
      push('cad', e.cadence)
      push('eff', e.contactMs)
      push('bounce', e.bounceCm)
      push('braking', e.brakingMs)
      push('sink', hipSink(buf)?.sinkCm)
      const d4 = dutyOf(e)
      if (Number.isFinite(d4)) duty4 = d4
    }
    const g = waistGait(ms.slice(a6, b))
    push('duty', g?.duty)
    push('peak', g?.peakG)
    out.push(duty4 === undefined ? { end, v } : { end, v, duty4 })
  }
  return out
}
// 区間の値：1秒ごとの値の真ん中
export function appVals(ms: PhoneMeasure[], t0: number, t1: number): App {
  const ss = appSecs(ms, t0, t1)
  const m = (k: keyof App) => {
    const xs = ss.map((s) => s.v[k]).filter((x): x is number => x !== undefined)
    return xs.length ? med(xs) : NaN
  }
  return { cad: m('cad'), eff: m('eff'), duty: m('duty'), bounce: m('bounce'), braking: m('braking'), sink: m('sink'), peak: m('peak') }
}
export const APP_KEYS: { k: keyof App; name: string }[] = [
  { k: 'cad', name: 'ピッチ' },
  { k: 'eff', name: '有効接地時間' },
  { k: 'duty', name: '接地の割合（アプリ）' },
  { k: 'peak', name: '上下の加速度の山' },
  { k: 'bounce', name: '上下動' },
  { k: 'braking', name: 'ブレーキ（アプリ）' },
  { k: 'sink', name: '腰の沈み込み' },
]

// ---- 骨盤と重心の相対の動きの扱い（3通り） ----
// 腰スマホに届くのは骨盤の動き ＝ 重心の動き ＋ 骨盤と重心の相対の動き。崩れでこの相対の動きがどう変わるかは、データがない（仮定）。そこで3通り作って幅を出す：
//   G：今の作り方。相対の動き（と骨盤の向き）を、1歩の時間の伸び縮み G（新しい1歩の始まり → 元の着地）で読む。ピッチを変えない型では元の時刻のまま
//   W：相対の動き（と骨盤の向き）を、接地の伸び縮み（新しい接地 → 元の接地、新しい空中 → 元の空中）で読む
//   重心だけ：骨盤は重心とまったく同じに動き、回らない（comPhone。床反力 ÷ 体の重さ）
// 腰スマホの場所は2つ：印の点（左右の PSIS の真ん中）と、皮膚の点（Blender の体の腰の後ろの皮膚の面の場所を、骨盤に固く付けた点）。
// Blender の体は通さない（骨盤の骨は印に置くので、皮膚の面と骨盤の平行移動の差は 1mm より小さい。sim/result-blender-phone.md）。Blender の皮膚の面の値（G）は別に並べて確かめる
export type Retimed = ReturnType<typeof retime>
export type VKey = 'Gm' | 'Gs' | 'Wm' | 'Ws' | 'com'
export const VARIANTS: { k: VKey; name: string }[] = [
  { k: 'Gm', name: 'G・印の点' },
  { k: 'Gs', name: 'G・皮膚の点' },
  { k: 'Wm', name: 'W・印の点' },
  { k: 'Ws', name: 'W・皮膚の点' },
  { k: 'com', name: '重心だけ' },
]
export const lerpA = (x: ArrayLike<number>, u: number) => {
  const i = Math.min(x.length - 2, Math.max(0, Math.floor(u)))
  const w = Math.min(1, Math.max(0, u - i))
  return x[i] + (x[i + 1] - x[i]) * w
}
export function warpRun(run: PelvisRun, R: Retimed, tr: 'G' | 'W'): PelvisRun {
  const N = run.frames
  const fps = run.fps
  const rate = R.rate
  const names = Object.keys(run.pos) as PelvisMarker[]
  const cols = names.map((n) => [0, 1, 2].map((k) => Float64Array.from(run.pos[n], (p) => p[k])))
  const el = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Float64Array.from(run.R, (M) => M[r][c])))
  const pos = Object.fromEntries(names.map((n) => [n, [] as V3[]])) as unknown as PelvisRun['pos']
  const Rn: Mat[] = []
  for (let f = 0; f < N; f++) {
    const t = f / fps
    const gG = R.Gmap(t)
    const g = tr === 'G' ? gG : R.Wmap(t)
    let sx = lerpA(R.dx, t * rate)
    let sz = lerpA(R.dz, t * rate)
    // W：重心は G のときと同じ（新しい床反力から積分した重心）で、相対の動きだけを g で読む＝ 骨盤(g) ＋ 重心の変わりぶん ＋（元の重心(G) − 元の重心(g)）
    if (tr === 'W') {
      sx += lerpA(R.comX0, gG * rate) - lerpA(R.comX0, g * rate)
      sz += lerpA(R.comZ0, gG * rate) - lerpA(R.comZ0, g * rate)
    }
    const u = g * fps
    names.forEach((n, i) => pos[n].push([lerpA(cols[i][0], u) + sx, lerpA(cols[i][1], u), lerpA(cols[i][2], u) + sz]))
    Rn.push(nearestRotation([0, 1, 2].map((r) => [0, 1, 2].map((c) => lerpA(el[r][c], u))) as Mat))
  }
  return { ...run, pos, R: Rn }
}
// 3通り × 2つの場所のアプリの値。R が null ならふつう（作り変えない）。seed：ふつうと崩れで同じ雑音の種
export function appsOf(run: PelvisRun, F: Forces, R: Retimed | null, off: V3 | null, t0: number, t1: number, seed: number): Partial<Record<VKey, App>> {
  const o: PhoneOpts = { ...NOISE, seed, from: Math.max(0.05, t0 - 6), to: t1 }
  const out: Partial<Record<VKey, App>> = {}
  for (const tr of ['G', 'W'] as const) {
    const sm = smoothRun(R ? warpRun(run, R, tr) : run, CUT)
    out[`${tr}m`] = appVals(virtualPhone(sm, BACK, BASE, o).ms, t0, t1)
    if (off) out[`${tr}s`] = appVals(virtualPhone(sm, { ...BACK, off }, BASE, o).ms, t0, t1)
  }
  out.com = appVals(comPhone(F, BASE, o), t0, t1)
  return out
}
// 皮膚の点の場所：Blender の皮膚の面 − 印の左右の PSIS の真ん中 を、骨盤の向きで体の座標にしたもの（コマごとの真ん中）
export function skinOffOf(run: PelvisRun, patch: V3[]): V3 {
  const xs: number[][] = [[], [], []]
  for (let f = 0; f < Math.min(run.frames, patch.length); f++) {
    const a = run.pos['R.PSIS'][f]
    const b = run.pos['L.PSIS'][f]
    const d = [0, 1, 2].map((k) => patch[f][k] - (a[k] + b[k]) / 2)
    const R = run.R[f]
    for (let k = 0; k < 3; k++) xs[k].push(R[0][k] * d[0] + R[1][k] * d[1] + R[2][k] * d[2])
  }
  return [med(xs[0]), med(xs[1]), med(xs[2])]
}
