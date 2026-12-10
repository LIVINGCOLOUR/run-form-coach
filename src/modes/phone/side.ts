import { PHONE, SIDE, SIDE_RESULT } from './params'
import { refineFreq, resample, stepCuts, stepPeriod, type PhoneMeasure, type Vec3 } from './signal'

// 左右の差：腰のスマホ1台で、1歩ずつ左右の足を見分け、左右ごとの1歩の時間・有効接地時間・着地の山を出す。声・判定にはしない。
// 走ったあとの結果の画面には、走り全体で接地がどちらに長めかの向きだけを出す（下の sideTendency。大きさは当てにならないので出さない）
// （数字は params.ts の SIDE。どこまで当てになるかは sim/phone-side.sim.ts、結果 sim/result-phone-side.md）
//
// 左右の見分け：上下の軸まわりの回転（ジャイロ。骨盤のひねり）の、その接地の真ん中から次の接地の真ん中までの向き（その間に骨盤がひねられた向き）。
//   研究データ（RBDS 28人・Van Hooren 19人）の骨盤の印から作った仮想のスマホで、右足の接地の真ん中から左足の接地の真ん中までは上から見て左回り
//   （上向きの軸で正）、左足からは右回りになり、170本の全部の接地で左右が当たった（sim/result-phone-side.md の ①）。
//   上向きは重力から決めるので、スマホの付け方（向き）によらない。
//   前後の向き（signal.ts の forward）は使わない（前と後ろを取り違えることがあり、前後の軸まわりの回転・左右の加速度は、前後を取り違えると左右が逆になる）。
//   研究（Chebbi 2025、仙骨の IMU）は前後の軸まわりの角速度などで左右を見分けている（トレッドミルの平らなところで 99%）。
//   1歩ずつの向きだけで決めず、窓の中の歩は左右が交互に来るとして、交互の並びのどちらが右かを窓の全部の歩で決める（1歩ずつの向きが
//   その並びと合った割合が agree）。1歩ぬけたり2つに割れたりすると交互がずれるので、1歩の間隔がそろっていない窓は出さない
// 左右ごとの値（1つの接地ずつ。接地の区切りは sink.ts と同じ：となり合う接地の真ん中の間）：
//   1歩の時間：その足の接地の真ん中から、次の（反対の）足の接地の真ん中まで（ms）。接地の真ん中は signal.ts の stepCuts の切れ目（ピッチと同じもの。
//     上下の加速度をならした波の山）。着地から次の着地まで（ふつうの1歩の時間）とは、左右の接地の長さの差の半分だけ違う。
//     着地そのもの（1g を下から横切ったところ）は、着地の衝撃の鋭い山が毎秒50回の並べ直しで歩ごとに違う形で拾われ、1歩ごとに ±20ms ほどぶれた（模擬データ）ので、
//     記録には使わない（sideSteps の land には残し、仮想実験で比べる）
//   有効接地時間：区切りの中で、上下の加速度（重力を含む）が1gを上回っている時間（ms。signal.ts の contactMs と同じ決め方。
//     ここでは左右の小さな差を見るので、コマの間を直線でつないで細かく数える。毎秒50回だと1コマが 20ms で、左右の差〔数 ms〕より粗いため）
//   着地の山：区切りの中の上下の加速度（重力を含む）のいちばん大きい値（g）
// 左右の差の割合（左右差の指数）は Mac で出す：(左 − 右) ÷ 左右の平均 × 100（asymPct）。Garmin の「接地時間のバランス」は 左 ÷ (左 + 右) × 100
// 加速度の3つの軸の符号がそろって逆の値を渡すと、上向きが逆になり、左右の名前が入れ替わる（差の大きさは変わらない）。そのため iOS のウェブの値は sensor.ts で
// W3C の向きにそろえてから渡す（axes.ts）。2026-12-07 より前の iOS のウェブの記録の左右（sideOk〜peakR）は、名前がほぼ逆（足首のセンサーと 2〜5% しか合わない。sim/result-phone-axes.md の ⑤）

export type Side = 'L' | 'R'
export interface SideStep {
  side: Side
  t: number // 接地の真ん中の時刻（秒）
  land: number | null // 着地（上下の加速度が 1g を下から横切ったところ）の時刻（秒）。見つからなければ null。記録には使わない
  yaw: number // その接地の真ん中から SIDE.late 歩の間の、上下の軸まわりの角速度の平均（rad/s、窓の平均を引いた値）。右で正
  stepMs: number | null // 接地の真ん中から、次の接地の真ん中まで（ms）。窓の最後の接地は null
  effMs: number // 有効接地時間（ms）
  peakG: number // 着地の山（g）
}
export interface SideEst {
  agree: number // 1歩ずつの回りの向きが、交互の並びと合った割合（0.5〜1）
  nL: number // 使った接地の数
  nR: number
  stepL: number | null // 1歩の時間の平均（ms）：その足の接地の真ん中から、次の足の接地の真ん中まで
  stepR: number | null
  effL: number // 有効接地時間の平均（ms）
  effR: number
  peakL: number // 着地の山の平均（g）
  peakR: number
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)

// 0 を上回っている時間（コマの数。コマの間は直線）。x[from]〜x[to] の間
function aboveZero(x: number[], from: number, to: number): number {
  let n = 0
  for (let i = from; i < to; i++) {
    const a = x[i]
    const b = x[i + 1]
    n += a > 0 && b > 0 ? 1 : a > 0 && b <= 0 ? a / (a - b) : a <= 0 && b > 0 ? b / (b - a) : 0
  }
  return n
}

// 窓の中の接地を1つずつ、左右に分ける。ジャイロがない・1歩の周期が見つからない・1歩の間隔がそろっていない・見分けが交互の並びと合わないときは null
export function sideSteps(ms: PhoneMeasure[]): { steps: SideStep[]; agree: number } | null {
  if (ms.length < 3 || ms[ms.length - 1].t - ms[0].t < PHONE.minWindow) return null
  const { t, acc, gyro } = resample(ms)
  if (!gyro || gyro.length !== acc.length) return null
  const fs = PHONE.fs
  const g: Vec3 = [mean(acc.map((a) => a[0])), mean(acc.map((a) => a[1])), mean(acc.map((a) => a[2]))]
  const gn = Math.hypot(g[0], g[1], g[2])
  if (gn < PHONE.gravityMin || gn > PHONE.gravityMax) return null
  const up: Vec3 = [g[0] / gn, g[1] / gn, g[2] / gn]
  const vert = acc.map((a) => a[0] * up[0] + a[1] * up[1] + a[2] * up[2] - gn)
  const yawRaw = gyro.map((w) => w[0] * up[0] + w[1] * up[1] + w[2] * up[2])
  const ym = mean(yawRaw)
  const yaw = yawRaw.map((w) => w - ym)
  const sp = stepPeriod(vert, fs)
  if (!sp) return null
  const P = fs / refineFreq(t, vert, 1 / sp.period) // 1歩の周期（コマ）
  const { cuts, at } = stepCuts(vert, P)
  if (cuts.length < 2 * SIDE.minPerSide + 2) return null
  for (let i = 0; i + 1 < at.length; i++) {
    const d = (at[i + 1] - at[i]) / P
    if (d < 1 - SIDE.cutTol || d > 1 + SIDE.cutTol) return null
  }

  // 接地ごとの値（両端の切れ目は区切りが片側しかないので使わない）
  const raw: Omit<SideStep, 'side'>[] = []
  for (let k = 1; k + 1 < cuts.length; k++) {
    const from = Math.round((cuts[k - 1] + cuts[k]) / 2)
    const to = Math.round((cuts[k] + cuts[k + 1]) / 2)
    if (to >= vert.length || to - from < 6) return null
    const a = vert.slice(from, to + 1)
    let p = 0
    for (let i = 1; i < a.length; i++) if (a[i] > a[p]) p = i
    let land = p
    while (land > 0 && a[land - 1] > 0) land--
    const y0 = Math.round(at[k])
    const y1 = Math.min(yaw.length - 1, Math.round(at[k] + SIDE.late * P))
    raw.push({
      t: t[0] + at[k] / fs,
      // 1g を横切ったところを、前後のコマの間の直線で細かくする。区切りの始めまで 1g の上なら（空中がない）分からない
      land: land > 0 && a[p] > 0 ? t[0] + (from + land - 1 - a[land - 1] / (a[land] - a[land - 1])) / fs : null,
      yaw: mean(yaw.slice(y0, y1 + 1)),
      // 接地の真ん中から次の接地の真ん中まで（次の切れ目は、窓の最後の接地のあとにもある）
      stepMs: ((at[k + 1] - at[k]) / fs) * 1000,
      effMs: (aboveZero(vert, from, to) / fs) * 1000,
      peakG: (Math.max(...a) + gn) / gn,
    })
  }
  // 交互の並びのどちらが右か：偶数番目の回りの向きの和から奇数番目の和を引いた値が正なら、偶数番目が右
  const par = raw.reduce((s, r, i) => s + (i % 2 ? -r.yaw : r.yaw), 0)
  const steps: SideStep[] = raw.map((r, i) => ({ ...r, side: (i % 2 === 0) === par > 0 ? 'R' : 'L' }))
  const agree = steps.filter((s) => s.yaw > 0 === (s.side === 'R')).length / steps.length
  if (agree < SIDE.minAgree) return null
  return { steps, agree }
}

// 接地の並びから、左右ごとの平均。左右どちらかの接地が SIDE.minPerSide より少なければ null
export function sideMeans(steps: SideStep[], agree: number): SideEst | null {
  const L = steps.filter((s) => s.side === 'L')
  const R = steps.filter((s) => s.side === 'R')
  if (L.length < SIDE.minPerSide || R.length < SIDE.minPerSide) return null
  const stepOf = (xs: SideStep[]) => {
    const v = xs.map((s) => s.stepMs).filter((x): x is number => x !== null)
    return v.length >= SIDE.minPerSide ? mean(v) : null
  }
  return {
    agree,
    nL: L.length,
    nR: R.length,
    stepL: stepOf(L),
    stepR: stepOf(R),
    effL: mean(L.map((s) => s.effMs)),
    effR: mean(R.map((s) => s.effMs)),
    peakL: mean(L.map((s) => s.peakG)),
    peakR: mean(R.map((s) => s.peakG)),
  }
}

// 直近の窓の、左右ごとの平均（記録の1秒ごとの値）
export function sideSplit(ms: PhoneMeasure[]): SideEst | null {
  const r = sideSteps(ms)
  return r ? sideMeans(r.steps, r.agree) : null
}

// 左右差の指数（%）：(左 − 右) ÷ 左右の平均 × 100。どちらかがなければ null
export const asymPct = (l: number | null | undefined, r: number | null | undefined) =>
  l === null || l === undefined || r === null || r === undefined || !Number.isFinite(l) || !Number.isFinite(r) || l + r <= 0 ? null : ((l - r) / ((l + r) / 2)) * 100

// 走ったあとの左右の接地の傾き（結果の画面）。1秒ごとの値（記録の sideOk・effL・effR と同じもの）から、走った秒で SIDE_RESULT.window 秒ずつに分けて見る。
// t は走った秒（一時停止中は進まない）。決まりと数字の根拠は params.ts の SIDE_RESULT
export interface SideSecond {
  t: number
  agree: number | null
  effL: number | null
  effR: number | null
}
export interface SideTendency {
  side: Side | null // 接地が長めの側。はっきりしなければ null
  windows: number // 使った window の数
  share: number // 真ん中と同じ向きだった window の割合
  medianPct: number // window ごとの左右差の指数（%）の真ん中。画面には出さない（大きさは当てにならない）
}

const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b)
  const k = v.length >> 1
  return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2
}

// 使える window が SIDE_RESULT.minWindows より少なければ null（結果の画面に出さない）
export function sideTendency(secs: SideSecond[]): SideTendency | null {
  const C = SIDE_RESULT
  const bins = new Map<number, { l: number[]; r: number[] }>()
  for (const s of secs) {
    if (s.agree === null || s.agree < SIDE.minAgree || s.effL === null || s.effR === null || !Number.isFinite(s.effL) || !Number.isFinite(s.effR)) continue
    const k = Math.floor(s.t / C.window)
    const b = bins.get(k) ?? { l: [], r: [] }
    b.l.push(s.effL)
    b.r.push(s.effR)
    bins.set(k, b)
  }
  const pcts: number[] = []
  for (const b of bins.values()) {
    if (b.l.length < C.minSec) continue
    const p = asymPct(mean(b.l), mean(b.r))
    if (p !== null) pcts.push(p)
  }
  if (pcts.length < C.minWindows) return null
  const med = median(pcts)
  const share = pcts.filter((p) => Math.sign(p) === Math.sign(med) && p !== 0).length / pcts.length
  const side = share >= C.minShare && Math.abs(med) >= C.minPct ? (med > 0 ? 'L' : 'R') : null
  return { side, windows: pcts.length, share, medianPct: med }
}
