// 「頭 − 腰」で、上半身の崩れ（猫背か、頭が前に出たか）を1つの項目として見られるか（計画は sim/plan-no-chest.md の 8.。線は結果を見る前に決めた。結果を見たあとの直し・足しは 8.7）
//   頭のセンサーの前後の傾き − 腰のスマホの前後の傾き を、頭だけ・胸（比べる相手）と同じ決まりで比べる。src/ には何も入れていない（確かめだけ）。
//   前後の軸と符号：ふつうに走っている間の加速度から決める（腰スマホのモードの src/modes/phone/signal.ts の forwardAndAp と同じ考え）。
//     水平面の中で、1歩ごとの揺れ（ピッチの周波数とその倍）がいちばん強い向きが前後。着地の直後（上下の加速度が増えている間）に負になる側が前。
//     別の材料（2つの立ち方の b → a・物を拾ったとき・角速度の軸・立つ → 走り出し・体ごと曲げた場面）で確かめる
//   スマホの値は、src/modes/phone/axes.ts でいまの決まり（端末の x・y・z 軸まわりの角速度、加速度は W3C の向き）にそろえて読む（no-chest-lib.ts の loadSensorRun）。
//   前の読みのアプリ（2026-12-07 より前）の記録は角速度の並びが違っていて、この確かめで見つけた（gyroMapping：重力の向きの回り方 dĝ/dt = −ω × ĝ に合う並びを探す）。
//   いまは、そろえた値でも「読んだまま」の並びがいちばん合うかを確かめとして残し、前の読みの並びでの値も並べる
//   腰の生の値（加速度・角速度）があるのは 11-09（A7）だけ。ほかの記録（A4・A5・A6・N3）は1秒ごとのならした重力の向きしかないので、
//     ① 頭 − 腰の変わりの大きさを上（頭 + 腰）と下（|頭 − 腰|）からはさむ（計画どおり）
//     ② A7 で決めた軸を、スマホの入れ方が毎回同じという仮定で当てはめる（計画になかった。走っている間の重力の向きが SAME_PLACE 度以内のときだけ）
//   あとから足したもの（計画になかった。同じ記録で見ているので参考）：頭だけ（と胸）の同じ決まりの見分けを腰のない記録にも広げる、外れた知らせの数をそろえた比べ、
//     基準の長さ・続ける秒を変えた表と決まり B（RULE_B）、わざとでない猫背の場面、体ごと曲げた場面
// 限り：本人1人・トレッドミル・額のヘッドバンド・わざとの崩し。腰の軸をその記録で決められたのは1日・4区間だけ。幅は同じ記録で選んでいる。60秒の猫背（11-03）には腰のスマホがない
// 動かし方：RFC_RUNS_DIR=<記録の置き場所（既定 ~/Developer/research-data/runs）> npx vitest run --config sim/vitest.config.ts sim/no-chest-headwaist.sim.ts
//   結果は sim/result-no-chest-headwaist.md（記録そのものは書かない。回数と角度だけ）
import { it as itAll } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { estimate, type PhoneMeasure } from '../src/modes/phone/signal'
import { currentPhoneLog } from '../src/modes/phone/axes'
import { DIR, MAC_DIR, angle, auc, csvSections, ctxOf, drillSections, f1, fin, loadCameraRun, loadMacRecord, loadSensorRun, med, normalSpans, nullWins, pc, quant, readLog, replay, secRows, valsOf, winOf } from './no-chest-lib'
import type { Kind, Replayed, Run, Section, Smp, V3, Win } from './no-chest-lib'

const OUT = process.env.SIM_OUT ?? 'sim/result-no-chest-headwaist.md'
const DEG = 180 / Math.PI
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (v: V3): V3 => {
  const n = Math.hypot(v[0], v[1], v[2])
  return [v[0] / n, v[1] / n, v[2] / n]
}
const perp = (v: V3, u: V3): V3 => {
  const c = dot(v, u)
  return [v[0] - c * u[0], v[1] - c * u[1], v[2] - c * u[2]]
}

// ---- 角速度の軸の並びの確かめ ----
// 止まっている・ゆっくり動かしている間、重力の向き ĝ（加速度をならしたもの）は dĝ/dt = −ω × ĝ で回る（体に付いた軸で見た、動かない向き）。
// 記録の角速度の3つの値の、並びと符号の 48 通りのうち、これにいちばん合うものを探す。合い方は相関（1 に近いほど合う）
const PERMS: number[][] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
interface GyroMap {
  perm: number[] // 本当の角速度の x・y・z が、記録の何番目の値か
  sign: number[]
  corr: number
  identity: number // 記録の並びのまま（x・y・z）での合い方
  second: number // 2番目に合う並びの合い方（いちばんとの開きを見る）
  n: number
}
function gyroMapping(xs: Smp[]): GyroMap | null {
  if (xs.length < 200) return null
  const fs = (xs.length - 1) / (xs[xs.length - 1].tt - xs[0].tt)
  const k = Math.max(2, Math.round(0.13 * fs))
  const d = Math.max(1, Math.round(0.1 * fs))
  const mags = xs.map((s) => Math.hypot(s.a[0], s.a[1], s.a[2]))
  const g0 = med(mags)
  // ならした向き・角速度と、その間の加速度の大きさのばらつき（走っている・揺れている間を除く）
  const sm: ({ t: number; a: V3; w: V3 } | null)[] = []
  for (let i = k; i < xs.length - k; i++) {
    if (xs[i + k].tt - xs[i - k].tt > (2 * k + 2) / fs) {
      sm.push(null)
      continue
    }
    const a: V3 = [0, 0, 0]
    const w: V3 = [0, 0, 0]
    let m1 = 0
    let m2 = 0
    for (let j = i - k; j <= i + k; j++) {
      for (let c = 0; c < 3; c++) {
        a[c] += xs[j].a[c]
        w[c] += xs[j].g[c]
      }
      m1 += mags[j]
      m2 += mags[j] * mags[j]
    }
    const n = 2 * k + 1
    const mean = m1 / n
    const sd = Math.sqrt(Math.max(0, m2 / n - mean * mean))
    sm.push(Math.abs(mean - g0) < 0.08 * g0 && sd < 0.05 * g0 ? { t: xs[i].tt, a: unit(a), w: [w[0] / n, w[1] / n, w[2] / n] } : null)
  }
  const pts: { a: V3; w: V3; dg: V3 }[] = []
  for (let i = d; i < sm.length - d; i++) {
    const p0 = sm[i - d]
    const p1 = sm[i + d]
    const c = sm[i]
    if (!p0 || !p1 || !c) continue
    const dt = p1.t - p0.t
    if (!(dt > 0) || dt > (2 * d + 2) / fs) continue
    pts.push({ a: c.a, w: c.w, dg: [(p1.a[0] - p0.a[0]) / dt, (p1.a[1] - p0.a[1]) / dt, (p1.a[2] - p0.a[2]) / dt] })
  }
  if (pts.length < 100) return null
  let best: GyroMap | null = null
  let identity = NaN
  let second = -Infinity
  for (const perm of PERMS)
    for (let bits = 0; bits < 8; bits++) {
      const sign = [bits & 1 ? -1 : 1, bits & 2 ? -1 : 1, bits & 4 ? -1 : 1]
      let num = 0
      let d1 = 0
      let d2 = 0
      for (const q of pts) {
        const w: V3 = [sign[0] * q.w[perm[0]], sign[1] * q.w[perm[1]], sign[2] * q.w[perm[2]]]
        const pr = cross(w, q.a)
        num += -(pr[0] * q.dg[0] + pr[1] * q.dg[1] + pr[2] * q.dg[2])
        d1 += pr[0] * pr[0] + pr[1] * pr[1] + pr[2] * pr[2]
        d2 += q.dg[0] * q.dg[0] + q.dg[1] * q.dg[1] + q.dg[2] * q.dg[2]
      }
      const corr = d1 > 0 && d2 > 0 ? num / Math.sqrt(d1 * d2) : 0
      if (perm.join() === '0,1,2' && bits === 0) identity = corr
      if (!best || corr > best.corr) {
        if (best) second = Math.max(second, best.corr)
        best = { perm, sign, corr, identity: NaN, second: NaN, n: pts.length }
      } else second = Math.max(second, corr)
    }
  return best ? { ...best, identity, second } : null
}
const mapText = (m: GyroMap) => `(${m.perm.map((p, c) => `${m.sign[c] > 0 ? '+' : '−'}${'xyz'[p]}`).join(', ')})`
const applyMap = (xs: Smp[], m: GyroMap): Smp[] => xs.map((s) => ({ tt: s.tt, a: s.a, g: [m.sign[0] * s.g[m.perm[0]], m.sign[1] * s.g[m.perm[1]], m.sign[2] * s.g[m.perm[2]]] as V3 }))

// ---- 前後の軸（走りの揺れから）----

// くり返す波の、周波数 f の成分（src/modes/phone/signal.ts の harmonics と同じ決まり：(2/n) Σ x e^{−iωt}）
function coef(t: number[], x: number[], f: number): { re: number; im: number } {
  const w = 2 * Math.PI * f
  let re = 0
  let im = 0
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos(w * t[i])
    im -= x[i] * Math.sin(w * t[i])
  }
  return { re: (2 * re) / x.length, im: (2 * im) / x.length }
}

interface Axis {
  up: V3 // ふつうに走っている間の平均の向き（上）
  fwd: V3 // 前（水平。上と直角）
  left: V3 // 左（上 × 前）。前に倒れるのは、この軸まわりの回り
  f0: number // 1歩の周波数（Hz。窓の真ん中）
  blocks: number
  spread: number // 窓ごとの前の向きと、平均の前の向きの間の角度の真ん中（度）
  agree: number // 窓ごとの前の向きが、平均と同じ側（90° より近い）だった割合
  gyroLeft: number | null // 角速度の、1歩ごとの揺れのいちばん強い軸と、左の軸の間の角度（度。0〜90）。角速度がなければ null
  gyroShare: [number, number, number] | null // 角速度の1歩ごとの揺れの強さの、上・前・左の軸まわりの割合
}

const BLOCK = 20 // 軸を出す窓（秒）
const HARM = 3 // 使う倍の波の数（1歩の周波数の 1〜3 倍）

// 3×3 の対称な行列の、いちばん大きい固有ベクトル（べき乗法）
function principal(M: number[][]): V3 {
  let v: V3 = [1, 0.3, 0.2]
  for (let it = 0; it < 100; it++) v = unit([0, 1, 2].map((i) => M[i][0] * v[0] + M[i][1] * v[1] + M[i][2] * v[2]) as V3)
  return v
}

// ふつうに走っている間（spans）の値から、上・前・左を決める
function sagittalAxis(xs: Smp[], spans: [number, number][]): Axis | null {
  const ups: V3[] = []
  const fwds: V3[] = []
  const f0s: number[] = []
  const G = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  let gyroN = 0
  let i0 = 0
  for (const [a, b] of spans) {
    for (let t0 = a; t0 + BLOCK <= b; t0 += BLOCK) {
      while (i0 < xs.length && xs[i0].tt < t0) i0++
      const blk: Smp[] = []
      for (let i = i0; i < xs.length && xs[i].tt < t0 + BLOCK; i++) blk.push(xs[i])
      if (blk.length < BLOCK * 10) continue
      const m: V3 = [0, 0, 0]
      for (const s of blk) for (let j = 0; j < 3; j++) m[j] += s.a[j] / blk.length
      const up = unit(m)
      const e1 = unit(Math.abs(up[0]) < 0.9 ? cross(up, [1, 0, 0]) : cross(up, [0, 1, 0]))
      const e2 = cross(up, e1)
      const tt = blk.map((s) => s.tt - t0)
      const g0 = Math.hypot(m[0], m[1], m[2])
      const v = blk.map((s) => dot(s.a, up) - g0)
      const h1 = blk.map((s) => dot(s.a, e1))
      const h2 = blk.map((s) => dot(s.a, e2))
      // 1歩の周波数：上下の加速度のいちばん強い周波数（2.3〜3.4 Hz＝138〜204 歩/分）
      let f0 = 0
      let best = -1
      for (let f = 2.3; f <= 3.4001; f += 0.01) {
        const c = coef(tt, v, f)
        const pw = c.re * c.re + c.im * c.im
        if (pw > best) {
          best = pw
          f0 = f
        }
      }
      let s11 = 0
      let s22 = 0
      let s12 = 0
      const c1: { re: number; im: number }[] = []
      const c2: { re: number; im: number }[] = []
      const cv: { re: number; im: number }[] = []
      for (let k = 1; k <= HARM; k++) {
        const a1 = coef(tt, h1, k * f0)
        const a2 = coef(tt, h2, k * f0)
        c1.push(a1)
        c2.push(a2)
        cv.push(coef(tt, v, k * f0))
        s11 += a1.re * a1.re + a1.im * a1.im
        s22 += a2.re * a2.re + a2.im * a2.im
        s12 += a1.re * a2.re + a1.im * a2.im
      }
      let phi = 0.5 * Math.atan2(2 * s12, s11 - s22)
      // 前と後ろ：前後の加速度と、上下の加速度の変化の向きが逆に動くほうが前（signal.ts の forwardAndAp と同じ）
      let agree = 0
      for (let k = 0; k < HARM; k++) {
        const w = 2 * Math.PI * (k + 1) * f0
        const ap = { re: c1[k].re * Math.cos(phi) + c2[k].re * Math.sin(phi), im: c1[k].im * Math.cos(phi) + c2[k].im * Math.sin(phi) }
        const dv = { re: -w * cv[k].im, im: w * cv[k].re }
        agree += ap.re * dv.re + ap.im * dv.im
      }
      if (agree > 0) phi += Math.PI
      ups.push(up)
      fwds.push([e1[0] * Math.cos(phi) + e2[0] * Math.sin(phi), e1[1] * Math.cos(phi) + e2[1] * Math.sin(phi), e1[2] * Math.cos(phi) + e2[2] * Math.sin(phi)])
      f0s.push(f0)
      // 角速度の、1歩の周波数の成分（どの軸まわりに、1歩ごとに揺れているか）
      if (blk.every((s) => s.g.every(Number.isFinite))) {
        const cg = [0, 1, 2].map((j) => coef(tt, blk.map((s) => s.g[j]), f0))
        for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) G[p][q] += cg[p].re * cg[q].re + cg[p].im * cg[q].im
        gyroN++
      }
    }
  }
  if (ups.length < 2) return null
  const up = unit(ups.reduce((s, u) => [s[0] + u[0], s[1] + u[1], s[2] + u[2]] as V3, [0, 0, 0] as V3))
  const fsum = fwds.reduce((s, u) => [s[0] + u[0], s[1] + u[1], s[2] + u[2]] as V3, [0, 0, 0] as V3)
  const fwd = unit(perp(fsum, up))
  const left = cross(up, fwd)
  const angs = fwds.map((f) => angle(unit(perp(f, up)), fwd))
  let gyroLeft: number | null = null
  let gyroShare: [number, number, number] | null = null
  if (gyroN >= 2) {
    const ax = principal(G)
    gyroLeft = Math.acos(Math.min(1, Math.abs(dot(ax, left)))) * DEG
    const pw = (u: V3) => u[0] * (G[0][0] * u[0] + G[0][1] * u[1] + G[0][2] * u[2]) + u[1] * (G[1][0] * u[0] + G[1][1] * u[1] + G[1][2] * u[2]) + u[2] * (G[2][0] * u[0] + G[2][1] * u[1] + G[2][2] * u[2])
    const tot = pw(up) + pw(fwd) + pw(left)
    gyroShare = [pw(up) / tot, pw(fwd) / tot, pw(left) / tot]
  }
  return { up, fwd, left, f0: med(f0s), blocks: ups.length, spread: med(angs), agree: angs.filter((x) => x < 90).length / angs.length, gyroLeft, gyroShare }
}

// 重力の向き g（長さ1）の、前後の傾き（前に倒れる・うなずくが正）と左右の傾き（度）
const pitchOf = (g: V3, ax: Axis) => Math.atan2(-dot(g, ax.fwd), dot(g, ax.up)) * DEG
const rollOf = (g: V3, ax: Axis) => Math.atan2(-dot(g, ax.left), dot(g, ax.up)) * DEG

// 1秒ごとの重力の向き（その秒の加速度をそのまま足した向き）。min：その秒に要る件数
function perSecond(xs: { tt: number; a: V3 }[], min: number): Map<number, V3> {
  const acc = new Map<number, { s: V3; n: number }>()
  for (const x of xs) {
    const k = Math.floor(x.tt)
    const e = acc.get(k) ?? { s: [0, 0, 0] as V3, n: 0 }
    for (let j = 0; j < 3; j++) e.s[j] += x.a[j]
    e.n++
    acc.set(k, e)
  }
  const out = new Map<number, V3>()
  for (const [k, e] of acc) if (e.n >= min) out.set(k, unit(e.s))
  return out
}

// ---- 同じ決まりで比べる見分け（計画の 8.3）----

type Series = Map<number, number> // 秒 → 値（度）
const BASE: [number, number] = [-65, -5] // 基準：直前 60秒（直近 5秒を除く）の、走っている秒の真ん中
const HOLD = 3 // 続けて越えたら知らせ（秒）
const MERGE = 30 // これより近い知らせは1回

// 秒ごとの「3秒続けて越えられる幅」：直近 HOLD 秒の（値 − 基準）のいちばん小さい値。幅 M の知らせの条件は、これが M より大きいこと
// baseLen・hold は、決まりを少し変えても結果が同じかを見るときだけ変える（既定は計画の 60秒・3秒）
function margin(x: Series, running: (t: number) => boolean, t0: number, t1: number, baseLen = BASE[1] - BASE[0], hold = HOLD): Series {
  const over: (number | null)[] = []
  const out: Series = new Map()
  for (let t = Math.ceil(t0); t <= t1; t++) {
    const v = x.get(t)
    const base: number[] = []
    for (let s = t + BASE[1] - baseLen; s <= t + BASE[1]; s++) {
      const b = x.get(s)
      if (b !== undefined && running(s)) base.push(b)
    }
    over.push(v === undefined || !running(t) || base.length < Math.min(20, baseLen / 3) ? null : v - med(base))
    const last = over.slice(-hold)
    if (last.length === hold && last.every((q) => q !== null)) out.set(t, Math.min(...(last as number[])))
  }
  return out
}
const firedAt = (m: Series, M: number) => [...m].filter(([, v]) => v > M).map(([t]) => t)
// 知らせ（始まりの秒）：前の条件を満たした秒から MERGE 秒より離れたら新しい知らせ
const episodes = (ts: number[]) => ts.filter((t, i) => i === 0 || t - ts[i - 1] > MERGE)
const MS: number[] = []
for (let m = 2; m <= 30.001; m += 0.5) MS.push(Math.round(m * 10) / 10)
const SAME_PLACE = 15 // スマホをポーチに入れる向きが A7 と同じとみる、走っている間の重力の向きの開き（度）【仮】
// 決まり B（結果を見たあとに足した候補。同じ記録で選んでいる）：続けて越える秒を 5秒に延ばし、幅を 6° に下げる。ちらっと下を見る短い動きを落とすため
const RULE_B = { hold: 5, M: 6 }

const A7F = 'rfc-sensor-20261109-2046_sensor-log-1794224760667.json'
const it = itAll.skipIf(!existsSync(join(DIR, A7F)))

it('頭 − 腰で、上半身の崩れを1つの項目として見られるか', async () => {
  const md: string[] = []
  const p = (s = '') => md.push(s)
  const NAME: Record<Kind, string> = { hunch: '猫背', head: '頭を前に', open: '胸を開く', sit: '腰を落とす', bouncy: '弾む', over: '足を前に', lean: '体ごと前に', down: '下を向く', normal: 'ふつう', gap: '戻し', other: 'ほか' }
  const DRILLS: Kind[] = ['hunch', 'head', 'open', 'sit', 'bouncy', 'over']
  const POS: Kind[] = ['hunch', 'head']

  // ---- 記録 ----
  const a1 = existsSync(join(MAC_DIR, '20261102-163112', 'imu.csv')) ? loadMacRecord('A1', '11-02 16:31 Mac のテスト', '20261102-163112') : null
  const a2 = loadCameraRun('A2', '11-03 15:08 カメラ版', 'rfc-20261103-1508_log-1793686084534.json', (log, _n, end) => csvSections(log, end), 'advanced')
  const a3 = loadCameraRun('A3', '11-06 12:27 カメラ版', 'rfc-20261106-1227_log-1793935643489.json', (log, nodes, end, notes) => drillSections('drill-20261106-1228.json', log, nodes, end, notes).sections, 'advanced')
  const a4 = loadSensorRun('A4', '11-06 19:37 センサーラン', 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json', 'drill-20261106-1938.json')
  const a5 = loadSensorRun('A5', '11-07 17:58 センサーラン', 'rfc-sensor-20261107-1758_sensor-log-1794041927618.json', 'drill-20261107-1800.json')
  a5.validUntil = 540
  const a6 = loadSensorRun('A6', '11-07 18:07 センサーラン', 'rfc-sensor-20261107-1807_sensor-log-1794042438750.json', 'drill-20261107-1809.json', { offMs: a5.offMs })
  a6.validUntil = 396
  const a7 = loadSensorRun('A7', '11-09 20:46 腰スマホ＋センサー（腰の生の値あり。胸と左手首の付け違えを直した）', A7F, 'drill-20261109-2046.json', {
    swap: { 胸: '左手首', 左手首: '胸' },
    phone: 'rfc-phone-20261109-2046_phone-log-1794224760667.json',
  })
  const camOnly = (id: string, label: string, file: string, stop = false) => (existsSync(join(DIR, file)) ? loadCameraRun(id, label, file, () => [], 'advanced', stop) : null)
  const n1 = camOnly('N1', '11-04 20:05 カメラ版（ふつうの走り。物を拾った3回）', 'rfc-20261104-2005_log-1793790318421.json')
  const n1s = camOnly('N1s', '11-04（立ち止まった数秒も走っているとみる）', 'rfc-20261104-2005_log-1793790318421.json', true)
  const n2 = camOnly('N2', '11-05 19:07 カメラ版（ふつうの走り）', 'rfc-20261105-1907_log-1793873270939.json')
  const n3 = loadSensorRun('N3', '11-11 17:41 センサーラン（答えなし）', 'rfc-sensor-20261111-1741_sensor-log-1794386473159.json', null)
  // 11-14 18:53 のセンサーラン：頭のセンサーの値はないが、腰の生の値が記録に残っている。腰の軸の決め方と角速度の並びを、別の日の記録で確かめるのにだけ使う
  const W1F = 'rfc-sensor-20261114-1853_sensor-log-1794650017100.json'
  const w1 = existsSync(join(DIR, W1F)) ? loadSensorRun('W1', '11-14 18:53 センサーラン（頭の値なし。腰の生の値あり）', W1F, null) : null
  const labelled = [a1, a2, a3, a4, a5, a6, a7].filter((r): r is Run => !!r)
  const normals = [n1, n2, n3].filter((r): r is Run => !!r)
  const all = [...labelled, ...normals]

  // 軸を出す間：走っていて、崩しの区間（案内の始まり〜終わり + 5秒）でない間。答えつきの崩しの区間は使わない
  const axisSpans = (r: Run): [number, number][] => {
    const drill = (t: number) => r.sections.some((s) => DRILLS.includes(s.kind) && t >= s.announce && t <= s.end + 5)
    const out: [number, number][] = []
    let from: number | null = null
    for (let t = Math.ceil(r.t0); t <= r.t1 + 1; t++) {
      const on = t <= r.t1 && r.running(t) && !drill(t)
      if (on && from === null) from = t
      if (!on && from !== null) {
        if (t - from >= BLOCK) out.push([from, t])
        from = null
      }
    }
    return out
  }
  const head = new Map<string, Axis | null>()
  const chest = new Map<string, Axis | null>()
  for (const r of all) {
    head.set(r.id, r.nodes['頭']?.length ? sagittalAxis(r.nodes['頭'], axisSpans(r)) : null)
    // 胸は、外れ始める前まで（A5・A6）
    const lim = r.validUntil ?? Infinity
    const cx = r.nodes['胸']?.filter((s) => s.tt <= lim)
    chest.set(r.id, cx?.length ? sagittalAxis(cx, axisSpans(r).map(([a, b]) => [a, Math.min(b, lim)] as [number, number]).filter(([a, b]) => b - a >= BLOCK)) : null)
  }
  const waistRawSmp: Smp[] = a7.waistRaw.map((w) => ({ tt: w.t, a: w.a, g: w.w }))
  const waistMap = gyroMapping(waistRawSmp)
  const waistSmp = waistMap ? applyMap(waistRawSmp, waistMap) : waistRawSmp
  // 前の読み（2026-12-07 より前のアプリ）の並びの角速度：記録の gx・gy・gz が本当の y・z・x 軸まわりだった（axes.ts）。いまの値 (x, y, z) から作り直す
  const oldOrder = (xs: Smp[]): Smp[] => xs.map((s) => ({ tt: s.tt, a: s.a, g: [s.g[1], s.g[2], s.g[0]] as V3 }))
  const waistAxOld = sagittalAxis(oldOrder(waistRawSmp), axisSpans(a7)) // 前の読みの並びの角速度
  const waistAx = sagittalAxis(waistSmp, axisSpans(a7)) // いちばん合う並びを当てた角速度（いまの決まりで読めば、読んだままと同じはず）

  p('# 「頭 − 腰」で、上半身の崩れを1つの項目として見られるか（sim/no-chest-headwaist.sim.ts が書き出す。手で直さない）')
  p()
  p('計画と線は `sim/plan-no-chest.md` の 8.（結果を見る前に決めた。書く前に知っていた数は 8.0、結果を見たあとの直しは 8.7）。`src/` には何も入れていない（確かめだけ）。')
  p()
  p('**先に、限り：**')
  p('- 腰の前後の軸を、その記録の値だけで決められたのは、腰のスマホの生の値がある **A7（11-09）の1日だけ**：猫背 2区間・頭を前に 2区間・ふつう約23分。ほかの記録（A4・A5・A6・N3）には、A7 で決めた軸を「スマホの入れ方が毎回同じ」という仮定で当てはめた（計画になかった。参考）。当てはめても「頭を前に」は 2区間で、計画の数の床（猫背 6・頭を前に 4・3日・30分）に届かないので、**「見られる」とは言えない**')
  p('- 知らせの幅 M は、同じ記録で選んでいる（受かっても仮）。決まり B（5秒続けて）は、結果を見てから足した')
  p('- **60秒の猫背（11-03）・40秒の猫背（Mac のテスト）には腰のスマホがなく、頭 − 腰は確かめられない。** いちばん長い腰つきの猫背は約16秒')
  p('- 本人1人・トレッドミル・額のヘッドバンド・わざとの崩し。ここの見分けは「直前60秒のふつうからの変わり」で見る決まりで、アプリのいまの見方（立った姿勢からの線）とは別のもの。崩れたまま続く間・ゆっくり崩れるのは、この決まりでは見えない')
  p('- 腰のスマホは、お腹の前（へその下）のポーチの中。骨盤そのものの傾きではなく、お腹の面の傾きを測っている。「骨盤が後ろに傾くか」は、この付け方では言い切れない')
  p()

  // ---- 角速度の軸の並び ----
  p('## 角速度の軸の並びの確かめ（計画になかった確かめ。V3 が落ちたわけを調べて見つけた）')
  p()
  p('止まっている・ゆっくり動かしている間は、重力の向きの変わり方と角速度が dĝ/dt = −ω × ĝ で結ばれる。記録の角速度の3つの値の並びと符号 48 通りのうち、いちばん合うものを探した。')
  p()
  p('| 記録 | 機器 | 使った点 | 読んだままの並び（x, y, z）の合い方 | いちばん合う並び（本当の x, y, z ＝ 読んだ値の…） | その合い方 | 2番目に合う並びの合い方 |')
  p('|---|---|---|---|---|---|---|')
  const mapRow = (label: string, dev: string, m: GyroMap | null) => p(`| ${label} | ${dev} | ${m ? m.n : '—'} | ${m ? f1(m.identity, 2) : '—'} | ${m ? mapText(m) : '—'} | ${m ? f1(m.corr, 2) : '—'} | ${m ? f1(m.second, 2) : '—'} |`)
  mapRow('A7 の腰のスマホ', 'iPhone（Bluefy。ウェブの DeviceMotion）', waistMap)
  mapRow('A7 の頭のセンサー', '自作のセンサー（加速度と角速度が同じチップ）', gyroMapping(a7.nodes['頭']))
  const w1Smp: Smp[] = w1 ? w1.waistRaw.map((w) => ({ tt: w.t, a: w.a, g: w.w })) : []
  const w1Map = w1Smp.length ? gyroMapping(w1Smp) : null
  if (w1) mapRow('11-14 の腰のスマホ', 'iPhone（Bluefy。センサーランの記録の生の値）', w1Map)
  const hwFile = join(DIR, 'rfc-phone-20261019-1525_phone-log-1792391117821.json')
  let hwMap: GyroMap | null = null
  if (existsSync(hwFile)) {
    // いまの決まりにそろえて読む（axes.ts の currentPhoneLog。この記録は Android の Chrome の前の読みなので、角速度の並びを直す）
    const ph = currentPhoneLog((JSON.parse(readFileSync(hwFile, 'utf8')) as { log: { columns: string[]; rows: number[][]; device?: { userAgent?: string } } }).log)
    const ci = (n: string) => ph.columns.indexOf(n)
    const [it_, ix, iy, iz, jx, jy, jz] = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map(ci)
    const xs: Smp[] = ph.rows.filter((r) => [r[it_], r[ix], r[iy], r[iz], r[jx], r[jy], r[jz]].every(fin)).map((r) => ({ tt: r[it_], a: [r[ix], r[iy], r[iz]], g: [r[jx], r[jy], r[jz]] }))
    hwMap = gyroMapping(xs)
    mapRow('10-19 の腰のスマホ', 'Huawei（Android の Chrome）', hwMap)
  }
  p()
  // 腰のスマホの記録で、いまの決まりで読んだままの並びがいちばん合うか（符号も ＋）
  const phoneMaps: [string, GyroMap | null][] = [['A7', waistMap], ['11-14', w1 ? w1Map : null], ['10-19', hwMap]]
  const isIdentity = (m: GyroMap) => m.perm.join() === '0,1,2' && m.sign.every((x) => x > 0)
  const notId = phoneMaps.filter(([, m]) => m && !isIdentity(m)).map(([id, m]) => `${id} ${mapText(m!)}`)
  p('スマホの値は、Mac の道具と同じく `src/modes/phone/axes.ts`（`currentSensorWaist`・`currentPhoneLog`）で、いまの決まり（端末の x・y・z 軸まわり、加速度は W3C の向き）にそろえてから読んだ。' +
    'この確かめは、はじめ V3 が落ちたわけを調べて、前の読みのアプリ（2026-12-07 より前の `toMeasure`。gx＝beta・gy＝gamma・gz＝alpha と読んでいた）の記録の gx・gy・gz が本当の y・z・x 軸まわりだったのを見つけたもの（仕様・実装と記録での確かめは `sim/result-phone-axes.md`。アプリはそこで直した）。いまは、そろえた値の確かめとして残す。')
  p(notId.length ? `そろえたあとも、読んだままの並びがいちばん合わない腰のスマホの記録がある：${notId.join('・')}。` : 'そろえたあとは、腰のスマホのどの記録も、読んだままの並び (+x, +y, +z) がいちばん合う。')
  p('下の腰の V3 は、いちばん合う並びを当てた角速度で見る（いまの決まりで読めば、読んだままと同じ）。前の読みの並び（記録のまま）の値も並べる。')
  p()

  // ---- 前後の軸の確かめ ----
  p('## 前後の軸の確かめ（答えつきの崩しの区間は使っていない）')
  p()
  p('軸は、走っていて崩しの区間でない間の加速度から、20秒の窓ごとに決めて平均した。')
  p()
  p('| 記録 | 場所 | 窓の数 | 1歩の周波数 Hz | 窓ごとの向きのばらつき °（真ん中） | 平均と同じ側の窓 | 角速度の1歩ごとの揺れのいちばん強い軸と、左右の軸の間 ° | その揺れの強さの割合（上・前・左右の軸まわり） |')
  p('|---|---|---|---|---|---|---|---|')
  const axRow = (id: string, place: string, ax: Axis | null) =>
    p(`| ${id} | ${place} | ${ax ? ax.blocks : '—'} | ${ax ? f1(ax.f0, 2) : '—'} | ${ax ? f1(ax.spread) : '—'} | ${ax ? `${Math.round(ax.agree * 100)}%` : '—'} | ${ax && ax.gyroLeft !== null ? f1(ax.gyroLeft) : '—'} | ${ax?.gyroShare ? ax.gyroShare.map((x) => `${Math.round(x * 100)}%`).join('・') : '—'} |`)
  for (const r of all) axRow(r.id, '頭', head.get(r.id) ?? null)
  axRow('A7', '腰のスマホ（いちばん合う並びを当てた）', waistAx)
  axRow('A7', '腰のスマホ（前の読みの並び）', waistAxOld)
  // 11-14：A7 で見つけた並びを、そのまま当てる（この記録で選び直さない。いまの決まりで読めば (+x, +y, +z)）
  const w1Ax = w1 && waistMap ? sagittalAxis(applyMap(w1Smp, waistMap), axisSpans(w1)) : null
  const w1AxOld = w1 ? sagittalAxis(oldOrder(w1Smp), axisSpans(w1)) : null
  if (w1) {
    axRow('11-14', '腰のスマホ（A7 で見つけた並びを当てた）', w1Ax)
    axRow('11-14', '腰のスマホ（前の読みの並び）', w1AxOld)
  }
  for (const r of all) if (chest.get(r.id)) axRow(r.id, '胸（比べる相手）', chest.get(r.id) ?? null)
  p()

  // V1：頭の、2つの立ち方の b → a の向きと、走りの揺れから決めた「前に倒れる向き」
  p('V1（頭）：2つの立ち方の b → a の向き（止まった姿勢。a のほうが頭が前・下）と、走りの揺れから決めた「前に倒れる向き」の間の角度：')
  p()
  p('| 記録 | 頭の a と b の差 ° | 2つの向きの間 ° | 30° 以内 |')
  p('|---|---|---|---|')
  const v1: { id: string; deg: number; ang: number }[] = []
  for (const [r, file] of [[a3, 'rfc-20261106-1227_log-1793935643489.json'], [a4, 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json'], [a5, 'rfc-sensor-20261107-1758_sensor-log-1794041927618.json'], [a6, 'rfc-sensor-20261107-1807_sensor-log-1794042438750.json'], [n3, 'rfc-sensor-20261111-1741_sensor-log-1794386473159.json']] as [Run, string][]) {
    const pose = readLog(file).sensors?.head?.pose
    const ax = head.get(r.id)
    if (!pose?.a || !pose.b || !ax) continue
    const a = pose.a as V3
    const b = pose.b as V3
    // 前に倒れると、重力の向きは「前」の逆（−fwd）へ動く。b での接する面に映して比べる
    const dPose = unit(perp(a, b))
    const dDyn = unit(perp([-ax.fwd[0], -ax.fwd[1], -ax.fwd[2]], b))
    const ang = angle(dPose, dDyn)
    v1.push({ id: r.id, deg: pose.deg ?? NaN, ang })
    p(`| ${r.id} | ${f1(pose.deg)} | ${f1(ang)} | ${(pose.deg ?? 0) >= 8 ? (ang <= 30 ? '○' : '×') : '（差が 8° より小さい。参考）'} |`)
  }
  p()
  const v1use = v1.filter((x) => x.deg >= 8)
  const v1ok = v1use.length >= 3 && v1use.every((x) => x.ang <= 30)

  // V2：物を拾った3回（N1）で、頭の傾きが正に大きく出るか
  let v2ok: boolean | null = null
  if (n1s && head.get('N1')) {
    const ax = head.get('N1')!
    const on = await replay(n1s, true)
    const groups: number[] = []
    for (const t of on.bends) if (!groups.length || t - groups[groups.length - 1] > 15) groups.push(t)
    const g1 = perSecond(n1s.nodes['頭'], 10)
    const H = (t: number) => {
      const g = g1.get(t)
      return g ? pitchOf(g, ax) : NaN
    }
    p('V2（頭）：物を拾った3回（11-04。胸ありの流し直しで「体を曲げた」と見た時刻）の、頭の傾き（前の30秒の真ん中からの変わり。前に倒れるが正）：')
    p()
    p('| 曲げた t 秒 | 頭の傾きの変わり °（−2〜+6秒のいちばん大きい値） |')
    p('|---|---|')
    const peaks: number[] = []
    for (const t of groups) {
      const base = med(Array.from({ length: 30 }, (_, k) => H(Math.floor(t) - 35 + k)).filter(fin))
      const pk = quant(Array.from({ length: 9 }, (_, k) => H(Math.floor(t) - 2 + k)).filter(fin), 1) - base
      peaks.push(pk)
      p(`| ${f1(t, 0)} | ${f1(pk)} |`)
    }
    p()
    v2ok = peaks.length >= 3 && peaks.every((x) => x > 20)
  }

  // V3〜V5：腰（A7）
  let v3ok = false
  let fwdVsZ = NaN
  let estAng = NaN
  let standRun = NaN
  let headStandRun = NaN
  const g7w = perSecond(waistSmp, 20)
  const g7h = perSecond(a7.nodes['頭'], 10)
  if (waistAx) {
    v3ok = waistAx.gyroLeft !== null && waistAx.gyroLeft <= 30
    fwdVsZ = Math.acos(Math.min(1, Math.abs(waistAx.fwd[2]))) * DEG
    // 別の作りの計算（腰スマホのモードの estimate）で出した前の向きと比べる（6秒の窓の平均）
    const sum: V3 = [0, 0, 0]
    let n = 0
    let i0 = 0
    for (const [a, b] of axisSpans(a7))
      for (let t0 = a; t0 + 6 <= b; t0 += 6) {
        while (i0 < a7.waistRaw.length && a7.waistRaw[i0].t < t0) i0++
        const buf: PhoneMeasure[] = []
        for (let i = i0; i < a7.waistRaw.length && a7.waistRaw[i].t < t0 + 6; i++) {
          const w = a7.waistRaw[i]
          buf.push({ t: w.t, ax: w.a[0], ay: w.a[1], az: w.a[2] })
        }
        const e = estimate(buf)
        if (!e) continue
        for (let j = 0; j < 3; j++) sum[j] += e.forward[j]
        n++
      }
    if (n) estAng = angle(unit(perp(sum, waistAx.up)), waistAx.fwd)
    // V5：立つ（Mac の区間の「2つの立ち方」の終わりの10秒。スマホはもうポーチの中）→ 走り出し（最初のふつうの 10〜60秒）
    const stand = a7.sections.find((s) => s.name === '2つの立ち方')
    const first = a7.sections.find((s) => s.kind === 'normal')
    if (stand && first) {
      const mid = (g: Map<number, V3>, ax: Axis, t0: number, t1: number) => med(Array.from({ length: Math.round(t1 - t0) }, (_, k) => g.get(Math.floor(t0) + k)).filter((x): x is V3 => !!x).map((x) => pitchOf(x, ax)))
      standRun = mid(g7w, waistAx, first.start + 10, first.start + 60) - mid(g7w, waistAx, stand.end - 12, stand.end - 2)
      const hx = head.get('A7')
      if (hx) headStandRun = mid(g7h, hx, first.start + 10, first.start + 60) - mid(g7h, hx, stand.end - 12, stand.end - 2)
    }
  }
  const v3 = (v: V3) => `(${v.map((x) => f1(x, 2)).join(', ')})`
  p(`腰のスマホ（A7）。決まった軸（スマホの座標 x・y・z）：上 ${waistAx ? v3(waistAx.up) : '—'}、前 ${waistAx ? v3(waistAx.fwd) : '—'}、左 ${waistAx ? v3(waistAx.left) : '—'}。`)
  p()
  p('| 確かめ | 値 | 見方 |')
  p('|---|---|---|')
  p(`| V3 角速度（別のセンサー）の、1歩ごとの揺れのいちばん強い軸と、加速度から決めた左右の軸の間 | ${waistAx?.gyroLeft !== null && waistAx ? f1(waistAx.gyroLeft) : '—'}°（前の読みの並びだと ${waistAxOld?.gyroLeft !== null && waistAxOld ? f1(waistAxOld.gyroLeft) : '—'}°） | 30° 以内なら、前後の軸は合っている：${v3ok ? '○' : '×'} |`)
  p(`| V4 前後の軸と、スマホの画面に直角な軸の間 | ${f1(fwdVsZ)}° | 小さければ、スマホはお腹に平らに当たっている（数だけ） |`)
  p(`| （作りの確かめ）腰スマホのモードの計算（\`signal.ts\` の \`estimate\`。6秒の窓。角速度は渡さない）で出した前の向きとの間 | ${f1(estAng)}° | 同じ考えの別の作り。0 に近ければ、この道具の計算は合っている（前と後ろが逆なら 180°） |`)
  p(`| V5 立つ → 走り出しの、腰の傾きの変わり | ${f1(standRun)}° | 正なら前（骨盤の前傾が増える向き）。公開データ（Riglet）では +4.1°（人の 3/4 が +1.4° 以上）。数だけ |`)
  p(`| （参考）立つ → 走り出しの、頭の傾きの変わり | ${f1(headStandRun)}° | 立っている間に頭をどこへ向けていたかで変わる。数だけ |`)
  p()
  p(`確かめの結果：頭は V1 ${v1ok ? '○' : '×'}（差が 8° 以上の ${v1use.length} 本）・V2 ${v2ok === null ? '—' : v2ok ? '○' : '×'}。腰は V3 ${v3ok ? '○' : '×'}（いまの決まりで読んだ角速度）。`)
  p('腰の「前と後ろ」（符号）を、この記録（A7）の中で確かめた材料は V5 の向きだけ（弱い）。あとから足した確かめ（下の「A7 で決めた腰の軸を…当てはめる」）：立つ → 走り出しはほかの4本でも前、体ごと曲げた4回（A5・A6）でも前。仮想実験では、骨盤に付けた仮想のスマホで取り違え 0/728（`sim/result-phone.md`）。')
  if (waistAx) p(`決まった軸からは、スマホは横向きで、スマホの上の端（y 軸の正の側）が体の${waistAx.left[1] > 0 ? '左' : '右'}を向いていることになる（左 ＝ 上 × 前 は、加速度の符号がそろって逆でも変わらない）。` +
    `画面から外の向き（z 軸の正の側）は、いまの決まり（\`axes.ts\`。この記録は iOS のウェブとみて加速度に −1 をかけた）で読むと体の${waistAx.fwd[2] > 0 ? '前' : '後ろ'}寄りで、お腹の前のポーチなら画面は体の${waistAx.fwd[2] > 0 ? '外' : '側'}を向いていたことになる。` +
    'ただし、この向きは、印のない前のセンサーランの記録を iOS のウェブとみる直し（`axes.ts` の legacySensorPath。推測）と、iOS のウェブの加速度の符号の直し（`sim/result-phone-axes.md` の ⑤ で足首と突き合わせた）に頼っていて、この記録の中では確かめていない（符号が逆なら、前と後ろ・画面の向きがそろって逆になる）。' +
    '本人に「ポーチの中で、スマホの上の端は体の左か右か」を聞けば、前と後ろをもう1つ別の材料で確かめられる（まだ聞いていない）。')
  p()
  // 別の日（11-14）の記録で、腰の軸の決め方と「入れ方が毎回同じ」を確かめる（計画になかった）
  let w1FwdAng: number | null = null
  if (w1 && w1Ax && waistAx) {
    const upAng = angle(w1Ax.up, waistAx.up)
    const fwdAng = angle(unit(perp(waistAx.fwd, w1Ax.up)), w1Ax.fwd)
    w1FwdAng = fwdAng
    p(`別の日の記録での確かめ（11-14 18:53 のセンサーラン。頭のセンサーの値はなく、腰の生の値だけ。A7 とは別の日・別のモード）：この記録だけで決めた腰の軸は、上 ${v3(w1Ax.up)}・前 ${v3(w1Ax.fwd)}（窓 ${w1Ax.blocks}、同じ側 ${Math.round(w1Ax.agree * 100)}%）。`)
    p(`A7 の軸との開きは、上 ${f1(upAng)}°・前 ${f1(fwdAng)}°（前と後ろが逆なら 180°）。角速度の揺れの軸と左右の軸の間は ${w1Ax.gyroLeft !== null ? f1(w1Ax.gyroLeft) : '—'}°（A7 で見つけた並びを当てた。前の読みの並びでは ${w1AxOld && w1AxOld.gyroLeft !== null ? f1(w1AxOld.gyroLeft) : '—'}°）。この記録で並びを探し直しても ${w1Map ? mapText(w1Map) : '—'}（上の表）。`)
    p()
  }

  // ---- 1秒ごとの値（A7）----
  const series = (g: Map<number, V3>, ax: Axis, f: (g: V3, ax: Axis) => number): Series => new Map([...g].map(([t, v]) => [t, f(v, ax)]))
  const hAx = head.get('A7')
  const cAx = chest.get('A7')
  if (!hAx || !waistAx) throw new Error('A7 の軸が決まらない')
  const H7 = series(g7h, hAx, pitchOf)
  const W7 = series(g7w, waistAx, pitchOf)
  const Hr7 = series(g7h, hAx, rollOf)
  const Wr7 = series(g7w, waistAx, rollOf)
  const R7: Series = new Map()
  const U7: Series = new Map() // 符号を使わない見方：相対の傾き（前後・左右）の、ふつうに走っている間の真ん中からの離れの大きさ
  for (const [t, h] of H7) {
    const w = W7.get(t)
    if (w !== undefined) R7.set(t, h - w)
  }
  const spans7 = normalSpans(a7)
  const inSpans = (spans: [number, number][]) => (t: number) => spans.some(([a, b]) => t >= a && t <= b)
  const inNormal7 = inSpans(spans7)
  {
    const rp = med([...R7].filter(([t]) => inNormal7(t)).map(([, v]) => v))
    const rr = med([...Hr7].filter(([t]) => inNormal7(t) && Wr7.has(t)).map(([t, v]) => v - Wr7.get(t)!))
    for (const [t, r] of R7) {
      const hr = Hr7.get(t)
      const wr = Wr7.get(t)
      if (hr !== undefined && wr !== undefined) U7.set(t, Math.hypot(r - rp, hr - wr - rr))
    }
  }
  const C7: Series = cAx ? series(perSecond(a7.nodes['胸'], 10), cAx, pitchOf) : new Map()

  // 区間の値（真ん中の差）
  const midOf = (x: Series, a: number, b: number) => med([...x].filter(([t]) => t >= a && t < b).map(([, v]) => v))
  const delta = (x: Series, w: Win) => midOf(x, w.seg[0], w.seg[1]) - midOf(x, w.ref[0], w.ref[1])
  const drills7 = a7.sections.filter((s) => DRILLS.includes(s.kind))
  const nulls7 = nullWins(a7)
  const SIG: [string, Series][] = [['頭の傾き', H7], ['腰の傾き', W7], ['頭 − 腰', R7], ['（符号なし）相対の傾きの大きさ', U7], ['（比べる相手）胸の傾き', C7]]
  const nullD = new Map(SIG.map(([n, x]) => [n, nulls7.map((w) => delta(x, w)).filter(fin)]))
  const top95 = new Map(SIG.map(([n]) => [n, quant(nullD.get(n)!, 0.95)]))
  const low05 = new Map(SIG.map(([n]) => [n, quant(nullD.get(n)!, 0.05)]))

  p('## A7（11-09）：区間の値（区間の真ん中 − 直前のふつうの真ん中。度。前に倒れる・うなずくが正）')
  p()
  p(`ふつうの揺れ（A7 のふつうの区間に5秒おきに置いた作りものの区間 ${nulls7.length}）：`)
  p()
  p('| 値 | 下から5% | 真ん中 | 上から5%（ふつうの揺れの上の端） |')
  p('|---|---|---|---|')
  for (const [n] of SIG) p(`| ${n} | ${f1(low05.get(n))} | ${f1(med(nullD.get(n)!))} | ${f1(top95.get(n))} |`)
  p()
  p(`| 区間 | ${SIG.map(([n]) => n).join(' | ')} |`)
  p(`|---|${SIG.map(() => '---').join('|')}|`)
  const count: Partial<Record<Kind, number>> = {}
  const dRows: { s: Section; n: number; v: Map<string, number> }[] = []
  for (const s of drills7) {
    const n = (count[s.kind] = (count[s.kind] ?? 0) + 1)
    const v = new Map(SIG.map(([nm, x]) => [nm, delta(x, winOf(s))]))
    dRows.push({ s, n, v })
    p(`| ${NAME[s.kind]} ${n} | ${SIG.map(([nm]) => `${f1(v.get(nm))}${fin(v.get(nm)!) && v.get(nm)! > top95.get(nm)! ? ' ★' : ''}`).join(' | ')} |`)
  }
  p()
  p('★＝ふつうの揺れの上の端（上から5%）を越えた。どの列も、1秒ごとの値の真ん中どうしの差なので、「頭 − 腰」の列は「頭」の列 −「腰」の列とぴったりは合わない（1° ほどずれる）。')
  p()
  p('崩し（猫背 2 ＋ 頭を前に 2）と、ふつうの作りものの区間の分かれ方（AUC。1 に近いほど分かれる）：')
  p()
  p('| 値 | 猫背 ＋ 頭を前に（4区間）| 猫背だけ（2区間）|')
  p('|---|---|---|')
  const aucOf = (n: string, kinds: Kind[]) => auc(dRows.filter((r) => kinds.includes(r.s.kind)).map((r) => r.v.get(n)!), nullD.get(n)!)
  for (const [n] of SIG) p(`| ${n} | ${f1(aucOf(n, POS), 3)} | ${f1(aucOf(n, ['hunch']), 3)} |`)
  p()

  // ---- 見分け（A7：頭・頭 − 腰・胸）----
  const run7 = (t: number) => a7.running(t)
  const appAll = new Map<string, { on: Replayed; off: Replayed }>()
  for (const r of all) appAll.set(r.id, { on: await replay(r, true), off: await replay(r, false) })
  const appEp = (e: Replayed, ok: (t: number) => boolean) => episodes([...e.chest, ...e.head].sort((a, b) => a - b)).filter(ok).length
  const min7 = spans7.reduce((s, [a, b]) => s + (b - a), 0) / 60
  const fcur7 = (appEp(appAll.get('A7')!.on, inNormal7) / min7) * 10
  const limit7 = fcur7 + 1.0
  type Sweep = { M: number; fa: number; det: Partial<Record<Kind, number>>; total: Partial<Record<Kind, number>>; other: string[] }
  const sweep7 = (x: Series): { m: Series; sw: Sweep[] } => {
    const m = margin(x, run7, a7.t0, a7.t1)
    const sw = MS.map((M) => {
      const ts = firedAt(m, M)
      const fa = (episodes(ts).filter(inNormal7).length / min7) * 10
      const det: Partial<Record<Kind, number>> = {}
      const total: Partial<Record<Kind, number>> = {}
      const other: string[] = []
      const cnt: Partial<Record<Kind, number>> = {}
      for (const s of drills7) {
        const n = (cnt[s.kind] = (cnt[s.kind] ?? 0) + 1)
        total[s.kind] = (total[s.kind] ?? 0) + 1
        if (ts.some((t) => t >= s.start && t <= s.end + 3)) {
          det[s.kind] = (det[s.kind] ?? 0) + 1
          if (!POS.includes(s.kind)) other.push(`${NAME[s.kind]} ${n}`)
        }
      }
      return { M, fa, det, total, other }
    })
    return { m, sw }
  }
  const SW: [string, { m: Series; sw: Sweep[] }][] = [['頭の傾き', sweep7(H7)], ['頭 − 腰', sweep7(R7)], ['（符号なし）相対の傾きの大きさ', sweep7(U7)], ['（比べる相手）胸の傾き', sweep7(C7)]]
  const posOf = (s: Sweep) => (s.det.hunch ?? 0) + (s.det.head ?? 0)
  // 外れた知らせの線を満たす M のうち、いちばんよく見つけるもの（同じなら、外れが少ない・幅が小さい）
  const bestOf = (xs: Sweep[], limit: number) => xs.filter((s) => s.fa <= limit + 1e-9).sort((a, b) => posOf(b) - posOf(a) || a.fa - b.fa || a.M - b.M)[0]
  p('## A7：同じ決まりで比べる見分け（基準＝直前60秒の真ん中、幅 M を3秒続けて越えたら知らせ、30秒より近い知らせは1回）')
  p()
  p(`ふつうの区間 ${f1(min7)}分。いまの形（胸＋頭。アプリの道の流し直し）の、ふつうの区間の知らせは 10分あたり ${f1(fcur7, 2)} 回（この走りは腰スマホのモードで走っていて2つの立ち方がなく、基準は立った姿勢1つだけ。それも下を向いた頭を覚えていた。流し直しのアプリは何も知らせていない）。外れた知らせの線は、それ + 1.0 ＝ **10分あたり ${f1(limit7, 2)} 回まで**。`)
  p()
  p('| 幅 M ° | 頭の傾き：外れ /10分・猫背・頭を前に | 頭 − 腰：外れ /10分・猫背・頭を前に・ほかの崩しで出た | （比べる相手）胸：外れ /10分・猫背・頭を前に |')
  p('|---|---|---|---|')
  const cell = (s: Sweep, withOther = false) => `${f1(s.fa, 2)}・${s.det.hunch ?? 0}/${s.total.hunch ?? 0}・${s.det.head ?? 0}/${s.total.head ?? 0}${withOther ? `・${s.other.join('、') || 'なし'}` : ''}`
  for (const M of [3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 25]) {
    const at = (xs: Sweep[]) => xs.find((s) => s.M === M)!
    p(`| ${M} | ${cell(at(SW[0][1].sw))} | ${cell(at(SW[1][1].sw), true)} | ${cell(at(SW[3][1].sw))} |`)
  }
  p()
  p('外れた知らせの線を満たす幅のうち、いちばんよく見つける幅（同じ記録で選んでいる）：')
  p()
  p('| 値 | 選んだ幅 M ° | 外れ /10分 | 猫背 | 頭を前に | 合わせて | ほかの崩しで出た | 線を満たす幅のうち、4区間とも見つける M |')
  p('|---|---|---|---|---|---|---|---|')
  const best7 = new Map<string, Sweep | undefined>()
  for (const [n, x] of SW) {
    const b = bestOf(x.sw, limit7)
    best7.set(n, b)
    const all4 = x.sw.filter((s) => s.fa <= limit7 + 1e-9 && posOf(s) === 4).map((s) => s.M)
    p(`| ${n} | ${b ? b.M : '—'} | ${b ? f1(b.fa, 2) : '—'} | ${b ? pc(b.det.hunch ?? 0, b.total.hunch ?? 0) : '—'} | ${b ? pc(b.det.head ?? 0, b.total.head ?? 0) : '—'} | ${b ? pc(posOf(b), 4) : '—'} | ${b ? b.other.join('、') || 'なし' : '—'} | ${all4.length ? `${Math.min(...all4)}〜${Math.max(...all4)}` : 'なし'} |`)
  }
  p()
  p('区間ごとの、3秒続けて越えられた幅のいちばん大きい値（これより小さい M なら、その区間で知らせが出る。度）：')
  p()
  p('| 区間 | 頭の傾き | 頭 − 腰 | （比べる相手）胸の傾き |')
  p('|---|---|---|---|')
  const peakIn = (m: Series, s: Section) => quant([...m].filter(([t]) => t >= s.start && t <= s.end + 3).map(([, v]) => v), 1)
  {
    const cnt: Partial<Record<Kind, number>> = {}
    for (const s of drills7) {
      const n = (cnt[s.kind] = (cnt[s.kind] ?? 0) + 1)
      p(`| ${NAME[s.kind]} ${n} | ${f1(peakIn(SW[0][1].m, s))} | ${f1(peakIn(SW[1][1].m, s))} | ${f1(peakIn(SW[3][1].m, s))} |`)
    }
  }
  p()

  // ---- 別の材料での確かめ：アプリが走りながら出した、1秒ごとの頭の値（記録の sec の head）----
  // この道具の軸（走りの揺れ）も、時計の合わせ直しも使わない値。アプリの LeanDetector が、立った姿勢からの傾き（度）として出したもの。
  // A7 の立った姿勢は、下を向いた頭を覚えていた（走っている間の値が約40°で、頭を下げるほど小さくなる）ので、符号を返して比べる。
  // 符号を返してよいかは、崩しの区間を使わずに、ふつうの区間のこの道具の頭の傾きとの相関で見る（負なら返す）
  {
    const rows = secRows(readLog(A7F).sensors, ['t', 'head']).filter((r): r is number[] => r.every((v) => v !== null && fin(v)))
    const raw: Series = new Map(rows.map((r) => [Math.floor(r[0]), r[1]]))
    const pairs = [...raw].filter(([t]) => inNormal7(t) && H7.has(t)).map(([t, v]) => [v, H7.get(t)!])
    const mx = pairs.reduce((q, x) => q + x[0], 0) / pairs.length
    const my = pairs.reduce((q, x) => q + x[1], 0) / pairs.length
    const corr = pairs.reduce((q, x) => q + (x[0] - mx) * (x[1] - my), 0) / Math.sqrt(pairs.reduce((q, x) => q + (x[0] - mx) ** 2, 0) * pairs.reduce((q, x) => q + (x[1] - my) ** 2, 0))
    const sign = corr < 0 ? -1 : 1
    const X: Series = new Map([...raw].map(([t, v]) => [t, sign * v]))
    const mX = margin(X, run7, a7.t0, a7.t1)
    p('## A7：別の材料での確かめ（アプリが走りながら出した、1秒ごとの頭の値）')
    p()
    p(`記録の1秒ごとのまとめ（\`sec\` の \`head\`）は、アプリが立った姿勢からの傾きとして出した値で、この道具の軸（走りの揺れ）も時計の合わせ直しも使っていない。走っている間の真ん中は ${f1(med([...raw].filter(([t]) => inNormal7(t)).map(([, v]) => v)))}°（立った姿勢の基準から大きく離れている）。`)
    p(`ふつうの区間の ${pairs.length} 秒で、この道具の頭の傾きとの相関は ${f1(corr, 2)}${sign < 0 ? '（負。基準が下を向いた頭なので、頭を下げるほど値が小さくなる。符号を返して比べる）' : ''}。同じ決まり（直前60秒の真ん中から、3秒続けて越えられた幅のいちばん大きい値。度）：`)
    p()
    p('| 区間 | この道具の頭の傾き | アプリが出した頭の値 |')
    p('|---|---|---|')
    const cnt: Partial<Record<Kind, number>> = {}
    for (const q of drills7) {
      const n = (cnt[q.kind] = (cnt[q.kind] ?? 0) + 1)
      p(`| ${NAME[q.kind]} ${n} | ${f1(peakIn(SW[0][1].m, q))} | ${f1(peakIn(mX, q))} |`)
    }
    p()
    const ep = (m: Series, M: number) => episodes(firedAt(m, M)).filter(inNormal7).length
    p(`ふつうの区間（${f1(min7)}分）の知らせの数：幅 6° で この道具 ${ep(SW[0][1].m, 6)}・アプリの値 ${ep(mX, 6)}、幅 8° で ${ep(SW[0][1].m, 8)}・${ep(mX, 8)}、幅 10° で ${ep(SW[0][1].m, 10)}・${ep(mX, 10)}。`)
    p()
  }

  // ---- 16秒の中の移り変わり ----
  p('## A7：区間の中の移り変わり（直前のふつうの真ん中からの変わり。度。4秒ごと）')
  p()
  p('| 区間 | 値 | 0〜4秒 | 4〜8 | 8〜12 | 12〜16 | 終わって 0〜4 |')
  p('|---|---|---|---|---|---|---|')
  for (const r of dRows.filter((x) => POS.includes(x.s.kind) || x.s.kind === 'sit')) {
    const w = winOf(r.s)
    for (const [n, x] of SIG.slice(0, 3)) {
      const base = midOf(x, w.ref[0], w.ref[1])
      const cells = [0, 4, 8, 12, 16].map((k) => f1(midOf(x, r.s.start + k, r.s.start + k + 4) - base))
      p(`| ${NAME[r.s.kind]} ${r.n} | ${n} | ${cells.join(' | ')} |`)
    }
  }
  p()

  // ---- 腰の生の値がない記録：はさむ ----
  p('## 腰の生の値がない記録（A4・A5・A6・N3）：頭 − 腰の変わりの大きさを、上と下からはさむ')
  p()
  p('腰の前後の軸が決まらないので、向きによらない大きさだけ。頭の向きの変わりを h、腰の向きの変わりを w（度）とすると、頭 − 腰の変わりの大きさは |h − w| 以上・h + w 以下。')
  p()
  const tier2 = [a4, a5, a6, n3]
  const ctxs = new Map(tier2.map((r) => [r.id, ctxOf(r, undefined)]))
  const nb: { h: number; lo: number; hi: number }[] = []
  for (const r of tier2)
    for (const w of nullWins(r)) {
      const v = valsOf(r, w, ctxs.get(r.id)!)
      if (fin(v.head) && fin(v.waist)) nb.push({ h: v.head, lo: Math.abs(v.head - v.waist), hi: v.head + v.waist })
    }
  const t95 = { h: quant(nb.map((x) => x.h), 0.95), lo: quant(nb.map((x) => x.lo), 0.95), hi: quant(nb.map((x) => x.hi), 0.95) }
  p(`ふつうの揺れの上の端（作りものの区間 ${nb.length}。A4・A6・N3 のふつうの区間）：頭だけ ${f1(t95.h)}°、下の端 |h − w| ${f1(t95.lo)}°、上の端 h + w ${f1(t95.hi)}°。`)
  p()
  p('| 記録 | 区間 | 頭 h ° | 腰 w ° | 下の端 \\|h − w\\| ° | 上の端 h + w ° |')
  p('|---|---|---|---|---|---|')
  const t2rows: { kind: Kind; h: number; w: number; lo: number; hi: number }[] = []
  for (const r of tier2) {
    const cnt: Partial<Record<Kind, number>> = {}
    for (const s of r.sections) {
      if (!DRILLS.includes(s.kind)) continue
      const n = (cnt[s.kind] = (cnt[s.kind] ?? 0) + 1)
      const v = valsOf(r, winOf(s), ctxs.get(r.id)!)
      if (!fin(v.head) || !fin(v.waist)) continue
      const row = { kind: s.kind, h: v.head, w: v.waist, lo: Math.abs(v.head - v.waist), hi: v.head + v.waist }
      t2rows.push(row)
      const st = (x: number, t: number) => `${f1(x)}${x > t ? ' ★' : ''}`
      p(`| ${r.id} | ${NAME[s.kind]} ${n} | ${st(row.h, t95.h)} | ${f1(v.waist)} | ${st(row.lo, t95.lo)} | ${st(row.hi, t95.hi)} |`)
    }
  }
  p()
  const hun2 = t2rows.filter((x) => x.kind === 'hunch')
  const a2c = (k: 'h' | 'lo' | 'hi') => auc(hun2.map((x) => x[k]), nb.map((x) => x[k]))
  p(`猫背 ${hun2.length} 区間とふつうの分かれ方（AUC）：頭だけ ${f1(a2c('h'), 3)}、下の端 ${f1(a2c('lo'), 3)}、上の端 ${f1(a2c('hi'), 3)}。ふつうの揺れの上の端を越えた猫背の区間：頭だけ ${hun2.filter((x) => x.h > t95.h).length}/${hun2.length}、下の端 ${hun2.filter((x) => x.lo > t95.lo).length}/${hun2.length}、上の端 ${hun2.filter((x) => x.hi > t95.hi).length}/${hun2.length}。`)
  p()

  // ---- 頭だけ（と胸）の同じ決まりの見分けを、腰のない記録にも広げる（あとから足した）----
  p('## 頭だけの同じ決まりの見分けを、頭のセンサーがある記録ぜんぶに広げる（あとから足した。線は 8.4 と同じ）')
  p()
  p('頭 − 腰は A7 でしか出せないが、頭だけ（と、比べる相手の胸）は、腰のスマホがない記録でも同じ決まり（直前60秒の真ん中から、幅 M を3秒続けて越えたら知らせ）で見られる。本人の言う「どっちかというのは見える」が、頭だけでどこまで言えるか。')
  p()
  type RunSig = { r: Run; mH: Series | null; mC: Series | null; spans: [number, number][]; min: number }
  const sig: RunSig[] = []
  for (const r of all) {
    const hx = head.get(r.id)
    const cx = chest.get(r.id)
    const per = r.dup['頭'] === 4 ? 10 : 40
    const lim = r.validUntil ?? Infinity
    const mH = hx ? margin(series(perSecond(r.nodes['頭'], per), hx, pitchOf), (t) => r.running(t), r.t0, r.t1) : null
    const mC = cx ? margin(series(perSecond(r.nodes['胸'].filter((s) => s.tt <= lim), r.dup['胸'] === 4 ? 10 : 40), cx, pitchOf), (t) => r.running(t), r.t0, Math.min(r.t1, lim)) : null
    // ふつうの区間のうち、頭の値がある間
    const headEnd = r.nodes['頭']?.length ? r.nodes['頭'][r.nodes['頭'].length - 1].tt : r.t0
    const spans = normalSpans(r).map(([a, b]) => [a, Math.min(b, headEnd)] as [number, number]).filter(([a, b]) => b > a)
    sig.push({ r, mH, mC, spans, min: spans.reduce((s, [a, b]) => s + (b - a), 0) / 60 })
  }
  const totMin = sig.reduce((s, x) => s + x.min, 0)
  const fcurAll = (sig.reduce((s, x) => s + appEp(appAll.get(x.r.id)!.on, inSpans(x.spans)), 0) / totMin) * 10
  const limitAll = fcurAll + 1.0
  type Seg = { r: Run; s: Section; n: number; pH: number; pC: number }
  const segs: Seg[] = []
  for (const x of sig) {
    const cnt: Partial<Record<Kind, number>> = {}
    for (const s of x.r.sections) {
      if (!DRILLS.includes(s.kind)) continue
      const n = (cnt[s.kind] = (cnt[s.kind] ?? 0) + 1)
      segs.push({ r: x.r, s, n, pH: x.mH ? peakIn(x.mH, s) : NaN, pC: x.mC ? peakIn(x.mC, s) : NaN })
    }
  }
  const faAll = (key: 'mH' | 'mC', M: number) => (sig.reduce((s, x) => s + (x[key] ? episodes(firedAt(x[key]!, M)).filter(inSpans(x.spans)).length : 0), 0) / totMin) * 10
  const detAll = (key: 'pH' | 'pC', M: number, kind: Kind) => segs.filter((q) => q.s.kind === kind && fin(q[key]) && q[key] > M).length
  const nOf = (key: 'pH' | 'pC', kind: Kind) => segs.filter((q) => q.s.kind === kind && fin(q[key])).length
  p(`ふつうの区間 ${f1(totMin)}分（${sig.filter((x) => x.min > 0).map((x) => x.r.id).join('・')}）。いまの形（胸＋頭。アプリの道の流し直し）の知らせは、30秒でまとめて 10分あたり ${f1(fcurAll, 2)} 回。外れた知らせの線は **${f1(limitAll, 2)} 回まで**。`)
  p()
  p('| 幅 M ° | 頭だけ：外れ /10分 | 猫背 | 頭を前に | 胸を開く | 腰を落とす・弾む・足を前に | （比べる相手）胸：外れ /10分 | 猫背 | 頭を前に |')
  p('|---|---|---|---|---|---|---|---|---|')
  const others: Kind[] = ['sit', 'bouncy', 'over']
  for (const M of [3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20]) {
    p(`| ${M} | ${f1(faAll('mH', M), 2)} | ${detAll('pH', M, 'hunch')}/${nOf('pH', 'hunch')} | ${detAll('pH', M, 'head')}/${nOf('pH', 'head')} | ${detAll('pH', M, 'open')}/${nOf('pH', 'open')} | ${others.reduce((s, k) => s + detAll('pH', M, k), 0)}/${others.reduce((s, k) => s + nOf('pH', k), 0)} | ${f1(faAll('mC', M), 2)} | ${detAll('pC', M, 'hunch')}/${nOf('pC', 'hunch')} | ${detAll('pC', M, 'head')}/${nOf('pC', 'head')} |`)
  }
  p()
  const pick = (mk: 'mH' | 'mC', pk: 'pH' | 'pC') => MS.filter((M) => faAll(mk, M) <= limitAll + 1e-9).map((M) => ({ M, fa: faAll(mk, M), hunch: detAll(pk, M, 'hunch'), head: detAll(pk, M, 'head') })).sort((a, b) => b.hunch + b.head - (a.hunch + a.head) || a.fa - b.fa || a.M - b.M)[0]
  const bH = pick('mH', 'pH')
  const bC = pick('mC', 'pC')
  p(`外れた知らせの線を満たす幅のうち、いちばんよく見つける幅（同じ記録で選んでいる）：頭だけ M ${bH?.M ?? '—'}°（外れ ${bH ? f1(bH.fa, 2) : '—'}/10分、猫背 ${bH ? pc(bH.hunch, nOf('pH', 'hunch')) : '—'}・頭を前に ${bH ? pc(bH.head, nOf('pH', 'head')) : '—'}）。胸 M ${bC?.M ?? '—'}°（外れ ${bC ? f1(bC.fa, 2) : '—'}/10分、猫背 ${bC ? pc(bC.hunch, nOf('pC', 'hunch')) : '—'}・頭を前に ${bC ? pc(bC.head, nOf('pC', 'head')) : '—'}）。`)
  p()
  p('区間ごとの、3秒続けて越えられた幅のいちばん大きい値（度。これより小さい M なら、その区間で知らせが出る）と、アプリの道そのままの流し直しの知らせ（1回目の結果）：')
  p()
  p('| 記録 | 区間 | 長さ 秒 | 頭だけ（同じ決まり） | （比べる相手）胸（同じ決まり） | アプリ：いまの形（胸 / 頭の知らせ） | アプリ：頭だけ（頭の知らせ） |')
  p('|---|---|---|---|---|---|---|')
  const cuesIn = (ts: number[], s: Section) => ts.filter((t) => t >= s.start && t <= s.end + 3).length
  for (const q of segs) {
    const e = appAll.get(q.r.id)!
    const mark = (v: number, M: number | undefined) => (fin(v) ? `${f1(v)}${M !== undefined && v > M ? ' ○' : ''}` : '—')
    p(`| ${q.r.id} | ${NAME[q.s.kind]} ${q.n} | ${f1(q.s.end - q.s.start, 0)} | ${mark(q.pH, bH?.M)} | ${mark(q.pC, bC?.M)} | ${cuesIn(e.on.chest, q.s)} / ${cuesIn(e.on.head, q.s)} | ${cuesIn(e.off.head, q.s)} |`)
  }
  p()
  p(`○＝選んだ幅（頭だけ ${bH?.M ?? '—'}°・胸 ${bC?.M ?? '—'}°）で知らせが出る。`)
  p()
  // 腰のスマホつきの 8 区間だけ
  const withWaist = segs.filter((q) => POS.includes(q.s.kind) && ['A4', 'A5', 'A6', 'A7'].includes(q.r.id))
  const appOn = withWaist.filter((q) => cuesIn(appAll.get(q.r.id)!.on.chest, q.s) + cuesIn(appAll.get(q.r.id)!.on.head, q.s) > 0).length
  const appOff = withWaist.filter((q) => cuesIn(appAll.get(q.r.id)!.off.head, q.s) > 0).length
  const sameH = withWaist.filter((q) => bH && q.pH > bH.M).length
  p(`腰のスマホつきの ${withWaist.length} 区間（猫背 6・頭を前に 2）だけで数えると：アプリのいまの形 ${appOn}、アプリの頭だけ ${appOff}、同じ決まりの頭だけ（M ${bH?.M ?? '—'}°）${sameH}。頭 − 腰は A7 の 4区間でしか出せず、そこでは頭だけと同じ（上の A7 の表）。`)
  p()
  // 外れた知らせの数をそろえて比べる（幅を広げれば外れは減り、見つける数も減る。同じ外れの数のところで比べないと、良し悪しは言えない）
  {
    const appDet = (which: 'on' | 'off', kind: Kind) => segs.filter((q) => q.s.kind === kind && fin(q.pH)).filter((q) => {
      const e = appAll.get(q.r.id)![which]
      return cuesIn(e.chest, q.s) + cuesIn(e.head, q.s) > 0
    }).length
    const fOff = (sig.reduce((q, x) => q + appEp(appAll.get(x.r.id)!.off, inSpans(x.spans)), 0) / totMin) * 10
    const atMost = (limit: number) => MS.find((M) => faAll('mH', M) <= limit + 1e-9)
    const mOn = atMost(fcurAll)
    const mOff = atMost(fOff)
    const rowM = (name: string, M: number | undefined) => p(`| ${name} | ${M === undefined ? '—' : `${f1(faAll('mH', M), 2)}`} | ${M === undefined ? '—' : `${detAll('pH', M, 'hunch')}/${nOf('pH', 'hunch')}`} | ${M === undefined ? '—' : `${detAll('pH', M, 'head')}/${nOf('pH', 'head')}`} |`)
    p('外れた知らせの数をそろえて比べる（幅を広げれば外れは減り、見つける数も減るので、同じ外れの数のところで比べる。区間は頭の値がある 猫背 10・頭を前に 5）：')
    p()
    p('| 見方 | 外れ /10分（30秒でまとめた数） | 猫背 | 頭を前に |')
    p('|---|---|---|---|')
    p(`| アプリ：いまの形（胸＋頭。立った姿勢からの線） | ${f1(fcurAll, 2)} | ${appDet('on', 'hunch')}/${nOf('pH', 'hunch')} | ${appDet('on', 'head')}/${nOf('pH', 'head')} |`)
    rowM(`頭だけ・同じ決まり：外れがそれ以下になるいちばん小さい幅（M ${mOn ?? '—'}°）`, mOn)
    p(`| アプリ：頭だけ（胸なしの道。立った姿勢からの線） | ${f1(fOff, 2)} | ${appDet('off', 'hunch')}/${nOf('pH', 'hunch')} | ${appDet('off', 'head')}/${nOf('pH', 'head')} |`)
    rowM(`頭だけ・同じ決まり：外れがそれ以下になるいちばん小さい幅（M ${mOff ?? '—'}°）`, mOff)
    rowM(`頭だけ・同じ決まり：線（${f1(limitAll, 2)}）を満たして、いちばんよく見つける幅（M ${bH?.M ?? '—'}°）`, bH?.M)
    p()
    // アプリのいまの形が見つけなかった猫背は、胸のセンサーの付き方のせいか
    const hun = segs.filter((q) => q.s.kind === 'hunch' && fin(q.pH))
    const byChest = hun.filter((q) => cuesIn(appAll.get(q.r.id)!.on.chest, q.s) > 0)
    const missed = hun.filter((q) => !byChest.includes(q))
    p(`アプリのいまの形が見つけなかった猫背 ${missed.length} 区間は ${missed.map((q) => q.r.id).join('・')}（A5・A6 は胸のセンサーが外れ始めていた。A7 は2つの立ち方がなく、立った姿勢1つだけの基準も悪かった）。胸で見つけた ${byChest.length} 区間のうち、頭だけ・同じ決まりで知らせが出るのは、M ${mOn ?? '—'}° で ${mOn === undefined ? '—' : byChest.filter((q) => q.pH > mOn).length}/${byChest.length}、M ${bH?.M ?? '—'}° で ${bH ? byChest.filter((q) => q.pH > bH.M).length : '—'}/${byChest.length}。`)
    p(`猫背 ${hun.length} 区間の、頭だけの幅のいちばん大きい値を小さい順に：${hun.map((q) => q.pH).sort((a, b) => a - b).map((v) => f1(v)).join('・')}°。`)
    p()
    // 決まりを少し変えても同じか（基準の長さ・続ける秒）
    p('決まりを少し変えても同じか（頭だけ。基準にする直前の長さと、続けて越える秒を変える。計画の決まりは 60秒・3秒）：')
    p()
    p(`| 基準の長さ 秒 | 続ける 秒 | 外れが ${f1(fcurAll, 2)}/10分 以下になるいちばん小さい幅 M ° | そこでの 猫背・頭を前に | 外れが ${f1(limitAll, 2)}/10分 以下で、猫背と頭を前にをぜんぶ見つける幅 M ° | ぜんぶ見つけるいちばん大きい幅 M ° と、そこでの外れ /10分 |`)
    p('|---|---|---|---|---|---|')
    for (const baseLen of [30, 60, 120])
      for (const hold of [2, 3, 5, 8]) {
        const ms = sig.map((x) => {
          const hx = head.get(x.r.id)
          return hx ? { x, m: margin(series(perSecond(x.r.nodes['頭'], x.r.dup['頭'] === 4 ? 10 : 40), hx, pitchOf), (t) => x.r.running(t), x.r.t0, x.r.t1, baseLen, hold) } : null
        }).filter((q): q is { x: RunSig; m: Series } => !!q)
        const fa = (M: number) => (ms.reduce((q, y) => q + episodes(firedAt(y.m, M)).filter(inSpans(y.x.spans)).length, 0) / totMin) * 10
        const pk = segs.filter((q) => POS.includes(q.s.kind) && fin(q.pH)).map((q) => ({ kind: q.s.kind, v: peakIn(ms.find((y) => y.x.r.id === q.r.id)!.m, q.s) }))
        const det = (M: number, kind: Kind) => pk.filter((q) => q.kind === kind && q.v > M).length
        const m1 = MS.find((M) => fa(M) <= fcurAll + 1e-9)
        const allM = MS.filter((M) => fa(M) <= limitAll + 1e-9 && det(M, 'hunch') + det(M, 'head') === pk.length)
        const full = MS.filter((M) => det(M, 'hunch') + det(M, 'head') === pk.length)
        const top = full.length ? Math.max(...full) : undefined
        p(`| ${baseLen} | ${hold} | ${m1 ?? '—'} | ${m1 === undefined ? '—' : `${det(m1, 'hunch')}/${nOf('pH', 'hunch')}・${det(m1, 'head')}/${nOf('pH', 'head')}`} | ${allM.length ? `${Math.min(...allM)}〜${Math.max(...allM)}` : 'なし'} | ${top === undefined ? '—' : `${top}°・${f1(fa(top), 2)}`} |`)
      }
    p()
  }
  p('記録ごとの、ふつうの区間の知らせの数（30秒より近いものは1回。カッコは 10分あたり）。N1・N2 のふつうの走りには、印のないわざとの崩し（本人の話では、頭の指摘の約8割）も入っている：')
  p()
  // 決まり B の「3秒続けて」を 5秒にした幅
  const mB = new Map<string, Series>()
  for (const x of sig) {
    const hx = head.get(x.r.id)
    if (hx) mB.set(x.r.id, margin(series(perSecond(x.r.nodes['頭'], x.r.dup['頭'] === 4 ? 10 : 40), hx, pitchOf), (t) => x.r.running(t), x.r.t0, x.r.t1, BASE[1] - BASE[0], RULE_B.hold))
  }
  p(`| 記録 | ふつうの区間 分 | アプリ：いまの形（胸＋頭） | 頭だけ・同じ決まり（3秒・M ${bH?.M ?? '—'}°） | 頭だけ・決まり B（${RULE_B.hold}秒・M ${RULE_B.M}°。あとから足した） | （比べる相手）胸・同じ決まり（M ${bC?.M ?? '—'}°） |`)
  p('|---|---|---|---|---|---|')
  let totB = 0
  for (const x of sig) {
    if (!(x.min > 0)) continue
    const per = (n: number) => `${n}（${f1((n / x.min) * 10, 2)}）`
    const nApp = appEp(appAll.get(x.r.id)!.on, inSpans(x.spans))
    const nH = x.mH && bH ? episodes(firedAt(x.mH, bH.M)).filter(inSpans(x.spans)).length : NaN
    const nB = mB.has(x.r.id) ? episodes(firedAt(mB.get(x.r.id)!, RULE_B.M)).filter(inSpans(x.spans)).length : NaN
    const nC = x.mC && bC ? episodes(firedAt(x.mC, bC.M)).filter(inSpans(x.spans)).length : NaN
    if (fin(nB)) totB += nB
    p(`| ${x.r.id} | ${f1(x.min)} | ${per(nApp)} | ${fin(nH) ? per(nH) : '—'} | ${fin(nB) ? per(nB) : '—'} | ${fin(nC) ? per(nC) : '—'} |`)
  }
  p()
  {
    const hit = (kinds: Kind[]) => segs.filter((q) => kinds.includes(q.s.kind) && mB.has(q.r.id)).filter((q) => peakIn(mB.get(q.r.id)!, q.s) > RULE_B.M)
    const tot = (kinds: Kind[]) => segs.filter((q) => kinds.includes(q.s.kind) && mB.has(q.r.id)).length
    const pkB = segs.filter((q) => q.s.kind === 'hunch' && mB.has(q.r.id)).map((q) => peakIn(mB.get(q.r.id)!, q.s)).sort((a, b) => a - b)
    p(`決まり B（直前60秒の真ん中から ${RULE_B.M}° を ${RULE_B.hold}秒続けて越えたら知らせ）：ふつうの区間の知らせは合わせて ${totB} 回（10分あたり ${f1((totB / totMin) * 10, 2)}）。猫背 ${hit(['hunch']).length}/${tot(['hunch'])}・頭を前に ${hit(['head']).length}/${tot(['head'])}。ほかの崩しで出たのは ${hit(['open', 'sit', 'bouncy', 'over']).map((q) => `${q.r.id} ${NAME[q.s.kind]} ${q.n}`).join('、') || 'なし'}（${hit(['open', 'sit', 'bouncy', 'over']).length}/${tot(['open', 'sit', 'bouncy', 'over'])}）。猫背の区間の幅のいちばん大きい値は、小さい順に ${pkB.map((v) => f1(v)).join('・')}°。`)
    p('決まり B は、この結果を見てから置いた（続ける秒 4通り × 基準の長さ 3通りのうち、良かったもの）。同じ記録で選んでいるので、次の記録で当て直すまでは仮。')
    p()
    // いまの形の知らせが飛び抜けて多い記録（A4）を除いても、線の当たり方が同じか
    const rest = sig.filter((x) => x.r.id !== 'A4' && x.min > 0)
    const restMin = rest.reduce((q, x) => q + x.min, 0)
    const cntOf = (f: (x: RunSig) => number) => (rest.reduce((q, x) => q + f(x), 0) / restMin) * 10
    const appR = cntOf((x) => appEp(appAll.get(x.r.id)!.on, inSpans(x.spans)))
    const hR = bH ? cntOf((x) => (x.mH ? episodes(firedAt(x.mH, bH.M)).filter(inSpans(x.spans)).length : 0)) : NaN
    const bR2 = cntOf((x) => (mB.has(x.r.id) ? episodes(firedAt(mB.get(x.r.id)!, RULE_B.M)).filter(inSpans(x.spans)).length : 0))
    p(`いまの形の知らせは A4 に固まっている（2.9分に5回）。A4 を除くと（${f1(restMin)}分）：いまの形 ${f1(appR, 2)}・線 ${f1(appR + 1, 2)}、頭だけ（3秒・M ${bH?.M ?? '—'}°）${f1(hR, 2)}、決まり B ${f1(bR2, 2)}（10分あたり）。`)
    p()
  }
  // わざとでない猫背（カメラが「背中が丸まっています」と言った場面。わざとの猫背の区間の外）
  p('わざとでない猫背（カメラが「背中が丸まっています」と言った場面。1回目の結果の 4場面）を、同じ決まりで見ると（声の前20秒〜あと5秒の、3秒続けて越えられた幅のいちばん大きい値。度）：')
  p()
  p('| 記録 | 声の t 秒 | 頭だけ | （比べる相手）胸 |')
  p('|---|---|---|---|')
  let natN = 0
  let natH = 0
  let natC = 0
  for (const x of sig) {
    for (const t of x.r.camHunch) {
      if (x.r.sections.some((q) => q.kind === 'hunch' && t >= q.start - 2 && t <= q.end + 10)) continue
      const pk = (m: Series | null) => (m ? quant([...m].filter(([u]) => u >= t - 20 && u <= t + 5).map(([, v]) => v), 1) : NaN)
      const h = pk(x.mH)
      const c = pk(x.mC)
      if (!fin(h)) continue
      natN++
      if (bH && h > bH.M) natH++
      if (bC && fin(c) && c > bC.M) natC++
      p(`| ${x.r.id} | ${f1(t, 0)} | ${f1(h)}${bH && h > bH.M ? ' ○' : ''} | ${fin(c) ? `${f1(c)}${bC && c > bC.M ? ' ○' : ''}` : '—'} |`)
    }
  }
  p()
  // たまたま出る割合：同じ長さ（25秒）の窓を、同じ記録のふつうの区間に5秒おきに置いたとき、知らせの条件を満たす秒が入る割合
  let baseN = 0
  let baseHit = 0
  for (const x of sig) {
    if (!x.r.camHunch.length || !x.mH || !bH) continue
    for (const [a, b] of x.spans)
      for (let t = a + 20; t + 5 <= b; t += 5) {
        baseN++
        if ([...x.mH].some(([u, v]) => u >= t - 20 && u <= t + 5 && v > bH.M)) baseHit++
      }
  }
  p(`わざとでない猫背 ${natN} 場面：頭だけ（M ${bH?.M ?? '—'}°）で知らせが出る ${natH}/${natN}、胸（M ${bC?.M ?? '—'}°）${natC}/${natN}。同じ長さの窓をふつうの区間に5秒おきに置くと、頭だけの知らせの条件を満たす秒が入るのは ${pc(baseHit, baseN)}（たまたま出る割合）。`)
  p('カメラの猫背の判定（`hunchOf`）は頭の位置も使うので、頭が動いた場面が選ばれやすい（循環）。カメラの判定そのものも確かめ切れていない。参考。')
  p()

  // ---- 長い猫背（腰のスマホなし）----
  p('## 長い猫背（11-03 の60秒・Mac のテストの40秒。腰のスマホはない）を、頭の傾き（符号つき）で見ると')
  p()
  p('直前のふつうの真ん中からの頭の傾きの変わり（度。12秒ごと）と、同じ決まりの見分けで知らせの条件を満たした秒の数（頭だけ、選んだ幅）。**頭 − 腰は、腰のスマホがないので出せない。**')
  p()
  p('| 記録 | 区間 | 値 | 0〜12秒 | 12〜24 | 24〜36 | 36〜48 | 48〜60 |')
  p('|---|---|---|---|---|---|---|---|')
  for (const x of sig) {
    const hx = head.get(x.r.id)
    if (!hx) continue
    const H = series(perSecond(x.r.nodes['頭'], x.r.dup['頭'] === 4 ? 10 : 40), hx, pitchOf)
    const cxs = chest.get(x.r.id)
    const C = cxs ? series(perSecond(x.r.nodes['胸'], x.r.dup['胸'] === 4 ? 10 : 40), cxs, pitchOf) : null
    const cnt: Partial<Record<Kind, number>> = {}
    for (const s of x.r.sections) {
      if (!DRILLS.includes(s.kind)) continue
      const n = (cnt[s.kind] = (cnt[s.kind] ?? 0) + 1)
      if (s.end - s.start < 30 || !POS.includes(s.kind)) continue
      const w = winOf(s)
      const row = (name: string, f: (a: number, b: number) => string) => p(`| ${x.r.id} | ${NAME[s.kind]} ${n} | ${name} | ${[0, 12, 24, 36, 48].map((k) => (s.start + k + 12 <= s.end + 0.5 ? f(s.start + k, s.start + k + 12) : '—')).join(' | ')} |`)
      const bh = midOf(H, w.ref[0], w.ref[1])
      row('頭の傾きの変わり °', (a, b) => f1(midOf(H, a, b) - bh))
      if (C) {
        const bc = midOf(C, w.ref[0], w.ref[1])
        row('（比べる相手）胸の傾きの変わり °', (a, b) => f1(midOf(C, a, b) - bc))
      }
      if (x.mH && bH) row(`頭だけの知らせの条件を満たした秒（M ${bH.M}°）`, (a, b) => String(firedAt(x.mH!, bH.M).filter((t) => t >= a && t < b).length))
    }
  }
  p()
  p('この見分けは「直前60秒のふつうからの変わり」なので、崩れが続くと基準のほうが崩れた形に寄っていく（60秒たつと、崩れた形が「ふつう」になる）。崩れ始めには気づけるが、崩れたまま走り続けていることは言い続けられない。')
  p()

  // ---- A7 の軸を、腰の生の値がない記録に当てはめる（計画になかった。仮定つき・参考）----
  p('## A7 で決めた腰の軸を、腰の生の値がない記録（A4・A5・A6・N3）に当てはめる（計画になかった。仮定つき・参考）')
  p()
  p('センサーランの記録の腰の値は、1秒ごとのならした重力の向きだけで、前後の軸を決められない。ただ、スマホをポーチに入れる向きが毎回同じなら、A7 で決めた軸（スマホの座標）をそのまま使える。')
  p(`入れる向きが同じかは、ふつうに走っている間の重力の向き（スマホの座標）が A7 と ${SAME_PLACE}° 以内かで見る（この線は、A7 の向きを見る前に置いた【仮】）。重力では、体の縦の軸まわりの回り（ポーチが横にずれた分）は見えない。`)
  p('符号の別の確かめ：立つ → 走り出しの、腰の傾きの変わり（走り出しの 40〜20秒前の真ん中 → 走り出して 10〜60秒の真ん中。正なら前。V5 と同じ考え。数だけ）。')
  p()
  p(`| 記録 | 走っている間の重力の向き（スマホの座標） | A7 との間 ° | ${SAME_PLACE}° 以内 | 立つ → 走り出し：腰の前後の傾きの変わり ° | 同じく左右 ° |`)
  p('|---|---|---|---|---|---|')
  type Pool = { r: Run; H: Series; W: Series; Wr: Series; R: Series; mH: Series; mR: Series; spans: [number, number][]; min: number }
  const pool: Pool[] = []
  const srAll: number[] = [] // 立つ → 走り出しの、腰の前後の傾きの変わり（記録ごと）
  const bendEv: { h: number; r: number; w: number }[] = [] // 体ごと曲げた場面
  const firstRun = (r: Run) => {
    for (let t = Math.ceil(r.t0); t <= r.t1; t++) if (r.running(t)) return t
    return NaN
  }
  const standRunOf = (x: Series, r: Run) => {
    const t0 = firstRun(r)
    return midOf(x, t0 + 10, t0 + 60) - midOf(x, t0 - 40, t0 - 20)
  }
  {
    const s7 = sig.find((x) => x.r.id === 'A7')!
    pool.push({ r: a7, H: H7, W: W7, Wr: Wr7, R: R7, mH: SW[0][1].m, mR: SW[1][1].m, spans: s7.spans, min: s7.min })
    srAll.push(standRunOf(W7, a7))
    p(`| A7 | ${v3(waistAx.up)} | 0（もと） | — | ${f1(standRunOf(W7, a7))} | ${f1(standRunOf(Wr7, a7))} |`)
  }
  for (const r of tier2) {
    const hx = head.get(r.id)
    const sum: V3 = [0, 0, 0]
    let n = 0
    for (const x of r.waistDir) {
      if (!r.running(x.t) || r.sections.some((q) => DRILLS.includes(q.kind) && x.t >= q.announce && x.t <= q.end + 5)) continue
      for (let j = 0; j < 3; j++) sum[j] += x.g[j]
      n++
    }
    if (n < 30 || !hx) {
      p(`| ${r.id} | — | — | — | — | — |`)
      continue
    }
    const up = unit(sum)
    const ang = angle(up, waistAx.up)
    const fwd = unit(perp(waistAx.fwd, up))
    const ax: Axis = { ...waistAx, up, fwd, left: cross(up, fwd) }
    const wsec = new Map<number, V3>()
    for (const x of r.waistDir) wsec.set(Math.floor(x.t - 0.5), x.g) // ならした値は、およそ直前の1秒の平均
    const W = series(wsec, ax, pitchOf)
    const Wr = series(wsec, ax, rollOf)
    p(`| ${r.id} | ${v3(up)} | ${f1(ang)} | ${ang <= SAME_PLACE ? '○' : '×（当てはめない）'} | ${f1(standRunOf(W, r))} | ${f1(standRunOf(Wr, r))} |`)
    if (ang > SAME_PLACE) continue
    srAll.push(standRunOf(W, r))
    const H = series(perSecond(r.nodes['頭'], r.dup['頭'] === 4 ? 10 : 40), hx, pitchOf)
    const R: Series = new Map()
    for (const [t, h] of H) {
      const w = W.get(t)
      if (w !== undefined) R.set(t, h - w)
    }
    const sx = sig.find((x) => x.r.id === r.id)!
    pool.push({ r, H, W, Wr, R, mH: margin(H, (t) => r.running(t), r.t0, r.t1), mR: margin(R, (t) => r.running(t), r.t0, r.t1), spans: sx.spans, min: sx.min })
  }
  p()
  const poolMin = pool.reduce((q, x) => q + x.min, 0)
  const pNull = { H: [] as number[], W: [] as number[], Wr: [] as number[], R: [] as number[] }
  for (const x of pool)
    for (const w of nullWins(x.r)) {
      const d = { H: delta(x.H, w), W: delta(x.W, w), Wr: delta(x.Wr, w), R: delta(x.R, w) }
      if (!fin(d.H) || !fin(d.W) || !fin(d.R)) continue
      pNull.H.push(d.H)
      pNull.W.push(d.W)
      pNull.Wr.push(d.Wr)
      pNull.R.push(d.R)
    }
  const pTop = { H: quant(pNull.H, 0.95), W: quant(pNull.W, 0.95), Wr: quant(pNull.Wr, 0.95), R: quant(pNull.R, 0.95) }
  const pLow = { H: quant(pNull.H, 0.05), W: quant(pNull.W, 0.05), Wr: quant(pNull.Wr, 0.05), R: quant(pNull.R, 0.05) }
  p(`ふつうの揺れ（${pool.map((x) => x.r.id).join('・')} のふつうの区間の作りものの区間 ${pNull.H.length}。下から5%〜上から5%）：頭の傾き ${f1(pLow.H)}〜${f1(pTop.H)}°、腰の前後 ${f1(pLow.W)}〜${f1(pTop.W)}°、腰の左右 ${f1(pLow.Wr)}〜${f1(pTop.Wr)}°、頭 − 腰 ${f1(pLow.R)}〜${f1(pTop.R)}°。`)
  p()
  p('| 記録 | 区間 | 頭の傾き ° | 腰の前後の傾き °（前が正） | 腰の左右の傾き ° | 頭 − 腰 ° | 3秒続けて越えられた幅：頭だけ | 同じく：頭 − 腰 |')
  p('|---|---|---|---|---|---|---|---|')
  type PSeg = { r: Run; s: Section; dH: number; dW: number; dWr: number; dR: number; pH: number; pR: number }
  const psegs: PSeg[] = []
  for (const x of pool) {
    const cnt: Partial<Record<Kind, number>> = {}
    for (const q of x.r.sections) {
      if (!DRILLS.includes(q.kind)) continue
      const n = (cnt[q.kind] = (cnt[q.kind] ?? 0) + 1)
      const w = winOf(q)
      const row: PSeg = { r: x.r, s: q, dH: delta(x.H, w), dW: delta(x.W, w), dWr: delta(x.Wr, w), dR: delta(x.R, w), pH: peakIn(x.mH, q), pR: peakIn(x.mR, q) }
      if (!fin(row.dH) || !fin(row.dW)) continue
      psegs.push(row)
      const st = (v: number, top: number, low?: number) => `${f1(v)}${v > top ? ' ★' : low !== undefined && v < low ? ' ▼' : ''}`
      p(`| ${x.r.id} | ${NAME[q.kind]} ${n} | ${st(row.dH, pTop.H)} | ${st(row.dW, pTop.W, pLow.W)} | ${st(row.dWr, pTop.Wr, pLow.Wr)} | ${st(row.dR, pTop.R)} | ${f1(row.pH)} | ${f1(row.pR)} |`)
    }
  }
  p()
  p('★＝ふつうの揺れの上の端を越えた。▼＝下の端より下（後ろへ・逆へ）。')
  p()
  const pPos = psegs.filter((q) => POS.includes(q.s.kind))
  const pHun = psegs.filter((q) => q.s.kind === 'hunch')
  const days = new Set(pPos.map((q) => q.r.label.slice(0, 5))).size
  p(`崩し（猫背 ${pHun.length}・頭を前に ${pPos.length - pHun.length}。${days}日）と、ふつうの分かれ方（AUC）：頭の傾き ${f1(auc(pPos.map((q) => q.dH), pNull.H), 3)}、頭 − 腰 ${f1(auc(pPos.map((q) => q.dR), pNull.R), 3)}。猫背だけ：頭の傾き ${f1(auc(pHun.map((q) => q.dH), pNull.H), 3)}、頭 − 腰 ${f1(auc(pHun.map((q) => q.dR), pNull.R), 3)}。`)
  p(`猫背 ${pHun.length} 区間の腰の前後の傾きの変わり：${pHun.map((q) => f1(q.dW)).join('・')}°（真ん中 ${f1(med(pHun.map((q) => q.dW)))}°）。後ろへ（負で、ふつうの揺れの下の端 ${f1(pLow.W)}° より下）は ${pHun.filter((q) => q.dW < pLow.W).length}/${pHun.length}、前へ（上の端 ${f1(pTop.W)}° より上）は ${pHun.filter((q) => q.dW > pTop.W).length}/${pHun.length}。`)
  p()
  // 体ごと曲げた場面（記録に残っている「体を曲げた」。走っている間に胸のセンサーが 45° 以上倒れた時刻）
  p('体ごと曲げた場面（記録の `sensor:bend`。そのときのアプリが胸のセンサーで見たもの）での、3秒続けて越えられた幅のいちばん大きい値（その時刻の 5秒前〜8秒あと。度）。A7 は胸と左手首を付け違えていて、記録の「曲げた」は手首の動きなので入れない：')
  p()
  p('| 記録 | 曲げた t 秒 | 胸が見た傾き ° | 頭だけ | 頭 − 腰 | 腰の前後の傾きの変わり °（直前60秒の真ん中から。いちばん大きい値） | 注 |')
  p('|---|---|---|---|---|---|---|')
  for (const x of pool) {
    if (x.r.id === 'A7') continue
    const log = readLog(x.r.id === 'A5' ? 'rfc-sensor-20261107-1758_sensor-log-1794041927618.json' : x.r.id === 'A6' ? 'rfc-sensor-20261107-1807_sensor-log-1794042438750.json' : x.r.id === 'A4' ? 'rfc-sensor-20261106-1937_sensor-log-1793961421449.json' : 'rfc-sensor-20261111-1741_sensor-log-1794386473159.json')
    for (const [t, deg] of (log.sensors?.bends ?? []) as [number, number][]) {
      const pk = (m: Series) => quant([...m].filter(([u]) => u >= t - 5 && u <= t + 8).map(([, v]) => v), 1)
      const base = midOf(x.W, t - 65, t - 5)
      const wpk = quant([...x.W].filter(([u]) => u >= t - 5 && u <= t + 8).map(([, v]) => v - base), 1)
      const note = x.r.validUntil !== undefined && t > x.r.validUntil ? '胸のセンサーが外れ始めたあと（胸の値は当てにならない）' : ''
      bendEv.push({ h: pk(x.mH), r: pk(x.mR), w: wpk })
      p(`| ${x.r.id} | ${f1(t, 0)} | ${f1(deg)} | ${f1(pk(x.mH))} | ${f1(pk(x.mR))} | ${f1(wpk)} | ${note} |`)
    }
  }
  p()
  const realBend = bendEv.filter((b) => b.h > 20) // 頭も 20° より大きく下がった＝体が本当に曲がった場面
  p(`頭も 20° より大きく下がった ${realBend.length} 回では、腰の傾きは ${realBend.map((b) => `+${f1(b.w)}`).join('・')}°（前）。腰の符号（前が正）が、当てはめた記録でも合っていることの確かめになる（頭の符号は V1・V2 で確かめた）。`)
  p(`頭 − 腰は、体ごと曲げると小さくなるが（頭だけ ${realBend.map((b) => f1(b.h)).join('・')}° → 頭 − 腰 ${realBend.map((b) => f1(b.r)).join('・')}°）、どの回も幅 8° は越える。腰を引くだけでは、物を拾うときの知らせは消えない（足首の歩が止まったら頭を止める \`NO_CHEST\` は要る）。`)
  p()
  // 同じ決まりの見分け（頭だけ・頭 − 腰）を、当てはめた記録ぜんぶで
  const fcurP = (pool.reduce((q, x) => q + appEp(appAll.get(x.r.id)!.on, inSpans(x.spans)), 0) / poolMin) * 10
  const limitP = fcurP + 1.0
  const faP = (key: 'mH' | 'mR', M: number) => (pool.reduce((q, x) => q + episodes(firedAt(x[key], M)).filter(inSpans(x.spans)).length, 0) / poolMin) * 10
  const detP = (key: 'pH' | 'pR', M: number, kinds: Kind[]) => psegs.filter((q) => kinds.includes(q.s.kind) && fin(q[key]) && q[key] > M).length
  p(`同じ決まりの見分け（ふつうの区間 ${f1(poolMin)}分。いまの形の知らせは 10分あたり ${f1(fcurP, 2)} 回、線は ${f1(limitP, 2)} 回まで）：`)
  p()
  p('| 幅 M ° | 頭だけ：外れ /10分 | 猫背 | 頭を前に | 胸を開く・腰を落とす・弾むで出た | 頭 − 腰：外れ /10分 | 猫背 | 頭を前に | 胸を開く・腰を落とす・弾むで出た |')
  p('|---|---|---|---|---|---|---|---|---|')
  const nonPos: Kind[] = ['open', 'sit', 'bouncy', 'over']
  for (const M of [3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16]) {
    const c = (mk: 'mH' | 'mR', pk: 'pH' | 'pR') => `${f1(faP(mk, M), 2)} | ${detP(pk, M, ['hunch'])}/${pHun.length} | ${detP(pk, M, ['head'])}/${pPos.length - pHun.length} | ${detP(pk, M, nonPos)}/${psegs.filter((q) => nonPos.includes(q.s.kind)).length}`
    p(`| ${M} | ${c('mH', 'pH')} | ${c('mR', 'pR')} |`)
  }
  p()
  const pickP = (mk: 'mH' | 'mR', pk: 'pH' | 'pR') => MS.filter((M) => faP(mk, M) <= limitP + 1e-9).map((M) => ({ M, fa: faP(mk, M), pos: detP(pk, M, POS), other: detP(pk, M, nonPos) })).sort((a, b) => b.pos - a.pos || a.fa - b.fa || a.M - b.M)[0]
  const bPH = pickP('mH', 'pH')
  const bPR = pickP('mR', 'pR')
  p(`外れた知らせの線を満たす幅のうち、いちばんよく見つける幅（同じ記録で選んでいる）：頭だけ M ${bPH?.M ?? '—'}°（外れ ${bPH ? f1(bPH.fa, 2) : '—'}/10分、崩し ${bPH ? pc(bPH.pos, pPos.length) : '—'}、ほかの崩しで ${bPH?.other ?? '—'}）。頭 − 腰 M ${bPR?.M ?? '—'}°（外れ ${bPR ? f1(bPR.fa, 2) : '—'}/10分、崩し ${bPR ? pc(bPR.pos, pPos.length) : '—'}、ほかの崩しで ${bPR?.other ?? '—'}）。`)
  p()

  // ---- 線に当てる ----
  p('## 線に当てる（`sim/plan-no-chest.md` の 8.4）')
  p()
  const bR = best7.get('頭 − 腰')
  const bH7 = best7.get('頭の傾き')
  const bC7 = best7.get('（比べる相手）胸の傾き')
  const hunchW = dRows.filter((r) => r.s.kind === 'hunch').map((r) => r.v.get('腰の傾き')!)
  const noisy = bR ? bR.other.filter((x) => /胸を開く|弾む/.test(x)) : []
  const sitHit = bR ? bR.other.filter((x) => /腰を落とす/.test(x)) : []
  const nHeadFwd = pPos.length - pHun.length
  p('| 見ること | 線 | 結果 | 満たす |')
  p('|---|---|---|---|')
  p(`| 数の床 | 猫背 6・頭を前に 4・3日・ふつう30分（符号つきの頭 − 腰） | 腰の軸を決められた A7 だけ：猫背 2・頭を前に 2・1日・ふつう ${f1(min7)}分。A7 の軸を当てはめても（仮定つき）：猫背 ${pHun.length}・頭を前に ${nHeadFwd}・${days}日・ふつう ${f1(poolMin)}分 | × 足りない（「頭を前に」が ${nHeadFwd}。今回「合格」は言えない） |`)
  p(`| 腰の前後の軸の確かめ（V3） | 角速度の揺れの軸と、左右の軸が 30° 以内 | ${waistAx.gyroLeft !== null ? f1(waistAx.gyroLeft) : '—'}°（いまの決まりで読んだ角速度。前の読みの並びでは ${waistAxOld && waistAxOld.gyroLeft !== null ? f1(waistAxOld.gyroLeft) : '—'}°${waistAxOld && waistAxOld.gyroLeft !== null && waistAxOld.gyroLeft > 30 ? ' で落ちた' : ''}） | ${v3ok ? '○（直しは、別の確かめで決めた。計画になかった）' : '× 計画では、腰の符号つきの傾きは「決まらない」扱い（下の数は参考）'} |`)
  p(`| 腰の前と後ろ（符号）の確かめ（あとから足した） | 数だけ | 立つ → 走り出しは ${srAll.length} 本とも ${srAll.every((x) => x > 0) ? '前（正）' : '向きがそろわない'}：${srAll.map((x) => f1(x)).join('・')}°。体ごと曲げた ${realBend.length} 回は、どれも前（+${f1(Math.min(...realBend.map((b) => b.w)))}〜+${f1(Math.max(...realBend.map((b) => b.w)))}°）${w1FwdAng !== null ? `。別の日（11-14）の記録だけで決めた前の向きは、A7 の向きと ${f1(w1FwdAng)}° の開き` : ''} | 合っている見込み（スマホの入れ方が毎回同じ、という仮定つき） |`)
  p(`| 見つける割合（A7 の 4区間） | 8割以上（＝4区間とも） | 頭 − 腰 ${bR ? pc(posOf(bR), 4) : '—'}（幅 ${bR?.M ?? '—'}°、外れ ${bR ? f1(bR.fa, 2) : '—'}/10分）。頭だけ ${bH7 ? pc(posOf(bH7), 4) : '—'}（幅 ${bH7?.M ?? '—'}°）。胸 ${bC7 ? pc(posOf(bC7), 4) : '—'}（幅 ${bC7?.M ?? '—'}°） | ${bR && posOf(bR) === 4 ? '○' : '×'} |`)
  p(`| 外れた知らせ（A7） | いまの形 + 1.0 ＝ ${f1(limit7, 2)}/10分 まで | 上の幅で 頭 − 腰 ${bR ? f1(bR.fa, 2) : '—'}・頭だけ ${bH7 ? f1(bH7.fa, 2) : '—'} | ${bR ? '○（この線を満たす幅から選んでいる）' : '×'} |`)
  p(`| 頭だけより良くなったか（A7） | 見つけた数が同じか多い | 頭 − 腰 ${bR ? posOf(bR) : '—'}、頭だけ ${bH7 ? posOf(bH7) : '—'}。区間の値の AUC は 頭 − 腰 ${f1(aucOf('頭 − 腰', POS), 3)}、頭だけ ${f1(aucOf('頭の傾き', POS), 3)}。ふつうの揺れの上の端は 頭 − 腰 ${f1(top95.get('頭 − 腰'))}°、頭だけ ${f1(top95.get('頭の傾き'))}° | ${bR && bH7 && posOf(bR) >= posOf(bH7) ? '同じ（良くも悪くもならない）' : '×'} |`)
  p(`| 頭だけより良くなったか（A7 の軸を当てはめた ${pPos.length} 区間。仮定つき） | 見つけた数が同じか多い | 頭 − 腰 ${bPR ? bPR.pos : '—'}/${pPos.length}（幅 ${bPR?.M ?? '—'}°、外れ ${bPR ? f1(bPR.fa, 2) : '—'}）、頭だけ ${bPH ? bPH.pos : '—'}/${pPos.length}（幅 ${bPH?.M ?? '—'}°、外れ ${bPH ? f1(bPH.fa, 2) : '—'}）。AUC は 頭 − 腰 ${f1(auc(pPos.map((q) => q.dR), pNull.R), 3)}、頭だけ ${f1(auc(pPos.map((q) => q.dH), pNull.H), 3)} | ${bPR && bPH && bPR.pos >= bPH.pos ? '同じ' : '× 少し悪い'} |`)
  p(`| ほかの崩し（A7） | 胸を開く・弾むで出ない | 出た：${noisy.join('、') || 'なし'}。腰を落とすで出た（取り違え）：${sitHit.join('、') || 'なし'} | ${noisy.length ? '×' : '○'} |`)
  p(`| 問い3：猫背で腰が後ろに傾くか | 猫背の区間の腰の傾きの変わりが負 | A7 の 2区間：${hunchW.map((x) => f1(x)).join('・')}°（ふつうの揺れは ${f1(low05.get('腰の傾き'))}〜${f1(top95.get('腰の傾き'))}°）。A7 の軸を当てはめた ${pHun.length} 区間：${pHun.map((q) => f1(q.dW)).join('・')}°（後ろへは ${pHun.filter((q) => q.dW < pLow.W).length}/${pHun.length}、前へは ${pHun.filter((q) => q.dW > pTop.W).length}/${pHun.length}） | 出ていない（腰のスマホはほとんど動かないか、頭と同じ前へ少し動く） |`)
  p(`| （広げた分）頭だけ・同じ決まり・頭のある記録ぜんぶ | 猫背＋頭を前にの 8割以上、外れ ${f1(limitAll, 2)}/10分 まで | M ${bH?.M ?? '—'}° で 猫背 ${bH ? pc(bH.hunch, nOf('pH', 'hunch')) : '—'}・頭を前に ${bH ? pc(bH.head, nOf('pH', 'head')) : '—'}、外れ ${bH ? f1(bH.fa, 2) : '—'}/10分 | ${bH && (bH.hunch + bH.head) / (nOf('pH', 'hunch') + nOf('pH', 'head')) >= 0.8 ? '○（幅は同じ記録で選んだ。仮）' : '×'} |`)
  p()
  p('### まとめ（計画の 8.4 の言い方で）')
  p()
  p('- **「頭 − 腰」**：計画の言葉どおりなら **「分からない」**（数の床に届かない。A7 の 4区間では頭だけと同じ）。あとから足した当てはめ（仮定つき）まで入れると、**頭だけより良くならない**（猫背で腰のスマホは後ろに傾かず、動いても頭と同じ前へ少し。引くと差が小さくなる）。腰を引いて得になる場面（坂・速さが変わる外の道）は、いまの記録にない')
  p('- **「どっちかは見える」（猫背か頭が前かを1つの項目に）**：わざとの崩しの**始まり**は、頭のセンサーだけで見えている（上の「広げた分」）。ただし幅は同じ記録で選んでいて、崩れたまま続く間・ゆっくり崩れるのは見えない（直前60秒が基準なので）。次の記録で、いま決めた幅のまま当て直すまでは仮')
  p()
  writeFileSync(OUT, md.join('\n'))
})
