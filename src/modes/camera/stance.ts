// 接地時間と左右差を、毎秒12〜15コマの骨格から、たくさんの周を重ねて測る。声・判定・点数・画面には使わず、いまはアプリの走りにもつないでいない（全コマ記録の点から、あとで通すためのもの。仮想実験は sim/result-gait-contact.md、数字と結果は params.ts の STANCE）
//
// 1コマ（0.07〜0.14秒）は接地（0.2〜0.3秒）の半分ほどあるので、1歩ずつではコマの間の時刻が分からない。
// ところが、ピッチはコマの間隔とそろっていないので、何十周も重ねると、周の中のいろいろな位置（位相）のコマが集まる。
// そこで、1周（手前の脚の山から、次の手前の脚の山まで）を bins 等分して、区分ごとにコマの値の中央値を取り、細かい1周の形を作る（たたむ）。
//   1. 1周の区切り：着地の測り方（landing.ts）の山（前にあるほうの足首が一番前に出た瞬間）。山は手前・奥の脚で交互に来るので、
//      並びが続くあいだは交互に振り分け、どちらの組が手前かは、山の脚の名前の多数決で決める（名前の取り違えに強い）
//   2. 区切りの時刻を直す：たたんだ形（ひな形）に、区切りのまわり1周ぶんのコマ（手前・奥の足首の前後、手前の膝の曲がり）を
//      合わせて、区切りの時刻をずらす（refine 回くり返す）。山1つの放物線より、区切りの時刻のぶれが小さい（仮想実験で 9.5 → 6.0ms）
//   3. 着地：たたんだ足首の前後の位置（腰から、脚の長さに対する割合）で、ベルトといっしょに後ろへまっすぐ動いている区間に直線をあて
//      （1周の lineWin の長さで、いちばん速く後ろへ動く区間）、そこから前へさかのぼって、直線から lineDelta より離れたところ
//   4. 離地：たたんだ膝の曲がりが、着地のあと kneeFrom〜kneeTo 周の間でいちばん小さい（いちばん伸びた）ところ
//      （Fellin ら 2010 のトレッドミルの走りの離地の見つけ方の1つ。膝の角度は、足の点の高さとちがって、スマホとの距離で変わりにくい）
//   接地時間 = （離地 − 着地）× 1周の長さ。奥の脚も同じ。左右差は、手前と奥の差。1歩の時間は、手前・奥に振り分けた山の間隔の平均
// 足の点の高さ（画面の上下）で接地を見ないわけ：スマホが床より上にあるので、足が横（スマホに近づく・離れる）へ数cm動くだけで、
//   画面では床から浮いたのと同じくらい上下する（高さ80cm・1.2m で、横 1cm ≒ 上下 0.5cm）。仮想実験では、手前の足は浮いている終わりのほうが、
//   接地しているときより画面の下に映り、床の近くにいるコマの割合では、同じ人の中の変化を追えなかった
import type { Frame } from '../../core/types'
import type { Peak } from './landing'
import { median } from './landing'
import { L } from './landmarks'
import { facing, legLength, mid, nearSide } from './geometry'
import { STANCE } from './params'

export type StanceOpts = typeof STANCE

export interface StanceLeg {
  contact: number // 接地時間（秒）
  duty: number // 接地時間 ÷ 1周の長さ
  on: number // 着地の位相（1周の中の位置、0〜1。手前の山が0）
}
export interface StanceResult {
  strides: number // 重ねた周の数
  stride: number // 1周の長さ（秒。中央値）
  near: 'L' | 'R' // 手前の脚の名前
  nearLeg: StanceLeg
  farLeg: StanceLeg
  stepNear: number // 手前の脚の1歩：奥の山 → 手前の山の間（秒。重ねた周の平均）
  stepFar: number // 奥の脚の1歩：手前の山 → 奥の山の間
}

interface Row {
  t: number
  ax: [number, number] // 手前・奥の足首の前後（腰から、走る向きが正、÷ 脚の長さ）
  knee: [number, number] // 手前・奥の膝の曲がり（度、まっすぐで0）
}

const DEG = 180 / Math.PI
function kneeFlex(f: Frame, hip: number, knee: number, ankle: number) {
  const h = f[hip]
  const k = f[knee]
  const a = f[ankle]
  const u = [h.x - k.x, h.y - k.y]
  const v = [a.x - k.x, a.y - k.y]
  const n = Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1])
  if (!n) return NaN
  return 180 - Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / n))) * DEG
}

function rowsOf(frames: { t: number; f: Frame }[], near: 'L' | 'R'): Row[] {
  const leg = median(frames.map(({ f }) => legLength(f)))
  const P = {
    L: { hip: L.leftHip, knee: L.leftKnee, ankle: L.leftAnkle },
    R: { hip: L.rightHip, knee: L.rightKnee, ankle: L.rightAnkle },
  }
  const n = P[near]
  const o = P[near === 'L' ? 'R' : 'L']
  return frames.map(({ t, f }) => {
    const dir = facing(f)
    const hx = mid(f[L.leftHip], f[L.rightHip]).x
    return {
      t,
      ax: [((f[n.ankle].x - hx) * dir) / leg, ((f[o.ankle].x - hx) * dir) / leg],
      knee: [kneeFlex(f, n.hip, n.knee, n.ankle), kneeFlex(f, o.hip, o.knee, o.ankle)],
    }
  })
}

// 1. 山を手前・奥に振り分ける。1歩の間隔が並びの中央値から外れたら、並びを切って振り分け直す
export function labelPeaks(peaks: Peak[], near: 'L' | 'R'): { t: number; near: boolean }[] {
  const ps = [...peaks].sort((a, b) => a.t - b.t)
  const iv = median(ps.slice(1).map((p, i) => p.t - ps[i].t).filter((d) => d > 0.2 && d < 0.6))
  const out: { t: number; near: boolean }[] = []
  let seg: Peak[] = []
  const flush = () => {
    let score = 0 // 正なら、並びの偶数番が手前
    seg.forEach((p, i) => (score += (i % 2 === 0 ? 1 : -1) * (p.side === near ? 1 : -1)))
    seg.forEach((p, i) => out.push({ t: p.t, near: (i % 2 === 0) === score >= 0 }))
    seg = []
  }
  for (const p of ps) {
    const last = seg[seg.length - 1]
    if (last && !(p.t - last.t <= iv * 1.5 && p.t - last.t >= iv * 0.5)) flush()
    seg.push(p)
  }
  flush()
  return out
}

// 手前の山 → 奥の山 → 手前の山 が続くところを1周とする
export function stridesOf(lab: { t: number; near: boolean }[], o: StanceOpts = STANCE): [number, number][] {
  const out: [number, number][] = []
  for (let i = 2; i < lab.length; i++) {
    const [a, b, c] = [lab[i - 2], lab[i - 1], lab[i]]
    if (!a.near || b.near || !c.near) continue
    const T = c.t - a.t
    if (T < o.strideMin || T > o.strideMax) continue
    const r = (b.t - a.t) / T
    if (r < 0.35 || r > 0.65) continue
    out.push([a.t, c.t])
  }
  return out
}

// 1周を bins 等分して、区分ごとのコマの値の中央値。コマが2つに満たない区分は、となりからまっすぐつなぐ（輪）。半分より多く空けば null
export function fold(rows: Row[], strides: [number, number][], get: (r: Row) => number, bins: number): number[] | null {
  const bs: number[][] = Array.from({ length: bins }, () => [])
  let j = 0
  for (const [a, b] of strides) {
    while (j > 0 && rows[j - 1].t >= a) j--
    while (j < rows.length && rows[j].t < a) j++
    for (let k = j; k < rows.length && rows[k].t < b; k++) {
      const v = get(rows[k])
      if (Number.isFinite(v)) bs[Math.min(bins - 1, Math.floor(((rows[k].t - a) / (b - a)) * bins))].push(v)
    }
  }
  const m = bs.map((xs) => (xs.length >= 2 ? median(xs) : NaN))
  if (m.filter(Number.isFinite).length < bins / 2) return null
  return m.map((v, i) => {
    if (Number.isFinite(v)) return v
    let p = i
    let n = i
    let dp = 0
    let dn = 0
    while (!Number.isFinite(m[p])) (p = (p - 1 + bins) % bins), dp++
    while (!Number.isFinite(m[n])) (n = (n + 1) % bins), dn++
    return m[p] + ((m[n] - m[p]) * dp) / (dp + dn)
  })
}

const at = (v: number[], i: number) => v[((i % v.length) + v.length) % v.length]
export const smooth121 = (v: number[]) => v.map((x, i) => (at(v, i - 1) + 2 * x + at(v, i + 1)) / 4)
// 輪の値の、位相 ph（0〜1）のところ（区分の真ん中を区分の位置として、まっすぐつなぐ）
function circ(v: number[], ph: number) {
  const u = ph * v.length - 0.5
  const i = Math.floor(u)
  const r = u - i
  return at(v, i) * (1 - r) + at(v, i + 1) * r
}

const SIGS: ((r: Row) => number)[] = [(r) => r.ax[0], (r) => r.ax[1], (r) => r.knee[0] / 100]

// 2. 区切りの時刻を、ひな形に合わせて直す
export function refine(rows: Row[], strides: [number, number][], o: StanceOpts = STANCE): [number, number][] {
  let st = strides
  for (let it = 0; it < o.refine; it++) {
    const T = median(st.map(([a, b]) => b - a))
    const tm = SIGS.map((g) => fold(rows, st, g, o.bins))
    if (tm.some((x) => !x)) return st
    const tmpl = tm.map((x) => smooth121(x!))
    const evs = [...new Set(st.flatMap(([a, b]) => [a, b]))].sort((a, b) => a - b)
    const fixed = new Map<number, number>()
    let j = 0
    for (const e of evs) {
      while (j > 0 && rows[j - 1].t > e - 0.5 * T) j--
      while (j < rows.length && rows[j].t < e - 0.5 * T) j++
      const rs: Row[] = []
      for (let k = j; k < rows.length && rows[k].t < e + 0.5 * T; k++) rs.push(rows[k])
      if (rs.length < 5) continue
      const cost = (d: number) => {
        let c = 0
        for (const r of rs) {
          const ph = (r.t - e - d) / T
          for (let si = 0; si < SIGS.length; si++) {
            const x = SIGS[si](r) - circ(tmpl[si], ph)
            if (Number.isFinite(x)) c += Math.min(x * x, o.refineClip * o.refineClip)
          }
        }
        return c
      }
      const step = 0.002
      const cs: number[] = []
      let bi = 0
      for (let k = 0, d = -o.refineSpan; d <= o.refineSpan + 1e-9; k++, d += step) {
        cs.push(cost(d))
        if (cs[k] < cs[bi]) bi = k
      }
      let bd = -o.refineSpan + bi * step
      if (bi > 0 && bi < cs.length - 1) {
        const den = cs[bi - 1] - 2 * cs[bi] + cs[bi + 1]
        if (den > 0) bd += (step * 0.5 * (cs[bi - 1] - cs[bi + 1])) / den
      }
      fixed.set(e, e + bd)
    }
    st = st.filter(([a, b]) => fixed.has(a) && fixed.has(b)).map(([a, b]) => [fixed.get(a)!, fixed.get(b)!] as [number, number])
  }
  return st
}

// a（外、delta 以上）から b（内）へ：delta を横切る位置の、a からの割合
const cross = (a: number, b: number, delta: number) => (a === b ? 0.5 : Math.max(0, Math.min(1, (a - delta) / (a - b))))

// 3. 着地の位相：たたんだ足首の前後の位置で、いちばん速く後ろへ動く区間の直線から、前へさかのぼって lineDelta より離れたところ
export function touchdownOf(x0: number[], o: StanceOpts = STANCE): number {
  const n = x0.length
  const x = smooth121(x0)
  const w = Math.max(3, Math.round(o.lineWin * n))
  let best = { slope: Infinity, c: 0, b: 0 }
  for (let i = 0; i < n; i++) {
    let sx = 0
    let sy = 0
    let sxx = 0
    let sxy = 0
    for (let k = 0; k < w; k++) {
      const y = at(x, i + k)
      sx += k
      sy += y
      sxx += k * k
      sxy += k * y
    }
    const slope = (w * sxy - sx * sy) / (w * sxx - sx * sx)
    if (slope < best.slope) best = { slope, c: i, b: (sy - slope * sx) / w }
  }
  const res = (j: number) => Math.abs(at(x, best.c + j) - (best.b + best.slope * j))
  let lo = 0
  while (lo > -n / 2 && res(lo - 1) < o.lineDelta) lo--
  return (best.c + lo - 1 + cross(res(lo - 1), res(lo), o.lineDelta) + 0.5) / n
}

// 4. 離地の位相：着地から kneeFrom〜kneeTo 周の間で、たたんだ膝の曲がりがいちばん小さいところ（放物線で区分の間まで）
export function toeOffOf(k0: number[], on: number, o: StanceOpts = STANCE): number {
  const n = k0.length
  const k = smooth121(k0)
  let bi = Math.ceil((on + o.kneeFrom) * n - 0.5)
  for (let j = bi; j < (on + o.kneeTo) * n - 0.5; j++) if (at(k, j) < at(k, bi)) bi = j
  const a = at(k, bi - 1)
  const b = at(k, bi)
  const c = at(k, bi + 1)
  const d = a - 2 * b + c
  return (bi + (d > 0 ? (0.5 * (a - c)) / d : 0) + 0.5) / n
}

// 走りの一部（frames は骨格を取ったコマ。なめらかにして傾きを直したもの。peaks は同じコマから着地の測り方が取った山）から、接地時間を出す。
// 重ねられた周が minStrides に足りなければ null
export function stanceOf(frames: { t: number; f: Frame }[], peaks: Peak[], o: StanceOpts = STANCE): StanceResult | null {
  if (frames.length < 50) return null
  let left = 0
  for (const { f } of frames) left += nearSide(f) === 'left' ? 1 : -1
  const near: 'L' | 'R' = left >= 0 ? 'L' : 'R'
  const rows = rowsOf(frames, near)
  const lab = labelPeaks(peaks, near)
  let st = stridesOf(lab, o)
  if (st.length < o.minStrides) return null
  // 1歩の時間：1周の中の奥の山で分ける（山の放物線の時刻のまま。直した区切りは手前の山だけなので使わない）
  const starts = new Set(st.map(([a]) => a))
  const stepFar: number[] = []
  const stepNear: number[] = []
  for (let i = 2; i < lab.length; i++)
    if (starts.has(lab[i - 2].t)) {
      stepFar.push(lab[i - 1].t - lab[i - 2].t)
      stepNear.push(lab[i].t - lab[i - 1].t)
    }
  st = refine(rows, st, o)
  if (st.length < o.minStrides) return null
  const T = median(st.map(([a, b]) => b - a))
  const leg = (i: 0 | 1): StanceLeg | null => {
    const x = fold(rows, st, (r) => r.ax[i], o.bins)
    const k = fold(rows, st, (r) => r.knee[i], o.bins)
    if (!x || !k) return null
    const on = touchdownOf(x, o)
    const duty = toeOffOf(k, on, o) - on
    return { contact: duty * T, duty, on }
  }
  const nl = leg(0)
  const fl = leg(1)
  if (!nl || !fl) return null
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  return { strides: st.length, stride: T, near, nearLeg: nl, farLeg: fl, stepNear: avg(stepNear), stepFar: avg(stepFar) }
}
